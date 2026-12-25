import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import type { Card, Category, Hue, Tag } from '../data/types';
import { HUES, useStore, type ChartPrefs } from '../lib/store';

// ---------- small marks ----------

export function Tile({ category, size }: { category: Pick<Category, 'emoji' | 'color' | 'name'>; size?: 'sm' | 'lg' }) {
  return <span className={`tile hue-${category.color}${size ? ' ' + size : ''}`} aria-hidden="true">{category.emoji}</span>;
}

export function TagPill({ tag }: { tag: Tag }) {
  return <span className={`tagpill hue-${tag.color}`} title={tag.name}>{tag.name}</span>;
}

export function CardMark({ card, large }: { card: Card; large?: boolean }) {
  return <span className={`cardmark${large ? ' lg' : ''}`} style={{ '--art': card.art } as CSSProperties} aria-hidden="true" />;
}

/** the product's mark: two of the cards it tracks, fanned */
export function BrandMark({ size = 30 }: { size?: number }) {
  return (
    <svg className="brandmark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect x="2" y="10" width="22" height="15" rx="3.5" fill="var(--accent-soft)" />
      <rect x="8" y="5" width="22" height="15" rx="3.5" fill="var(--accent)" />
      <rect x="12" y="13.5" width="8" height="2.5" rx="1.25" fill="var(--surface)" />
    </svg>
  );
}

// ---------- popover ----------

export function Popover({ anchor, onClose, label, width = 300, children }: { anchor: HTMLElement; onClose: () => void; label: string; width?: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.getBoundingClientRect(), h = ref.current?.offsetHeight ?? 300, w = Math.min(width, innerWidth - 24);
      let top = r.bottom + 6;
      if (top + h > innerHeight - 12 && r.top - 6 - h > 12) top = r.top - 6 - h;
      top = Math.max(12, Math.min(top, innerHeight - h - 12));
      const left = Math.max(12, Math.min(r.left, innerWidth - w - 12));
      setPos({ top, left });
    };
    place();
    const ro = new ResizeObserver(place);
    if (ref.current) ro.observe(ref.current);
    return () => ro.disconnect();
  }, [anchor, width]);

  // focus the first control once the popover sits in place, without scrolling the page
  const placed = pos !== null;
  useEffect(() => {
    if (!placed) return;
    const el = ref.current?.querySelector<HTMLElement>('[data-autofocus]') ?? ref.current?.querySelector<HTMLElement>('button, input');
    el?.focus({ preventScroll: true });
  }, [placed]);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor.contains(t)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); anchor.focus(); } };
    const away = () => onClose();
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    window.addEventListener('resize', away);
    window.addEventListener('scroll', away);
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key); window.removeEventListener('resize', away); window.removeEventListener('scroll', away); };
  }, [anchor, onClose]);

  return createPortal(
    <div ref={ref} className="popover" role="dialog" aria-label={label} style={{ width, top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}>
      {children}
    </div>,
    document.body,
  );
}

/** keyboard for a search box over a list: arrows move, Enter picks */
function useActiveList(length: number) {
  const [active, setActive] = useState(0);
  useEffect(() => { setActive((a) => Math.min(a, Math.max(0, length - 1))); }, [length]);
  const onKeyDown = (e: React.KeyboardEvent, pick: (i: number) => void) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (length) pick(active); }
  };
  return { active, setActive, onKeyDown };
}

