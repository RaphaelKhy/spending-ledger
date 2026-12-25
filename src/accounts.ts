import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { readCsvObjects, writeCsvObjects } from './csv.ts';
import { parseFormat } from './import.ts';
import { ACCOUNTS_FILE } from './paths.ts';
import type { Account, AccountType, CsvFormat } from './types.ts';

const COLUMNS = ['id', 'institution', 'product', 'type', 'last', 'dir', 'opened', 'closed', 'note', 'csv'] as const;
const TYPES: readonly AccountType[] = ['checking', 'savings', 'credit_card', 'store_card'];

/**
 * Every account you have had, from accounts.csv in your data folder (columns: README.md). One with a
 * dir is tracked: its CSV files are there. The others are listed so payments to them read as
 * transfers (not unpaired) and their months show incomplete. No file yet means no accounts.
 */
export function loadAccounts(file = ACCOUNTS_FILE): Account[] {
  if (!existsSync(file)) return [];
  const seen = new Set<string>();
  return readCsvObjects(file).map((r, i): Account => {
    const get = (c: (typeof COLUMNS)[number]): string => r[c] ?? '';
    const bad = (what: string): never => { throw new Error(`accounts.csv row ${i + 2}: ${what}`); };
    const id = get('id'), type = get('type') as AccountType, dir = get('dir');
    const unknown = Object.keys(r).filter((c) => c && !(COLUMNS as readonly string[]).includes(c));
    if (unknown.length) throw new Error(`accounts.csv: unknown column ${unknown.map((c) => `"${c}"`).join(', ')} (the columns are ${COLUMNS.join(', ')})`);
    if (!id || !get('institution') || !get('product')) bad('id, institution and product are required');
    if (seen.has(id)) bad(`"${id}" is listed twice`);
    seen.add(id);
    if (!TYPES.includes(type)) bad(`type must be one of ${TYPES.join(', ')}, not "${type}"`);
    for (const c of ['opened', 'closed'] as const) if (get(c) && !/^\d{4}-\d{2}-\d{2}$/.test(get(c))) bad(`${c} must be YYYY-MM-DD, not "${get(c)}"`);
    let csv: CsvFormat = {};
    try { csv = parseFormat(get('csv')); } catch (e) { bad((e as Error).message); }
    return {
      id, institution: get('institution'), product: get('product'), type, last: get('last'), tracked: dir !== '',
      ...(dir ? { dir } : {}),
      ...(Object.keys(csv).length ? { csv } : {}),
      ...(get('opened') ? { opened: get('opened') } : {}),
      ...(get('closed') ? { closed: get('closed') } : {}),
    };
  });
}

/** write an empty accounts.csv; false, touching nothing, when there is one */
export function initAccounts(file = ACCOUNTS_FILE): boolean {
  if (existsSync(file)) return false;
  mkdirSync(dirname(file), { recursive: true });
  writeCsvObjects(file, COLUMNS, []);
  return true;
}

export const ACCOUNTS: readonly Account[] = loadAccounts();

export function account(id: string): Account {
  const a = ACCOUNTS.find((x) => x.id === id);
  if (!a) throw new Error(`unknown account ${id}`);
  return a;
}
