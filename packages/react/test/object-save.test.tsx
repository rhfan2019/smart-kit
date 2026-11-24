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

const renderOrder = (provider: MemoryProvider) => render(
  <MantineProvider theme={smartKitMantineTheme}>
    <SmartKitProvider services={{ p: { model, dataProvider: provider, variants: new MemoryVariantStore() } }} locale="en" namespace="t14">
      <ObjectPage service="p" path="PurchaseOrders('1')" sectionLayout="Page" />
    </SmartKitProvider>
  </MantineProvider>,
);
const find = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => waitFor(() => { const e = root.querySelector<T>(sel); if (!e) throw new Error(`no ${sel}`); return e; });
const itemRows = () => document.querySelectorAll('[data-sk-section="Items"] [data-sk-row]');
const startEditing = async () => {
  await waitFor(() => expect(document.querySelector('[data-sk-heading]')?.textContent).toBe('1'));
  await waitFor(() => expect(itemRows().length).toBe(2));
  fireEvent.click(document.querySelector('[data-sk-action="Edit"]')!);
  await waitFor(() => expect(document.querySelector('[data-sk-save]')).toBeTruthy());
};

it('TECH-015 (template #14) a row created in a sub-table while editing is sent with Save, not at once', async () => {
  const data = { PurchaseOrders: [order('1')], PurchaseOrderItems: [item(10), item(20)], Suppliers: [] };
  const provider = new MemoryProvider({ model, data });
  // the service numbers the items (the memory provider needs the key)
  const original = provider.create.bind(provider);
  const create = vi.spyOn(provider, 'create').mockImplementation((target, row, opts) => original(target, { PurchaseOrderItem: 30, ...row }, opts));
  renderOrder(provider);
  await startEditing();
  fireEvent.click(await find('[data-sk-section="Items"] [data-sk-action="Create"]'));
  // a transient row in the table (D60: its cells are inputs): shown, highlighted, not saved
  await waitFor(() => expect(itemRows().length).toBe(3));
  for (const [path, value] of [['Material', 'M1'], ['Plant', '1000'], ['OrderQuantity', '7']]) {
    const field = await find<HTMLInputElement>(`[data-sk-cell-editor="${path}"] input:not([type="hidden"])`, itemRows()[0]!);
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  }
  expect(create).not.toHaveBeenCalled();
  fireEvent.click(document.querySelector('[data-sk-save]')!);
  await waitFor(() => expect(document.querySelector('[data-sk-save]')).toBeNull());
  expect(create).toHaveBeenCalledTimes(1);
  expect(create.mock.calls[0]![0]).toEqual({ parent: "PurchaseOrders('1')", navigation: '_Item' });
  expect(String(create.mock.calls[0]![1].OrderQuantity)).toBe('7');
  await waitFor(() => expect(itemRows().length).toBe(3));
});

it('TECH-015 (template #14) a row deleted in a sub-table is hidden at once and deleted with Save; Cancel drops it', async () => {
  const data = { PurchaseOrders: [order('1')], PurchaseOrderItems: [item(10), item(20)], Suppliers: [] };
  const provider = new MemoryProvider({ model, data });
  const remove = vi.spyOn(provider, 'remove');
  renderOrder(provider);
  await startEditing();
  const check = await waitFor(() => itemRows()[0]!.querySelector<HTMLInputElement>('input[type="checkbox"]')!);
  fireEvent.click(check);
  fireEvent.click(await waitFor(() => { const b = document.querySelector<HTMLButtonElement>('[data-sk-section="Items"] [data-sk-action="Delete"]')!; expect(b.disabled).toBe(false); return b; }));
  fireEvent.click(await find('[data-sk-delete-confirm]'));
  await waitFor(() => expect(itemRows().length).toBe(1));
  expect(remove).not.toHaveBeenCalled();
  // Cancel asks first (there are unsaved changes), then drops the deletion
  fireEvent.click(document.querySelector('[data-sk-cancel]')!);
  fireEvent.click(await find('[data-sk-confirm-ok]'));
  await waitFor(() => expect(document.querySelector('[data-sk-save]')).toBeNull());
  await waitFor(() => expect(itemRows().length).toBe(2));
  expect(remove).not.toHaveBeenCalled();
});
