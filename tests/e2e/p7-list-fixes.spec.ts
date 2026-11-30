/**
 * List report fixes (docs/25 S29, S35, the selected view of a saved view):
 * - S29: the table of another entity set's view reads `"/<Set>/@UI.LineItem"` (FE getManifestControlConfiguration);
 *   `onRowsChange` reports the rows of the shown table;
 * - S35: `navigationParameter` — an inbound navigation's conditions and view, applied once per navigation;
 * - a saved view brings back the view tab it was saved on.
 */
import { expect, test } from '@playwright/test';
import { filterInput, open, recordOData, resetServer, showFilters, waitForRows } from './helpers';

test.beforeEach(async ({ page }) => {
  await resetServer(page);
});

test('S29 the table of another entity set has the actions, columns and additionalProperties of "/Set/@UI.LineItem"', async ({ page }) => {
  const rec = recordOData(page);
  await open(page, '/po?contents=1');
  const orders = await waitForRows(page, 'PurchaseOrders');
  // the main table: the relative configuration
  await expect(orders.locator('[data-sk-action="Custom::Copy"]')).toBeVisible();
  await expect(orders.locator('[data-sk-action="invoiced"]')).toHaveCount(0);
  await expect(page.locator('[data-demo-rows-set]')).toHaveAttribute('data-demo-rows-set', 'PurchaseOrders');

  await page.locator('[data-sk-list-tab="items"]').click();
  const items = await waitForRows(page, 'PurchaseOrderItems');
  // the items table: its own configuration, not the main table's
  const action = items.locator('[data-sk-action="invoiced"]');
  await expect(action).toBeVisible();
  await expect(action).toBeDisabled();
  await expect(items.locator('[data-sk-action="Custom::Copy"]')).toHaveCount(0);
  await expect(items.locator('.ag-header-cell[col-id="Custom::Open"]')).toContainText('Open quantity');
  await expect(items.locator('.ag-header-cell[col-id="Custom::Overdue"]')).toHaveCount(0);
  await expect(items.locator('[data-demo-open-quantity]').first()).toBeVisible();
  // additionalProperties are read with the rows of this table only
  const select = (set: string) => rec.urls.filter((u) => new RegExp(`/${set}\\?`).test(u) && u.includes('$select=')).map((u) => u.match(/\$select=([^&]*)/)![1]!);
  await expect.poll(() => select('PurchaseOrderItems').some((s) => s.split(',').includes('InvoicedAmount'))).toBe(true);
  expect(select('PurchaseOrders').some((s) => s.split(',').includes('InvoicedAmount'))).toBe(false);
  // the selected contexts of the action carry them
  await items.locator('.ag-row[row-index]').first().locator('.ag-selection-checkbox input, input[type="checkbox"]').first().check();
  await expect(action).toBeEnabled();
  await action.click();
  await expect(page.locator('[data-sk-message-toast]')).toContainText(/Invoiced: 45\d+\/\d+ \d/);
  // onRowsChange: the rows of the table that is shown
  await expect(page.locator('[data-demo-rows-set]')).toHaveAttribute('data-demo-rows-set', 'PurchaseOrderItems');
  expect(Number(await page.locator('[data-demo-rows]').getAttribute('data-demo-rows'))).toBeGreaterThan(0);
  await page.locator('[data-sk-list-tab="orders"]').click();
  await waitForRows(page, 'PurchaseOrders');
  await expect(page.locator('[data-demo-rows-set]')).toHaveAttribute('data-demo-rows-set', 'PurchaseOrders');
});

const nav = (o: { supplier?: string; selectedTab?: string; navigationId?: string }) => encodeURIComponent(JSON.stringify({
  // the selection variant replaces every condition, so it brings the mandatory company code too
  selectionVariant: o.supplier ? { SelectOptions: [{ PropertyName: 'CompanyCode', Ranges: [{ Sign: 'I', Option: 'EQ', Low: '1000' }] }, { PropertyName: 'Supplier', Ranges: [{ Sign: 'I', Option: 'EQ', Low: o.supplier }] }] } : undefined,
  selectedTab: o.selectedTab, navigationId: o.navigationId,
}));

