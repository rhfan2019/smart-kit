/**
 * Edit strategies (ADR-018): direct save (PATCH + ETag, POST) and draft (Common.DraftRoot actions).
 * See docs/05-data-provider.md §6.
 */
import { RolledBackError, writeAll } from '../data/batch';
import { ODataError } from '../data/errors';
import type { BatchOperation, DataProvider } from '../data/provider';
import type { Message } from '../data/messages';
import type { MetaModel } from '../model/types';
import { keyPredicate, resolveEntityPath, type EntityPath } from '../query/entityPath';
import { sourceInfo, type QuerySource, type Row } from '../query/request';
import { PendingChanges } from './pending';

export interface EditSession {
  /** Path of the instance being edited: the draft instance for drafts, the entity itself otherwise. */
  readonly path: EntityPath;
  readonly draft: boolean;
  /** A new object (create mode). */
  readonly isNew: boolean;
  /** Working copy. */
  readonly values: Row;
  /** Properties changed since the session started. */
  readonly changed: ReadonlySet<string>;
  /**
   * Direct save of an existing entity: the writes of its sub-tables, kept until `save` (FE sticky session: transient
   * rows sent with Save; D55). Undefined for drafts, whose sub-tables write to the draft at once.
   */
  readonly pending?: PendingChanges;
  set(property: string, value: unknown): void;
  /** Draft: sends the pending changes to the draft (background save). Direct save: nothing to do. */
  flush(): Promise<{ messages: Message[] }>;
  /** Saves (direct) or activates (draft); returns the active entity and its path. Throws ConcurrencyError on stale ETags. */
  save(): Promise<{ row: Row; etag?: string; path: EntityPath; messages: Message[] }>;
  /** Discards the changes (and the draft). */
  cancel(): Promise<void>;
}

/**
 * Edit of a draft root refused because another user's draft has unsaved changes (its lock expired; FE
 * `createDraftFromActiveDocument`, text C_DRAFT_OBJECT_PAGE_DRAFT_UNSAVED_CHANGES): after the user confirms, `begin`
 * again with `preserveChanges: false` discards that draft.
 */
export class DraftUnsavedChangesError extends Error {
  constructor(readonly user: string, override readonly cause?: unknown) {
    super(`${user} has unsaved changes of this object.`);
    this.name = 'DraftUnsavedChangesError';
  }
}

export interface EditStrategy {
  readonly kind: 'direct' | 'draft' | (string & {});
  /**
   * Starts editing an existing entity; `current` is its last read state. Drafts: `preserveChanges` (default true) is
   * the EditAction's PreserveChanges; false overwrites another user's unsaved changes (DraftUnsavedChangesError).
   */
  begin(path: EntityPath, current: Row, o?: { preserveChanges?: boolean }): Promise<EditSession>;
  /** Starts creating a new entity in an entity set or a collection navigation. */
  create(target: QuerySource, initial?: Row): Promise<EditSession>;
}

const isData = (k: string, v: unknown) => !k.startsWith('@') && (v === null || typeof v !== 'object');

function requireWrite(provider: DataProvider): Required<DataProvider> {
  if (!provider.update || !provider.create || !provider.remove || !provider.invoke) throw new Error('The data provider cannot write');
  return provider as Required<DataProvider>;
}

/** Direct save: PATCH with If-Match for existing entities, POST for new ones. */
export class DirectEditStrategy implements EditStrategy {
  readonly kind = 'direct';
  constructor(private readonly provider: DataProvider) {}

