// Drafts after SAP RAP and Common.SideEffects (D61, D62, ADR-035) in the demo's "Purchase Orders (Draft)" app, here
// served by smart-kit-server on PostgreSQL (/odata/purchasing-draft/: draft tables for orders and items). The browser
// is the user "me"; another user's drafts are made with the X-Smart-Kit-User header.
import { expect, test, type Page, type Response } from '@playwright/test';
import { evidence, filterInput, open, orderPath, resetServer, showFilters, waitForRows } from '../helpers';

const SVC = 'purchasing-draft';
const PG = `http://localhost:${process.env.E2E_PG_PORT ?? '4402'}/odata/${SVC}`;
const active = (po: string) => `${PG}/PurchaseOrders(PurchaseOrder='${po}',IsActiveEntity=true)`;
const draft = (po: string) => `${PG}/PurchaseOrders(PurchaseOrder='${po}',IsActiveEntity=false)`;
const item = (po: string, n: number, isActive: boolean) => `${PG}/PurchaseOrderItems(PurchaseOrder='${po}',PurchaseOrderItem=${n},IsActiveEntity=${isActive})`;
const items = (page: Page) => page.locator('[data-sk-section="Items"] [data-sk-row]');
const editor = (page: Page, n: number, path: string) => page.locator(`[data-sk-section="Items"] [data-sk-row*="PurchaseOrderItem=${n},"] [data-sk-cell-editor="${path}"] input:not([type="hidden"])`);
const as = (user: string) => ({ headers: { 'X-Smart-Kit-User': user } });
const drafts = async (page: Page) => Number((await (await page.request.get(`${PG}/PurchaseOrders/$count?$filter=IsActiveEntity eq false`)).text()));
const isWrite = (r: Response, method: string, part: string) => r.request().method() === method && decodeURIComponent(r.url()).includes(part);

test.beforeEach(async ({ page }) => resetServer(page));

test('E2E-DR-01 the draft app reads /odata/purchasing-draft/ from PostgreSQL; the list shows the own draft instead of its saved version', async ({ page }) => {
  const meta = await page.request.get(`${PG}/$metadata`);
  expect(meta.headers()['x-smart-kit-service']).toBe('postgres');
  expect(await meta.text()).toContain('<PropertyValue Property="DiscardAction" String="Purchasing.Discard"/>');
  await page.request.post(`${active('4500000001')}/Purchasing.Edit`, { data: { PreserveChanges: true } });
  await page.request.patch(draft('4500000001'), { data: { Description: 'In my draft' } });
  await open(page, '/po-draft');
  await waitForRows(page, 'PurchaseOrders');
  await showFilters(page);
  await filterInput(page, '$search').fill('4500000001');
  const list = page.waitForResponse((r) => r.url().includes(`/odata/${SVC}/PurchaseOrders?`) && decodeURIComponent(r.url()).includes('4500000001')
    && decodeURIComponent(r.url()).includes('SiblingEntity/IsActiveEntity eq null'));
  await filterInput(page, '$search').press('Enter');
  const res = await list;
  expect(res.headers()['x-smart-kit-service']).toBe('postgres');
  const rows = (await res.json()).value as { PurchaseOrder: string; IsActiveEntity: boolean; Description?: string }[];
  const mine = rows.filter((r) => r.PurchaseOrder === '4500000001');
  expect(mine).toHaveLength(1);
  expect(mine[0]!.IsActiveEntity).toBe(false);
  // the row is the draft: its object marker says so
  await expect(page.locator('[data-sk-table="PurchaseOrders"] [data-sk-draft-marker="own"]').first()).toBeVisible();
  await evidence(page, 'E2E-DR-01', undefined, '36-evidence');
  // another user's view of the same list: the saved version, no draft of mine
  const theirs = await (await page.request.get(`${PG}/PurchaseOrders?$filter=${encodeURIComponent("PurchaseOrder eq '4500000001' and (IsActiveEntity eq false or SiblingEntity/IsActiveEntity eq null)")}&$select=IsActiveEntity,Description`, as('bob'))).json();
  expect(theirs.value).toEqual([expect.objectContaining({ IsActiveEntity: true })]);
  expect(theirs.value[0].Description).not.toBe('In my draft');
});

