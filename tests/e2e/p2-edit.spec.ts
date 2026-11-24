/** Phase 2 · Object page editing (docs/13 §7): direct save on /odata/purchasing/, draft on /odata/purchasing-draft/. */
import { expect, test, type Page } from '@playwright/test';
import { evidence, MOCK, ON_PG, open, orderPath, PURCHASING, resetServer } from './helpers';

test.beforeEach(async ({ page }) => resetServer(page));

const field = (page: Page, path: string) => page.locator(`[data-sk-field-path="${path}"]`).first();
const input = (page: Page, path: string) => field(page, path).locator('input:not([type="hidden"]), textarea').first();
const footer = (page: Page) => page.locator('.sk-dynamic-page__footer');
const get = async (page: Page, svc: string, path: string) => (await page.request.get(`${svc === 'purchasing' ? PURCHASING : `${MOCK}/odata/${svc}`}/${path}`)).json();

test('P2-OP-15 P2-OP-16 edit keeps the layout; the footer offers Save and Cancel; initial focus on the first editable field', async ({ page }) => {
  await open(page, orderPath('4500000001'));
  const label = page.locator('[data-sk-group="GeneralData"] [data-sk-field-path="Description"] .sk-form__label');
  const before = await label.boundingBox();
  await page.locator('[data-sk-action="Edit"]').click();
  await expect(footer(page).locator('[data-sk-save]')).toBeVisible();
  await expect(footer(page).locator('[data-sk-cancel]')).toBeVisible();
  // no mandatory field is empty: the first editable element gets the focus
  await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[data-sk-editable]')))).toBe(true);
  const sections = await page.locator('[data-sk-section]').evaluateAll((els) => els.map((e) => e.getAttribute('data-sk-section')));
  expect(sections.slice(1)).toEqual(['GeneralInformation', 'Custom::Timeline', 'Items', 'NotesSection']);
  const after = await page.locator('[data-sk-group="GeneralData"] [data-sk-field-path="Description"] .sk-form__label').boundingBox();
  expect(Math.abs(after!.x - before!.x)).toBeLessThan(2); // same column
  await evidence(page, 'P2-OP-15');
});

test('P2-OP-16 initial focus on the first empty mandatory field', async ({ page }) => {
  await open(page, orderPath('4500000001'));
  await page.locator('[data-sk-action="Edit"]').click();
  await input(page, 'PurchasingGroup').fill('');
  await page.locator('[data-sk-cancel]').click();
  await page.locator('[data-sk-confirm-ok]').click();
  // a new object has empty mandatory fields: the first one is focused
  await open(page, '/purchasing/object?create=PurchaseOrders&layout=anchor');
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[data-sk-mandatory-empty]')?.getAttribute('data-sk-field-path'))).toBeTruthy();
});

test('P2-OP-17 direct save: PATCH with If-Match; a stale ETag is reported as a conflict and nothing is overwritten', async ({ page }) => {
  await open(page, orderPath('4500000003'));
  const patches: { ifMatch?: string; body: string }[] = [];
  page.on('request', (r) => { if (r.method() === 'PATCH') patches.push({ ifMatch: r.headers()['if-match'], body: r.postData() ?? '' }); });
  await page.locator('[data-sk-action="Edit"]').click();
  await input(page, 'Description').fill('Changed in the UI');
  await page.locator('[data-sk-save]').click();
  await expect(page.locator('[data-sk-action="Edit"]')).toBeVisible();
  expect(patches[0]!.ifMatch).toBeTruthy();
  expect(JSON.parse(patches[0]!.body)).toEqual({ Description: 'Changed in the UI' });
  expect((await get(page, 'purchasing', "PurchaseOrders('4500000003')")).Description).toBe('Changed in the UI');
  // someone else changes the order while we edit
  await page.locator('[data-sk-action="Edit"]').click();
  const current = await get(page, 'purchasing', "PurchaseOrders('4500000003')");
  await page.request.patch(`${PURCHASING}/PurchaseOrders('4500000003')`, { data: { Description: 'Changed by someone else' }, headers: { 'If-Match': current['@odata.etag'] } });
  await input(page, 'Description').fill('Mine');
  await page.locator('[data-sk-save]').click();
  await page.locator('[data-sk-message-button]').click();
  await expect(page.locator('[data-sk-message="error"]')).toContainText(/changed this/);
  expect((await get(page, 'purchasing', "PurchaseOrders('4500000003')")).Description).toBe('Changed by someone else');
});

