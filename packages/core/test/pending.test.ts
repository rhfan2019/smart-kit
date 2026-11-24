/**
 * Sub-table writes kept until Save with direct save (D55, web-app-template #14; FE sticky session: transient rows are
 * sent with Save): the entity's PATCH first, then the sub-tables' writes, in one change set.
 */
import { describe, expect, it, vi } from 'vitest';
import { DirectEditStrategy, PendingChanges, TRANSIENT, TRANSIENT_ID, type BatchOperation, type DataProvider } from '../src';

const parent = "Users('1')";
const roles = { parent, navigation: '_Roles' };

function fakeProvider(opts: { failCreate?: boolean; batch?: boolean } = {}) {
  const calls: string[] = [];
  const provider = {
    query: vi.fn(), read: vi.fn(),
    update: vi.fn(async (path: string) => { calls.push(`update ${path}`); return { row: { id: '1', name: 'new' }, etag: 'W/"2"' }; }),
    create: vi.fn(async (_t: unknown, row: Record<string, unknown>) => {
      calls.push(`create ${String(row.role)}`);
      if (opts.failCreate) throw new Error('no such role');
      return { row, path: `${parent}/_Roles('${String(row.role)}')` };
    }),
    remove: vi.fn(async (path: string) => { calls.push(`remove ${path}`); return {}; }),
    invoke: vi.fn(),
    ...(opts.batch ? { batch: vi.fn(async (ops: BatchOperation[]) => { calls.push(`batch ${ops.map((o) => o.kind).join(',')}`); return ops.map(() => ({ ok: true as const })); }) } : {}),
  };
  return { provider: provider as unknown as DataProvider, calls, raw: provider };
}

describe('PendingChanges', () => {
  it('shows new rows first, leaves deleted rows out and merges changes; a deleted new row is dropped', () => {
    const p = new PendingChanges();
    const rows = [{ role: 'A' }, { role: 'B' }];
    const pathOf = (r: Record<string, unknown>) => `${parent}/_Roles('${String(r.role)}')`;
    const id = p.create(roles, { role: 'C' });
    p.create({ parent: "Users('2')", navigation: '_Roles' }, { role: 'X' });
    p.remove(`${parent}/_Roles('A')`, 'W/"1"');
    p.update(`${parent}/_Roles('B')`, { valid: true });
    p.update(id, { valid: false });
    const r = p.apply(roles, rows, pathOf);
    expect(r.rows).toEqual([{ role: 'C', valid: false, [TRANSIENT]: true, [TRANSIENT_ID]: id }, { role: 'B', valid: true }]);
    expect([r.added, r.removed]).toEqual([1, 1]);
    p.remove(id);
    expect(p.operations().map((o) => o.kind)).toEqual(['create', 'remove', 'update']);
    expect(p.apply(roles, rows, pathOf, { createAtEnd: true }).rows.map((x) => x.role)).toEqual(['B']);
  });
});

describe('direct save with pending sub-table writes', () => {
  it('sends the entity PATCH first, then the sub-table writes; nothing before Save', async () => {
    const { provider, calls } = fakeProvider();
    const s = await new DirectEditStrategy(provider).begin(parent, { id: '1', name: 'old', '@odata.etag': 'W/"1"' });
    s.set('name', 'new');
    s.pending!.create(roles, { role: 'C' });
    s.pending!.remove(`${parent}/_Roles('A')`, 'W/"5"');
    expect(calls).toEqual([]);
    const r = await s.save();
    expect(calls).toEqual([`update ${parent}`, 'create C', `remove ${parent}/_Roles('A')`]);
    expect(r.row).toEqual({ id: '1', name: 'new' });
    expect(s.pending!.size).toBe(0);
    expect(s.changed.size).toBe(0);
  });

  it('only sub-table writes: no PATCH of the entity (its ETag may be stale)', async () => {
    const { provider, calls } = fakeProvider();
    const s = await new DirectEditStrategy(provider).begin(parent, { id: '1', '@odata.etag': 'W/"1"' });
    s.pending!.create(roles, { role: 'C' });
    await s.save();
    expect(calls).toEqual(['create C']);
  });

  it('without $batch a failed write stops the rest; what was written is not sent again', async () => {
    const { provider, calls, raw } = fakeProvider({ failCreate: true });
    const s = await new DirectEditStrategy(provider).begin(parent, { id: '1', name: 'old', '@odata.etag': 'W/"1"' });
    s.set('name', 'new');
    s.pending!.create(roles, { role: 'C' });
    s.pending!.remove(`${parent}/_Roles('A')`);
    await expect(s.save()).rejects.toThrow('no such role');
    expect(calls).toEqual([`update ${parent}`, 'create C']);
    expect(s.changed.size).toBe(0);
    expect(s.pending!.size).toBe(2);
    raw.create.mockImplementation(async (_t: unknown, row: Record<string, unknown>) => { calls.push(`create ${String(row.role)}`); return { row, path: 'x' }; });
    await s.save();
    expect(calls.slice(2)).toEqual(['create C', `remove ${parent}/_Roles('A')`]);
  });

  it('with $batch everything is one change set', async () => {
    const { provider, calls } = fakeProvider({ batch: true });
    const s = await new DirectEditStrategy(provider).begin(parent, { id: '1', name: 'old', '@odata.etag': 'W/"1"' });
    s.set('name', 'new');
    s.pending!.create(roles, { role: 'C' });
    await s.save();
    expect(calls).toEqual(['batch update,create']);
  });

  it('Cancel drops the pending writes', async () => {
    const { provider, calls } = fakeProvider();
    const s = await new DirectEditStrategy(provider).begin(parent, { id: '1' });
    s.pending!.create(roles, { role: 'C' });
    await s.cancel();
    expect(s.pending!.size).toBe(0);
    expect(calls).toEqual([]);
  });

  it('D60 validate runs the checks the sub-tables added (the mandatory cells of their new rows); a removed check no longer runs', () => {
    const pending = new PendingChanges();
    expect(pending.validate()).toEqual([]);
    const remove = pending.addValidator(() => [{ id: 'm1', type: 'error', message: 'Enter a value', source: 'client' }]);
    pending.addValidator(() => []);
    expect(pending.validate().map((m) => m.message)).toEqual(['Enter a value']);
    remove();
    expect(pending.validate()).toEqual([]);
  });
});