function useScrollActive(listRef: React.RefObject<HTMLDivElement | null>, active: number) {
  useEffect(() => { listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' }); }, [listRef, active]);
}

// ---------- category picker ----------

export function CategoryPicker({ anchor, current, merchant, merchantCount = 0, onPick, onClose }: {
  anchor: HTMLElement; current?: string; merchant?: string; merchantCount?: number;
  onPick: (categoryId: string, allFromMerchant: boolean) => void; onClose: () => void;
}) {
  const { ledger } = useStore();
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const list = useMemo(() => ledger.categories.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase())), [ledger.categories, q]);
  const { active, setActive, onKeyDown } = useActiveList(list.length);
  const listRef = useRef<HTMLDivElement>(null);
  useScrollActive(listRef, active);
  const id = useId();
  const pick = (i: number) => { onPick(list[i].id, all); onClose(); anchor.focus(); };

  return (
    <Popover anchor={anchor} onClose={onClose} label="Choose a category">
      <div className="search">
        <Search aria-hidden="true" />
        <input className="input" data-autofocus placeholder="Find a category" value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }}
          onKeyDown={(e) => onKeyDown(e, pick)} role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={list.length ? `${id}-${active}` : undefined} aria-label="Find a category" />
      </div>
      <div className="options" role="listbox" id={id} ref={listRef} aria-label="Categories">
        {list.map((c, i) => (
          <div key={c.id} id={`${id}-${i}`} data-index={i} role="option" aria-selected={c.id === current} className="option" data-active={i === active}
            onPointerEnter={() => setActive(i)} onClick={() => pick(i)}>
            <Tile category={c} size="sm" />
            <span>{c.name}</span>
            {c.id === current ? <Check className="check" aria-hidden="true" /> : !c.countsAsSpending ? <span className="hint">Not spending</span> : null}
          </div>
        ))}
        {!list.length && <p className="pop-empty">No category called “{q}”. Add one on Categories &amp; Tags.</p>}
      </div>
      {merchant && merchantCount > 1 && (
        <div className="pop-foot">
          <label><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Apply to all {merchantCount.toLocaleString('en-US')} from {merchant}</label>
        </div>
      )}
    </Popover>
  );
}

// ---------- tag picker ----------

export function TagPicker({ anchor, mode, selected = [], onlyTags, onToggle, onClose }: {
  anchor: HTMLElement;
  /** toggle: one transaction, stays open. add / remove: a selection, closes on pick */
  mode: 'toggle' | 'add' | 'remove';
  selected?: string[];
  onlyTags?: Tag[];
  onToggle: (tagId: string, on: boolean) => void;
  onClose: () => void;
}) {
  const { ledger, createTag } = useStore();
  const [q, setQ] = useState('');
  const source = onlyTags ?? ledger.tags;
  const query = q.trim();
  const list = source.filter((t) => t.name.toLowerCase().includes(query.toLowerCase()));
  const canCreate = mode !== 'remove' && query.length > 0 && !ledger.tags.some((t) => t.name.toLowerCase() === query.toLowerCase());
  const total = list.length + (canCreate ? 1 : 0);
  const { active, setActive, onKeyDown } = useActiveList(total);
  const listRef = useRef<HTMLDivElement>(null);
  useScrollActive(listRef, active);
  const id = useId();
  const done = () => { if (mode !== 'toggle') { onClose(); anchor.focus(); } };
  const pick = (i: number) => {
    if (i < list.length) { const t = list[i]; onToggle(t.id, mode === 'remove' ? false : mode === 'add' ? true : !selected.includes(t.id)); }
    else if (canCreate) { const tid = createTag(query); onToggle(tid, true); setQ(''); }
    done();
  };
  const label = mode === 'remove' ? 'Remove a tag' : mode === 'add' ? 'Add a tag' : 'Tags';

  return (
    <Popover anchor={anchor} onClose={onClose} label={label} width={280}>
      <div className="search">
        <Search aria-hidden="true" />
        <input className="input" data-autofocus placeholder={mode === 'remove' ? 'Find a tag' : 'Find or create a tag'} value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }}
          onKeyDown={(e) => onKeyDown(e, pick)} role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={total ? `${id}-${active}` : undefined} aria-label={label} />
      </div>
      <div className="options" role="listbox" id={id} ref={listRef} aria-label="Tags" aria-multiselectable={mode === 'toggle'}>
        {list.map((t, i) => (
          <div key={t.id} id={`${id}-${i}`} data-index={i} role="option" aria-selected={selected.includes(t.id)} className="option" data-active={i === active}
            onPointerEnter={() => setActive(i)} onClick={() => pick(i)}>
            <TagPill tag={t} />
            {mode === 'toggle' && selected.includes(t.id) && <Check className="check" aria-hidden="true" />}
          </div>
        ))}
        {canCreate && (
          <div id={`${id}-${list.length}`} data-index={list.length} role="option" aria-selected={false} className="option" data-active={active === list.length}
            onPointerEnter={() => setActive(list.length)} onClick={() => pick(list.length)}>
            <Plus width={16} height={16} aria-hidden="true" /> <span>Create “{query}”</span>
          </div>
        )}
        {!total && <p className="pop-empty">{mode === 'remove' ? 'None of these transactions has that tag.' : 'Type a name to create a tag.'}</p>}
      </div>
    </Popover>
  );
}

