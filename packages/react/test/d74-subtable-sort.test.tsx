/**
 * D74: an object page sub-table reads in the order of its PresentationVariant (FE TableConverter: the presentation's
 * SortOrder is the binding's $orderby), whether the facet targets `_Nav/@UI.LineItem#Q` (with a
 * `UI.PresentationVariant#Q` of the same qualifier) or `_Nav/@UI.PresentationVariant#Q`.
 */
import { MantineProvider } from '@mantine/core';
import { buildModel, MemoryProvider, MemoryVariantStore, toQueryString, type QueryRequest, type Row } from '@rhfan2019/smart-kit-core';
import { render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
import { SmartKitProvider, smartKitMantineTheme } from '../src';
import ObjectPage from '../src/v4/fe/templates/ObjectPage';

beforeAll(() => {
  if (!('fonts' in document)) Object.defineProperty(document, 'fonts', { configurable: true, value: { addEventListener() {}, removeEventListener() {}, ready: Promise.resolve() } });
});

const xml = (target: string) => `<?xml version="1.0"?>
<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">
  <edmx:Reference Uri="u"><edmx:Include Namespace="com.sap.vocabularies.UI.v1" Alias="UI"/></edmx:Reference>
  <edmx:Reference Uri="c"><edmx:Include Namespace="com.sap.vocabularies.Common.v1" Alias="Common"/></edmx:Reference>
  <edmx:DataServices><Schema xmlns="http://docs.oasis-open.org/odata/ns/edm" Namespace="T">
    <EntityType Name="Obj"><Key><PropertyRef Name="ObjectId"/></Key>
      <Property Name="ObjectId" Type="Edm.String" Nullable="false"/><Property Name="Name" Type="Edm.String"/>
      <NavigationProperty Name="_Processes" Type="Collection(T.Proc)"/>
    </EntityType>
    <EntityType Name="Proc"><Key><PropertyRef Name="ObjectId"/><PropertyRef Name="ProcessCode"/></Key>
      <Property Name="ObjectId" Type="Edm.String" Nullable="false"/><Property Name="ProcessCode" Type="Edm.String" Nullable="false"/>
      <Property Name="SortKey" Type="Edm.Int32"/><Property Name="Text" Type="Edm.String"/>
    </EntityType>
    <EntityContainer Name="C">
      <EntitySet Name="Objects" EntityType="T.Obj"><NavigationPropertyBinding Path="_Processes" Target="Procs"/></EntitySet>
      <EntitySet Name="Procs" EntityType="T.Proc"/>
    </EntityContainer>
    <Annotations Target="T.Obj">
      <Annotation Term="UI.HeaderInfo"><Record><PropertyValue Property="TypeName" String="Object"/><PropertyValue Property="TypeNamePlural" String="Objects"/><PropertyValue Property="Title"><Record Type="UI.DataField"><PropertyValue Property="Value" Path="Name"/></Record></PropertyValue></Record></Annotation>
      <Annotation Term="UI.Facets"><Collection>
        <Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="Processes"/><PropertyValue Property="Label" String="Processes"/><PropertyValue Property="Target" AnnotationPath="${target}"/></Record>
      </Collection></Annotation>
    </Annotations>
    <Annotations Target="T.Proc">
      <Annotation Term="UI.LineItem"><Collection><Record Type="UI.DataField"><PropertyValue Property="Value" Path="ObjectId"/></Record></Collection></Annotation>
      <Annotation Term="UI.LineItem" Qualifier="InObject"><Collection>
        <Record Type="UI.DataField"><PropertyValue Property="Value" Path="ProcessCode"/></Record>
        <Record Type="UI.DataField"><PropertyValue Property="Value" Path="Text"/></Record>
      </Collection></Annotation>
      <Annotation Term="UI.PresentationVariant" Qualifier="InObject"><Record>
        <PropertyValue Property="SortOrder"><Collection><Record Type="Common.SortOrderType"><PropertyValue Property="Property" PropertyPath="SortKey"/></Record></Collection></PropertyValue>
        <PropertyValue Property="Visualizations"><Collection><AnnotationPath>@UI.LineItem#InObject</AnnotationPath></Collection></PropertyValue>
      </Record></Annotation>
    </Annotations>
  </Schema></edmx:DataServices>
</edmx:Edmx>`;

const DATA: Record<string, Row[]> = {
  Objects: [{ ObjectId: 'A', Name: 'Order' }],
  Procs: [
    { ObjectId: 'A', ProcessCode: 'O2C', SortKey: 30, Text: 'Order to Cash' },
    { ObjectId: 'A', ProcessCode: 'P2M', SortKey: 20, Text: 'Plan to Manufacture' },
    { ObjectId: 'A', ProcessCode: 'P2P', SortKey: 10, Text: 'Procure to Pay' },
  ],
};

function show(target: string) {
  const model = buildModel(xml(target));
  const provider = new MemoryProvider({ model, data: structuredClone(DATA) });
  const requests: QueryRequest[] = [];
  const query = provider.query.bind(provider);
  provider.query = (req, opts) => { requests.push(req); return query(req, opts); };
  const host = (children: ReactNode) => (
    <MantineProvider theme={smartKitMantineTheme}>
      <SmartKitProvider services={{ s: { model, dataProvider: provider, variants: new MemoryVariantStore() } }} locale="en" namespace={`d74-${Math.random()}`}>{children}</SmartKitProvider>
    </MantineProvider>
  );
  render(host(<ObjectPage service="s" path="Objects('A')" sectionLayout="Page" />));
  const sub = () => requests.filter((r) => 'parent' in r.source).map((r) => decodeURIComponent(toQueryString(model, r)));
  return { sub };
}
const codes = () => [...document.querySelectorAll('tr[data-sk-row]')].map((r) => r.querySelector('td[data-col]')?.textContent);

describe('D74 object page sub-table sorted by its PresentationVariant', () => {
  it.each([
    ['_Processes/@UI.LineItem#InObject'],
    ['_Processes/@UI.PresentationVariant#InObject'],
  ])('D74 facet target %s: $orderby=SortKey, rows P2P, P2M, O2C', async (target) => {
    const { sub } = show(target);
    await waitFor(() => expect(codes()).toEqual(['P2P', 'P2M', 'O2C']));
    expect(sub().at(-1)).toContain('$orderby=SortKey');
  });
});
