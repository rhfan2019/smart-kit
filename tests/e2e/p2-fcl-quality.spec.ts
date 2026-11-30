/** Phase 2 · Flexible column layout (docs/13 §10) and cross-cutting quality (§11). */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { evidence, open, orderPath, resetServer, table, waitForRows } from './helpers';

test.beforeEach(async ({ page }) => resetServer(page));

const col = (page: Page, i: number) => page.locator(`[data-sk-fcl-column="${i}"]`);
const width = (page: Page, i: number) => col(page, i).evaluate((e) => e.getBoundingClientRect().width);

test('P2-FCL-01 P2-FCL-05 P2-DPL-01 list in the first column, object page in the second, sub-object page in the third; each column is a dynamic page', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await open(page, '/fcl');
  await waitForRows(page, 'PurchaseOrders');
  await expect(page.locator('[data-sk-fcl="OneColumn"]')).toBeVisible();
  await table(page, 'PurchaseOrders').locator('[data-sk-row-nav]').first().click();
  await expect(page.locator('[data-sk-fcl="TwoColumnsMidExpanded"]')).toBeVisible();
  await expect(col(page, 1).locator('.sk-dynamic-page__heading')).toHaveText(/^45\d{8}$/);
  // the separators between the columns take a few pixels (S23)
  expect(Math.abs(await width(page, 0) / 1600 * 100 - 33)).toBeLessThan(1.5);
  expect(Math.abs(await width(page, 1) / 1600 * 100 - 67)).toBeLessThan(1.5);
  // items: the item opens in the third column
  await col(page, 1).locator('[data-sk-anchor="Items"]').click();
  await col(page, 1).locator('[data-sk-section="Items"] [data-sk-row]').first().click();
  await expect(page.locator('[data-sk-fcl="ThreeColumnsMidExpanded"]')).toBeVisible();
  expect(await width(page, 1)).toBeGreaterThan(await width(page, 0));
  expect(await width(page, 1)).toBeGreaterThan(await width(page, 2));
  for (const i of [0, 1, 2]) await expect(col(page, i).locator('.sk-dynamic-page').first()).toBeVisible();
  await expect(col(page, 2).locator('.sk-dynamic-page__heading')).toHaveText(/^\d+$/);
  await expect(col(page, 2).locator('[data-sk-microchart="harvey"][role="img"], [data-sk-microchart="harvey"]').first()).not.toContainText('No data');
  // the narrow list column keeps its toolbar inside: actions move into "More"
  await expect(col(page, 0).locator('.sk-table__toolbar [data-sk-action="Create"]')).toHaveCount(0);
  await expect(col(page, 0).locator('.sk-table__toolbar [aria-label="More actions"]')).toBeVisible();
  await evidence(page, 'P2-FCL-01');
  // narrow screens show only the last column
  await page.setViewportSize({ width: 900, height: 900 });
  await expect(col(page, 0)).toBeHidden();
  await expect(col(page, 1)).toBeHidden();
  await expect(col(page, 2)).toBeVisible();
});

test('P2-FCL-06 D64 the list report in the first column sets its own initial focus; the layout does not focus the title\'s variant button', async ({ page }) => {
  await open(page, '/fcl');
  await waitForRows(page, 'PurchaseOrders');
  // FE Fcl.view.xml autoFocus="false": the list report's initial focus (LR-14: a filter field or Go in the expanded header)
  await expect.poll(() => page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null;
    return Boolean(a?.closest('[data-sk-filter]') || a?.dataset.skGo !== undefined);
  })).toBe(true);
  expect(await page.evaluate(() => document.activeElement?.closest('.sk-variant') ?? null)).toBeNull();
  await expect(page.locator('.sk-variant__button')).not.toBeFocused();
});