// ---------- colour and emoji ----------

export function ColorPicker({ anchor, value, onPick, onClose }: { anchor: HTMLElement; value: Hue; onPick: (h: Hue) => void; onClose: () => void }) {
  return (
    <Popover anchor={anchor} onClose={onClose} label="Choose a colour" width={240}>
      <div className="swatches">
        {HUES.map((h, i) => (
          <button key={h} type="button" className={`swatch hue-${h}`} aria-pressed={h === value} aria-label={h[0].toUpperCase() + h.slice(1)} data-autofocus={h === value || (i === 0 && !HUES.includes(value)) ? '' : undefined}
            onClick={() => { onPick(h); onClose(); anchor.focus(); }} />
        ))}
      </div>
    </Popover>
  );
}

// The picker for category emoji (the brief asks for emoji-tagged categories).
const EMOJI = ['🛒', '🍜', '🍕', '🥗', '☕', '🍷', '🍺', '🛍️', '👕', '🏠', '🛋️', '🔧', '🚕', '🚇', '⛽', '🚲', '✈️', '🏨', '🧳', '📺', '🎧', '🎮', '📚', '💡', '📱', '🌐', '💪', '💊', '🩺', '💈', '💅', '🎟️', '🎬', '🎁', '🐶', '👶', '🎓', '💼', '🧾', '🏦', '💳', '❤️', '🌱', '🧹', '🏷️', '⭐', '🗂️', '📥']; // taste-skill-ignore: category emoji picker, in the brief
const firstGrapheme = (s: string) => {
  const seg = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('en', { granularity: 'grapheme' }) : null;
  return seg ? ([...seg.segment(s.trim())][0]?.segment ?? '') : [...s.trim()][0] ?? '';
};

export function EmojiPicker({ anchor, onPick, onClose }: { anchor: HTMLElement; onPick: (e: string) => void; onClose: () => void }) {
  const [own, setOwn] = useState('');
  const choose = (e: string) => { onPick(e); onClose(); anchor.focus(); };
  return (
    <Popover anchor={anchor} onClose={onClose} label="Choose an emoji" width={300}>
      <div className="emoji-grid">
        {EMOJI.map((e, i) => <button key={e} type="button" data-autofocus={i === 0 ? '' : undefined} onClick={() => choose(e)} aria-label={`Use ${e}`}>{e}</button>)}
      </div>
      <form className="pop-foot" onSubmit={(ev) => { ev.preventDefault(); const g = firstGrapheme(own); if (g) choose(g); }}>
        <input className="input" style={{ flex: 1, height: 36 }} value={own} onChange={(e) => setOwn(e.target.value)} placeholder="Or type or paste one" aria-label="Your own emoji" />
        <button className="btn sm" type="submit" disabled={!firstGrapheme(own)}>Use</button>
      </form>
    </Popover>
  );
}

// ---------- chart settings ----------

