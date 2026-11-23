/**
 * Dynamic expressions of annotations (CSDL `$Eq`, `$Ne`, `$Gt`, `$Ge`, `$Lt`, `$Le`, `$Not`, `$And`, `$Or`, `$If`,
 * `$Path`, `$Null` and constants) as Fiori elements turns them into binding expressions (sap.fe.core
 * helpers/BindingToolkit getExpressionFromAnnotation) and evaluates them per row: e.g. UI.Hidden "hide when empty"
 * `<Eq><Path>X</Path><Null/></Eq>`.
 */
import type { Row } from '../query/request';
import type { ExpressionModel } from './types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the converter output is a dynamic object graph
type Any = Record<string, any>;

const BINARY = new Set(['Eq', 'Ne', 'Gt', 'Ge', 'Lt', 'Le']);
const OPS = new Set([...BINARY, 'Not', 'And', 'Or', 'If']);
const join = (prefix: string, path: string) => (prefix ? `${prefix}/${path}` : path);

/**
 * A dynamic expression as parsed by @sap-ux/annotation-converter (`{ type: 'Eq', $Eq: [...] }`, `{ type: 'Path', Path }`,
 * constants as primitives or wrapper objects, `<Null/>` as null) as an {@link ExpressionModel}, its paths relative to
 * `prefix`. Undefined for a plain path, a constant, or an expression with an unsupported part (e.g. `$Apply`).
 */
export function parseExpression(v: unknown, prefix = ''): ExpressionModel | undefined {
  if (!v || typeof v !== 'object' || !OPS.has((v as Any).type)) return undefined;
  const out = operand(v, prefix);
  return out && 'op' in out ? out : undefined;
}

function operand(v: unknown, prefix: string): ExpressionModel | undefined {
  if (v === null || v === undefined) return { value: null };
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return { value: v };
  if (v instanceof String || v instanceof Number || v instanceof Boolean) return { value: v.valueOf() };
  if (typeof v !== 'object') return undefined;
  const o = v as Any;
  if (o.type === 'Path' || o.type === 'PropertyPath') {
    const path = o.path ?? o.Path ?? o.value ?? o[`$${o.type}`];
    return typeof path === 'string' ? { path: join(prefix, path) } : undefined;
  }
  if (o.type === 'Null') return { value: null };
  if (o.type === 'Bool') return { value: String(o.Bool ?? o.value) === 'true' };
  if (o.type === 'String' || o.type === 'Int' || o.type === 'Decimal' || o.type === 'EnumMember') {
    const c = o[o.type] ?? o.value;
    return o.type === 'Int' || o.type === 'Decimal' ? { value: Number(c) } : { value: String(c) };
  }
  // Decimal constants arrive as { isDecimal, valueOf }
  if ((typeof o.isDecimal === 'function' ? o.isDecimal() : o.isDecimal) === true) return { value: Number(o.valueOf()) };
  if (!OPS.has(o.type)) return undefined;
  const raw = o[`$${o.type}`];
  const list: unknown[] = Array.isArray(raw) ? raw : [raw];
  const operands = list.map((x) => operand(x, prefix));
  if (operands.some((x) => !x)) return undefined;
  if (BINARY.has(o.type) && operands.length !== 2) return undefined;
  if (o.type === 'Not' && operands.length !== 1) return undefined;
  if (o.type === 'If' && operands.length !== 2 && operands.length !== 3) return undefined;
  return { op: o.type, operands: operands as ExpressionModel[] };
}

const read = (row: Row | undefined, path: string): unknown => {
  let cur: unknown = row;
  for (const seg of path.split('/')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = (cur as Row)[seg];
  }
  return cur;
};

/** Numbers that arrive as strings (Edm.Decimal, Edm.Int64) compare as numbers with number constants. */
const comparable = (a: unknown, b: unknown): [unknown, unknown] => {
  const num = (x: unknown, other: unknown) => (typeof other === 'number' && typeof x === 'string' && x.trim() !== '' && !Number.isNaN(Number(x)) ? Number(x) : x);
  return [num(a, b), num(b, a)];
};
const truthy = (v: unknown) => v === true || v === 'true';

/**
 * The value of an expression for a row, as the binding expression of Fiori elements evaluates it: `===` / `!==` for
 * Eq / Ne (a value missing in the row counts as null), the comparison operators of JavaScript, `!`, `&&`, `||`, `? :`.
 */
export function evaluateExpression(expr: ExpressionModel, row: Row | undefined): unknown {
  if ('path' in expr) return read(row, expr.path);
  if ('value' in expr) return expr.value;
  const [a, b, c] = expr.operands;
  const val = (x: ExpressionModel | undefined) => (x ? evaluateExpression(x, row) : undefined);
  switch (expr.op) {
    case 'Not': return !truthy(val(a));
    case 'And': return expr.operands.every((x) => truthy(val(x)));
    case 'Or': return expr.operands.some((x) => truthy(val(x)));
    case 'If': return truthy(val(a)) ? val(b) : val(c);
    default: {
      let [l, r] = comparable(val(a), val(b));
      if (l === undefined) l = null;
      if (r === undefined) r = null;
      switch (expr.op) {
        case 'Eq': return l === r;
        case 'Ne': return l !== r;
        case 'Gt': return (l as number) > (r as number);
        case 'Ge': return (l as number) >= (r as number);
        case 'Lt': return (l as number) < (r as number);
        case 'Le': return (l as number) <= (r as number);
      }
    }
  }
  return undefined;
}

/** The property paths an expression reads (for $select). */
export function expressionPaths(expr: ExpressionModel | undefined): string[] {
  if (!expr || 'value' in expr) return [];
  if ('path' in expr) return [expr.path];
  return [...new Set(expr.operands.flatMap(expressionPaths))];
}

/** The expression with `fn` applied to each of its paths (a navigation prefix, a binding parameter removed). */
export function mapExpressionPaths(expr: ExpressionModel, fn: (path: string) => string): ExpressionModel {
  if ('value' in expr) return expr;
  if ('path' in expr) return { path: fn(expr.path) };
  return { op: expr.op, operands: expr.operands.map((x) => mapExpressionPaths(x, fn)) };
}

/** Something hidden per row: UI.Hidden as a path (`hidden` / `hiddenPath`) or as an expression (`hiddenExpression`). */
export interface HiddenRef {
  /** A path (fields, facets, actions) or a constant (properties: statically hidden). */
  hidden?: string | boolean;
  /** UI.Hidden of a property as a path. */
  hiddenPath?: string;
  hiddenExpression?: ExpressionModel;
}

/**
 * Whether a field, facet, action or property is hidden for a row (FE UIFormatters isVisible: `visible` bound to the
 * negated UI.Hidden): its path is true, or its expression evaluates to true.
 */
export function isHiddenFor(x: HiddenRef | undefined, row: Row | undefined): boolean {
  if (!x) return false;
  if (x.hidden === true) return true;
  if (typeof x.hidden === 'string' && x.hidden && truthy(read(row, x.hidden))) return true;
  if (x.hiddenPath && truthy(read(row, x.hiddenPath))) return true;
  return Boolean(x.hiddenExpression && truthy(evaluateExpression(x.hiddenExpression, row)));
}

/** The paths UI.Hidden reads (FE binds `visible` to them, so they are selected). */
export function hiddenPaths(x: HiddenRef | undefined): string[] {
  if (!x) return [];
  return [...new Set([
    ...(typeof x.hidden === 'string' && x.hidden ? [x.hidden] : []),
    ...(x.hiddenPath ? [x.hiddenPath] : []),
    ...expressionPaths(x.hiddenExpression),
  ])];
}
