// The transaction filter, shared by everything that shows "these transactions": the Transactions list
// and the chart above it. The filter lives in the URL (#/transactions?cat=…&tag=…&from=…), so any
// screen can link to a filtered view and every view of it counts the same rows.
import type { Tx } from './store';

export interface TxFilter {
  q: string; merchant: string; card: string; cat: string; tag: string; from: string; to: string;
}

export const readFilter = (params: URLSearchParams): TxFilter => ({
  q: params.get('q') ?? '', merchant: params.get('merchant') ?? '', card: params.get('card') ?? '', cat: params.get('cat') ?? '',
  tag: params.get('tag') ?? '', from: params.get('from') ?? '', to: params.get('to') ?? '',
});

/** whether anything other than the dates narrows the rows (what the chart is "of") */
export const narrowsRows = (f: TxFilter): boolean => !!(f.q.trim() || f.merchant || f.card || f.cat || f.tag);

/**
 * The rows a filter keeps, in the order given. `ignoreDates` keeps every date, for views that show
 * the whole history of the rows and mark the chosen dates instead (the chart).
 */
export function filterTxs(txs: readonly Tx[], f: TxFilter, { ignoreDates = false } = {}): Tx[] {
  const needle = f.q.trim().toLowerCase();
  const asAmount = /^\$?\d+(\.\d{1,2})?$/.test(needle) ? Math.round(parseFloat(needle.replace('$', '')) * 100) : null;
  return txs.filter((t) =>
    (!f.merchant || t.merchant === f.merchant) &&
    (!f.card || t.cardId === f.card) &&
    (!f.cat || t.categoryId === f.cat) &&
    (!f.tag || (f.tag === 'none' ? t.tagIds.length === 0 : t.tagIds.includes(f.tag))) &&
    (ignoreDates || ((!f.from || t.date >= f.from) && (!f.to || t.date <= f.to))) &&
    (!needle || (asAmount !== null && Math.abs(t.amount) === asAmount) || t.merchant.toLowerCase().includes(needle) || t.description.toLowerCase().includes(needle) ||
      t.category.name.toLowerCase().includes(needle) || t.tags.some((g) => g.name.toLowerCase().includes(needle)) || (t.note?.toLowerCase().includes(needle) ?? false)));
}
