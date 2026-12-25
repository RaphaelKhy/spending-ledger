#!/usr/bin/env node
// Spending Ledger command line: `bin/spending <command>` (or `node src/cli.ts <command>`).

import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACCOUNTS, account as findAccount, initAccounts } from './accounts.ts';
import { runChecks } from './checks.ts';
import { exportWebDataset } from './export-web.ts';
import { buildLedger, LEDGER_FILE, openLedger } from './ledger.ts';
import { CHECKS_FILE, writeOutputs } from './outputs.ts';
import { formatCents } from './money.ts';
import { upsertOverride, type TxnContext } from './overrides.ts';
import { importAccount } from './import.ts';
import { reconcile } from './reconcile.ts';
import { ACCOUNTS_FILE, DATA_DIR, RULES_DIR } from './paths.ts';
import { initRules, loadRules } from './rules.ts';
import { LEDGER_DIR, skippedFiles } from './sources.ts';
import { KINDS, type Kind } from './types.ts';

const [cmd, ...args] = process.argv.slice(2);
const flag = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const positional = (): string[] => args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1]!.startsWith('--')));

function usage(): never {
  console.log(`spending — personal spending ledger

  init                            create your data folder: starter rules, an empty account list
  rebuild                         read every CSV file, write ledger.sqlite and checks.md
  summary [--year YYYY]           monthly spending by group (* = incomplete month)
  find <text> [--month YYYY-MM]   search transactions (shows ids for the editing commands)
  note <txn|search> <text>        attach a note
  tag <tag> <txn|search>...       add a tag (define it in tags.csv first)
  untag <tag> <txn|search>...     remove a tag
  exclude <txn|search>...         hide from all totals (stays listed)
  include <txn|search>...         undo exclude
  categorize <category> <txn|search>...
  kind <kind> <txn|search>...     e.g. kind reimbursement t_ab12cd34ef56
  tag-suggest <tag> <first-day> <last-day>   list a trip's transactions to tag
  export-web [--out file]         write the frontend Dataset JSON
  read <account|all> [--lines]    show how each CSV file is read, without saving
  accounts                        list accounts

Your rules and accounts: ${DATA_DIR}
Editing commands write rules/overrides.csv there; run \`spending rebuild\` afterwards.`);
  process.exit(1);
}

// ------------------------------------------------------------------ read (how the files are understood)
function readCmd(): void {
  const id = positional()[0];
  if (!id) usage();
  for (const acct of id === 'all' ? ACCOUNTS.filter((a) => a.tracked) : [findAccount(id)]) {
    for (const f of importAccount(acct)) {
      const s = f.statement;
      if (!s) { console.log(`${acct.id}/${f.name}  NOT READ: ${f.error}`); process.exitCode = 1; continue; }
      const r = reconcile(s);
      const balance = r.status === 'unverified' ? '' : r.status === 'reconciled' ? '  balances add up' : `  BALANCES OFF by ${formatCents(r.diff ?? 0)}${r.firstBadLine ? `, first at ${r.firstBadLine}` : ''}`;
      if (r.status === 'unreconciled') process.exitCode = 1;
      console.log(`${acct.id}/${f.name}  ${s.periodStart ?? '—'} to ${s.periodEnd}  ${s.lines.length} rows  ${inAndOut(s.lines)}${balance}`);
      if (args.includes('--lines')) for (const l of s.lines) console.log(`    ${l.date}  ${formatCents(l.amount).padStart(11)}  ${l.description}  [${l.locator}]`);
    }
  }
}

// ------------------------------------------------------------------ rebuild
const inAndOut = (rows: readonly { amount: number }[]): string => {
  const sum = (sign: number): string => formatCents(Math.abs(rows.filter((r) => Math.sign(r.amount) === sign).reduce((n, r) => n + r.amount, 0)));
  return `${sum(-1)} out, ${sum(1)} in`;
};
const firstFew = (lines: readonly string[]): void => {
  for (const l of lines.slice(0, 5)) console.log(`  ${l}`);
  if (lines.length > 5) console.log(`  … and ${lines.length - 5} more`);
};
const count = (n: number, what: string): string => `${n.toLocaleString('en-US')} ${what}${n === 1 ? '' : 's'}`;

