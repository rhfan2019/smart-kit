// The service schema the query plan works on: entity sets from $metadata (via smart-kit-core's model), each mapped
// to a table, every property to a column. Table and column names come only from here (the whitelist, ADR-027).
import type { CapabilityModel, EdmType, EntityTypeModel, MetaModel, PropertyModel } from '@rhfan2019/smart-kit-core';

/** Where the data of an entity set lives. Written by `smart-kit generate` (the *.storage.json file). */
export interface StorageMapping {
  entitySets: Record<
    string,
    {
      table: string;
      columns?: Record<string, string>;
      /**
       * Join of a navigation property whose $metadata has no referential constraints (e.g. a collection navigation
       * between views, declared in smart-kit.config.json): property of this set -> property of the target set.
       */
      navigations?: Record<string, { on: Record<string, string> }>;
    }
  >;
}

export interface ColumnInfo {
  property: string;
  column: string;
  edmType: EdmType;
  nullable: boolean;
  scale?: number | 'variable';
  precision?: number;
}

export interface NavigationInfo {
  name: string;
  collection: boolean;
  /** Target entity set (NavigationPropertyBinding). */
  target: string;
  /**
   * Join condition: source property = target property (pairs). Undefined when $metadata gives no constraints. Drafts
   * add pairs: `different` (the sibling: the other version of the same key) and `value` without a source (only the
   * active entities of a draft-enabled target, reached from an entity outside the draft).
   */
  join?: JoinPair[];
  /** The single-valued navigation may have no target row (nullable, or a dangling key). */
  nullable: boolean;
}

/** One condition of a navigation's join (see NavigationInfo.join). */
export interface JoinPair {
  source: string;
  target: string;
  /** target <> source instead of = (SiblingEntity). */
  different?: boolean;
  /** target = this constant; `source` is ignored (no column of the source takes part). */
  value?: boolean;
}

/** The draft properties of a draft-enabled entity type (added to $metadata by the service, not stored in its table). */
export const DRAFT_PROPERTIES = ['IsActiveEntity', 'HasActiveEntity', 'HasDraftEntity', 'DraftAdministrativeData_DraftUUID'] as const;

export interface EntitySetInfo {
  name: string;
  typeName: string;
  type: EntityTypeModel;
  /** Schema-qualified table, e.g. ["purchasing", "purchase_order"]. */
  table: string[];
  columns: Record<string, ColumnInfo>;
  keys: string[];
  navigations: Record<string, NavigationInfo>;
  capabilities: CapabilityModel;
  /** Property used for the ETag (Core.OptimisticConcurrency), if any. */
  etag?: string;
  /** Draft-enabled (Common.DraftRoot / DraftNode): its rows are the table's (active) and the drafts' (draft.ts). */
  draft?: { root: boolean };
  /** The DraftAdministrativeData entity set of a draft-enabled service (read from the draft tables). */
  draftAdministrativeData?: boolean;
}

/** Properties of the set that are columns of its table (not the draft properties). */
export const storedProperties = (set: EntitySetInfo) => Object.keys(set.columns).filter((p) => !(set.draft && (DRAFT_PROPERTIES as readonly string[]).includes(p)));
/** Key properties stored in the table (without IsActiveEntity). */
export const storedKeys = (set: EntitySetInfo) => set.keys.filter((k) => !(set.draft && k === 'IsActiveEntity'));

export interface ServiceSchema {
  namespace: string;
  entitySets: Record<string, EntitySetInfo>;
  model: MetaModel;
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_$]*$/;

function splitTable(table: string, set: string): string[] {
  const parts = table.split('.');
  if (parts.length > 2 || !parts.every((p) => IDENT.test(p))) throw new Error(`[smart-kit-server] storage mapping of ${set}: "${table}" is not a valid table name`);
  return parts;
}

