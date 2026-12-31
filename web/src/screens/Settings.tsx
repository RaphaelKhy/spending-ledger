// Settings: sections that fold up (open ones are remembered in this browser). Bank accounts and Cards: the colour each card is drawn in (the sidebar, Overview's "By card", Transactions).
// A preset or any custom colour; every change saves itself (the toast confirms, with Undo), and
// "Issuer colour" goes back to the one the card came with.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Check, ChevronDown, Pipette } from 'lucide-react';
import type { Card } from '../data/types';
import { inkFor, useStore } from '../lib/store';
import { isDemoBuild, serverEdits } from '../data/source';
import { plural } from '../lib/format';
import { href } from '../lib/router';
import { CardMark } from '../components/ui';

/** colours real cards come in */
const PRESETS: { name: string; hex: string }[] = [
  { name: 'Graphite', hex: '#24313d' }, { name: 'Black', hex: '#121417' }, { name: 'Navy', hex: '#123a5e' },
  { name: 'Blue', hex: '#1f6fb2' }, { name: 'Sky', hex: '#9cc0d8' }, { name: 'Teal', hex: '#1d7f86' },
  { name: 'Green', hex: '#2f6b4f' }, { name: 'Purple', hex: '#4b3a78' }, { name: 'Burgundy', hex: '#6e1f2f' },
  { name: 'Orange', hex: '#d9692b' }, { name: 'Rose gold', hex: '#d6a19b' }, { name: 'Gold', hex: '#c9a24c' },
  { name: 'Silver', hex: '#b7c2cb' }, { name: 'White', hex: '#eef0f2' },
];

function CardRow({ card, uses }: { card: Card; uses: number }) {
  const { setCardColor } = useStore();
  const original = card.defaultArt ?? null;
  const custom = original !== null && card.art !== original;
  // what the colour well shows while it is open; saved when the system picker closes
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? card.art;
  const well = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = well.current;
    if (!el) return;
    // the native "change" fires once, when the picker closes (React's onChange fires on every move)
    const done = () => { const v = el.value.toLowerCase(); setDraft(null); if (v !== card.art) setCardColor(card.id, v); };
    el.addEventListener('change', done);
    return () => el.removeEventListener('change', done);
  }, [card.id, card.art, setCardColor]);

  const pick = (hex: string) => { if (hex !== card.art) setCardColor(card.id, hex); };
  const preset = PRESETS.find((p) => p.hex === shown);

  return (
    <div className="card-row">
      <span className="card-preview">
        <CardMark card={{ ...card, art: shown }} large />
      </span>
      <span className="card-id">
        <a className="name card-link" href={href('/transactions', { card: card.id })}>{card.short}</a>
        <span className="sub">{card.issuer} · ending <span className="num">{card.last4}</span> · <span className="num">{plural(uses, 'transaction')}</span></span>
      </span>
      <div className="card-colors" role="group" aria-label={`Colour of ${card.short}`}>
        {PRESETS.map((p) => (
          <button key={p.hex} type="button" className="art-swatch" style={{ '--art': p.hex, '--ink': inkFor(p.hex) } as CSSProperties}
            aria-pressed={shown === p.hex} aria-label={p.name} title={p.name} onClick={() => pick(p.hex)}>
            {shown === p.hex && <Check aria-hidden="true" />}
          </button>
        ))}
        <label className={`art-swatch custom${!preset ? ' on' : ''}`} style={!preset ? { '--art': shown, '--ink': inkFor(shown) } as CSSProperties : undefined} title="Custom colour">
          <input ref={well} type="color" value={shown} aria-label={`Custom colour for ${card.short}`} onChange={(e) => setDraft(e.target.value.toLowerCase())} />
          <Pipette aria-hidden="true" />
        </label>
      </div>
      <span className="card-meta">
        <span className="hex num">{preset ? preset.name : shown.toUpperCase()}</span>
        {custom
          ? <button type="button" className="btn ghost sm" onClick={() => setCardColor(card.id, null)}>Issuer colour</button>
          : <span className="lock-note">{original !== null ? 'Default colour' : ''}</span>}
      </span>
    </div>
  );
}

const OPEN_KEY = 'spending-ledger:settings-open';
const readOpen = (): string[] => {
  try {
    const raw = localStorage.getItem(OPEN_KEY);
    if (raw === null) return isDemoBuild ? ['cards'] : [];
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch { return isDemoBuild ? ['cards'] : []; }
};

/** a settings section that folds up; which ones are open is remembered in this browser */
function Section({ id, title, meta, preview, children }: { id: string; title: string; meta?: ReactNode; preview?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(() => readOpen().includes(id));
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try { localStorage.setItem(OPEN_KEY, JSON.stringify([...readOpen().filter((x) => x !== id), ...(next ? [id] : [])])); } catch { /* ignore */ }
  };
  return (
    <section className={`panel fold${open ? ' open' : ''}`} aria-labelledby={`${id}-h`}>
      <h2 className="fold-head" id={`${id}-h`}>
        <button type="button" aria-expanded={open} aria-controls={`${id}-body`} onClick={toggle}>
          <ChevronDown className="chev" aria-hidden="true" />
          <span className="fold-title">{title}</span>
          {!open && preview}
          {meta && <span className="meta">{meta}</span>}
        </button>
      </h2>
      <div className="fold-body" id={`${id}-body`} hidden={!open}>{children}</div>
    </section>
  );
}

export function Settings() {
  const { ledger } = useStore();
  const uses = new Map<string, number>();
  for (const t of ledger.txs) uses.set(t.cardId, (uses.get(t.cardId) ?? 0) + 1);
  const banks = ledger.cards.filter((c) => c.kind === 'bank'), cards = ledger.cards.filter((c) => c.kind !== 'bank');
  const recoloured = (list: Card[]) => list.filter((c) => c.defaultArt && c.art !== c.defaultArt).length;
  const group = (id: string, title: string, list: Card[], noun: string, desc: string) => list.length > 0 && (
    <Section id={id} title={title} meta={<>{plural(list.length, noun)}{recoloured(list) ? `, ${recoloured(list)} recoloured` : ''}</>}
      preview={<span className="fold-preview" aria-hidden="true">{list.map((c) => <CardMark key={c.id} card={c} />)}</span>}>
      <p className="panel-desc">{desc}</p>
      <div className="edit-list">
        {list.map((c) => <CardRow key={c.id} card={c} uses={uses.get(c.id) ?? 0} />)}
      </div>
    </Section>
  );

  return (
    <>
      <div className="title-row">
        <div>
          <h1>Settings</h1>
          <p className="sub">{serverEdits ? 'Saved to the rules files in your data folder.' : 'Saved in this browser.'}</p>
        </div>
      </div>

      <div className="settings-list">
        {group('banks', 'Bank accounts', banks, 'account', 'Checking accounts whose debit card, Zelle and check spending counts. The colour marks them in the sidebar, on Overview and in Transactions.')}
        {group('cards', 'Cards', cards, 'card', "The colour of each card in the sidebar, on Overview and in Transactions. Pick one close to the real card so it's easy to spot at a glance.")}
      </div>
    </>
  );
}
