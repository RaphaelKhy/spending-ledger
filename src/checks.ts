import { daysBetween, lastDayOfMonth } from './dates.ts';
import { normalizeDescription } from './enrich.ts';
import type { Ledger } from './ledger.ts';
import { formatCents } from './money.ts';
import { isCard, SPENDING_KINDS, type Transaction } from './types.ts';

export interface CheckSummary {
  markdown: string;
  problems: number;
  incompleteMonths: Set<string>;
  /** per incomplete month: tracked accounts whose files don't reach its end, and untracked accounts */
  incomplete: Map<string, { pending: string[]; untracked: string[] }>;
  /** per tracked account: the date its activity is known through (the end of its last file) */
  coveredThrough: Map<string, string>;
}

const money = (n: number | null): string => (n === null ? '—' : formatCents(n));

export function runChecks(l: Ledger): CheckSummary {
  const out: string[] = [];
  let problems = 0;
  const txns = l.enriched.txns;
  const tracked = [...l.accounts.values()].filter((a) => a.tracked);
  const stmtsByAccount = Map.groupBy(l.statements, (s) => s.accountId);
  for (const list of stmtsByAccount.values()) list.sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));

  out.push(`# Ledger checks`, '', `Built ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC from ${l.statements.length} files and ${txns.length} transactions.`, '');

  // ---- files that couldn't be read
  if (l.errors.length) {
    problems += l.errors.length;
    out.push(`## Files not read (${l.errors.length})`, '', ...l.errors.map((e) => `- ${e.accountId}/${e.file}: ${e.message}`), '');
  }

  // ---- balance
  const statusCount = { reconciled: 0, unreconciled: 0, unverified: 0 };
  for (const s of l.statements) statusCount[s.status]++;
  out.push('## Balance', '', `Files with a balance column: ${statusCount.reconciled} add up, ${statusCount.unreconciled} don't. Without one: ${statusCount.unverified}.`, '');
  for (const s of l.statements.filter((x) => x.status === 'unreconciled')) {
    problems++;
    out.push(`- **${s.statementId}**: off by ${money(s.diff)}${s.firstBadLine ? `; first wrong balance at ${s.firstBadLine}` : ''}`);
  }
  out.push('');

  // ---- gaps: the balance one file ends on is the one the next starts from
  out.push('## Gaps', '');
  const gapLines: string[] = [];
  for (const [accountId, list] of stmtsByAccount) {
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1]!, next = list[i]!;
      if (prev.closing === null || next.opening === null || prev.closing === next.opening) continue;
      if ((next.periodStart ?? '') <= prev.periodEnd) continue; // overlapping files
      problems++;
      gapLines.push(`- **${accountId}: ${prev.periodEnd} → ${next.periodStart}**: ended at ${money(prev.closing)}, continued from ${money(next.opening)} → about ${money(next.opening - prev.closing)} of activity is in no file`);
    }
  }
  out.push(...(gapLines.length ? gapLines : ['No gaps between files with balances.']), '');

  // ---- transfer pairing
  out.push('## Transfer pairing', '');
  const used = new Set<string>();
  const unpaired: Transaction[] = [];
  const bankPayments = txns.filter((t) => t.kind === 'card_payment' && !isCard(l.accounts.get(t.accountId)!.type));
  for (const p of bankPayments) {
    const target = p.counterpartyAccountId ? l.accounts.get(p.counterpartyAccountId) : undefined;
    if (target && !target.tracked) continue; // paying an untracked card: no pair expected
    const match = txns.find((c) => !used.has(c.txnId) && c.kind === 'card_payment' && c.amount === -p.amount
      && isCard(l.accounts.get(c.accountId)!.type) && (!target || c.accountId === target.id)
      && Math.abs(daysBetween(p.date, c.date)) <= 5);
    if (match) used.add(match.txnId); else unpaired.push(p);
  }
  const cardPayments = txns.filter((t) => t.kind === 'card_payment' && isCard(l.accounts.get(t.accountId)!.type));
  const cardUnpaired = cardPayments.filter((c) => !used.has(c.txnId));
  out.push(`${bankPayments.length - unpaired.length} of ${bankPayments.length} checking-side card payments paired. ${cardUnpaired.length} card-side payments have no checking-side match (paid from an untracked account, or a pairing miss).`, '');
  for (const p of unpaired.slice(0, 40)) out.push(`- unpaired checking payment: ${p.accountId} ${p.date} ${money(p.amount)} ${p.description}`);
  if (unpaired.length > 40) out.push(`- … and ${unpaired.length - 40} more`);
  out.push('');

  // ---- coverage
  const spend = txns.filter((t) => SPENDING_KINDS.has(t.kind) && !t.excluded);
  const total = spend.reduce((s, t) => s - t.amount, 0);
  // ATM cash sits in Other by design (what it was spent on is unknown), so it isn't a coverage gap
  const uncategorized = spend.filter((t) => t.category === 'Other' && t.kind !== 'cash_withdrawal');
  const other = uncategorized.reduce((s, t) => s - t.amount, 0);
  const pct = total ? (100 * (total - other)) / total : 100;
  if (pct < 95) problems++;
  out.push('## Coverage', '', `${pct.toFixed(1)}% of spending dollars are categorized (target 95%). ${money(other)} sits in Other (ATM cash not counted).`, '');
  const byDesc = new Map<string, { n: number; spend: number; example: string }>();
  for (const t of uncategorized) {
    const k = normalizeDescription(t.description);
    const e = byDesc.get(k) ?? { n: 0, spend: 0, example: t.description };
    e.n++; e.spend -= t.amount;
    byDesc.set(k, e);
  }
  const top = [...byDesc.entries()].sort((a, b) => b[1].spend - a[1].spend).slice(0, 30);
  if (top.length) {
    out.push('Top uncategorized descriptions (add aliases for these):', '', '| Normalized | Count | Spend | Example |', '| --- | --- | --- | --- |');
    for (const [k, e] of top) out.push(`| \`${k}\` | ${e.n} | ${money(e.spend)} | ${e.example} |`);
    out.push('');
  }

  // ---- orphaned edits
  const { orphans, reattached } = l.enriched.attach;
  out.push('## Orphaned edits', '', `${l.rules.overrides.length - orphans.length} of ${l.rules.overrides.length} overrides attached (${reattached} re-attached by account, amount and date).`, '');
  problems += orphans.length;
  for (const o of orphans) out.push(`- **orphaned**: ${o.accountId} ${o.date} ${money(o.amount)} "${o.excerpt}" (${o.txnId})`);
  out.push('');

  // ---- exclusions
  const excluded = txns.filter((t) => t.excluded);
  out.push('## Exclusions', '');
  if (!excluded.length) out.push('None.');
  for (const [month, list] of Map.groupBy(excluded, (t) => t.date.slice(0, 7))) {
    out.push(`- ${month}: ${list.length} excluded, ${money(-list.reduce((s, t) => s + t.amount, 0))}`);
  }
  out.push('');

  // ---- complete months
  // A month is complete when every account open in it is covered through its last day. "pending" =
  // a tracked account whose files stop before that; "untracked" = an account without files.
  const coveredThrough = new Map<string, string>();
  for (const a of tracked) {
    const last = stmtsByAccount.get(a.id)?.at(-1);
    if (!last) continue;
    coveredThrough.set(a.id, a.closed && last.periodEnd >= a.closed ? '9999-12-31' : last.periodEnd);
  }
  const incompleteMonths = new Set<string>();
  const incomplete = new Map<string, { pending: string[]; untracked: string[] }>();
  const months = [...new Set(txns.map((t) => t.date.slice(0, 7)))].sort();
  for (const m of months) {
    const end = lastDayOfMonth(m);
    const start = `${m}-01`;
    const why = { pending: [] as string[], untracked: [] as string[] };
    for (const a of l.accounts.values()) {
      const list = stmtsByAccount.get(a.id) ?? [];
      const opened = a.opened ?? (list[0]?.periodStart ?? list[0]?.periodEnd);
      if (a.closed && a.closed < start) continue;
      if (opened && opened > end) continue;
      if (!a.tracked) { if (a.opened || a.closed) why.untracked.push(a.id); continue; }
      if ((coveredThrough.get(a.id) ?? '') < end) why.pending.push(a.id);
    }
    if (why.pending.length || why.untracked.length) { incompleteMonths.add(m); incomplete.set(m, why); }
  }
  out.push('## Complete months', '', `${months.length - incompleteMonths.size} of ${months.length} months complete.`, '');
  for (const [m, why] of [...incomplete].slice(-24)) {
    out.push(`- ${m} incomplete: ${[...why.pending.map((x) => `${x} (no file reaches its end)`), ...why.untracked.map((x) => `${x} (untracked)`)].join(', ')}`);
  }
  out.push('');

  return { markdown: out.join('\n'), problems, incompleteMonths, incomplete, coveredThrough };
}