test('E2E-DR-02 SideEffects: a changed item quantity shows the net amounts of the item and the order before saving; Save activates', async ({ page }) => {
  const po = '4500000001';
  await open(page, orderPath(po, { service: SVC }));
  await page.locator('[data-sk-global-actions] [data-sk-action="Edit"]').click();
  await expect(page.locator('[data-sk-save]')).toBeVisible();
  await page.locator('[data-sk-section="Items"]').scrollIntoViewIfNeeded();
  await expect(items(page).first()).toBeVisible();
  const first = await items(page).first().getAttribute('data-sk-row');
  const n = Number(/PurchaseOrderItem=(\d+)/.exec(first!)![1]);
  const before = await (await page.request.get(item(po, n, false))).json();
  const order = await (await page.request.get(`${draft(po)}?$select=NetAmount`)).json();
  const qty = Number(before.OrderQuantity) + 10;
  const expectedItem = Math.round(qty * Number(before.NetPrice) * 100) / 100;
  const expectedOrder = Math.round((Number(order.NetAmount) + expectedItem - Number(before.NetAmount)) * 100) / 100;
  const patch = page.waitForResponse((r) => isWrite(r, 'PATCH', `PurchaseOrderItem=${n},IsActiveEntity=false`));
  const itemRead = page.waitForResponse((r) => r.request().method() === 'GET' && decodeURIComponent(r.url()).includes(`PurchaseOrderItem=${n},IsActiveEntity=false)?$select=NetAmount`));
  const orderRead = page.waitForResponse((r) => r.request().method() === 'GET' && decodeURIComponent(r.url()).includes(`IsActiveEntity=false)?$select=NetAmount,BudgetAmount`));
  await editor(page, n, 'OrderQuantity').fill(String(qty));
  await editor(page, n, 'OrderQuantity').press('Tab');
  // FE order: the change goes to the draft, then the targets are read (SideEffects #NetAmount and #ItemTotals)
  const [p, i, o] = await Promise.all([patch, itemRead, orderRead]);
  expect(p.status()).toBe(200);
  expect(i.request().timing().startTime).toBeGreaterThanOrEqual(p.request().timing().startTime);
  // the browser asks for IEEE754Compatible JSON: decimals arrive as strings
  expect(Number((await i.json()).NetAmount)).toBeCloseTo(expectedItem, 2);
  expect(Number((await o.json()).NetAmount)).toBeCloseTo(expectedOrder, 2);
  const fmt = (x: number) => x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  await expect(page.locator(`[data-sk-section="Items"] [data-sk-row*="PurchaseOrderItem=${n},"]`)).toContainText(fmt(expectedItem));
  // the order's net amount (in edit mode in the editable header section / form, FE createEditableHeaderSection)
  await expect(page.locator('[data-sk-field-path="NetAmount"]').first()).toContainText(fmt(expectedOrder));
  // nothing saved yet
  expect((await (await page.request.get(item(po, n, true))).json()).OrderQuantity).toBe(Number(before.OrderQuantity));
  await page.keyboard.press('Escape'); // Tab moved on into the delivery date's picker
  await evidence(page, 'E2E-DR-02', undefined, '36-evidence');
  const prepare = page.waitForResponse((r) => isWrite(r, 'POST', 'Purchasing.Prepare'));
  const activate = page.waitForResponse((r) => isWrite(r, 'POST', 'Purchasing.Activate'));
  await page.locator('[data-sk-save]').click();
  expect((await prepare).status()).toBe(200);
  expect((await activate).status()).toBe(200);
  await expect(page.locator('[data-sk-global-actions] [data-sk-action="Edit"]')).toBeVisible();
  expect((await (await page.request.get(item(po, n, true))).json()).OrderQuantity).toBe(qty);
  expect((await (await page.request.get(`${active(po)}?$select=NetAmount`)).json()).NetAmount).toBeCloseTo(expectedOrder, 2);
  expect(await drafts(page)).toBe(0);
});

test('E2E-DR-03 Discard: the DiscardAction of the draft root is called; the saved version stays', async ({ page }) => {
  const po = '4500000003';
  const original = (await (await page.request.get(active(po))).json()).Description;
  await open(page, orderPath(po, { service: SVC }));
  await page.locator('[data-sk-global-actions] [data-sk-action="Edit"]').click();
  const description = page.locator('[data-sk-field-path="Description"]').first().locator('input:not([type="hidden"]), textarea').first();
  await description.fill('Throw away');
  await expect(page.locator('[data-sk-draft-status]')).toHaveText('Draft saved');
  expect((await (await page.request.get(draft(po))).json()).Description).toBe('Throw away');
  const discard = page.waitForResponse((r) => isWrite(r, 'POST', 'Purchasing.Discard'));
  await page.locator('[data-sk-cancel]').click();
  await page.locator('[data-sk-confirm-ok]').click();
  expect((await discard).status()).toBe(204);
  await expect(page.locator('[data-sk-global-actions] [data-sk-action="Edit"]')).toBeVisible();
  expect((await page.request.get(draft(po))).status()).toBe(404);
  expect((await (await page.request.get(active(po))).json()).Description).toBe(original);
});

