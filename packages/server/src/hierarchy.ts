// Recursive hierarchies (Aggregation.RecursiveHierarchy + Hierarchy.RecursiveHierarchy; web-app-template #16): the
// `$apply` a tree table sends, `[ancestors($root/Set,Q,Node,filter(…)/search(…),keep start)/][orderby(…)/]
// com.sap.vocabularies.Hierarchy.v1.TopLevels(HierarchyNodes=…,HierarchyQualifier='Q',NodeProperty='Node',Levels=n,
// ExpandLevels=[…])`. The service reads the nodes of the entity set (scope, authorization and $expand as for any read),
// keeps the matching ones with their ancestors, and returns the visible nodes in tree order with DrillState,
// DistanceFromRoot, LimitedDescendantCount, Matched and MatchedDescendantCount filled in — the same result as the
// in-memory provider of smart-kit-core (docs/26 §3.10).
import type { RecursiveHierarchyModel } from '@rhfan2019/smart-kit-core';
import { badRequest } from './errors';
import { splitTopLevel } from './parser/url';

type Row = Record<string, unknown>;

export interface TopLevelsRequest {
  qualifier: string;
  nodeProperty: string;
  /** Levels shown from the roots; undefined: all. */
  levels?: number;
  /** Single nodes expanded (`levels` > 0, null: all levels) or collapsed (0). */
  expandLevels: { nodeId: string; levels: number | null }[];
  /** `$filter` / `$search` options of ancestors(): the nodes that match (undefined: no restriction). */
  limit?: string;
  /** `$orderby` option of orderby(): the order of siblings. */
  orderBy?: string;
  /** The query without `$apply` (`$select`, `$expand`, `$count`, `$skip`, `$top`). */
  rest: string;
}

const TOP_LEVELS = 'com.sap.vocabularies.Hierarchy.v1.TopLevels';

