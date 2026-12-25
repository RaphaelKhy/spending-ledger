// Overview. The screen's question: where did this month's money go, and was it more than usual?
// The answer figure (the month's spending) leads the left column with its categories under it;
// the twelve-month columns beside it show whether the month was usual; then the cards, the
// transactions still waiting for a category (the most frequent job), and what bills next.
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronRight as Arrow } from 'lucide-react';
import { useStore, type Tx } from '../lib/store';
import { byMonth, inMonth, paidToCards, sumBy, totals } from '../lib/ledger';
import { dueSoon, findRecurring } from '../lib/recurring';
import { addDays, addMonths, dayShort, delta, money, monthLong, monthName, monthShort, plural } from '../lib/format';
import { href, navigate, useRoute } from '../lib/router';
import { CardMark, CategoryPicker, ChartSettings, Tile } from '../components/ui';
import { MonthBars, type MonthNote } from '../components/MonthBars';
import { finalAverage } from '../lib/series';

const monthBounds = (m: string) => ({ from: `${m}-01`, to: addDays(addMonths(`${m}-01`, 1), -1) });

function Money({ cents }: { cents: number }) {
  const s = money(cents), dot = s.lastIndexOf('.');
  return <>{s.slice(0, dot)}<span className="cents">{s.slice(dot)}</span></>;
}

