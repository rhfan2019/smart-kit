/**
 * TECH-029: UI.Hidden as a dynamic expression ($Eq, $Ne, $Gt, $Not, $And, $Or, $If with $Path / $Null), as Fiori
 * elements binds it (BindingToolkit getExpressionFromAnnotation): kept in the model as `hiddenExpression`, evaluated per
 * row by `isHiddenFor`, its paths prefixed by navigations and selected like UI.Hidden paths.
 */
import { describe, expect, it } from 'vitest';
import { actionParameterState, buildListRequest, buildModel, buildObjectRequest, evaluateExpression, expressionPaths, hiddenPaths, isHiddenFor, type ExpressionModel } from '../src';

const xml = `<?xml version="1.0" encoding="utf-8"?>
<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">
<edmx:Reference Uri="/v/UI.xml"><edmx:Include Namespace="com.sap.vocabularies.UI.v1" Alias="UI"/></edmx:Reference>
<edmx:DataServices><Schema Namespace="S" xmlns="http://docs.oasis-open.org/odata/ns/edm">
<EntityType Name="Order"><Key><PropertyRef Name="ID"/></Key>
  <Property Name="ID" Type="Edm.String" Nullable="false"/>
  <Property Name="Note" Type="Edm.String"/>
  <Property Name="Amount" Type="Edm.Decimal" Precision="15" Scale="2"/>
  <Property Name="Status" Type="Edm.String"/>
  <Property Name="Locked" Type="Edm.Boolean"/>
  <Property Name="Supplier" Type="Edm.String"/>
  <NavigationProperty Name="_Supplier" Type="S.Supplier"><ReferentialConstraint Property="Supplier" ReferencedProperty="ID"/></NavigationProperty>
</EntityType>
<EntityType Name="Supplier"><Key><PropertyRef Name="ID"/></Key>
  <Property Name="ID" Type="Edm.String" Nullable="false"/>
  <Property Name="Phone" Type="Edm.String"/>
  <Property Name="Blocked" Type="Edm.Boolean"/>
</EntityType>
<Action Name="approve" IsBound="true"><Parameter Name="_it" Type="S.Order"/>
  <Parameter Name="Reason" Type="Edm.String"/>
</Action>
<EntityContainer Name="C"><EntitySet Name="Orders" EntityType="S.Order"><NavigationPropertyBinding Path="_Supplier" Target="Suppliers"/></EntitySet><EntitySet Name="Suppliers" EntityType="S.Supplier"/></EntityContainer>
<Annotations Target="S.approve(S.Order)/Reason"><Annotation Term="UI.Hidden"><Eq><Path>_it/Status</Path><String>OK</String></Eq></Annotation></Annotations>
<Annotations Target="S.Order/Note"><Annotation Term="UI.Hidden"><Eq><Path>Note</Path><Null/></Eq></Annotation></Annotations>
<Annotations Target="S.Supplier/Phone"><Annotation Term="UI.Hidden"><Or><Eq><Path>Phone</Path><Null/></Eq><Path>Blocked</Path></Or></Annotation></Annotations>
<Annotations Target="S.Order">
  <Annotation Term="UI.LineItem"><Collection>
    <Record Type="UI.DataField"><PropertyValue Property="Value" Path="ID"/></Record>
    <Record Type="UI.DataField"><PropertyValue Property="Value" Path="Note"/></Record>
    <Record Type="UI.DataField"><PropertyValue Property="Value" Path="Amount"/><Annotation Term="UI.Hidden"><Not><Gt><Path>Amount</Path><Int>0</Int></Gt></Not></Annotation></Record>
    <Record Type="UI.DataField"><PropertyValue Property="Value" Path="_Supplier/Phone"/></Record>
    <Record Type="UI.DataFieldForAction"><PropertyValue Property="Action" String="S.approve"/><PropertyValue Property="Label" String="Approve"/><PropertyValue Property="Inline" Bool="true"/>
      <Annotation Term="UI.Hidden"><Ne><Path>Status</Path><String>NEW</String></Ne></Annotation></Record>
  </Collection></Annotation>
  <Annotation Term="UI.Identification"><Collection>
    <Record Type="UI.DataFieldForAction"><PropertyValue Property="Action" String="S.approve"/><PropertyValue Property="Label" String="Approve"/>
      <Annotation Term="UI.Hidden"><If><Path>Locked</Path><Bool>true</Bool><Eq><Path>Status</Path><String>DONE</String></Eq></If></Annotation></Record>
  </Collection></Annotation>
  <Annotation Term="UI.FieldGroup" Qualifier="Main"><Record Type="UI.FieldGroupType"><PropertyValue Property="Data"><Collection>
    <Record Type="UI.DataField"><PropertyValue Property="Value" Path="Note"/></Record>
    <Record Type="UI.DataField"><PropertyValue Property="Value" Path="Status"/><Annotation Term="UI.Hidden"><And><Path>Locked</Path><Ne><Path>Status</Path><Null/></Ne></And></Annotation></Record>
  </Collection></PropertyValue></Record></Annotation>
  <Annotation Term="UI.HeaderFacets"><Collection>
    <Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="HeaderMain"/><PropertyValue Property="Target" AnnotationPath="@UI.FieldGroup#Main"/>
      <Annotation Term="UI.Hidden"><Eq><Path>Status</Path><Null/></Eq></Annotation></Record>
  </Collection></Annotation>
  <Annotation Term="UI.Facets"><Collection>
    <Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="Main"/><PropertyValue Property="Label" String="Main"/><PropertyValue Property="Target" AnnotationPath="@UI.FieldGroup#Main"/>
      <Annotation Term="UI.Hidden"><Eq><Path>Status</Path><String>X</String></Eq></Annotation></Record>
    <Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="Supplier"/><PropertyValue Property="Label" String="Supplier"/><PropertyValue Property="Target" AnnotationPath="_Supplier/@UI.FieldGroup#Contact"/></Record>
    <Record Type="UI.CollectionFacet"><PropertyValue Property="ID" String="More"/><PropertyValue Property="Label" String="More"/><PropertyValue Property="Facets"><Collection>
      <Record Type="UI.CollectionFacet"><PropertyValue Property="ID" String="Inner"/><PropertyValue Property="Label" String="Inner"/><PropertyValue Property="Facets"><Collection>
        <Record Type="UI.ReferenceFacet"><PropertyValue Property="ID" String="InnerRef"/><PropertyValue Property="Target" AnnotationPath="@UI.FieldGroup#Main"/></Record>
      </Collection></PropertyValue>
        <Annotation Term="UI.Hidden"><Eq><Path>Locked</Path><Bool>true</Bool></Eq></Annotation></Record>
    </Collection></PropertyValue></Record>
  </Collection></Annotation>
</Annotations>
<Annotations Target="S.Supplier">
  <Annotation Term="UI.FieldGroup" Qualifier="Contact"><Record Type="UI.FieldGroupType"><PropertyValue Property="Data"><Collection>
    <Record Type="UI.DataField"><PropertyValue Property="Value" Path="Phone"/></Record>
  </Collection></PropertyValue></Record></Annotation>
</Annotations>
</Schema></edmx:DataServices></edmx:Edmx>`;

