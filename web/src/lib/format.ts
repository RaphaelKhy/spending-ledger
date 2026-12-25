// Figures: money always with cents and separators, a true minus, dates in words or ISO.
const MINUS = '−';
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const int = new Intl.NumberFormat('en-US');

/** 123456 cents → "$1,234.56"; negative values get a true minus unless `abs` */
export function money(cents: number, opts: { abs?: boolean; sign?: boolean } = {}): string {
  const v = Math.abs(cents) / 100;
  const s = usd.format(v);
  if (opts.abs) return s;
  if (cents < 0) return MINUS + s;
  if (opts.sign && cents > 0) return '+' + s;
  return s;
}
/** a change between two figures, always signed: "+$12.40", "−$3.00", "$0.00" */
export const delta = (cents: number) => (cents > 0 ? '+' : cents < 0 ? MINUS : '') + usd.format(Math.abs(cents) / 100);
/** whole dollars for chart ticks: "$2,000" */
export const dollars0 = (cents: number) => usd0.format(cents / 100);
export const count = (n: number) => int.format(n);
export const plural = (n: number, one: string, many = one + 's') => `${count(n)} ${n === 1 ? one : many}`;
export const pct = (x: number) => `${Math.round(x * 100)}%`;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const parts = (iso: string) => iso.split('-').map(Number);
/** "2026-10" → "October 2026" */
export const monthLong = (key: string) => { const [y, m] = parts(key); return `${MONTHS[m - 1]} ${y}`; };
/** "2026-10" → "Oct" */
export const monthShort = (key: string) => MONTHS[parts(key)[1] - 1].slice(0, 3);
/** "2026-10" → "October" */
export const monthName = (key: string) => MONTHS[parts(key)[1] - 1];
/** "2026-10-04" → "Oct 4" */
export const dayShort = (iso: string) => { const [, m, d] = parts(iso); return `${MONTHS[m - 1].slice(0, 3)} ${d}`; };
/** "2026-10-04" → "Oct 4, 2026" */
export const dayLong = (iso: string) => { const [y, m, d] = parts(iso); return `${MONTHS[m - 1].slice(0, 3)} ${d}, ${y}`; };
export const monthOf = (iso: string) => iso.slice(0, 7);

/** add whole months to a YYYY-MM-DD date, keeping the day where the month allows */
export function addMonths(iso: string, n: number): string {
  const [y, m, d] = parts(iso);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const dim = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, dim));
  return t.toISOString().slice(0, 10);
}
export const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
/** the month keys from `from` to `to` inclusive, "YYYY-MM" */
export function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let k = from; k <= to; k = addMonths(k + '-01', 1).slice(0, 7)) out.push(k);
  return out;
}
