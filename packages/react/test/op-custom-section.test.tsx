/**
 * Custom sections (web-app-template TECH-039, UI-019 ①): the actions of a custom sub-section are in its title bar on
 * the right (sap.uxap.ObjectPageSubSection `actions`), also when the title is not shown; the content knows whether
 * the page is edited (FE `ui>/isEditable`), so it needs no Edit of its own.
 */
import { MantineProvider } from '@mantine/core';
import { buildModel, MemoryProvider, MemoryVariantStore, type Row } from '@rhfan2019/smart-kit-core';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, expect, it } from 'vitest';
import { SmartKitProvider, smartKitMantineTheme } from '../src';
import ObjectPage from '@rhfan2019/smart-kit/v4/fe/templates/ObjectPage';

beforeAll(() => {
  (window as unknown as { getBoundingClientRect(): Partial<DOMRect> }).getBoundingClientRect = () => ({ top: 0, bottom: 0, height: 0 });
  if (!('fonts' in document)) Object.defineProperty(document, 'fonts', { configurable: true, value: { addEventListener() {}, removeEventListener() {}, ready: Promise.resolve() } });
});
const xml = readFileSync(join(import.meta.dirname, '../../../apps/mock/Csdl/purchasing.template.xml'), 'utf8').replace(/\{\{label:([^}]+)\}\}/g, '$1');
const model = buildModel(xml);
const order: Row = { PurchaseOrder: '1', Description: 'Order 1', Supplier: 'S1', ApproveEnabled: true, CloseEnabled: true, Status: 'NEW', Currency: 'EUR', NetAmount: '10', PurchasingGroup: 'G1', OrderDate: '2026-01-01', PurchaseOrderType: 'NB', '@odata.etag': 'W/"1"' };

it('TECH-039 a custom sub-section: its actions in the title bar, its content follows the page\'s edit mode', async () => {
  const provider = new MemoryProvider({ model, data: { PurchaseOrders: [order], PurchaseOrderItems: [], Suppliers: [] } });
  render(
    <MantineProvider theme={smartKitMantineTheme}>
      <SmartKitProvider services={{ p: { model, dataProvider: provider, variants: new MemoryVariantStore() } }} locale="en" namespace="t39">
        <ObjectPage
          service="p" path="PurchaseOrders('1')" sectionLayout="Page"
          content={{ body: { sections: { 'Custom::Notes': {
            title: 'Notes', position: { placement: 'End' },
            subSections: { 'Custom::Notes': { title: 'Notes', template: (_row, state) => <div data-test-notes>{state.isEditable ? 'editing' : 'display'}</div>, actions: { add: { text: 'Add Note', press: () => undefined } } } },
          } } } }}
        />
      </SmartKitProvider>
    </MantineProvider>,
  );
  const notes = await waitFor(() => { const e = document.querySelector('[data-test-notes]'); if (!e) throw new Error('no notes'); return e; });
  expect(notes.textContent).toBe('display');
  const sub = notes.closest('[data-sk-subsection]')!;
  const bar = sub.querySelector('.sk-subsection__header [data-sk-subsection-actions]');
  expect(bar?.textContent).toContain('Add Note');
  expect(sub.querySelector('[data-sk-custom-subsection] [data-sk-subsection-actions]')).toBeNull();
  await waitFor(() => expect(document.querySelector('[data-sk-heading]')?.textContent).toBe('1'));
  fireEvent.click(document.querySelector('[data-sk-action="Edit"]')!);
  await waitFor(() => expect(document.querySelector('[data-sk-save]')).toBeTruthy());
  await waitFor(() => expect(document.querySelector('[data-test-notes]')?.textContent).toBe('editing'));
});