const model = buildModel(xml);
const ui = model.ui['S.Order']!;
const col = (path: string) => ui.lineItem.find((c) => c.path === path)!;
const isNull = (path: string): ExpressionModel => ({ op: 'Eq', operands: [{ path }, { value: null }] });

describe('TECH-029 UI.Hidden as a dynamic expression', () => {
  it('TECH-029 properties keep the expression (hiddenExpression), statically not hidden; binding parameter removed for action parameters', () => {
    const note = model.entityTypes['S.Order']!.properties['Note']!;
    expect(note.hidden).toBe(false);
    expect(note.hiddenPath).toBeUndefined();
    expect(note.hiddenExpression).toEqual(isNull('Note'));
    const reason = ui.objectActions.find((a) => a.name === 'approve')!.parameters.find((p) => p.name === 'Reason')!;
    expect(reason.property?.hiddenExpression).toEqual({ op: 'Eq', operands: [{ path: 'Status' }, { value: 'OK' }] });
    expect(actionParameterState(reason, { Status: 'OK' }).hidden).toBe(true);
    expect(actionParameterState(reason, { Status: 'NEW' }).hidden).toBe(false);
  });

  it('TECH-029 line item fields: own expression, else the property one, prefixed by the navigation', () => {
    expect(col('Note').hiddenExpression).toEqual(isNull('Note'));
    expect(col('Amount').hiddenExpression).toEqual({ op: 'Not', operands: [{ op: 'Gt', operands: [{ path: 'Amount' }, { value: 0 }] }] });
    expect(col('_Supplier/Phone').hiddenExpression).toEqual({ op: 'Or', operands: [isNull('_Supplier/Phone'), { path: '_Supplier/Blocked' }] });
    expect(col('ID').hiddenExpression).toBeUndefined();
    const inline = ui.lineItem.find((c) => c.kind === 'action')!;
    expect(inline.action!.hiddenExpression).toEqual({ op: 'Ne', operands: [{ path: 'Status' }, { value: 'NEW' }] });
  });

  it('TECH-029 actions, header facets, sections, sub-sections and form fields (also through a navigation) keep the expression', () => {
    expect(ui.objectActions.find((a) => a.name === 'approve')!.hiddenExpression).toEqual({ op: 'If', operands: [{ path: 'Locked' }, { value: true }, { op: 'Eq', operands: [{ path: 'Status' }, { value: 'DONE' }] }] });
    const header = ui.headerFacets.find((f) => f.id === 'HeaderMain')!;
    expect(header.hiddenExpression).toEqual(isNull('Status'));
    const main = ui.sections.find((s) => s.id === 'Main')!;
    expect(main.hiddenExpression).toEqual({ op: 'Eq', operands: [{ path: 'Status' }, { value: 'X' }] });
    expect(main.subSections[0]!.hiddenExpression).toBeUndefined();
    const groups = main.subSections[0]!.content.kind === 'form' ? main.subSections[0]!.content.groups : [];
    expect(groups[0]!.fields.map((f) => f.hiddenExpression)).toEqual([isNull('Note'), { op: 'And', operands: [{ path: 'Locked' }, { op: 'Ne', operands: [{ path: 'Status' }, { value: null }] }] }]);
    const supplier = ui.sections.find((s) => s.id === 'Supplier')!.subSections[0]!;
    const phone = supplier.content.kind === 'form' ? supplier.content.groups[0]!.fields[0]! : undefined;
    expect(phone?.path).toBe('_Supplier/Phone');
    expect(phone?.hiddenExpression).toEqual({ op: 'Or', operands: [isNull('_Supplier/Phone'), { path: '_Supplier/Blocked' }] });
    const inner = ui.sections.find((s) => s.id === 'More')!.subSections.find((x) => x.id === 'Inner')!;
    expect(inner.hiddenExpression).toEqual({ op: 'Eq', operands: [{ path: 'Locked' }, { value: true }] });
  });

  it('TECH-029 isHiddenFor evaluates paths and expressions per row (missing values count as null; decimals as strings compare as numbers)', () => {
    expect(isHiddenFor(col('Note'), { Note: null })).toBe(true);
    expect(isHiddenFor(col('Note'), {})).toBe(true);
    expect(isHiddenFor(col('Note'), { Note: 'x' })).toBe(false);
    expect(isHiddenFor(col('Amount'), { Amount: '0.00' })).toBe(true);
    expect(isHiddenFor(col('Amount'), { Amount: '12.50' })).toBe(false);
    expect(isHiddenFor(col('_Supplier/Phone'), { _Supplier: { Phone: '1', Blocked: true } })).toBe(true);
    expect(isHiddenFor(col('_Supplier/Phone'), { _Supplier: { Phone: '1', Blocked: false } })).toBe(false);
    const approve = ui.objectActions.find((a) => a.name === 'approve')!;
    expect(isHiddenFor(approve, { Locked: true, Status: 'NEW' })).toBe(true);
    expect(isHiddenFor(approve, { Locked: false, Status: 'DONE' })).toBe(true);
    expect(isHiddenFor(approve, { Locked: false, Status: 'NEW' })).toBe(false);
    // plain paths and constants as before
    expect(isHiddenFor({ hidden: 'Locked' }, { Locked: true })).toBe(true);
    expect(isHiddenFor({ hidden: 'Locked' }, { Locked: false })).toBe(false);
    expect(isHiddenFor({ hidden: true }, {})).toBe(true);
    expect(isHiddenFor(undefined, {})).toBe(false);
    expect(evaluateExpression({ op: 'Le', operands: [{ path: 'N' }, { value: 1.5 }] }, { N: '1.5' })).toBe(true);
    expect(evaluateExpression({ op: 'If', operands: [{ path: 'B' }, { value: 'a' }] }, { B: false })).toBeUndefined();
  });

  it('TECH-029 the paths of expressions are selected: object page facets, fields and header facets, list columns and inline actions', () => {
    expect(expressionPaths(col('_Supplier/Phone').hiddenExpression)).toEqual(['_Supplier/Phone', '_Supplier/Blocked']);
    expect(hiddenPaths({ hidden: 'A', hiddenExpression: isNull('B') })).toEqual(['A', 'B']);
    const obj = buildObjectRequest(model, 'S.Order', ui);
    expect(obj.select).toEqual(expect.arrayContaining(['Note', 'Status', 'Locked']));
    expect(obj.expand.find((e) => e.navigation === '_Supplier')?.select).toEqual(expect.arrayContaining(['Phone', 'Blocked']));
    const list = buildListRequest(model, ui, { source: { entitySet: 'Orders' }, columns: ui.lineItem });
    expect(list.select).toEqual(expect.arrayContaining(['ID', 'Note', 'Amount', 'Status']));
    expect(list.expand?.find((e) => e.navigation === '_Supplier')?.select).toEqual(expect.arrayContaining(['Phone', 'Blocked']));
  });
});