export function Overview() {
  const { ledger, setCategory, chartPrefs } = useStore();
  const show = chartPrefs('overview-months');
  const route = useRoute();
  const { months, txs } = ledger;
  // open on the newest month whose statements are all in, not a month still waiting for them
  const latest = [...months].reverse().find((m) => !ledger.incomplete[m]) ?? months[months.length - 1];
  const asked = route.params.get('month') ?? '';
  const month = months.includes(asked) ? asked : latest;
  const mi = months.indexOf(month);
  const setMonth = (m: string) => navigate('/', m === latest ? {} : { month: m }, { replace: true });

  const perMonth = useMemo(() => byMonth(txs, months), [txs, months]);
  // the chart shows twelve months: the latest twelve, sliding back only when the month is older than them
  const end = mi >= months.length - 12 ? months.length - 1 : Math.max(mi, 11);
  const shown = useMemo(() => months.slice(Math.max(0, end - 11), end + 1), [months, end]);
  const series = shown.map((key) => ({ key, value: perMonth.get(key) ?? 0 }));
  // the average: the latest twelve final months up to the chosen one. A month still waiting for statements
  // would pull it down, so it's left out (the chart still shows it)
  const isFinal = (m: string) => !ledger.incomplete[m];
  const avgMonths = useMemo(() => { const upTo = months.filter((m) => m <= month); return (upTo.some(isFinal) ? upTo.filter(isFinal) : upTo).slice(-12); }, [months, month, ledger.incomplete]);
  const average = finalAverage(avgMonths, perMonth, () => true);
  const avgName = `${avgMonths.length}-month average`;
  const span = `${monthShort(avgMonths[0])} ${avgMonths[0].slice(0, 4)} – ${monthShort(avgMonths[avgMonths.length - 1])} ${avgMonths[avgMonths.length - 1].slice(0, 4)}`;
  const year = month.slice(0, 4);
  const yearSoFar = months.filter((m) => m.startsWith(year) && m <= month).reduce((s, m) => s + (perMonth.get(m) ?? 0), 0);

  const monthTxs = useMemo(() => inMonth(txs, month), [txs, month]);
  const t = totals(monthTxs);
  const paid = paidToCards(monthTxs, ledger.cardById);
  const diff = t.spent - average;
  const bounds = monthBounds(month);

  const windowTxs = useMemo(() => { const inAvg = new Set(avgMonths); return txs.filter((x) => inAvg.has(x.date.slice(0, 7))); }, [txs, avgMonths]);
  const catAvg = useMemo(() => { const m = sumBy(windowTxs, (x) => x.categoryId); return new Map([...m].map(([k, v]) => [k, Math.round(v / avgMonths.length)])); }, [windowTxs, avgMonths.length]);
  const cats = useMemo(() => {
    const m = sumBy(monthTxs, (x) => x.categoryId);
    return [...m].filter(([, v]) => v !== 0).map(([id, value]) => ({ cat: ledger.categoryById.get(id)!, value })).sort((a, b) => b.value - a.value);
  }, [monthTxs, ledger.categoryById]);
  const spendingCats = ledger.categories.filter((c) => c.countsAsSpending);
  const quiet = spendingCats.length - cats.length;
  const maxCat = Math.max(1, ...cats.map((c) => c.value));
  const jump = cats.filter((c) => c.cat.id !== 'uncategorized').map((c) => ({ ...c, over: c.value - (catAvg.get(c.cat.id) ?? 0) })).sort((a, b) => b.over - a.over)[0];

  // a month well above the average names its cause: the tag that carried it, else its biggest category
  const notes: MonthNote[] = useMemo(() => {
    const out: MonthNote[] = [];
    for (const d of series) {
      if (d.value < average * 1.1) continue;
      const rows = inMonth(txs, d.key), excess = d.value - average;
      const byTag = [...sumBy(rows.filter((x) => x.tagIds.length), (x) => x.tagIds)].sort((a, b) => b[1] - a[1])[0];
      if (byTag && byTag[1] >= excess * 0.4) { out.push({ key: d.key, label: ledger.tagById.get(byTag[0])!.name }); continue; }
      if (d.value < average * 1.3) continue;
      const byCat = [...sumBy(rows, (x) => x.categoryId)].sort((a, b) => b[1] - a[1])[0];
      if (byCat) out.push({ key: d.key, label: ledger.categoryById.get(byCat[0])!.name });
    }
    return out;
  }, [series, average, txs, ledger.tagById, ledger.categoryById]);

  const cardSpend = sumBy(monthTxs, (x) => x.cardId);
  // whole-percent shares that add up to 100 (largest remainder), so the four cards never sum to 101%
  const shares = (() => {
    const vals = ledger.cards.map((c) => Math.max(0, cardSpend.get(c.id) ?? 0)), sum = vals.reduce((a, b) => a + b, 0);
    if (!sum) return new Map<string, number>();
    const raw = vals.map((v) => (v / sum) * 100), floor = raw.map(Math.floor);
    let left = 100 - floor.reduce((a, b) => a + b, 0);
    raw.map((r, i) => ({ i, rem: r - floor[i] })).sort((a, b) => b.rem - a.rem).forEach(({ i }) => { if (left > 0 && vals[i] > 0) { floor[i]++; left--; } });
    return new Map(ledger.cards.map((c, i) => [c.id, floor[i]]));
  })();
  const lastUse = (cardId: string) => txs.find((x) => x.cardId === cardId && x.amount > 0 && x.category.countsAsSpending && x.date <= bounds.to)?.date;

  const waiting = txs.filter((x) => x.categoryId === 'uncategorized');
  const due = useMemo(() => dueSoon(findRecurring(txs, ledger.through, ledger.coveredThrough), ledger.through, ledger.coveredThrough), [txs, ledger.through, ledger.coveredThrough]);
  const upcoming = due.list, upcomingTotal = due.total, dueBy = dayShort(due.end);

  const [picking, setPicking] = useState<{ tx: Tx; anchor: HTMLElement } | null>(null);

  const name = monthName(month);
  const filterHref = (p: Record<string, string>) => href('/transactions', { ...bounds, ...p });

  return (
    <>
      <div className="title-row with-nav">
        <div>
          <h1>{monthLong(month)}</h1>
          <p className="sub">
            You spent <strong className="num">{money(t.spent)}</strong> in {name}, {diff === 0 ? `exactly your ${avgName}` : <><strong className="num">{money(Math.abs(diff))}</strong> {diff > 0 ? 'more' : 'less'} than your {avgName}</>}.
            {jump && jump.over > 5000 && <> {jump.cat.name} ran <strong className="num">{money(jump.over)}</strong> over its own average.</>}
          </p>
          {ledger.incomplete[month] && (
            <p className="sub incomplete-note">Not final: waiting for statements from {ledger.incomplete[month].pending.join(', ')}.</p>
          )}
        </div>
        <div className="title-actions">
          <button className="btn icon" type="button" aria-label="Previous month" disabled={mi <= 0} onClick={() => setMonth(months[mi - 1])}><ChevronLeft aria-hidden="true" /></button>
          <button className="btn icon" type="button" aria-label="Next month" disabled={mi >= months.length - 1} onClick={() => setMonth(months[mi + 1])}><ChevronRight aria-hidden="true" /></button>
        </div>
      </div>

      <div className="overview">
        <section className="panel spend-col" aria-labelledby="spent-h">
          <div className="spend-summary">
            <div>
              <h2 className="answer-label" id="spent-h">Spent in {name}</h2>
              <p className="answer num"><Money cents={t.spent} /></p>
              <p className="answer-delta">
                {diff === 0 ? 'Level with' : <><span className={diff > 0 ? 'neg' : 'pos'}>{delta(diff)}</span> against</>} your {avgName} of <span className="num">{money(average)}</span>
              </p>
            </div>
            <div>
            <dl className="kv">
              <div><dt>Charges</dt><dd>{money(t.charges)}</dd></div>
              <div><dt>Refunds</dt><dd className={t.refunds ? 'pos' : undefined}>{t.refunds ? money(-t.refunds, { sign: true }) : money(0)}</dd></div>
              <div><dt><a className="card-link" href={href('/history', { year })}>{year} through {name}</a></dt><dd>{money(yearSoFar)}</dd></div>
            </dl>
            {paid > 0 && <p className="kv-note">Card payments of <span className="num">{money(paid)}</span> are not counted.</p>}
            </div>
          </div>
          <div className="cat-list">
            {cats.map(({ cat, value }) => (
              <a key={cat.id} className="cat-row" href={filterHref({ cat: cat.id })} aria-label={`${cat.name}: ${money(value)}. Show these transactions`}>
                <Tile category={cat} />
                <span className="name">{cat.name}</span>
                <span className="figure num">{money(value)}</span>
                <span className="bar" style={{ width: `${Math.max(0, value / maxCat) * 100}%` }} aria-hidden="true" />
              </a>
            ))}
            {!cats.length && <p className="empty">Nothing spent in {name}.</p>}
          </div>
          <p className="cat-foot spend-foot">
            {quiet > 0 && <>{plural(quiet, 'category', 'categories')} had no spending. </>}
            <a className="card-link" href={href('/transactions', bounds)}>All {plural(monthTxs.length, 'transaction')} in {name}<Arrow aria-hidden="true" /></a>
          </p>
        </section>

        <div className="overview-main">
          <section className="panel" aria-labelledby="trend-h">
            <div className="trend-head">
              <h2 id="trend-h" style={{ fontSize: 'var(--fs-section)', lineHeight: '28px', fontWeight: 500 }}>Spending by month</h2>
              <span className="trend-tools">
                {show.average && (
                  <span className="legend-line">
                    <svg width="18" height="8" aria-hidden="true"><line x1="0" x2="18" y1="4" y2="4" stroke="var(--text)" strokeOpacity="0.55" strokeDasharray="4 4" /></svg>
                    Average, {span} <span className="num">{money(average)}</span>
                  </span>
                )}
                <ChartSettings chart="overview-months" label="Spending by month" options={[
                  { key: 'average', title: 'Average line', detail: `${span}, ${money(average)}` },
                  { key: 'labels', title: 'Event labels', detail: 'The tag behind a big month, like Japan trip' },
                ]} />
              </span>
            </div>
            <MonthBars data={series} selected={month} average={show.average ? average : undefined} notes={show.labels ? notes : []} onSelect={setMonth} />
          </section>

          <section className="panel cards-panel" aria-labelledby="cards-h">
            <div className="panel-head"><h2 id="cards-h">By card</h2><span className="meta">{name}</span></div>
            <div className="by-card">
              {ledger.cards.map((c) => {
                const v = cardSpend.get(c.id) ?? 0, used = lastUse(c.id);
                return (
                  <a key={c.id} href={filterHref({ card: c.id })} aria-label={`${c.name} ending ${c.last4}: ${money(v)} in ${name}`}>
                    <span className="mark-row"><CardMark card={c} large /><span className="digits num">{c.last4}</span></span>
                    <span className="who">{c.short}</span>
                    <span className="amt" style={{ color: v ? undefined : 'var(--muted)' }}>{money(v)}</span>
                    <span className="note">{v ? `${v > 0 && !shares.get(c.id) ? '<1' : shares.get(c.id) ?? 0}% of ${name}` : used ? `Last used ${dayShort(used)}` : 'Not used yet'}</span>
                  </a>
                );
              })}
            </div>
          </section>

          <div className="panel pair">
            <section aria-labelledby="waiting-h">
              <div className="panel-head">
                <h2 id="waiting-h">Needs a category</h2>
                {waiting.length > 0 && <a className="card-link" href={href('/transactions', { cat: 'uncategorized' })}>View all {waiting.length}<Arrow aria-hidden="true" /></a>}
              </div>
              <div className="rows">
                {waiting.slice(0, 4).map((x) => (
                  <div className="row" key={x.id}>
                    <span className="grow">
                      <span className="name">{x.merchant}</span>
                      <span className="sub">{dayShort(x.date)} · {ledger.cardById.get(x.cardId)!.short}</span>
                    </span>
                    <span className="figure num">{money(x.amount)}</span>
                    <button className="btn sm" type="button" aria-haspopup="dialog" aria-expanded={picking?.tx.id === x.id}
                      onClick={(e) => setPicking(picking?.tx.id === x.id ? null : { tx: x, anchor: e.currentTarget })}>Choose</button>
                  </div>
                ))}
                {!waiting.length && <p className="empty">Every transaction has a category.</p>}
              </div>
              {waiting.length > 0 && <p className="cat-foot num">{plural(waiting.length, 'transaction')} waiting, {money(waiting.reduce((s, x) => s + x.amount, 0))} in all.</p>}
            </section>

            <section aria-labelledby="next-h">
              <div className="panel-head">
                <h2 id="next-h">Due by {dueBy}</h2>
                <a className="card-link" href={href('/recurring')}>All recurring<Arrow aria-hidden="true" /></a>
              </div>
              <div className="rows">
                {upcoming.slice(0, 4).map(({ r, expected }) => (
                  <div className="row" key={r.id}>
                    <Tile category={r.last.category} />
                    <span className="grow">
                      <span className="name">{r.merchant}</span>
                      <span className="sub">{dayShort(r.next)} · {ledger.cardById.get(r.last.cardId)!.short}{expected ? ' · not on a statement yet' : ''}</span>
                    </span>
                    <span className="figure num">{money(r.amount)}</span>
                  </div>
                ))}
                {!upcoming.length && <p className="empty">Nothing recurring is due by {dueBy}.</p>}
              </div>
              {upcoming.length > 0 && <p className="cat-foot num">{plural(upcoming.length, 'charge')} due, {money(upcomingTotal)} in all{upcoming.length > 4 ? `, ${upcoming.length - 4} more on Recurring` : ''}.</p>}
            </section>
          </div>
        </div>
      </div>

      {picking && (
        <CategoryPicker anchor={picking.anchor} current={picking.tx.categoryId} merchant={picking.tx.merchant} merchantCount={ledger.byMerchant.get(picking.tx.merchant)?.length ?? 0}
          onPick={(cat, all) => setCategory([picking.tx.id], cat, all ? picking.tx.merchant : undefined)} onClose={() => setPicking(null)} />
      )}
    </>
  );
}
