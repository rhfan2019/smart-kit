/**
 * Editable sub-table cells on the object page (D60; FE MdcTableTemplate: in edit mode the columns' fields are inputs
 * where the row can change them, UIFormatters getEditMode). Direct save keeps the changes until Save (D55); without the
 * object page's pending changes (a draft) each change goes to the service at once. Inline creation adds an empty row
 * to the table (FE EditFlow createDialogInlineDocument) instead of a form above it.
 */
import { MantineProvider } from '@mantine/core';
import { buildModel, MemoryProvider, MemoryVariantStore, SideEffectsRuntime, type Row } from '@rhfan2019/smart-kit-core';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { SmartKitProvider, smartKitMantineTheme } from '../src';
import ObjectPage from '@rhfan2019/smart-kit/v4/fe/templates/ObjectPage';
import Table from '../src/v4/fe/macros/Table';
import PendingChangesProvider from '../src/kit/PendingChangesProvider';

beforeAll(() => {
  (window as unknown as { getBoundingClientRect(): Partial<DOMRect> }).getBoundingClientRect = () => ({ top: 0, bottom: 0, height: 0 });
  if (!('fonts' in document)) Object.defineProperty(document, 'fonts', { configurable: true, value: { addEventListener() {}, removeEventListener() {}, ready: Promise.resolve() } });
});
const xml = readFileSync(join(import.meta.dirname, '../../../apps/mock/Csdl/purchasing.template.xml'), 'utf8').replace(/\{\{label:([^}]+)\}\}/g, '$1');
const model = buildModel(xml);
const order = (id: string): Row => ({ PurchaseOrder: id, Description: `Order ${id}`, Supplier: 'S1', ApproveEnabled: true, CloseEnabled: true, Status: 'NEW', Currency: 'EUR', NetAmount: '10', PurchasingGroup: 'G1', OrderDate: '2026-01-01', PurchaseOrderType: 'NB', '@odata.etag': 'W/"1"' });
const item = (n: number): Row => ({ PurchaseOrder: '1', PurchaseOrderItem: n, Material: 'M1', Plant: '1000', OrderQuantity: '1', OrderUnit: 'PC', NetPrice: '1', NetAmount: '1', Currency: 'EUR', DeliveryDate: '2026-01-01', ReceivedQuantity: '0', InvoicedAmount: '0', Version: 1 });
const dataOf = () => ({ PurchaseOrders: [order('1')], PurchaseOrderItems: [item(10), item(20)], Suppliers: [] });

const wrap = (provider: MemoryProvider, children: React.ReactNode) => (
  <MantineProvider theme={smartKitMantineTheme}>
    <SmartKitProvider services={{ p: { model, dataProvider: provider, variants: new MemoryVariantStore() } }} locale="en" namespace="cell-edit">
      {children}
    </SmartKitProvider>
  </MantineProvider>
);
const find = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => waitFor(() => { const e = root.querySelector<T>(sel); if (!e) throw new Error(`no ${sel}`); return e; });
const itemRows = () => [...document.querySelectorAll<HTMLElement>('[data-sk-section="Items"] [data-sk-row]')];
const editor = (row: Element, path: string) => row.querySelector<HTMLInputElement>(`[data-sk-cell-editor="${path}"] input:not([type="hidden"])`);
const type = (input: HTMLInputElement, value: string) => {
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
};
const startEditing = async () => {
  await waitFor(() => expect(document.querySelector('[data-sk-heading]')?.textContent).toBe('1'));
  await waitFor(() => expect(itemRows().length).toBe(2));
  fireEvent.click(document.querySelector('[data-sk-action="Edit"]')!);
  await waitFor(() => expect(document.querySelector('[data-sk-save]')).toBeTruthy());
};