/** a chart's settings: a small button in its header that opens on/off switches, saved per chart */
export function ChartSettings({ chart, label, options }: { chart: string; label: string; options: { key: keyof ChartPrefs; title: string; detail?: string }[] }) {
  const { chartPrefs, setChartPref } = useStore();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const prefs = chartPrefs(chart);
  return (
    <>
      <button type="button" className="btn ghost sm icon chart-settings" aria-label={`${label} settings`} aria-haspopup="dialog" aria-expanded={!!anchor}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}><SlidersHorizontal aria-hidden="true" /></button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} label={`${label} settings`} width={280}>
          <p className="pop-title">Show on the chart</p>
          {options.map((o) => (
            <label className="toggle-row" key={o.key}>
              <span>{o.title}{o.detail && <span className="sub">{o.detail}</span>}</span>
              <input type="checkbox" role="switch" className="switch" data-autofocus={o === options[0] ? '' : undefined}
                checked={prefs[o.key]} onChange={(e) => setChartPref(chart, o.key, e.target.checked)} />
            </label>
          ))}
        </Popover>
      )}
    </>
  );
}

// ---------- confirm ----------

export function Confirm({ title, body, action, onConfirm, onClose }: { title: string; body: ReactNode; action: string; onConfirm: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} className="confirm" onClose={onClose} aria-labelledby="confirm-title">
      <h2 id="confirm-title">{title}</h2>
      <p>{body}</p>
      <div className="actions">
        <button className="btn" type="button" autoFocus onClick={() => ref.current?.close()}>Cancel</button>
        <button className="btn danger solid" type="button" onClick={() => { onConfirm(); ref.current?.close(); }}>{action}</button>
      </div>
    </dialog>
  );
}

// ---------- note editor ----------

/** One transaction's note. Enter saves (Shift+Enter is ignored: notes are one line), Escape closes. */
export function NoteEditor({ anchor, note, label, onSave, onClose }: {
  anchor: HTMLElement; note?: string; label: string; onSave: (text: string) => void; onClose: () => void;
}) {
  const [text, setText] = useState(note ?? '');
  const save = (v: string) => { if (v.trim() !== (note ?? '')) onSave(v); onClose(); anchor.focus(); };
  return (
    <Popover anchor={anchor} onClose={onClose} label={label} width={340}>
      <form className="note-form" onSubmit={(e) => { e.preventDefault(); save(text); }}>
        <p className="pop-title">{label}</p>
        <textarea className="input" data-autofocus rows={3} maxLength={500} value={text} placeholder="What was this for?" aria-label="Note"
          onChange={(e) => setText(e.target.value.replace(/\n/g, ' '))}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(text); } }} />
        <div className="note-actions">
          {note && <button type="button" className="btn ghost sm danger" onClick={() => save('')}>Remove note</button>}
          <span className="grow" />
          <button type="button" className="btn ghost sm" onClick={() => { onClose(); anchor.focus(); }}>Cancel</button>
          <button type="submit" className="btn primary sm">Save</button>
        </div>
      </form>
    </Popover>
  );
}

// ---------- toast ----------

export function Toaster() {
  const { toast, dismissToast, undo } = useStore();
  const [hold, setHold] = useState(false);
  useEffect(() => {
    if (!toast || hold) return;
    const t = setTimeout(dismissToast, 7000);
    return () => clearTimeout(t);
  }, [toast, hold, dismissToast]);
  if (!toast) return null;
  return (
    <div className="toast" role="status" key={toast.id} onPointerEnter={() => setHold(true)} onPointerLeave={() => setHold(false)} onFocus={() => setHold(true)} onBlur={() => setHold(false)}>
      <span>{toast.message}</span>
      {toast.undoable && <button type="button" onClick={undo}>Undo</button>}
      <button type="button" className="x" onClick={dismissToast} aria-label="Dismiss"><X aria-hidden="true" /></button>
    </div>
  );
}