test('S35 an inbound navigation applies its conditions at once, also with initialLoad "Disabled", and wins over the restored state', async ({ page }) => {
  const rec = recordOData(page);
  // an earlier visit left another condition in the page state
  await open(page, '/po?mode=manual');
  await waitForRows(page, 'PurchaseOrders');
  await showFilters(page);
  await page.locator('[data-sk-filter="$search"] input').fill('zzz-nothing');
  await page.locator('[data-sk-go]').click();
  await expect(page.locator('[data-sk-table="PurchaseOrders"] [data-sk-nodata], [data-sk-table="PurchaseOrders"] .ag-overlay-no-rows-center').first()).toBeVisible();

  rec.urls.length = 0;
  await open(page, `/po?mode=manual&initialLoad=Disabled&nav=${nav({ supplier: '0000100126', navigationId: 'n1' })}`);
  const t = await waitForRows(page, 'PurchaseOrders');
  const dataUrls = () => rec.urls.filter((u) => /\/PurchaseOrders\?/.test(u) && u.includes('$select='));
  // every request of the list carries the navigation's condition and not the restored search
  expect(dataUrls().length).toBeGreaterThan(0);
  expect(dataUrls().every((u) => u.includes("Supplier eq '0000100126'") && !u.includes('zzz-nothing'))).toBe(true);
  const suppliers = await t.locator('.ag-row[row-index]:not(.ag-row-pinned) [col-id="DataField::Supplier"]').allInnerTexts();
  expect(suppliers.length).toBeGreaterThan(0);
  expect(suppliers.every((s) => s.includes('100126'))).toBe(true);
  await showFilters(page);
  await expect(page.locator('[data-sk-filter="Supplier"]')).toContainText('100126');
  await expect(page.locator('[data-sk-variant]')).toHaveText('Standard');

  // the user changes the filter; showing the page again with the same navigation (reload) keeps the user's state
  await page.locator('[data-sk-filter="$search"] input').fill('4500000001');
  await page.locator('[data-sk-go]').click();
  await expect.poll(() => rec.urls.some((u) => u.includes('$search=') && u.includes('4500000001'))).toBe(true);
  await page.reload();
  await expect(page.locator('#demo-main')).toBeVisible();
  await showFilters(page);
  await expect(page.locator('[data-sk-filter="$search"] input')).toHaveValue('4500000001');

  // the same conditions with a new id are a new navigation: applied again (the search is cleared)
  await open(page, `/po?mode=manual&initialLoad=Disabled&nav=${nav({ supplier: '0000100126', navigationId: 'n2' })}`);
  await waitForRows(page, 'PurchaseOrders');
  await showFilters(page);
  await expect(page.locator('[data-sk-filter="$search"] input')).toHaveValue('');
  await expect(page.locator('[data-sk-filter="Supplier"]')).toContainText('100126');
});

test('S35 selectedTab opens the list on that view', async ({ page }) => {
  await open(page, `/po?views=tabs&nav=${nav({ selectedTab: 'InDelivery', navigationId: 't1' })}`);
  await waitForRows(page, 'PurchaseOrders');
  await expect(page.locator('[data-sk-list-tab="InDelivery"]')).toHaveAttribute('aria-selected', 'true');
  // the user selects another view: a reload with the same navigation keeps it
  const other = page.locator('[data-sk-list-tab]:not([data-sk-list-tab="InDelivery"])').first();
  const key = await other.getAttribute('data-sk-list-tab');
  await other.click();
  await expect(other).toHaveAttribute('aria-selected', 'true');
  await page.reload();
  await expect(page.locator(`[data-sk-list-tab="${key}"]`)).toHaveAttribute('aria-selected', 'true');
});

test('S35 a navigation that leaves a mandatory filter field empty reads nothing and marks the field', async ({ page }) => {
  const rec = recordOData(page);
  const sv = encodeURIComponent(JSON.stringify({ selectionVariant: { SelectOptions: [{ PropertyName: 'Supplier', Ranges: [{ Sign: 'I', Option: 'EQ', Low: '0000100126' }] }] }, navigationId: 'm1' }));
  await open(page, `/po?mode=manual&nav=${sv}`);
  await expect(page.locator('.sk-dynamic-page__header')).toBeVisible();
  await expect(page.locator('[data-sk-filter="CompanyCode"] [aria-invalid="true"], [data-sk-filter="CompanyCode"] [data-error]').first()).toBeVisible();
  await expect(page.locator('[data-sk-filter="Supplier"]')).toContainText('100126');
  expect(rec.urls.filter((u) => /\/PurchaseOrders\?/.test(u) && u.includes('$select='))).toEqual([]);
});

