/**
 * The dayjs locale the Mantine calendars of the date fields use (month names, weekdays): Chinese for "zh", else English.
 * Importing this module registers the Chinese locale with dayjs; without it a calendar of a Chinese page is English.
 */
// with the file extension: dayjs has no "exports" map, Node's ESM resolution needs the file (verify:pack)
import 'dayjs/locale/zh-cn.js';

export function calendarLocale(intlLocale: string): string {
  return intlLocale.toLowerCase().startsWith('zh') ? 'zh-cn' : 'en';
}
