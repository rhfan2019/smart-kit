/**
 * Object page sub-tables without `tableSettings.type` (web-app-template TECH-021): a ResponsiveTable as FE
 * getTableType chooses it (also for sub-tables), 10 rows per request (FE getThreshold with a navigation path). And the
 * table toolbar on a phone (TECH-020): settings, export and full screen are in "More" (sap.m.OverflowToolbar moves the
 * controls of the same priority from right to left).
 */
import { MantineProvider } from '@mantine/core';
import { buildModel, MemoryProvider, MemoryVariantStore, type QueryRequest, type Row } from '@rhfan2019/smart-kit-core';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { SmartKitProvider, smartKitMantineTheme } from '../src';
import ObjectPage from '@rhfan2019/smart-kit/v4/fe/templates/ObjectPage';
import Table from '@rhfan2019/smart-kit/v4/fe/macros/Table';

beforeAll(() => {
  (window as unknown as { getBoundingClientRect(): Partial<DOMRect> }).getBoundingClientRect = () => ({ top: 0, bottom: 0, height: 0 });
  if (!('fonts' in document)) Object.defineProperty(document, 'fonts', { configurable: true, value: { addEventListener() {}, removeEventListener() {}, ready: Promise.resolve() } });
});
afterEach(() => vi.unstubAllGlobals());
const xml = readFileSync(join(import.meta.dirname, '../../../apps/mock/Csdl/purchasing.template.xml'), 'utf8').replace(/\{\{label:([^}]+)\}\}/g, '$1');
const model = buildModel(xml);
const order = (id: string): Row => ({ PurchaseOrder: id, Description: `Order ${id}`, Supplier: 'S1', ApproveEnabled: true, CloseEnabled: true, Status: 'NEW', Currency: 'EUR', NetAmount: '10', PurchasingGroup: 'G1', OrderDate: '2026-01-01', PurchaseOrderType: 'NB', '@odata.etag': 'W/"1"' });
const item = (n: number): Row => ({ PurchaseOrder: '1', PurchaseOrderItem: n, Material: 'M1', Plant: '1000', OrderQuantity: '1', OrderUnit: 'PC', NetPrice: '1', NetAmount: '1', Currency: 'EUR', DeliveryDate: '2026-01-01', ReceivedQuantity: '0', InvoicedAmount: '0', Version: 1 });
const wrap = (provider: MemoryProvider, children: React.ReactNode) => (
  <MantineProvider theme={smartKitMantineTheme}>
    <SmartKitProvider services={{ p: { model, dataProvider: provider, variants: new MemoryVariantStore() } }} locale="en" namespace="subtype">{children}</SmartKitProvider>
  </MantineProvider>
);

it('TECH-021 a sub-table without tableSettings.type is a ResponsiveTable that reads 10 rows per request', async () => {
  const provider = new MemoryProvider({ model, data: { PurchaseOrders: [order('1')], PurchaseOrderItems: Array.from({ length: 12 }, (_, i) => item(10 * (i + 1))), Suppliers: [] } });
  const query = vi.spyOn(provider, 'query');
  render(wrap(provider, <ObjectPage service="p" path="PurchaseOrders('1')" sectionLayout="Page" />));
  await waitFor(() => expect(document.querySelector('[data-sk-responsive-table]')).toBeTruthy());
  await waitFor(() => expect(query.mock.calls.some(([r]) => typeof r.source !== 'string')).toBe(true));
  const items = query.mock.calls.map(([r]) => r as QueryRequest).find((r) => typeof r.source !== 'string')!;
  expect(items.top).toBe(10);
});

it('TECH-021 tableSettings.type "GridTable" keeps the grid', async () => {
  const provider = new MemoryProvider({ model, data: { PurchaseOrders: [order('1')], PurchaseOrderItems: [item(10)], Suppliers: [] } });
  render(wrap(provider, (
    <ObjectPage
      service="p" path="PurchaseOrders('1')" sectionLayout="Page"
      controlConfiguration={{ '_Item/@com.sap.vocabularies.UI.v1.LineItem': { tableSettings: { type: 'GridTable' } } }}
    />
  )));
  await waitFor(() => expect(document.querySelector('[data-sk-table]')).toBeTruthy());
  expect(document.querySelector('[data-sk-responsive-table]')).toBeNull();
});

it('TECH-020 on a phone the settings and export buttons of the table toolbar are in "More"', async () => {
  // a 390px wide table
  vi.stubGlobal('ResizeObserver', class {
    constructor(private cb: (entries: unknown[], o: unknown) => void) {}
    observe(target: Element) { this.cb([{ target, contentRect: { width: 390, height: 600 }, borderBoxSize: [{ inlineSize: 390, blockSize: 600 }] }], this); }
    disconnect() {}
    unobserve() {}
  });
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390);
  try {
    const provider = new MemoryProvider({ model, data: { PurchaseOrders: [order('1')], PurchaseOrderItems: [], Suppliers: [] } });
    render(wrap(provider, <Table service="p" contextPath="/PurchaseOrders" metaPath="@com.sap.vocabularies.UI.v1.LineItem" type="ResponsiveTable" />));
    await waitFor(() => expect(document.querySelector('[aria-label="More actions"]')).toBeTruthy());
    expect(document.querySelector('[data-sk-table-settings]')).toBeNull();
    expect(document.querySelector('[data-sk-table-export]')).toBeNull();
    fireEvent.click(document.querySelector('[aria-label="More actions"]')!);
    await waitFor(() => expect(document.querySelector('[data-sk-action="$settings"]')).toBeTruthy());
    expect(document.querySelector('[data-sk-action="$export"]')).toBeTruthy();
  } finally {
    width.mockRestore();
  }
});
