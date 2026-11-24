// Drafts of smart-kit-server after SAP RAP (ADR-035) on the PostgreSQL test bed: $metadata, reading both versions, the
// lock and its optimistic phase, changes computed by the rules inside the draft (what Common.SideEffects reads),
// operation codes, activation with the total ETag, discarding.
// Skipped when the database is not set up (npm run pg:setup); CI sets SMART_KIT_REQUIRE_PG=1.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildModel, editStateFilter, type DraftEditState } from '@rhfan2019/smart-kit-core';
import { actions, draft as draftOptions, entitySets } from '../../../apps/pg-server/rules';
import { createODataService, createPostgresDb } from '../src/index';
import { metadataSource, storage } from './fixture';

const DATABASE_URL = process.env.SMART_KIT_DATABASE_URL ?? 'postgresql://smart_kit_app@localhost:5432/smart_kit_purchasing';
const { db, pool } = createPostgresDb({ connectionString: DATABASE_URL });
const available = await pool.query('select purchasing_seed.reset()').then(() => true, () => false);
if (!available && process.env.SMART_KIT_REQUIRE_PG === '1') throw new Error('PostgreSQL test database not reachable; run npm run pg:setup');

const ROOT = 'http://pg.test/odata/purchasing/';
const service = createODataService<{ user: string }>({
  basePath: '/odata/purchasing/', metadata: metadataSource(), storage: storage(), db, entitySets, actions,
  context: (r) => ({ user: r.headers.get('x-user') ?? 'alice' }),
  draft: draftOptions<{ user: string }>((c) => c.user),
});
const call = async (method: string, path: string, body?: unknown, user = 'alice') => {
  const r = await service.handle(new Request(ROOT + path, { method, headers: { 'Content-Type': 'application/json', 'x-user': user }, body: body === undefined ? undefined : JSON.stringify(body) }));
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : undefined };
};
const PO = '4500000001';
const active = `PurchaseOrders(PurchaseOrder='${PO}',IsActiveEntity=true)`;
const draft = `PurchaseOrders(PurchaseOrder='${PO}',IsActiveEntity=false)`;
const item = (n: number, isActive: boolean) => `PurchaseOrderItems(PurchaseOrder='${PO}',PurchaseOrderItem=${n},IsActiveEntity=${isActive})`;

