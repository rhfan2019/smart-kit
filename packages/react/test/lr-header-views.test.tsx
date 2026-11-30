/**
 * D63: the list report's header and views as in FE 1.154.
 * - ListReportController onSearch: the header starts expanded; the search on start (initialLoad) collapses it only on
 *   phones and tablets (`!Device.system.desktop`); what the user chooses is kept in the page state.
 * - ListReportConverter getMultiViewsControl: one view is no IconTabBar; TableConverter: the table title is
 *   TypeNamePlural (not the view's title), and no row count when the views show their counts (showRowCount).
 */
import { MantineProvider, TagsInput } from '@mantine/core';
import { buildModel, MemoryPageStateStore, MemoryProvider, MemoryVariantStore, toQueryString, type QueryRequest, type Row, type VariantStore } from '@rhfan2019/smart-kit-core';
import { fireEvent, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SmartKitProvider } from '../src/context/SmartKitProvider';
import { useSilentDropdown } from '../src/filter/silentFocus';
import { smartKitMantineTheme } from '../src/theme/mantine';
import FlexibleColumnLayout from '../src/f/FlexibleColumnLayout';
import ListReport, { type $ListReportSettings } from '../src/v4/fe/templates/ListReport';

const XML = `<?xml version="1.0"?>
<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">
  <edmx:Reference Uri="u"><edmx:Include Namespace="com.sap.vocabularies.UI.v1" Alias="UI"/></edmx:Reference>
  <edmx:Reference Uri="c"><edmx:Include Namespace="com.sap.vocabularies.Common.v1" Alias="Common"/></edmx:Reference>
  <edmx:DataServices><Schema xmlns="http://docs.oasis-open.org/odata/ns/edm" Namespace="T">
    <EntityType Name="Order"><Key><PropertyRef Name="ID"/></Key>
      <Property Name="ID" Type="Edm.String" Nullable="false"/><Property Name="Status" Type="Edm.String"/><Property Name="Area" Type="Edm.String"/><Property Name="Hint" Type="Edm.String"/>
    </EntityType>
    <EntityType Name="Task"><Key><PropertyRef Name="ID"/></Key>
      <Property Name="ID" Type="Edm.String" Nullable="false"/><Property Name="Owner" Type="Edm.String"/><Property Name="Secret" Type="Edm.String"/>
    </EntityType>
    <EntityContainer Name="C"><EntitySet Name="Orders" EntityType="T.Order"/><EntitySet Name="Tasks" EntityType="T.Task"/></EntityContainer>
    <Annotations Target="T.Order/Status"><Annotation Term="Common.Label" String="Status"/></Annotations>
    <Annotations Target="T.Order/Area"><Annotation Term="Common.Label" String="Area"/></Annotations>
    <Annotations Target="T.Order">
      <Annotation Term="UI.HeaderInfo"><Record><PropertyValue Property="TypeName" String="Order"/><PropertyValue Property="TypeNamePlural" String="Orders"/></Record></Annotation>
      <Annotation Term="UI.SelectionFields"><Collection><PropertyPath>Status</PropertyPath></Collection></Annotation>
      <Annotation Term="UI.LineItem"><Collection>
        <Record Type="UI.DataField"><PropertyValue Property="Value" Path="ID"/></Record>
        <Record Type="UI.DataField"><PropertyValue Property="Value" Path="Status"/></Record>
      </Collection></Annotation>
    </Annotations>
    <Annotations Target="T.Task">
      <Annotation Term="UI.HeaderInfo"><Record><PropertyValue Property="TypeName" String="Task"/><PropertyValue Property="TypeNamePlural" String="Tasks"/></Record></Annotation>
      <Annotation Term="UI.LineItem"><Collection>
        <Record Type="UI.DataField"><PropertyValue Property="Value" Path="ID"/></Record>
        <Record Type="UI.DataField"><PropertyValue Property="Value" Path="Owner"/></Record>
      </Collection></Annotation>
    </Annotations>
  </Schema></edmx:DataServices>
</edmx:Edmx>`;
const baseModel = buildModel(XML);
const ORDERS: Row[] = [
  { ID: 'o1', Status: 'A', Area: 'North', Hint: 'h1' },
  { ID: 'o2', Status: 'B', Area: 'North', Hint: 'h2' },
  { ID: 'o3', Status: 'B', Area: 'South', Hint: 'h3' },
];
const TASKS: Row[] = [{ ID: 't1', Owner: 'ann', Secret: 's1' }, { ID: 't2', Owner: 'bob', Secret: 's2' }];
const LINE_ITEM = '@com.sap.vocabularies.UI.v1.LineItem';
const VIEWS: $ListReportSettings['views'] = { paths: [
  { key: 'orders', annotationPath: 'com.sap.vocabularies.UI.v1.LineItem' },
  { key: 'tasks', entitySet: 'Tasks', annotationPath: 'com.sap.vocabularies.UI.v1.LineItem' },
] };

