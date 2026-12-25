import { readFileSync } from 'node:fs';
import { parseDelimited } from './csv.ts';
import { dateOrder, parseDate, type DateOrder } from './dates.ts';
import { parseMoney } from './money.ts';
import { reconcile } from './reconcile.ts';
import { exportFiles } from './sources.ts';
import { cents, isCard, sumCents, ZERO, type Account, type Cents, type CsvFormat, type ParsedLine, type ParsedStatement, type Section } from './types.ts';

// Reads the CSV files banks let you download, whatever their columns are called.
//
// Every bank differs in three ways, and each is worked out from the file itself:
//  - columns: found by name (COLUMN_NAMES), below any lines the bank prints above the header row
//  - signs: a card's purchases may be positive or negative (see `purchaseSign`)
//  - dates: month first unless a date only makes sense day first
// Files of one account with the same header row are judged together, so a short file is read like its
// longer neighbours. When the files don't settle it, reading stops with a message rather than a guess;
// the account's `csv` settings in accounts.csv answer it.

const COLUMN_NAMES = {
  date: ['transaction date', 'trans date', 'date of transaction', 'purchase date', 'date', 'posting date', 'posted date', 'post date', 'date posted', 'posted', 'booking date', 'completed date'],
  posted: ['posting date', 'posted date', 'post date', 'date posted', 'clearing date'],
  description: ['description', 'transaction description', 'original description', 'merchant', 'merchant name', 'payee', 'name', 'narrative', 'details', 'memo', 'transaction'],
  amount: ['amount', 'transaction amount', 'amount usd', 'net amount', 'value'],
  debit: ['debit', 'debits', 'debit amount', 'withdrawal', 'withdrawals', 'withdrawal amount', 'money out', 'paid out', 'charges'],
  credit: ['credit', 'credits', 'credit amount', 'deposit', 'deposits', 'deposit amount', 'money in', 'paid in', 'payments'],
  type: ['type', 'transaction type', 'debit credit', 'credit debit', 'credit debit indicator', 'dr cr', 'cr dr', 'details'],
  balance: ['balance', 'running balance', 'running bal', 'account balance', 'ending balance'],
  status: ['status'],
} as const;
type Column = keyof typeof COLUMN_NAMES;

const plain = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();

interface Row { row: number; date: string; posted: string; description: string; type: string; /** as printed */ amount: Cents; /** which column it came from, when the file has two */ side: 'out' | 'in' | null; balance: Cents | null }
interface Table { header: string; rows: Row[] }

/** Where each column is, or null when this row isn't a usable header. */
function columnsOf(row: readonly string[], format: CsvFormat): Partial<Record<Column, number>> | null {
  const names = row.map(plain);
  const at: Partial<Record<Column, number>> = {};
  for (const c of Object.keys(COLUMN_NAMES) as Column[]) {
    const set = c === 'posted' || c === 'status' ? undefined : format[c];
    const i = (set ? [plain(set)] : COLUMN_NAMES[c]).map((n) => names.indexOf(n)).find((x) => x >= 0);
    if (i !== undefined) at[c] = i;
  }
  if (at.type === at.description) delete at.type;
  const money = at.amount !== undefined || (at.debit !== undefined && at.credit !== undefined);
  return at.date !== undefined && at.description !== undefined && money ? at : null;
}

export function readTable(text: string, format: CsvFormat = {}): Table {
  const body = text.replace(/^\uFEFF/, '');
  for (const delimiter of [',', ';', '\t']) {
    const all = parseDelimited(body, delimiter);
    const top = all.slice(0, 30).findIndex((r) => columnsOf(r, format));
    if (top < 0) continue;
    const at = columnsOf(all[top]!, format)!;
    const rows: Row[] = [];
    all.slice(top + 1).forEach((r, i) => {
      const get = (c: Column): string => (at[c] === undefined ? '' : (r[at[c]] ?? '').trim());
      const row = top + i + 2;
      const number = (c: Column): Cents | null => {
        const v = get(c);
        if (!v) return null;
        try { return parseMoney(v); } catch { throw new Error(`row ${row}: "${v}" is not an amount`); }
      };
      if (!get('date')) return; // a total, a blank or a note
      if (/^pending/i.test(get('status'))) return; // it comes back, maybe changed, once it posts
      let amount: Cents | null, side: Row['side'] = null;
      if (at.debit !== undefined && at.credit !== undefined) {
        const out = number('debit') || null, into = number('credit') || null;
        if (out && into) throw new Error(`row ${row}: has both a debit and a credit`);
        side = out ? 'out' : 'in';
        amount = out ?? into;
      } else amount = number('amount');
      if (!amount) return; // no money moved
      rows.push({ row, date: get('date'), posted: get('posted'), description: squash(get('description')), type: get('type'), amount, side, balance: number('balance') });
    });
    return { header: all[top]!.map(plain).join('|'), rows };
  }
  throw new Error('no header row with a date, a description and an amount. Add one as the first line (Date,Description,Amount), or name the columns in accounts.csv');
}

