import { cents, type Cents } from './types.ts';

/**
 * Parse an amount as statements print it into signed integer cents. Handles:
 * "1,234.56", "$1,234.56", "-$12.99", "- $12.99", "$ 1.42-", "(12.34)", "+$123.45", "−12.00" (U+2212),
 * "12.34 CR" (credit), "1,000". The sign returned is the sign as printed; callers flip it to the
 * ledger convention.
 */
export function parseMoney(raw: string): Cents {
  let s = raw.trim().replace(/−/g, '-').replace(/\s+/g, '');
  let negative = false;
  if (/CR$/i.test(s)) { negative = true; s = s.slice(0, -2); }
  if (s.startsWith('(') && s.endsWith(')')) { negative = true; s = s.slice(1, -1); }
  if (s.endsWith('-')) { negative = !negative; s = s.slice(0, -1); }
  if (s.startsWith('+')) s = s.slice(1);
  if (s.startsWith('-')) { negative = !negative; s = s.slice(1); }
  s = s.replace(/^\$/, '');
  if (s.startsWith('-')) { negative = !negative; s = s.slice(1); }
  s = s.replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new Error(`not an amount: ${JSON.stringify(raw)}`);
  const [whole, frac = ''] = s.split('.');
  const value = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return cents(negative ? -value : value);
}

export function formatCents(c: Cents | number): string {
  const n = Number(c);
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  return `${sign}$${Math.floor(abs / 100).toLocaleString('en-US')}.${String(abs % 100).padStart(2, '0')}`;
}
