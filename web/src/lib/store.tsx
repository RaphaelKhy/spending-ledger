// App state: the dataset plus the person's edits.
//
// Edits are a thin layer on top of the dataset: the category and tag lists, per-transaction category,
// tag and note overrides, and merchant rules ("apply to all from this merchant"). A transaction's
// category is resolved as: its own override, else its merchant's rule, else the category it arrived with.
//
// Where edits go depends on the data:
// - the real ledger (`serverEdits`): every action is also sent to the edit server (POST /api/edit),
//   which writes it to your rules files and replies with the rebuilt dataset. The layer only
//   shows an edit until that reply lands; then the new dataset replaces it. Undo asks the server.
// - the mock: the layer is the only copy, saved to localStorage, with undo kept here.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { dataset as initialDataset, DATASET_VERSION, serverEdits } from '../data/source';
import type { Card, Category, Dataset, Hue, Tag, Transaction } from '../data/types';
import { monthOf, monthRange } from './format';

export interface Edits {
  /** the dataset the per-transaction edits were made against */
  dataset?: string;
  categories: Category[];
  tags: Tag[];
  txCategory: Record<string, string>;
  txTags: Record<string, string[]>;
  merchantRules: Record<string, string>;
  /** dataset category ids seen at the last load: one not in here is new (from categories.csv) and is added */
  seenCategories?: string[];
  /** per-transaction notes; '' removes one */
  txNote?: Record<string, string>;
  /** card colours (#rrggbb) by card id; null goes back to the built-in one */
  cardArt?: Record<string, string | null>;
}

/** An edit as the edit server takes it (src/web-edits.ts `Op`). */
export type Op =
  | { op: 'setCategory'; ids: string[]; categoryId: string }
  | { op: 'setMerchantCategory'; merchant: string; categoryId: string }
  | { op: 'addTag' | 'removeTag'; ids: string[]; tagId: string }
  | { op: 'setTags'; id: string; tagIds: string[] }
  | { op: 'setNote'; id: string; note: string }
  | { op: 'createTag'; id: string; name: string; color: string }
  | { op: 'updateTag'; id: string; name?: string; color?: string }
  | { op: 'deleteTag'; id: string }
  | { op: 'createCategory'; name: string; emoji: string; color: string }
  | { op: 'updateCategory'; id: string; name?: string; emoji?: string; color?: string }
  | { op: 'deleteCategory'; id: string }
  | { op: 'setCardColor'; id: string; color: string | null };
/** `notice`: what the server couldn't do as the app's message said (shown in place of that message) */
type Reply = { ok: true; dataset: Dataset; undoable: boolean; notice?: string } | { ok: false; error: string };

export interface Tx extends Transaction {
  category: Category;
  tags: Tag[];
}

export interface Ledger {
  cards: Card[];
  cardById: Map<string, Card>;
  categories: Category[];
  categoryById: Map<string, Category>;
  tags: Tag[];
  tagById: Map<string, Tag>;
  /** newest first */
  txs: Tx[];
  txById: Map<string, Tx>;
  byMerchant: Map<string, Tx[]>;
  /** every statement month, oldest first, "YYYY-MM" */
  months: string[];
  through: string;
  /** a card's last statement date (falls back to `through`) */
  coveredThrough: (cardId: string) => string;
  /** months whose spending isn't final yet (see Dataset.incomplete) */
  incomplete: NonNullable<Dataset['incomplete']>;
}

const EDITS_KEY = 'spending-ledger:edits:v1';
const PREFS_KEY = 'spending-ledger:prefs';
export const HUES: Hue[] = ['blue', 'teal', 'green', 'olive', 'amber', 'orange', 'red', 'pink', 'brown', 'slate'];