function world(variants: VariantStore = new MemoryVariantStore(), model = baseModel) {
  const provider = new MemoryProvider({ model, data: { Orders: structuredClone(ORDERS), Tasks: structuredClone(TASKS) } });
  const requests: QueryRequest[] = [];
  const query = provider.query.bind(provider);
  provider.query = (req, opts) => { requests.push(req); return query(req, opts); };
  const pageState = new MemoryPageStateStore();
  const namespace = `p7-${Math.random()}`;
  const host = (children: ReactNode) => (
    <MantineProvider theme={smartKitMantineTheme}>
      <SmartKitProvider services={{ s: { model, dataProvider: provider, variants } }} locale="en" namespace={namespace} pageState={pageState}>{children}</SmartKitProvider>
    </MantineProvider>
  );
  const urls = (set: string) => requests.filter((r) => r.source.entitySet === set).map((r) => decodeURIComponent(toQueryString(model, r)));
  return { host, urls, requests };
}
// the shown view's rows: the tables of views opened before stay, hidden (D70, sap.m.IconTabBar)
const rowIds = () => [...document.querySelectorAll('tr[data-sk-row]')].filter((r) => !r.closest('[role="tabpanel"][style*="display: none"]')).map((r) => r.querySelector('td[data-col]')?.textContent);
const shown = (ids: string[]) => waitFor(() => expect(rowIds()).toEqual(ids));
const tab = (key: string) => document.querySelector<HTMLElement>(`[data-sk-list-tab="${key}"]`)!;
const RESPONSIVE = { tableSettings: { type: 'ResponsiveTable' as const } };

const pointer = (fine: boolean) => vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({ matches: query.includes('pointer: fine') ? fine : false, media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false }) as MediaQueryList);
const header = () => document.querySelector('.sk-dynamic-page__header');
const titles = () => [...document.querySelectorAll('[data-sk-table-title]')].map((e) => e.textContent);
const LR = (p: $ListReportSettings) => <ListReport service="s" contextPath="/Orders" initialLoad="Enabled" variantManagement="Page" controlConfiguration={{ [LINE_ITEM]: RESPONSIVE }} {...p} />;

afterEach(() => vi.restoreAllMocks());

describe('D63 header on start (FE ListReportController onSearch)', () => {
  it('desktop: initialLoad reads the list and the header stays expanded with the filter fields', async () => {
    pointer(true);
    const w = world();
    render(w.host(<LR />));
    await shown(['o1', 'o2', 'o3']);
    expect(header()).not.toBeNull();
    expect(document.querySelector('[data-sk-filter="Status"]')).not.toBeNull();
  });

  it('desktop: the user collapses the header; the page state keeps it collapsed', async () => {
    pointer(true);
    const w = world();
    const first = render(w.host(<LR />));
    await shown(['o1', 'o2', 'o3']);
    fireEvent.click(document.querySelector<HTMLElement>('[data-sk-header-toggle]')!);
    await waitFor(() => expect(header()).toBeNull());
    first.unmount();
    render(w.host(<LR />));
    await shown(['o1', 'o2', 'o3']);
    expect(header()).toBeNull();
  });

  it('phone / tablet: the search on start collapses the header; without a search on start it stays expanded', async () => {
    pointer(false);
    const w = world();
    const first = render(w.host(<LR />));
    await shown(['o1', 'o2', 'o3']);
    await waitFor(() => expect(header()).toBeNull());
    first.unmount();
    const v = world();
    render(v.host(<LR initialLoad="Disabled" />));
    await new Promise((r) => setTimeout(r, 50));
    expect(rowIds()).toEqual([]);
    expect(header()).not.toBeNull();
  });
});