describe('object page sub-table cells (direct save)', () => {
  it('D60 display mode shows values; edit mode makes the changeable properties inputs (keys, immutable and computed stay text)', async () => {
    const provider = new MemoryProvider({ model, data: dataOf() });
    render(wrap(provider, <ObjectPage service="p" path="PurchaseOrders('1')" sectionLayout="Page" />));
    await waitFor(() => expect(itemRows().length).toBe(2));
    expect(document.querySelector('[data-sk-section="Items"] [data-sk-cell-editor]')).toBeNull();
    await startEditing();
    const row = await waitFor(() => { const r = itemRows()[0]!; expect(editor(r, 'OrderQuantity')).toBeTruthy(); return r; });
    expect(editor(row, 'Plant')).toBeTruthy();
    // FE getEditableExpression: a key, an immutable property (only while creating) and a computed one are not editable
    expect(row.querySelector('[data-sk-cell-editor="PurchaseOrderItem"]')).toBeNull();
    expect(row.querySelector('[data-sk-cell-editor="Material"]')).toBeNull();
    expect(row.querySelector('[data-sk-cell-editor="NetAmount"]')).toBeNull();
  });

  it('D60 a changed cell is kept until Save and sent after the order, Cancel drops it', async () => {
    const provider = new MemoryProvider({ model, data: dataOf() });
    const update = vi.spyOn(provider, 'update');
    render(wrap(provider, <ObjectPage service="p" path="PurchaseOrders('1')" sectionLayout="Page" />));
    await startEditing();
    type(await waitFor(() => editor(itemRows()[0]!, 'OrderQuantity')!), '7');
    await waitFor(() => expect(editor(itemRows()[0]!, 'OrderQuantity')!.value).toBe('7'));
    expect(update).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector('[data-sk-save]')!);
    await waitFor(() => expect(document.querySelector('[data-sk-save]')).toBeNull());
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0]![0]).toBe("PurchaseOrders('1')/_Item(PurchaseOrder='1',PurchaseOrderItem=10)");
    expect(update.mock.calls[0]![1]).toEqual({ OrderQuantity: '7' });
  });

  it('D60 Cancel drops a changed cell', async () => {
    const provider = new MemoryProvider({ model, data: dataOf() });
    const update = vi.spyOn(provider, 'update');
    render(wrap(provider, <ObjectPage service="p" path="PurchaseOrders('1')" sectionLayout="Page" />));
    await startEditing();
    type(await waitFor(() => editor(itemRows()[0]!, 'OrderQuantity')!), '9');
    fireEvent.click(document.querySelector('[data-sk-cancel]')!);
    fireEvent.click(await find('[data-sk-confirm-ok]'));
    await waitFor(() => expect(document.querySelector('[data-sk-save]')).toBeNull());
    expect(update).not.toHaveBeenCalled();
    await waitFor(() => expect(itemRows()[0]!.textContent).not.toContain('9'));
  });

  it('D60 an invalid number is not kept and shows an error in the cell', async () => {
    const provider = new MemoryProvider({ model, data: dataOf() });
    render(wrap(provider, <ObjectPage service="p" path="PurchaseOrders('1')" sectionLayout="Page" />));
    await startEditing();
    type(await waitFor(() => editor(itemRows()[0]!, 'OrderQuantity')!), 'abc');
    await waitFor(() => expect(itemRows()[0]!.querySelector('[data-sk-cell-editor="OrderQuantity"]')!.textContent).toMatch(/number/i));
  });

  it('D60 Create adds an empty row at the top of the table, its first input focused; its keys and immutable properties are inputs', async () => {
    const provider = new MemoryProvider({ model, data: dataOf() });
    const create = vi.spyOn(provider, 'create');
    render(wrap(provider, <ObjectPage service="p" path="PurchaseOrders('1')" sectionLayout="Page" />));
    await startEditing();
    // the page's own initial focus (OP Initial Focus) comes first
    await waitFor(() => expect(document.activeElement?.tagName).toBe('INPUT'));
    fireEvent.click(await find('[data-sk-section="Items"] [data-sk-action="Create"]'));
    await waitFor(() => expect(itemRows().length).toBe(3));
    const row = itemRows()[0]!;
    expect(document.querySelector('[data-sk-section="Items"] [data-sk-inline-create]')).toBeNull();
    for (const path of ['PurchaseOrderItem', 'Material', 'Plant', 'OrderQuantity']) expect(editor(row, path), path).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(editor(row, 'PurchaseOrderItem')));
    expect(create).not.toHaveBeenCalled();
  });

  it('D60 Save checks the mandatory cells of a new row; filled in, the row is created with Save', async () => {
    const provider = new MemoryProvider({ model, data: dataOf() });
    const create = vi.spyOn(provider, 'create');
    render(wrap(provider, <ObjectPage service="p" path="PurchaseOrders('1')" sectionLayout="Page" />));
    await startEditing();
    fireEvent.click(await find('[data-sk-section="Items"] [data-sk-action="Create"]'));
    await waitFor(() => expect(itemRows().length).toBe(3));
    type(editor(itemRows()[0]!, 'PurchaseOrderItem')!, '30');
    fireEvent.click(document.querySelector('[data-sk-save]')!);
    // Material, Plant and OrderQuantity are mandatory (Common.FieldControl Mandatory)
    await waitFor(() => expect(itemRows()[0]!.querySelector('[data-sk-cell-editor="Material"]')!.textContent).toMatch(/required|enter/i));
    expect(document.querySelector('[data-sk-save]')).toBeTruthy();
    expect(create).not.toHaveBeenCalled();
    for (const [path, value] of [['Material', 'M2'], ['Plant', '1000'], ['OrderQuantity', '4']] as const) type(editor(itemRows()[0]!, path)!, value);
    await waitFor(() => expect(editor(itemRows()[0]!, 'OrderQuantity')!.value).toBe('4'));
    fireEvent.click(document.querySelector('[data-sk-save]')!);
    await waitFor(() => expect(document.querySelector('[data-sk-save]')).toBeNull());
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]![0]).toEqual({ parent: "PurchaseOrders('1')", navigation: '_Item' });
    expect(create.mock.calls[0]![1]).toMatchObject({ PurchaseOrderItem: '30', Material: 'M2', Plant: '1000', OrderQuantity: '4' });
  });
});

