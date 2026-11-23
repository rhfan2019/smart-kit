/**
 * Display fixes reported by web-app-template (TECH-031, UI-016 ①, TECH-021 / UI-014 / UI-017, TECH-020), each as
 * Fiori elements 1.154 shows it: the editable header of a new object with the empty indicator, the no-data text of an
 * empty sub-table inside the table body, the focus ring of cells only after keyboard input, column alignment
 * (FieldHelper getColumnAlignment) and the hidden header of an inline action column.
 */
import { MantineProvider } from '@mantine/core';
import { buildModel, MemoryProvider, MemoryVariantStore, type Row } from '@rhfan2019/smart-kit-core';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
import { SmartKitProvider, smartKitMantineTheme } from '../src';
import ObjectPage from '@rhfan2019/smart-kit/v4/fe/templates/ObjectPage';
import ListReport from '@rhfan2019/smart-kit/v4/fe/templates/ListReport';
import Table from '../src/v4/fe/macros/Table';
import { columnAlignment } from '../src/table/columnAlign';

beforeAll(() => {
  (window as unknown as { getBoundingClientRect(): Partial<DOMRect> }).getBoundingClientRect = () => ({ top: 0, bottom: 0, height: 0 });
  if (!('fonts' in document)) Object.defineProperty(document, 'fonts', { configurable: true, value: { addEventListener() {}, removeEventListener() {}, ready: Promise.resolve() } });
});

const xml = readFileSync(join(import.meta.dirname, '../../../apps/mock/Csdl/purchasing.template.xml'), 'utf8').replace(/\{\{label:([^}]+)\}\}/g, '$1');
const model = buildModel(xml);
const order = (id: string): Row => ({ PurchaseOrder: id, Description: `Order ${id}`, Supplier: 'S1', ApproveEnabled: true, CloseEnabled: true, Status: 'NEW', Currency: 'EUR', NetAmount: '10', PurchasingGroup: 'G1', OrderDate: '2026-01-01', PurchaseOrderType: 'NB', CompanyCode: '1000', '@odata.etag': 'W/"1"' });

function host(children: ReactNode, locale: 'en' | 'zh' = 'en', data: Record<string, Row[]> = {}) {
  const provider = new MemoryProvider({ model, data: { PurchaseOrders: [order('1')], PurchaseOrderItems: [], Suppliers: [], SupplierContacts: [], ...data } });
  return (
    <MantineProvider theme={smartKitMantineTheme}>
      <SmartKitProvider services={{ p: { model, dataProvider: provider, variants: new MemoryVariantStore() } }} locale={locale} namespace={`t31-${Math.random()}`}>
        {children}
      </SmartKitProvider>
    </MantineProvider>
  );
}

describe('TECH-031 object page in create mode', () => {
  it('TECH-031 the header content is hidden; the editable header section shows read-only facets without a value with "–", as FE forms (showEmptyIndicator); no Share', async () => {
    render(host(<ObjectPage service="p" path="" create={{ entitySet: 'SupplierContacts', initial: {} }} />));
    await waitFor(() => expect(document.querySelector('[data-sk-save]')).not.toBeNull());
    // FE getShowHeaderContent: with editableHeaderContent the header content is hidden while editing (also creating)
    expect(document.querySelector('.sk-object-header__facets')).toBeNull();
    const header = document.querySelector('[data-sk-section="$Header"]')!;
    // the title stays an input; the contact and the number data point are read-only and empty: "–"
    expect(header.querySelector('[data-sk-field-path="FullName"] input')).not.toBeNull();
    for (const id of ['Contact::', 'HeaderScore']) {
      const value = header.querySelector(`[data-sk-field="${id}"] .sk-form__value`)!;
      expect(value.querySelector('[data-sk-empty]')?.textContent, id).toBe('–');
    }
    // a progress data point keeps its bar (FE DataPoint ProgressIndicator)
    expect(header.querySelector('[data-sk-field="HeaderResponse"] [role="progressbar"]')).not.toBeNull();
    // FE getShareButtonVisibility: not(UI.IsCreateMode)
    expect(document.querySelector('[data-sk-share]')).toBeNull();
  });
  it('TECH-031 a value fills the element again; the display mode of an object keeps its values and shows "–" only for empty ones', async () => {
    render(host(<ObjectPage service="p" path="PurchaseOrders('1')" sectionLayout="Page" />));
    await waitFor(() => expect(document.querySelector('[data-sk-heading]')?.textContent).toBe('1'));
    await waitFor(() => expect(document.querySelector('[data-sk-field-path="Description"]')).not.toBeNull());
    const desc = document.querySelector('[data-sk-field-path="Description"] .sk-form__value')!;
    expect(desc.textContent).toBe('Order 1');
    expect(desc.querySelector('[data-sk-empty]')).toBeNull();
    expect(document.querySelector('[data-sk-share]')).not.toBeNull();
  });
});

