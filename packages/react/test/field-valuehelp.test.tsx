/**
 * The value help input of the edit mode (FieldEditor, a Common.ValueList without fixed values): choosing a suggestion
 * commits its key once; leaving the field afterwards does not resolve the shown text again (web-app-template TECH-028).
 */
import { MantineProvider } from '@mantine/core';
import { buildModel, MemoryProvider, MemoryVariantStore } from '@rhfan2019/smart-kit-core';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { SmartKitProvider, smartKitMantineTheme } from '../src';
import { FieldEditor } from '../src/field/FieldEditor';

// the supplier shows its name only (TextOnly): the suggestion's text has no "(key)" to fall back on
const xml = readFileSync(join(import.meta.dirname, '../../../apps/mock/Csdl/purchasing.template.xml'), 'utf8')
  .replace(/\{\{label:([^}]+)\}\}/g, '$1')
  .replace('<Annotation Term="Common.Text" Path="_Supplier/SupplierName">\n          <Annotation Term="UI.TextArrangement" EnumMember="UI.TextArrangementType/TextFirst"/>', '<Annotation Term="Common.Text" Path="_Supplier/SupplierName">\n          <Annotation Term="UI.TextArrangement" EnumMember="UI.TextArrangementType/TextOnly"/>');
const model = buildModel(xml);
const suppliers = [
  { Supplier: 'S1', SupplierName: 'Supplier One', IsBlocked: false, Rating: 3, RatingCount: 2 },
  { Supplier: 'S2', SupplierName: 'Supplier Two', IsBlocked: false, Rating: 3, RatingCount: 2 },
];

it('TECH-028 a chosen suggestion commits its key once and keeps showing its text after blur', async () => {
  const prop = model.entityTypes['Purchasing.PurchaseOrder']!.properties.Supplier!;
  expect(prop.valueList && !prop.valueList.fixedValues).toBe(true);
  const changes: unknown[] = [];
  const onChange = vi.fn((v: unknown) => changes.push(v));
  function Host() {
    const [value, setValue] = useState<unknown>('S1');
    // the row's text stays the old one until the row is read again (Field passes the raw value then)
    return <FieldEditor property={prop} value={value} label="Supplier" typeName="Purchasing.PurchaseOrder" path="Supplier" displayValue={value === 'S1' ? 'Supplier One' : String(value)} onChange={(v) => { onChange(v); setValue(v); }} />;
  }
  render(
    <MantineProvider theme={smartKitMantineTheme}>
      <SmartKitProvider services={{ p: { model, dataProvider: new MemoryProvider({ model, data: { Suppliers: suppliers } }), variants: new MemoryVariantStore() } }} locale="en" namespace="vh28">
        <Host />
      </SmartKitProvider>
    </MantineProvider>,
  );
  const input = document.querySelector<HTMLInputElement>('[data-sk-editor="valuehelp"]')!;
  expect(input.value).toBe('Supplier One');
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: 'Two' } });
  const option = await waitFor(() => {
    const o = document.querySelector<HTMLElement>('[role="option"][value="Supplier Two"]');
    expect(o).not.toBeNull();
    return o!;
  });
  fireEvent.click(option);
  await waitFor(() => expect(changes).toEqual(['S2']));
  expect(input.value).toBe('Supplier Two');
  fireEvent.blur(input);
  await new Promise((r) => setTimeout(r, 50));
  expect(changes).toEqual(['S2']);
  expect(input.value).toBe('Supplier Two');
});
