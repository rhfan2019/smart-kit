/**
 * Column widths by content (web-app-template UI-016 ②): sap.m.table.Util.calcColumnWidth as the mdc table uses it
 * with FE's enableAutoColumnWidth. A date in Chinese is not cut off; a small number column is narrow; a long string
 * stops at 19rem.
 */
import { expect, it } from 'vitest';
import { calcColumnWidth, calcTypeWidth, measureText } from '../src/table/columnWidth';

const px = (rem: number) => rem * 16;

it('UI-016 a date column is as wide as a formatted date of the locale (plus padding)', () => {
  const zh = calcTypeWidth({ edmType: 'Edm.Date' }, 'zh-CN');
  expect(zh).toBeGreaterThanOrEqual(measureText('2023年10月26日'));
  const w = calcColumnWidth([zh], '有效期自');
  expect(w).toBeGreaterThan(px(measureText('2023年10月26日')));
});

it('UI-016 a small integer column is narrower than a date column; a long string stops at 19rem', () => {
  const int = calcColumnWidth([calcTypeWidth({ edmType: 'Edm.Int16' }, 'zh-CN')], '人员数');
  const date = calcColumnWidth([calcTypeWidth({ edmType: 'Edm.Date' }, 'zh-CN')], '有效期自');
  expect(int).toBeLessThan(date);
  expect(int).toBeLessThan(130);
  expect(calcColumnWidth([calcTypeWidth({ edmType: 'Edm.String', maxLength: 255 }, 'en')], 'Description')).toBe(Math.round((19 + 1.0625) * 16));
  expect(calcColumnWidth([calcTypeWidth({ edmType: 'Edm.String' }, 'en')], 'Name')).toBe(Math.round((19 + 1.0625) * 16));
});

it('UI-016 the header counts as far as the content allows, fully with widthIncludingColumnHeader', () => {
  const content = [calcTypeWidth({ edmType: 'Edm.String', maxLength: 3 }, 'en')];
  const truncated = calcColumnWidth(content, 'A very long column header text');
  const full = calcColumnWidth(content, 'A very long column header text', { truncateLabel: false });
  expect(full).toBeGreaterThan(truncated);
});

it('UI-016 a coded column shows its text: the text property counts (FE collectRelatedProperties), so its MaxLength sets the width', () => {
  // TextOnly status with a Name of MaxLength 40: about 15rem, as in FE; MaxLength 10 keeps it narrow
  const long = calcColumnWidth([calcTypeWidth({ edmType: 'Edm.String', maxLength: 40 }, 'zh-CN')], '状态');
  const short = calcColumnWidth([calcTypeWidth({ edmType: 'Edm.String', maxLength: 10 }, 'zh-CN')], '状态');
  expect(long).toBeGreaterThan(220);
  expect(short).toBeLessThan(120);
});