/** how a card prints money coming in: the payment you made to it, or money back */
const MONEY_IN_RE = /payment.*thank you|statement credit|\brefund\b|^(auto(matic)?|online|mobile|internet|electronic|web)?[\s-]*(autopay|payment|pymt|pmt)\b/i;
const OUT_TYPE = /^(debit|dr|withdrawal)\b/i, IN_TYPE = /^(credit|cr|deposit)\b/i;

/** The sign money leaving you has in these rows; 'type' when only the type column tells. Throws when the rows don't settle it. */
export function purchaseSign(rows: readonly Row[], account: Account): 1 | -1 | 'type' {
  const set = account.csv?.purchases;
  if (set) return set === 'positive' ? 1 : -1;
  const plus = rows.filter((r) => r.amount > 0).length, minus = rows.length - plus;
  if (!minus && rows.every((r) => OUT_TYPE.test(r.type) || IN_TYPE.test(r.type))) return 'type';
  if (!isCard(account.type)) {
    if (minus || account.type === 'savings') return -1;
    throw new Error('every amount is positive, so money in and money out look the same. If they are all deposits, set csv to purchases=negative in accounts.csv');
  }
  // two clues: purchases outnumber payments, and payments say so. They must not disagree, and a
  // handful of rows is no majority: read backwards, spending would turn into refunds without a word.
  const byCount = plus >= 2 * minus ? 1 : minus >= 2 * plus ? -1 : 0;
  const payments = rows.filter((r) => /^payment/i.test(r.type) || MONEY_IN_RE.test(r.description));
  const paid = Math.sign(payments.reduce((n, r) => n + Math.sign(r.amount), 0));
  const allPayments = payments.length === rows.length;
  if (paid && (allPayments || !byCount || byCount === -paid)) return paid > 0 ? -1 : 1;
  if (byCount && !paid && rows.length >= 5) return byCount;
  throw new Error("can't tell whether purchases are positive or negative. Set csv to purchases=positive or purchases=negative in accounts.csv");
}

function sectionOf(account: Account, type: string, amount: Cents): Section {
  if (!isCard(account.type)) return amount < 0 && /\bfee/i.test(type) ? 'fees' : 'transaction_detail';
  if (/\bfee/i.test(type)) return 'fees';
  if (/\binterest/i.test(type)) return 'interest';
  if (/\bcash advance/i.test(type)) return 'cash_advances';
  if (amount > 0) return /^payment/i.test(type) ? 'payments' : 'credits';
  return 'purchases';
}

/** Opening and closing balance when the file has a balance column, and the rows oldest first. */
function withBalances(account: Account, lines: ParsedLine[]): Pick<ParsedStatement, 'lines' | 'opening' | 'closing'> {
  // a day's rows may be listed either way round: take the order in which the balances add up
  const byDay = (ls: ParsedLine[]): ParsedLine[] => ls.toSorted((a, b) => (a.postedDate ?? a.date).localeCompare(b.postedDate ?? b.date));
  const read = [byDay(lines.toReversed()), byDay(lines)].map((ls) => {
    const first = ls.findIndex((l) => l.runningBalance !== undefined);
    if (isCard(account.type) || first < 0) return { lines: ls, opening: null, closing: null };
    const opening = cents(ls[first]!.runningBalance! - sumCents(ls.slice(0, first + 1).map((l) => l.amount)));
    const last = ls.findLastIndex((l) => l.runningBalance !== undefined);
    return { lines: ls, opening, closing: cents(ls[last]!.runningBalance! + sumCents(ls.slice(last + 1).map((l) => l.amount))) };
  });
  return read.find((r) => r.opening !== null && reconcile(r).status === 'reconciled') ?? read[0]!;
}