describe('sub-table cells without pending changes (draft: at once)', () => {
  const ctx = "PurchaseOrders('1')";
  it('D60 a change is sent at once, the next change of the row after it with the new ETag', async () => {
    const provider = new MemoryProvider({ model, data: dataOf() });
    let n = 1;
    const update = vi.spyOn(provider, 'update').mockImplementation(async (_path, patch) => ({ row: { ...item(10), ...patch }, etag: `W/"${++n}"` }));
    render(wrap(provider, <Table service="p" metaPath="_Item/@com.sap.vocabularies.UI.v1.LineItem" bindingContext={ctx} readOnly={false} type="ResponsiveTable" />));
    const row = await waitFor(() => { const r = document.querySelector('[data-sk-row]')!; expect(editor(r, 'OrderQuantity')).toBeTruthy(); return r; });
    type(editor(row, 'OrderQuantity')!, '5');
    type(editor(document.querySelector('[data-sk-row]')!, 'Plant')!, '2000');
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[0]![0]).toBe("PurchaseOrders('1')/_Item(PurchaseOrder='1',PurchaseOrderItem=10)");
    expect(update.mock.calls[0]![1]).toEqual({ OrderQuantity: '5' });
    expect(update.mock.calls[1]![1]).toEqual({ Plant: '2000' });
    expect(update.mock.calls[1]![2]).toEqual({ etag: 'W/"2"' });
  });

  it('D60 inline Create creates the row at once and focuses its first input', async () => {
    const provider = new MemoryProvider({ model, data: dataOf() });
    const original = provider.create.bind(provider);
    const create = vi.spyOn(provider, 'create').mockImplementation((target, row, opts) => original(target, { PurchaseOrderItem: 30, ...row }, opts));
    render(wrap(provider, <Table service="p" metaPath="_Item/@com.sap.vocabularies.UI.v1.LineItem" bindingContext={ctx} readOnly={false} type="ResponsiveTable" creationMode={{ name: 'Inline' }} />));
    await waitFor(() => expect(document.querySelectorAll('[data-sk-row]').length).toBe(2));
    fireEvent.click(await find('[data-sk-action="Create"]'));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![1]).toEqual({});
    await waitFor(() => expect(document.querySelectorAll('[data-sk-row]').length).toBe(3));
    const created = document.querySelector<HTMLElement>(`[data-sk-row="(PurchaseOrder='1',PurchaseOrderItem=30)"]`);
    expect(created).toBeTruthy();
    await waitFor(() => expect(created!.contains(document.activeElement)).toBe(true));
  });
});

describe('sub-table cells of a draft with Common.SideEffects (D61)', () => {
  const ctx = "PurchaseOrders('1')";
  it('D61 the PATCH response does not change other cells ($$patchWithoutSideEffects); the targets are read after the change is sent', async () => {
    const provider = new MemoryProvider({ model, data: dataOf() });
    const update = vi.spyOn(provider, 'update').mockImplementation(async (_path, patch) => ({ row: { ...item(10), ...patch, NetAmount: '999' }, etag: 'W/"2"' }));
    const original = provider.read.bind(provider);
    const read = vi.spyOn(provider, 'read').mockImplementation(async (path, req, o) =>
      req.select.length === 1 && req.select[0] === 'NetAmount' && path.includes('_Item') ? { NetAmount: '42', '@odata.etag': 'W/"3"' } : path === ctx && req.select.includes('BudgetAmount') ? { NetAmount: '43', BudgetAmount: '50' } : original(path, req, o));
    const runtime = new SideEffectsRuntime(model, provider);
    const pageEntity = vi.fn();
    runtime.subscribe({ entity: (path, v) => { if (path === ctx) pageEntity(v); } });
    render(wrap(provider, (
      <PendingChangesProvider parent={ctx} sideEffects={{ runtime, model, context: { typeName: 'Purchasing.PurchaseOrder', path: ctx } }}>
        <Table service="p" metaPath="_Item/@com.sap.vocabularies.UI.v1.LineItem" bindingContext={ctx} readOnly={false} type="ResponsiveTable" />
      </PendingChangesProvider>
    )));
    const row = await waitFor(() => { const r = document.querySelector('[data-sk-row]')!; expect(editor(r, 'OrderQuantity')).toBeTruthy(); return r; });
    type(editor(row, 'OrderQuantity')!, '42');
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    // the row's NetAmount (SideEffects #NetAmount) and the order's totals (#ItemTotals, SourceEntities _Item)
    await waitFor(() => expect(document.querySelector('[data-sk-row]')!.textContent).toContain('42.00'));
    expect(document.querySelector('[data-sk-row]')!.textContent).not.toContain('999');
    expect(read).toHaveBeenCalledWith("PurchaseOrders('1')/_Item(PurchaseOrder='1',PurchaseOrderItem=10)", { select: ['NetAmount'], expand: [] });
    await waitFor(() => expect(pageEntity).toHaveBeenCalledWith({ NetAmount: '43', BudgetAmount: '50' }));
    // the next change of the row carries the ETag the SideEffects read
    type(editor(document.querySelector('[data-sk-row]')!, 'Plant')!, '2000');
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1]![2]).toEqual({ etag: 'W/"3"' });
  });
});
