/**
 * Changes of sub-tables kept until "Save" (direct save, ADR-018; D55). Fiori elements edits without draft only with a
 * sticky session (Session.StickySessionSupported): rows created in a sub-table are transient contexts of the OData V4
 * model (`@$ui5.context.isTransient`) and are sent with "Save"; "Cancel" drops them (sap.fe.core TransactionHelper,
 * EditFlow `transient` creation). smart-kit's direct save has no session on the server, so it keeps the writes of the
 * sub-tables here and sends them after the entity's own PATCH in one change set (`writeAll`, atomic).
 */
import type { Message } from '../data/messages';
import type { BatchOperation } from '../data/provider';
import type { EntityPath } from '../query/entityPath';
import type { QuerySource, Row } from '../query/request';

/** Marks a row created in a sub-table that is not saved yet (as the OData V4 model's annotation of a transient context). */
export const TRANSIENT = '@$ui5.context.isTransient';
/** Id of a transient row: it stands for the row's path until it is saved. */
export const TRANSIENT_ID = '@$sk.transientId';

const sameSource = (a: QuerySource, b: QuerySource) =>
  'entitySet' in a ? 'entitySet' in b && a.entitySet === b.entitySet : 'parent' in b && a.parent === b.parent && a.navigation === b.navigation;

type Entry =
  | { kind: 'create'; id: string; target: QuerySource; row: Row; display?: Row }
  | { kind: 'update'; path: EntityPath; patch: Row; etag?: string }
  | { kind: 'remove'; path: EntityPath; etag?: string };

/** The writes of the sub-tables of an entity that is being edited, in the order they were made. */
export class PendingChanges {
  private entries: Entry[] = [];
  private next = 0;
  private listeners = new Set<() => void>();
  private validators = new Set<() => Message[]>();
  /** Increases with every change (for `useSyncExternalStore`). */
  version = 0;

  /** Whether `path` is the id of a transient row. */
  static isTransient(path: string): boolean {
    return path.startsWith('$transient:');
  }

  private changed() {
    this.version++;
    for (const l of this.listeners) l();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Adds a check that runs before Save (a sub-table checks the mandatory fields of its new rows, as the object page checks
   * its own fields); returns the function that removes it.
   */
  addValidator(check: () => Message[]): () => void {
    this.validators.add(check);
    return () => this.validators.delete(check);
  }

  /** Runs the checks of `addValidator`: the messages of the values that cannot be saved (none: Save may go on). */
  validate(): Message[] {
    return [...this.validators].flatMap((check) => check());
  }

  /** Number of pending writes. */
  get size(): number {
    return this.entries.length;
  }

  /**
   * Keeps a new row of `target`; returns the id that stands for its path. `display` holds values only shown with the row
   * (the texts of its keys), never sent.
   */
  create(target: QuerySource, row: Row, display?: Row): string {
    const id = `$transient:${++this.next}`;
    this.entries.push({ kind: 'create', id, target, row: { ...row }, ...(display ? { display: { ...display } } : {}) });
    this.changed();
    return id;
  }

  /** Keeps changed values of a row (a saved row by its path, a transient row by its id). */
  update(path: EntityPath, patch: Row, etag?: string): void {
    const created = this.entries.find((e) => e.kind === 'create' && e.id === path);
    if (created && created.kind === 'create') created.row = { ...created.row, ...patch };
    else {
      const known = this.entries.find((e) => e.kind === 'update' && e.path === path);
      if (known && known.kind === 'update') known.patch = { ...known.patch, ...patch };
      else this.entries.push({ kind: 'update', path, patch: { ...patch }, etag });
    }
    this.changed();
  }

  /** Keeps the deletion of a row; a transient row is just dropped. */
  remove(path: EntityPath, etag?: string): void {
    if (PendingChanges.isTransient(path)) this.entries = this.entries.filter((e) => !(e.kind === 'create' && e.id === path));
    else {
      this.entries = this.entries.filter((e) => !(e.kind === 'update' && e.path === path));
      this.entries.push({ kind: 'remove', path, etag });
    }
    this.changed();
  }

  /** The rows of a list of `source` with the pending writes applied: removed rows left out, changes merged, new rows added. */
  apply(source: QuerySource, rows: Row[], pathOf: (row: Row) => EntityPath, opts: { createAtEnd?: boolean } = {}): { rows: Row[]; added: number; removed: number } {
    const removed = new Set(this.entries.filter((e) => e.kind === 'remove').map((e) => (e as { path: string }).path));
    const patches = new Map(this.entries.filter((e) => e.kind === 'update').map((e) => [(e as { path: string }).path, (e as { patch: Row }).patch]));
    const kept = rows.filter((r) => !removed.has(pathOf(r)));
    const out = kept.map((r) => (patches.has(pathOf(r)) ? { ...r, ...patches.get(pathOf(r)) } : r));
    const created = this.entries.filter((e): e is Extract<Entry, { kind: 'create' }> => e.kind === 'create' && sameSource(e.target, source)).map((e) => ({ ...e.display, ...e.row, [TRANSIENT]: true, [TRANSIENT_ID]: e.id }));
    return { rows: opts.createAtEnd ? [...out, ...created] : [...created.reverse(), ...out], added: created.length, removed: rows.length - kept.length };
  }

  /** The writes as batch operations, in the order they were made. */
  operations(): BatchOperation[] {
    return this.entries.map((e): BatchOperation => (e.kind === 'create' ? { kind: 'create', target: e.target, row: e.row } : e.kind === 'update' ? { kind: 'update', path: e.path, patch: e.patch, etag: e.etag } : { kind: 'remove', path: e.path, etag: e.etag }));
  }

  /** Forgets the first `count` writes (they were sent). */
  sent(count: number): void {
    if (count <= 0) return;
    this.entries = this.entries.slice(count);
    this.changed();
  }

  /** Forgets all writes (Cancel, or after Save). */
  clear(): void {
    if (!this.entries.length) return;
    this.entries = [];
    this.changed();
  }
}
