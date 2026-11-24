// Drafts after SAP RAP's draft (`with draft;` of a behavior definition, ADR-035): what a user types is on the server
// before it is saved, so that the application's rules compute while editing (RAP determinations `on modify`: the hooks
// `beforeCreate` / `beforeUpdate` with `draft: true`) and the client reads what they computed (Common.SideEffects).
//
//  - Storage as RAP: one draft table per draft-enabled entity (`draft table`), with the columns of the entity's table
//    and the draft columns of RAP's include SYCH_BDL_DRAFT_ADMIN_INC (draftentitycreationdatetime,
//    draftentitylastchangedatetime, draftadministrativedatauuid, draftentityoperationcode, hasactiveentity); one table
//    of draft administrative data after SDRAFT_ADMIN (created / last changed by and at, in process by and since, the
//    ETag of the active document). `ODataService.draftTablesSql()` writes the DDL.
//  - Operation codes as RAP's domain SYCH_BDL_DRAFT_OPERATION_CODE: N unchanged (copied by Edit), U updated, C created,
//    D deleted, R re-created, L re-deleted. A deleted node stays in the draft (D) until Activate deletes the active one.
//  - Locks as RAP: Edit locks the root exclusively for its user; after `lockTimeout` without a change the draft is in
//    the optimistic phase (DraftAdministrativeData/InProcessByUser empty: "unsaved changes"): another user's Edit with
//    PreserveChanges=false discards it, Resume gives the owner the lock again. Activate checks the root's ETag against
//    the one Edit saw (RAP total ETag).
//  - Actions with RAP's names: Edit, Activate, Discard, Resume, Prepare; $metadata gets IsActiveEntity,
//    HasActiveEntity, HasDraftEntity, DraftAdministrativeData, SiblingEntity, Common.DraftRoot / DraftNode.
//  - Reading a draft-enabled entity set reads its table (IsActiveEntity true) and the user's own drafts
//    (IsActiveEntity false), one UNION ALL over the same columns: filters, sorting, $expand and the scope apply to both.
import { js2xml, xml2js, type Element } from 'xml-js';
import { sql, type Kysely, type RawBuilder } from 'kysely';
import { badRequest, ODataServerError } from './errors';
import { storedKeys, storedProperties, type EntitySetInfo, type JoinPair, type ServiceSchema } from './schema';

type Sql = RawBuilder<unknown>;
type Db = Kysely<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Row = Record<string, unknown>;

/** A draft-enabled entity set (RAP: `define behavior for … draft table …`). */
export interface DraftEntityOptions {
  /** The draft table ("schema.table"): the columns of the entity set's table and the draft columns (`draftTablesSql`). */
  draftTable: string;
  /**
   * Composition navigations whose entities are drafted with this one (RAP: `association _X { create; with draft; }`);
   * their entity sets are draft-enabled too. An entity set that no composition reaches is a draft root.
   */
  compositions?: string[];
}

/** The `draft` option of the service. */
export interface DraftOptions<C> {
  /** The draft-enabled entity sets: roots and the nodes their compositions reach. */
  entitySets: Record<string, DraftEntityOptions>;
  /** The user of a request (the owner of the drafts it creates). */
  user: (context: C) => string;
  /** Seconds the exclusive lock of a draft lasts after its last change (RAP: 15 minutes). @defaultValue 900 */
  lockTimeout?: number;
  /** Table of the draft administrative data ("schema.table", RAP SDRAFT_ADMIN). @defaultValue "smart_kit.draft_admin" */
  adminTable?: string;
  /** Days a draft lives after its last change; older drafts are discarded (RAP draft lifetime, P28D). @defaultValue 28 */
  lifetimeDays?: number;
}

/** Names of the draft actions (RAP's). */
export const DRAFT_ACTIONS = { edit: 'Edit', activate: 'Activate', discard: 'Discard', resume: 'Resume', prepare: 'Prepare' } as const;


const IDENT = /^[A-Za-z_][A-Za-z0-9_$]*$/;
function tableName(t: string, what: string): string[] {
  const parts = t.split('.');
  if (parts.length > 2 || !parts.every((x) => IDENT.test(x))) throw new Error(`[smart-kit-server] draft: ${what} "${t}" is not a valid table name`);
  return parts;
}
const quote = (parts: string[]) => parts.map((x) => `"${x}"`).join('.');
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** The draft roots and nodes of the option, checked against the schema. */
function draftSets(schema: ServiceSchema, o: DraftOptions<unknown>) {
  const targets = new Map<string, string>();
  for (const [name, e] of Object.entries(o.entitySets)) {
    const set = schema.entitySets[name];
    if (!set) throw new Error(`[smart-kit-server] draft: entity set '${name}' not found`);
    tableName(e.draftTable, `draft table of ${name}`);
    for (const nav of e.compositions ?? []) {
      const n = set.navigations[nav];
      if (!n) throw new Error(`[smart-kit-server] draft: '${nav}' is not a navigation of ${name}`);
      if (!o.entitySets[n.target]) throw new Error(`[smart-kit-server] draft: ${name}/${nav} leads to ${n.target}, which has no draftTable`);
      targets.set(n.target, name);
    }
  }
  return { roots: Object.keys(o.entitySets).filter((s) => !targets.has(s)), parentOf: targets };
}

