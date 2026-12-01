/**
 * Filter fields through a collection navigation (D73): UI.SelectionFields "_ProcessUses/ProcessCode" filters with
 * lambda operators as FE 1.154 does — condition path "_ProcessUses*\/ProcessCode" (FilterBar converter
 * `_getConditionPath`), includes OR-combined in one `any`, excludes AND-combined in one `all`, variable L1
 * (sap.ui.mdc FilterConverter convertToAnyOrAllFilter, V4 ODataListBinding fetchFilter).
 */
import { describe, expect, it } from 'vitest';
import {
  buildModel, conditionPath, filterString, lambdaPath, matchesAny, MemoryProvider, resolvePath, toFilter,
  type Condition, type QueryRequest,
} from '../src';

export const lambdaModel = buildModel(`<?xml version="1.0"?>
<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">
  <edmx:Reference Uri="c"><edmx:Include Namespace="com.sap.vocabularies.Common.v1" Alias="Common"/></edmx:Reference>
  <edmx:Reference Uri="u"><edmx:Include Namespace="com.sap.vocabularies.UI.v1" Alias="UI"/></edmx:Reference>
  <edmx:DataServices><Schema xmlns="http://docs.oasis-open.org/odata/ns/edm" Namespace="M">
    <EntityType Name="Obj"><Key><PropertyRef Name="ObjectId"/></Key>
      <Property Name="ObjectId" Type="Edm.String" Nullable="false"/>
      <Property Name="Name" Type="Edm.String"/>
      <NavigationProperty Name="_ProcessUses" Type="Collection(M.Use)"/>
      <NavigationProperty Name="_Owner" Type="M.Owner"><ReferentialConstraint Property="ObjectId" ReferencedProperty="ObjectId"/></NavigationProperty>
    </EntityType>
    <EntityType Name="Use"><Key><PropertyRef Name="ObjectId"/><PropertyRef Name="ProcessCode"/></Key>
      <Property Name="ObjectId" Type="Edm.String" Nullable="false"/>
      <Property Name="ProcessCode" Type="Edm.String" Nullable="false"/>
      <Property Name="Weight" Type="Edm.Int32"/>
    </EntityType>
    <EntityType Name="Owner"><Key><PropertyRef Name="ObjectId"/></Key>
      <Property Name="ObjectId" Type="Edm.String" Nullable="false"/>
      <NavigationProperty Name="_Teams" Type="Collection(M.Team)"/>
    </EntityType>
    <EntityType Name="Team"><Key><PropertyRef Name="ObjectId"/><PropertyRef Name="Team"/></Key>
      <Property Name="ObjectId" Type="Edm.String" Nullable="false"/>
      <Property Name="Team" Type="Edm.String" Nullable="false"/>
    </EntityType>
    <EntityContainer Name="C">
      <EntitySet Name="Objects" EntityType="M.Obj">
        <NavigationPropertyBinding Path="_ProcessUses" Target="Uses"/>
        <NavigationPropertyBinding Path="_Owner" Target="Owners"/>
      </EntitySet>
      <EntitySet Name="Uses" EntityType="M.Use"/>
      <EntitySet Name="Owners" EntityType="M.Owner"><NavigationPropertyBinding Path="_Teams" Target="Teams"/></EntitySet>
      <EntitySet Name="Teams" EntityType="M.Team"/>
    </EntityContainer>
  </Schema></edmx:DataServices>
</edmx:Edmx>`);

const T = 'M.Obj';
const typeOf = (p: string) => resolvePath(lambdaModel.entityTypes, T, p).property?.edmType;
const eq = (v: string, exclude?: boolean): Condition => ({ operator: 'EQ', values: [v], ...(exclude ? { exclude } : {}) });