test('P2-FCL-07 D64 opened with an object, the object page in the last column sets the initial focus (FE onPageReady): its first header action, without a focus ring before keyboard input', async ({ page }) => {
  await open(page, `/fcl?object=${encodeURIComponent("PurchaseOrders('4500000001')")}`);
  await waitForRows(page, 'PurchaseOrders');
  const edit = col(page, 1).locator('[data-sk-action="Edit"]');
  await expect(edit).toBeFocused();
  // a host's own :focus-visible rule (unlayered) does not draw the ring of the initial focus either
  await page.addStyleTag({ content: 'button:focus-visible { outline: 2px solid red; outline-offset: 2px; }' });
  expect(await page.evaluate(() => document.documentElement.dataset.skInput ?? null)).toBeNull();
  expect(await edit.evaluate((e) => getComputedStyle(e).outlineStyle)).toBe('none');
  // the list in the first column does not take the focus (only the right-most page sets it)
  await page.waitForTimeout(500);
  await expect(edit).toBeFocused();
  // after keyboard input the focus ring is drawn
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(edit).toBeFocused();
  expect(await edit.evaluate((e) => getComputedStyle(e).outlineStyle)).not.toBe('none');
});

test('P2-FCL-08 D64 a row opened from the list keeps the focus in the list; the object page does not take it (FE forceFocus false)', async ({ page }) => {
  await open(page, '/fcl');
  await waitForRows(page, 'PurchaseOrders');
  await table(page, 'PurchaseOrders').locator('[data-sk-row-nav]').first().click();
  await expect(page.locator('[data-sk-fcl="TwoColumnsMidExpanded"]')).toBeVisible();
  await expect(col(page, 1).locator('[data-sk-action="Edit"]')).toBeVisible();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => document.activeElement?.closest('[data-sk-fcl-column]')?.getAttribute('data-sk-fcl-column') ?? null)).not.toBe('1');
});

test('P2-FCL-03 P2-DPT-03 breadcrumbs only in full screen with one column', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const order = "PurchaseOrders('4500000001')";
  const item = `${order}/_Item(PurchaseOrder='4500000001',PurchaseOrderItem=10)`;
  await open(page, `/fcl?object=${encodeURIComponent(order)}&sub=${encodeURIComponent(item)}`);
  await expect(col(page, 2).locator('.sk-dynamic-page__heading')).toHaveText('10');
  await expect(col(page, 2).locator('[data-sk-breadcrumb]')).toHaveCount(0);
  await col(page, 2).locator('[data-sk-layout-action="full-screen"]').click();
  await expect(page.locator('[data-sk-fcl="EndColumnFullScreen"]')).toBeVisible();
  await expect(col(page, 2).locator('[data-sk-breadcrumb]')).toHaveText(['4500000001']);
  // outside a flexible column layout the sub-object page always shows them
  await open(page, `/purchasing/object?path=${encodeURIComponent(item)}`);
  await expect(page.locator('[data-sk-breadcrumb]')).toHaveCount(1);
});

test('P2-FCL-04 paging buttons in the layout action area move to the neighbouring list item', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await open(page, '/fcl');
  await waitForRows(page, 'PurchaseOrders');
  const nos = await table(page, 'PurchaseOrders').locator('.ag-row[row-index] [col-id="DataField::PurchaseOrder"]').allInnerTexts();
  await table(page, 'PurchaseOrders').locator('[data-sk-row-nav]').first().click();
  await expect(col(page, 1).locator('.sk-dynamic-page__heading')).toHaveText(nos[0]!);
  const paging = col(page, 1).locator('[data-sk-layout-actions] [data-sk-paging]');
  await expect(paging).toBeVisible();
  // paging buttons come before the full screen and close actions (which stay at the very right)
  const order = await col(page, 1).locator('[data-sk-layout-actions] [data-sk-layout-action]').evaluateAll((els) => els.map((e) => e.getAttribute('data-sk-layout-action')));
  expect(order).toEqual(['previous', 'next', 'full-screen', 'close']);
  // the page shown: a rebind lays out the next object out of sight ([data-sk-object-pending]) until it is there
  const heading = col(page, 1).locator('.sk-object-page-switch__shown .sk-dynamic-page__heading');
  await paging.locator('[data-sk-layout-action="next"]').click();
  await expect(heading).toHaveText(nos[1]!);
  await paging.locator('[data-sk-layout-action="previous"]').click();
  await expect(heading).toHaveText(nos[0]!);
});