/** DDL of the draft tables and the administrative data table (idempotent; `ODataService.draftTablesSql`). */
export function draftDdl(schema: ServiceSchema, o: DraftOptions<unknown>): string {
  draftSets(schema, o);
  const admin = tableName(o.adminTable ?? 'smart_kit.draft_admin', 'adminTable');
  const out: string[] = [];
  if (admin.length === 2) out.push(`create schema if not exists "${admin[0]}";`);
  out.push(`create table if not exists ${quote(admin)} (
  draft_uuid           uuid        primary key,
  draft_entity         text        not null,
  created_at           timestamptz not null,
  created_by           text        not null,
  last_changed_at      timestamptz not null,
  last_changed_by      text        not null,
  active_document_etag text,
  access_type          text        not null default '',
  in_process_by        text        not null default '',
  in_process_since     timestamptz
);`);
  for (const [name, e] of Object.entries(o.entitySets)) {
    const set = schema.entitySets[name]!;
    const d = tableName(e.draftTable, 'draftTable');
    const [ds, dt] = d.length === 2 ? d : ['public', d[0]!];
    const keys = storedKeys(set).map((k) => set.columns[k]!.column);
    out.push(`-- draft table of ${name} (RAP: draft table; columns of ${set.table.join('.')} + include sych_bdl_draft_admin_inc)
create table if not exists ${quote(d)} (like ${quote(set.table)} including defaults);
do $$ declare c record; begin
  -- a draft may be incomplete: only the key is mandatory
  for c in select column_name from information_schema.columns where table_schema = ${lit(ds!)} and table_name = ${lit(dt!)} and is_nullable = 'NO'
      and column_name not in (${keys.map(lit).join(', ')}) loop
    execute format('alter table %I.%I alter column %I drop not null', ${lit(ds!)}, ${lit(dt!)}, c.column_name);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = ${lit(quote(d))}::regclass and contype = 'p') then
    alter table ${quote(d)} add primary key (${keys.map((k) => `"${k}"`).join(', ')});
  end if;
end $$;
alter table ${quote(d)}
  add column if not exists draftentitycreationdatetime   timestamptz,
  add column if not exists draftentitylastchangedatetime timestamptz,
  add column if not exists draftadministrativedatauuid   uuid,
  add column if not exists draftentityoperationcode      char(1),
  add column if not exists hasactiveentity               boolean;
create index if not exists ${`"${dt}_admin_ix"`} on ${quote(d)} (draftadministrativedatauuid);`);
  }
  return `${out.join('\n')}\n`;
}

// ---------------------------------------------------------------------------------------------------- $metadata

const VOCABULARIES = {
  Common: ['com.sap.vocabularies.Common.v1', 'https://sap.github.io/odata-vocabularies/vocabularies/Common.xml'],
  UI: ['com.sap.vocabularies.UI.v1', 'https://sap.github.io/odata-vocabularies/vocabularies/UI.xml'],
  Core: ['Org.OData.Core.V1', 'https://oasis-tcs.github.io/odata-vocabularies/vocabularies/Org.OData.Core.V1.xml'],
} as const;

const ADMIN_PROPERTIES: [string, string, Record<string, string>][] = [
  ['DraftUUID', 'Edm.Guid', { Nullable: 'false' }],
  ['DraftEntityType', 'Edm.String', { MaxLength: '128' }],
  ['CreationDateTime', 'Edm.DateTimeOffset', { Precision: '3' }],
  ['CreatedByUser', 'Edm.String', { MaxLength: '256' }],
  ['DraftIsCreatedByMe', 'Edm.Boolean', {}],
  ['LastChangeDateTime', 'Edm.DateTimeOffset', { Precision: '3' }],
  ['LastChangedByUser', 'Edm.String', { MaxLength: '256' }],
  ['DraftIsLastChangedByMe', 'Edm.Boolean', {}],
  ['InProcessByUser', 'Edm.String', { MaxLength: '256' }],
  ['DraftIsProcessedByMe', 'Edm.Boolean', {}],
  ['DraftAccessType', 'Edm.String', { MaxLength: '1' }],
  ['DraftIsKeptByUser', 'Edm.Boolean', {}],
  ['CreatedByUserDescription', 'Edm.String', { MaxLength: '256' }],
  ['LastChangedByUserDescription', 'Edm.String', { MaxLength: '256' }],
  ['InProcessByUserDescription', 'Edm.String', { MaxLength: '256' }],
];

const local = (name = '') => name.slice(name.indexOf(':') + 1);
const kids = (el: Element, name?: string) => (el.elements ?? []).filter((e) => e.type === 'element' && (!name || local(e.name) === name));
const el = (name: string, attributes: Record<string, string> = {}, elements: Element[] = []): Element => ({ type: 'element', name, attributes, elements });

/** The draft roots of the option with their nodes, resolved through the container's navigation bindings. */
function draftTree(bindings: (set: string) => Record<string, string>, entitySets: DraftOptions<unknown>['entitySets']) {
  const parent = new Map<string, string>();
  for (const [name, e] of Object.entries(entitySets)) {
    for (const nav of e.compositions ?? []) {
      const target = bindings(name)[nav];
      if (!target) throw new Error(`[smart-kit-server] draft: ${name} has no navigation '${nav}' bound to an entity set`);
      if (!entitySets[target]) throw new Error(`[smart-kit-server] draft: ${name}/${nav} leads to ${target}, which has no draftTable`);
      parent.set(target, name);
    }
  }
  const out = new Map<string, { root: string; nodes: Set<string> }>();
  for (const name of Object.keys(entitySets).filter((x) => !parent.has(x))) {
    const nodes = new Set<string>();
    const visit = (set: string) => {
      for (const nav of entitySets[set]?.compositions ?? []) {
        const t = bindings(set)[nav]!;
        if (nodes.has(t)) continue;
        nodes.add(t);
        visit(t);
      }
    };
    visit(name);
    out.set(name, { root: name, nodes });
  }
  return out;
}