test('P2-OP-20 global edit: editable header fields move to a temporary "Header" section before all sections', async ({ page }) => {
  await open(page, orderPath('4500000001'));
  await page.locator('[data-sk-action="Edit"]').click();
  const first = page.locator('[data-sk-section]').first();
  await expect(first).toHaveAttribute('data-sk-section', '$Header');
  await expect(page.locator('[data-sk-anchor="$Header"]')).toHaveText('Header');
  for (const p of ['Description', 'PurchasingGroup', 'OrderDate', 'Supplier']) await expect(first.locator(`[data-sk-field-path="${p}"] [data-sk-editor], [data-sk-field-path="${p}"] input`).first()).toBeVisible();
  // not editable (key, immutable): shown in the section, read-only (FE createEditableHeaderSection, stage 6)
  await expect(first.locator('[data-sk-field-path="PurchaseOrder"] input')).toHaveCount(0);
  await expect(first.locator('[data-sk-field-path="CompanyCode"] input')).toHaveCount(0);
  await expect(first.locator('[data-sk-field-path="CompanyCode"]')).toHaveCount(1);
  await evidence(page, 'P2-OP-20');
});

test('P2-OP-21 no partial header edit (FE V4): no "Edit Header" button; editing hides the header content, the header is edited in its section', async ({ page }) => {
  // Fiori elements V4 has no partial header edit dialog (stage 5, editableHeaderContent default true, D44)
  await open(page, orderPath('4500000005'));
  await expect(page.locator('[data-sk-facet]').first()).toBeVisible();
  await expect(page.locator('[data-sk-edit-header]')).toHaveCount(0);
  await page.locator('[data-sk-action="Edit"]').click();
  await expect(page.locator('[data-sk-section]').first()).toHaveAttribute('data-sk-section', '$Header');
  await expect(page.locator('.sk-object-header__facets [data-sk-facet]')).toHaveCount(0);
  await evidence(page, 'P2-OP-21');
});

test('P2-OP-22 inline create of a subobject: "Create" adds an editable row at the top of the table; Ctrl+Enter does the same (D60)', async ({ page }) => {
  await open(page, orderPath('4500000003'));
  const countBefore = (await get(page, 'purchasing', "PurchaseOrders('4500000003')/_Item/$count").catch(() => 0)) as number;
  await page.locator('[data-sk-action="Edit"]').click();
  await page.locator('[data-sk-anchor="Items"]').click();
  const items = page.locator('[data-sk-section="Items"] .sk-table');
  const cell = (row: ReturnType<typeof items.locator>, path: string) => row.locator(`[data-sk-cell-editor="${path}"] input:not([type="hidden"])`);
  await items.locator('[data-sk-action="Create"]').click();
  // FE Inline: a new row in the table (not a form above it), its first input focused
  const row = items.locator('[data-sk-row]').first();
  await expect(cell(row, 'Material')).toBeVisible();
  await expect(cell(row, 'PurchaseOrderItem')).toBeFocused();
  await cell(row, 'Material').fill('MAT-10001');
  await cell(row, 'Plant').fill('1010');
  await cell(row, 'OrderQuantity').fill('5');
  await cell(row, 'OrderQuantity').press('Tab');
  await evidence(page, 'P2-OP-22', items);
  // direct save: the new row is transient (FE sticky session) and sent with Save (D55)
  const itemCount = async () => Number(await (await page.request.get(`${PURCHASING}/PurchaseOrders('4500000003')/_Item/$count`)).text());
  await page.waitForTimeout(300);
  expect(await itemCount()).toBe(Number(countBefore));
  // Ctrl+Enter in the table adds another row at the top
  await cell(row, 'Plant').press('Control+Enter');
  await expect(items.locator('[data-sk-row]').nth(1).locator('[data-sk-cell-editor="Material"] input:not([type="hidden"])')).toHaveValue('MAT-10001');
  // Save checks its mandatory cells and stays in edit mode
  await footer(page).locator('[data-sk-save]').click();
  await expect(items.locator('[data-sk-row]').first().locator('[data-sk-cell-editor="Material"]')).toContainText(/required|enter/i);
  await expect(footer(page).locator('[data-sk-save]')).toBeVisible();
  // the empty row goes again (a transient row is just dropped), then Save creates the filled one
  await items.locator('[data-sk-row]').first().locator('input[type="checkbox"]').check();
  await items.locator('[data-sk-action="Delete"]').click();
  await page.locator('[data-sk-delete-confirm]').click();
  await footer(page).locator('[data-sk-save]').click();
  await expect(page.locator('[data-sk-action="Edit"]')).toBeVisible();
  await expect.poll(itemCount).toBe(Number(countBefore) + 1);
});

