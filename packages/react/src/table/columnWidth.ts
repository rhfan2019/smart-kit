/**
 * Column widths by content (FE `enableAutoColumnWidth`, default on desktop): sap.m.table.Util `calcTypeWidth`,
 * `calcHeaderWidth` and `calcColumnWidth` of SAPUI5 1.154, which the mdc table uses for its columns. The width of a
 * value comes from its type: the MaxLength of a string, a sample date or time in the locale's format, the largest
 * number the precision and scale allow; the header counts as far as the content allows (`truncateLabel`), or fully
 * with `widthIncludingColumnHeader`. Widths are in rem as in UI5 (base font size 16px).
 */
import { formatDate, formatDateTime, formatTime, formatValue, type PropertyModel } from '@rhfan2019/smart-kit-core';

const BASE = 16;
const FONT_SIZE = 0.875 * BASE;
const EPSILON = 0.05;

let context: CanvasRenderingContext2D | null | undefined;
/** Width of a text in rem (sap.m.table.Util.measureText); without a canvas (tests) an estimate per character. */
export function measureText(text: string, bold = false): number {
  if (context === undefined) {
    try {
      context = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    } catch {
      context = null;
    }
  }
  if (context) {
    const family = typeof document !== 'undefined' && document.body ? getComputedStyle(document.body).fontFamily : '';
    context.font = `${bold ? 'bold ' : ''}${FONT_SIZE}px ${family || 'Arial'}`;
    return context.measureText(text).width / BASE + EPSILON;
  }
  let w = 0;
  for (const ch of text) w += /[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(ch) ? 1 : /[0-9]/.test(ch) ? 0.56 : 0.6;
  return (w * FONT_SIZE) / BASE + EPSILON;
}

/** Digits of the numeric types (sap.m.table.Util mNumericLimits). */
const NUMERIC_LIMITS: Record<string, number> = { 'Edm.Byte': 3, 'Edm.SByte': 3, 'Edm.Int16': 5, 'Edm.Int32': 9, 'Edm.Int64': 12, 'Edm.Single': 6, 'Edm.Double': 13, 'Edm.Decimal': 15 };
// 2023-10-26 22:47:58.999 (sap.m.table.Util aDateParameters)
const SAMPLE = new Date(2023, 9, 26, 22, 47, 58, 999);

export interface TypeWidthSettings {
  maxWidth?: number;
  defaultWidth?: number;
  gap?: number;
}

/** sap.m.table.Util.calcTypeWidth for a property: its width in rem. */
export function calcTypeWidth(prop: Pick<PropertyModel, 'edmType' | 'maxLength' | 'precision' | 'scale'> & Partial<Pick<PropertyModel, 'isCurrency' | 'isDigitSequence'>>, locale: string, settings: TypeWidthSettings = {}, yesNo: [string, string] = ['Yes', 'No']): number {
  const max = settings.maxWidth ?? 19;
  const apply = (w: number) => Math.min(w + (settings.gap ?? 0), max);
  const type = prop.edmType;
  if (type === 'Edm.Boolean') return apply(Math.max(measureText(yesNo[0]), measureText(yesNo[1])));
  if (type === 'Edm.String' || type === 'Edm.Guid') {
    const maxLength = prop.maxLength ?? 0;
    if (!maxLength || maxLength * 0.25 > max) return max;
    const sample = measureText('A'.repeat(maxLength));
    if (maxLength < max || max < 10) return apply(sample);
    const w = (Math.log(sample - max * 0.16) / Math.log(max / 3)) * (max / 2) * Math.pow(max / 19, 1 / sample);
    return apply(Math.min(w, sample));
  }
  if (type === 'Edm.Date') return apply(measureText(formatDate(SAMPLE.toISOString().slice(0, 10), locale)));
  if (type === 'Edm.DateTimeOffset') return apply(measureText(formatDateTime(SAMPLE.toISOString(), locale)));
  if (type === 'Edm.TimeOfDay') return apply(measureText(formatTime('22:47:58', locale)));
  const limit = NUMERIC_LIMITS[type];
  if (limit) {
    const scale = typeof prop.scale === 'number' ? prop.scale : 0;
    const precision = Math.min(prop.precision ?? 20, limit);
    const sample = 2 * Math.pow(10, precision - scale - 1);
    return apply(measureText(formatValue(String(sample), { edmType: type, scale: prop.scale, isCurrency: Boolean(prop.isCurrency), isDigitSequence: Boolean(prop.isDigitSequence) }, { locale })));
  }
  return settings.defaultWidth ?? 8;
}

/** sap.m.table.Util.calcHeaderWidth: the header's share of the column width in rem. */
export function calcHeaderWidth(header: string, contentWidth: number, maxWidth = 19, minWidth = 2): number {
  if (contentWidth > maxWidth) return maxWidth;
  if (minWidth > header.length) return minWidth;
  if (!contentWidth) return measureText(header, true);
  const original = Math.min(measureText(header, true), maxWidth * 0.7);
  const content = Math.max(contentWidth, minWidth);
  const ratio = Math.max(1, 1 - Math.log(Math.max(content - 1.7, 0.2)) / Math.log(maxWidth * 0.5) + 1);
  const maxHeader = ratio * content;
  const diff = Math.max(0, original - maxHeader);
  return diff < 0.15 ? original : maxHeader + (diff * (1 - 1 / content)) / Math.E;
}

export interface ColumnWidthSettings {
  minWidth?: number;
  maxWidth?: number;
  /** false: the whole header counts (FE widthIncludingColumnHeader). @defaultValue true */
  truncateLabel?: boolean;
  /** Space for the sort / filter icon of a grid header (rem). */
  headerGap?: boolean;
  /** Values shown one under another (a field group): the widest counts, else they add up. */
  verticalArrangement?: boolean;
  /** A tree table's first column (expand button and indentation). */
  treeColumn?: boolean;
  gap?: number;
}

/** sap.m.table.Util.calcColumnWidth: the width of a column of these values in px (UI5 returns rem plus 1.0625rem padding). */
export function calcColumnWidth(widths: number[], header: string | undefined, settings: ColumnWidthSettings = {}): number {
  const minWidth = Math.max(1, settings.minWidth ?? 2);
  const maxWidth = Math.max(minWidth, settings.maxWidth ?? 19);
  let content = (settings.gap ?? 0) + (settings.treeColumn ? 3 : 0) + widths.reduce((sum, w) => (settings.verticalArrangement ? Math.max(sum, w) : sum + w + (sum && 0.5)), 0);
  let headerWidth = 0;
  if (header) headerWidth = calcHeaderWidth(header, settings.truncateLabel === false ? 0 : content, maxWidth, minWidth) + (settings.headerGap ? (8 + 14) / BASE : 0);
  content = Math.min(Math.max(minWidth, content, headerWidth), maxWidth);
  return Math.round((Math.ceil(content * 100) / 100 + 1.0625) * BASE);
}