test('a saved view brings back the view tab it was saved on', async ({ page }) => {
  await open(page, '/po?views=tabs');
  await waitForRows(page, 'PurchaseOrders');
  const first = await page.locator('[data-sk-list-tab]').first().getAttribute('data-sk-list-tab');
  await expect(page.locator('[data-sk-variant-modified]')).toHaveCount(0);
  await page.locator('[data-sk-list-tab="Closed"]').click();
  // selecting another view modifies the page view (FE: a personalization change of the variant)
  await expect(page.locator('[data-sk-variant-modified]')).toBeVisible();
  await page.locator('[data-sk-variant]').click();
  await page.locator('[data-sk-variant-saveas]').click();
  const dialog = page.getByRole('dialog', { name: 'Save As' });
  await dialog.getByRole('textbox', { name: 'View' }).fill('On closed');
  await dialog.locator('[data-sk-variant-saveas-ok]').click();
  await expect(page.locator('[data-sk-variant]')).toHaveText('On closed');
  await expect(page.locator('[data-sk-variant-modified]')).toHaveCount(0);

  await page.locator(`[data-sk-list-tab="${first}"]`).click();
  await expect(page.locator(`[data-sk-list-tab="${first}"]`)).toHaveAttribute('aria-selected', 'true');
  await page.locator('[data-sk-variant]').click();
  await page.locator('[data-sk-variant-item="On closed"]').click();
  await expect(page.locator('[data-sk-list-tab="Closed"]')).toHaveAttribute('aria-selected', 'true');
  await page.locator('[data-sk-variant]').click();
  await page.locator('[data-sk-variant-item="Standard"]').click();
  await expect(page.locator(`[data-sk-list-tab="${first}"]`)).toHaveAttribute('aria-selected', 'true');
});

/** Samples the shown view's table every frame until `stop()`: rows, first row, busy indicator, tab texts. */
async function sampleViews(page: import('@playwright/test').Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __frames: unknown[]; __stop: boolean };
    w.__frames = [];
    w.__stop = false;
    const t0 = performance.now();
    const sample = () => {
      const panel = [...document.querySelectorAll<HTMLElement>('.sk-list-tabs__panel')].find((x) => x.style.display !== 'none');
      const rows = panel ? [...panel.querySelectorAll('[data-sk-row]')] : [];
      w.__frames.push({
        t: Math.round(performance.now() - t0), rows: rows.length, first: rows[0]?.getAttribute('data-sk-row') ?? null,
        busy: Boolean(panel?.querySelector('[data-sk-busy]')), nodata: Boolean(panel?.querySelector('[data-sk-nodata]')),
        tabs: [...document.querySelectorAll('[data-sk-list-tab]')].map((x) => x.textContent),
      });
      if (!w.__stop) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  return async () => page.evaluate(() => {
    const w = window as unknown as { __frames: { t: number; rows: number; first: string | null; busy: boolean; nodata: boolean; tabs: string[] }[]; __stop: boolean };
    w.__stop = true;
    return w.__frames;
  });
}