test('D60 a changed sub-table cell is kept until Save and saved with it', async ({ page }) => {
  const po = '4500000005';
  await open(page, orderPath(po));
  await page.locator('[data-sk-action="Edit"]').click();
  await page.locator('[data-sk-anchor="Items"]').click();
  const items = page.locator('[data-sk-section="Items"] .sk-table');
  const first = items.locator('[data-sk-row]').first();
  const quantity = first.locator('[data-sk-cell-editor="OrderQuantity"] input:not([type="hidden"])');
  // keys and immutable properties stay text on a saved row
  await expect(quantity).toBeVisible();
  await expect(first.locator('[data-sk-cell-editor="Material"]')).toHaveCount(0);
  const rows = (await get(page, 'purchasing', `PurchaseOrders('${po}')/_Item?$orderby=PurchaseOrderItem`)).value as { PurchaseOrderItem: number }[];
  const path = `PurchaseOrders('${po}')/_Item(PurchaseOrder='${po}',PurchaseOrderItem=${rows[0]!.PurchaseOrderItem})`;
  await quantity.fill('17');
  await quantity.press('Tab');
  await page.waitForTimeout(300);
  expect(Number((await get(page, 'purchasing', path)).OrderQuantity)).not.toBe(17);
  await footer(page).locator('[data-sk-save]').click();
  await expect(page.locator('[data-sk-action="Edit"]')).toBeVisible();
  await expect.poll(async () => Number((await get(page, 'purchasing', path)).OrderQuantity)).toBe(17);
});

test('TECH-015 (template #14) direct save: a changed field and a new sub-table row are saved together; Cancel drops a new row', async ({ page }) => {
  const po = '4500000004';
  const itemCount = async () => Number(await (await page.request.get(`${PURCHASING}/PurchaseOrders('${po}')/_Item/$count`)).text());
  const before = await itemCount();
  await open(page, orderPath(po));
  const items = page.locator('[data-sk-section="Items"] .sk-table');
  const addRow = async (material: string) => {
    await page.locator('[data-sk-anchor="Items"]').click();
    await items.locator('[data-sk-action="Create"]').click();
    // the new row in the table (D60)
    const row = items.locator('[data-sk-row]').first();
    const cell = (path: string) => row.locator(`[data-sk-cell-editor="${path}"] input:not([type="hidden"])`);
    await cell('Material').fill(material);
    await cell('Plant').fill('1010');
    await cell('OrderQuantity').fill('2');
    await cell('OrderQuantity').press('Tab');
    await expect(cell('Material')).toHaveValue(material);
  };
  // Cancel: the new row is dropped, nothing reaches the service
  await page.locator('[data-sk-action="Edit"]').click();
  await addRow('MAT-10001');
  await footer(page).locator('[data-sk-cancel]').click();
  await page.locator('[data-sk-confirm-ok]').click();
  await expect(page.locator('[data-sk-action="Edit"]')).toBeVisible();
  await expect(items.locator('[data-sk-row]').first()).not.toContainText('MAT-10001');
  expect(await itemCount()).toBe(before);
  // a field of the order and a new item in one save (the order's PATCH first): no 412, both saved
  await page.locator('[data-sk-action="Edit"]').click();
  await input(page, 'Description').fill('Saved with its new item');
  await input(page, 'Description').blur();
  await addRow('MAT-10002');
  await footer(page).locator('[data-sk-save]').click();
  // a failed save stays in edit mode
  await expect(page.locator('[data-sk-action="Edit"]')).toBeVisible();
  await expect.poll(itemCount).toBe(before + 1);
  expect((await get(page, 'purchasing', `PurchaseOrders('${po}')`)).Description).toBe('Saved with its new item');
});

test('P2-OP-24 delete in display mode asks for confirmation and goes back to the list', async ({ page }) => {
  await open(page, orderPath('4500000007'));
  await page.locator('[data-sk-action="Delete"]').click();
  const dialog = page.locator('.mantine-Modal-content').filter({ hasText: 'Delete 4500000007?' });
  await expect(dialog).toBeVisible();
  await evidence(page, 'P2-OP-24', dialog);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect((await page.request.get(`${PURCHASING}/PurchaseOrders('4500000007')`)).status()).toBe(200);
  await page.locator('[data-sk-action="Delete"]').click();
  await page.locator('[data-sk-confirm-ok]').click();
  await expect(page).toHaveURL(/\/po(\?|$)/);
  expect((await page.request.get(`${PURCHASING}/PurchaseOrders('4500000007')`)).status()).toBe(404);
});

