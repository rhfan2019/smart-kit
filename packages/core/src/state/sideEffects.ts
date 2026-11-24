/**
 * Common.SideEffects at run time (D61), after sap.fe.core: `controllerextensions/SideEffects` (field changes, field
 * groups, failed requests) and `services/SideEffectsServiceFactory` (sources, targets, navigation properties).
 *
 * - A field change: the SideEffects whose source is the field's property (SourceProperties, resolved from the
 *   annotated type, also through navigations) or the field's entity (SourceEntities) apply. They run on the context
 *   of the annotated type: the field's entity or one of its parents, at most two levels up
 *   (`getContextForSideEffects`). Immediately when the source is an entity or the only source property; otherwise
 *   when the focus leaves the fields of the SideEffects (the field group; `$$ImmediateRequest`).
 * - Entities created or deleted in a collection navigation (a sub-table): the SideEffects of the parent with that
 *   navigation as SourceEntities, or with one source property below it (`requestSideEffectsForNavigationProperty`).
 * - Requesting: TriggerAction first (bound to the context), then the targets are read again: properties of the
 *   context itself in one read, a navigation's entities (a collection: its table; single-valued: the context) as a
 *   refresh. A failed request is repeated with the next change on the same context (`registerFailedSideEffects`).
 * - Only for drafts: the change has to be on the server first (FE: the PATCH of the $auto group; direct save keeps
 *   changes on the client, D55, and has nothing to read).
 */
import type { DataProvider } from '../data/provider';
import type { MetaModel, SideEffectsModel } from '../model/types';
import type { EntityPath } from '../query/entityPath';
import type { Row } from '../query/request';

/** A context of a field: the entity it belongs to and the parents above it (page entity of a sub-table row). */
export interface SideEffectsContext {
  /** Qualified entity type name. */
  typeName: string;
  path: EntityPath;
  parent?: SideEffectsContext;
}

export interface SideEffectsListener {
  /** Properties of an entity were read again (only the targets). */
  entity?(path: EntityPath, values: Row): void;
  /** The entities of a collection navigation (`<entity path>/<navigation>`) or a whole entity are to be read again. */
  refresh?(path: EntityPath): void;
  /** A request failed (e.g. the trigger action). */
  error?(error: unknown): void;
}

interface Applicable {
  sideEffects: SideEffectsModel;
  context: SideEffectsContext;
  immediate: boolean;
}

/** The entity type at the end of a navigation path from `typeName`, or undefined. */
function navigationTarget(model: MetaModel, typeName: string, path: string): string | undefined {
  let type = model.entityTypes[typeName];
  for (const seg of path.split('/')) {
    const nav = type?.navigations[seg];
    if (!nav) return undefined;
    type = model.entityTypes[nav.targetType];
  }
  return type?.fullName;
}

/** The type and property a source property path ends at. */
function sourceTarget(model: MetaModel, typeName: string, path: string): { typeName?: string; property: string } {
  const segs = path.split('/');
  const property = segs.pop()!;
  return { typeName: segs.length ? navigationTarget(model, typeName, segs.join('/')) : typeName, property };
}

/** The context of the annotated type: the field's or one of its parents, at most two levels up (FE). */
function contextFor(ctx: SideEffectsContext, typeName: string): SideEffectsContext | undefined {
  let c: SideEffectsContext | undefined = ctx;
  for (let level = 0; c && level <= 2; level++, c = c.parent) if (c.typeName === typeName) return c;
  return undefined;
}

/** The SideEffects a change of `property` of the field's entity starts, on their contexts. */
export function sideEffectsOfField(model: MetaModel, ctx: SideEffectsContext, property: string): Applicable[] {
  const out: Applicable[] = [];
  for (const type of Object.values(model.entityTypes)) {
    for (const se of type.sideEffects ?? []) {
      // a changed property of an entity of a source navigation (SourceEntities or SourceEntitiesUpdated)
      const entitySource = [...se.sourceEntities, ...(se.sourceEntitiesUpdated ?? [])].some((n) => navigationTarget(model, type.fullName, n) === ctx.typeName);
      const propertySource = se.sourceProperties.some((p) => {
        const t = sourceTarget(model, type.fullName, p);
        return t.typeName === ctx.typeName && t.property === property;
      });
      if (!entitySource && !propertySource) continue;
      const context = contextFor(ctx, type.fullName);
      if (!context) continue;
      out.push({ sideEffects: se, context, immediate: entitySource || se.sourceProperties.length === 1 });
    }
  }
  return out;
}