/** Adds the draft elements to $metadata (the merged document, before labels are filled in). */
export function draftMetadata(xml: string, entitySets: DraftOptions<unknown>['entitySets']): string {
  const doc = xml2js(xml, { compact: false, trim: true, ignoreComment: true }) as Element;
  const edmx = kids(doc, 'Edmx')[0]!;
  const ds = kids(edmx, 'DataServices')[0]!;
  const schema = kids(ds, 'Schema')[0]!;
  const ns = String(schema.attributes!.Namespace);
  const container = kids(schema, 'EntityContainer')[0];
  if (!container) throw new Error('[smart-kit-server] draft: $metadata has no EntityContainer');

  // vocabulary aliases (a reference is added when the document has none)
  const alias: Record<string, string> = {};
  for (const [name, [namespace, uri]] of Object.entries(VOCABULARIES)) {
    const inc = kids(edmx, 'Reference').flatMap((r) => kids(r, 'Include')).find((i) => i.attributes?.Namespace === namespace);
    if (inc) alias[name] = String(inc.attributes?.Alias || namespace);
    else {
      edmx.elements!.splice(edmx.elements!.indexOf(ds), 0, el('edmx:Reference', { Uri: uri }, [el('edmx:Include', { Namespace: namespace, Alias: name })]));
      alias[name] = name;
    }
  }

  const sets = new Map(kids(container, 'EntitySet').map((s) => [String(s.attributes!.Name), s]));
  const typeName = (s: Element) => String(s.attributes!.EntityType).split('.').pop()!;
  const bindings = (name: string) => {
    const s = sets.get(name);
    if (!s) throw new Error(`[smart-kit-server] draft: entity set '${name}' not found`);
    return Object.fromEntries(kids(s, 'NavigationPropertyBinding').map((b) => [String(b.attributes!.Path), String(b.attributes!.Target)]));
  };
  const tree = draftTree(bindings, entitySets);
  const types = new Map(kids(schema, 'EntityType').map((t) => [String(t.attributes!.Name), t]));
  const annotations: Element[] = [];
  const annotate = (target: string, terms: Element[]) => annotations.push(el('Annotations', { Target: target }, terms));
  const hidden = () => [el('Annotation', { Term: `${alias.UI}.Hidden`, Bool: 'true' }), el('Annotation', { Term: `${alias.Core}.Computed`, Bool: 'true' })];
  const actions: Element[] = [];
  const action = (name: string, type: string, params: [string, string][], returns = true) =>
    actions.push(
      el('Action', { Name: name, IsBound: 'true', ...(returns ? { EntitySetPath: '_it' } : {}) }, [
        el('Parameter', { Name: '_it', Type: `${ns}.${type}`, Nullable: 'false' }),
        ...params.map(([n, t]) => el('Parameter', { Name: n, Type: t })),
        ...(returns ? [el('ReturnType', { Type: `${ns}.${type}`, Nullable: 'false' })] : []),
      ]),
    );

  const done = new Set<string>();
  for (const { root, nodes } of tree.values()) {
    for (const setName of [root, ...nodes]) {
      if (done.has(setName)) throw new Error(`[smart-kit-server] draft: entity set '${setName}' belongs to two drafts`);
      done.add(setName);
      const set = sets.get(setName)!;
      const tn = typeName(set);
      const type = types.get(tn);
      if (!type) throw new Error(`[smart-kit-server] draft: entity type '${tn}' of ${setName} not found`);
      kids(type, 'Key')[0]!.elements!.push(el('PropertyRef', { Name: 'IsActiveEntity' }));
      const firstNav = type.elements!.findIndex((e) => local(e.name) === 'NavigationProperty');
      const props = [
        el('Property', { Name: 'IsActiveEntity', Type: 'Edm.Boolean', Nullable: 'false', DefaultValue: 'true' }),
        el('Property', { Name: 'HasActiveEntity', Type: 'Edm.Boolean', Nullable: 'false', DefaultValue: 'false' }),
        el('Property', { Name: 'HasDraftEntity', Type: 'Edm.Boolean', Nullable: 'false', DefaultValue: 'false' }),
        el('Property', { Name: 'DraftAdministrativeData_DraftUUID', Type: 'Edm.Guid' }),
      ];
      type.elements!.splice(firstNav < 0 ? type.elements!.length : firstNav, 0, ...props);
      type.elements!.push(
        el('NavigationProperty', { Name: 'DraftAdministrativeData', Type: `${ns}.DraftAdministrativeData` }, [
          el('ReferentialConstraint', { Property: 'DraftAdministrativeData_DraftUUID', ReferencedProperty: 'DraftUUID' }),
        ]),
        el('NavigationProperty', { Name: 'SiblingEntity', Type: `${ns}.${tn}` }),
      );
      set.elements = [
        ...(set.elements ?? []),
        el('NavigationPropertyBinding', { Path: 'DraftAdministrativeData', Target: 'DraftAdministrativeData' }),
        el('NavigationPropertyBinding', { Path: 'SiblingEntity', Target: setName }),
      ];
      for (const p of ['IsActiveEntity', 'HasActiveEntity', 'HasDraftEntity', 'DraftAdministrativeData_DraftUUID']) annotate(`${ns}.${tn}/${p}`, hidden());
      const target = `${ns}.${container.attributes!.Name}/${setName}`;
      const prepare = el('PropertyValue', { Property: 'PreparationAction', String: `${ns}.${DRAFT_ACTIONS.prepare}` });
      if (setName === root) {
        annotate(target, [
          el('Annotation', { Term: `${alias.Common}.DraftRoot` }, [
            el('Record', { Type: `${alias.Common}.DraftRootType` }, [
              el('PropertyValue', { Property: 'ActivationAction', String: `${ns}.${DRAFT_ACTIONS.activate}` }),
              el('PropertyValue', { Property: 'DiscardAction', String: `${ns}.${DRAFT_ACTIONS.discard}` }),
              el('PropertyValue', { Property: 'EditAction', String: `${ns}.${DRAFT_ACTIONS.edit}` }),
              prepare,
              el('PropertyValue', { Property: 'ResumeAction', String: `${ns}.${DRAFT_ACTIONS.resume}` }),
            ]),
          ]),
        ]);
        action(DRAFT_ACTIONS.edit, tn, [['PreserveChanges', 'Edm.Boolean']]);
        action(DRAFT_ACTIONS.activate, tn, []);
        action(DRAFT_ACTIONS.discard, tn, [], false);
        action(DRAFT_ACTIONS.resume, tn, []);
      } else {
        annotate(target, [el('Annotation', { Term: `${alias.Common}.DraftNode` }, [el('Record', { Type: `${alias.Common}.DraftNodeType` }, [prepare])])]);
      }
      action(DRAFT_ACTIONS.prepare, tn, [['SideEffectsQualifier', 'Edm.String']]);
    }
  }

  if (!types.has('DraftAdministrativeData')) {
    const admin = el('EntityType', { Name: 'DraftAdministrativeData' }, [
      el('Key', {}, [el('PropertyRef', { Name: 'DraftUUID' })]),
      ...ADMIN_PROPERTIES.map(([n, t, f]) => el('Property', { Name: n, Type: t, ...f })),
    ]);
    schema.elements!.splice(schema.elements!.indexOf(container), 0, admin);
    container.elements = [...(container.elements ?? []), el('EntitySet', { Name: 'DraftAdministrativeData', EntityType: `${ns}.DraftAdministrativeData` })];
    annotate(`${ns}.DraftAdministrativeData/DraftUUID`, hidden());
  }
  schema.elements!.splice(schema.elements!.indexOf(container), 0, ...actions);
  schema.elements!.push(...annotations);
  return `<?xml version="1.0" encoding="utf-8"?>\n${js2xml({ elements: doc.elements!.filter((e) => e.type === 'element') }, { spaces: 0 })}`;
}