/** Builds the schema; throws on mapping errors (a startup error, not a request error). */
export function buildSchema(model: MetaModel, storage: StorageMapping = { entitySets: {} }): ServiceSchema {
  const entitySets: Record<string, EntitySetInfo> = {};
  for (const set of Object.values(model.entitySets)) {
    const type = model.entityTypes[set.typeName];
    if (!type) throw new Error(`[smart-kit-server] entity set ${set.name}: type ${set.typeName} not found`);
    const map = storage.entitySets[set.name];
    const columns: Record<string, ColumnInfo> = {};
    for (const name of type.propertyOrder) {
      const p: PropertyModel = type.properties[name]!;
      const column = map?.columns?.[name] ?? name;
      if (!IDENT.test(column)) throw new Error(`[smart-kit-server] storage mapping of ${set.name}.${name}: "${column}" is not a valid column name`);
      columns[name] = { property: name, column, edmType: p.edmType, nullable: p.nullable, scale: p.scale, precision: p.precision };
    }
    entitySets[set.name] = {
      name: set.name,
      typeName: set.typeName,
      type,
      table: splitTable(map?.table ?? set.name, set.name),
      columns,
      keys: type.keys,
      navigations: {},
      capabilities: set.capabilities,
      etag: type.etag && columns[type.etag] ? type.etag : undefined,
      ...(set.draft ? { draft: { root: set.draft.root } } : {}),
      ...(set.name === 'DraftAdministrativeData' && set.typeName.endsWith('.DraftAdministrativeData') ? { draftAdministrativeData: true } : {}),
    };
  }
  // Navigations: target from the binding, join from the referential constraints (or the partner's, reversed).
  for (const set of Object.values(model.entitySets)) {
    const info = entitySets[set.name]!;
    for (const nav of Object.values(info.type.navigations)) {
      const target = set.navigationBindings[nav.name];
      if (!target || !entitySets[target]) continue; // not bound: not navigable in this service
      let join: JoinPair[] | undefined;
      if (nav.referentialConstraints.length) join = nav.referentialConstraints.map((r) => ({ source: r.property, target: r.referencedProperty }));
      else if (nav.partner) {
        const partner = entitySets[target]!.type.navigations[nav.partner];
        if (partner?.referentialConstraints.length) join = partner.referentialConstraints.map((r) => ({ source: r.referencedProperty, target: r.property }));
      }
      const mapped = storage.entitySets[set.name]?.navigations?.[nav.name]?.on;
      if (!join && mapped) {
        join = Object.entries(mapped).map(([source, t]) => ({ source, target: t }));
        for (const j of join) {
          if (!info.columns[j.source]) throw new Error(`[smart-kit-server] storage mapping of ${set.name}, navigation ${nav.name}: '${j.source}' is not a property of ${set.name}`);
          if (!entitySets[target]!.columns[j.target]) throw new Error(`[smart-kit-server] storage mapping of ${set.name}, navigation ${nav.name}: '${j.target}' is not a property of ${target}`);
        }
        if (!join.length) join = undefined;
      }
      // Drafts: an active entity joins active ones, a draft the drafts of its own draft; the sibling is the other
      // version of the same key; from outside the draft only the active entities are seen.
      const targetInfo = entitySets[target]!;
      if (targetInfo.draft) {
        if (nav.name === 'SiblingEntity' && target === set.name)
          join = [...storedKeys(info).map((k) => ({ source: k, target: k })), { source: 'IsActiveEntity', target: 'IsActiveEntity', different: true }];
        else if (join && info.draft) join = [...join, { source: 'IsActiveEntity', target: 'IsActiveEntity' }];
        else if (join) join = [...join, { source: '', target: 'IsActiveEntity', value: true }];
      }
      const nullable = !nav.collection && (join ?? []).some((j) => j.value === undefined && !j.different && info.columns[j.source]?.nullable !== false);
      info.navigations[nav.name] = { name: nav.name, collection: nav.collection, target, join, nullable };
    }
  }
  return { namespace: model.namespace, entitySets, model };
}
