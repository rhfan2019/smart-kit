// TopLevels of a recursive hierarchy (web-app-template #16): the server parses the $apply smart-kit-core sends and
// builds the same visible nodes as smart-kit-core's in-memory provider (docs/26 §3.10).
import { buildModel, hierarchyOf, MemoryProvider, toQueryString, type QueryRequest, type Row } from '@rhfan2019/smart-kit-core';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { topLevels, topLevelsOf } from '../src/hierarchy';

const xml = readFileSync(join(import.meta.dirname, '../../../apps/mock/Csdl/purchasing.template.xml'), 'utf8').replace(/\{\{label:([^}]+)\}\}/g, '$1');
const model = buildModel(xml);
const def = hierarchyOf(model, 'Purchasing.CostCenter', 'CostCenterHierarchy')!;
// 1000 ─ 1100 ─ 1110, 1120 (Berlin) ; 1000 ─ 1200 ; 2000 ─ 2100 (Berlin)
const node = (id: string, parent: string | null, city = 'Hamburg'): Row => ({ CostCenter: id, CostCenterName: `CC ${id}`, ParentCostCenter: parent, CompanyCode: '1000', City: city, Budget: '1', Currency: 'EUR' });
const rows = [node('2000', null), node('1000', null), node('1100', '1000'), node('1120', '1100', 'Berlin'), node('1110', '1100'), node('1200', '1000'), node('2100', '2000', 'Berlin')];
const memory = new MemoryProvider({ model, data: { CostCenters: rows } });
const select = ['CostCenter', 'CostCenterName', 'ParentCostCenter', 'DrillState', 'DistanceFromRoot', 'LimitedDescendantCount', 'Matched', 'MatchedDescendantCount'];
const sorted = [...rows].sort((a, b) => String(a.CostCenter).localeCompare(String(b.CostCenter)));

async function both(req: Partial<QueryRequest> & Pick<QueryRequest, 'hierarchy'>) {
  const full = { source: { entitySet: 'CostCenters' }, select, expand: [], orderBy: [{ path: 'CostCenter', descending: false }], ...req } as QueryRequest;
  const expected = (await memory.query(full)).rows.map((r) => ({ ...r }));
  const tree = topLevelsOf(toQueryString(model, full))!;
  // the nodes ancestors() keeps: the service reads them with the filter / search of the request
  const matching = tree.limit ? new Set((await memory.query({ ...full, hierarchy: undefined, select: ['CostCenter'] })).rows.map((r) => String(r.CostCenter))) : undefined;
  const actual = topLevels(def, def.parentProperty!, sorted, matching, tree).map((r) => Object.fromEntries(select.filter((k) => k in r || k in (expected[0] ?? {})).map((k) => [k, r[k]])));
  return { expected: expected.map((r) => Object.fromEntries(select.filter((k) => k in r).map((k) => [k, r[k]]))), actual: actual.map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined))), tree };
}

describe('TopLevels on the server', () => {
  it('parses the request smart-kit-core sends', async () => {
    const { tree } = await both({ hierarchy: { qualifier: 'CostCenterHierarchy', nodeProperty: 'CostCenter', levels: 1, expandLevels: [{ nodeId: '1000', levels: 1 }, { nodeId: '1100', levels: null }] } });
    expect(tree).toMatchObject({ qualifier: 'CostCenterHierarchy', nodeProperty: 'CostCenter', levels: 1, orderBy: 'CostCenter', expandLevels: [{ nodeId: '1000', levels: 1 }, { nodeId: '1100', levels: null }] });
  });

  it('the roots, one level expanded, single nodes expanded: as the in-memory provider', async () => {
    for (const hierarchy of [
      { qualifier: 'CostCenterHierarchy', nodeProperty: 'CostCenter', levels: 1 },
      { qualifier: 'CostCenterHierarchy', nodeProperty: 'CostCenter', levels: 2 },
      { qualifier: 'CostCenterHierarchy', nodeProperty: 'CostCenter', levels: 1, expandLevels: [{ nodeId: '1000', levels: 1 }] },
      { qualifier: 'CostCenterHierarchy', nodeProperty: 'CostCenter', levels: 2, expandLevels: [{ nodeId: '1000', levels: 0 }, { nodeId: '2000', levels: null }] },
      { qualifier: 'CostCenterHierarchy', nodeProperty: 'CostCenter' },
    ]) {
      const { expected, actual } = await both({ hierarchy });
      expect(actual).toEqual(expected);
    }
  });

  it('a filter keeps the matching nodes with their ancestors and marks them', async () => {
    const { expected, actual, tree } = await both({ hierarchy: { qualifier: 'CostCenterHierarchy', nodeProperty: 'CostCenter' }, filters: { City: [{ operator: 'EQ', values: ['Berlin'] }] } });
    expect(tree.limit).toMatch(/^\$filter=/);
    expect(actual.map((r) => r.CostCenter)).toEqual(['1000', '1100', '1120', '2000', '2100']);
    expect(actual.find((r) => r.CostCenter === '1120')).toMatchObject({ Matched: true, DrillState: 'leaf' });
    expect(actual.find((r) => r.CostCenter === '1000')).toMatchObject({ Matched: false, MatchedDescendantCount: 1 });
    // the in-memory provider fills Matched only; the order and drill states agree
    expect(actual.map((r) => [r.CostCenter, r.DrillState, r.DistanceFromRoot, r.Matched])).toEqual(expected.map((r) => [r.CostCenter, r.DrillState, r.DistanceFromRoot, r.Matched]));
  });

  it('a $apply without TopLevels is left to the planner', () => {
    expect(topLevelsOf('$apply=groupby((City))&$count=true')).toBeUndefined();
    expect(topLevelsOf('$top=3')).toBeUndefined();
  });
});