// ---------------------------------------------------------------------------------------------------- run time

/** A composition below a draft entity set (parent property -> child property pairs stored in both tables). */
export interface DraftComposition {
  navigation: string;
  target: string;
  pairs: JoinPair[];
}

/** Values for SQL, cast per Edm type (fixed list). A draft may hold nulls where the entity may not. */
function cast(set: EntitySetInfo, prop: string): string {
  const t = set.columns[prop]!.edmType;
  if (['Edm.Byte', 'Edm.SByte', 'Edm.Int16', 'Edm.Int32', 'Edm.Int64'].includes(t)) return 'bigint';
  switch (t) {
    case 'Edm.Decimal': return 'numeric';
    case 'Edm.Double': case 'Edm.Single': return 'double precision';
    case 'Edm.Boolean': return 'boolean';
    case 'Edm.Date': return 'date';
    case 'Edm.DateTimeOffset': return 'timestamptz';
    case 'Edm.TimeOfDay': return 'time';
    case 'Edm.Guid': return 'uuid';
    default: return 'text';
  }
}
const value = (set: EntitySetInfo, prop: string, v: unknown): Sql =>
  v === null || v === undefined || (v === '' && set.columns[prop]!.edmType !== 'Edm.String')
    ? sql`null`
    : sql`${typeof v === 'boolean' ? v : String(v)}::${sql.raw(cast(set, prop))}`;

interface DraftRow {
  row: Row;
  op: string;
  hasActive: boolean;
}

/** The administrative data of a draft and whether its exclusive lock still holds. */
interface Admin {
  draft_uuid: string;
  created_by: string;
  in_process_by: string;
  locked: boolean;
  active_document_etag: string | null;
}

export class Drafts<C> {
  readonly compositions = new Map<string, DraftComposition[]>();
  private readonly tables = new Map<string, Sql>();
  private readonly A: Sql;
  private readonly timeout: number;
  private readonly lifetimeDays: number;

  constructor(readonly schema: ServiceSchema, readonly options: DraftOptions<C>) {
    draftSets(schema, options as DraftOptions<unknown>);
    this.A = sql.id(...tableName(options.adminTable ?? 'smart_kit.draft_admin', 'adminTable'));
    this.timeout = options.lockTimeout ?? 900;
    this.lifetimeDays = options.lifetimeDays ?? 28;
    for (const [name, e] of Object.entries(options.entitySets)) {
      this.tables.set(name, sql.id(...tableName(e.draftTable, 'draftTable')));
      this.compositions.set(name, (e.compositions ?? []).map((nav) => {
        const n = schema.entitySets[name]!.navigations[nav]!;
        if (!n.join) throw new Error(`[smart-kit-server] draft: navigation '${nav}' of ${name} has no join`);
        return { navigation: nav, target: n.target, pairs: n.join.filter((p) => p.value === undefined && !p.different && p.source !== 'IsActiveEntity') };
      }));
    }
  }

  /** DDL of the draft tables and the administrative data. */
  ddl(): string {
    return draftDdl(this.schema, this.options as DraftOptions<unknown>);
  }

  private D(set: EntitySetInfo): Sql {
    const t = this.tables.get(set.name);
    if (!t) throw new Error(`[smart-kit-server] draft: ${set.name} has no draft table`);
    return t;
  }

