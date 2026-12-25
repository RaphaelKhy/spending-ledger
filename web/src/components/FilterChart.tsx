// Spending per month for the rows a filter keeps (a category, tag, card, merchant or search), over
// their whole history: Transactions shows it above the list. The chosen dates stay in the hue; clicking
// a bar shows that month's rows, clicking the shown month again shows every date.
import { useMemo } from 'react';
import { MonthBars } from './MonthBars';
import { ChartSettings } from './ui';
import { byMonth, counts } from '../lib/ledger';
import { money } from '../lib/format';
import { tagNotes, yearSegments, yearSpans } from '../lib/series';
import { useStore, type Tx } from '../lib/store';

export function FilterChart({ txs, title, tag, from, to, onPickMonth }: {
  /** the filtered rows, every date */
  txs: Tx[];
  /** the tag the rows are filtered by, if any */
  tag?: string;
  /** what the rows are, e.g. "Groceries" or "Starbucks · Grocery Rewards" */
  title: string;
  /** the dates the list shows (YYYY-MM-DD, either may be empty) */
  from: string; to: string;
  onPickMonth: (month: string) => void;
}) {
  const { ledger, chartPrefs } = useStore();
  const show = chartPrefs('filter-months');
  const all = ledger.months;
  const perMonth = useMemo(() => byMonth(txs, all), [txs, all]);
  // only the months these rows span (and two after), so a category that started in 2024 or a trip tag
  // isn't years of empty bars; a category still in use runs to the latest statement
  const months = useMemo(() => {
    const seen = new Set(txs.map((t) => t.date.slice(0, 7)));
    const first = all.findIndex((m) => seen.has(m));
    if (first < 0) return all.slice(-1);
    const last = all.findLastIndex((m) => seen.has(m));
    return all.slice(first, Math.min(all.length, last + 3));
  }, [txs, all]);
  const spans = useMemo(() => yearSpans(months, perMonth, (m) => !ledger.incomplete[m]), [months, perMonth, ledger.incomplete]);
  // event labels, except the tag the rows are filtered by (every bar is that tag)
  const notes = useMemo(() => (show.labels ? tagNotes(spans, perMonth, txs, ledger.tagById).filter((n) => n.label !== ledger.tagById.get(tag ?? '')?.name) : []),
    [show.labels, spans, perMonth, txs, ledger.tagById, tag]);
  const series = months.map((key) => ({ key, value: perMonth.get(key) ?? 0 }));

  const dated = !!(from || to);
  const inRange = (k: string) => (!from || `${k}-31` >= from) && (!to || `${k}-01` <= to);
  const selected = [...months].reverse().find((k) => !dated || inRange(k)) ?? months[months.length - 1];
  const legendSpan = spans.find((s) => s.year === selected.slice(0, 4)) ?? spans[spans.length - 1];
  const total = series.reduce((s, d) => s + d.value, 0);

  return (
    <section className="panel filter-chart" aria-labelledby="filter-chart-h" style={{ marginBottom: 'var(--gap)' }}>
      <div className="trend-head">
        <h2 id="filter-chart-h" style={{ fontSize: 'var(--fs-section)', lineHeight: '28px', fontWeight: 500 }}>{title} by month</h2>
        <span className="trend-tools">
          {show.average && txs.some(counts) && (
            <span className="legend-line">
              <svg width="18" height="8" aria-hidden="true"><line x1="0" x2="18" y1="4" y2="4" stroke="var(--text)" strokeOpacity="0.55" strokeWidth="1.5" strokeDasharray="4 3" /></svg>
              Monthly average for each year · <span className="num" style={{ whiteSpace: 'nowrap' }}>{legendSpan.year}: {money(legendSpan.perMonth)}</span>
            </span>
          )}
          <ChartSettings chart="filter-months" label={`${title} by month`} options={[
            { key: 'average', title: 'Monthly average', detail: "Each year's average per month" },
            { key: 'labels', title: 'Event labels', detail: 'The tag behind a big month, like a trip' },
          ]} />
        </span>
      </div>
      {txs.some(counts) ? (
        <MonthBars data={series} selected={selected} highlight={dated ? inRange : () => true}
          segments={show.average ? yearSegments(spans, months) : undefined} notes={notes}
          onSelect={onPickMonth} labelAt={months.length > 18 ? (k, i) => (i === 0 || k.endsWith('-01') ? k.slice(0, 4) : null) : undefined} height={200} />
      ) : (
        <p className="empty">{txs.length ? 'These transactions are money moving, not spending, so there is no spending to chart.' : 'No transactions match.'}</p>
      )}
      <p className="sr-only">{`${title}: ${money(total)} over ${months.length} months.`}</p>
    </section>
  );
}