test('P2-GEN-04 the column layout lives in the host URL; the library does not touch the history', async ({ page }) => {
  await open(page, `/fcl?object=${encodeURIComponent("PurchaseOrders('4500000001')")}&layout=MidColumnFullScreen`);
  await expect(page.locator('[data-sk-fcl="MidColumnFullScreen"]')).toBeVisible();
  await col(page, 1).locator('[data-sk-layout-action="exit-full-screen"]').click();
  await expect(page).toHaveURL(/layout=TwoColumnsMidExpanded/);
  await page.goBack();
  await expect(page.locator('[data-sk-fcl="MidColumnFullScreen"]')).toBeVisible();
});

const PAGES: [string, string, string][] = [
  ['responsive list', '/po?table=responsive&views=switch', 'tr[data-sk-row]'],
  ['multiple content', '/po?contents=1&chart=1', '.ag-row[row-index]'],
  ['draft list', '/po-draft?table=responsive', 'tr[data-sk-row]'],
  ['edit', `${orderPath('4500000001')}&edit=1`, '.sk-facet'],
  ['draft object', orderPath('4500000004', { service: 'purchasing-draft' }), '[data-sk-draft-marker]'],
  ['flexible column layout', `/fcl?object=${encodeURIComponent("PurchaseOrders('4500000001')")}`, '[data-sk-fcl-column="1"] .sk-facet'],
];

for (const theme of ['yellow', 'dark']) {
  for (const [name, path, ready] of PAGES) {
    test(`P2-GEN-02 P2-GEN-03 axe: no violations on the ${name} page (${theme})`, async ({ page }) => {
      await open(page, path, { theme });
      await expect(page.locator(ready).first()).toBeVisible();
      if (path.includes('edit=1')) {
        await page.locator('[data-sk-action="Edit"]').click();
        await expect(page.locator('[data-sk-save]')).toBeVisible();
      }
      await page.waitForTimeout(300);
      const result = await new AxeBuilder({ page }).include('#demo-main').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      const summary = result.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
      expect(summary).toEqual([]);
    });
  }
}

test('P2-GEN-01 new texts in Chinese and English: no texts of the other language', async ({ page }) => {
  const visibleText = () => page.evaluate(() => {
    const clone = document.body.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('[data-demo-lang], script, style, [data-sk-facet-kind="text"], .sk-facet__text').forEach((e) => e.remove());
    return clone.innerText;
  });
  await open(page, orderPath('4500000001'), { lang: 'zh' });
  await expect(page.locator('[data-sk-action="Edit"]')).toBeVisible();
  await page.locator('[data-sk-action="Edit"]').click();
  await expect(page.locator('[data-sk-save]')).toBeVisible();
  const zh = await visibleText();
  for (const english of ['Edit', 'Delete', 'Save', 'Cancel', 'Header', 'Share', 'Show More', 'New ']) expect(zh).not.toMatch(new RegExp(`\\b${english}\\b`));
  expect(zh).toContain('保存');
  await open(page, '/po?table=responsive&views=switch', { lang: 'en' });
  await expect(page.locator('tr[data-sk-row]').first()).toBeVisible();
  expect(await visibleText()).not.toMatch(/[一-鿿]/);
});

/**
 * Clicks an anchor of the object page in the second column and records the column's scroll position every frame
 * for `ms`: [time since the click, scrollTop].
 */
