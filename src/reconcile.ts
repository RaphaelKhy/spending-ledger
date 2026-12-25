import { cents, sumCents, type Cents, type ParsedStatement, type StatementStatus } from './types.ts';

export interface Reconciliation {
  status: StatementStatus;
  /** computed closing − the file's closing (0 when reconciled) */
  diff: Cents | null;
  /** first line whose own balance disagrees with the computed one */
  firstBadLine?: string;
}

/** Opening + the amounts = closing, and every balance along the way. Only files with a balance column can be checked. */
export function reconcile(s: Pick<ParsedStatement, 'opening' | 'closing' | 'lines'>): Reconciliation {
  if (s.opening === null || s.closing === null) return { status: 'unverified', diff: null };
  const diff = cents(s.opening + sumCents(s.lines.map((l) => l.amount)) - s.closing);
  let firstBadLine: string | undefined;
  let balance: number = s.opening;
  for (const l of s.lines) {
    balance += l.amount;
    if (l.runningBalance !== undefined && l.runningBalance !== balance) { firstBadLine = `${l.locator} ${l.description}`; break; }
  }
  return diff === 0 && !firstBadLine ? { status: 'reconciled', diff } : { status: 'unreconciled', diff, ...(firstBadLine ? { firstBadLine } : {}) };
}
