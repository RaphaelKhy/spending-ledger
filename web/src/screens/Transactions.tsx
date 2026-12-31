// Transactions. The screen's question: what did these charges add up to, and is each one filed right?
// Filters live in the URL, so Overview links straight to a month, a category or a card. The total for
// the current filter heads the table; selecting rows turns that header into the bulk actions.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Search, StickyNote, X } from 'lucide-react';
import { useStore, type Tx } from '../lib/store';
import { totals } from '../lib/ledger';
import { addDays, addMonths, count, dayShort, money, monthLong, monthOf, plural } from '../lib/format';
import { navigate, useRoute } from '../lib/router';
import { CardMark, CategoryPicker, NoteEditor, TagPicker, TagPill, Tile } from '../components/ui';
import { useMedia, useWidth } from '../lib/useMedia';
import { filterTxs, narrowsRows, readFilter } from '../lib/filters';
import { FilterChart } from '../components/FilterChart';

type Sort = 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc';
type Pick =
  | { kind: 'cat'; tx: Tx; anchor: HTMLElement }
  | { kind: 'tags'; tx: Tx; anchor: HTMLElement }
  | { kind: 'note'; tx: Tx; anchor: HTMLElement }
  | { kind: 'bulk-cat' | 'bulk-add' | 'bulk-remove'; anchor: HTMLElement };

const PAGE = 100;
const monthEnd = (m: string) => addDays(addMonths(`${m}-01`, 1), -1);

function Amount({ t }: { t: Tx }) {
  if (!t.category.countsAsSpending) return <span className="amount moved num">{money(-t.amount, { sign: true })}</span>;
  if (t.amount < 0) return <span className="amount credit num">{money(-t.amount, { sign: true })}</span>;
  return <span className="amount num">{money(t.amount)}</span>;
}

/** The rows a total leaves out, as counts: "12 card payments · 6 transfers or income". No dollar figure, since a card
 *  payment appears on both the bank and the card, and transfers and income mix money in and out. */
const LEFT_OUT: Record<string, [one: string, many: string]> = {
  payment: ['card payment', 'card payments'], transfer: ['transfer or income', 'transfers or income'], cashback: ['cash back', 'cash back'], excluded: ['excluded', 'excluded'],
};
function leftOut(n: ReadonlyMap<string, number>, categoryById: ReadonlyMap<string, { name: string }>): string {
  const ids = [...Object.keys(LEFT_OUT).filter((id) => n.has(id)), ...[...n.keys()].filter((id) => !(id in LEFT_OUT))];
  return ids.map((id) => { const [one, many] = LEFT_OUT[id] ?? [categoryById.get(id)?.name ?? id, categoryById.get(id)?.name ?? id]; return plural(n.get(id)!, one, many); }).join(' · ');
}

