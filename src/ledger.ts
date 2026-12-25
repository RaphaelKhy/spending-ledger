import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { ACCOUNTS } from './accounts.ts';
import { ACCOUNTS_FILE } from './paths.ts';
import { enrich, txnId, type EnrichedResult } from './enrich.ts';
import { importAccount, withoutRepeats } from './import.ts';
import { reconcile } from './reconcile.ts';
import { loadRules, type Rules } from './rules.ts';
import { LEDGER_DIR } from './sources.ts';
import { isCard, type Account, type StatementRow, type Transaction } from './types.ts';
import { daysBetween } from './dates.ts';

export const LEDGER_FILE = join(LEDGER_DIR, 'ledger.sqlite');
const SCHEMA = fileURLToPath(new URL('../schema/schema.sql', import.meta.url));

export interface ParseError { accountId: string; file: string; message: string }

export interface Ledger {
  accounts: Map<string, Account>;
  statements: StatementRow[];
  enriched: EnrichedResult;
  rules: Rules;
  errors: ParseError[];
  repeats: number;
}

/** What the CSV files alone give: no rules applied yet. */
export interface Parsed { statements: StatementRow[]; txns: Transaction[]; errors: ParseError[]; /** rows left out because another file had them */ repeats: number }

/** Read every tracked account's files, check balances, assign ids, enrich. Pure: writes nothing. */
export function buildLedger(rules = loadRules()): Ledger {
  return deriveLedger(parseStatements(), rules);
}

/**
 * Apply rules to parsed statements. Fast, and works on copies, so a long-running process (the web
 * app's edit server) can parse once and derive again after every edit.
 */
export function deriveLedger(parsed: Parsed, rules = loadRules()): Ledger {
  const accounts = new Map(ACCOUNTS.map((a) => [a.id, a]));
  const statements = parsed.statements.map((s) => ({ ...s }));
  const txns = parsed.txns.map((t) => ({ ...t }));
  const enriched = enrich(txns, accounts, rules);
  attributePayments(enriched.txns, accounts);
  return { accounts, statements, enriched, rules, errors: parsed.errors, repeats: parsed.repeats };
}

/** Read every tracked account's files, count overlapping rows once, and assign transaction ids. */
export function parseStatements(): Parsed {
  if (!ACCOUNTS.length) throw new Error(`No accounts yet. List yours in ${ACCOUNTS_FILE} (README.md explains the columns; \`bin/spending init\` creates the file).`);
  const statements: StatementRow[] = [];
  const txns: Transaction[] = [];
  const errors: ParseError[] = [];
  let repeats = 0;

  for (const acct of ACCOUNTS) {
    const read = importAccount(acct);
    for (const f of read) if (f.error) errors.push({ accountId: acct.id, file: f.name, message: f.error });
    const files = read.flatMap((f) => (f.statement ? [{ ...f, statement: f.statement }] : []))
      .sort((a, b) => a.statement.periodEnd.localeCompare(b.statement.periodEnd) || a.name.localeCompare(b.name));
    const fresh = withoutRepeats(files.map((f) => f.statement.lines));
    const occurrences = new Map<string, number>();
    files.forEach(({ name, path, statement: s }, i) => {
      const statementId = `${acct.id}/${name}`;
      statements.push({
        statementId, accountId: acct.id, periodStart: s.periodStart, periodEnd: s.periodEnd,
        opening: s.opening, closing: s.closing, sourceFile: path, ...reconcile(s),
      });
      repeats += s.lines.length - fresh[i]!.length;
      for (const line of fresh[i]!) {
        const key = `${line.date}|${line.amount}`;
        const n = occurrences.get(key) ?? 0;
        occurrences.set(key, n + 1);
        txns.push({
          txnId: txnId(acct.id, line.date, line.amount, n),
          accountId: acct.id,
          statementId,
          date: line.date,
          postedDate: line.postedDate ?? null,
          amount: line.amount,
          description: line.description,
          section: line.section,
          runningBalance: line.runningBalance ?? null,
          locator: line.locator,
          merchantId: null,
          kind: 'purchase',
          counterpartyAccountId: null,
          category: null,
          note: null,
          excluded: false,
        });
      }
    });
  }
  return { statements, txns, errors, repeats };
}

/** A card payment on the bank's side rarely names the card: it is the card that got the same amount within 5 days. */
function attributePayments(txns: Transaction[], accounts: ReadonlyMap<string, Account>): void {
  const payments = txns.filter((t) => t.kind === 'card_payment');
  const cardSide = payments.filter((t) => isCard(accounts.get(t.accountId)!.type));
  for (const p of payments) {
    if (p.counterpartyAccountId || isCard(accounts.get(p.accountId)!.type)) continue;
    const hit = cardSide.find((c) => c.amount === -p.amount && Math.abs(daysBetween(p.date, c.date)) <= 5);
    if (hit) p.counterpartyAccountId = hit.accountId;
  }
}

/** Write the ledger to a fresh SQLite file (the old one is deleted). */
export function writeLedger(l: Ledger, file = LEDGER_FILE): void {
  mkdirSync(LEDGER_DIR, { recursive: true });
  rmSync(file, { force: true });
  const db = new DatabaseSync(file);
  db.exec(readFileSync(SCHEMA, 'utf8'));
  db.exec('BEGIN');
  const acc = db.prepare('INSERT INTO accounts VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (const a of l.accounts.values()) acc.run(a.id, a.institution, a.product, a.type, a.last, a.opened ?? null, a.closed ?? null, a.tracked ? 1 : 0);
  const cat = db.prepare('INSERT INTO categories VALUES (?, ?)');
  for (const c of l.rules.categories) cat.run(c.name, c.group);
  const mer = db.prepare('INSERT INTO merchants VALUES (?, ?, ?)');
  for (const m of l.rules.merchants.values()) mer.run(m.id, m.name, m.defaultCategory);
  const tag = db.prepare('INSERT INTO tags VALUES (?, ?)');
  for (const t of l.rules.tags) tag.run(t.tag, t.label);
  const st = db.prepare('INSERT INTO statements VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const s of l.statements) {
    st.run(s.statementId, s.accountId, s.periodStart, s.periodEnd, s.opening, s.closing, s.sourceFile, s.status, s.diff, s.firstBadLine ?? null);
  }
  const tx = db.prepare('INSERT INTO transactions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const t of l.enriched.txns) {
    tx.run(t.txnId, t.accountId, t.statementId, t.date, t.postedDate, t.amount, t.description, t.section, t.runningBalance, t.locator,
      t.merchantId, t.kind, t.counterpartyAccountId, t.category, t.note, t.excluded ? 1 : 0);
  }
  const tt = db.prepare('INSERT OR IGNORE INTO transaction_tags VALUES (?, ?)');
  for (const x of l.enriched.tags) tt.run(x.txnId, x.tag);
  db.exec('COMMIT');
  db.close();
}

export function openLedger(file = LEDGER_FILE): DatabaseSync {
  return new DatabaseSync(file, { readOnly: true });
}
