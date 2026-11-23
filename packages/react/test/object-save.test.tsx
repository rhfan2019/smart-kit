/**
 * Save on the object page when only sub-tables changed (web-app-template TECH-027): no PATCH with the ETag read when
 * editing began (a sub-table write moved the entity's version on), the page is read again.
 */
import { MantineProvider } from '@mantine/core';
import { buildModel, MemoryProvider, MemoryVariantStore, type Row } from '@rhfan2019/smart-kit-core';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, expect, it, vi } from 'vitest';
import { SmartKitProvider, smartKitMantineTheme } from '../src';
import ObjectPage from '@rhfan2019/smart-kit/v4/fe/templates/ObjectPage';

beforeAll(() => {
  (window as unknown as { getBoundingClientRect(): Partial<DOMRect> }).getBoundingClientRect = () => ({ top: 0, bottom: 0, height: 0 });
  if (!('fonts' in document)) Object.defineProperty(document, 'fonts', { configurable: true, value: { addEventListener() {}, removeEventListener() {}, ready: Promise.resolve() } });
});
const xml = readFileSync(join(import.meta.dirname, '../../../apps/mock/Csdl/purchasing.template.xml'), 'utf8').replace(/\{\{label:([^}]+)\}\}/g, '$1');
const model = buildModel(xml);
const order = (id: string): Row => ({ PurchaseOrder: id, Description: `Order ${id}`, Supplier: 'S1', ApproveEnabled: true, CloseEnabled: true, Status: 'NEW', Currency: 'EUR', NetAmount: '10', PurchasingGroup: 'G1', OrderDate: '2026-01-01', PurchaseOrderType: 'NB', '@odata.etag': 'W/"1"' });
const item = (n: number): Row => ({ PurchaseOrder: '1', PurchaseOrderItem: n, Material: 'M1', Plant: '1000', OrderQuantity: '1', OrderUnit: 'PC', NetPrice: '1', NetAmount: '1', Currency: 'EUR', DeliveryDate: '2026-01-01', ReceivedQuantity: '0', InvoicedAmount: '0', Version: 1 });

it('TECH-027 saving without field changes sends no PATCH and reads the page again', async () => {
  const data = { PurchaseOrders: [order('1')], PurchaseOrderItems: [item(10)], Suppliers: [] };
  const provider = new MemoryProvider({ model, data });
  const read = vi.spyOn(provider, 'read');
  const query = vi.spyOn(provider, 'query');
  const update = vi.spyOn(provider, 'update');
  render(
    <MantineProvider theme={smartKitMantineTheme}>
      <SmartKitProvider services={{ p: { model, dataProvider: provider, variants: new MemoryVariantStore() } }} locale="en" namespace="t27">
        <ObjectPage service="p" path="PurchaseOrders('1')" sectionLayout="Page" />
      </SmartKitProvider>
    </MantineProvider>,
  );
  await waitFor(() => expect(document.querySelector('[data-sk-heading]')?.textContent).toBe('1'));
  fireEvent.click(document.querySelector('[data-sk-action="Edit"]')!);
  await waitFor(() => expect(document.querySelector('[data-sk-save]')).toBeTruthy());
  // a sub-table write the host counts as a change of the order (its version moves on)
  data.PurchaseOrders[0]!['@odata.etag'] = 'W/"2"';
  const r0 = read.mock.calls.length, q0 = query.mock.calls.length;
  fireEvent.click(document.querySelector('[data-sk-save]')!);
  await waitFor(() => expect(document.querySelector('[data-sk-save]')).toBeNull());
  expect(update).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')).toBeNull();
  await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(r0));
  await waitFor(() => expect(query.mock.calls.length).toBeGreaterThan(q0));
});