/** the id the ledger export gives a category or tag name (src/export-web.ts `slug`) */
export const slugOf = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const datasetCategoryIds = (d: Dataset) => d.categories.map((c) => c.id);
/** the ledger's buckets for money that isn't spending (export-web.ts SYSTEM_CATEGORIES, less Uncategorized) */
const NON_SPENDING_BUCKETS = ['payment', 'transfer', 'cashback', 'excluded'];
const fresh = (d: Dataset): Edits => ({ dataset: DATASET_VERSION, categories: structuredClone(d.categories), tags: structuredClone(d.tags), txCategory: {}, txTags: {}, merchantRules: {}, seenCategories: datasetCategoryIds(d), txNote: {}, cardArt: {} });

/** dark ink on a light card, white on a dark one (src/export-web.ts `inkFor`) */
export function inkFor(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#17232d' : '#ffffff';
}
/** a card as the edits draw it */
function withArt(c: Card, e: Edits): Card {
  const defaultArt = c.defaultArt ?? c.art;
  if (!e.cardArt || !(c.id in e.cardArt)) return { ...c, defaultArt };
  const art = e.cardArt[c.id] ?? defaultArt;
  return { ...c, art, artInk: inkFor(art), defaultArt };
}

/** the edits saved in this browser, fitted to the dataset (mock mode only: the real ledger's edits live in the rules files) */
function load(dataset: Dataset): Edits {
  const fresh0 = () => fresh(dataset);
  try {
    const raw = localStorage.getItem(EDITS_KEY);
    if (!raw) return fresh0();
    const e = JSON.parse(raw) as Partial<Edits>;
    const ok = Array.isArray(e.categories) && Array.isArray(e.tags) && typeof e.txCategory === 'object' && typeof e.txTags === 'object' && typeof e.merchantRules === 'object';
    if (!ok) return fresh0();
    const edits = e as Edits;
    // edits made on the mock dataset don't carry over to the real ledger: its categories have other
    // ids, so the mock's list would leave every real row Uncategorized
    const isLedger = (v?: string) => v?.startsWith('ledger') ?? false;
    if (isLedger(edits.dataset) !== isLedger(DATASET_VERSION)) return fresh0();
    // rows from another dataset have other ids: keep the category and tag lists and the merchant rules
    // (they are keyed by id and merchant name), drop the per-transaction edits
    if (edits.dataset !== DATASET_VERSION) { edits.txCategory = {}; edits.txTags = {}; edits.dataset = DATASET_VERSION; }
    // built-in categories always exist; a category the dataset gained since the last load (added to
    // categories.csv) is added too, but one the person deleted here stays deleted
    const seen = new Set(edits.seenCategories ?? edits.categories.map((c) => c.id));
    // and one it lost (renamed or removed there) goes; categories made here were never "seen"
    if (edits.seenCategories) {
      const now = new Set(datasetCategoryIds(dataset));
      edits.categories = edits.categories.filter((c) => !seen.has(c.id) || now.has(c.id));
    }
    for (const c of dataset.categories) {
      if ((c.locked || !seen.has(c.id)) && !edits.categories.some((x) => x.id === c.id)) edits.categories.push(structuredClone(c));
    }
    edits.seenCategories = datasetCategoryIds(dataset);
    return edits;
  } catch {
    return fresh0();
  }
}
function persist(e: Edits) {
  try { localStorage.setItem(EDITS_KEY, JSON.stringify(e)); } catch { /* private mode or full: edits live for this session */ }
}

/** the category a row resolves to under a set of edits (before checking the category still exists) */
const rawCategory = (t: Transaction, e: Edits) => e.txCategory[t.id] ?? e.merchantRules[t.merchant] ?? t.categoryId;