describe.skipIf(!available)('drafts', () => {
  beforeAll(() => pool.query('select purchasing_seed.reset()'));
  beforeEach(() => pool.query('truncate purchasing_draft.draft_admin, purchasing_draft.purchase_order_d, purchasing_draft.purchase_order_item_d').catch(() =>
    pool.query('delete from purchasing_draft.purchase_order_item_d; delete from purchasing_draft.purchase_order_d; delete from purchasing_draft.draft_admin')));
  afterAll(async () => {
    await pool.query('select purchasing_seed.reset()');
    await pool.end();
  });

  it('DR-01 adds the draft elements to $metadata, as Fiori elements expects them', () => {
    const xml = service.metadata('en');
    expect(xml).toContain('<PropertyRef Name="IsActiveEntity"/>');
    expect(xml).toMatch(/<Action Name="Edit" IsBound="true" EntitySetPath="_it"><Parameter Name="_it" Type="Purchasing.PurchaseOrder"/);
    const model = buildModel(xml);
    expect(model.entitySets.PurchaseOrders!.draft).toMatchObject({
      root: true, editAction: 'Purchasing.Edit', activationAction: 'Purchasing.Activate', preparationAction: 'Purchasing.Prepare', discardAction: 'Purchasing.Discard',
    });
    expect(model.entitySets.PurchaseOrderItems!.draft).toMatchObject({ root: false, preparationAction: 'Purchasing.Prepare' });
    expect(model.entityTypes['Purchasing.PurchaseOrderItem']!.keys).toEqual(['PurchaseOrder', 'PurchaseOrderItem', 'IsActiveEntity']);
    expect(model.entitySets.Suppliers!.draft).toBeUndefined();
  });

  it('DR-02 edits in a draft of its own; others see the object locked', async () => {
    const before = (await call('GET', `${active}?$expand=_Item`)).body;
    expect(before).toMatchObject({ IsActiveEntity: true, HasDraftEntity: false, HasActiveEntity: false });
    const edit = await call('POST', `${active}/Purchasing.Edit`, { PreserveChanges: true });
    expect(edit.status).toBe(200);
    expect(edit.body).toMatchObject({ PurchaseOrder: PO, IsActiveEntity: false, HasActiveEntity: true });
    const d = (await call('GET', `${draft}?$expand=_Item,DraftAdministrativeData`)).body;
    expect(d._Item.map((i: { PurchaseOrderItem: number; IsActiveEntity: boolean }) => [i.PurchaseOrderItem, i.IsActiveEntity])).toEqual(before._Item.map((i: { PurchaseOrderItem: number }) => [i.PurchaseOrderItem, false]));
    expect(d.DraftAdministrativeData).toMatchObject({ InProcessByUser: 'alice', DraftIsCreatedByMe: true });
    // the active entity knows its draft; SiblingEntity links both versions
    expect((await call('GET', `${active}?$expand=SiblingEntity($select=IsActiveEntity)`)).body).toMatchObject({ HasDraftEntity: true, SiblingEntity: { IsActiveEntity: false } });
    // Fiori elements' "own drafts and objects without one" filter of the list report
    const list = (await call('GET', `PurchaseOrders?$filter=PurchaseOrder eq '${PO}' and (IsActiveEntity eq false or SiblingEntity/IsActiveEntity eq null)&$select=IsActiveEntity`)).body.value;
    expect(list.map((r: { IsActiveEntity: boolean }) => r.IsActiveEntity)).toEqual([false]);
    // another user: the active one, locked by alice; no access to the draft; editing refused
    expect((await call('GET', `${active}?$expand=DraftAdministrativeData`, undefined, 'bob')).body.DraftAdministrativeData).toMatchObject({ InProcessByUser: 'alice', DraftIsProcessedByMe: false });
    expect((await call('GET', draft, undefined, 'bob')).status).toBe(404);
    expect((await call('POST', `${active}/Purchasing.Edit`, { PreserveChanges: true }, 'bob')).status).toBe(409);
    expect((await call('DELETE', active, undefined, 'bob')).status).toBe(409);
    // RAP Edit: PreserveChanges true is refused while a draft exists, also the own one (FE then edits that draft)
    await call('PATCH', draft, { Description: 'kept' });
    expect((await call('POST', `${active}/Purchasing.Edit`, { PreserveChanges: true })).body.error.code).toBe('DraftExists');
    expect((await call('GET', draft)).body.Description).toBe('kept');
    // PreserveChanges false overwrites the own draft with the active data
    expect((await call('POST', `${active}/Purchasing.Edit`, { PreserveChanges: false })).status).toBe(200);
    expect((await call('GET', draft)).body.Description).not.toBe('kept');
    // the active entity is changed through the draft only
    expect((await call('PATCH', active, { Description: 'x' })).body.error.code).toBe('DraftRequired');
  });

  it('DR-03 runs the rules on every draft change: the computed values are in the draft before saving (SideEffects)', async () => {
    await call('POST', `${active}/Purchasing.Edit`, { PreserveChanges: true });
    const order = (await call('GET', draft)).body;
    const it10 = (await call('GET', item(10, false))).body;
    const r = await call('PATCH', item(10, false), { OrderQuantity: Number(it10.OrderQuantity) + 2 });
    expect(r.status).toBe(200);
    const expected = Math.round((Number(it10.OrderQuantity) + 2) * Number(it10.NetPrice) * 100) / 100;
    expect(r.body.NetAmount).toBe(expected);
    // the order's total follows inside the draft (the rule's e.change); the table is untouched until saving
    const total = (await call('GET', `${draft}?$select=NetAmount`)).body.NetAmount;
    expect(total).toBeCloseTo(Number(order.NetAmount) + expected - Number(it10.NetAmount), 2);
    expect((await call('GET', item(10, true))).body.OrderQuantity).toBe(Number(it10.OrderQuantity));
  });

  it('DR-04 saves the draft with the rules of direct save (Activate) and discards it afterwards', async () => {
    const before = (await call('GET', `${active}?$expand=_Item`)).body;
    await call('POST', `${active}/Purchasing.Edit`, { PreserveChanges: true });
    await call('PATCH', item(10, false), { OrderQuantity: 7 });
    const created = await call('POST', `${draft}/_Item`, { Material: 'MAT-10001', Plant: '1010', OrderQuantity: 3 });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ IsActiveEntity: false, HasActiveEntity: false, OrderQuantity: 3 });
    const last = before._Item[before._Item.length - 1].PurchaseOrderItem;
    expect((await call('DELETE', item(last, false))).status).toBe(204);
    expect((await call('POST', `${draft}/Purchasing.Prepare`, { SideEffectsQualifier: '' })).status).toBe(200);
    const saved = await call('POST', `${draft}/Purchasing.Activate`, {});
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ PurchaseOrder: PO, IsActiveEntity: true, HasDraftEntity: false });
    const after = (await call('GET', `${active}?$expand=_Item`)).body;
    const items = after._Item as { PurchaseOrderItem: number; OrderQuantity: number; NetAmount: number; Material: string }[];
    expect(items.find((i) => i.PurchaseOrderItem === 10)!.OrderQuantity).toBe(7);
    // one deleted, one created (numbered again by beforeCreate when saving: it takes the deleted one's number)
    expect(items.length).toBe(before._Item.length);
    expect(items.find((i) => i.PurchaseOrderItem === last)).toMatchObject({ Material: 'MAT-10001', OrderQuantity: 3 });
    // afterCreate / afterUpdate / afterDelete of the items recomputed the order in the table
    expect(after.NetAmount).toBeCloseTo(items.reduce((s, i) => s + Number(i.NetAmount), 0), 2);
    expect((await call('GET', draft)).status).toBe(404);
    expect(Number((await pool.query('select (select count(*) from purchasing_draft.purchase_order_item_d) + (select count(*) from purchasing_draft.draft_admin) as n')).rows[0].n)).toBe(0);
  });

  it('DR-05 creates a new object as a draft; saving checks it with the rules of create', async () => {
    const created = await call('POST', 'PurchaseOrders', { CompanyCode: '1000' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ IsActiveEntity: false, HasActiveEntity: false });
    const path = `PurchaseOrders(PurchaseOrder='${created.body.PurchaseOrder}',IsActiveEntity=false)`;
    // missing mandatory fields: activation refuses with the details of beforeCreate, the draft stays
    const refused = await call('POST', `${path}/Purchasing.Activate`, {});
    expect(refused.status).toBe(400);
    expect(refused.body.error.details.map((x: { target: string }) => x.target)).toContain('Supplier');
    await call('PATCH', path, { Supplier: '0000100001', PurchaseOrderType: 'NB', PurchasingGroup: 'P01', OrderDate: '2026-11-20' });
    const saved = await call('POST', `${path}/Purchasing.Activate`, {});
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ IsActiveEntity: true, Supplier: '0000100001', Status: 'NEW' });
    // a discarded draft is gone, the active one stays
    await call('POST', `PurchaseOrders(PurchaseOrder='${saved.body.PurchaseOrder}',IsActiveEntity=true)/Purchasing.Edit`, { PreserveChanges: true });
    expect((await call('DELETE', `PurchaseOrders(PurchaseOrder='${saved.body.PurchaseOrder}',IsActiveEntity=false)`)).status).toBe(204);
    expect((await call('GET', `PurchaseOrders(PurchaseOrder='${saved.body.PurchaseOrder}',IsActiveEntity=true)`)).body.HasDraftEntity).toBe(false);
  });
  it('DR-06 keeps a deleted node in the draft (operation D) until Activate; creating it again makes it R', async () => {
    await call('POST', `${active}/Purchasing.Edit`, { PreserveChanges: true });
    expect((await call('DELETE', item(10, false))).status).toBe(204);
    const op = async () => (await pool.query("select draftentityoperationcode as op from purchasing_draft.purchase_order_item_d where purchase_order = $1 and purchase_order_item = 10", [PO])).rows[0]?.op;
    expect(await op()).toBe('D');
    expect((await call('GET', item(10, false))).status).toBe(404);
    expect((await call('GET', `${draft}/_Item?$select=PurchaseOrderItem`)).body.value.some((i: { PurchaseOrderItem: number }) => i.PurchaseOrderItem === 10)).toBe(false);
    // a changed item is U, an unchanged one N
    await call('PATCH', item(20, false), { OrderQuantity: 9 });
    expect((await pool.query("select draftentityoperationcode as op from purchasing_draft.purchase_order_item_d where purchase_order = $1 and purchase_order_item = 20", [PO])).rows[0].op).toBe('U');
    // Discard (RAP) drops the whole draft
    expect((await call('POST', `${draft}/Purchasing.Discard`, {})).status).toBe(204);
    expect((await call('GET', active)).body.HasDraftEntity).toBe(false);
    expect((await call('GET', item(10, true))).status).toBe(200);
  });

  it('DR-07 after the lock timeout the draft has unsaved changes: another user may take over without PreserveChanges', async () => {
    await call('POST', `${active}/Purchasing.Edit`, { PreserveChanges: true });
    await call('PATCH', draft, { Description: 'by alice' });
    await pool.query("update purchasing_draft.draft_admin set in_process_since = now() - interval '1 hour'");
    // FE: no longer "locked" but "unsaved changes" (InProcessByUser empty)
    expect((await call('GET', `${active}?$expand=DraftAdministrativeData`, undefined, 'bob')).body.DraftAdministrativeData).toMatchObject({ InProcessByUser: '', CreatedByUser: 'alice' });
    expect((await call('POST', `${active}/Purchasing.Edit`, { PreserveChanges: true }, 'bob')).body.error.code).toBe('DraftUnsavedChanges');
    expect((await call('POST', `${active}/Purchasing.Edit`, { PreserveChanges: false }, 'bob')).status).toBe(200);
    expect((await call('GET', draft, undefined, 'bob')).body.Description).not.toBe('by alice');
    expect((await call('GET', draft)).status).toBe(404); // alice's draft is gone
  });

  it('DR-08 refuses to activate when the active object changed after Edit (total ETag)', async () => {
    await call('POST', `${active}/Purchasing.Edit`, { PreserveChanges: true });
    await pool.query("update purchasing.purchase_order set version = version + 1 where purchase_order = $1", [PO]);
    const r = await call('POST', `${draft}/Purchasing.Activate`, {});
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('ActiveEntityChanged');
  });
  it('DR-09 visibility: a user reads the active entities and only their own drafts (list, key, $count, $expand, $apply)', async () => {
    const created = (await call('POST', 'PurchaseOrders', { CompanyCode: '1000' })).body;
    const key = `PurchaseOrder eq '${created.PurchaseOrder}'`;
    const list = async (user: string, extra = '') => (await call('GET', `PurchaseOrders?$filter=${encodeURIComponent(key)}&$select=IsActiveEntity&$count=true${extra}`, undefined, user)).body;
    expect((await list('alice'))['@odata.count']).toBe(1);
    expect((await list('alice')).value[0].IsActiveEntity).toBe(false);
    expect((await list('bob'))['@odata.count']).toBe(0); // a new draft of another user does not exist for bob
    expect((await call('GET', `PurchaseOrders(PurchaseOrder='${created.PurchaseOrder}',IsActiveEntity=false)`, undefined, 'bob')).status).toBe(404);
    expect((await call('GET', `PurchaseOrders/$count?$filter=${encodeURIComponent(key)}`, undefined, 'bob')).body).toBe(0);
    // an edit draft: alice's items come from her draft, bob still reads the active items
    await call('POST', `${active}/Purchasing.Edit`, { PreserveChanges: true });
    await call('PATCH', item(10, false), { OrderQuantity: 77 });
    const own = (await call('GET', `PurchaseOrders?$filter=${encodeURIComponent(`PurchaseOrder eq '${PO}' and (IsActiveEntity eq false or SiblingEntity/IsActiveEntity eq null)`)}&$expand=_Item($filter=PurchaseOrderItem eq 10;$select=OrderQuantity,IsActiveEntity)`)).body.value;
    expect(own).toHaveLength(1);
    expect(own[0]._Item).toEqual([expect.objectContaining({ OrderQuantity: 77, IsActiveEntity: false })]);
    const theirs = (await call('GET', `PurchaseOrders?$filter=${encodeURIComponent(`PurchaseOrder eq '${PO}' and (IsActiveEntity eq false or SiblingEntity/IsActiveEntity eq null)`)}&$expand=_Item($filter=PurchaseOrderItem eq 10;$select=OrderQuantity,IsActiveEntity)`, undefined, 'bob')).body.value;
    expect(theirs[0]).toMatchObject({ IsActiveEntity: true });
    expect(theirs[0]._Item[0]).toMatchObject({ IsActiveEntity: true });
    expect(theirs[0]._Item[0].OrderQuantity).not.toBe(77);
    // aggregation reads the same rows: alice's draft quantity, bob's active one
    const sum = async (user: string) => (await call('GET', `PurchaseOrderItems?$apply=${encodeURIComponent(`filter(PurchaseOrder eq '${PO}' and PurchaseOrderItem eq 10 and (IsActiveEntity eq false or SiblingEntity/IsActiveEntity eq null))/aggregate(OrderQuantity with sum as Q)`)}`, undefined, user)).body.value[0].Q;
    expect(await sum('alice')).toBe(77);
    expect(await sum('bob')).not.toBe(77);
    // from outside the draft (ItemHistory -> its item) only the active entity is seen, never two rows
    const history = (await call('GET', `ItemHistory?$filter=${encodeURIComponent(`PurchaseOrder eq '${PO}' and PurchaseOrderItem eq 10`)}&$top=1&$expand=_Item($select=IsActiveEntity,OrderQuantity)`)).body.value;
    if (history.length) expect(history[0]._Item).toMatchObject({ IsActiveEntity: true });
  });

  it('DR-10 the six editing status filters of the list report (FE DraftEditState) select the right versions', async () => {
    const [A, B, C, D] = ['4500000001', '4500000002', '4500000003', '4500000004'];
    const edit = (po: string, user: string) => call('POST', `PurchaseOrders(PurchaseOrder='${po}',IsActiveEntity=true)/Purchasing.Edit`, { PreserveChanges: true }, user);
    await edit(A, 'alice'); // own draft
    await edit(B, 'bob'); // locked by another user
    await edit(C, 'carol');
    await pool.query("update purchasing_draft.draft_admin set in_process_since = now() - interval '1 hour' where created_by = 'carol'"); // unsaved changes by another user
    const read = async (state: DraftEditState) => {
      const f = `PurchaseOrder in ('${A}','${B}','${C}','${D}') and ${editStateFilter(state, true)}`;
      const r = await call('GET', `PurchaseOrders?$filter=${encodeURIComponent(f)}&$select=IsActiveEntity&$orderby=PurchaseOrder`);
      expect(r.status).toBe(200);
      return r.body.value.map((x: { PurchaseOrder: string; IsActiveEntity: boolean }) => `${x.PurchaseOrder.slice(-1)}${x.IsActiveEntity ? 'a' : 'd'}`);
    };
    expect(await read('')).toEqual(['1d', '2a', '3a', '4a']); // All: own draft instead of its active version
    expect(await read('ALL_HIDING_DRAFTS')).toEqual(['1a', '2a', '3a', '4a']);
    expect(await read('UNCHANGED')).toEqual(['4a']);
    expect(await read('OWN_DRAFT')).toEqual(['1d']);
    expect(await read('LOCKED')).toEqual(['2a']);
    expect(await read('UNSAVED_CHANGES')).toEqual(['3a']);
  });

  it('DR-11 Resume gives the owner the exclusive lock again; Prepare returns the draft; the active entity is changed only through the draft', async () => {
    await call('POST', `${active}/Purchasing.Edit`, { PreserveChanges: true });
    await pool.query("update purchasing_draft.draft_admin set in_process_since = now() - interval '1 hour'");
    expect((await call('GET', `${draft}?$expand=DraftAdministrativeData`)).body.DraftAdministrativeData.InProcessByUser).toBe('');
    expect((await call('POST', `${draft}/Purchasing.Resume`, {})).status).toBe(200);
    expect((await call('GET', `${draft}?$expand=DraftAdministrativeData`)).body.DraftAdministrativeData).toMatchObject({ InProcessByUser: 'alice', DraftIsProcessedByMe: true });
    expect((await call('POST', `${draft}/Purchasing.Prepare`, { SideEffectsQualifier: '' })).body).toMatchObject({ IsActiveEntity: false });
    expect((await call('POST', `${active}/Purchasing.Activate`, {})).body.error.code).toBe('NotADraft');
    expect((await call('PATCH', item(10, true), { OrderQuantity: 1 })).body.error.code).toBe('DraftRequired');
    expect((await call('POST', `${active}/_Item`, { Material: 'MAT-10001', Plant: '1010', OrderQuantity: 1 })).body.error.code).toBe('DraftRequired');
  });

  it('DR-12 deleting an active object: refused while another user holds the lock; after it expires their draft goes with it', async () => {
    const po = '4500000005';
    const act = `PurchaseOrders(PurchaseOrder='${po}',IsActiveEntity=true)`;
    await call('POST', `${act}/Purchasing.Edit`, { PreserveChanges: true }, 'bob');
    expect((await call('DELETE', act)).body.error.code).toBe('DraftLocked');
    await pool.query("update purchasing_draft.draft_admin set in_process_since = now() - interval '1 hour'");
    expect((await call('DELETE', act)).status).toBe(204);
    expect((await call('GET', act)).status).toBe(404);
    expect(Number((await pool.query('select count(*) as n from purchasing_draft.draft_admin')).rows[0].n)).toBe(0);
  });

  it('DR-13 operation codes R and L: a deleted item created again is R, deleted again L; Activate deletes it', async () => {
    // a variant of the rules that keeps an item number given by the client (RAP: early numbering by the consumer)
    const items = entitySets.PurchaseOrderItems!;
    const keeping = createODataService<{ user: string }>({
      basePath: '/odata/purchasing/', metadata: metadataSource(), storage: storage(), db, actions,
      entitySets: {
        ...entitySets,
        PurchaseOrderItems: {
          ...items, creatable: [...(items.creatable ?? []), 'PurchaseOrderItem'],
          async beforeCreate(e) { const n = e.data.PurchaseOrderItem; await items.beforeCreate!(e); if (n !== undefined) e.data.PurchaseOrderItem = n; },
        },
      },
      context: (r) => ({ user: r.headers.get('x-user') ?? 'alice' }),
      draft: draftOptions<{ user: string }>((c) => c.user),
    });
    const send = async (method: string, path: string, body?: unknown) => {
      const r = await keeping.handle(new Request(ROOT + path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
      const text = await r.text();
      return { status: r.status, body: text ? JSON.parse(text) : undefined };
    };
    await send('POST', `${active}/Purchasing.Edit`, { PreserveChanges: true });
    const it10 = (await send('GET', item(10, false))).body;
    const op = async () => (await pool.query('select draftentityoperationcode as op from purchasing_draft.purchase_order_item_d where purchase_order = $1 and purchase_order_item = 10', [PO])).rows[0]?.op;
    expect(await op()).toBe('N');
    await send('DELETE', item(10, false));
    expect(await op()).toBe('D');
    const again = await send('POST', `${draft}/_Item`, { PurchaseOrderItem: 10, Material: it10.Material, Plant: it10.Plant, OrderQuantity: 5 });
    expect(again.status).toBe(201);
    expect(await op()).toBe('R');
    expect((await send('GET', item(10, false))).body.OrderQuantity).toBe(5);
    await send('DELETE', item(10, false));
    expect(await op()).toBe('L');
    expect((await send('POST', `${draft}/Purchasing.Activate`, {})).status).toBe(200);
    expect((await send('GET', item(10, true))).status).toBe(404);
  });

  it('DR-14 Activate writes an item created again (R) as an update of the active one', async () => {
    await call('POST', `${active}/Purchasing.Edit`, { PreserveChanges: true });
    await pool.query("update purchasing_draft.purchase_order_item_d set draftentityoperationcode = 'R', order_quantity = 6 where purchase_order = $1 and purchase_order_item = 20", [PO]);
    expect((await call('POST', `${draft}/Purchasing.Activate`, {})).status).toBe(200);
    expect((await call('GET', item(20, true))).body.OrderQuantity).toBe(6);
  });
  it('DR-15 Prepare runs the checks of saving and reports them as messages without failing; Activate is refused', async () => {
    const created = (await call('POST', 'PurchaseOrders', { CompanyCode: '1000' })).body;
    const path = `PurchaseOrders(PurchaseOrder='${created.PurchaseOrder}',IsActiveEntity=false)`;
    const r = await service.handle(new Request(`${ROOT}${path}/Purchasing.Prepare`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-user': 'alice' }, body: '{"SideEffectsQualifier":""}' }));
    expect(r.status).toBe(200);
    const messages = JSON.parse(r.headers.get('sap-messages') ?? '[]') as { target?: string; numericSeverity: number }[];
    expect(messages.filter((m) => m.numericSeverity === 4).map((m) => m.target)).toEqual(expect.arrayContaining(['Supplier', 'OrderDate']));
    // nothing of the trial save is left: still a draft, no active order
    expect((await call('GET', path)).status).toBe(200);
    expect((await call('GET', `PurchaseOrders(PurchaseOrder='${created.PurchaseOrder}',IsActiveEntity=true)`)).status).toBe(404);
    expect((await call('POST', `${path}/Purchasing.Activate`, {})).status).toBe(400);
  });

  it('DR-16 Resume and Activate check the total ETag: a draft of an object changed since Edit is outdated', async () => {
    await call('POST', `${active}/Purchasing.Edit`, { PreserveChanges: true });
    await pool.query("update purchasing_draft.draft_admin set in_process_since = now() - interval '1 hour'");
    await pool.query('update purchasing.purchase_order set version = version + 1 where purchase_order = $1', [PO]);
    expect((await call('POST', `${draft}/Purchasing.Resume`, {})).body.error.code).toBe('ActiveEntityChanged');
  });

  it('DR-17 a bound action on an object another user holds locked is refused', async () => {
    await call('POST', `${active}/Purchasing.Edit`, { PreserveChanges: true }, 'bob');
    expect((await call('POST', `${active}/Purchasing.close`, {})).body.error.code).toBe('DraftLocked');
    await pool.query("update purchasing_draft.draft_admin set in_process_since = now() - interval '1 hour'");
    expect((await call('POST', `${active}/Purchasing.close`, {})).status).toBe(200);
  });

  it('DR-18 drafts not changed within their lifetime (28 days) are discarded', async () => {
    await call('POST', `${active}/Purchasing.Edit`, { PreserveChanges: true }, 'bob');
    await pool.query("update purchasing_draft.draft_admin set last_changed_at = now() - interval '29 days', in_process_since = now() - interval '29 days'");
    await call('POST', "PurchaseOrders(PurchaseOrder='4500000002',IsActiveEntity=true)/Purchasing.Edit", { PreserveChanges: true });
    expect((await call('GET', draft, undefined, 'bob')).status).toBe(404);
    expect((await call('GET', active)).body.HasDraftEntity).toBe(false);
  });
});