  private cols(set: EntitySetInfo, alias?: string): Sql {
    return sql.join(storedProperties(set).map((p) => (alias ? sql.id(alias, set.columns[p]!.column) : sql.id(set.columns[p]!.column))));
  }

  private keyCond(set: EntitySetInfo, alias: string, key: Row): Sql {
    return sql.join(storedKeys(set).map((k) => sql`${sql.id(alias, set.columns[k]!.column)} = ${value(set, k, key[k])}`), sql` and `);
  }

  /** "The exclusive lock holds": in process by someone, changed within the lock timeout. */
  private lockHolds(alias: string): Sql {
    return sql`(${sql.id(alias, 'in_process_by')} <> '' and ${sql.id(alias, 'in_process_since')} > now() - make_interval(secs => ${this.timeout}))`;
  }

  /** The FROM of a draft-enabled set (its table and the user's drafts) or of DraftAdministrativeData; else undefined. */
  fromOf(set: EntitySetInfo, user: string): Sql | undefined {
    if (set.draftAdministrativeData) {
      const me = (c: string) => sql`(a.${sql.id(c)} = ${user})`;
      const inProcessBy = sql`(case when ${this.lockHolds('a')} then a.in_process_by else '' end)`;
      return sql`(select a.draft_uuid as "DraftUUID", a.draft_entity as "DraftEntityType", a.created_at as "CreationDateTime",
        a.created_by as "CreatedByUser", ${me('created_by')} as "DraftIsCreatedByMe", a.last_changed_at as "LastChangeDateTime",
        a.last_changed_by as "LastChangedByUser", ${me('last_changed_by')} as "DraftIsLastChangedByMe", ${inProcessBy} as "InProcessByUser",
        (${inProcessBy} = ${user}) as "DraftIsProcessedByMe", a.access_type as "DraftAccessType", false as "DraftIsKeptByUser",
        a.created_by as "CreatedByUserDescription", a.last_changed_by as "LastChangedByUserDescription", ${inProcessBy} as "InProcessByUserDescription"
        from ${this.A} as a)`;
    }
    if (!set.draft || !this.tables.has(set.name)) return undefined;
    const D = this.D(set);
    const match = sql.join(storedKeys(set).map((k) => sql`d.${sql.id(set.columns[k]!.column)} = t.${sql.id(set.columns[k]!.column)}`), sql` and `);
    return sql`(select ${this.cols(set, 't')}, true as "IsActiveEntity", false as "HasActiveEntity", (x.u is not null) as "HasDraftEntity", x.u as "DraftAdministrativeData_DraftUUID"
        from ${sql.id(...set.table)} as t left join lateral (select d.draftadministrativedatauuid as u from ${D} as d where ${match} limit 1) as x on true
      union all
      select ${this.cols(set, 'd')}, false, coalesce(d.hasactiveentity, false), false, d.draftadministrativedatauuid
        from ${D} as d join ${this.A} as a on a.draft_uuid = d.draftadministrativedatauuid
        where d.draftentityoperationcode not in ('D', 'L') and a.created_by = ${user})`;
  }

  // ------------------------------------------------------------------------------------------------ helpers

  private rowOf(set: EntitySetInfo, r: Row): Row {
    return Object.fromEntries(storedProperties(set).map((p) => [p, r[set.columns[p]!.column] ?? null]));
  }

  /** The draft row of a key in a draft table (any operation code), with its draft's administrative data. */
  private async draftRow(db: Db, set: EntitySetInfo, key: Row): Promise<(DraftRow & { admin: Admin }) | undefined> {
    const r = await sql<Row>`select to_jsonb(d) as data, d.draftentityoperationcode, d.hasactiveentity, d.draftadministrativedatauuid, a.created_by, a.in_process_by,
      ${this.lockHolds('a')} as locked, a.active_document_etag
      from ${this.D(set)} as d join ${this.A} as a on a.draft_uuid = d.draftadministrativedatauuid where ${this.keyCond(set, 'd', key)}`.execute(db);
    const x = r.rows[0];
    if (!x) return undefined;
    return {
      row: this.rowOf(set, x.data as Row), op: String(x.draftentityoperationcode), hasActive: x.hasactiveentity === true,
      admin: { draft_uuid: String(x.draftadministrativedatauuid), created_by: String(x.created_by), in_process_by: String(x.in_process_by), locked: x.locked === true, active_document_etag: (x.active_document_etag as string | null) ?? null },
    };
  }

  /** Inserts a draft row (values of the entity's properties). */
  private async insert(db: Db, set: EntitySetInfo, uuid: string, row: Row, op: string, hasActive: boolean) {
    const props = storedProperties(set);
    await sql`insert into ${this.D(set)} (${this.cols(set)}, draftentitycreationdatetime, draftentitylastchangedatetime, draftadministrativedatauuid, draftentityoperationcode, hasactiveentity)
      values (${sql.join(props.map((p) => value(set, p, row[p])))}, now(), now(), ${uuid}::uuid, ${op}, ${hasActive})`.execute(db);
  }

  /** The changed values of a draft row; `op` the new operation code (default: N becomes U, others stay). */
  private async write(db: Db, set: EntitySetInfo, row: Row, op?: string) {
    const props = storedProperties(set).filter((p) => !storedKeys(set).includes(p));
    const code = op ? sql`${op}` : sql`(case when draftentityoperationcode = 'N' then 'U' else draftentityoperationcode end)`;
    await sql`update ${this.D(set)} as d set ${sql.join(props.map((p) => sql`${sql.id(set.columns[p]!.column)} = ${value(set, p, row[p])}`))},
      draftentitylastchangedatetime = now(), draftentityoperationcode = ${code} where ${this.keyCond(set, 'd', row)}`.execute(db);
  }