test('P2-OP-25 create mode: the title shows "New Purchase Order" until the object has its number', async ({ page }) => {
  await open(page, '/purchasing/object?create=PurchaseOrders&layout=anchor');
  await expect(page.locator('.sk-dynamic-page__heading')).toHaveText('New Purchase Order');
  await input(page, 'Supplier').fill('0000100001');
  await input(page, 'CompanyCode').fill('1000');
  await field(page, 'PurchaseOrderType').locator('input[role="combobox"]').click();
  await page.getByRole('option', { name: /Standard Order/ }).click();
  await input(page, 'PurchasingGroup').fill('P02');
  await field(page, 'OrderDate').locator('input[data-sk-editor="date"]').fill('2026-12-01');
  await field(page, 'OrderDate').locator('input[data-sk-editor="date"]').press('Tab');
  await input(page, 'Description').fill('Created in create mode');
  await evidence(page, 'P2-OP-25');
  await page.locator('[data-sk-save]').click();
  await expect(page.locator('.sk-dynamic-page__heading')).toHaveText('4500010001');
  await expect(page.locator('.sk-dynamic-page__subheading')).toHaveText('Created in create mode');
});

test('P2-OP-27 edit mode: validation messages in the message popover; pressing one focuses the field', async ({ page }) => {
  await open(page, orderPath('4500000001'));
  await page.locator('[data-sk-action="Edit"]').click();
  await input(page, 'PurchasingGroup').fill('');
  await page.locator('[data-sk-save]').click();
  const button = footer(page).locator('[data-sk-message-button="error"]');
  await expect(button).toBeVisible();
  await expect(field(page, 'PurchasingGroup')).toContainText('enter a value');
  await button.click();
  const msg = page.locator('[data-sk-message-target="PurchasingGroup"] button');
  await expect(msg).toBeVisible();
  await evidence(page, 'P2-OP-27');
  await msg.click();
  await expect(input(page, 'PurchasingGroup')).toBeFocused();
  // server-side validation (OrderDate after 2099) shows as a field error too
  await input(page, 'PurchasingGroup').fill('P03');
  await field(page, 'OrderDate').locator('input[data-sk-editor="date"]').fill('2100-01-01');
  await field(page, 'OrderDate').locator('input[data-sk-editor="date"]').press('Tab');
  await page.locator('[data-sk-save]').click();
  await expect(field(page, 'OrderDate')).toContainText(/2099/);
});

test('P2-GEN-05 the edit strategy follows the model: PATCH on the direct-save service, draft actions on the draft service', async ({ page }) => {
  const calls: string[] = [];
  page.on('request', (r) => { if (r.method() !== 'GET' && r.url().includes('/odata/')) calls.push(`${r.method()} ${decodeURIComponent(r.url().replace(/^.*\/odata\//, ''))}`); });
  await open(page, orderPath('4500000003'));
  await page.locator('[data-sk-action="Edit"]').click();
  await input(page, 'Description').fill('direct');
  await page.locator('[data-sk-save]').click();
  await expect(page.locator('[data-sk-action="Edit"]')).toBeVisible();
  expect(calls).toEqual(["PATCH purchasing/PurchaseOrders('4500000003')"]);
  calls.length = 0;
  await open(page, orderPath('4500000003', { service: 'purchasing-draft' }));
  await page.locator('[data-sk-action="Edit"]').click();
  await input(page, 'Description').fill('draft');
  await page.locator('[data-sk-save]').click();
  await expect(page.locator('[data-sk-action="Edit"]')).toBeVisible();
  // the action names come from Common.DraftRoot: CAP's on the test service, RAP's on the PostgreSQL service (D62)
  const [edit, activate] = ON_PG ? ['Edit', 'Activate'] : ['draftEdit', 'draftActivate'];
  expect(calls[0]).toBe(`POST purchasing-draft/PurchaseOrders(PurchaseOrder='4500000003',IsActiveEntity=true)/Purchasing.${edit}`);
  expect(calls).toContain("PATCH purchasing-draft/PurchaseOrders(PurchaseOrder='4500000003',IsActiveEntity=false)");
  expect(calls[calls.length - 1]).toBe(`POST purchasing-draft/PurchaseOrders(PurchaseOrder='4500000003',IsActiveEntity=false)/Purchasing.${activate}`);
});
