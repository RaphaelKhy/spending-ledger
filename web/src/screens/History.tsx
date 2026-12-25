// History. The screen's question: how has spending changed from year to year, and what drove it?
// Each year's total leads, with its change on the year before (always the same months of both, so a
// part year is never compared with a whole one). Under it every month since the first statement, the
// chosen year in the hue and each year's monthly average as a dashed step; then categories by year.
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useStore } from '../lib/store';
import { byMonth, sumBy } from '../lib/ledger';
import { money, monthLong, monthShort } from '../lib/format';
import { href, navigate, useRoute } from '../lib/router';
import { ChartSettings, Tile } from '../components/ui';
import { MonthBars } from '../components/MonthBars';
import { finalAverage, tagNotes, yearSegments } from '../lib/series';
import { useMedia, useWidth } from '../lib/useMedia';

const MINUS = '−';
// a change that rounds to 0.0% carries no sign
const pctText = (x: number) => (Math.abs(x) < 0.0005 ? '0.0%' : `${x > 0 ? '+' : MINUS}${Math.abs(x * 100).toFixed(1)}%`);
const pctAbs = (x: number) => `${Math.abs(x * 100).toFixed(1)}%`;
const range = (ms: string[]) => (ms.length === 12 ? '' : ms.length === 1 ? monthShort(ms[0]) : `${monthShort(ms[0])}–${monthShort(ms[ms.length - 1])}`);

/** "$31,245.12" with the cents set smaller, so a year's total fits a narrow tile */
function Figure({ cents }: { cents: number }) {
  const s = money(cents), dot = s.lastIndexOf('.');
  return <>{s.slice(0, dot)}<span className="cents">{s.slice(dot)}</span></>;
}

interface YearRow {
  year: string;
  months: string[];
  total: number;
  /** spending per month over the year's final months (all its months if none is final yet), cents */
  perMonth: number;
  /** the same months of both years */
  vs: { prevYear: string; months: string[]; cur: number; prev: number } | null;
}

