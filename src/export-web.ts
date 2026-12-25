import { runChecks, type CheckSummary } from './checks.ts';
import type { Ledger } from './ledger.ts';
import { SPENDING_KINDS, isCard, type Transaction } from './types.ts';

// Export the ledger in the shape the web frontend renders (web/src/data/types.ts `Dataset`).
// Differences it bridges:
//  - sign: the frontend uses positive = a charge, the ledger negative = money left you
//  - categories: the ledger's categories.csv, plus fixed non-spending buckets
//  - exclusions: the frontend has no such flag, so excluded rows go to an "Excluded" bucket that doesn't count

type Hue = 'blue' | 'teal' | 'green' | 'olive' | 'amber' | 'orange' | 'red' | 'pink' | 'brown' | 'slate';
export const HUES: readonly Hue[] = ['blue', 'teal', 'green', 'olive', 'amber', 'orange', 'red', 'pink', 'brown', 'slate'];
const hue = (v: string | null, fallback: Hue): Hue => (HUES as readonly string[]).includes(v ?? '') ? v as Hue : fallback;

/** The web app's id for a category (from its name) — also used by web-edits.ts to find it again. */
export const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** The web app's fixed, non-spending buckets (web category id → what it means in the ledger). */
export const SYSTEM_CATEGORIES = ['uncategorized', 'payment', 'transfer', 'cashback', 'excluded'] as const;

/** card colours until you pick your own in Settings, in the order of accounts.csv */
const ART = ['#31456a', '#c8644a', '#e0b84f', '#3f8f73', '#7a5c99', '#4f8fb0', '#9a6b4f', '#5b6770'];

/** dark ink on a light card, white on a dark one (WCAG relative luminance) */
export function inkFor(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! > 0.4 ? '#17232d' : '#ffffff';
}

/** The merchant name the web app shows (its "merchant" is also the key of "apply to all from this merchant"). */
export const webMerchant = (l: Ledger, t: Transaction): string => (t.merchantId ? l.rules.merchants.get(t.merchantId)?.name ?? t.merchantId : t.description);

/** The web category id a transaction lands in. */
export function webCategoryId(t: Transaction): string {
  if (t.excluded) return 'excluded';
  if (t.kind === 'card_payment') return 'payment';
  if (t.kind === 'cashback') return 'cashback';
  if (!SPENDING_KINDS.has(t.kind)) return 'transfer';
  return !t.category || t.category === 'Other' ? 'uncategorized' : slug(t.category);
}

export function exportWebDataset(l: Ledger, checks: CheckSummary = runChecks(l)): unknown {
  const spendingAccounts = [...l.accounts.values()].filter((a) => a.tracked && a.type !== 'savings');
  const cards = spendingAccounts.map((a, i) => {
    const defaultArt = ART[i % ART.length]!;
    const art = l.rules.cardColors.get(a.id) ?? defaultArt;
    return { id: a.id, name: `${a.institution} ${a.product}`, short: a.product, issuer: a.institution, last4: a.last, art, artInk: inkFor(art), defaultArt, kind: isCard(a.type) ? 'card' : 'bank' };
  });
  const categories = [
    ...l.rules.categories.filter((c) => c.name !== 'Other').map((c) => ({ id: slug(c.name), name: c.name, emoji: c.emoji ?? '•', color: hue(c.color, 'slate'), countsAsSpending: true })),
    { id: 'uncategorized', name: 'Uncategorized', emoji: '📥', color: 'slate', countsAsSpending: true, locked: 'uncategorized' },
    { id: 'payment', name: 'Card payment', emoji: '💳', color: 'slate', countsAsSpending: false, locked: 'payment' },
    // built in ('system'): deleting one would drop its rows into Uncategorized, which counts as spending
    { id: 'transfer', name: 'Transfers and income', emoji: '🔁', color: 'slate', countsAsSpending: false, locked: 'system' },
    { id: 'cashback', name: 'Cash back', emoji: '💵', color: 'green', countsAsSpending: false, locked: 'system' },
    { id: 'excluded', name: 'Excluded', emoji: '🙈', color: 'slate', countsAsSpending: false, locked: 'system' },
  ];
  const tags = l.rules.tags.map((t, i) => ({ id: t.tag, name: t.label, color: hue(t.color, HUES[i % HUES.length]!) }));
  const tagsByTxn = Map.groupBy(l.enriched.tags, (x) => x.txnId);
  const accountIds = new Set(cards.map((c) => c.id));
  // the app reads rows oldest first (its first row sets the first month)
  const rows = l.enriched.txns.filter((t) => accountIds.has(t.accountId))
    .sort((a, b) => a.date.localeCompare(b.date) || a.accountId.localeCompare(b.accountId) || a.locator.localeCompare(b.locator));
  const transactions = rows.map((t) => ({
    id: t.txnId, date: t.date, merchant: webMerchant(l, t), description: t.description,
    amount: -t.amount, cardId: t.accountId, categoryId: webCategoryId(t),
    tagIds: (tagsByTxn.get(t.txnId) ?? []).map((x) => x.tag),
    ...(t.note ? { note: t.note } : {}),
  }));
  const through = l.statements.map((s) => s.periodEnd).sort().at(-1) ?? '';
  // how far each account's activity is known: files end on different days, so `through`, the latest, overstates most
  const coverage = Object.fromEntries([...checks.coveredThrough].filter(([id]) => accountIds.has(id)).map(([id, d]) => [id, d > through ? through : d]));
  const label = (id: string): string => { const a = l.accounts.get(id)!; return `${a.institution} ${a.product}`; };
  // only months still waiting on a tracked account's file; untracked accounts aren't shown in the app
  const incomplete = Object.fromEntries([...checks.incomplete].filter(([, w]) => w.pending.length).map(([m, w]) => [m, { pending: w.pending.map(label) }]));
  return { cards, categories, tags, transactions, through, coverage, incomplete };
}
