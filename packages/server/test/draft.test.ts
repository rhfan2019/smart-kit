// Drafts of smart-kit-server after SAP RAP (ADR-035) on the PostgreSQL test bed: $metadata, reading both versions, the
// lock and its optimistic phase, changes computed by the rules inside the draft (what Common.SideEffects reads),
// operation codes, activation with the total ETag, discarding.
// Skipped when the database is not set up (npm run pg:setup); CI sets SMART_KIT_REQUIRE_PG=1.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildModel } from '@rhfan2019/smart-kit-core';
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

  it('adds the draft elements to $metadata, as Fiori elements expects them', () => {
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

  it('edits in a draft of its own; others see the object locked', async () => {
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
    // the own draft again: kept with PreserveChanges
    await call('PATCH', draft, { Description: 'kept' });
    expect((await call('POST', `${active}/Purchasing.Edit`, { PreserveChanges: true })).status).toBe(200);
    expect((await call('GET', draft)).body.Description).toBe('kept');
    // the active entity is changed through the draft only
    expect((await call('PATCH', active, { Description: 'x' })).body.error.code).toBe('DraftRequired');
  });

  it('runs the rules on every draft change: the computed values are in the draft before saving (SideEffects)', async () => {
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

  it('saves the draft with the rules of direct save (Activate) and discards it afterwards', async () => {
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

  it('creates a new object as a draft; saving checks it with the rules of create', async () => {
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
  it('keeps a deleted node in the draft (operation D) until Activate; creating it again makes it R', async () => {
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

  it('after the lock timeout the draft has unsaved changes: another user may take over without PreserveChanges', async () => {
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

  it('refuses to activate when the active object changed after Edit (total ETag)', async () => {
    await call('POST', `${active}/Purchasing.Edit`, { PreserveChanges: true });
    await pool.query("update purchasing.purchase_order set version = version + 1 where purchase_order = $1", [PO]);
    const r = await call('POST', `${draft}/Purchasing.Activate`, {});
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('ActiveEntityChanged');
  });
});