export function resolve(e: Edits, dataset: Dataset): Ledger {
  const categoryById = new Map(e.categories.map((c) => [c.id, c]));
  const tagById = new Map(e.tags.map((t) => [t.id, t]));
  const uncategorized = categoryById.get('uncategorized')!;
  const txs: Tx[] = [];
  for (let i = dataset.transactions.length - 1; i >= 0; i--) {
    const t = dataset.transactions[i];
    const category = categoryById.get(rawCategory(t, e)) ?? uncategorized;
    const tagIds = (e.txTags[t.id] ?? t.tagIds).filter((id) => tagById.has(id));
    const note = e.txNote && t.id in e.txNote ? e.txNote[t.id] || undefined : t.note;
    txs.push({ ...t, categoryId: category.id, category, tagIds, tags: tagIds.map((id) => tagById.get(id)!), note });
  }
  const byMerchant = new Map<string, Tx[]>();
  for (const t of txs) { const list = byMerchant.get(t.merchant); if (list) list.push(t); else byMerchant.set(t.merchant, [t]); }
  const first = monthOf(dataset.transactions[0].date), last = monthOf(dataset.through);
  const cards = dataset.cards.map((c) => withArt(c, e));
  return {
    cards, cardById: new Map(cards.map((c) => [c.id, c])),
    categories: e.categories, categoryById, tags: e.tags, tagById,
    txs, txById: new Map(txs.map((t) => [t.id, t])), byMerchant, months: monthRange(first, last), through: dataset.through,
    coveredThrough: (cardId: string) => dataset.coverage?.[cardId] ?? dataset.through,
    incomplete: dataset.incomplete ?? {},
  };
}

// ---------------------------------------------------------------------------------------------

export type Theme = 'system' | 'light' | 'dark';
/** what a chart shows, chosen in its settings; saved per chart */
export interface ChartPrefs { average: boolean; labels: boolean }
const CHART_DEFAULTS: ChartPrefs = { average: true, labels: true };
interface Toast { id: number; message: string; undoable: boolean }