describe('D63 views (FE getMultiViewsControl, TableConverter header / showRowCount)', () => {
  it('one view: no tabs; the table title is TypeNamePlural with the count', async () => {
    pointer(true);
    const w = world();
    render(w.host(<LR views={{ paths: [{ key: 'all', annotationPath: 'com.sap.vocabularies.UI.v1.LineItem' }] }} />));
    await shown(['o1', 'o2', 'o3']);
    expect(document.querySelector('[data-sk-list-tab]')).toBeNull();
    expect(titles()).toEqual(['Orders (3)']);
  });

  it('one view with showCounts: no tabs and no count (FE showRowCount = !views.showCounts)', async () => {
    pointer(true);
    const w = world();
    render(w.host(<LR views={{ paths: [{ key: 'all', annotationPath: 'com.sap.vocabularies.UI.v1.LineItem' }], showCounts: true }} />));
    await shown(['o1', 'o2', 'o3']);
    expect(document.querySelector('[data-sk-list-tab]')).toBeNull();
    expect(titles()).toEqual(['Orders']);
  });

  it('several views: the counts are on the tabs; the table title is TypeNamePlural, hidden when it equals the tab', async () => {
    pointer(true);
    const w = world();
    render(w.host(<LR views={{ ...VIEWS, showCounts: true }} />));
    await shown(['o1', 'o2', 'o3']);
    await waitFor(() => expect(tab('orders').textContent).toBe('Orders (3)'));
    expect(titles()).toEqual([]);
    fireEvent.click(tab('tasks'));
    await shown(['t1', 't2']);
    expect(titles()).toEqual([]);
  });

  it('several views with header: the table title is the header, without the count', async () => {
    pointer(true);
    const w = world();
    render(w.host(<LR views={{ ...VIEWS, showCounts: true }} controlConfiguration={{ [LINE_ITEM]: { tableSettings: { type: 'ResponsiveTable', header: 'Open orders' } } }} />));
    await shown(['o1', 'o2', 'o3']);
    expect(titles()).toEqual(['Open orders']);
  });
});

describe('D63 silent initial focus (FE _focusSilent)', () => {
  function Field() {
    return <TagsInput label="Type" data={['Team', 'Department']} {...useSilentDropdown()} />;
  }
  const expanded = () => document.querySelector('input')!.getAttribute('aria-expanded');

  it('a focus with data-sk-silent-focus keeps the list closed; the user\'s focus opens it', async () => {
    render(<MantineProvider theme={smartKitMantineTheme}><Field /><button type="button">other</button></MantineProvider>);
    const input = document.querySelector<HTMLInputElement>('input')!;
    input.dataset.skSilentFocus = '';
    input.focus();
    delete input.dataset.skSilentFocus;
    await new Promise((r) => setTimeout(r, 50));
    expect(document.activeElement).toBe(input);
    expect(expanded()).toBe('false');
    document.querySelector<HTMLButtonElement>('button')!.focus();
    input.focus();
    await waitFor(() => expect(expanded()).toBe('true'));
  });

  it('the list report focuses the filter field silently', async () => {
    pointer(true);
    const silent: boolean[] = [];
    const focus = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, o?: FocusOptions) {
      if (this.closest('[data-sk-filter]')) silent.push(this.dataset.skSilentFocus !== undefined);
      focus.call(this, o);
    });
    const w = world();
    render(w.host(<LR />));
    await shown(['o1', 'o2', 'o3']);
    await waitFor(() => expect(document.activeElement?.closest('[data-sk-filter]')).not.toBeNull());
    expect(silent.length).toBeGreaterThan(0);
    expect(silent.every(Boolean)).toBe(true);
    expect(document.activeElement?.hasAttribute('data-sk-silent-focus')).toBe(false);
  });

  it('in the begin column of a FlexibleColumnLayout the list report\'s initial focus wins, not the variant button', async () => {
    pointer(true);
    const w = world();
    render(w.host(<FlexibleColumnLayout layout="OneColumn" beginColumnPages={<LR />} />));
    await shown(['o1', 'o2', 'o3']);
    await waitFor(() => expect(document.activeElement?.closest('[data-sk-filter]')).not.toBeNull());
    expect(document.activeElement?.closest('.sk-variant')).toBeNull();
  });
});