const anchorScroll = async (page: Page, id: string, ms = 1000) => {
  const scroller = col(page, 1);
  await scroller.evaluate((s, ms) => {
    const w = window as unknown as { skTrace: number[][] };
    w.skTrace = [];
    s.addEventListener('click', () => {
      const t0 = performance.now();
      const f = () => { w.skTrace.push([performance.now() - t0, s.scrollTop]); if (performance.now() - t0 < ms) requestAnimationFrame(f); };
      f();
    }, { once: true, capture: true });
  }, ms);
  await scroller.locator(`[data-sk-anchor="${id}"]`).click();
  await page.waitForTimeout(ms + 100);
  return scroller.evaluate(() => (window as unknown as { skTrace: number[][] }).skTrace);
};
/** The first frame in which the position differs from the one at the click; whether it ever moves back. */
const motion = (trace: number[][]) => {
  const start = trace.find(([, y]) => Math.abs(y! - trace[0]![1]!) > 1)?.[0] ?? Infinity;
  const steps = trace.slice(1).map(([, y], i) => y! - trace[i]![1]!).filter((d) => Math.abs(d) > 1);
  return { start, reversed: steps.some((d) => Math.sign(d) !== Math.sign(steps[0]!)) };
};

test('P2-FCL-09 anchors in a column: the scroll to the section starts at once and is smooth, back to the top too; table toolbars stick under the anchor bar', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 750 });
  await page.emulateMedia({ reducedMotion: 'no-preference' }); // smooth scrolling (the config reduces motion)
  await open(page, `/fcl?object=${encodeURIComponent("PurchaseOrders('4500000001')")}`);
  const column = col(page, 1);
  await expect(column.locator('[data-sk-anchor="Items"]')).toBeVisible();
  await page.waitForTimeout(500);
  const sectionOffset = (id: string) => column.evaluate((s, id) => {
    const nav = s.querySelector('.sk-dynamic-page__navigation')!.getBoundingClientRect().bottom;
    return s.querySelector(`[data-sk-section="${id}"]`)!.getBoundingClientRect().top - nav;
  }, id);

  // to a section: moving within 300 ms, smoothly (no jump of the whole way, no overshoot and back), in place within 1 s
  const down = await anchorScroll(page, 'Items');
  const d = motion(down);
  expect(d.start).toBeLessThan(300);
  expect(d.reversed).toBe(false);
  expect(down.filter(([t, y]) => t < 1000 && y! > down[0]![1]! + 1 && y! < down.at(-1)![1]! - 1).length).toBeGreaterThan(3);
  expect(Math.abs(await sectionOffset('Items'))).toBeLessThanOrEqual(2);
  await expect(column.locator('[data-sk-anchor="Items"]')).toHaveAttribute('aria-current', 'true');

  // back to the first section: to the top within 1 s, smoothly, without the wait of the fallback; the header expands
  const up = await anchorScroll(page, 'GeneralInformation');
  const u = motion(up);
  expect(u.start).toBeLessThan(300);
  expect(u.reversed).toBe(false);
  expect(up.find(([, y]) => y === 0)?.[0] ?? Infinity).toBeLessThan(1000);
  await expect(column.locator('section.sk-dynamic-page__header')).toBeInViewport();

  // the anchor bar stays reachable over a sub-table: its toolbar sticks under the anchor bar, not over it
  await column.locator('[data-sk-section="Items"] .sk-rtable__table tbody tr').nth(15).scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const bar = await column.locator('.sk-dynamic-page__navigation').boundingBox();
  const toolbar = await column.locator('[data-sk-section="Items"] .sk-table__toolbar').boundingBox();
  expect(toolbar!.y).toBeGreaterThanOrEqual(bar!.y + bar!.height - 1);
  const hit = await column.locator('[data-sk-anchor="GeneralInformation"]').evaluate((a) => {
    const r = a.getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === a;
  });
  expect(hit).toBe(true);
});