/** The TopLevels request of a query string, or undefined when its `$apply` is no hierarchy request. */
export function topLevelsOf(query: string): TopLevelsRequest | undefined {
  const pairs = query.split('&');
  const at = pairs.findIndex((p) => /^(\$|%24)apply=/i.test(p));
  if (at < 0) return undefined;
  let apply: string;
  try {
    apply = decodeURIComponent(pairs[at]!.slice(pairs[at]!.indexOf('=') + 1));
  } catch {
    throw badRequest('InvalidSyntax', '$apply is not correctly percent-encoded.');
  }
  if (!apply.includes(TOP_LEVELS)) return undefined;
  const rest = pairs.filter((_, i) => i !== at).join('&');
  const out: TopLevelsRequest = { qualifier: '', nodeProperty: '', expandLevels: [], rest };
  for (const step of splitTopLevel(apply, '/').map((s) => s.trim())) {
    const open = step.indexOf('(');
    const name = open < 0 ? step : step.slice(0, open);
    const inner = open < 0 ? '' : step.slice(open + 1, step.lastIndexOf(')'));
    if (name === 'ancestors') {
      // ancestors($root/Set,Qualifier,NodeProperty,<transformations>,keep start)
      const args = splitTopLevel(inner, ',').map((s) => s.trim());
      const limit: string[] = [];
      for (const t of splitTopLevel(args[3] ?? '', '/').map((s) => s.trim())) {
        const m = /^(filter|search)\((.*)\)$/s.exec(t);
        if (!m) throw badRequest('InvalidQuery', `ancestors(): only filter() and search() are supported, not "${t}".`);
        limit.push(`$${m[1]}=${encodeURIComponent(m[2]!)}`);
      }
      if (limit.length) out.limit = limit.join('&');
    } else if (name === 'orderby') out.orderBy = inner;
    else if (name === TOP_LEVELS) {
      // ExpandLevels is JSON (commas inside brackets): taken out before the parameters are split
      let params = inner;
      const e = /ExpandLevels\s*=\s*\[/.exec(params);
      if (e) {
        const start = e.index + e[0].length - 1;
        let depth = 0;
        let end = start;
        for (; end < params.length; end++) {
          if (params[end] === '[') depth++;
          else if (params[end] === ']' && --depth === 0) break;
        }
        let list: { NodeID?: unknown; Levels?: unknown }[];
        try {
          list = JSON.parse(params.slice(start, end + 1));
        } catch {
          throw badRequest('InvalidQuery', 'TopLevels: ExpandLevels is not a JSON array.');
        }
        out.expandLevels = list.map((x) => ({ nodeId: String(x.NodeID), levels: x.Levels === null || x.Levels === undefined ? null : Number(x.Levels) }));
        params = params.slice(0, e.index) + params.slice(end + 1);
      }
      for (const p of splitTopLevel(params, ',').map((s) => s.trim()).filter(Boolean)) {
        const eq = p.indexOf('=');
        const key = p.slice(0, eq).trim();
        const value = p.slice(eq + 1).trim().replace(/^'(.*)'$/s, '$1');
        if (key === 'HierarchyQualifier') out.qualifier = value;
        else if (key === 'NodeProperty') out.nodeProperty = value;
        else if (key === 'Levels') out.levels = Number(value);
      }
    } else throw badRequest('InvalidQuery', `$apply with TopLevels: "${name}" is not supported.`);
  }
  if (!out.qualifier || !out.nodeProperty) throw badRequest('InvalidQuery', 'TopLevels needs HierarchyQualifier and NodeProperty.');
  return out;
}

/** The properties the service computes (not stored): left out of the read, filled in per node. */
export function computedProperties(def: RecursiveHierarchyModel): string[] {
  return [def.drillState, def.distanceFromRoot, def.limitedDescendantCount, def.matched, def.matchedDescendantCount].filter((x): x is string => Boolean(x));
}

/**
 * The visible nodes in tree order: `nodes` are all nodes (siblings in the requested order), `matching` the ids of the
 * nodes ancestors() keeps (undefined: all); a node is shown with its ancestors, down to `levels` and the
 * `expandLevels` of single nodes.
 */
export function topLevels(def: RecursiveHierarchyModel, parentProperty: string, nodes: Row[], matching: Set<string> | undefined, req: Pick<TopLevelsRequest, 'nodeProperty' | 'levels' | 'expandLevels'>): Row[] {
  const idOf = (r: Row) => String(r[req.nodeProperty] ?? '');
  const parentOf = (r: Row) => {
    const v = r[parentProperty];
    return v === null || v === undefined || v === '' ? undefined : String(v);
  };
  const byId = new Map(nodes.map((r) => [idOf(r), r]));
  // the limited hierarchy: the matching nodes and all their ancestors
  let limited: Set<string>;
  if (matching) {
    limited = new Set();
    for (const m of matching) {
      let id: string | undefined = m;
      while (id !== undefined && !limited.has(id) && byId.has(id)) {
        limited.add(id);
        id = parentOf(byId.get(id)!);
      }
    }
  } else limited = new Set(byId.keys());
  const children = new Map<string, Row[]>();
  const roots: Row[] = [];
  for (const r of nodes) {
    if (!limited.has(idOf(r))) continue;
    const parent = parentOf(r);
    if (parent !== undefined && limited.has(parent)) (children.get(parent) ?? children.set(parent, []).get(parent)!).push(r);
    else roots.push(r);
  }
  const matchedBelow = new Map<string, number>();
  const countMatched = (r: Row): number => {
    let n = 0;
    for (const k of children.get(idOf(r)) ?? []) n += (matching?.has(idOf(k)) ? 1 : 0) + countMatched(k);
    matchedBelow.set(idOf(r), n);
    return n;
  };
  if (matching && def.matchedDescendantCount) roots.forEach(countMatched);
  const expand = new Map(req.expandLevels.map((e) => [e.nodeId, e.levels]));
  const out: Row[] = [];
  const visit = (r: Row, depth: number, levels: number): number => {
    const id = idOf(r);
    if (expand.has(id)) {
      const n = expand.get(id);
      levels = n === null ? Infinity : n === 0 ? 1 : Math.max(levels, n! + 1);
    }
    const row: Row = { ...r };
    out.push(row);
    const kids = children.get(id) ?? [];
    let shown = 0;
    if (levels > 1) for (const k of kids) shown += 1 + visit(k, depth + 1, levels - 1);
    if (def.drillState) row[def.drillState] = !kids.length ? 'leaf' : levels > 1 ? 'expanded' : 'collapsed';
    if (def.distanceFromRoot) row[def.distanceFromRoot] = depth;
    if (def.limitedDescendantCount) row[def.limitedDescendantCount] = shown;
    if (def.matched && matching) row[def.matched] = matching.has(id);
    if (def.matchedDescendantCount && matching) row[def.matchedDescendantCount] = matchedBelow.get(id) ?? 0;
    return shown;
  };
  for (const r of roots) visit(r, 0, req.levels ?? Infinity);
  return out;
}
