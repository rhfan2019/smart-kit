/**
 * D73: a filter field through a collection navigation, as FE 1.154 — UI.SelectionFields "_ProcessUses/ProcessCode"
 * (`_ProcessUses` a collection navigation): the field takes label, value help (fixed values) and type from the target
 * property; the request filters with a lambda (`_ProcessUses/any(L1:L1/ProcessCode eq 'P2P' or …)`); the summary,
 * variants and the in-memory provider work on the path as well.
 */
import { MantineProvider } from '@mantine/core';
import { buildModel, MemoryPageStateStore, MemoryProvider, MemoryVariantStore, toQueryString, type QueryRequest, type Row } from '@rhfan2019/smart-kit-core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createRef, type ReactNode, type RefObject } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SmartKitProvider } from '../src/context/SmartKitProvider';
import { smartKitMantineTheme } from '../src/theme/mantine';
import useFilterState, { type FilterStateApi } from '../src/kit/useFilterState';
import FilterBar from '../src/v4/fe/macros/FilterBar';
import ListReport from '../src/v4/fe/templates/ListReport';

const XML = `<?xml version="1.0"?>
<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">
  <edmx:Reference Uri="u"><edmx:Include Namespace="com.sap.vocabularies.UI.v1" Alias="UI"/></edmx:Reference>
  <edmx:Reference Uri="c"><edmx:Include Namespace="com.sap.vocabularies.Common.v1" Alias="Common"/></edmx:Reference>
  <edmx:DataServices><Schema xmlns="http://docs.oasis-open.org/odata/ns/edm" Namespace="T">
    <EntityType Name="Obj"><Key><PropertyRef Name="ObjectId"/></Key>
      <Property Name="ObjectId" Type="Edm.String" Nullable="false"/><Property Name="Name" Type="Edm.String"/>
      <NavigationProperty Name="_ProcessUses" Type="Collection(T.Use)"/>
    </EntityType>
    <EntityType Name="Use"><Key><PropertyRef Name="ObjectId"/><PropertyRef Name="ProcessCode"/></Key>
      <Property Name="ObjectId" Type="Edm.String" Nullable="false"/><Property Name="ProcessCode" Type="Edm.String" Nullable="false" MaxLength="3"/>
    </EntityType>
    <EntityType Name="Process"><Key><PropertyRef Name="Code"/></Key>
      <Property Name="Code" Type="Edm.String" Nullable="false" MaxLength="3"/><Property Name="Text" Type="Edm.String"/>
    </EntityType>
    <EntityContainer Name="C">
      <EntitySet Name="Objects" EntityType="T.Obj"><NavigationPropertyBinding Path="_ProcessUses" Target="Uses"/></EntitySet>
      <EntitySet Name="Uses" EntityType="T.Use"/>
      <EntitySet Name="Processes" EntityType="T.Process"/>
    </EntityContainer>
    <Annotations Target="T.Obj/Name"><Annotation Term="Common.Label" String="Name"/></Annotations>
    <Annotations Target="T.Use/ProcessCode">
      <Annotation Term="Common.Label" String="End-to-End Process"/>
      <Annotation Term="Common.ValueListWithFixedValues" Bool="true"/>
      <Annotation Term="Common.ValueList"><Record>
        <PropertyValue Property="CollectionPath" String="Processes"/>
        <PropertyValue Property="Parameters"><Collection>
          <Record Type="Common.ValueListParameterInOut"><PropertyValue Property="LocalDataProperty" PropertyPath="ProcessCode"/><PropertyValue Property="ValueListProperty" String="Code"/></Record>
          <Record Type="Common.ValueListParameterDisplayOnly"><PropertyValue Property="ValueListProperty" String="Text"/></Record>
        </Collection></PropertyValue>
      </Record></Annotation>
    </Annotations>
    <Annotations Target="T.Process/Code"><Annotation Term="Common.Text" Path="Text"/></Annotations>
    <Annotations Target="T.Obj">
      <Annotation Term="UI.HeaderInfo"><Record><PropertyValue Property="TypeName" String="Object"/><PropertyValue Property="TypeNamePlural" String="Objects"/></Record></Annotation>
      <Annotation Term="UI.SelectionFields"><Collection><PropertyPath>Name</PropertyPath><PropertyPath>_ProcessUses/ProcessCode</PropertyPath></Collection></Annotation>
      <Annotation Term="UI.LineItem"><Collection>
        <Record Type="UI.DataField"><PropertyValue Property="Value" Path="ObjectId"/></Record>
        <Record Type="UI.DataField"><PropertyValue Property="Value" Path="Name"/></Record>
      </Collection></Annotation>
    </Annotations>
  </Schema></edmx:DataServices>
</edmx:Edmx>`;
const model = buildModel(XML);
const DATA: Record<string, Row[]> = {
  Objects: [{ ObjectId: 'A', Name: 'Order' }, { ObjectId: 'B', Name: 'Material' }, { ObjectId: 'C', Name: 'Invoice' }],
  Uses: [{ ObjectId: 'A', ProcessCode: 'P2P' }, { ObjectId: 'A', ProcessCode: 'O2C' }, { ObjectId: 'B', ProcessCode: 'P2M' }, { ObjectId: 'C', ProcessCode: 'O2C' }],
  Processes: [{ Code: 'P2P', Text: 'Procure to Pay' }, { Code: 'P2M', Text: 'Plan to Manufacture' }, { Code: 'O2C', Text: 'Order to Cash' }],
};
const PATH = '_ProcessUses/ProcessCode';