  /** A change of the draft: last changed, and the exclusive lock extended (RAP: the lock lasts while the user works). */
  private async touch(db: Db, uuid: string, user: string) {
    await sql`update ${this.A} set last_changed_by = ${user}, last_changed_at = now(), in_process_by = ${user}, in_process_since = now() where draft_uuid = ${uuid}::uuid`.execute(db);
  }

  private async newAdmin(db: Db, set: EntitySetInfo, user: string, etag: unknown): Promise<string> {
    const uuid = crypto.randomUUID();
    await sql`insert into ${this.A} (draft_uuid, draft_entity, created_at, created_by, last_changed_at, last_changed_by, active_document_etag, in_process_by, in_process_since)
      values (${uuid}::uuid, ${set.typeName}, now(), ${user}, now(), ${user}, ${etag === undefined || etag === null ? null : String(etag)}, ${user}, now())`.execute(db);
    return uuid;
  }

  /** Discards the drafts not changed within their lifetime (RAP: the draft life-cycle service, P28D by default). */
  private async purgeExpired(db: Db) {
    const old = await sql<{ draft_uuid: string }>`select draft_uuid from ${this.A} where last_changed_at < now() - make_interval(days => ${this.lifetimeDays})`.execute(db);
    for (const r of old.rows) await this.discardAll(db, String(r.draft_uuid));
  }

  /** Deletes a whole draft: its rows in every draft table, then its administrative data. */
  private async discardAll(db: Db, uuid: string) {
    for (const t of this.tables.values()) await sql`delete from ${t} where draftadministrativedatauuid = ${uuid}::uuid`.execute(db);
    await sql`delete from ${this.A} where draft_uuid = ${uuid}::uuid`.execute(db);
  }

  private keyOf(set: EntitySetInfo, row: Row, active: boolean): Row {
    return { ...Object.fromEntries(storedKeys(set).map((k) => [k, row[k]])), IsActiveEntity: active };
  }

  /** Draft rows of a composition below a parent row (all operation codes), in their order of creation. */
  private async children(db: Db, c: DraftComposition, parentSet: EntitySetInfo, parent: Row): Promise<DraftRow[]> {
    const target = this.schema.entitySets[c.target]!;
    const conds = [sql`d.draftadministrativedatauuid = ${String(parent.DraftAdministrativeData_DraftUUID ?? '')}::uuid`,
      ...c.pairs.map((p) => sql`d.${sql.id(target.columns[p.target]!.column)} = ${value(parentSet, p.source, parent[p.source])}`)];
    // to_jsonb: the values as the service writes them (ISO dates), not as the driver parses them
    const r = await sql<Row>`select to_jsonb(d) as data from ${this.D(target)} as d where ${sql.join(conds, sql` and `)} order by d.draftentitycreationdatetime`.execute(db);
    return r.rows.map(({ data }) => {
      const x = data as Row;
      return { row: { ...this.rowOf(target, x), DraftAdministrativeData_DraftUUID: x.draftadministrativedatauuid }, op: String(x.draftentityoperationcode), hasActive: x.hasactiveentity === true };
    });
  }

  private checkKey(set: EntitySetInfo, row: Row) {
    const missing = storedKeys(set).filter((k) => row[k] === undefined || row[k] === null || row[k] === '');
    if (missing.length) throw badRequest('DraftKeyMissing', `A new draft of ${set.name} needs its key (${missing.join(', ')}): set it in beforeCreate (or use Edm.Guid keys).`, missing[0]);
  }

  // ------------------------------------------------------------------------------------------------ writes

  /** A new draft: a root (POST to the entity set, operation C) or a node below a draft (C, or R over a deleted one). */
  async create(db: Db, user: string, set: EntitySetInfo, data: Row, parent?: Row): Promise<Row> {
    this.checkKey(set, data);
    await this.purgeExpired(db);
    let existing = await this.draftRow(db, set, data);
    // RAP uniqueness check: a key held by another user's draft in its optimistic phase is free again (that draft is discarded)
    if (existing && existing.admin.created_by !== user && !existing.admin.locked) {
      await this.discardAll(db, existing.admin.draft_uuid);
      existing = undefined;
    }
    if (!parent) {
      const active = await sql`select 1 from ${sql.id(...set.table)} as t where ${this.keyCond(set, 't', data)}`.execute(db);
      if (active.rows.length || existing) throw new ODataServerError(409, 'DuplicateKey', 'An entity with this key already exists.');
      const uuid = await this.newAdmin(db, set, user, undefined);
      await this.insert(db, set, uuid, data, 'C', false);
      return this.keyOf(set, data, false);
    }
    const uuid = String(parent.DraftAdministrativeData_DraftUUID);
    if (existing && !(['D', 'L'].includes(existing.op) && existing.admin.draft_uuid === uuid)) throw new ODataServerError(409, 'DuplicateKey', 'An entity with this key already exists.');
    if (existing) await this.write(db, set, data, 'R');
    else await this.insert(db, set, uuid, data, 'C', false);
    await this.touch(db, uuid, user);
    return this.keyOf(set, data, false);
  }

  /** Stores the values of a draft row after a change (and the hooks): operation N becomes U. */
  async store(db: Db, user: string, set: EntitySetInfo, current: Row, data: Row): Promise<Row> {
    await this.write(db, set, { ...data, ...this.keyOf(set, current, false) });
    await this.touch(db, String(current.DraftAdministrativeData_DraftUUID), user);
    return this.keyOf(set, current, false);
  }