function rebuildCmd(): void {
  const ledger = buildLedger();
  const { checks } = writeOutputs(ledger);
  const { txns } = ledger.enriched;
  console.log(`${count(ledger.statements.length, 'file')}, ${count(txns.length, 'transaction')}${ledger.repeats ? ` (${count(ledger.repeats, 'row')} found in more than one file, counted once)` : ''}`);
  // out and in per account: a card whose purchases were read backwards shows here at a glance
  for (const a of ACCOUNTS.filter((x) => x.tracked)) console.log(`  ${a.id}: ${inAndOut(txns.filter((t) => t.accountId === a.id))}`);
  if (ledger.errors.length) {
    console.log(`\nnot read: ${count(ledger.errors.length, 'file')}`);
    firstFew(ledger.errors.map((e) => `${e.accountId}/${e.file}: ${e.message}`));
  }
  const skipped = ACCOUNTS.flatMap(skippedFiles);
  if (skipped.length) {
    console.log(`\nskipped ${count(skipped.length, 'file')}: only CSV files are read, so download these as CSV`);
    firstFew(skipped);
  }
  console.log(`\nledger: ${LEDGER_FILE}\nchecks: ${CHECKS_FILE} (${count(checks.problems, 'problem')})`);
}

// ------------------------------------------------------------------ queries
interface Row { txn_id: string; account_id: string; date: string; amount_cents: number; description_raw: string; kind: string; category: string | null; note: string | null; excluded: number }

function requireLedger(): ReturnType<typeof openLedger> {
  if (!existsSync(LEDGER_FILE)) { console.error('no ledger yet: run `spending rebuild` first'); process.exit(1); }
  return openLedger();
}

function search(text: string, month?: string): Row[] {
  const db = requireLedger();
  if (/^t_[0-9a-f]{12}$/.test(text)) return db.prepare('SELECT * FROM transactions WHERE txn_id = ?').all(text) as unknown as Row[];
  const like = `%${text.toLowerCase()}%`;
  const sql = `SELECT * FROM transactions WHERE lower(description_raw) LIKE ? ${month ? 'AND substr(date,1,7) = ?' : ''} ORDER BY date DESC LIMIT 200`;
  return (month ? db.prepare(sql).all(like, month) : db.prepare(sql).all(like)) as unknown as Row[];
}

const show = (r: Row): string =>
  `${r.txn_id}  ${r.date}  ${formatCents(r.amount_cents).padStart(11)}  ${r.kind.padEnd(13)} ${(r.category ?? '').padEnd(24)} ${r.account_id.padEnd(24)} ${r.description_raw}${r.excluded ? '  [excluded]' : ''}${r.note ? `  — ${r.note}` : ''}`;

/** Resolve each target (an id, or a search that must match exactly one transaction). */
function resolveTargets(targets: string[]): TxnContext[] {
  if (!targets.length) usage();
  return targets.map((q) => {
    const hits = search(q);
    if (hits.length !== 1) {
      console.error(`"${q}" matches ${hits.length} transactions; use an id from:`);
      for (const h of hits.slice(0, 20)) console.error(`  ${show(h)}`);
      process.exit(1);
    }
    const h = hits[0]!;
    return { txnId: h.txn_id, accountId: h.account_id, date: h.date, amount: h.amount_cents, description: h.description_raw };
  });
}

function summaryCmd(): void {
  const db = requireLedger();
  const year = flag('--year');
  const checks = runChecks(buildLedgerCached());
  const rows = db.prepare(`SELECT month, budget_group, SUM(spend_cents) AS s FROM spending WHERE spend_cents != 0 ${year ? 'AND month LIKE ?' : ''} GROUP BY month, budget_group ORDER BY month`)
    .all(...(year ? [`${year}-%`] : [])) as { month: string; budget_group: string; s: number }[];
  const byMonth = Map.groupBy(rows, (r) => r.month);
  console.log(`${'month'.padEnd(9)} ${'Essentials'.padStart(12)} ${'Lifestyle'.padStart(12)} ${'Total'.padStart(12)}`);
  for (const [m, list] of byMonth) {
    const get = (g: string): number => list.find((r) => r.budget_group === g)?.s ?? 0;
    const e = get('Essentials'), l = get('Lifestyle');
    console.log(`${m}${checks.incompleteMonths.has(m) ? '*' : ' '}  ${formatCents(e).padStart(12)} ${formatCents(l).padStart(12)} ${formatCents(e + l).padStart(12)}`);
  }
  console.log('\n* incomplete: an account has no file covering the whole month (see checks.md)');
}