function world(pageState = new MemoryPageStateStore()) {
  const provider = new MemoryProvider({ model, data: structuredClone(DATA) });
  const requests: QueryRequest[] = [];
  const query = provider.query.bind(provider);
  provider.query = (req, opts) => { requests.push(req); return query(req, opts); };
  const variants = new MemoryVariantStore();
  const namespace = `d73-${Math.random()}`;
  const host = (children: ReactNode) => (
    <MantineProvider theme={smartKitMantineTheme}>
      <SmartKitProvider services={{ s: { model, dataProvider: provider, variants } }} locale="en" namespace={namespace} pageState={pageState}>{children}</SmartKitProvider>
    </MantineProvider>
  );
  const filters = () => requests.filter((r) => r.source.entitySet === 'Objects').map((r) => decodeURIComponent(toQueryString(model, r)).match(/\$filter=([^&]*)/)?.[1]);
  return { host, filters, variants };
}
const field = () => document.querySelector<HTMLElement>(`[data-sk-filter="${PATH}"]`);
const rowIds = () => [...document.querySelectorAll('tr[data-sk-row]')].map((r) => r.querySelector('td[data-col]')?.textContent);

// a desktop: the list report's header stays expanded after the initial load (D63)
const desktop = () => vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({ matches: query.includes('pointer: fine'), media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false }) as MediaQueryList);
afterEach(() => vi.restoreAllMocks());

