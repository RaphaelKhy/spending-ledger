// Finds charges that repeat, from the transactions alone, so it works the same on the real ledger.
//
// The method is the one Actual Budget and Sure (the Maybe Finance fork) use, extended for price changes:
//
// 1. A merchant's charges are clustered by amount: a charge joins a cluster when it is within 7.5% of
//    the cluster's average (the average, not the last charge, so slow drift can't merge different
//    prices). One-off charges at another price fall into clusters of their own instead of breaking the
//    series, and two plans at one merchant stay apart.
// 2. Clusters that follow each other in time are chained into one series when the next one starts about
//    one period after the last one ended (and holds for two charges or more): a price change.
// 3. A series repeats when its charges come on a steady rhythm (weekly, monthly or yearly: at least
//    three charges, and three in four gaps within a few days of the rhythm). Two charges a year apart
//    count as yearly, and so does a single charge whose statement line says it is an annual renewal or
//    fee, since twelve months of rows can hold only one of those.
import type { Tx } from './store';
import { addDays, addMonths, daysBetween } from './format';
import { counts } from './ledger';

export type Cadence = 'weekly' | 'monthly' | 'yearly';
export interface PriceChange { from: number; to: number; date: string }
export interface Recurring {
  /** unique across results (a merchant can have two series, e.g. two plans) */
  id: string;
  merchant: string;
  cadence: Cadence;
  /** oldest first */
  charges: Tx[];
  last: Tx;
  /** the latest price, cents */
  amount: number;
  /** cost per month and per year at the latest price, cents (each rounded on its own) */
  monthly: number;
  yearly: number;
  next: string;
  active: boolean;
  /** the latest price change, and every one */
  change: PriceChange | null;
  changes: PriceChange[];
}

const RHYTHM: Record<Cadence, { days: number; slack: number; stopAfter: number }> = {
  weekly: { days: 7, slack: 2, stopAfter: 21 },
  monthly: { days: 30.44, slack: 4, stopAfter: 50 },
  yearly: { days: 365, slack: 20, stopAfter: 420 },
};
const CADENCES: Cadence[] = ['weekly', 'monthly', 'yearly'];
const ANNUAL = /\b(ANNUAL|YEARLY|RENEWAL|MEMBERSHIP FEE)\b/i;
/** how far a charge may be from its cluster's average and still be the same price */
const SAME_PRICE = 0.075;

const byDate = (a: Tx, b: Tx) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

function cadenceOf(dates: string[]): Cadence | null {
  const gaps = dates.slice(1).map((d, i) => daysBetween(dates[i], d));
  for (const c of CADENCES) {
    const { days, slack } = RHYTHM[c];
    const fit = gaps.filter((g) => Math.abs(g - days) <= slack).length;
    if (gaps.length && fit / gaps.length >= 0.75) return c;
  }
  return null;
}

/** the cadence a gap between two charges fits, if any */
const gapFits = (days: number): Cadence | null => CADENCES.find((c) => Math.abs(days - RHYTHM[c].days) <= RHYTHM[c].slack) ?? null;

/** step 1: clusters of about the same price, each oldest first */
export function priceClusters(charges: Tx[]): Tx[][] {
  const out: { sum: number; list: Tx[] }[] = [];
  for (const t of [...charges].sort((a, b) => a.amount - b.amount)) {
    const c = out[out.length - 1];
    if (c && Math.abs(t.amount - c.sum / c.list.length) <= (c.sum / c.list.length) * SAME_PRICE) { c.sum += t.amount; c.list.push(t); }
    else out.push({ sum: t.amount, list: [t] });
  }
  return out.map((c) => c.list.sort(byDate));
}

/** step 2: clusters chained into series where one price follows another a period later */
function chains(clusters: Tx[][]): Tx[][] {
  const out: Tx[][] = [];
  for (const c of [...clusters].sort((a, b) => byDate(a[0], b[0]))) {
    let best: Tx[] | null = null, bestOff = Infinity;
    if (c.length >= 2) {
      for (const s of out) {
        const end = s[s.length - 1], gap = daysBetween(end.date, c[0].date);
        if (gap <= 0) continue;
        const fit = gapFits(gap);
        if (!fit) continue;
        const off = Math.abs(gap - RHYTHM[fit].days);
        if (off < bestOff) { best = s; bestOff = off; }
      }
    }
    if (best) best.push(...c); else out.push([...c]);
  }
  return out;
}

/** a price change: the price moved by more than a few cents (or 1%) and the next charge kept it */
function priceChanges(charges: Tx[]): PriceChange[] {
  const moved = (a: number, b: number) => Math.abs(a - b) > Math.max(5, Math.abs(a) * 0.01);
  const out: PriceChange[] = [];
  let price = charges[0].amount;
  charges.forEach((t, i) => {
    if (i === 0 || !moved(price, t.amount)) return;
    const next = charges[i + 1];
    if (next && moved(t.amount, next.amount)) return; // a one-off, not a new price
    out.push({ from: price, to: t.amount, date: t.date });
    price = t.amount;
  });
  return out;
}