let cachedLedger: ReturnType<typeof buildLedger> | undefined;
const buildLedgerCached = (): ReturnType<typeof buildLedger> => (cachedLedger ??= buildLedger());

// ------------------------------------------------------------------ dispatch
const pos = positional();
switch (cmd) {
  case 'read': readCmd(); break;
  case 'rebuild': rebuildCmd(); break;
  case 'summary': summaryCmd(); break;
  case 'accounts':
    for (const a of ACCOUNTS) console.log(`${a.id.padEnd(26)} ${a.tracked ? 'tracked  ' : 'untracked'} ${a.type.padEnd(12)} ${a.institution} ${a.product}`);
    break;
  case 'find': {
    if (!pos[0]) usage();
    for (const r of search(pos[0], flag('--month'))) console.log(show(r));
    break;
  }
  case 'note': {
    const [q, ...words] = pos;
    if (!q || !words.length) usage();
    for (const t of resolveTargets([q])) upsertOverride(t, (row) => { row.note = words.join(' '); });
    console.log('note saved to overrides.csv — run `spending rebuild`');
    break;
  }
  case 'tag': case 'untag': {
    const [tag, ...qs] = pos;
    if (!tag) usage();
    if (!loadRules().tags.some((t) => t.tag === tag)) { console.error(`unknown tag "${tag}": add it to ${join(RULES_DIR, 'tags.csv')}`); process.exit(1); }
    for (const t of resolveTargets(qs)) {
      upsertOverride(t, (row) => {
        const set = new Set(row.tags.split(';').map((s) => s.trim()).filter(Boolean));
        if (cmd === 'tag') set.add(tag); else set.delete(tag);
        row.tags = [...set].join(';');
      });
    }
    console.log(`${cmd === 'tag' ? 'tagged' : 'untagged'} ${qs.length} — run \`spending rebuild\``);
    break;
  }
  case 'exclude': case 'include': {
    for (const t of resolveTargets(pos)) upsertOverride(t, (row) => { row.excluded = cmd === 'exclude' ? 'true' : 'false'; });
    console.log(`${cmd}d ${pos.length} — run \`spending rebuild\``);
    break;
  }
  case 'categorize': {
    const [category, ...qs] = pos;
    if (!category || !loadRules().categories.some((c) => c.name === category)) { console.error(`unknown category "${category ?? ''}" (see ${join(RULES_DIR, 'categories.csv')})`); process.exit(1); }
    for (const t of resolveTargets(qs)) upsertOverride(t, (row) => { row.category = category; });
    console.log(`categorized ${qs.length} — run \`spending rebuild\``);
    break;
  }
  case 'kind': {
    const [kind, ...qs] = pos;
    if (!kind || !KINDS.includes(kind as Kind)) { console.error(`kind must be one of: ${KINDS.join(', ')}`); process.exit(1); }
    for (const t of resolveTargets(qs)) upsertOverride(t, (row) => { row.kind = kind; });
    console.log(`set kind on ${qs.length} — run \`spending rebuild\``);
    break;
  }
  case 'tag-suggest': {
    const [tag, from, to] = pos;
    if (!tag || !from || !to) usage();
    const db = requireLedger();
    const rows = db.prepare(`SELECT * FROM spending WHERE date BETWEEN ? AND ? AND spend_cents != 0 ORDER BY date`).all(from, to) as unknown as Row[];
    console.log(`${rows.length} spending transactions ${from} → ${to}. Tag the ones that belong:\n  bin/spending tag ${tag} <id> <id> ...\n`);
    for (const r of rows) console.log(show(r));
    break;
  }
  case 'export-web': {
    const out = flag('--out') ?? join(LEDGER_DIR, 'web-dataset.json');
    writeFileSync(out, JSON.stringify(exportWebDataset(buildLedgerCached()), null, 1));
    console.log(`wrote ${out}`);
    break;
  }
  case 'init':
    console.log(initAccounts() ? `created ${ACCOUNTS_FILE}: add a row for each account (README.md explains the columns)` : `${ACCOUNTS_FILE} already exists; left as it is`);
    console.log(initRules() ? `created ${RULES_DIR} from the starter rules` : `${RULES_DIR} already exists; left as it is`);
    break;
  default: usage();
}
