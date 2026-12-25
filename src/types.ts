// Schema types for the spending ledger. The design doc ("Spending Data Schema Proposal") is the
// source of truth; these types mirror it. Money is always integer cents, signed from the account
// owner's point of view: negative = money left you, positive = money came in.

declare const centsBrand: unique symbol;
/** Integer cents. The brand stops plain numbers (or dollars) being mixed in by accident. */
export type Cents = number & { readonly [centsBrand]: true };

export function cents(n: number): Cents {
  if (!Number.isSafeInteger(n)) throw new Error(`not integer cents: ${n}`);
  return n as Cents;
}
export const ZERO = 0 as Cents;
export const addCents = (a: Cents, b: Cents): Cents => (a + b) as Cents;
export const negate = (a: Cents): Cents => (a === 0 ? ZERO : (-a as Cents));
export const sumCents = (xs: readonly Cents[]): Cents => xs.reduce(addCents, ZERO);

/** ISO calendar date, YYYY-MM-DD, no time or zone. */
export type IsoDate = string;

export type AccountType = 'checking' | 'savings' | 'credit_card' | 'store_card';
export const isCard = (t: AccountType): boolean => t === 'credit_card' || t === 'store_card';

/** How to read an account's CSV files when they don't say enough themselves (accounts.csv, `csv`). */
export interface CsvFormat {
  /** column names */
  date?: string; description?: string; amount?: string; debit?: string; credit?: string; type?: string; balance?: string;
  /** the sign purchases have */
  purchases?: 'positive' | 'negative';
  dates?: 'mdy' | 'dmy';
}

export interface Account {
  /** any unique name, e.g. northwind-visa-1234 */
  id: string;
  institution: string;
  product: string;
  type: AccountType;
  /** last digits as printed */
  last: string;
  /** folder below STATEMENTS_ROOT (sources.ts) with its CSV files; absent for untracked accounts */
  dir?: string;
  csv?: CsvFormat;
  tracked: boolean;
  opened?: IsoDate;
  closed?: IsoDate;
}

/** What the file itself says a row is (its type column), normalized. */
export type Section =
  | 'purchases'
  | 'payments' // to a card, when its file says so
  | 'credits' // money back on a card, and payments it doesn't label
  | 'fees'
  | 'interest'
  | 'transaction_detail' // anything on a checking or savings account
  | 'deposits'
  | 'withdrawals'
  | 'cash_advances';

/** One transaction as the file gives it: facts only, no judgement. */
export interface ParsedLine {
  /** when you made it if the source shows it, else when it posted */
  date: IsoDate;
  /** only when the source prints a second, different date */
  postedDate?: IsoDate;
  /** signed: negative = money left you */
  amount: Cents;
  /** exactly as printed, whitespace collapsed */
  description: string;
  section: Section;
  /** balance printed after the line */
  runningBalance?: Cents;
  /** where in the file: "row 7" */
  locator: string;
}

/**
 * One file as read. Balances come from a checking or savings file's balance column; null without one.
 */
export interface ParsedStatement {
  periodStart: IsoDate | null;
  periodEnd: IsoDate;
  opening: Cents | null;
  closing: Cents | null;
  lines: ParsedLine[];
}

export type Kind =
  | 'purchase'
  | 'refund'
  | 'reimbursement'
  | 'card_payment'
  | 'transfer'
  | 'fee'
  | 'interest'
  | 'cashback'
  | 'income'
  | 'cash_withdrawal';

/** Kinds that count toward spending (the single rule the `spending` view also uses). */
export const SPENDING_KINDS: ReadonlySet<Kind> = new Set<Kind>([
  'purchase',
  'refund',
  'reimbursement',
  'fee',
  'interest',
  'cash_withdrawal',
]);

export const KINDS: readonly Kind[] = [
  'purchase', 'refund', 'reimbursement', 'card_payment', 'transfer',
  'fee', 'interest', 'cashback', 'income', 'cash_withdrawal',
];

export type StatementStatus = 'reconciled' | 'unreconciled' | 'unverified';

export interface StatementRow {
  statementId: string;
  accountId: string;
  periodStart: IsoDate | null;
  periodEnd: IsoDate;
  opening: Cents | null;
  closing: Cents | null;
  sourceFile: string;
  status: StatementStatus;
  /** reconciliation difference (computed − printed closing), when not reconciled */
  diff: Cents | null;
  /** first line where a printed running balance diverged */
  firstBadLine?: string;
}

export interface Transaction {
  txnId: string;
  accountId: string;
  statementId: string;
  date: IsoDate;
  postedDate: IsoDate | null;
  amount: Cents;
  description: string;
  section: Section;
  runningBalance: Cents | null;
  locator: string;
  // enrichment
  merchantId: string | null;
  kind: Kind;
  counterpartyAccountId: string | null;
  category: string | null;
  // yours (overrides)
  note: string | null;
  excluded: boolean;
}