/**
 * The SideEffects of `ctx`'s type started by created or deleted entities of a collection navigation: SourceEntities,
 * SourceEntitiesInserted / SourceEntitiesDeleted for the operation, or the only source property below it.
 */
export function sideEffectsOfNavigation(model: MetaModel, ctx: SideEffectsContext, navigation: string, operation?: 'insert' | 'delete'): SideEffectsModel[] {
  const prefix = `${navigation}/`;
  return (model.entityTypes[ctx.typeName]?.sideEffects ?? []).filter(
    (se) =>
      se.sourceEntities.includes(navigation) ||
      (operation === 'insert' && Boolean(se.sourceEntitiesInserted?.includes(navigation))) ||
      (operation === 'delete' && Boolean(se.sourceEntitiesDeleted?.includes(navigation))) ||
      (se.sourceProperties.length === 1 && se.sourceProperties.some((p) => p.startsWith(prefix) && !p.slice(prefix.length).includes('/'))),
  );
}

/** Field group names (deferred SideEffects) of a field: the fields sharing one start them when the focus leaves them. */
export function sideEffectsGroupsOf(model: MetaModel, ctx: SideEffectsContext, property: string): string[] {
  return sideEffectsOfField(model, ctx, property).filter((a) => !a.immediate).map((a) => a.sideEffects.name);
}

/** Runs the SideEffects of a draft editing session. */
export class SideEffectsRuntime {
  private readonly listeners = new Set<SideEffectsListener>();
  /** Deferred SideEffects by field group name, per context path (FE `_registeredFieldGroupMap`). */
  private readonly deferred = new Map<string, Applicable & { after: Promise<unknown> }>();
  /** Failed SideEffects per context path, repeated with the next change there. */
  private readonly failed = new Map<string, { context: SideEffectsContext; list: SideEffectsModel[] }>();
  private readonly running = new Set<Promise<unknown>>();

  constructor(private readonly model: MetaModel, private readonly provider: DataProvider) {}

