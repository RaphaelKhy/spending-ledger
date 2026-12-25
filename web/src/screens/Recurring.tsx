// Recurring. The screen's question: what repeats, and what does it cost a month and a year?
// The monthly total leads; the table lists each repeat charge at its latest price, costliest first,
// with any price rise marked on its row; beside it, what bills next and what got dearer.
import { useMemo } from 'react';
import { useStore } from '../lib/store';
import { dueSoon, findRecurring, type Recurring as Rec } from '../lib/recurring';
import { addDays, dayLong, dayShort, delta, money, monthShort, plural } from '../lib/format';
import { href } from '../lib/router';
import { Tile } from '../components/ui';
import { useMedia } from '../lib/useMedia';

const EVERY = { weekly: 'Week', monthly: 'Month', yearly: 'Year' } as const;
const perYear = { weekly: 52, monthly: 12, yearly: 1 } as const;
const listNames = (names: string[]) => (names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

export function Recurring() {
  const { ledger } = useStore();
  const all = useMemo(() => findRecurring(ledger.txs, ledger.through, ledger.coveredThrough), [ledger.txs, ledger.through, ledger.coveredThrough]);
  const active = all.filter((r) => r.active), stopped = all.filter((r) => !r.active);
  const monthly = active.reduce((s, r) => s + r.monthly, 0), yearly = active.reduce((s, r) => s + r.yearly, 0);
  // price changes in the last twelve months only: older ones are history, not news
  const since = addDays(ledger.through, -365);
  const recentChange = (r: Rec) => (r.change && r.change.date > since ? r.change : null);
  const changes = active.flatMap((r) => r.changes.filter((c) => c.date > since).map((c) => ({ r, c }))).sort((a, b) => (a.c.date < b.c.date ? 1 : -1));
  const rises = active.filter((r) => { const c = recentChange(r); return c && c.to > c.from; });
  const riseYear = changes.filter(({ c }) => c.to > c.from).reduce((s, { r, c }) => s + (c.to - c.from) * perYear[r.cadence], 0);
  const due = dueSoon(all, ledger.through, ledger.coveredThrough);
  const next = due.list, nextTotal = due.total, dueBy = dayShort(due.end);
  const card = (id: string) => ledger.cardById.get(id)!;
  const phone = useMedia('(max-width: 720px)');
  const recent = (r: Rec) => r.cadence === 'monthly' && r.charges[0].date > addDays(ledger.through, -183);

  const row = (r: Rec, live: boolean) => (
    <tr key={r.id}>
      <td>
        <span className="who">
          <Tile category={r.last.category} />
          <span>
            <a href={href('/transactions', { merchant: r.merchant })}>{r.merchant}</a>
            <span className="sub">{r.last.category.name} · {card(r.last.cardId).short}{recent(r) ? ` · new since ${dayShort(r.charges[0].date)}` : ''}</span>
          </span>
        </span>
      </td>
      <td >{EVERY[r.cadence]}</td>
      <td className="num">{live ? dayShort(r.next) : dayShort(r.last.date)}</td>
      <td className="n num">
        <span className={live && r.cadence === 'monthly' ? 'strong' : undefined}>{money(r.monthly)}</span>
        {live && recentChange(r) && recentChange(r)!.to > recentChange(r)!.from && <span className="up">{delta(recentChange(r)!.to - recentChange(r)!.from)} since {dayShort(recentChange(r)!.date)}</span>}
      </td>
      <td className="n num"><span className={live && r.cadence === 'yearly' ? 'strong' : undefined}>{money(r.yearly)}</span></td>
    </tr>
  );

  // on a phone each charge is two lines: name and monthly cost, then its rhythm and yearly cost
  const item = (r: Rec, live: boolean) => (
    <div className="row" key={r.id}>
      <Tile category={r.last.category} />
      <span className="grow">
        <a className="name" href={href('/transactions', { merchant: r.merchant })}>{r.merchant}</a>
        <span className="sub">{EVERY[r.cadence]}ly · {live ? `next ${dayShort(r.next)}` : `last ${dayShort(r.last.date)}`}</span>
        {live && recentChange(r) && recentChange(r)!.to > recentChange(r)!.from && <span className="sub neg num">{delta(recentChange(r)!.to - recentChange(r)!.from)} since {dayShort(recentChange(r)!.date)}</span>}
      </span>
      <span className="figure num">
        <span style={{ display: 'block', fontWeight: 500 }}>{money(r.monthly)}</span>
        <span className="sub">{money(r.yearly)} a year</span>
      </span>
    </div>
  );

  return (
    <>
      <div className="title-row">
        <div>
          <h1>Recurring</h1>
          <p className="sub">
            {plural(active.length, 'charge')} repeat, <strong className="num">{money(monthly)}</strong> a month.
            {rises.length > 0 && <> Price rises this year on {listNames(rises.map((r) => r.merchant))} add <strong className="num">{money(riseYear)}</strong> a year.</>}
          </p>
        </div>
      </div>

      <div className="recurring">
        <section className="panel" aria-labelledby="rec-h">
          <div className="panel-head"><h2 id="rec-h">Repeat charges</h2><span className="meta">At the latest price</span></div>
          <div className="rec-sum">
            <span><span className="big">{money(monthly)}</span> <span className="per">a month</span></span>
            <span><span className="second">{money(yearly)}</span> <span className="per">a year</span></span>
          </div>
          {active.length && phone ? <div className="rows" style={{ marginTop: 12 }}>{active.map((r) => item(r, true))}</div> : active.length ? (
            <table className="rec">
              <thead>
                <tr>
                  <th scope="col">Merchant</th>
                  <th scope="col" >Every</th>
                  <th scope="col" >Next</th>
                  <th scope="col" className="n">Monthly</th>
                  <th scope="col" className="n">Yearly</th>
                </tr>
              </thead>
              <tbody>{active.map((r) => row(r, true))}</tbody>
              <tfoot>
                <tr><td>Total</td><td /><td /><td className="n num">{money(monthly)}</td><td className="n num">{money(yearly)}</td></tr>
              </tfoot>
            </table>
          ) : <p className="empty" style={{ marginTop: 16 }}>Nothing repeats yet. A merchant shows here after three charges on a steady rhythm.</p>}

        </section>

        <div className="recurring-side">
          <section className="panel" aria-labelledby="due-h">
            <div className="panel-head"><h2 id="due-h">Due by {dueBy}</h2><span className="meta num">{money(nextTotal)}</span></div>
            <div className="rows">
              {next.slice(0, 7).map(({ r, expected }) => (
                <div className="row" key={r.id}>
                  <span className="num muted" style={{ width: 52, flex: 'none', fontSize: 'var(--fs-small)' }}>{dayShort(r.next)}</span>
                  <span className="grow">
                    <span className="name">{r.merchant}</span>
                    {expected && <span className="sub">Expected, not on a {card(r.last.cardId).short} statement yet</span>}
                  </span>
                  <span className="figure num">{money(r.amount)}</span>
                </div>
              ))}
              {!next.length && <p className="empty">Nothing recurring is due by {dueBy}.</p>}
            </div>
            {next.length > 7 && <p className="cat-foot">{next.length - 7} more by {dueBy}, in the Next column.</p>}
          </section>

          <div className="side-stack">
          <section className="panel" aria-labelledby="rise-h">
            <div className="panel-head"><h2 id="rise-h">Price changes</h2><span className="meta">Last 12 months</span></div>
            <div className="rows">
              {changes.map(({ r, c }) => (
                <div className="row" key={r.id + c.date}>
                  <span className="grow">
                    <span className="name">{r.merchant}</span>
                    <span className="sub num">{money(c.from)} to {money(c.to)} in {monthShort(c.date.slice(0, 7))} {c.date.slice(0, 4)}</span>
                  </span>
                  <span className="figure">
                    <span className={`num ${c.to > c.from ? 'neg' : 'pos'}`} style={{ display: 'block', fontWeight: 500 }}>{delta((c.to - c.from) * perYear[r.cadence])}</span>
                    <span className="sub">a year</span>
                  </span>
                </div>
              ))}
              {!changes.length && <p className="empty">Every repeat charge kept its price this year.</p>}
            </div>
          </section>
          {stopped.length > 0 && (
            <section className="panel" aria-labelledby="stop-h">
              <div className="panel-head"><h2 id="stop-h">Stopped</h2><span className="meta">Not in the totals</span></div>
              <div className="rows">
                {stopped.map((r) => (
                  <div className="row" key={r.id}>
                    <Tile category={r.last.category} />
                    <span className="grow">
                      <a className="name" href={href('/transactions', { merchant: r.merchant })}>{r.merchant}</a>
                      <span className="sub">{EVERY[r.cadence]}ly · last {monthShort(r.last.date.slice(0, 7))} {r.last.date.slice(0, 4)}</span>
                    </span>
                    <span className="figure num" title={`Last charged ${dayLong(r.last.date)}`}>{money(r.amount)}</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          </div>
        </div>
      </div>
    </>
  );
}