  /**
   * Deletes in a draft. A root: the whole draft (Discard). A node and the nodes below it: a new one (C) is removed,
   * one of the active entity is marked deleted (D; R becomes L) and deleted by Activate.
   */
  async remove(db: Db, user: string, set: EntitySetInfo, current: Row) {
    const uuid = String(current.DraftAdministrativeData_DraftUUID);
    if (set.draft?.root) return this.discardAll(db, uuid);
    const drop = async (s: EntitySetInfo, row: Row, op: string) => {
      for (const c of this.compositions.get(s.name) ?? []) {
        for (const child of await this.children(db, c, s, { ...row, DraftAdministrativeData_DraftUUID: uuid })) {
          if (!['D', 'L'].includes(child.op)) await drop(this.schema.entitySets[c.target]!, child.row, child.op);
        }
      }
      if (op === 'C') await sql`delete from ${this.D(s)} as d where ${this.keyCond(s, 'd', row)}`.execute(db);
      else await sql`update ${this.D(s)} as d set draftentityoperationcode = ${op === 'R' ? 'L' : 'D'}, draftentitylastchangedatetime = now() where ${this.keyCond(s, 'd', row)}`.execute(db);
    };
    const own = await this.draftRow(db, set, current);
    await drop(set, current, own?.op ?? 'C');
    await this.touch(db, uuid, user);
  }

  /** Discard (RAP): the whole draft of a root. */
  async discard(db: Db, set: EntitySetInfo, current: Row) {
    if (!set.draft?.root) throw badRequest('InvalidBinding', `${DRAFT_ACTIONS.discard} is bound to draft roots.`);
    await this.discardAll(db, String(current.DraftAdministrativeData_DraftUUID));
  }

  /**
   * Resume (RAP): the owner of a draft whose lock expired takes the exclusive lock again — only while the active
   * object is unchanged since Edit (total ETag); otherwise the draft is outdated (409).
   */
  async resume(db: Db, user: string, set: EntitySetInfo, current: Row, read: (set: EntitySetInfo, key: Row) => Promise<Row | undefined>): Promise<Row> {
    if (!set.draft?.root) throw badRequest('InvalidBinding', `${DRAFT_ACTIONS.resume} is bound to draft roots.`);
    await this.checkTotalEtag(db, set, current, read);
    await this.touch(db, String(current.DraftAdministrativeData_DraftUUID), user);
    return this.keyOf(set, current, false);
  }

  /**
   * Edit (RAP): copies the active root and its compositions into a new draft (operation N) and locks it for the user.
   * The user's own draft is kept with PreserveChanges (and locked again); another user's draft refuses while its lock
   * holds (409 locked), and after it (optimistic phase) refuses with PreserveChanges (409 unsaved changes) or is
   * discarded without.
   */
  async edit(db: Db, user: string, set: EntitySetInfo, current: Row, preserveChanges: boolean): Promise<Row> {
    if (!set.draft?.root) throw badRequest('InvalidBinding', `${DRAFT_ACTIONS.edit} is bound to draft roots.`);
    if (current.IsActiveEntity === false) return this.keyOf(set, current, false);
    await this.purgeExpired(db);
    const existing = await this.draftRow(db, set, current);
    if (existing) {
      // RAP Edit: PreserveChanges true refuses while a draft exists (FE then edits the user's own draft, or asks
      // before overwriting another user's unsaved changes); false overwrites it — not while another user holds the lock
      const a = existing.admin;
      if (a.created_by !== user && a.locked) throw new ODataServerError(409, 'DraftLocked', `The object is locked: ${a.in_process_by} is editing it.`);
      if (preserveChanges) {
        throw a.created_by === user
          ? new ODataServerError(409, 'DraftExists', 'You already have a draft of this object.')
          : new ODataServerError(409, 'DraftUnsavedChanges', `${a.created_by} has unsaved changes of the object.`);
      }
      await this.discardAll(db, a.draft_uuid);
    }
    const uuid = await this.newAdmin(db, set, user, set.etag ? current[set.etag] : undefined);
    const copy = async (s: EntitySetInfo, where: Sql): Promise<Row[]> => {
      const r = await sql<Row>`insert into ${this.D(s)} as x (${this.cols(s)}, draftentitycreationdatetime, draftentitylastchangedatetime, draftadministrativedatauuid, draftentityoperationcode, hasactiveentity)
        select ${this.cols(s, 't')}, now(), now(), ${uuid}::uuid, 'N', true from ${sql.id(...s.table)} as t where ${where} returning to_jsonb(x) as data`.execute(db);
      const rows = r.rows.map((x) => this.rowOf(s, x.data as Row));
      for (const row of rows) {
        for (const c of this.compositions.get(s.name) ?? []) {
          const target = this.schema.entitySets[c.target]!;
          const conds = c.pairs.map((p) => sql`t.${sql.id(target.columns[p.target]!.column)} = ${value(s, p.source, row[p.source])}`);
          if (conds.length) await copy(target, sql.join(conds, sql` and `));
        }
      }
      return rows;
    };
    await copy(set, this.keyCond(set, 't', current));
    return this.keyOf(set, current, false);
  }

  /** Deleting an active root another user is editing is refused (lock); the user's own draft goes with it. */
  async beforeActiveDelete(db: Db, user: string, set: EntitySetInfo, current: Row) {
    const existing = await this.draftRow(db, set, current);
    if (!existing) return;
    if (existing.admin.created_by !== user && existing.admin.locked) throw new ODataServerError(409, 'DraftLocked', `The object is locked: ${existing.admin.in_process_by} is editing it.`);
    await this.discardAll(db, existing.admin.draft_uuid);
  }

