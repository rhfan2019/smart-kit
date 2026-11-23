/**
 * A list whose request fails shows the error at once and no busy state, also with the host's QueryClient and its
 * default retries (web-app-template TECH-037: "Loading more items…" stayed while TanStack retried).
 */
import { MantineProvider } from '@mantine/core';
import { buildModel, MemoryProvider, MemoryVariantStore } from '@rhfan2019/smart-kit-core';
import { QueryClient } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, expect, it, vi } from 'vitest';
import { SmartKitProvider, smartKitMantineTheme } from '../src';
import ListReport from '@rhfan2019/smart-kit/v4/fe/templates/ListReport';

beforeAll(() => {
  (window as unknown as { getBoundingClientRect(): Partial<DOMRect> }).getBoundingClientRect = () => ({ top: 0, bottom: 0, height: 0 });
  if (!('fonts' in document)) Object.defineProperty(document, 'fonts', { configurable: true, value: { addEventListener() {}, removeEventListener() {}, ready: Promise.resolve() } });
});

const xml = readFileSync(join(import.meta.dirname, '../../../apps/mock/Csdl/purchasing.template.xml'), 'utf8').replace(/\{\{label:([^}]+)\}\}/g, '$1');
const model = buildModel(xml);

it('TECH-037 a failed list request shows the error without retries and stops the busy state', async () => {
  const provider = new MemoryProvider({ model, data: { PurchaseOrders: [] } });
  const query = vi.spyOn(provider, 'query').mockRejectedValue(new Error('column t0.position_code does not exist'));
  render(
    <MantineProvider theme={smartKitMantineTheme}>
      <SmartKitProvider services={{ p: { model, dataProvider: provider, variants: new MemoryVariantStore() } }} locale="en" namespace="le37" queryClient={new QueryClient()}>
        <ListReport service="p" contextPath="/PurchaseOrders" initialLoad="Enabled" controlConfiguration={{ '@com.sap.vocabularies.UI.v1.LineItem': { tableSettings: { type: 'ResponsiveTable' } } }} />
      </SmartKitProvider>
    </MantineProvider>,
  );
  // TanStack's default would retry three times with 1 s, 2 s and 4 s between: the error would come after 7 s
  await waitFor(() => expect(document.querySelector('.sk-table__error')?.textContent).toContain('position_code'), { timeout: 900 });
  expect(document.querySelector('.sk-rtable__loading')).toBeNull();
  expect(document.querySelector('[data-sk-table]')?.getAttribute('aria-busy')).toBeNull();
  const listCalls = query.mock.calls.filter(([r]) => (r as { entitySet?: string; source?: { entitySet?: string } }).source?.entitySet === 'PurchaseOrders' || JSON.stringify(r).includes('PurchaseOrders'));
  expect(listCalls.length).toBe(1);
});