describe('D73 condition paths of collection navigations (FE _getConditionPath)', () => {
  it('D73 marks every collection navigation segment with "*", others stay', () => {
    expect(conditionPath(lambdaModel.entityTypes, T, '_ProcessUses/ProcessCode')).toBe('_ProcessUses*/ProcessCode');
    expect(conditionPath(lambdaModel.entityTypes, T, '_ProcessUses*/ProcessCode')).toBe('_ProcessUses*/ProcessCode');
    expect(conditionPath(lambdaModel.entityTypes, T, '_Owner/_Teams/Team')).toBe('_Owner/_Teams*/Team');
    expect(conditionPath(lambdaModel.entityTypes, T, '_Owner/ObjectId')).toBe('_Owner/ObjectId');
    expect(conditionPath(lambdaModel.entityTypes, T, 'Name')).toBe('Name');
    expect(conditionPath(lambdaModel.entityTypes, T, '$editState')).toBe('$editState');
    expect(lambdaPath('_Owner/_Teams*/Team')).toEqual({ navigation: '_Owner/_Teams', rest: 'Team' });
    expect(lambdaPath('_Owner/Team')).toBeUndefined();
  });
  it('D73 resolvePath reads through the "*" marker', () => {
    expect(resolvePath(lambdaModel.entityTypes, T, '_ProcessUses*/ProcessCode').property?.name).toBe('ProcessCode');
    expect(typeOf('_ProcessUses*/Weight')).toBe('Edm.Int32');
  });
});

describe('D73 toFilter writes lambdas as the SAPUI5 1.154 V4 model', () => {
  it('D73 includes in one any(), or-combined, without parentheses inside', () => {
    expect(toFilter({ '_ProcessUses*/ProcessCode': [eq('P2P')] }, typeOf)).toBe("_ProcessUses/any(L1:L1/ProcessCode eq 'P2P')");
    expect(toFilter({ '_ProcessUses*/ProcessCode': [eq('P2P'), eq('P2M')] }, typeOf))
      .toBe("_ProcessUses/any(L1:L1/ProcessCode eq 'P2P' or L1/ProcessCode eq 'P2M')");
  });
  it('D73 excludes in one all(), and-combined; with includes: any() and all()', () => {
    expect(toFilter({ '_ProcessUses*/ProcessCode': [eq('O2C', true)] }, typeOf)).toBe("_ProcessUses/all(L1:not (L1/ProcessCode eq 'O2C'))");
    expect(toFilter({ '_ProcessUses*/ProcessCode': [eq('P2P'), eq('O2C', true), eq('P2M', true)] }, typeOf))
      .toBe("_ProcessUses/any(L1:L1/ProcessCode eq 'P2P') and _ProcessUses/all(L1:not (L1/ProcessCode eq 'O2C') and not (L1/ProcessCode eq 'P2M'))");
  });
  it('D73 every operator expands inside the lambda; other fields stay "and"', () => {
    const f = toFilter({
      Name: [eq('A'), eq('B')],
      '_ProcessUses*/ProcessCode': [{ operator: 'Contains', values: ['2'] }, { operator: 'StartsWith', values: ['O'] }],
      '_ProcessUses*/Weight': [{ operator: 'BT', values: [1, 5] }, { operator: 'GT', values: [9] }],
    }, typeOf);
    expect(f).toBe("(Name eq 'A' or Name eq 'B') and _ProcessUses/any(L1:contains(L1/ProcessCode,'2') or startswith(L1/ProcessCode,'O'))"
      + ' and _ProcessUses/any(L1:L1/Weight ge 1 and L1/Weight le 5 or L1/Weight gt 9)');
    expect(toFilter({ '_ProcessUses*/ProcessCode': [{ operator: 'Empty', values: [] }] }, typeOf))
      .toBe("_ProcessUses/any(L1:(L1/ProcessCode eq null or L1/ProcessCode eq ''))");
    expect(toFilter({ '_ProcessUses*/ProcessCode': [eq('p2p')] }, typeOf, { caseInsensitive: true }))
      .toBe("_ProcessUses/any(L1:tolower(L1/ProcessCode) eq tolower('p2p'))");
  });
  it('D73 a navigation before the collection stays in the navigation path of the lambda', () => {
    expect(toFilter({ '_Owner/_Teams*/Team': [eq('X')] }, typeOf)).toBe("_Owner/_Teams/any(L1:L1/Team eq 'X')");
  });
  it('D73 incomplete conditions write nothing', () => {
    expect(toFilter({ '_ProcessUses*/ProcessCode': [{ operator: 'EQ', values: [''] }] }, typeOf)).toBeUndefined();
  });
});

