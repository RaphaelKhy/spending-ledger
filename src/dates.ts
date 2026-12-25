import type { IsoDate } from './types.ts';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function iso(y: number, m: number, d: number): IsoDate {
  if (m < 1 || m > 12 || d < 1 || d > 31) throw new Error(`bad date ${y}-${m}-${d}`);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export type DateOrder = 'mdy' | 'dmy';

/** "1/31/2025", "31.01.25": two numbers, then the year */
const NUMERIC = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/;
const withoutTime = (s: string): string => s.trim().replace(/[T\s]+\d{1,2}:\d{2}.*$/, '');

/** Whether the day or the month comes first, from the dates where only one reading works; month first when none tells. */
export function dateOrder(dates: readonly string[]): DateOrder {
  const pairs = dates.map((d) => withoutTime(d).match(NUMERIC)).filter((m) => m !== null);
  const dmy = pairs.some((m) => Number(m[1]) > 12), mdy = pairs.some((m) => Number(m[2]) > 12);
  if (dmy && mdy) throw new Error('some dates put the day first and some the month');
  return dmy ? 'dmy' : 'mdy';
}

/** "2025-01-31", "20250131", "1/31/2025", "01/31/25", "Jan 31, 2025", "31 Jan 2025", each with or without a time */
export function parseDate(raw: string, order: DateOrder = 'mdy'): IsoDate {
  const s = withoutTime(raw);
  const month = (name: string): number => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
  let m = s.match(/^(\d{4})[/.-]?(\d{2})[/.-]?(\d{2})$/);
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = s.match(NUMERIC);
  if (m) {
    const [a, b, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return order === 'dmy' ? iso(y < 100 ? 2000 + y : y, b, a) : iso(y < 100 ? 2000 + y : y, a, b);
  }
  m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/);
  if (m) return iso(Number(m[3]), month(m[1]!), Number(m[2]));
  m = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3,9})\.?[\s-](\d{4})$/);
  if (m) return iso(Number(m[3]), month(m[2]!), Number(m[1]));
  throw new Error(`"${raw}" is not a date this can read`);
}

export function addDays(d: IsoDate, n: number): IsoDate {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

export function daysBetween(a: IsoDate, b: IsoDate): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
}

export function lastDayOfMonth(ym: string): IsoDate {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