test('D70 views: a view opened before is shown again at once with its rows; a rebind keeps the rows, busy only after 1 s', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page, '/po?views=type&table=responsive');
  const shown = page.locator('[data-sk-table="PurchaseOrders"]:visible [data-sk-row]');
  await expect(shown.first()).toBeVisible();
  const nb = await shown.first().getAttribute('data-sk-row');
  // the table element of the first view, to tell a kept table from a new one
  await page.locator('[data-sk-table="PurchaseOrders"]:visible').evaluate((el) => { (el as unknown as { __d70: boolean }).__d70 = true; });
  await page.locator('[data-sk-list-tab="TypeFO"]').click();
  await expect(shown.first()).not.toHaveAttribute('data-sk-row', nb!);
  const fo = await shown.first().getAttribute('data-sk-row');
  // every list request takes 1.5 s from now on
  await page.route(/\/PurchaseOrders\?/, async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.fallback(); });

  // back to the first view: its table is still there (sap.m.IconTabBar keeps it), nothing is read again
  let stop = await sampleViews(page);
  await page.locator('[data-sk-list-tab="TypeNB"]').click();
  await page.waitForTimeout(600);
  let frames = await stop();
  expect(frames.every((f) => f.rows > 0 && !f.busy && !f.nodata)).toBe(true);
  const back = frames.filter((f) => f.first !== fo);
  expect(back.length).toBeGreaterThan(5);
  expect(back.every((f) => f.first === nb)).toBe(true);
  expect(await page.locator('[data-sk-table="PurchaseOrders"]:visible').evaluate((el) => (el as unknown as { __d70?: boolean }).__d70)).toBe(true);
  // the counts stay on the tabs
  expect(frames.every((f) => f.tabs.every((x) => /\(\d+\)$/.test(x ?? '')))).toBe(true);

  // a rebind (new filter): the old rows stay until the new ones are in; the busy indicator comes after 1 s
  stop = await sampleViews(page);
  await showFilters(page);
  await filterInput(page, 'Supplier').fill('0000100126');
  await filterInput(page, 'Supplier').press('Enter');
  await expect(shown.first()).not.toHaveAttribute('data-sk-row', nb!, { timeout: 5000 });
  frames = await stop();
  expect(frames.every((f) => f.rows > 0 && !f.nodata)).toBe(true);
  const loading = frames.filter((f) => f.first === nb);
  const firstBusy = loading.find((f) => f.busy);
  expect(firstBusy?.t ?? Infinity).toBeGreaterThanOrEqual(1000 + (loading[0]?.t ?? 0) - 50);
  expect(frames.at(-1)!.busy).toBe(false);

  // the other view was hidden while the filter changed: shown again it keeps its old rows while it is rebound
  stop = await sampleViews(page);
  await page.locator('[data-sk-list-tab="TypeFO"]').click();
  await expect(shown.first()).not.toHaveAttribute('data-sk-row', fo!, { timeout: 5000 });
  frames = await stop();
  expect(frames.every((f) => f.rows > 0 && !f.nodata)).toBe(true);
  expect(frames.filter((f) => f.first === fo).length).toBeGreaterThan(5);
});

test('D70 FCL: the row of the object open in the next column is navigated (FE deepestPath, sap.m.ListItemBase navigated)', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await open(page, '/fcl');
  const list = await waitForRows(page, 'PurchaseOrders');
  const row = (i: number) => list.locator(`.ag-row[row-index="${i}"]`);
  const navigated = list.locator('.ag-row.sk-table__row--navigated');
  await expect(navigated).toHaveCount(0);
  await row(1).locator('[data-sk-row-nav]').click();
  await expect(page).toHaveURL(/object=/);
  // every part of the row (pinned columns and center) carries the state; only that row
  await expect(row(1).first()).toHaveClass(/sk-table__row--navigated/);
  expect(new Set(await navigated.evaluateAll((els) => els.map((e) => e.getAttribute('row-index'))))).toEqual(new Set(['1']));
  // the bar at the end of the row (sapMLIBNavigated): on the last column's cell only
  const bars = await list.locator('.ag-row[row-index="1"] .ag-cell').evaluateAll((els) => els.filter((e) => getComputedStyle(e).boxShadow.includes('inset')).map((e) => e.classList.contains('ag-column-last')));
  expect(bars).toEqual([true]);
  // another row: the mark moves
  await row(3).locator('[data-sk-row-nav]').click();
  await expect(row(3).first()).toHaveClass(/sk-table__row--navigated/);
  await expect(row(1).first()).not.toHaveClass(/sk-table__row--navigated/);
  // an item in the third column: its row in the object page's items table is navigated, the order's row stays
  const col1 = page.locator('[data-sk-fcl-column="1"] .sk-object-page-switch__shown');
  await col1.locator('[data-sk-anchor="Items"]').click();
  const item = col1.locator('[data-sk-section="Items"] [data-sk-row]').first();
  await expect(item).toBeVisible();
  await expect(item).not.toHaveAttribute('aria-current', 'true');
  await item.click();
  await expect(page).toHaveURL(/sub=/);
  await expect(item).toHaveAttribute('aria-current', 'true');
  await expect(item).toHaveAttribute('data-sk-navigated', 'true');
  expect(await item.locator('td').last().evaluate((e) => getComputedStyle(e).boxShadow)).toContain('inset');
  await expect(row(3).first()).toHaveClass(/sk-table__row--navigated/);
  // closing the third column: the item stays the navigated one (deepestPath is not shortened, as in FE)
});
