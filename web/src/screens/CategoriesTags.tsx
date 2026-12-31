// Categories & Tags. Two-column settings: what each list is for on the left, the list on the right.
// Every control saves itself (the toast confirms, with Undo); deleting asks first and says what
// happens to the transactions.
import { useMemo, useState, type CSSProperties } from 'react';
import { Trash2 } from 'lucide-react';
import type { Category, Hue, Tag } from '../data/types';
import { HUES, useStore } from '../lib/store';
import { serverEdits } from '../data/source';
import { sumBy } from '../lib/ledger';
import { count, money, monthLong, plural } from '../lib/format';
import { href } from '../lib/router';
import { ColorPicker, Confirm, EmojiPicker, Tile } from '../components/ui';

type Open =
  | { kind: 'emoji'; id: string; anchor: HTMLElement }
  | { kind: 'color'; id: string; anchor: HTMLElement };
type Ask = { title: string; body: string; action: string; run: () => void };

const hueName = (h: Hue) => h[0].toUpperCase() + h.slice(1);
const NEW_EMOJI = '\u{1F3F7}\u{FE0F}'; // the default emoji for a new category: a label

function NameInput({ value, label, onCommit }: { value: string; label: string; onCommit: (v: string) => boolean }) {
  const [draft, setDraft] = useState(value);
  const [was, setWas] = useState(value);
  if (value !== was) { setWas(value); setDraft(value); }
  // read the field itself, so a blur that lands before React has re-rendered still commits what was typed
  const commit = (typed: string) => { const v = typed.trim(); if (!v || v === value || !onCommit(v)) setDraft(value); };
  return (
    <input className="name-input" value={draft} aria-label={label} maxLength={40} onChange={(e) => setDraft(e.target.value)} onBlur={(e) => commit(e.currentTarget.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setDraft(value); requestAnimationFrame(() => (e.target as HTMLInputElement).blur()); } }} />
  );
}