describe('D73 filterString maps SelectionFields paths to condition paths', () => {
  it('D73 the filter state may keep the annotation path "_ProcessUses/ProcessCode"', () => {
    const req = { filters: { '_ProcessUses/ProcessCode': [eq('P2P'), eq('P2M')], Name: [eq('A')] } } as Pick<QueryRequest, 'filters'>;
    expect(filterString(lambdaModel, T, req)).toBe("_ProcessUses/any(L1:L1/ProcessCode eq 'P2P' or L1/ProcessCode eq 'P2M') and Name eq 'A'");
  });
  it('D73 hidden filters (a view\'s selection variant) and anyOf use the same lambda', () => {
    const req = { filters: { '$hidden:_ProcessUses/ProcessCode': [eq('O2C', true)] }, anyOf: { '_ProcessUses/ProcessCode': [eq('P2P')], Name: [eq('A')] } } as Pick<QueryRequest, 'filters' | 'anyOf'>;
    expect(filterString(lambdaModel, T, req)).toBe("(_ProcessUses/any(L1:L1/ProcessCode eq 'P2P') or Name eq 'A') and (_ProcessUses/all(L1:not (L1/ProcessCode eq 'O2C')))");
  });
});

describe('D73 in memory: any target row (matchesAny, MemoryProvider)', () => {
  it('D73 includes: some value; excludes: no value', () => {
    expect(matchesAny(['P2P', 'O2C'], [eq('P2P')], 'Edm.String')).toBe(true);
    expect(matchesAny(['P2M'], [eq('P2P'), eq('O2C')], 'Edm.String')).toBe(false);
    expect(matchesAny(['P2P', 'O2C'], [eq('P2P'), eq('O2C', true)], 'Edm.String')).toBe(false);
    expect(matchesAny(['P2P'], [eq('O2C', true)], 'Edm.String')).toBe(true);
    expect(matchesAny([], [eq('O2C', true)], 'Edm.String')).toBe(true);
    expect(matchesAny([], [eq('P2P')], 'Edm.String')).toBe(false);
  });
  it('D73 MemoryProvider filters through the collection navigation, with either path form', async () => {
    const provider = new MemoryProvider({
      model: lambdaModel,
      data: {
        Objects: [{ ObjectId: 'A', Name: 'a' }, { ObjectId: 'B', Name: 'b' }, { ObjectId: 'C', Name: 'c' }],
        Uses: [{ ObjectId: 'A', ProcessCode: 'P2P' }, { ObjectId: 'A', ProcessCode: 'O2C' }, { ObjectId: 'B', ProcessCode: 'P2M' }],
        Owners: [], Teams: [],
      },
    });
    const ids = async (filters: QueryRequest['filters']) =>
      (await provider.query({ source: { entitySet: 'Objects' }, select: ['ObjectId'], expand: [], filters, orderBy: [{ path: 'ObjectId', descending: false }], skip: 0, top: 10, count: false })).rows.map((r) => r.ObjectId);
    expect(await ids({ '_ProcessUses/ProcessCode': [eq('P2P'), eq('P2M')] })).toEqual(['A', 'B']);
    expect(await ids({ '_ProcessUses*/ProcessCode': [eq('O2C', true)] })).toEqual(['B', 'C']);
    expect(await ids({ '_ProcessUses/ProcessCode': [{ operator: 'Contains', values: ['2'] }], Name: [eq('b')] })).toEqual(['B']);
  });
});