test('P2-FCL-10 another row rebinds the object page in place (FE rebind): the old object stays until the new one is there, no empty page, one change of height, the new object starts afresh', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 750 });
  await open(page, `/fcl?object=${encodeURIComponent("PurchaseOrders('4500000001')")}`);
  await waitForRows(page, 'PurchaseOrders');
  const column = col(page, 1);
  await expect(column.locator('.sk-dynamic-page__title h1, .sk-dynamic-page__title h2').first()).toHaveText('4500000001');
  // the old object is scrolled: the new one starts at the top, with its header expanded
  await column.evaluate((c) => { c.scrollTop = 400; });
  await expect(column.locator('[data-sk-section="Items"] .sk-table')).toHaveCount(1); // its lazy section has loaded
  await expect(column.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.waitForTimeout(300);
  // every change of the second column: the heading shown, loading placeholders in view, the height of the page
  await column.evaluate((c) => {
    const w = window as unknown as { skRebind: string[][] };
    w.skRebind = [];
    const snap = () => {
      const root = [...c.querySelectorAll('.sk-object-page-root')].find((r) => !r.closest('[data-sk-object-pending]'));
      const heading = root?.querySelector('.sk-dynamic-page__title h1, .sk-dynamic-page__title h2')?.textContent ?? '';
      const box = c.getBoundingClientRect();
      const loading = root ? [...root.querySelectorAll('[aria-busy="true"], .mantine-Skeleton-root')].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.bottom > box.top && r.top < box.bottom;
      }).length : 0;
      const s = [heading, String(loading), String(c.scrollHeight)];
      if (s.join() !== w.skRebind.at(-1)?.join()) w.skRebind.push(s);
    };
    snap();
    new MutationObserver(snap).observe(c, { subtree: true, childList: true, characterData: true, attributes: true });
    const f = () => { snap(); requestAnimationFrame(f); };
    requestAnimationFrame(f);
  });
  const row = table(page, 'PurchaseOrders').locator('[data-sk-row-nav]').nth(3);
  await row.click();
  await expect(column.locator('[data-sk-object-pending]')).toHaveCount(0);
  await expect(column.locator('.sk-dynamic-page__title h1, .sk-dynamic-page__title h2').first()).not.toHaveText('4500000001');
  await page.waitForTimeout(1000);
  const log = await column.evaluate(() => (window as unknown as { skRebind: string[][] }).skRebind);
  const headings = [...new Set(log.map((s) => s[0]))];
  expect(headings).toHaveLength(2); // the old object's name, then the new one's: never the type name of an empty page
  expect(headings[0]).toBe('4500000001');
  expect(log.filter((s) => s[1] !== '0')).toEqual([]); // no placeholder or busy area in view
  const heights = log.map((s) => s[2]).filter((h, i, a) => i === 0 || h !== a[i - 1]);
  expect(heights, JSON.stringify(log)).toHaveLength(2); // the height changes once, at the swap
  // the new object: at the top, header expanded, its own state
  expect(await column.evaluate((c) => c.scrollTop)).toBe(0);
  await expect(column.locator('section.sk-dynamic-page__header')).toBeInViewport();
  await expect(column.locator('.sk-object-page-root')).toHaveCount(1);
  await expect(column.locator('.sk-object-page-root')).toHaveAttribute('data-mode', 'display');
});

test('P2-FCL-11 a slow rebind keeps the old object and shows the busy indicator over it after a second (UI5 busyIndicatorDelay)', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 750 });
  await open(page, `/fcl?object=${encodeURIComponent("PurchaseOrders('4500000001')")}`);
  await waitForRows(page, 'PurchaseOrders');
  const column = col(page, 1);
  const heading = column.locator('.sk-object-page-switch__shown .sk-dynamic-page__heading');
  await expect(heading).toHaveText('4500000001');
  // the read of the next object takes 2.5 s
  await page.route(/PurchaseOrders\('\d+'\)\?/, async (route) => {
    if (route.request().url().includes("'4500000001'")) return route.continue();
    await new Promise((r) => setTimeout(r, 2500));
    await route.continue();
  });
  await table(page, 'PurchaseOrders').locator('[data-sk-row-nav]').nth(3).click();
  await page.waitForTimeout(500);
  await expect(column.locator('[data-sk-object-busy]')).toHaveCount(0); // not yet: no flicker for a quick one
  await expect(heading).toHaveText('4500000001');
  await expect(column.locator('[data-sk-object-busy]')).toBeVisible({ timeout: 1500 });
  await expect(heading).toHaveText('4500000001'); // the old object stays under it
  await expect(heading).not.toHaveText('4500000001', { timeout: 5000 });
  await expect(column.locator('[data-sk-object-busy]')).toHaveCount(0);
});