/** the rhythm of a run of charges; `whole` says the run is every charge from the merchant */
function rhythm(charges: Tx[], whole: boolean): Cadence | null {
  if (charges.length >= 3) {
    const c = cadenceOf(charges.map((t) => t.date));
    // three charges a week apart happen by chance (a coffee run); a weekly bill shows five
    return c === 'weekly' && charges.length < 5 ? null : c;
  }
  // two charges, or one annual fee, only when that is all the merchant ever charged: a price
  // cluster of two out of many is a coincidence
  if (!whole) return null;
  if (charges.length === 2 && cadenceOf(charges.map((t) => t.date)) === 'yearly') return 'yearly';
  if (charges.length === 1 && ANNUAL.test(charges[0].description)) return 'yearly';
  return null;
}

/** two series take turns rather than run side by side (no two charges within half a period) */
function interleave(a: Tx[], b: Tx[], c: Cadence): boolean {
  const half = RHYTHM[c].days / 2;
  return a.every((x) => b.every((y) => Math.abs(daysBetween(x.date, y.date)) >= half));
}

/** steps 1–3 for one merchant; series of the same rhythm that take turns (a discount for a few
 *  months, a plan switched and back) are one subscription */
function series(list: Tx[]): { charges: Tx[]; cadence: Cadence }[] {
  const found: { charges: Tx[]; cadence: Cadence }[] = [];
  for (const charges of chains(priceClusters(list))) {
    const cadence = rhythm(charges, charges.length === list.length);
    if (cadence) found.push({ charges, cadence });
  }
  for (let merged = true; merged;) {
    merged = false;
    outer: for (let i = 0; i < found.length; i++) for (let j = i + 1; j < found.length; j++) {
      const a = found[i], b = found[j];
      if (a.cadence !== b.cadence || !interleave(a.charges, b.charges, a.cadence)) continue;
      const charges = [...a.charges, ...b.charges].sort(byDate);
      if (cadenceOf(charges.map((t) => t.date)) !== a.cadence) continue;
      found.splice(j, 1);
      found[i] = { charges, cadence: a.cadence };
      merged = true;
      break outer;
    }
  }
  return found;
}

/** `coveredThrough` is a card's last statement date: a series stops only once its own card's
 *  statements run past its rhythm, not because another card's statement closed later */
export function findRecurring(txs: Tx[], through: string, coveredThrough: (cardId: string) => string = () => through): Recurring[] {
  const groups = new Map<string, Tx[]>();
  for (const t of txs) {
    if (t.amount <= 0 || !counts(t)) continue;
    const g = groups.get(t.merchant);
    if (g) g.push(t); else groups.set(t.merchant, [t]);
  }
  const out: Recurring[] = [];
  for (const [merchant, list] of groups) {
    for (const { charges, cadence } of series(list)) {
      const last = charges[charges.length - 1];
      const amount = last.amount;
      const monthly = cadence === 'monthly' ? amount : cadence === 'yearly' ? Math.round(amount / 12) : Math.round((amount * 52) / 12);
      const yearly = cadence === 'monthly' ? amount * 12 : cadence === 'yearly' ? amount : amount * 52;
      const next = cadence === 'weekly' ? addDays(last.date, 7) : addMonths(last.date, cadence === 'monthly' ? 1 : 12);
      const changes = priceChanges(charges);
      out.push({ id: `${merchant}|${charges[0].id}`, merchant, cadence, charges, last, amount, monthly, yearly, next, active: daysBetween(last.date, coveredThrough(last.cardId)) <= RHYTHM[cadence].stopAfter, change: changes.at(-1) ?? null, changes });
    }
  }
  return out.sort((a, b) => b.yearly - a.yearly || a.merchant.localeCompare(b.merchant));
}

export interface Due { r: Recurring; /** dated on or before the latest statement, but its card's statements haven't reached it */ expected: boolean }

/** What bills next: every active charge its card's statements haven't reached yet, up to 30 days
 *  after the latest statement. Cards close on different days, so a charge expected Nov 1 on a card
 *  covered through Oct 25 is still to come even when another card's statement closed Nov 5. */
export function dueSoon(all: Recurring[], through: string, coveredThrough: (cardId: string) => string): { list: Due[]; end: string; total: number } {
  const end = addDays(through, 30);
  const list = all
    .filter((r) => r.active && r.next > coveredThrough(r.last.cardId) && r.next <= end)
    .sort((a, b) => (a.next < b.next ? -1 : a.next > b.next ? 1 : 0))
    .map((r) => ({ r, expected: r.next <= through }));
  return { list, end, total: list.reduce((s, d) => s + d.r.amount, 0) };
}