function linesOf(table: Table, account: Account, sign: 1 | -1 | 'type', order: DateOrder): ParsedLine[] {
  return table.rows.map((r) => {
    const out = r.side ? r.side === 'out' : sign === 'type' ? OUT_TYPE.test(r.type) : Math.sign(r.amount) === sign;
    const size = Math.abs(r.amount);
    const amount = cents(out ? -size : size);
    const day = (s: string): string => { try { return parseDate(s, order); } catch (e) { throw new Error(`row ${r.row}: ${(e as Error).message}`); } };
    const date = day(r.date), posted = r.posted ? day(r.posted) : date;
    return {
      date, ...(posted !== date ? { postedDate: posted } : {}), amount, description: r.description,
      section: sectionOf(account, r.type, amount), ...(r.balance === null ? {} : { runningBalance: r.balance }), locator: `row ${r.row}`,
    };
  });
}

export interface ImportedFile { /** path below the account's folder */ name: string; path: string; statement?: ParsedStatement; error?: string }

/** Read files of one account together (see the top of this file). A file that can't be read carries its error. */
export function importFiles(account: Account, files: readonly { name: string; path: string; text: string }[]): ImportedFile[] {
  const out: ImportedFile[] = files.map(({ name, path }) => ({ name, path }));
  const tables = files.map((f, i) => { try { return readTable(f.text, account.csv); } catch (e) { out[i]!.error = (e as Error).message; return null; } });
  for (const header of new Set(tables.flatMap((t) => (t ? [t.header] : [])))) {
    const group = tables.flatMap((t, i) => (t?.header === header ? [{ table: t, file: out[i]! }] : []));
    const rows = group.flatMap((g) => g.table.rows);
    try {
      const sign = rows.some((r) => !r.side) ? purchaseSign(rows, account) : -1;
      const order = account.csv?.dates ?? dateOrder(rows.map((r) => r.date));
      for (const { table, file } of group) {
        try {
          // "2025-01-31.csv" says the file covers everything through that day
          const named = file.name.match(/(?:^|[\\/])(\d{4}-\d{2}-\d{2})\.csv$/i)?.[1];
          const read = withBalances(account, linesOf(table, account, sign, order));
          const dates = read.lines.map((l) => l.date).sort();
          const end = [named ?? '', dates.at(-1) ?? ''].sort().at(-1)!;
          if (!end) throw new Error('no transactions in it. If that is right, name it after the last day it covers, like 2025-01-31.csv');
          file.statement = { periodStart: dates[0] ?? null, periodEnd: end, ...read };
        } catch (e) { file.error = (e as Error).message; }
      }
    } catch (e) { for (const { file } of group) file.error = (e as Error).message; }
  }
  return out;
}

export const importAccount = (account: Account): ImportedFile[] =>
  importFiles(account, exportFiles(account).map((f) => ({ ...f, text: readFileSync(f.path, 'utf8') })));

/**
 * Drop rows an earlier file already gave, so downloads may overlap: a row counts as often as it appears
 * in the file that shows it most, not once per file. Returns each file's new rows.
 */
export function withoutRepeats(files: readonly (readonly ParsedLine[])[]): ParsedLine[][] {
  const counted = new Map<string, number>();
  return files.map((lines) => {
    const here = new Map<string, number>();
    return lines.filter((l) => {
      const key = `${l.date}|${l.amount}|${plain(l.description)}`;
      const n = (here.get(key) ?? 0) + 1;
      here.set(key, n);
      if (n <= (counted.get(key) ?? 0)) return false;
      counted.set(key, n);
      return true;
    });
  });
}

const FORMAT_KEYS = ['date', 'description', 'amount', 'debit', 'credit', 'type', 'balance', 'purchases', 'dates'] as const;

/** accounts.csv's `csv` field: "date=Posted On; purchases=positive" */
export function parseFormat(text: string): CsvFormat {
  const out: Record<string, string> = {};
  for (const part of text.split(';').map((p) => p.trim()).filter(Boolean)) {
    const [key = '', value = ''] = part.split(/=(.*)/s).map((s) => s.trim());
    if (!(FORMAT_KEYS as readonly string[]).includes(key) || !value) throw new Error(`csv: "${part}" should be one of ${FORMAT_KEYS.join(', ')}, then = and a value`);
    if (key === 'purchases' && !['positive', 'negative'].includes(value)) throw new Error('csv: purchases must be positive or negative');
    if (key === 'dates' && !['mdy', 'dmy'].includes(value)) throw new Error('csv: dates must be mdy or dmy');
    out[key] = value;
  }
  return out as CsvFormat;
}