describe('UI-016 ① empty sub-table', () => {
  const noData = () => [...document.querySelectorAll('[data-sk-table="PurchaseOrderItems"] [data-sk-nodata]')];
  it('UI-016 one no-data message inside the table body, with FE texts (NoEntries: title and description that differ)', async () => {
    render(host(<ObjectPage service="p" path="PurchaseOrders('1')" sectionLayout="Page" />, 'zh'));
    await waitFor(() => expect(noData()).toHaveLength(1));
    const n = noData()[0]!;
    expect(n.closest('.sk-table__body')).not.toBeNull();
    expect(n.querySelector('h2, h3, h4, h5, h6, [role="heading"]')?.textContent).toBe('还没有任何条目');
    expect(n.textContent).toBe('还没有任何条目如果有，将会在此处看到。');
    expect(n.textContent).not.toContain('暂无数据');
  });
  it('UI-016 a responsive sub-table shows the no-data text as a row of its body (sap.m.Table sapMListNoData)', async () => {
    render(host(<ObjectPage service="p" path="PurchaseOrders('1')" sectionLayout="Page" controlConfiguration={{ '_Item/@com.sap.vocabularies.UI.v1.LineItem#InOrder': { tableSettings: { type: 'ResponsiveTable' } }, '_Item/@com.sap.vocabularies.UI.v1.LineItem': { tableSettings: { type: 'ResponsiveTable' } } }} />));
    await waitFor(() => expect(document.querySelector('[data-sk-table="PurchaseOrderItems"] .sk-rtable__table')).not.toBeNull());
    await waitFor(() => expect(noData()).toHaveLength(1));
    const n = noData()[0]!;
    const cell = n.closest('td')!;
    expect(cell.closest('tbody')).not.toBeNull();
    expect(cell.colSpan).toBe(cell.closest('table')!.querySelectorAll('thead th').length);
    expect(n.textContent).toBe("There are no entries yetWhen there are, you'll see them here.");
  });
});

describe('TECH-021 / UI-014 / UI-017 focus ring only after keyboard input', () => {
  it('TECH-021 the list report still focuses the first row (FE _setInitialFocus), the document is not in keyboard mode; a key press switches it, a pointer press back', async () => {
    render(host(<ListReport service="p" contextPath="/PurchaseOrders" initialLoad="Enabled" controlConfiguration={{ '@com.sap.vocabularies.UI.v1.LineItem': { tableSettings: { type: 'ResponsiveTable' } } }} />));
    await waitFor(() => expect(document.querySelector('tr[data-sk-row]')).not.toBeNull());
    await waitFor(() => expect(document.activeElement?.closest('tr[data-sk-row]')).not.toBeNull(), { timeout: 3000 });
    expect(document.documentElement.dataset.skInput).toBeUndefined();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.documentElement.dataset.skInput).toBe('keyboard');
    fireEvent.pointerDown(document.body);
    expect(document.documentElement.dataset.skInput).toBe('pointer');
    const css = readFileSync(join(import.meta.dirname, '../src/theme/styles.css'), 'utf8');
    expect(css).toContain(":root:not([data-sk-input='keyboard']) .sk-table .ag-cell-focus:not(.ag-cell-range-selected):focus-within { border-color: transparent; }");
    expect(css).toContain(":root:not([data-sk-input='keyboard']) .sk-rtable__table [data-sk-cell]:focus-visible { outline: none; }");
  });
});

