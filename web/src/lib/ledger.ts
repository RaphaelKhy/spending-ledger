// Sums over resolved transactions. Spending counts only categories that count as spending, so card
// payments never inflate a total; refunds count, as negatives, in the category they came back to.
import type { Card } from '../data/types';
import type { Tx } from './store';
import { monthOf } from './format';

export const counts = (t: Tx) => t.category.countsAsSpending;

/** `notCounted`: how many rows don't count as spending, by category id */
export interface Totals { spent: number; charges: number; refunds: number; notCounted: Map<string, number>; count: number }

export function totals(txs: Tx[]): Totals {
  const out: Totals = { spent: 0, charges: 0, refunds: 0, notCounted: new Map(), count: txs.length };
  for (const t of txs) {
    if (!counts(t)) { out.notCounted.set(t.category.id, (out.notCounted.get(t.category.id) ?? 0) + 1); continue; }
    if (t.amount >= 0) out.charges += t.amount; else out.refunds += t.amount;
  }
  out.spent = out.charges + out.refunds;
  return out;
}

/** What credit cards received in payments. Each payment is counted once, from the card's side: the bank
 *  account it came from shows the same payment going out, and payments from untracked accounts show only here. */
export function paidToCards(txs: Tx[], cardById: ReadonlyMap<string, Card>): number {
  let out = 0;
  for (const t of txs) if (t.category.id === 'payment' && cardById.get(t.cardId)?.kind !== 'bank') out -= t.amount;
  return out;
}

/** spending per month key */
export function byMonth(txs: Tx[], months: string[]): Map<string, number> {
  const out = new Map(months.map((m) => [m, 0]));
  for (const t of txs) if (counts(t)) { const k = monthOf(t.date); if (out.has(k)) out.set(k, out.get(k)! + t.amount); }
  return out;
}

/** spending per key (category id, card id, tag id…) */
export function sumBy(txs: Tx[], key: (t: Tx) => string | string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of txs) {
    if (!counts(t)) continue;
    for (const k of ([] as string[]).concat(key(t))) out.set(k, (out.get(k) ?? 0) + t.amount);
  }
  return out;
}

export const inMonth = (txs: Tx[], month: string) => txs.filter((t) => t.date.startsWith(month));
