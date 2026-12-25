// Edits made in the web app, applied to the hand-kept rules files. The web app speaks in its own
// terms (category ids like "groceries", buckets like "transfer" or "excluded", a merchant's display
// name); this module translates each operation into rows of categories.csv, tags.csv, merchants.csv,
// merchant-aliases.csv and overrides.csv, so `spending rebuild` and the CLI see exactly what the app shows.
//
// All operations of a batch are applied in memory and written together. The caller (web-server.ts)
// rebuilds afterwards, which also validates the result through loadRules().

import { join } from 'node:path';
import { readCsvObjects, writeCsvObjects } from './csv.ts';
import { defaultKind, matchAlias, normalizeDescription } from './enrich.ts';
import { HUES, slug, SYSTEM_CATEGORIES, webMerchant } from './export-web.ts';
import type { Ledger } from './ledger.ts';
import { RULES_DIR } from './paths.ts';
import type { Alias } from './rules.ts';
import { isCard, SPENDING_KINDS, type Kind, type Transaction } from './types.ts';

export type Op =
  /** move rows to a category or a bucket (web category id) */
  | { op: 'setCategory'; ids: string[]; categoryId: string }
  /** "apply to all from this merchant": the merchant's default category, so new rows follow too */
  | { op: 'setMerchantCategory'; merchant: string; categoryId: string }
  | { op: 'addTag'; ids: string[]; tagId: string }
  | { op: 'removeTag'; ids: string[]; tagId: string }
  | { op: 'setTags'; id: string; tagIds: string[] }
  /** an empty note removes it */
  | { op: 'setNote'; id: string; note: string }
  | { op: 'createTag'; id: string; name: string; color: string }
  | { op: 'updateTag'; id: string; name?: string; color?: string }
  | { op: 'deleteTag'; id: string }
  | { op: 'createCategory'; name: string; emoji: string; color: string }
  | { op: 'updateCategory'; id: string; name?: string; emoji?: string; color?: string }
  | { op: 'deleteCategory'; id: string }
  /** a card's colour as #rrggbb; null goes back to the built-in one */
  | { op: 'setCardColor'; id: string; color: string | null };

type Row = Record<string, string>;
const COLUMNS = {
  categories: ['category', 'group', 'emoji', 'color'],
  tags: ['tag', 'label', 'color'],
  merchants: ['merchant_id', 'name', 'default_category'],
  aliases: ['pattern', 'merchant_id', 'kind', 'counterparty', 'applies_to', 'excluded'],
  cards: ['account_id', 'color'],
  overrides: ['txn_id', 'account_id', 'date', 'amount_cents', 'excerpt', 'category', 'kind', 'merchant_id', 'tags', 'note', 'excluded'],
} as const;
type FileKey = keyof typeof COLUMNS;
const FILE_NAMES: Record<FileKey, string> = {
  categories: 'categories.csv', tags: 'tags.csv', merchants: 'merchants.csv', aliases: 'merchant-aliases.csv', cards: 'cards.csv', overrides: 'overrides.csv',
};
const EDIT_FIELDS = ['category', 'kind', 'merchant_id', 'tags', 'note', 'excluded'] as const;

export class EditError extends Error {}
const fail = (msg: string): never => { throw new EditError(msg); };

/** an alias row as matchAlias reads it (the same fields loadRules parses) */
const asAlias = (r: Row): Alias => ({
  pattern: (r['pattern'] ?? '').trim().toLowerCase(), merchantId: r['merchant_id']?.trim() || null,
  kind: (r['kind']?.trim() || null) as Kind | null, counterparty: r['counterparty']?.trim() || null,
  appliesTo: (r['applies_to']?.trim() || 'any') as Alias['appliesTo'], excluded: r['excluded']?.trim() === 'true',
});

/**
 * `renames` maps a category's old web id to its new one (ids follow names). The edit server keeps it
 * across batches, so an edit the app queued before a rename's reply arrived still finds its category.
 * Returns notices for the person editing: what didn't go as the app's message promised.
 */
