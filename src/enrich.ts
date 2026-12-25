import { createHash } from 'node:crypto';
import { daysBetween } from './dates.ts';
import type { Alias, Override, Rules } from './rules.ts';
import { isCard, SPENDING_KINDS, type Account, type IsoDate, type Kind, type ParsedLine, type Transaction } from './types.ts';

// ---------------------------------------------------------------- description normalization

/** Wrappers banks and wallets put in front of the merchant name. Order matters (longest first). */
const WRAPPERS = [
  'recurring debit card purchase', 'recurring card purchase', 'debit card purchase', 'card purchase', 'purchase authorized on',
  'pos purchase', 'pos debit', 'visa purchase', 'checkcard', 'apple pay', 'google pay', 'googlepay',
  'sq *', 'sq*', 'tst*', 'tst *', 'paypal *', 'pp*', 'sp ', 'dd *',
];

/**
 * Lowercase, drop MM/DD dates (the row has its own), drop runs of 4+ digits
 * (store numbers, references), strip known wrappers, collapse spaces.
 */
export function normalizeDescription(raw: string): string {
  let s = ` ${raw.toLowerCase()} `;
  s = s.replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, ' ');
  s = s.replace(/\d{4,}/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const w of WRAPPERS) {
      if (s.startsWith(w)) { s = s.slice(w.length).trim(); changed = true; }
    }
  }
  return s.replace(/\s+/g, ' ').trim();
}

/** Longest alias whose pattern occurs in the normalized description, among those that apply. */
export function matchAlias(aliases: readonly Alias[], normalized: string, account: Account): Alias | null {
  const scope = isCard(account.type) ? 'card' : 'bank';
  let best: Alias | null = null;
  for (const a of aliases) {
    if (a.appliesTo !== 'any' && a.appliesTo !== scope) continue;
    if (!normalized.includes(a.pattern)) continue;
    if (!best || a.pattern.length > best.pattern.length) best = a;
  }
  return best;
}

function resolveCounterparty(spec: string | null, raw: string, accounts: ReadonlyMap<string, Account>): string | null {
  if (!spec) return null;
  const m = spec.match(/^by-last4:(.+)$/);
  if (!m) return spec;
  const digits = raw.match(/(\d{4})(?!.*\d{4})/)?.[1];
  const hit = [...accounts.values()].find((a) => a.institution === m[1] && a.last === digits);
  return hit?.id ?? null;
}

// ---------------------------------------------------------------- kind

/** How a bank prints money back for a debit-card purchase. */
const RETURN_RE = /^(?!.*\btax\b).*\b(return|refund|reversal)\b/i;

/** The kind implied by what the file says a row is and its sign, before any alias or override. */
export function defaultKind(account: Account, line: ParsedLine): Kind {
  const out = line.amount < 0;
  switch (line.section) {
    case 'payments': return out ? 'purchase' : 'card_payment';
    case 'fees': return out ? 'fee' : 'refund';
    case 'interest': return isCard(account.type) ? (out ? 'interest' : 'refund') : (out ? 'fee' : 'income');
    case 'cash_advances': return out ? 'cash_withdrawal' : 'refund';
    default:
      if (isCard(account.type)) return out ? 'purchase' : 'refund';
      // money leaving savings goes to your own accounts; money arriving is interest or a bonus
      if (account.type === 'savings') return out ? 'transfer' : 'income';
      // a debit-card return is money back for a purchase, not income
      if (!out && RETURN_RE.test(line.description)) return 'refund';
      return out ? 'purchase' : 'income';
  }
}

// ---------------------------------------------------------------- ids

/** t_ + 12 hex of SHA-256 over account, date, amount and occurrence. The description is left out on purpose. */
export function txnId(accountId: string, date: IsoDate, amount: number, occurrence: number): string {
  return `t_${createHash('sha256').update(`${accountId}|${date}|${amount}|${occurrence}`).digest('hex').slice(0, 12)}`;
}

// ---------------------------------------------------------------- overrides

export interface AttachResult { byTxn: Map<string, Override>; orphans: Override[]; reattached: number }

/** Attach each override by txn_id, else to the single transaction on its account with the same amount within 3 days. */
export function attachOverrides(overrides: readonly Override[], txns: readonly Transaction[]): AttachResult {
  const ids = new Map(txns.map((t) => [t.txnId, t]));
  const byTxn = new Map<string, Override>();
  const orphans: Override[] = [];
  let reattached = 0;
  for (const o of overrides) {
    if (ids.has(o.txnId)) { byTxn.set(o.txnId, o); continue; }
    const cands = txns.filter((t) => t.accountId === o.accountId && t.amount === o.amount && Math.abs(daysBetween(o.date, t.date)) <= 3 && !byTxn.has(t.txnId));
    if (cands.length === 1) { byTxn.set(cands[0]!.txnId, o); reattached++; } else orphans.push(o);
  }
  return { byTxn, orphans, reattached };
}

