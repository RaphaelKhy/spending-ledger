import { createHash } from 'node:crypto';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import type { Account } from './types.ts';

export const STATEMENTS_ROOT = process.env.SPENDING_STATEMENTS ?? join(homedir(), 'Documents/Finance/Statements');
export const LEDGER_DIR = process.env.SPENDING_LEDGER ?? join(homedir(), 'Documents/Finance/Ledger');

/** every file below an account's folder, by its path from there */
function filesOf(account: Account): string[] {
  if (!account.dir) return [];
  const dir = join(STATEMENTS_ROOT, account.dir);
  if (!existsSync(dir)) throw new Error(`no folder ${dir}. Create it, or fix dir for ${account.id} in accounts.csv`);
  return readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => !basename(f).startsWith('.')).sort();
}

/** The CSV files of an account, subfolders included. Their names don't matter (but see import.ts for "2025-01-31.csv"). */
export const exportFiles = (account: Account): { name: string; path: string }[] =>
  filesOf(account).filter((f) => /\.csv$/i.test(f)).map((name) => ({ name, path: join(STATEMENTS_ROOT, account.dir!, name) }));

/** kept beside the CSV files on purpose (year-end summaries, tax forms): not mentioned */
const NOT_TRANSACTIONS = /summary|1099|tax/i;

/** Files that look like downloads from a bank but aren't CSV, so they weren't read. Paths from STATEMENTS_ROOT. */
export const skippedFiles = (account: Account): string[] =>
  filesOf(account).filter((f) => /\.(pdf|xlsx?|ofx|qfx|qbo|tsv|txt)$/i.test(f) && !NOT_TRANSACTIONS.test(f)).map((f) => join(account.dir!, f));

/** A fingerprint of every CSV file (name, size, mtime): it changes when one is added or replaced. */
export function statementSignature(accounts: readonly Account[]): string {
  const parts = accounts.flatMap(exportFiles).map(({ path }) => { const st = statSync(path); return `${path}:${st.size}:${st.mtimeMs}`; });
  return createHash('sha256').update(parts.join('\n')).digest('hex');
}