export function applyOps(ops: readonly Op[], l: Ledger, dir = RULES_DIR, renames = new Map<string, string>()): string[] {
  const notices: string[] = [];
  const f = Object.fromEntries((Object.keys(COLUMNS) as FileKey[]).map((k) => [k, readCsvObjects(join(dir, FILE_NAMES[k]))])) as Record<FileKey, Row[]>;
  const txById = new Map(l.enriched.txns.map((t) => [t.txnId, t]));
  const tx = (id: string): Transaction => txById.get(id) ?? fail(`unknown transaction ${id}`);

  // ---- helpers over the in-memory files
  const byId = (id: string): Row | undefined => f.categories.find((c) => c['category'] !== 'Other' && slug(c['category']!) === id);
  const categoryByWebId = (id: string): Row | undefined => {
    for (let n = 0; n < 50; n++) { const c = byId(id); if (c) return c; const next = renames.get(id); if (!next) return undefined; id = next; }
    return undefined;
  };
  const categoryName = (webId: string): string => (webId === 'uncategorized' ? 'Other' : categoryByWebId(webId)?.['category'] ?? fail(`unknown category ${webId}`));
  const tagExists = (id: string): boolean => f.tags.some((t) => t['tag'] === id);
  const checkHue = (c: string): string => ((HUES as readonly string[]).includes(c) ? c : fail(`unknown color ${c}`));
  /** the override row for a transaction (one that re-attached under an older id counts), created on demand */
  const overrideRow = (t: Transaction): Row => {
    const key = l.enriched.attach.byTxn.get(t.txnId)?.txnId ?? t.txnId;
    let row = f.overrides.find((r) => r['txn_id'] === key);
    if (!row) {
      row = Object.fromEntries(COLUMNS.overrides.map((c) => [c, ''])) as Row;
      Object.assign(row, { txn_id: t.txnId, account_id: t.accountId, date: t.date, amount_cents: String(t.amount), excerpt: t.description.slice(0, 40) });
      f.overrides.push(row);
    }
    return row;
  };
  const ruled = (t: Transaction) => l.enriched.ruled.get(t.txnId)!;
  /** the kind a row gets when it moves into a spending category */
  const spendingKind = (t: Transaction): Kind => {
    if (SPENDING_KINDS.has(t.kind)) return t.kind;
    if (t.amount < 0) return 'purchase';
    return isCard(l.accounts.get(t.accountId)!.type) ? 'refund' : 'reimbursement';
  };
  /** write a field only where it differs from what the rules alone give */
  const setKind = (row: Row, t: Transaction, k: Kind) => { row['kind'] = k === ruled(t).kind ? '' : k; };
  const setExcluded = (row: Row, t: Transaction, on: boolean) => { row['excluded'] = on === ruled(t).excluded ? '' : String(on); };
  const rowTags = (row: Row): string[] => (row['tags'] ?? '').split(';').map((x) => x.trim()).filter(Boolean);

  /** how many transactions outside `skip` would come out with another merchant, kind, counterparty or
   *  exclusion if the alias rows were `after` instead of what they are now (overrides still win) */
  let normalized: Map<string, string> | undefined;
  const othersChanged = (after: readonly Row[], pattern: string, skip: ReadonlySet<string>): number => {
    normalized ??= new Map(l.enriched.txns.map((t) => [t.txnId, normalizeDescription(t.description)]));
    const now = f.aliases.map(asAlias), next = after.map(asAlias);
    let n = 0;
    for (const t of l.enriched.txns) {
      const text = normalized.get(t.txnId)!;
      if (skip.has(t.txnId) || !text.includes(pattern)) continue;
      const acct = l.accounts.get(t.accountId)!;
      const a = matchAlias(now, text, acct), b = matchAlias(next, text, acct);
      const o = l.enriched.attach.byTxn.get(t.txnId);
      const differs = (o?.merchantId ?? a?.merchantId ?? null) !== (o?.merchantId ?? b?.merchantId ?? null)
        || (o?.kind ?? a?.kind ?? null) !== (o?.kind ?? b?.kind ?? null)
        || (o?.excluded ?? a?.excluded ?? false) !== (o?.excluded ?? b?.excluded ?? false)
        || (a?.counterparty ?? null) !== (b?.counterparty ?? null);
      if (differs) n++;
    }
    return n;
  };

  const moveRow = (t: Transaction, webId: string) => {
    const row = overrideRow(t);
    if (webId === 'excluded') { setExcluded(row, t, true); return; }
    setExcluded(row, t, false);
    if (webId === 'payment' || webId === 'cashback' || webId === 'transfer') {
      const k: Kind = webId === 'payment' ? 'card_payment' : webId === 'cashback' ? 'cashback'
        : t.kind === 'transfer' || t.kind === 'income' ? t.kind : t.amount > 0 ? 'income' : 'transfer';
      setKind(row, t, k);
      row['category'] = '';
      return;
    }
    const name = categoryName(webId);
    const k = spendingKind(t);
    setKind(row, t, k);
    const r = ruled(t);
    row['category'] = name === r.category && k === r.kind ? '' : name;
  };

  for (const o of ops) {
    switch (o.op) {
      case 'setCategory':
        for (const id of o.ids) moveRow(tx(id), o.categoryId);
        break;

      case 'setMerchantCategory': {
        const rows = l.enriched.txns.filter((t) => webMerchant(l, t) === o.merchant);
        if (!rows.length) fail(`no transactions from ${o.merchant}`);
        // buckets aren't categories: those apply row by row (new rows from the merchant won't follow)
        if ((SYSTEM_CATEGORIES as readonly string[]).includes(o.categoryId) && o.categoryId !== 'uncategorized') {
          for (const t of rows) moveRow(t, o.categoryId);
          break;
        }
        const name = o.categoryId === 'uncategorized' ? '' : categoryName(o.categoryId);
        for (const id of new Set(rows.map((t) => t.merchantId).filter((x): x is string => !!x))) {
          const m = f.merchants.find((r) => r['merchant_id'] === id) ?? fail(`unknown merchant ${id}`);
          m['default_category'] = name;
        }
        // Rows without a merchant show their description: make that description a merchant (an alias
        // rule), so new rows follow. Only when the rule would change no other transaction: a description
        // is matched as a substring, so one like "transfer to" also sits inside many others, and
        // a rule for it would quietly re-file all of those. Those rows, and descriptions too short to be
        // a pattern, are filed row by row instead (they keep their own category, so the loop below
        // leaves them alone), and a notice says new ones won't follow.
        const byRow = new Set<Transaction>();
        const inGroup = new Set(rows.map((t) => t.txnId));
        let tooShort = false, othersCaught = 0;
        for (const t of rows.filter((x) => !x.merchantId)) {
          const pattern = normalizeDescription(t.description);
          if (pattern.length < 4) { moveRow(t, o.categoryId); byRow.add(t); tooShort = true; continue; }
          const acct = l.accounts.get(t.accountId)!;
          const scope = isCard(acct.type) ? 'card' : 'bank';
          // an alias with this pattern counts only if it applies to this row's account type
          const same = f.aliases.filter((a) => a['pattern'] === pattern);
          const alias = same.find((a) => !a['applies_to'] || a['applies_to'] === 'any' || a['applies_to'] === scope);
          if (alias?.['merchant_id']) continue; // an earlier row of this group already made it a merchant
          let id = slug(pattern).slice(0, 48) || 'merchant';
          for (let n = 2; f.merchants.some((m) => m['merchant_id'] === id); n++) id = `${slug(pattern).slice(0, 44)}-${n}`;
          // new rows should land where these rows are going: a spending kind the alias gives unless the
          // statement's sign and section already imply it (an incoming Zelle defaults to income, say)
          const k = spendingKind(t);
          const kind = k === defaultKind(acct, { ...t, postedDate: t.postedDate ?? undefined, runningBalance: t.runningBalance ?? undefined }) ? '' : k;
          const next: Row = alias ? { ...alias, merchant_id: id, kind: SPENDING_KINDS.has(alias['kind'] as Kind) ? alias['kind']! : kind } : { pattern, merchant_id: id, kind, counterparty: '', applies_to: same.length ? scope : 'any', excluded: '' };
          const caught = othersChanged(alias ? f.aliases.map((a) => (a === alias ? next : a)) : [...f.aliases, next], pattern, inGroup);
          if (caught) {
            for (const r of rows) if (!r.merchantId && normalizeDescription(r.description) === pattern) { moveRow(r, o.categoryId); byRow.add(r); }
            othersCaught = Math.max(othersCaught, caught);
            continue;
          }
          f.merchants.push({ merchant_id: id, name: o.merchant, default_category: name });
          if (alias) Object.assign(alias, next); else f.aliases.push(next);
        }
        if (othersCaught) notices.push(`Only these were moved: a rule for this description would also catch ${othersCaught === 1 ? '1 other transaction' : `${othersCaught.toLocaleString('en-US')} other transactions`}, so new ones from ${o.merchant} won't follow.`);
        else if (tooShort) notices.push(`New ones from ${o.merchant} won't follow: the description is too short to make a rule from.`);
        // the merchant decides now: drop the rows' own categories and exclusions; rows that aren't
        // spending become spending
        for (const t of rows) {
          if (byRow.has(t)) continue;
          const row = overrideRow(t);
          row['category'] = '';
          setExcluded(row, t, false);
          if (!SPENDING_KINDS.has(t.kind)) setKind(row, t, spendingKind(t));
        }
        break;
      }

      case 'addTag': case 'removeTag': {
        if (!tagExists(o.tagId)) fail(`unknown tag ${o.tagId}`);
        for (const id of o.ids) {
          const row = overrideRow(tx(id));
          const had = rowTags(row).filter((x) => x !== o.tagId);
          row['tags'] = (o.op === 'addTag' ? [...had, o.tagId] : had).join(';');
        }
        break;
      }
      case 'setTags': {
        for (const g of o.tagIds) if (!tagExists(g)) fail(`unknown tag ${g}`);
        overrideRow(tx(o.id))['tags'] = [...new Set(o.tagIds)].join(';');
        break;
      }
      case 'setNote':
        overrideRow(tx(o.id))['note'] = o.note.replace(/\s+/g, ' ').trim();
        break;

      case 'createTag': {
        if (!/^[a-z0-9][a-z0-9-]*$/.test(o.id)) fail(`bad tag id ${o.id}`);
        if (tagExists(o.id)) fail(`a tag ${o.id} already exists`);
        const name = o.name.trim() || fail('a tag needs a name');
        f.tags.push({ tag: o.id, label: name, color: checkHue(o.color) });
        break;
      }
      case 'updateTag': {
        const t = f.tags.find((x) => x['tag'] === o.id) ?? fail(`unknown tag ${o.id}`);
        if (o.name !== undefined) t['label'] = o.name.trim() || fail('a tag needs a name');
        if (o.color !== undefined) t['color'] = checkHue(o.color);
        break;
      }
      case 'deleteTag': {
        if (!tagExists(o.id)) fail(`unknown tag ${o.id}`);
        f.tags = f.tags.filter((t) => t['tag'] !== o.id);
        for (const r of f.overrides) r['tags'] = rowTags(r).filter((x) => x !== o.id).join(';');
        break;
      }

      case 'createCategory': {
        const name = checkNewCategoryName(o.name, f.categories);
        const at = f.categories.findIndex((c) => c['category'] === 'Other');
        const row = { category: name, group: 'Lifestyle', emoji: o.emoji.trim() || '•', color: checkHue(o.color) };
        if (at < 0) f.categories.push(row); else f.categories.splice(at, 0, row);
        break;
      }
      case 'updateCategory': {
        const c = categoryByWebId(o.id) ?? fail(`unknown category ${o.id}`);
        if (o.emoji !== undefined) c['emoji'] = o.emoji.trim() || '•';
        if (o.color !== undefined) c['color'] = checkHue(o.color);
        if (o.name !== undefined && o.name.trim() !== c['category']) {
          const old = c['category']!;
          const name = checkNewCategoryName(o.name, f.categories.filter((x) => x !== c));
          c['category'] = name;
          renames.set(slug(old), slug(name));
          for (const m of f.merchants) if (m['default_category'] === old) m['default_category'] = name;
          for (const r of f.overrides) if (r['category'] === old) r['category'] = name;
        }
        break;
      }
      case 'deleteCategory': {
        const c = categoryByWebId(o.id) ?? fail(`unknown category ${o.id}`);
        const old = c['category']!;
        f.categories = f.categories.filter((x) => x !== c);
        // its rows become uncategorized: merchants lose the default, rows filed by hand go to Other
        for (const m of f.merchants) if (m['default_category'] === old) m['default_category'] = '';
        for (const r of f.overrides) if (r['category'] === old) r['category'] = 'Other';
        break;
      }
      case 'setCardColor': {
        if (!l.accounts.has(o.id)) fail(`unknown card ${o.id}`);
        f.cards = f.cards.filter((r) => r['account_id'] !== o.id);
        if (o.color !== null) {
          const color = o.color.toLowerCase();
          if (!/^#[0-9a-f]{6}$/.test(color)) fail(`bad colour ${o.color}`);
          f.cards.push({ account_id: o.id, color });
        }
        break;
      }
      default:
        fail(`unknown operation ${(o as { op: string }).op}`);
    }
  }

  // an override row with nothing left to say goes away
  f.overrides = f.overrides.filter((r) => EDIT_FIELDS.some((k) => (r[k] ?? '') !== ''));
  for (const k of Object.keys(COLUMNS) as FileKey[]) writeCsvObjects(join(dir, FILE_NAMES[k]), COLUMNS[k], f[k]);
  return notices;
}

function checkNewCategoryName(raw: string, existing: readonly Row[]): string {
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name) fail('a category needs a name');
  const id = slug(name);
  if (!id || (SYSTEM_CATEGORIES as readonly string[]).includes(id) || name.toLowerCase() === 'other') fail(`"${name}" can't be a category name`);
  if (existing.some((c) => slug(c['category']!) === id)) fail(`a category called ${name} already exists`);
  return name;
}

export const RULE_FILES = Object.values(FILE_NAMES);