describe('D73 filter field through a collection navigation', () => {
  it('D73 the filter bar shows the field with the target property\'s label and fixed values; the state keeps the annotation path', async () => {
    const w = world();
    let s!: FilterStateApi;
    function Bar() {
      s = useFilterState('Objects', { autoExecute: false });
      return <FilterBar state={s} />;
    }
    render(w.host(<Bar />));
    await screen.findByText(/^Adapt Filters/);
    expect(s.fields).toEqual(['Name', PATH]);
    expect(within(field()!).getByText('End-to-End Process')).toBeTruthy();
    act(() => s.setConditions(PATH, [{ operator: 'EQ', values: ['P2P'] }, { operator: 'EQ', values: ['P2M'] }]));
    // the tokens show the keys: the filtered property has no Common.Text (FE getDisplayProperty: display mode "Value")
    await waitFor(() => expect(field()!.textContent).toBe('End-to-End ProcessP2PP2M'));
    expect(s.activeCount).toBe(1);
    // "Adapt Filters" offers the field (by the target property's label): hidden, it can be shown again
    act(() => s.setConditions(PATH, []));
    fireEvent.click(screen.getByRole('button', { name: /^Adapt Filters/ }));
    const dialog = await screen.findByRole('dialog');
    const box = within(dialog).getByLabelText('End-to-End Process');
    expect(box).toBeChecked();
    fireEvent.click(box);
    fireEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    await waitFor(() => expect(s.fields).toEqual(['Name']));
    fireEvent.click(screen.getByRole('button', { name: /^Adapt Filters/ }));
    const again = await screen.findByRole('dialog');
    fireEvent.click(within(again).getByLabelText('End-to-End Process'));
    fireEvent.click(within(again).getByRole('button', { name: 'OK' }));
    await waitFor(() => expect(s.fields).toEqual(['Name', PATH]));
  });

  it('D73 the list report filters with a lambda and shows the rows of either process', async () => {
    desktop();
    const w = world();
    render(w.host(<ListReport service="s" contextPath="/Objects" initialLoad="Enabled" controlConfiguration={{ '@com.sap.vocabularies.UI.v1.LineItem': { tableSettings: { type: 'ResponsiveTable' } } }} />));
    await waitFor(() => expect(rowIds()).toEqual(['A', 'B', 'C']));
    const input = within(field()!).getByRole('combobox');
    fireEvent.focus(input);
    fireEvent.click(input);
    // the fixed values come from the value list of the target property
    fireEvent.click(await screen.findByRole('option', { name: 'Procure to Pay (P2P)', hidden: true }));
    fireEvent.click(await screen.findByRole('option', { name: 'Plan to Manufacture (P2M)', hidden: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    await waitFor(() => expect(rowIds()).toEqual(['A', 'B']));
    expect(w.filters().at(-1)).toBe("_ProcessUses/any(L1:L1/ProcessCode eq 'P2P' or L1/ProcessCode eq 'P2M')");
    // the summary of the collapsed header names the field by its label
    fireEvent.click(document.querySelector<HTMLElement>('[data-sk-header-toggle]')!);
    await waitFor(() => expect(document.querySelector('.sk-filter-summary')?.textContent).toBe('1 filter active: End-to-End Process'));
  });

  it('D73 selection variants and the page state keep the conditions under the annotation path', async () => {
    const pageState = new MemoryPageStateStore();
    const w = world(pageState);
    const ref = createRef<FilterBar>() as RefObject<FilterBar>;
    let s!: FilterStateApi;
    function Bar() {
      s = useFilterState('Objects', { autoExecute: false, pageKey: 'objects' });
      return <FilterBar ref={ref} state={s} />;
    }
    const first = render(w.host(<Bar />));
    await screen.findByText(/^Adapt Filters/);
    // FE's condition path form ("nav*\/prop") is read as the property path
    await act(() => ref.current.setSelectionVariant({ SelectOptions: [{ PropertyName: '_ProcessUses*/ProcessCode', Ranges: [{ Sign: 'E', Option: 'EQ', Low: 'O2C' }] }] }));
    expect(s.filters).toEqual({ [PATH]: [{ operator: 'EQ', values: ['O2C'], exclude: true }] });
    expect((await ref.current.getSelectionVariant()).SelectOptions).toEqual([{ PropertyName: PATH, Ranges: [{ Sign: 'E', Option: 'EQ', Low: 'O2C', High: null }] }]);
    expect(ref.current.getActiveFiltersText()).toBe('1 filter active: End-to-End Process');
    first.unmount();
    render(w.host(<Bar />));
    await screen.findByText(/^Adapt Filters/);
    expect(s.filters).toEqual({ [PATH]: [{ operator: 'EQ', values: ['O2C'], exclude: true }] });
  });
});
