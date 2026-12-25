import { join } from 'node:path';
import { readCsvObjects, writeCsvObjects } from './csv.ts';
import { RULES_DIR } from './paths.ts';

export const OVERRIDES_FILE = join(RULES_DIR, 'overrides.csv');
const COLUMNS = ['txn_id', 'account_id', 'date', 'amount_cents', 'excerpt', 'category', 'kind', 'merchant_id', 'tags', 'note', 'excluded'] as const;
type Row = Record<(typeof COLUMNS)[number], string>;

export interface TxnContext { txnId: string; accountId: string; date: string; amount: number; description: string }

/**
 * Upsert one override row for a transaction. The row carries the transaction's account, date, amount
 * and a description excerpt so it can re-attach if the transaction's ID ever changes.
 */
export function upsertOverride(t: TxnContext, change: (row: Row) => void): void {
  const rows = readCsvObjects(OVERRIDES_FILE) as Row[];
  let row = rows.find((r) => r.txn_id === t.txnId);
  if (!row) {
    row = Object.fromEntries(COLUMNS.map((c) => [c, ''])) as Row;
    rows.push(row);
  }
  row.txn_id = t.txnId;
  row.account_id = t.accountId;
  row.date = t.date;
  row.amount_cents = String(t.amount);
  row.excerpt = t.description.slice(0, 40);
  change(row);
  writeCsvObjects(OVERRIDES_FILE, COLUMNS, rows);
}