  async begin(path: EntityPath, current: Row): Promise<EditSession> {
    const p = requireWrite(this.provider);
    const batched = Boolean(this.provider.batch);
    let etag = current['@odata.etag'] as string | undefined;
    const values: Row = Object.fromEntries(Object.entries(current).filter(([k, v]) => isData(k, v)));
    const changed = new Set<string>();
    const pending = new PendingChanges();
    return {
      path, draft: false, isNew: false, values, changed, pending,
      set(property, value) { values[property] = value; changed.add(property); },
      async flush() { return { messages: [] }; },
      async save() {
        // Nothing changed: no request, as the OData V4 model sends nothing without pending changes (submitBatch). An
        // empty PATCH would carry the ETag read when editing began, which a write of a sub-table (that touches this
        // entity's version on the server) has made stale: the save then failed with 412 and the page was not read again.
        const own: BatchOperation | undefined = changed.size ? { kind: 'update', path, patch: Object.fromEntries([...changed].map((k) => [k, values[k]])), etag } : undefined;
        // The entity's PATCH first (with the ETag read when editing began), then the sub-tables' writes, which may move
        // the entity's version on the server: all in one change set (one request each, in order, without $batch).
        const ops = [...(own ? [own] : []), ...pending.operations()];
        if (!ops.length) return { row: { ...values }, etag, path, messages: [] };
        const results = await writeAll(p, ops, { atomic: true });
        const failed = results.findIndex((r) => !r.ok);
        // one $batch change set is all or nothing; without $batch the writes before the failed one are saved
        const done = failed < 0 ? results.length : batched && ops.length > 1 ? 0 : failed;
        if (own && done > 0) {
          const r = results[0]!;
          if (r.ok) etag = r.etag;
          changed.clear();
        }
        pending.sent(done - (own && done > 0 ? 1 : 0));
        if (failed >= 0) {
          const error = results.map((r) => (r.ok ? undefined : r.error)).find((e) => e && !(e instanceof RolledBackError)) ?? (results[failed] as { error: unknown }).error;
          throw error;
        }
        const first = own ? results[0]! : undefined;
        return {
          row: first && first.ok && first.row ? first.row : { ...values },
          etag, path,
          messages: results.flatMap((r) => (r.ok ? r.messages ?? [] : [])),
        };
      },
      async cancel() { changed.clear(); pending.clear(); },
    };
  }

  async create(target: QuerySource, initial: Row = {}): Promise<EditSession> {
    const p = requireWrite(this.provider);
    const values: Row = { ...initial };
    const changed = new Set<string>(Object.keys(initial));
    let created: EntityPath | undefined;
    return {
      get path() { return created ?? ''; },
      draft: false, isNew: true, values, changed,
      set(property, value) { values[property] = value; changed.add(property); },
      async flush() { return { messages: [] }; },
      async save() {
        const body = Object.fromEntries([...changed].filter((k) => values[k] !== undefined && values[k] !== '').map((k) => [k, values[k]]));
        const r = await p.create(target, body);
        created = r.path;
        changed.clear();
        return { row: r.row, etag: r.etag, path: r.path, messages: r.messages ?? [] };
      },
      async cancel() { changed.clear(); },
    };
  }
}

/** Path of the draft (IsActiveEntity=false) or active (true) instance with the same key. */
export function siblingPath(model: MetaModel, path: EntityPath, active: boolean): EntityPath {
  const r = resolveEntityPath(model, path);
  const type = model.entityTypes[r.typeName]!;
  if (!type.keys.includes('IsActiveEntity')) return path;
  return `${r.entitySet}${keyPredicate(type, { ...r.key, IsActiveEntity: active })}`;
}

/** Whether a row is a draft instance. */
export const isDraftRow = (row: Row | undefined) => row?.IsActiveEntity === false || row?.IsActiveEntity === 'false';

/**
 * Draft: begin = EditAction (or resume the user's own draft), changes are PATCHed to the draft instance (flush),
 * save = PreparationAction + ActivationAction, cancel = DELETE of the draft.
 */
export class DraftEditStrategy implements EditStrategy {
  readonly kind = 'draft';
  constructor(private readonly model: MetaModel, private readonly provider: DataProvider) {}

  private draftOf(path: EntityPath) {
    const r = resolveEntityPath(this.model, path);
    const root = this.model.entitySets[r.entitySet]?.draft;
    if (!root) throw new Error(`Entity set ${r.entitySet} is not draft-enabled`);
    return root;
  }