export function Transactions() {
  const { ledger, setCategory, addTag, removeTag, setNote } = useStore();
  const { params } = useRoute();
  const f = { ...readFilter(params), sort: (params.get('sort') as Sort) || 'date-desc' };
  const setF = (patch: Partial<typeof f>) => {
    const next = { ...f, ...patch };
    navigate('/transactions', { ...next, sort: next.sort === 'date-desc' ? undefined : next.sort }, { replace: true });
  };
  const filterKey = JSON.stringify({ ...f, sort: undefined });

  // search types locally and writes to the URL a moment later
  const [query, setQuery] = useState(f.q);
  useEffect(() => { setQuery(f.q); }, [f.q]);
  useEffect(() => {
    if (query === f.q) return;
    const id = setTimeout(() => setF({ q: query }), 180);
    return () => clearTimeout(id);
  });

  const years = [...new Set(ledger.months.map((m) => m.slice(0, 4)))].reverse();
  const yearMatch = years.find((y) => f.from === `${y}-01-01` && f.to === `${y}-12-31`);
  const monthMatch = ledger.months.find((m) => f.from === `${m}-01` && f.to === monthEnd(m));
  const [custom, setCustom] = useState(!!(f.from || f.to) && !monthMatch && !yearMatch);
  // dates changed from outside the Dates control (Back, a link): show what the URL says
  useEffect(() => { setCustom(!!(f.from || f.to) && !monthMatch && !yearMatch); }, [f.from, f.to]);
  const dateValue = custom ? 'custom' : yearMatch ? `y${yearMatch}` : monthMatch ?? (f.from || f.to ? 'custom' : '');

  const filtered = useMemo(() => {
    const out = filterTxs(ledger.txs, f);
    if (f.sort === 'date-asc') out.reverse();
    if (f.sort === 'amount-desc') out.sort((a, b) => b.amount - a.amount);
    if (f.sort === 'amount-asc') out.sort((a, b) => a.amount - b.amount);
    return out;
  }, [ledger.txs, f.q, f.merchant, f.card, f.cat, f.tag, f.from, f.to, f.sort]);
  // the chart above the list: the same rows over every date, once something other than dates narrows them
  const chartRows = useMemo(() => (narrowsRows(f) ? filterTxs(ledger.txs, f, { ignoreDates: true }) : null), [ledger.txs, f.q, f.merchant, f.card, f.cat, f.tag]);

  const sum = totals(filtered);
  const byMonth = useMemo(() => {
    const m = new Map<string, Tx[]>();
    for (const t of filtered) { const k = monthOf(t.date); const l = m.get(k); if (l) l.push(t); else m.set(k, [t]); }
    return new Map([...m].map(([k, l]) => [k, { n: l.length, spent: totals(l).spent }]));
  }, [filtered]);

  // the table's columns follow the width the table really has (a 1024px tablet still shows the sidebar)
  const cardRef = useRef<HTMLElement>(null);
  const cardW = useWidth(cardRef);
  const narrow = cardW > 0 && cardW < 960;
  const phone = useMedia('(max-width: 720px)');
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pick, setPick] = useState<Pick | null>(null);
  useEffect(() => { setLimit(PAGE); setSelected(new Set()); }, [filterKey]);
  // a row's picker closes when the row leaves the list (e.g. untagging it while filtered by that tag)
  const pickedTx = pick && 'tx' in pick ? pick.tx.id : null;
  useEffect(() => { if (pickedTx && !filtered.some((t) => t.id === pickedTx)) setPick(null); }, [pickedTx, filtered]);

  const visible = filtered.slice(0, limit);
  const allVisible = visible.length > 0 && visible.every((t) => selected.has(t.id));
  const someVisible = visible.some((t) => selected.has(t.id));
  const headBox = useRef<HTMLInputElement>(null);
  useEffect(() => { if (headBox.current) headBox.current.indeterminate = someVisible && !allVisible; }, [someVisible, allVisible]);
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const selRows = filtered.filter((t) => selected.has(t.id));
  const selIds = selRows.map((t) => t.id);
  const selTotal = totals(selRows);
  const selTags = ledger.tags.filter((g) => selRows.some((t) => t.tagIds.includes(g.id)));

  const active = !!(f.q || f.merchant || f.card || f.cat || f.tag || f.from || f.to);
  const byDate = f.sort.startsWith('date');
  const sortBy = (col: 'date' | 'amount') => setF({ sort: (f.sort === `${col}-desc` ? `${col}-asc` : `${col}-desc`) as Sort });
  const sortIcon = (col: 'date' | 'amount') => (f.sort.startsWith(col) ? (f.sort.endsWith('desc') ? <ArrowDown aria-hidden="true" /> : <ArrowUp aria-hidden="true" />) : null);
  const ariaSort = (col: 'date' | 'amount') => (f.sort.startsWith(col) ? (f.sort.endsWith('desc') ? 'descending' : 'ascending') : undefined);
  const card = (id: string) => ledger.cardById.get(id)!;
  const open = (p: Pick) => setPick((cur) => (cur && cur.anchor === p.anchor ? null : p));
  const isOpen = (kind: Pick['kind'], id?: string) => pick?.kind === kind && (!id || ('tx' in pick && pick.tx.id === id));

  const scope = [
    f.merchant,
    f.cat && ledger.categoryById.get(f.cat)?.name,
    f.tag && (f.tag === 'none' ? 'no tag' : ledger.tagById.get(f.tag)?.name),
    f.card && card(f.card)?.short,
    yearMatch ?? (monthMatch ? monthLong(monthMatch) : null) ?? (f.from || f.to ? `${f.from ? dayShort(f.from) : 'start'} – ${f.to ? dayShort(f.to) : 'now'}` : null),
  ].filter(Boolean).join(' · ');

  const catButton = (t: Tx, compact = false) => (
    <button type="button" className={`cat-btn${t.categoryId === 'uncategorized' ? ' uncat' : ''}`} aria-haspopup="dialog" aria-expanded={isOpen('cat', t.id)}
      aria-label={`Category for ${t.merchant} on ${dayShort(t.date)}: ${t.category.name}. Change`}
      onClick={(e) => open({ kind: 'cat', tx: t, anchor: e.currentTarget })}>
      <Tile category={t.category} size={compact ? undefined : 'sm'} />
      {!compact && <span>{t.category.name}</span>}
    </button>
  );
  const noteButton = (t: Tx) => (
    <button type="button" className={`note-btn${t.note ? ' has' : ''}`} aria-haspopup="dialog" aria-expanded={isOpen('note', t.id)}
      aria-label={`${t.note ? 'Edit the note' : 'Add a note'} for ${t.merchant} on ${dayShort(t.date)}`} title={t.note ? 'Edit note' : 'Add a note'}
      onClick={(e) => open({ kind: 'note', tx: t, anchor: e.currentTarget })}><StickyNote aria-hidden="true" /></button>
  );
  const noteLine = (t: Tx) => t.note && (
    <button type="button" className="tx-note" title={t.note} aria-label={`Note: ${t.note}. Edit it`}
      onClick={(e) => open({ kind: 'note', tx: t, anchor: e.currentTarget })}>{t.note}</button>
  );
  const tagCell = (t: Tx) => (
    <div className="tags-cell">
      {t.tags.map((g) => <TagPill key={g.id} tag={g} />)}
      <button type="button" className={`tag-add${t.tags.length || narrow ? '' : ' labeled'}`} aria-haspopup="dialog" aria-expanded={isOpen('tags', t.id)} aria-label={`${t.tags.length ? 'Edit tags' : 'Add a tag'} for ${t.merchant} on ${dayShort(t.date)}`}
        onClick={(e) => open({ kind: 'tags', tx: t, anchor: e.currentTarget })}><Plus aria-hidden="true" />{!t.tags.length && !narrow && <span aria-hidden="true">Tag</span>}</button>
    </div>
  );

  return (
    <>
      <div className="title-row">
        <div>
          <h1>Transactions</h1>
          <p className="sub">{count(ledger.txs.length)} transactions on {ledger.cards.length} cards, {monthLong(ledger.months[0])} to {monthLong(ledger.months[ledger.months.length - 1])}.</p>
        </div>
      </div>

      <div className="filters" role="search" aria-label="Filter transactions">
        <label className="search">
          <Search aria-hidden="true" />
          <span className="sr-only">Search</span>
          <input className="input" type="search" placeholder="Search merchant, tag or amount" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <select className={`select${f.card ? ' on' : ''}`} aria-label="Card" value={f.card} onChange={(e) => setF({ card: e.target.value })}>
          <option value="">All cards</option>
          {ledger.cards.map((c) => <option key={c.id} value={c.id}>{c.short} {c.last4}</option>)}
        </select>
        <select className={`select${f.cat ? ' on' : ''}`} aria-label="Category" value={f.cat} onChange={(e) => setF({ cat: e.target.value })}>
          <option value="">All categories</option>
          {ledger.categories.map((c) => <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>)}
        </select>
        <select className={`select${f.tag ? ' on' : ''}`} aria-label="Tag" value={f.tag} onChange={(e) => setF({ tag: e.target.value })}>
          <option value="">All tags</option>
          {ledger.tags.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          <option value="none">No tag</option>
        </select>
        <select className={`select${dateValue ? ' on' : ''}`} aria-label="Dates" value={dateValue}
          onChange={(e) => {
            const v = e.target.value;
            if (v === 'custom') { setCustom(true); if (!f.from && !f.to) setF({ from: `${ledger.months[0]}-01`, to: ledger.through }); }
            else if (v.startsWith('y')) { setCustom(false); setF({ from: `${v.slice(1)}-01-01`, to: `${v.slice(1)}-12-31` }); }
            else { setCustom(false); setF(v ? { from: `${v}-01`, to: monthEnd(v) } : { from: '', to: '' }); }
          }}>
          <option value="">All dates</option>
          <optgroup label="Years">{years.map((y) => <option key={y} value={`y${y}`}>{y}</option>)}</optgroup>
          <optgroup label="Months">{[...ledger.months].reverse().map((m) => <option key={m} value={m}>{monthLong(m)}</option>)}</optgroup>
          <option value="custom">Custom range</option>
        </select>
        {dateValue === 'custom' && (
          <span className="dates">
            <input className="input" type="date" aria-label="From" value={f.from} max={f.to || undefined} onChange={(e) => setF({ from: e.target.value })} />
            <span className="muted" aria-hidden="true">–</span>
            <input className="input" type="date" aria-label="To" value={f.to} min={f.from || undefined} onChange={(e) => setF({ to: e.target.value })} />
          </span>
        )}
        {active && <button className="btn ghost clear" type="button" onClick={() => { setCustom(false); setQuery(''); navigate('/transactions', {}, { replace: true }); }}><X aria-hidden="true" /> Clear</button>}
      </div>

      {chartRows && chartRows.length > 0 && (
        <FilterChart txs={chartRows} tag={f.tag || undefined} from={f.from} to={f.to}
          title={[f.merchant, f.cat && ledger.categoryById.get(f.cat)?.name, f.tag && (f.tag === 'none' ? 'Untagged' : ledger.tagById.get(f.tag)?.name), f.card && card(f.card)?.short, f.q.trim() && `“${f.q.trim()}”`].filter(Boolean).join(' · ')}
          onPickMonth={(m) => { setCustom(false); setF(monthMatch === m ? { from: '', to: '' } : { from: `${m}-01`, to: monthEnd(m) }); }} />
      )}

      <section className="panel table-card" aria-labelledby="tx-total" ref={cardRef}>
        {selRows.length > 0 ? (
          <div className="table-head selecting">
            <div className="bulk">
              <span className="what" id="tx-total">{count(selRows.length)} selected · {money(selTotal.spent)}</span>
              <button className="btn sm" type="button" aria-haspopup="dialog" aria-expanded={isOpen('bulk-cat')} onClick={(e) => open({ kind: 'bulk-cat', anchor: e.currentTarget })}>Set category</button>
              <button className="btn sm" type="button" aria-haspopup="dialog" aria-expanded={isOpen('bulk-add')} onClick={(e) => open({ kind: 'bulk-add', anchor: e.currentTarget })}>Add tag</button>
              <button className="btn sm" type="button" aria-haspopup="dialog" aria-expanded={isOpen('bulk-remove')} disabled={!selTags.length} title={selTags.length ? undefined : 'None of the selected transactions has a tag'} onClick={(e) => open({ kind: 'bulk-remove', anchor: e.currentTarget })}>Remove tag</button>
            </div>
            <button className="btn ghost sm" type="button" onClick={() => setSelected(new Set())}>Clear selection</button>
          </div>
        ) : (
          <div className="table-head">
            <div>
              <h2 className="count" id="tx-total">{plural(sum.count, 'transaction')}{scope ? ` · ${scope}` : ''}</h2>
              {sum.notCounted.size > 0 && <p className="aside">Not counted: {leftOut(sum.notCounted, ledger.categoryById)}</p>}
            </div>
            <div className="total"><span className="label">Spending</span><span className="value">{money(sum.spent)}</span></div>
          </div>
        )}

        {filtered.length === 0 ? (
          <div className="table-empty"><p className="empty">No transactions match {[scope, f.q.trim()].filter(Boolean).map((x) => `“${x}”`).join(' and ') || 'these filters'}.</p></div>
        ) : (
          <>
            {!phone && <table className="tx">
              <colgroup>
                <col style={{ width: 52 }} /><col style={{ width: narrow ? 72 : 96 }} /><col /><col style={{ width: narrow ? 200 : 248 }} />
                <col style={{ width: narrow ? 96 : 200 }} /><col style={{ width: narrow ? 108 : 132 }} />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col"><input ref={headBox} type="checkbox" aria-label={allVisible ? 'Deselect shown rows' : 'Select shown rows'} checked={allVisible}
                    onChange={() => setSelected((s) => { const n = new Set(s); for (const t of visible) { if (allVisible) n.delete(t.id); else n.add(t.id); } return n; })} /></th>
                  <th scope="col" aria-sort={ariaSort('date')}><button type="button" onClick={() => sortBy('date')}>Date {sortIcon('date')}</button></th>
                  <th scope="col">Merchant and tags</th>
                  <th scope="col">Category</th>
                  <th scope="col">Card</th>
                  <th scope="col" className="n" aria-sort={ariaSort('amount')}><button type="button" onClick={() => sortBy('amount')}>Amount {sortIcon('amount')}</button></th>
                </tr>
              </thead>
              <tbody>
                {visible.map((t, i) => {
                  const m = monthOf(t.date), head = byDate && (i === 0 || monthOf(visible[i - 1].date) !== m), g = byMonth.get(m)!;
                  return (
                    <Fragment key={t.id}>
                      {head && (
                        <tr className="month">
                          <td colSpan={4}><span className="m">{monthLong(m)}</span><span className="c">{plural(g.n, 'transaction')}</span></td>
                          <td colSpan={2} className="n num">{money(g.spent)}</td>
                        </tr>
                      )}
                      <tr aria-selected={selected.has(t.id)}>
                        <td><input type="checkbox" checked={selected.has(t.id)} onChange={() => toggle(t.id)} aria-label={`Select ${t.merchant}, ${dayShort(t.date)}, ${money(t.amount)}`} /></td>
                        <td className="date num">{byDate ? dayShort(t.date) : t.date}</td>
                        <td>
                          <div className={`merchant-cell${narrow && t.tags.length ? ' stack' : ''}`}><span className="merchant" title={t.description}>{t.merchant}</span>{tagCell(t)}{noteButton(t)}</div>
                          {noteLine(t)}
                        </td>
                        <td>{catButton(t)}</td>
                        <td><span className="card-cell" title={card(t.cardId).name}><CardMark card={card(t.cardId)} /><span className={narrow ? 'num' : undefined}>{narrow ? card(t.cardId).last4 : card(t.cardId).short}</span></span></td>
                        <td className="n"><Amount t={t} /></td>
                      </tr>
                    </Fragment>
                  );
                })}
              </tbody>
            </table>}

            {phone && <ul className="tx-list" aria-label="Transactions">
              {visible.map((t, i) => {
                const m = monthOf(t.date), head = byDate && (i === 0 || monthOf(visible[i - 1].date) !== m), g = byMonth.get(m)!;
                return (
                  <Fragment key={t.id}>
                    {head && <li className="month"><b>{monthLong(m)}</b><span className="num">{money(g.spent)}</span></li>}
                    <li className={`tx-item${selected.has(t.id) ? ' selected' : ''}`}>
                      <input type="checkbox" checked={selected.has(t.id)} onChange={() => toggle(t.id)} aria-label={`Select ${t.merchant}, ${dayShort(t.date)}`} />
                      {catButton(t, true)}
                      <span className="name">{t.merchant}</span>
                      <Amount t={t} />
                      <span className="meta">{byDate ? dayShort(t.date) : t.date} · {t.category.name} · {card(t.cardId).short}</span>
                      {noteButton(t)}
                      {t.tags.length > 0 && tagCell(t)}
                      {noteLine(t)}
                    </li>
                  </Fragment>
                );
              })}
            </ul>}

            <div className="more">
              <span className="num">Showing 1–{count(visible.length)} of {count(filtered.length)}
                {allVisible && filtered.length > visible.length && selRows.length < filtered.length && (
                  <> · <button className="card-link" type="button" onClick={() => setSelected(new Set(filtered.map((t) => t.id)))}>Select all {count(filtered.length)}</button></>
                )}
              </span>
              {filtered.length > visible.length && <button className="btn" type="button" onClick={() => setLimit((l) => l + PAGE)}>Show {Math.min(PAGE, filtered.length - visible.length)} more</button>}
            </div>
          </>
        )}
      </section>

      {pick?.kind === 'cat' && (
        <CategoryPicker anchor={pick.anchor} current={pick.tx.categoryId} merchant={pick.tx.merchant} merchantCount={ledger.byMerchant.get(pick.tx.merchant)?.length ?? 0}
          onPick={(c, all) => setCategory([pick.tx.id], c, all ? pick.tx.merchant : undefined)} onClose={() => setPick(null)} />
      )}
      {pick?.kind === 'tags' && (
        <TagPicker anchor={pick.anchor} mode="toggle" selected={ledger.txById.get(pick.tx.id)?.tagIds ?? []}
          onToggle={(id, on) => (on ? addTag([pick.tx.id], id) : removeTag([pick.tx.id], id))} onClose={() => setPick(null)} />
      )}
      {pick?.kind === 'note' && (
        <NoteEditor anchor={pick.anchor} note={ledger.txById.get(pick.tx.id)?.note} label={`Note · ${pick.tx.merchant}, ${dayShort(pick.tx.date)}`}
          onSave={(text) => setNote(pick.tx.id, text)} onClose={() => setPick(null)} />
      )}
      {pick?.kind === 'bulk-cat' && (
        <CategoryPicker anchor={pick.anchor} onPick={(c) => setCategory(selIds, c)} onClose={() => setPick(null)} />
      )}
      {pick?.kind === 'bulk-add' && (
        <TagPicker anchor={pick.anchor} mode="add" onToggle={(id) => addTag(selIds, id)} onClose={() => setPick(null)} />
      )}
      {pick?.kind === 'bulk-remove' && (
        <TagPicker anchor={pick.anchor} mode="remove" onlyTags={selTags} onToggle={(id) => removeTag(selIds, id)} onClose={() => setPick(null)} />
      )}
    </>
  );
}