test('E2E-DR-04 another user: locked while their lock holds; after it expires a warning, then the user takes the object over', async ({ page }) => {
  const po = '4500000004';
  await page.request.post(`${active(po)}/Purchasing.Edit`, { data: { PreserveChanges: true }, ...as('bob') });
  await page.request.patch(draft(po), { data: { Description: 'by bob' }, ...as('bob') });
  await open(page, orderPath(po, { service: SVC }));
  await expect(page.locator('.sk-dynamic-page__title [data-sk-draft-marker="other"]')).toBeVisible();
  await page.locator('[data-sk-global-actions] [data-sk-action="Edit"]').click();
  await page.locator('[data-sk-message-button]').click();
  await expect(page.locator('[data-sk-message="error"]')).toContainText('locked');
  expect(await drafts(page)).toBe(0); // the browser's user has no draft
  // bob's lock expires (RAP: optimistic phase); FE asks before overwriting the unsaved changes
  const expire = await page.request.post(`${PG.replace(/\/odata\/.*/, '')}/test/expire-locks`);
  expect(expire.ok()).toBeTruthy();
  await open(page, orderPath(po, { service: SVC }));
  await page.locator('[data-sk-global-actions] [data-sk-action="Edit"]').click();
  const dialog = page.locator('[data-sk-confirm="unsaved-changes"]');
  // FE C_DRAFT_OBJECT_PAGE_DRAFT_UNSAVED_CHANGES (shortened, the kit's texts never say "object")
  await expect(page.getByRole('dialog')).toContainText('bob has unsaved changes. If you start editing, they will be lost.');
  await evidence(page, 'E2E-DR-04', undefined, '36-evidence');
  const takeover = page.waitForResponse((r) => isWrite(r, 'POST', 'Purchasing.Edit') && r.request().postDataJSON()?.PreserveChanges === false);
  await page.locator('[data-sk-confirm-ok]').click();
  expect((await takeover).status()).toBe(200);
  await expect(page.locator('[data-sk-save]')).toBeVisible();
  expect(dialog).toBeDefined();
  expect((await (await page.request.get(draft(po))).json()).Description).not.toBe('by bob');
  expect((await page.request.get(draft(po), as('bob'))).status()).toBe(404);
});

test('E2E-DR-05 a new item in the draft is created in the draft table and the order totals are read again (SourceEntities)', async ({ page }) => {
  const po = '4500000005';
  await open(page, orderPath(po, { service: SVC }));
  await page.locator('[data-sk-global-actions] [data-sk-action="Edit"]').click();
  await expect(page.locator('[data-sk-save]')).toBeVisible();
  await page.locator('[data-sk-section="Items"]').scrollIntoViewIfNeeded();
  await expect(items(page).first()).toBeVisible();
  const count = await items(page).count();
  const created = page.waitForResponse((r) => isWrite(r, 'POST', `IsActiveEntity=false)/_Item`));
  const totals = page.waitForResponse((r) => r.request().method() === 'GET' && decodeURIComponent(r.url()).includes(`IsActiveEntity=false)?$select=NetAmount,BudgetAmount`));
  // the draft app creates items in a dialog (FE: fewer than 8 creation fields)
  await page.locator('[data-sk-section="Items"] [data-sk-action="Create"]').click();
  const dialog = page.getByRole('dialog', { name: 'New Purchase Order Item' });
  await dialog.locator('[data-sk-create-field="Material"] input:not([type="hidden"])').fill('MAT-10001');
  await dialog.locator('[data-sk-create-field="Plant"] input:not([type="hidden"])').fill('1010');
  await dialog.locator('[data-sk-create-field="OrderQuantity"] input:not([type="hidden"])').fill('3');
  await dialog.locator('[data-sk-create-submit]').click();
  expect((await created).status()).toBe(201);
  expect((await totals).status()).toBe(200);
  await expect(items(page)).toHaveCount(count + 1);
  const d = await (await page.request.get(`${draft(po)}/_Item/$count`)).text();
  const a = await (await page.request.get(`${active(po)}/_Item/$count`)).text();
  expect(Number(d)).toBe(Number(a) + 1);
});

test('E2E-DR-06 opening the own draft of a saved object calls Resume (FE handleDraftResumeAction)', async ({ page }) => {
  const po = '4500000006';
  await page.request.post(`${active(po)}/Purchasing.Edit`, { data: { PreserveChanges: true } });
  const resume = page.waitForResponse((r) => isWrite(r, 'POST', 'Purchasing.Resume'));
  await open(page, `/${SVC}/object?path=${encodeURIComponent(`PurchaseOrders(PurchaseOrder='${po}',IsActiveEntity=false)`)}`);
  expect((await resume).status()).toBe(200);
  await expect(page.locator('[data-sk-save]')).toBeVisible();
});