  subscribe(listener: SideEffectsListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Whether a property of an entity type is a source of any SideEffects (the change is sent at once then). */
  isSource(ctx: SideEffectsContext, property: string): boolean {
    return sideEffectsOfField(this.model, ctx, property).length > 0;
  }

  /**
   * A field changed; `sent` resolves when the change is in the draft (rejects: the change failed, nothing runs).
   * Immediate SideEffects are requested then, deferred ones wait for `fieldGroupLeft`.
   */
  async fieldChanged(ctx: SideEffectsContext, property: string, sent: Promise<unknown>): Promise<void> {
    const all = sideEffectsOfField(this.model, ctx, property);
    for (const a of all.filter((x) => !x.immediate)) {
      const id = `${a.sideEffects.name}_${a.context.path}`;
      if (!this.deferred.has(id)) this.deferred.set(id, { ...a, after: sent });
    }
    try {
      await sent;
    } catch {
      return;
    }
    const byContext = new Map<string, { context: SideEffectsContext; list: SideEffectsModel[] }>();
    const add = (context: SideEffectsContext, se: SideEffectsModel) => {
      const entry = byContext.get(context.path) ?? { context, list: [] };
      if (!entry.list.some((x) => x.name === se.name)) entry.list.push(se);
      byContext.set(context.path, entry);
    };
    for (const a of all.filter((x) => x.immediate)) add(a.context, a.sideEffects);
    // failed SideEffects of the field's context and the contexts above it are repeated
    for (let c: SideEffectsContext | undefined = ctx; c; c = c.parent) {
      const f = this.failed.get(c.path);
      if (!f) continue;
      this.failed.delete(c.path);
      for (const se of f.list) add(f.context, se);
    }
    await Promise.all([...byContext.values()].map((e) => this.request(e.list, e.context)));
  }

  /** The focus left the fields of these field groups (FE validateFieldGroup): their deferred SideEffects run. */
  async fieldGroupLeft(groups: string[]): Promise<void> {
    const due = [...this.deferred.entries()].filter(([id]) => groups.some((g) => id.startsWith(`${g}_`)));
    for (const [id] of due) this.deferred.delete(id);
    await Promise.all(
      due.map(async ([, a]) => {
        try {
          await a.after;
        } catch {
          return;
        }
        await this.request([a.sideEffects], a.context);
      }),
    );
  }

  /** All deferred SideEffects of the session (FE handlePageChangeContext before saving) and running requests. */
  async settle(): Promise<void> {
    const due = [...this.deferred.values()];
    this.deferred.clear();
    await Promise.all(due.map(async (a) => a.after.then(() => this.request([a.sideEffects], a.context), () => undefined)));
    await Promise.allSettled([...this.running]);
  }

  /** Entities of a collection navigation were created or deleted below `ctx`. */
  async navigationChanged(ctx: SideEffectsContext, navigation: string, operation?: 'insert' | 'delete'): Promise<void> {
    const list = sideEffectsOfNavigation(this.model, ctx, navigation, operation);
    if (list.length) await this.request(list, ctx);
  }

  /** Forgets deferred and failed SideEffects (the session ended). */
  clear(): void {
    this.deferred.clear();
    this.failed.clear();
  }

  /** Requests SideEffects on a context: trigger actions, then the targets. */
  async request(list: SideEffectsModel[], ctx: SideEffectsContext): Promise<void> {
    const run = this.run(list, ctx);
    this.running.add(run);
    try {
      await run;
    } finally {
      this.running.delete(run);
    }
  }

  private async run(list: SideEffectsModel[], ctx: SideEffectsContext): Promise<void> {
    const type = this.model.entityTypes[ctx.typeName];
    const properties = new Set<string>();
    const refresh = new Set<string>();
    let whole = false;
    const navigationTarget = (nav: string) => {
      const n = type?.navigations[nav.split('/')[0]!];
      if (n?.collection) refresh.add(`${ctx.path}/${n.name}`);
      else whole = true;
    };
    for (const se of list) {
      for (const p of se.targetProperties) {
        if (p === '*') whole = true;
        else if (p.includes('/')) navigationTarget(p);
        else if (p.endsWith('*')) whole = true;
        else properties.add(p);
      }
      for (const e of se.targetEntities) navigationTarget(e);
      // FE: no targets refresh the whole entity; a TriggerAction without targets is only invoked
      if (!se.targetProperties.length && !se.targetEntities.length && !se.triggerAction) whole = true;
    }
    try {
      for (const action of new Set(list.map((se) => se.triggerAction).filter((a): a is string => Boolean(a)))) await this.provider.invoke?.(action, { path: ctx.path });
      if (whole) this.emit((l) => l.refresh?.(ctx.path));
      else if (properties.size) {
        const row = await this.provider.read(ctx.path, { select: [...properties], expand: [] });
        const values = Object.fromEntries([...properties, '@odata.etag'].filter((p) => p in row).map((p) => [p, row[p]]));
        this.emit((l) => l.entity?.(ctx.path, values));
      }
      for (const path of refresh) this.emit((l) => l.refresh?.(path));
    } catch (e) {
      const f = this.failed.get(ctx.path) ?? { context: ctx, list: [] };
      for (const se of list) if (!f.list.some((x) => x.name === se.name)) f.list.push(se);
      this.failed.set(ctx.path, f);
      this.emit((l) => l.error?.(e));
    }
  }

  private emit(fn: (l: SideEffectsListener) => void) {
    for (const l of this.listeners) fn(l);
  }
}