  /**
   * Activate (RAP): writes the draft with the application's rules, per operation code — C create, U update (the
   * properties that may change and differ), R update or create, D / L delete, N only its nodes — and discards the draft.
   * The root's ETag must still be the one Edit saw (RAP total ETag). Returns the active root's key.
   */
  /** The root's ETag must still be the one Edit saw (RAP total ETag); 409 when the active object changed since. */
  private async checkTotalEtag(db: Db, set: EntitySetInfo, current: Row, read: (set: EntitySetInfo, key: Row) => Promise<Row | undefined>) {
    const own = await this.draftRow(db, set, current);
    if (!own?.hasActive || !set.etag || own.admin.active_document_etag === null) return;
    const active = await read(set, this.keyOf(set, current, true));
    if (!active) throw new ODataServerError(409, 'ActiveEntityGone', `The ${set.name} entity of the draft no longer exists.`);
    if (String(active[set.etag]) !== own.admin.active_document_etag) throw new ODataServerError(409, 'ActiveEntityChanged', 'The object was changed by someone else after the draft was created.');
  }

  /** Refuses a change of an active root (e.g. a bound action) while another user holds the draft's exclusive lock. */
  async checkNotLocked(db: Db, user: string, set: EntitySetInfo, current: Row) {
    if (!set.draft?.root) return;
    const existing = await this.draftRow(db, set, current);
    if (existing && existing.admin.created_by !== user && existing.admin.locked) throw new ODataServerError(409, 'DraftLocked', `The object is locked: ${existing.admin.in_process_by} is editing it.`);
  }

  async activate(db: Db, set: EntitySetInfo, current: Row, w: ActiveWrites): Promise<Row> {
    if (!set.draft?.root) throw badRequest('InvalidBinding', `${DRAFT_ACTIONS.activate} is bound to draft roots.`);
    if (current.IsActiveEntity !== false) throw badRequest('NotADraft', `${DRAFT_ACTIONS.activate} is called on a draft (IsActiveEntity=false).`);
    const uuid = String(current.DraftAdministrativeData_DraftUUID);
    const own = (await this.draftRow(db, set, current))!;
    const draftRoot = { ...own.row, DraftAdministrativeData_DraftUUID: uuid };
    await this.checkTotalEtag(db, set, current, w.read);
    const activeRoot = await this.saveOne(set, own.row, own.hasActive ? 'U' : 'C', w);
    const removeTree = async (s: EntitySetInfo, draft: Row) => {
      for (const c of this.compositions.get(s.name) ?? []) for (const ch of await this.children(db, c, s, draft)) await removeTree(this.schema.entitySets[c.target]!, ch.row);
      const active = await w.read(s, this.keyOf(s, draft, true));
      if (active) await w.remove(s, active);
    };
    const tree = async (s: EntitySetInfo, draftParent: Row, activeParent: Row) => {
      for (const c of this.compositions.get(s.name) ?? []) {
        const target = this.schema.entitySets[c.target]!;
        for (const ch of await this.children(db, c, s, draftParent)) {
          if (ch.op === 'D' || ch.op === 'L') {
            if (ch.hasActive) await removeTree(target, ch.row);
            continue;
          }
          const saved = await this.saveOne(target, ch.row, ch.op === 'R' ? (ch.hasActive ? 'U' : 'C') : ch.op, w, { set: s, row: activeParent, pairs: c.pairs });
          await tree(target, ch.row, saved);
        }
      }
    };
    await tree(set, draftRoot, activeRoot);
    await this.discardAll(db, uuid);
    return this.keyOf(set, activeRoot, true);
  }

  /** Writes one draft row to its entity (operation C, U or N); returns the active entity afterwards. */
  private async saveOne(set: EntitySetInfo, draft: Row, op: string, w: ActiveWrites, parent?: { set: EntitySetInfo; row: Row; pairs: JoinPair[] }): Promise<Row> {
    let key = this.keyOf(set, draft, true);
    if (op === 'C') {
      const data = Object.fromEntries(w.creatable(set).filter((p) => draft[p] !== undefined && draft[p] !== null).map((p) => [p, draft[p]]));
      key = await w.create(set, data, parent && { entitySet: parent.set.name, row: parent.row, pairs: parent.pairs });
    } else if (op === 'U') {
      const current = await w.read(set, key);
      if (!current) throw new ODataServerError(409, 'ActiveEntityGone', `The ${set.name} entity of the draft no longer exists.`);
      const patch = Object.fromEntries(w.updatable(set).filter((p) => String(draft[p] ?? '\0') !== String(current[p] ?? '\0')).map((p) => [p, draft[p] ?? null]));
      if (Object.keys(patch).length) key = await w.update(set, current, patch);
    }
    return (await w.read(set, key)) ?? { ...draft, ...key };
  }
}

/** The active writes of the Writer that Activate uses (the application's hooks run as for requests). */
export interface ActiveWrites {
  read(set: EntitySetInfo, key: Row): Promise<Row | undefined>;
  create(set: EntitySetInfo, data: Row, parent?: { entitySet: string; row: Row; pairs: JoinPair[] }): Promise<Row>;
  update(set: EntitySetInfo, current: Row, patch: Row): Promise<Row>;
  remove(set: EntitySetInfo, current: Row): Promise<void>;
  creatable(set: EntitySetInfo): string[];
  updatable(set: EntitySetInfo): string[];
}