  private session(draftPath: EntityPath, row: Row, isNew: boolean): EditSession {
    const p = requireWrite(this.provider);
    const model = this.model;
    const draft = this.draftOf(draftPath);
    const values: Row = Object.fromEntries(Object.entries(row).filter(([k, v]) => isData(k, v)));
    const changed = new Set<string>();
    let pending = new Set<string>();
    let flushing: Promise<{ messages: Message[] }> | undefined;
    const flush = async (): Promise<{ messages: Message[] }> => {
      await flushing;
      if (!pending.size) return { messages: [] };
      const props = pending;
      pending = new Set();
      flushing = p.update(draftPath, Object.fromEntries([...props].map((k) => [k, values[k]])), {}).then((r) => ({ messages: r.messages ?? [] }));
      try {
        return await flushing;
      } catch (e) {
        for (const k of props) pending.add(k);
        throw e;
      } finally {
        flushing = undefined;
      }
    };
    return {
      path: draftPath, draft: true, isNew, values, changed,
      set(property, value) { values[property] = value; changed.add(property); pending.add(property); },
      flush,
      async save() {
        const flushed = await flush();
        const messages = [...flushed.messages];
        if (draft.preparationAction) {
          const prep = await p.invoke(draft.preparationAction, { path: draftPath, parameters: { SideEffectsQualifier: '' } });
          messages.push(...(prep.messages ?? []));
        }
        if (!draft.activationAction) throw new Error('The draft root has no ActivationAction');
        const r = await p.invoke(draft.activationAction, { path: draftPath });
        const active = r.row ?? {};
        const activePath = siblingPath(model, draftPath, true);
        changed.clear();
        return { row: active, etag: active['@odata.etag'] as string | undefined, path: activePath, messages: [...messages, ...(r.messages ?? [])] };
      },
      async cancel() {
        await flushing?.catch(() => undefined);
        // FE draft.deleteDraft: the DiscardAction when the draft root has one, else DELETE of the draft
        if (draft.discardAction && draft.root) await p.invoke(draft.discardAction, { path: draftPath });
        else await p.remove(draftPath);
        changed.clear();
        pending.clear();
      },
    };
  }

  async begin(path: EntityPath, current: Row, o: { preserveChanges?: boolean } = {}): Promise<EditSession> {
    const p = requireWrite(this.provider);
    const draft = this.draftOf(path);
    if (isDraftRow(current)) {
      // FE ObjectPage: a draft of an existing object opened directly takes the lock again (ResumeAction, RAP Resume)
      if (draft.resumeAction && (current.HasActiveEntity === true || current.HasActiveEntity === 'true')) await p.invoke(draft.resumeAction, { path });
      return this.session(path, current, false);
    }
    if (!draft.editAction) throw new Error('The draft root has no EditAction');
    const activePath = siblingPath(this.model, path, true);
    const draftPath = siblingPath(this.model, path, false);
    try {
      const r = await p.invoke(draft.editAction, { path: activePath, parameters: { PreserveChanges: o.preserveChanges ?? true } });
      return this.session(draftPath, r.row ?? {}, false);
    } catch (e) {
      // FE createDraftFromActiveDocument: on 409 / 423 the user's own draft is edited if there is one; another
      // user's draft is locked (the service's error) or has unsaved changes (ask, then Edit without PreserveChanges)
      if (!(e instanceof ODataError) || (e.status !== 409 && e.status !== 423)) throw e;
      // only a draft the user created (a service may let others read a draft by its key)
      const own = await this.provider.read(draftPath, { select: [], expand: [{ navigation: 'DraftAdministrativeData', select: ['DraftIsCreatedByMe'], expand: [] }] }).catch(() => undefined);
      if (own && (own.DraftAdministrativeData as Row | null | undefined)?.DraftIsCreatedByMe !== false) {
        const { DraftAdministrativeData: _admin, ...row } = own;
        return this.session(draftPath, row, false);
      }
      const admin = (await this.provider.read(activePath, { select: [], expand: [{ navigation: 'DraftAdministrativeData', select: ['InProcessByUser', 'CreatedByUser', 'CreatedByUserDescription'], expand: [] }] }).catch(() => undefined))
        ?.DraftAdministrativeData as Row | undefined;
      if (admin && !admin.InProcessByUser) throw new DraftUnsavedChangesError(String(admin.CreatedByUserDescription || admin.CreatedByUser || ''), e);
      throw e;
    }
  }

  async create(target: QuerySource, initial: Row = {}): Promise<EditSession> {
    const p = requireWrite(this.provider);
    const r = await p.create(target, initial);
    const info = sourceInfo(this.model, target);
    const path = `${info.entitySet}${keyPredicate(this.model.entityTypes[info.typeName]!, r.row)}`;
    return this.session(path, r.row, true);
  }
}

/** The strategy for an entity set: draft when it is draft-enabled, direct save otherwise (ADR-018). */
export function editStrategyFor(model: MetaModel, entitySet: string, provider: DataProvider): EditStrategy {
  return model.entitySets[entitySet]?.draft ? new DraftEditStrategy(model, provider) : new DirectEditStrategy(provider);
}