// ---------------------------------------------------------------- enrichment

/**
 * A withdrawal no rule explains, for exactly what one of your cards was paid within 5 days, is that payment.
 * So a card payment isn't counted as spending on top of the card's own purchases, whatever the bank calls it.
 * The card's side may be unexplained too (a credit that could be a refund): the pair explains both.
 * Left alone when more than one withdrawal fits.
 */
function matchCardPayments(txns: readonly Transaction[], unexplained: ReadonlySet<string>, accounts: ReadonlyMap<string, Account>): void {
  const onCard = (t: Transaction): boolean => isCard(accounts.get(t.accountId)!.type);
  const fits = (bank: Transaction, card: Transaction): boolean => bank.amount === -card.amount && Math.abs(daysBetween(bank.date, card.date)) <= 5;
  const named = txns.filter((t) => t.kind === 'card_payment' && !onCard(t));
  const candidates = txns.filter((t) => t.kind === 'purchase' && !onCard(t) && unexplained.has(t.txnId));
  // payments the card names first, so a mere credit can't take their withdrawal
  const paidTo = txns.filter((t) => onCard(t) && t.amount > 0 && (t.kind === 'card_payment' || (t.kind === 'refund' && unexplained.has(t.txnId))))
    .sort((a, b) => Number(b.kind === 'card_payment') - Number(a.kind === 'card_payment'));
  for (const paid of paidTo) {
    const at = named.findIndex((t) => fits(t, paid));
    if (at >= 0) { named.splice(at, 1); paid.kind = 'card_payment'; continue; }
    const [hit, ...others] = candidates.filter((t) => t.kind === 'purchase' && fits(t, paid));
    if (hit && !others.length) { hit.kind = paid.kind = 'card_payment'; hit.counterpartyAccountId = paid.accountId; }
  }
}

/** What the rules alone give a transaction, before any override (so an edit can tell when it's redundant). */
export interface Ruled { kind: Kind; category: string | null; excluded: boolean }

export interface EnrichedResult { txns: Transaction[]; tags: { txnId: string; tag: string }[]; attach: AttachResult; ruled: Map<string, Ruled> }

/** Fill merchant, kind, counterparty and category; apply overrides (yours always win). */
export function enrich(txns: Transaction[], accounts: ReadonlyMap<string, Account>, rules: Rules): EnrichedResult {
  const unexplained = new Set<string>();
  for (const t of txns) {
    const acct = accounts.get(t.accountId)!;
    const alias = matchAlias(rules.aliases, normalizeDescription(t.description), acct);
    t.merchantId = alias?.merchantId ?? null;
    // an alias kind (e.g. card_payment) wins over the default implied by section and sign
    t.kind = alias?.kind ?? defaultKind(acct, { ...t, postedDate: t.postedDate ?? undefined, runningBalance: t.runningBalance ?? undefined });
    t.counterpartyAccountId = resolveCounterparty(alias?.counterparty ?? null, t.description, accounts);
    t.excluded = alias?.excluded ?? false;
    if (!alias) unexplained.add(t.txnId);
  }
  matchCardPayments(txns, unexplained, accounts);
  const defaultCategory = (t: Transaction): string | null => !SPENDING_KINDS.has(t.kind) ? null
    : (t.merchantId ? rules.merchants.get(t.merchantId)?.defaultCategory ?? null : null) ?? 'Other';
  const ruled = new Map(txns.map((t) => [t.txnId, { kind: t.kind, category: defaultCategory(t), excluded: t.excluded }]));
  const attach = attachOverrides(rules.overrides, txns);
  const tags: { txnId: string; tag: string }[] = [];
  for (const t of txns) {
    const o = attach.byTxn.get(t.txnId);
    if (o?.merchantId) t.merchantId = o.merchantId;
    if (o?.kind) t.kind = o.kind;
    if (o?.note) t.note = o.note;
    if (o?.excluded !== null && o?.excluded !== undefined) t.excluded = o.excluded;
    for (const tag of o?.tags ?? []) tags.push({ txnId: t.txnId, tag });
    t.category = SPENDING_KINDS.has(t.kind) ? o?.category ?? defaultCategory(t) : null;
  }
  return { txns, tags, attach, ruled };
}