async function post(msg: object): Promise<Reply> {
  try {
    const res = await fetch('/api/edit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(msg) });
    return await res.json() as Reply;
  } catch {
    return { ok: false, error: 'Could not reach the edit server. Is the dev server running?' };
  }
}


interface Store {
  ledger: Ledger;
  edits: Edits;
  /** true when local browser edits differ from the loaded dataset (mock/demo mode only) */
  hasEdits: boolean;
  toast: Toast | null;
  dismissToast: () => void;
  notify: (message: string) => void;
  undo: () => void;
  theme: Theme;
  setTheme: (t: Theme) => void;
  chartPrefs: (chart: string) => ChartPrefs;
  setChartPref: (chart: string, key: keyof ChartPrefs, on: boolean) => void;
  /** set the category of rows; with `merchant`, every row from that merchant follows a saved rule */
  setCategory: (ids: string[], categoryId: string, merchant?: string) => void;
  addTag: (ids: string[], tagId: string) => void;
  removeTag: (ids: string[], tagId: string) => void;
  createTag: (name: string, color?: Hue) => string;
  updateTag: (id: string, patch: Partial<Omit<Tag, 'id'>>, message?: string) => void;
  deleteTag: (id: string) => void;
  createCategory: (c: Omit<Category, 'id' | 'countsAsSpending'>) => string;
  /** an empty note removes it */
  setNote: (id: string, note: string) => void;
  updateCategory: (id: string, patch: Partial<Omit<Category, 'id' | 'locked'>>, message?: string) => void;
  deleteCategory: (id: string) => void;
  removeRule: (merchant: string) => void;
  /** a card's colour as #rrggbb; null goes back to the built-in one */
  setCardColor: (id: string, color: string | null) => void;
  resetAll: () => void;
}

const Ctx = createContext<Store | null>(null);
export const useStore = () => { const s = useContext(Ctx); if (!s) throw new Error('useStore outside StoreProvider'); return s; };
export const useLedger = () => useStore().ledger;

const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function loadPrefs(): { theme: Theme; charts: Record<string, Partial<ChartPrefs>> } {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    return { theme: p.theme === 'light' || p.theme === 'dark' ? p.theme : 'system', charts: p.charts && typeof p.charts === 'object' ? p.charts : {} };
  } catch { return { theme: 'system', charts: {} }; }
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Dataset>(initialDataset);
  const dataRef = useRef(data); dataRef.current = data;
  const [edits, setEdits] = useState<Edits>(() => (serverEdits ? fresh(initialDataset) : load(initialDataset)));
  const history = useRef<Edits[]>([]);
  const [toast, setToast] = useState<Toast | null>(null);
  const [theme, setThemeState] = useState<Theme>(() => loadPrefs().theme);
  const [charts, setCharts] = useState<Record<string, Partial<ChartPrefs>>>(() => loadPrefs().charts);
  useEffect(() => { try { localStorage.setItem(PREFS_KEY, JSON.stringify({ theme, charts })); } catch { /* ignore */ } }, [theme, charts]);

  const ledger = useMemo(() => resolve(edits, data), [edits, data]);
  const latest = useRef(edits); latest.current = edits;
  const hasEdits = useMemo(() => {
    if (serverEdits) return false;
    if (
      Object.keys(edits.txCategory).length > 0 ||
      Object.keys(edits.txTags).length > 0 ||
      Object.keys(edits.merchantRules).length > 0
    ) return true;
    const baseTx = new Map(data.transactions.map((t) => [t.id, t]));
    if (Object.entries(edits.txNote ?? {}).some(([id, note]) => note !== (baseTx.get(id)?.note ?? ''))) return true;
    if (Object.entries(edits.cardArt ?? {}).some(([id, hex]) => hex !== null && hex !== data.cards.find((c) => c.id === id)?.art)) return true;
    return JSON.stringify(edits.categories) !== JSON.stringify(data.categories) || JSON.stringify(edits.tags) !== JSON.stringify(data.tags);
  }, [edits, data]);

  useEffect(() => { if (!serverEdits) persist(edits); }, [edits]);

  // edits go to the server one batch at a time, in order; when none is left in flight, the newest
  // dataset it sent replaces the shown one and the optimistic layer is dropped (a failed batch just
  // disappears from the screen that way)
  const queue = useRef(Promise.resolve());
  const inFlight = useRef(0);
  const settled = useRef<Dataset | null>(null);
  const request = useCallback((msg: object, after: (r: Reply) => void) => {
    inFlight.current++;
    queue.current = queue.current.then(async () => {
      const r = await post(msg);
      inFlight.current--;
      if (r.ok) settled.current = r.dataset;
      if (inFlight.current === 0) {
        const d = settled.current ?? dataRef.current;
        settled.current = null;
        dataRef.current = d;
        const f = fresh(d);
        latest.current = f;
        setData(d);
        setEdits(f);
      }
      after(r);
    });
  }, []);


  // theme: the saved choice, or the system's when it is "system", applied to <html data-theme>
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => { document.documentElement.dataset.theme = theme === 'system' ? (mq.matches ? 'dark' : 'light') : theme; };
    apply();
    if (theme !== 'system') return;
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);

  // every action builds on the latest edits, so two edits in one click (create a tag, then add it) both land
  const commit = useCallback((next: Edits, message: string | null, ops: Op[] = []) => {
    if (!serverEdits) history.current = [...history.current.slice(-19), latest.current];
    latest.current = next;
    setEdits(next);
    if (message) setToast({ id: Date.now(), message, undoable: !serverEdits || ops.length > 0 });
    if (serverEdits && ops.length) {
      request({ type: 'edit', ops }, (r) => {
        if (!r.ok) setToast({ id: Date.now(), message: `Not saved: ${r.error}`, undoable: false });
        else if (r.notice) setToast({ id: Date.now(), message: r.notice, undoable: r.undoable });
      });
    }
  }, [request]);

  const store = useMemo<Store>(() => {
    const cur = () => latest.current;
    const catName = (id: string) => cur().categories.find((c) => c.id === id)?.name ?? 'Uncategorized';
    const tagName = (id: string) => cur().tags.find((t) => t.id === id)?.name ?? 'tag';
    const rowsWord = (n: number) => (n === 1 ? '1 transaction' : `${n.toLocaleString('en-US')} transactions`);
    const baseById = new Map(data.transactions.map((t) => [t.id, t]));
    const tagsOf = (e: Edits, id: string) => { const known = new Set(e.tags.map((t) => t.id)); return (e.txTags[id] ?? baseById.get(id)?.tagIds ?? []).filter((t) => known.has(t)); };
    const merchantRows = (merchant: string) => data.transactions.filter((t) => t.merchant === merchant);
    /** a new id for a tag: the ledger keys tags by a readable slug, the mock by a random one */
    const newTagId = (name: string, e: Edits) => {
      if (!serverEdits) return uid('tag');
      const base = slugOf(name) || 'tag';
      let id = base;
      for (let n = 2; e.tags.some((t) => t.id === id); n++) id = `${base}-${n}`;
      return id;
    };

    return {
      ledger, edits, hasEdits, toast, theme,
      dismissToast: () => setToast(null),
      notify: (message) => setToast({ id: Date.now(), message, undoable: false }),
      setTheme: setThemeState,
      chartPrefs: (chart) => ({ ...CHART_DEFAULTS, ...charts[chart] }),
      setChartPref: (chart, key, on) => setCharts((c) => ({ ...c, [chart]: { ...c[chart], [key]: on } })),
      undo: () => {
        if (serverEdits) {
          setToast(null);
          request({ type: 'undo' }, (r) => setToast({ id: Date.now(), message: r.ok ? 'Undone' : `Couldn't undo: ${r.error}`, undoable: r.ok && r.undoable }));
          return;
        }
        const prev = history.current.pop();
        if (prev) { latest.current = prev; setEdits(prev); setToast({ id: Date.now(), message: 'Undone', undoable: false }); }
      },
      setCategory: (ids, categoryId, merchant) => {
        const e = cur();
        if (merchant) {
          const txCategory = { ...e.txCategory };
          const rows = merchantRows(merchant);
          for (const t of rows) delete txCategory[t.id];
          // the ledger files rows into Card payment, Transfers, Cash back or Excluded one by one: those buckets
          // aren't merchant defaults, so new rows from the merchant don't follow
          const follows = !serverEdits || !NON_SPENDING_BUCKETS.includes(categoryId);
          commit({ ...e, txCategory, merchantRules: { ...e.merchantRules, [merchant]: categoryId } }, `Moved all ${rowsWord(rows.length)} from ${merchant} to ${catName(categoryId)}. ${follows ? 'New ones will follow.' : "New ones won't follow."}`,
            [{ op: 'setMerchantCategory', merchant, categoryId }]);
          return;
        }
        const txCategory = { ...e.txCategory };
        for (const id of ids) {
          const base = baseById.get(id);
          if (!base) continue;
          const without = e.merchantRules[base.merchant] ?? base.categoryId;
          if (without === categoryId) delete txCategory[id]; else txCategory[id] = categoryId;
        }
        commit({ ...e, txCategory }, `Moved ${rowsWord(ids.length)} to ${catName(categoryId)}`, [{ op: 'setCategory', ids, categoryId }]);
      },
      addTag: (ids, tagId) => {
        const e = cur();
        const txTags = { ...e.txTags };
        const changed: string[] = [];
        for (const id of ids) { const had = tagsOf(e, id); if (!had.includes(tagId)) { txTags[id] = [...had, tagId]; changed.push(id); } }
        commit({ ...e, txTags }, changed.length ? `Tagged ${rowsWord(changed.length)} ${tagName(tagId)}` : `Already tagged ${tagName(tagId)}`,
          changed.length ? [{ op: 'addTag', ids: changed, tagId }] : []);
      },
      removeTag: (ids, tagId) => {
        const e = cur();
        const txTags = { ...e.txTags };
        const changed: string[] = [];
        for (const id of ids) { const had = tagsOf(e, id); if (had.includes(tagId)) { txTags[id] = had.filter((x) => x !== tagId); changed.push(id); } }
        commit({ ...e, txTags }, `Removed ${tagName(tagId)} from ${rowsWord(changed.length)}`, changed.length ? [{ op: 'removeTag', ids: changed, tagId }] : []);
      },
      createTag: (name, color) => {
        const e = cur();
        const id = newTagId(name, e);
        const used = new Set(e.tags.map((t) => t.color));
        const tag: Tag = { id, name: name.trim(), color: color ?? HUES.find((h) => !used.has(h)) ?? 'slate' };
        commit({ ...e, tags: [...e.tags, tag] }, `Created tag ${tag.name}`, [{ op: 'createTag', id, name: tag.name, color: tag.color }]);
        return id;
      },
      updateTag: (id, patch, message) => {
        const e = cur();
        commit({ ...e, tags: e.tags.map((t) => (t.id === id ? { ...t, ...patch } : t)) }, message ?? 'Saved', [{ op: 'updateTag', id, name: patch.name, color: patch.color }]);
      },
      deleteTag: (id) => {
        const e = cur();
        const txTags: Record<string, string[]> = {};
        for (const [k, v] of Object.entries(e.txTags)) txTags[k] = v.filter((x) => x !== id);
        commit({ ...e, tags: e.tags.filter((t) => t.id !== id), txTags }, `Deleted tag ${tagName(id)}`, [{ op: 'deleteTag', id }]);
      },
      createCategory: (c) => {
        const e = cur();
        // the ledger keys a category by its name (the server derives the same id)
        const id = serverEdits ? slugOf(c.name) : uid('cat');
        commit({ ...e, categories: [...e.categories.filter((x) => !x.locked), { ...c, id, countsAsSpending: true }, ...e.categories.filter((x) => x.locked)] }, `Added ${c.name}`,
          [{ op: 'createCategory', name: c.name, emoji: c.emoji, color: c.color }]);
        return id;
      },
      setNote: (id, note) => {
        const e = cur();
        const text = note.replace(/\s+/g, ' ').trim();
        commit({ ...e, txNote: { ...e.txNote, [id]: text } }, text ? 'Note saved' : 'Note removed', [{ op: 'setNote', id, note: text }]);
      },
      updateCategory: (id, patch, message) => {
        const e = cur();
        commit({ ...e, categories: e.categories.map((c) => (c.id === id ? { ...c, ...patch } : c)) }, message ?? 'Saved',
          [{ op: 'updateCategory', id, name: patch.name, emoji: patch.emoji, color: patch.color }]);
      },
      deleteCategory: (id) => {
        const e = cur();
        const cat = e.categories.find((c) => c.id === id);
        if (!cat || cat.locked) return;
        // every row in it moves to Uncategorized, including rows that were moved there by hand
        const txCategory = { ...e.txCategory };
        for (const t of resolve(e, data).txs) if (t.categoryId === id) txCategory[t.id] = 'uncategorized';
        const merchantRules = Object.fromEntries(Object.entries(e.merchantRules).filter(([, v]) => v !== id));
        commit({ ...e, categories: e.categories.filter((c) => c.id !== id), txCategory, merchantRules }, `Deleted ${cat.name}`, [{ op: 'deleteCategory', id }]);
      },
      removeRule: (merchant) => {
        const e = cur();
        const merchantRules = { ...e.merchantRules };
        delete merchantRules[merchant];
        commit({ ...e, merchantRules }, `Removed the rule for ${merchant}`);
      },
      setCardColor: (id, color) => {
        const e = cur();
        const card = data.cards.find((c) => c.id === id);
        if (!card) return;
        commit({ ...e, cardArt: { ...e.cardArt, [id]: color } }, color ? `${card.short} recoloured` : `${card.short} back to its issuer's colour`,
          [{ op: 'setCardColor', id, color }]);
      },
      resetAll: () => commit(fresh(data), 'All edits reset'),
    };
  }, [edits, data, ledger, hasEdits, toast, theme, charts, commit, request]);

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}