export function History() {
  const { ledger, chartPrefs } = useStore();
  const show = chartPrefs('history-months');
  const { params } = useRoute();
  const phone = useMedia('(max-width: 720px)');
  const { months, txs } = ledger;
  const perMonth = useMemo(() => byMonth(txs, months), [txs, months]);
  const has = (m: string) => months.includes(m);
  // a month still waiting for statements is shown, but left out of averages and year-on-year changes
  const isFinal = (m: string) => !ledger.incomplete[m];

  const rows: YearRow[] = useMemo(() => {
    const ys = [...new Set(months.map((m) => m.slice(0, 4)))];
    return ys.map((year) => {
      const ms = months.filter((m) => m.startsWith(year));
      const total = ms.reduce((s, m) => s + (perMonth.get(m) ?? 0), 0);
      const prevYear = String(Number(year) - 1);
      const same = ms.filter((m) => isFinal(m) && has(`${prevYear}-${m.slice(5)}`) && isFinal(`${prevYear}-${m.slice(5)}`));
      const vs = same.length ? {
        prevYear, months: same,
        cur: same.reduce((s, m) => s + (perMonth.get(m) ?? 0), 0),
        prev: same.reduce((s, m) => s + (perMonth.get(`${prevYear}-${m.slice(5)}`) ?? 0), 0),
      } : null;
      return { year, months: ms, total, perMonth: finalAverage(ms, perMonth, isFinal), vs };
    });
  }, [months, perMonth, ledger.incomplete]);

  const asked = params.get('year') ?? '';
  const sel = rows.find((r) => r.year === asked) ?? rows[rows.length - 1];
  const setYear = (y: string) => navigate('/history', y === rows[rows.length - 1].year ? {} : { year: y }, { replace: true });
  const allTime = rows.reduce((s, r) => s + r.total, 0);
  const full = rows.filter((r) => r.months.length === 12 && r.months.every(isFinal));
  const lastFull = full[full.length - 1];
  const current = rows[rows.length - 1];

  // the chart: every month, the chosen year in the hue, a dashed monthly average over each year
  const series = months.map((key) => ({ key, value: perMonth.get(key) ?? 0 }));
  const segments = yearSegments(rows, months);
  const notes = useMemo(() => tagNotes(rows, perMonth, txs, ledger.tagById), [rows, perMonth, txs, ledger.tagById]);

  // categories by year, and each one's change over the same months
  const byCatYear = useMemo(() => {
    const out = new Map<string, Map<string, number>>();
    for (const [k, v] of sumBy(txs, (t) => `${t.categoryId} ${t.date.slice(0, 4)}`)) {
      const [cat, y] = k.split(' ');
      if (!out.has(cat)) out.set(cat, new Map());
      out.get(cat)!.set(y, v);
    }
    return out;
  }, [txs]);
  const catSame = useMemo(() => {
    if (!sel.vs) return null;
    const { prevYear, months: same } = sel.vs;
    const cur = sumBy(txs.filter((t) => same.includes(t.date.slice(0, 7))), (t) => t.categoryId);
    const prevMonths = same.map((m) => `${prevYear}-${m.slice(5)}`);
    const prev = sumBy(txs.filter((t) => prevMonths.includes(t.date.slice(0, 7))), (t) => t.categoryId);
    return { cur, prev };
  }, [sel, txs]);
  const cats = ledger.categories
    .filter((c) => c.countsAsSpending && rows.some((r) => (byCatYear.get(c.id)?.get(r.year) ?? 0) !== 0))
    .sort((a, b) => (byCatYear.get(b.id)?.get(sel.year) ?? 0) - (byCatYear.get(a.id)?.get(sel.year) ?? 0));
  const yearHref = (y: string, extra: Record<string, string> = {}) => href('/transactions', { from: `${y}-01-01`, to: `${y}-12-31`, ...extra });

  const change = (cur: number, prev: number, loud: boolean) => {
    const d = cur - prev, p = prev ? d / prev : 0;
    // colour only a change worth seeing: spending up is the bad direction
    const tone = loud && Math.abs(d) >= 25000 && Math.abs(p) >= 0.2 ? (d > 0 ? 'neg' : 'pos') : 'muted';
    return { d, p, tone };
  };
  // the year tiles: one row while every tile gets 160px, else four to a row with the last row filled;
  // on a phone, a list (year, total and change on one line each, figures on one right edge)
  const stripRef = useRef<HTMLElement>(null);
  const stripW = useWidth(stripRef);
  const n = rows.length;
  const perRow = phone ? 1 : stripW / n >= 160 ? n : 4;
  const lastRow = n % perRow;
  const spanOf = (i: number) => {
    if (!lastRow || i < n - lastRow) return 1;
    // the spare columns go to the newest years, at the end of the row
    const k = i - (n - lastRow), base = Math.floor(perRow / lastRow);
    return base + (k >= lastRow - (perRow % lastRow) ? 1 : 0);
  };

  // the table: category and change are pinned; the year columns share the rest. When they do not all
  // fit at 104px, as many as fit are shown whole, the frame scrolls (and snaps) a column at a time, and
  // it opens with the chosen year as the last column in view, so no figure is ever half hidden
  // the category column fits the longest name (tile, gap and paddings around it), within 200–320px
  const nameW = useMemo(() => {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return 140;
    ctx.font = `400 14px ${getComputedStyle(document.body).fontFamily}`;
    return Math.max(0, ...cats.map((c) => ctx.measureText(c.name).width));
  }, [cats]);
  const CAT_W = Math.min(320, Math.max(200, Math.ceil(24 + 24 + 10 + nameW + 14))), CHG_W = 140, MIN_COL = 104;
  const wrapRef = useRef<HTMLDivElement>(null);
  const wrapW = useWidth(wrapRef);
  const avail = Math.max(MIN_COL, wrapW - CAT_W - CHG_W);
  const fit = Math.max(1, Math.min(n, Math.floor(avail / MIN_COL)));
  const colW = avail / fit;
  const selIndex = rows.indexOf(sel);
  // how far the years are scrolled: a shadow under the pinned columns, and the Earlier / Later buttons
  const [scroll, setScroll] = useState({ left: 0, max: 0 });
  const readScroll = () => { const w = wrapRef.current; if (w) setScroll({ left: Math.round(w.scrollLeft), max: Math.round(w.scrollWidth - w.clientWidth) }); };
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (wrap && wrapW) wrap.scrollLeft = Math.max(0, selIndex + 1 - fit) * colW;
    readScroll();
  }, [selIndex, fit, colW, wrapW, phone]);
  const pageYears = (dir: -1 | 1) => {
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    wrapRef.current?.scrollBy({ left: dir * Math.max(1, fit - 1) * colW, behavior: smooth ? 'smooth' : 'auto' });
  };
  const overflows = !phone && scroll.max > 1;
  const changeVs = sel.vs ? (sel.vs.months.length === 12 ? `vs ${sel.vs.prevYear}` : `vs ${range(sel.vs.months)} ${sel.vs.prevYear}`) : '';

  const vsLabel = (r: YearRow) => (r.vs ? (r.vs.months.length === 12 ? `on ${r.vs.prevYear}` : `on ${range(r.vs.months)} ${r.vs.prevYear}`) : '');

  return (
    <>
      <div className="title-row">
        <div>
          <h1>History</h1>
          <p className="sub">
            <strong className="num">{money(allTime)}</strong> spent on these cards since {monthLong(months[0])}.
            {lastFull?.vs && <> {lastFull.year}, the last full year, came to <strong className="num">{money(lastFull.total)}</strong>, {pctAbs((lastFull.vs.cur - lastFull.vs.prev) / lastFull.vs.prev)} {lastFull.vs.cur >= lastFull.vs.prev ? 'more' : 'less'} than {lastFull.vs.prevYear}.</>}
            {current !== lastFull && current.vs && <> {current.year} is running {pctAbs((current.vs.cur - current.vs.prev) / current.vs.prev)} {current.vs.cur >= current.vs.prev ? 'above' : 'below'} {range(current.vs.months)} {current.vs.prevYear}.</>}
          </p>
        </div>
      </div>

      <section className="panel years-panel" aria-labelledby="years-h" ref={stripRef}>
        <h2 id="years-h" className="sr-only">Spending by year</h2>
        {phone && <div className="years-head" aria-hidden="true"><span>Year</span><span>Spent</span><span>vs year before</span></div>}
        <div className={`years${phone ? ' list' : ''}`} role="group" aria-label="Choose a year" style={phone ? undefined : { gridTemplateColumns: `repeat(${perRow}, minmax(0, 1fr))` }}>
          {rows.map((r, i) => {
            const c = r.vs ? change(r.vs.cur, r.vs.prev, true) : null;
            const tone = c && c.tone !== 'muted' ? c.tone : undefined;
            return (
              <button key={r.year} type="button" className="year" aria-pressed={r.year === sel.year} onClick={() => setYear(r.year)}
                style={phone ? undefined : { gridColumn: `span ${spanOf(i)}` }} aria-label={`${r.year}${r.months.length < 12 ? `, ${range(r.months)}` : ''}: ${money(r.total)}${c ? `, ${pctText(c.p)} ${vsLabel(r)}` : ''}`}>
                <span className="year-label">{r.year}{r.months.length < 12 && <span className="muted"> · {range(r.months)}</span>}</span>
                <span className="year-value num">{phone ? money(r.total) : <Figure cents={r.total} />}</span>
                <span className="year-delta num">
                  {phone
                    ? (c ? <><span className={tone}>{pctText(c.p)}</span>{r.vs!.months.length < 12 && <span className="part">{range(r.vs!.months)}</span>}</> : <span className="muted">First year</span>)
                    : (c ? <><span className={tone}>{pctText(c.p)}</span> {vsLabel(r)}</> : <span className="muted">First statements</span>)}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="panel" aria-labelledby="months-h">
        <div className="trend-head">
          <h2 id="months-h" style={{ fontSize: 'var(--fs-section)', lineHeight: '28px', fontWeight: 500 }}>Every month</h2>
          <span className="trend-tools">
            {show.average && (
              <span className="legend-line">
                <svg width="18" height="8" aria-hidden="true"><line x1="0" x2="18" y1="4" y2="4" stroke="var(--text)" strokeOpacity="0.55" strokeWidth="1.5" strokeDasharray="4 3" /></svg>
                Monthly average for each year · <span className="num" style={{ whiteSpace: 'nowrap' }}>{sel.year}: {money(sel.perMonth)}</span>
              </span>
            )}
            <ChartSettings chart="history-months" label="Every month" options={[
              { key: 'average', title: 'Monthly average', detail: `Each year's average per month; ${sel.year}: ${money(sel.perMonth)}` },
              { key: 'labels', title: 'Event labels', detail: 'The tag behind a big month, like Japan trip' },
            ]} />
          </span>
        </div>
        <MonthBars data={series} selected={sel.months[sel.months.length - 1]} highlight={(k) => k.startsWith(sel.year)} segments={show.average ? segments : undefined} notes={show.labels ? notes : []}
          onSelect={(k) => setYear(k.slice(0, 4))} labelAt={(k, i) => (i === 0 || k.endsWith('-01') ? k.slice(0, 4) : null)} height={240} />
      </section>

      <section className="panel table-card" aria-labelledby="cats-year-h" style={{ marginTop: 'var(--gap)' }}>
        <div className="table-head" style={{ position: 'static' }}>
          <div>
            <h2 id="cats-year-h" style={{ fontSize: 'var(--fs-section)', lineHeight: '28px', fontWeight: 500 }}>Categories by year</h2>
            <p className="aside">{sel.vs ? `Change: ${range(sel.vs.months) || 'all of'} ${sel.year} against the same months of ${sel.vs.prevYear}.` : `${sel.year} has no year before it to compare.`} Card payments are not counted.</p>
          </div>
          {overflows && (
            <div className="year-nav">
              <button className="btn sm" type="button" aria-label="Show earlier years" disabled={scroll.left <= 1} onClick={() => pageYears(-1)}><ChevronLeft aria-hidden="true" /> Earlier</button>
              <button className="btn sm" type="button" aria-label="Show later years" disabled={scroll.left >= scroll.max - 1} onClick={() => pageYears(1)}>Later <ChevronRight aria-hidden="true" /></button>
            </div>
          )}
        </div>
        {phone ? (
          <div className="rows" style={{ padding: '0 var(--card-pad) 8px' }}>
            {cats.map((c) => {
              const v = byCatYear.get(c.id)?.get(sel.year) ?? 0;
              const ch = catSame ? change(catSame.cur.get(c.id) ?? 0, catSame.prev.get(c.id) ?? 0, true) : null;
              return (
                <a className="row" key={c.id} href={yearHref(sel.year, { cat: c.id })}>
                  <Tile category={c} />
                  <span className="grow"><span className="name">{c.name}</span></span>
                  <span className="figure num">
                    <span style={{ display: 'block', fontWeight: 500 }}>{money(v)}</span>
                    {ch && <span className={`sub ${ch.tone}`}>{ch.d === 0 ? 'No change' : `${ch.d > 0 ? '+' : MINUS}${money(Math.abs(ch.d))}`}</span>}
                  </span>
                </a>
              );
            })}
          </div>
        ) : (
          <div className={`year-table-wrap${scroll.left > 1 ? ' scrolled' : ''}`} ref={wrapRef} onScroll={readScroll} style={{ scrollPaddingLeft: CAT_W + CHG_W }}>
            <table className="year-table" style={{ width: CAT_W + CHG_W + n * colW, ['--cat-w' as string]: `${CAT_W}px` }}>
              <colgroup>
                <col style={{ width: CAT_W }} /><col style={{ width: CHG_W }} />
                {rows.map((r) => <col key={r.year} style={{ width: colW }} />)}
              </colgroup>
              <thead>
                <tr>
                  <th scope="col" className="cat">Category</th>
                  <th scope="col" className="n chg">Change{changeVs && <span className="part block">{changeVs}</span>}</th>
                  {rows.map((r) => <th key={r.year} scope="col" className={`n${r.year === sel.year ? ' sel' : ''}`}>{r.year}{r.months.length < 12 && <span className="part"> {range(r.months)}</span>}</th>)}
                </tr>
              </thead>
              <tbody>
                {cats.map((c) => {
                  const ch = catSame ? change(catSame.cur.get(c.id) ?? 0, catSame.prev.get(c.id) ?? 0, true) : null;
                  return (
                    <tr key={c.id}>
                      <th scope="row" className="cat" title={c.name}><span className="who"><Tile category={c} size="sm" /><span className="name">{c.name}</span></span></th>
                      <td className={`n num chg ${ch?.tone ?? 'muted'}`}>{ch ? (ch.d === 0 ? '$0.00' : `${ch.d > 0 ? '+' : MINUS}${money(Math.abs(ch.d))}`) : '–'}</td>
                      {rows.map((r) => {
                        const v = byCatYear.get(c.id)?.get(r.year) ?? 0;
                        return (
                          <td key={r.year} className={`n num${r.year === sel.year ? ' sel' : ''}`}>
                            <a href={yearHref(r.year, { cat: c.id })} className={v === 0 ? 'zero' : undefined} aria-label={`${c.name} in ${r.year}: ${money(v)}. Show these transactions`}>{money(v)}</a>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" className="cat">Total</th>
                  <td className="n num chg">{sel.vs ? `${sel.vs.cur >= sel.vs.prev ? '+' : MINUS}${money(Math.abs(sel.vs.cur - sel.vs.prev))}` : '–'}</td>
                  {rows.map((r) => <td key={r.year} className={`n num${r.year === sel.year ? ' sel' : ''}`}><a href={yearHref(r.year)}>{money(r.total)}</a></td>)}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
