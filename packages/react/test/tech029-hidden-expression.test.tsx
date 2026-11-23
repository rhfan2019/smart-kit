/**
 * TECH-029 / LR-117: UI.Hidden as a path or a dynamic expression evaluated per row (FE getExpressionFromAnnotation,
 * the `visible` binding of buttons, cells and containers): an inline action of a LineItem has no button in rows where
 * it is true (not a disabled one), a cell stays empty, an object page section is left out. The test service's
 * annotations (apps/mock/Csdl/purchasing.template.xml) with UI.Hidden added, in a MemoryProvider.
 */
import { MantineProvider } from '@mantine/core';
import { buildModel, MemoryProvider, MemoryVariantStore } from '@rhfan2019/smart-kit-core';
import { fireEvent, render, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
import { SmartKitProvider, smartKitMantineTheme } from '../src';
import ObjectPage from '@rhfan2019/smart-kit/v4/fe/templates/ObjectPage';
import Table from '../src/v4/fe/macros/Table';

beforeAll(() => {
  (window as unknown as { getBoundingClientRect(): Partial<DOMRect> }).getBoundingClientRect = () => ({ top: 0, bottom: 0, height: 0 });
  if (!('fonts' in document)) Object.defineProperty(document, 'fonts', { configurable: true, value: { addEventListener() {}, removeEventListener() {}, ready: Promise.resolve() } });
});

const TEMPLATE = readFileSync(join(import.meta.dirname, '../../../apps/mock/Csdl/purchasing.template.xml'), 'utf8').replace(/\{\{label:([^}]+)\}\}/g, '$1');
const CLOSE = `<PropertyValue Property="Action" String="Purchasing.close"/>
              <PropertyValue Property="Inline" Bool="true"/>`;
const NET = '<Record Type="UI.DataField"><PropertyValue Property="Value" Path="NetAmount"/><Annotation Term="UI.Importance" EnumMember="UI.ImportanceType/High"/>';
const NOTES = `<PropertyValue Property="ID" String="NotesSection"/>`;

function xmlWith(closeHidden: string): string {
  for (const s of [CLOSE, NET, NOTES]) expect(TEMPLATE.split(s).length).toBe(2);
  return TEMPLATE
    .replace(CLOSE, `${CLOSE}\n              ${closeHidden}`)
    .replace(NET, `${NET}<Annotation Term="UI.Hidden"><Eq><Path>Description</Path><Null/></Eq></Annotation>`)
    .replace(NOTES, `${NOTES}<Annotation Term="UI.Hidden"><Or><Eq><Path>Notes</Path><Null/></Eq><Eq><Path>Notes</Path><String></String></Eq></Or></Annotation>`);
}

const base = { Supplier: 'S1', Currency: 'EUR', NetAmount: '10', OrderDate: '2026-01-01', PurchaseOrderType: 'NB', CloseEnabled: true, ApproveEnabled: false, StatusCriticality: 0, '@odata.etag': 'W/"1"' };
const orders = [
  { ...base, PurchaseOrder: '1', Description: 'Open order', Notes: 'Some notes', Status: 'NEW' },
  { ...base, PurchaseOrder: '2', Description: null, Notes: null, Status: 'CLOSED', ApproveEnabled: true },
];

function host(xml: string, children: ReactNode) {
  const model = buildModel(xml);
  const provider = new MemoryProvider({ model, data: { PurchaseOrders: structuredClone(orders), Suppliers: [{ Supplier: 'S1', SupplierName: 'Supplier One' }] } });
  return (
    <MantineProvider theme={smartKitMantineTheme}>
      <SmartKitProvider services={{ p: { model, dataProvider: provider, variants: new MemoryVariantStore() } }} locale="en" namespace="tech029">
        {children}
      </SmartKitProvider>
    </MantineProvider>
  );
}

const rows = async () => {
  const r = await waitFor(() => { const x = [...document.querySelectorAll<HTMLElement>('tr[data-sk-row]')]; expect(x.length).toBe(2); return x; });
  const details = document.querySelector<HTMLElement>('[data-sk-table-details]');
  if (details && details.getAttribute('aria-pressed') !== 'true') fireEvent.click(details);
  return r;
};
/** The rows come in the order of the data: order 1, then order 2. */
const rowOf = (all: HTMLElement[], key: '1' | '2') => all[Number(key) - 1]!;

describe('TECH-029 / LR-117 UI.Hidden per row', () => {
  it('LR-117 an inline action with UI.Hidden as an expression has no button in rows where it is true', async () => {
    render(host(xmlWith('<Annotation Term="UI.Hidden"><Eq><Path>Status</Path><String>CLOSED</String></Eq></Annotation>'), <Table service="p" contextPath="/PurchaseOrders" type="ResponsiveTable" />));
    const all = await rows();
    await waitFor(() => expect(document.querySelectorAll('[data-sk-inline-action="DataFieldForAction::Purchasing.close"]').length).toBe(1));
    expect(within(rowOf(all, '1')).getByRole('button', { name: 'A.Close' })).toBeTruthy();
    expect(rowOf(all, '2').querySelector('[data-sk-inline-action]')).toBeNull();
  });

  it('LR-117 an inline action with UI.Hidden as a path has no button in rows where the path is true', async () => {
    render(host(xmlWith('<Annotation Term="UI.Hidden" Path="ApproveEnabled"/>'), <Table service="p" contextPath="/PurchaseOrders" type="ResponsiveTable" />));
    const all = await rows();
    await waitFor(() => expect(document.querySelectorAll('[data-sk-inline-action]').length).toBe(1));
    expect(rowOf(all, '2').querySelector('[data-sk-inline-action]')).toBeNull();
  });

  it('TECH-029 a line item field with UI.Hidden as an expression leaves its cell empty in rows where it is true', async () => {
    render(host(xmlWith(''), <Table service="p" contextPath="/PurchaseOrders" type="ResponsiveTable" />));
    const all = await rows();
    await waitFor(() => expect(rowOf(all, '1').textContent).toMatch(/10\.00/));
    expect(rowOf(all, '2').textContent).not.toMatch(/10\.00/);
  });

  it('TECH-029 an object page section with UI.Hidden as an expression is left out for the object where it is true', async () => {
    const shown = render(host(xmlWith(''), <ObjectPage service="p" path="PurchaseOrders('1')" sectionLayout="Page" />));
    await waitFor(() => expect(document.querySelector('[data-sk-heading]')?.textContent).toBe('1'));
    await waitFor(() => expect(document.body.textContent).toContain('Facet.Notes'));
    shown.unmount();
    render(host(xmlWith(''), <ObjectPage service="p" path="PurchaseOrders('2')" sectionLayout="Page" />));
    await waitFor(() => expect(document.querySelector('[data-sk-heading]')?.textContent).toBe('2'));
    await waitFor(() => expect(document.body.textContent).toContain('Facet.GeneralInformation'));
    expect(document.body.textContent).not.toContain('Facet.Notes');
  });
});