export function CategoriesTags() {
  const { ledger, edits, notify, createCategory, updateCategory, deleteCategory, createTag, updateTag, deleteTag, removeRule, resetAll } = useStore();
  const [open, setOpen] = useState<Open | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [newCat, setNewCat] = useState<{ name: string; emoji: string; color: Hue }>({ name: '', emoji: NEW_EMOJI, color: 'blue' });
  const [newTag, setNewTag] = useState<{ name: string; color: Hue }>({ name: '', color: 'green' });

  const catCount = useMemo(() => { const m = new Map<string, number>(); for (const t of ledger.txs) m.set(t.categoryId, (m.get(t.categoryId) ?? 0) + 1); return m; }, [ledger.txs]);
  const catSpend = useMemo(() => sumBy(ledger.txs, (t) => t.categoryId), [ledger.txs]);
  const tagCount = useMemo(() => { const m = new Map<string, number>(); for (const t of ledger.txs) for (const g of t.tagIds) m.set(g, (m.get(g) ?? 0) + 1); return m; }, [ledger.txs]);
  const tagSpend = useMemo(() => sumBy(ledger.txs, (t) => t.tagIds), [ledger.txs]);
  const spendCats = ledger.categories.filter((c) => c.countsAsSpending && !c.locked);
  const largest = [...spendCats].sort((a, b) => (catSpend.get(b.id) ?? 0) - (catSpend.get(a.id) ?? 0))[0];
  const busiest = [...spendCats].sort((a, b) => (catCount.get(b.id) ?? 0) - (catCount.get(a.id) ?? 0))[0];
  const rules = Object.entries(edits.merchantRules).sort(([a], [b]) => a.localeCompare(b));
  const edited = Object.keys(edits.txCategory).length + Object.keys(edits.txTags).length;

  const taken = (list: { id: string; name: string }[], name: string, except?: string) => list.some((x) => x.id !== except && x.name.toLowerCase() === name.toLowerCase());
  const renameCat = (c: Category, v: string) => {
    if (taken(ledger.categories, v, c.id)) { notify(`There is already a category called ${v}`); return false; }
    updateCategory(c.id, { name: v }, `Renamed ${c.name} to ${v}`); return true;
  };
  const renameTag = (g: Tag, v: string) => {
    if (taken(ledger.tags, v, g.id)) { notify(`There is already a tag called ${v}`); return false; }
    updateTag(g.id, { name: v }, `Renamed ${g.name} to ${v}`); return true;
  };
  const addCat = () => {
    const name = newCat.name.trim(); if (!name) return;
    if (taken(ledger.categories, name)) { notify(`There is already a category called ${name}`); return; }
    createCategory({ name, emoji: newCat.emoji, color: newCat.color });
    setNewCat({ name: '', emoji: NEW_EMOJI, color: HUES[(HUES.indexOf(newCat.color) + 3) % HUES.length] });
  };
  const addTagNow = () => {
    const name = newTag.name.trim(); if (!name) return;
    if (taken(ledger.tags, name)) { notify(`There is already a tag called ${name}`); return; }
    createTag(name, newTag.color);
    setNewTag({ name: '', color: HUES[(HUES.indexOf(newTag.color) + 3) % HUES.length] });
  };
  const toggle = (o: Open) => setOpen((cur) => (cur && cur.anchor === o.anchor ? null : o));
  const isOpen = (kind: Open['kind'], id: string) => open?.kind === kind && open.id === id;
  const usage = (n: number, spent: number | null, to?: string) => {
    const inner = <><b className="num">{spent === null ? 'Not spending' : money(spent)}</b><span className="num">{plural(n, 'transaction')}</span></>;
    return to ? <a className="usage" href={to}>{inner}</a> : <span className="usage">{inner}</span>;
  };

  const emojiTarget = open?.kind === 'emoji' ? open.id : null;
  const colorTarget = open?.kind === 'color' ? open.id : null;
  const colorValue: Hue = colorTarget === 'new-cat' ? newCat.color : colorTarget === 'new-tag' ? newTag.color
    : (ledger.categoryById.get(colorTarget ?? '')?.color ?? ledger.tagById.get(colorTarget ?? '')?.color ?? 'blue');

  return (
    <>
      <div className="title-row">
        <div>
          <h1>Categories &amp; Tags</h1>
          <p className="sub">{plural(ledger.categories.length, 'category', 'categories')} and {plural(ledger.tags.length, 'tag')}, saved {serverEdits ? 'on this computer' : 'in this browser'}.{edited > 0 ? ` ${plural(edited, 'transaction')} edited by hand.` : ''}</p>
        </div>
      </div>

      <div className="ct-grid">
        <section className="panel" aria-labelledby="cats-h">
          <div className="panel-head"><h2 id="cats-h">Categories</h2><span className="meta">{count(ledger.categories.length)} in all, {count(ledger.categories.filter((c) => c.locked).length)} built in</span></div>
          <p className="panel-desc">Every transaction sits in one. Card payments stay out of every spending total; Uncategorized holds what still needs sorting.</p>
          <div className="edit-list">
            {ledger.categories.map((c) => (
              <div className="edit-row" key={c.id}>
                <button type="button" className={`tile lg tile-btn hue-${c.color}`} aria-label={`Emoji for ${c.name}: ${c.emoji}. Change`} aria-haspopup="dialog" aria-expanded={isOpen('emoji', c.id)}
                  onClick={(e) => toggle({ kind: 'emoji', id: c.id, anchor: e.currentTarget })}>{c.emoji}</button>
                <NameInput value={c.name} label={`Name of ${c.name}`} onCommit={(v) => renameCat(c, v)} />
                <button type="button" className={`color-btn hue-${c.color}`} aria-label={`Colour of ${c.name}: ${hueName(c.color)}. Change`} aria-haspopup="dialog" aria-expanded={isOpen('color', c.id)}
                  onClick={(e) => toggle({ kind: 'color', id: c.id, anchor: e.currentTarget })}><i aria-hidden="true" /><span className="hue-name">{hueName(c.color)}</span></button>
                {usage(catCount.get(c.id) ?? 0, c.countsAsSpending ? catSpend.get(c.id) ?? 0 : null, href('/transactions', { cat: c.id }))}
                {c.locked ? <span className="lock-note" title="Built in, so it cannot be deleted">Built in</span> : (
                  <button type="button" className="btn ghost sm icon" aria-label={`Delete ${c.name}`}
                    onClick={() => {
                      const n = catCount.get(c.id) ?? 0, r = rules.filter(([, v]) => v === c.id).length;
                      setAsk({ title: `Delete ${c.name}?`, action: 'Delete category', run: () => deleteCategory(c.id),
                        body: `${n ? `Its ${plural(n, 'transaction')} move to Uncategorized.` : 'No transactions use it.'}${r ? ` ${plural(r, 'merchant rule')} that file into it will be removed.` : ''} Undo puts it back.` });
                    }}><Trash2 aria-hidden="true" /></button>
                )}
              </div>
            ))}
            <form className="add-row" onSubmit={(e) => { e.preventDefault(); addCat(); }}>
              <button type="button" className={`tile lg tile-btn hue-${newCat.color}`} aria-label={`Emoji for the new category: ${newCat.emoji}. Change`} aria-haspopup="dialog" aria-expanded={isOpen('emoji', 'new-cat')}
                onClick={(e) => toggle({ kind: 'emoji', id: 'new-cat', anchor: e.currentTarget })}>{newCat.emoji}</button>
              <input className="input" placeholder="New category" aria-label="New category name" maxLength={40} value={newCat.name} onChange={(e) => setNewCat({ ...newCat, name: e.target.value })} />
              <button type="button" className={`color-btn hue-${newCat.color}`} aria-label={`Colour of the new category: ${hueName(newCat.color)}. Change`} aria-haspopup="dialog" aria-expanded={isOpen('color', 'new-cat')}
                onClick={(e) => toggle({ kind: 'color', id: 'new-cat', anchor: e.currentTarget })}><i aria-hidden="true" /><span className="hue-name">{hueName(newCat.color)}</span></button>
              <button className="btn primary" type="submit" disabled={!newCat.name.trim()}>Add category</button>
            </form>
          </div>
        </section>

        <div className="ct-side">
        <section className="panel" aria-labelledby="tags-h">
          <div className="panel-head"><h2 id="tags-h">Tags</h2><span className="meta">On {plural(ledger.txs.filter((t) => t.tagIds.length).length, 'transaction')}</span></div>
          <p className="panel-desc">Any number per transaction, across categories and cards: a trip, a project, what work pays back.</p>
          <div className="edit-list">
            {ledger.tags.map((g) => (
              <div className="edit-row tagrow" key={g.id}>
                <button type="button" className={`tile lg tile-btn hue-${g.color}`} aria-label={`Colour of ${g.name}: ${hueName(g.color)}. Change`} aria-haspopup="dialog" aria-expanded={isOpen('color', g.id)}
                  onClick={(e) => toggle({ kind: 'color', id: g.id, anchor: e.currentTarget })}>
                  <span style={{ width: 12, height: 12, borderRadius: 6, background: 'var(--hue-ink)' } as CSSProperties} aria-hidden="true" />
                </button>
                <NameInput value={g.name} label={`Name of tag ${g.name}`} onCommit={(v) => renameTag(g, v)} />
                {usage(tagCount.get(g.id) ?? 0, tagSpend.get(g.id) ?? 0, href('/transactions', { tag: g.id }))}
                <button type="button" className="btn ghost sm icon" aria-label={`Delete tag ${g.name}`}
                  onClick={() => { const n = tagCount.get(g.id) ?? 0; setAsk({ title: `Delete ${g.name}?`, action: 'Delete tag', run: () => deleteTag(g.id), body: `${n ? `It comes off ${plural(n, 'transaction')}. Their categories stay as they are.` : 'No transactions carry it.'} Undo puts it back.` }); }}>
                  <Trash2 aria-hidden="true" />
                </button>
              </div>
            ))}
            {!ledger.tags.length && <p className="empty">No tags yet.</p>}
            <form className="add-row tagrow" onSubmit={(e) => { e.preventDefault(); addTagNow(); }}>
              <button type="button" className={`tile lg tile-btn hue-${newTag.color}`} aria-label={`Colour of the new tag: ${hueName(newTag.color)}. Change`} aria-haspopup="dialog" aria-expanded={isOpen('color', 'new-tag')}
                onClick={(e) => toggle({ kind: 'color', id: 'new-tag', anchor: e.currentTarget })}>
                <span style={{ width: 12, height: 12, borderRadius: 6, background: 'var(--hue-ink)' }} aria-hidden="true" />
              </button>
              <input className="input" placeholder="New tag" aria-label="New tag name" maxLength={40} value={newTag.name} onChange={(e) => setNewTag({ ...newTag, name: e.target.value })} />
              <button className="btn" type="submit" disabled={!newTag.name.trim()}>Add tag</button>
            </form>
          </div>
        </section>

        {!serverEdits && (
        <section className="panel" aria-labelledby="rules-h">
          <div className="panel-head"><h2 id="rules-h">Merchant rules</h2><span className="meta">{plural(rules.length, 'rule')}</span></div>
          <p className="panel-desc">Made by “Apply to all from this merchant”. New transactions from that merchant get the same category.</p>
          <div className="edit-list">
            {rules.map(([merchant, catId]) => {
              const c = ledger.categoryById.get(catId);
              const n = ledger.byMerchant.get(merchant)?.length ?? 0;
              return (
                <div className="rule-row" key={merchant}>
                  <span><a className="card-link" href={href('/transactions', { merchant })}>{merchant}</a> <span className="muted num">· {plural(n, 'transaction')}</span></span>
                  {c && <span className="to"><span className="muted">to</span> <Tile category={c} size="sm" /> {c.name}</span>}
                  <button className="btn ghost sm" type="button" onClick={() => removeRule(merchant)}>Remove</button>
                </div>
              );
            })}
            {!rules.length && <p className="empty">No rules yet.</p>}
          </div>
        </section>
        )}

        <section className="panel" aria-labelledby="glance-h">
          <div className="panel-head"><h2 id="glance-h">Since {monthLong(ledger.months[0])}</h2></div>
          <dl className="kv" style={{ marginTop: 0 }}>
            {largest && <div><dt>Largest</dt><dd><Tile category={largest} size="sm" /> {largest.name}, {money(catSpend.get(largest.id) ?? 0)}</dd></div>}
            {busiest && <div><dt>Most used</dt><dd><Tile category={busiest} size="sm" /> {busiest.name}, {plural(catCount.get(busiest.id) ?? 0, 'transaction')}</dd></div>}
            <div><dt>Waiting for a category</dt><dd><a className="card-link" href={href('/transactions', { cat: 'uncategorized' })}>{plural(catCount.get('uncategorized') ?? 0, 'transaction')}</a></dd></div>
          </dl>
        </section>

{serverEdits ? (
          <section className="panel" aria-labelledby="saved-h">
            <div className="panel-head"><h2 id="saved-h">Where edits go</h2></div>
            <p className="panel-desc">Every change here and on Transactions is saved to the rules files in your data folder, so <code>bin/spending rebuild</code> keeps it. “Apply to all from this merchant” sets the merchant’s category in merchants.csv. Each session first copies them to Ledger/rules-backups.</p>
          </section>
        ) : (
                <section className="panel" aria-labelledby="reset-h">
          <div className="panel-head"><h2 id="reset-h">Start over</h2></div>
          <p className="panel-desc">Puts back the original categories and tags and clears every change. {edited || rules.length ? `${plural(edited, 'edited transaction')} and ${plural(rules.length, 'rule')} would be cleared.` : 'Nothing has been changed yet.'}</p>
          <button className="btn danger" type="button"
            onClick={() => setAsk({ title: 'Reset all edits?', action: 'Reset everything', run: resetAll, body: 'Categories, tags, rules and every hand-made change go back to how they first came in. Undo puts them back until you reload.' })}>Reset all edits</button>
        </section>
        )}
        </div>
      </div>

      {open?.kind === 'emoji' && (
        <EmojiPicker anchor={open.anchor} onClose={() => setOpen(null)}
          onPick={(e) => { if (emojiTarget === 'new-cat') setNewCat({ ...newCat, emoji: e }); else if (emojiTarget) updateCategory(emojiTarget, { emoji: e }, `${ledger.categoryById.get(emojiTarget)?.name} now uses ${e}`); }} />
      )}
      {open?.kind === 'color' && (
        <ColorPicker anchor={open.anchor} value={colorValue} onClose={() => setOpen(null)}
          onPick={(h) => {
            if (colorTarget === 'new-cat') setNewCat({ ...newCat, color: h });
            else if (colorTarget === 'new-tag') setNewTag({ ...newTag, color: h });
            else if (colorTarget && ledger.categoryById.has(colorTarget)) updateCategory(colorTarget, { color: h }, `${ledger.categoryById.get(colorTarget)!.name} is now ${hueName(h).toLowerCase()}`);
            else if (colorTarget) updateTag(colorTarget, { color: h }, `${ledger.tagById.get(colorTarget)!.name} is now ${hueName(h).toLowerCase()}`);
          }} />
      )}
      {ask && <Confirm title={ask.title} body={ask.body} action={ask.action} onConfirm={ask.run} onClose={() => setAsk(null)} />}
    </>
  );
}