describe('TECH-020 column alignment and the inline action column', () => {
  it('TECH-020 FE getColumnAlignment: numbers, dates and times at the end; semantic key, first key, texts, rating and progress at the beginning', () => {
    const order = model.ui['Purchasing.PurchaseOrder']!.lineItem;
    const align = (typeName: string, id: string, items = order) => columnAlignment(model, typeName, items.find((f) => f.id === id));
    expect(align('Purchasing.PurchaseOrder', 'DataField::PurchaseOrder')).toBe('Begin');
    expect(align('Purchasing.PurchaseOrder', 'DataField::OrderDate')).toBe('End');
    expect(align('Purchasing.PurchaseOrder', 'DataField::NetAmount')).toBe('End');
    expect(align('Purchasing.PurchaseOrder', 'DataFieldForAnnotation::UI.DataPoint#Delivery')).toBe('Begin');
    const items = model.ui['Purchasing.PurchaseOrderItem']!.lineItem;
    expect(align('Purchasing.PurchaseOrderItem', 'DataField::DeliveryDate', items)).toBe('End');
    expect(align('Purchasing.PurchaseOrderItem', 'DataField::Material', items)).toBe('Begin');
  });
  it('TECH-020 a responsive table aligns the header as the cells (date and amount at the end) and hides the inline action header text', async () => {
    render(host(<ListReport service="p" contextPath="/PurchaseOrders" initialLoad="Enabled" controlConfiguration={{ '@com.sap.vocabularies.UI.v1.LineItem': { tableSettings: { type: 'ResponsiveTable' } } }} />, 'zh'));
    await waitFor(() => expect(document.querySelector('tr[data-sk-row]')).not.toBeNull());
    const th = (col: string) => document.querySelector<HTMLElement>(`.sk-rtable__table thead th[data-col="${col}"]`);
    for (const col of ['DataField::OrderDate', 'DataField::NetAmount']) expect(th(col)?.className, col).toContain('sk-rtable__end');
    expect(th('DataField::PurchaseOrder')?.className ?? '').not.toContain('sk-rtable__end');
    const inline = [...document.querySelectorAll<HTMLElement>('.sk-rtable__table thead th')].find((h) => h.textContent === '内嵌操作');
    expect(inline?.querySelector('.sk-visually-hidden')?.textContent).toBe('内嵌操作');
    const css = readFileSync(join(import.meta.dirname, '../src/theme/styles.css'), 'utf8');
    expect(css).toContain('.sk-rtable__table th.sk-rtable__end { text-align: right; }');
    expect(css).toContain('.sk-table .ag-right-aligned-cell { justify-content: flex-end; }');
  });
  it('TECH-020 the grid table marks date and amount columns right-aligned (header and cells)', async () => {
    render(host(<Table service="p" contextPath="/PurchaseOrders" rowCountMode="Fixed" enableExport={false} />));
    await waitFor(() => expect(document.querySelector('.ag-row[row-index="0"]')).not.toBeNull());
    for (const col of ['DataField::OrderDate', 'DataField::NetAmount']) {
      expect(document.querySelector(`.ag-header-cell[col-id="${col}"]`)?.className, col).toContain('ag-right-aligned-header');
      expect(document.querySelector(`.ag-row[row-index="0"] .ag-cell[col-id="${col}"]`)?.className, col).toContain('ag-right-aligned-cell');
    }
  });
});
