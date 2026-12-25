import { cpSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ACCOUNTS } from './accounts.ts';
import { readCsvObjects } from './csv.ts';
import { RULES_DIR, STARTER_RULES_DIR } from './paths.ts';
import { KINDS, type IsoDate, type Kind } from './types.ts';

export function requireRules(dir = RULES_DIR): void {
  if (!existsSync(dir)) throw new Error(`No rules folder at ${dir}. Run \`bin/spending init\` to create it, or set SPENDING_DATA to the folder that holds yours.`);
}

/** copy the starter rules to `dir`; false, touching nothing, when it is already there */
export function initRules(dir = RULES_DIR): boolean {
  if (existsSync(dir)) return false;
  cpSync(STARTER_RULES_DIR, dir, { recursive: true });
  return true;
}

/** emoji and color only style the web app */
export interface CategoryRule { name: string; group: string; emoji: string | null; color: string | null }
export interface Merchant { id: string; name: string; defaultCategory: string | null }
export interface Alias {
  /** matched against the normalized description (see normalize.ts) */
  pattern: string;
  merchantId: string | null;
  kind: Kind | null;
  /** an account id, or "by-last4:<Institution>" to take the account from the last 4 digits in the raw text */
  counterparty: string | null;
  appliesTo: 'card' | 'bank' | 'any';
  /** hide matching rows from all totals (they stay listed); an override can undo it per row */
  excluded: boolean;
}
export interface TagRule { tag: string; label: string; color: string | null }
export interface Override {
  txnId: string;
  accountId: string;
  date: IsoDate;
  amount: number;
  excerpt: string;
  category: string | null;
  kind: Kind | null;
  merchantId: string | null;
  tags: string[];
  note: string | null;
  excluded: boolean | null;
}

export interface Rules {
  categories: CategoryRule[];
  merchants: Map<string, Merchant>;
  aliases: Alias[];
  tags: TagRule[];
  overrides: Override[];
  /** the colour each card is drawn in, by account id (cards.csv); unlisted cards get a built-in one */
  cardColors: Map<string, string>;
}

const blank = (s: string | undefined): string | null => (s && s.trim() !== '' ? s.trim() : null);

function asKind(s: string | undefined, where: string): Kind | null {
  const k = blank(s);
  if (k === null) return null;
  if (!KINDS.includes(k as Kind)) throw new Error(`${where}: unknown kind "${k}"`);
  return k as Kind;
}

export function loadRules(dir = RULES_DIR): Rules {
  requireRules(dir);
  const categories = readCsvObjects(join(dir, 'categories.csv')).map((r) => ({ name: r['category']!, group: r['group']!, emoji: blank(r['emoji']), color: blank(r['color']) }));
  const catNames = new Set(categories.map((c) => c.name));
  const checkCategory = (c: string | null, where: string): string | null => {
    if (c !== null && !catNames.has(c)) throw new Error(`${where}: unknown category "${c}"`);
    return c;
  };

  const merchants = new Map<string, Merchant>();
  for (const r of readCsvObjects(join(dir, 'merchants.csv'))) {
    const id = r['merchant_id']!;
    merchants.set(id, { id, name: r['name']!, defaultCategory: checkCategory(blank(r['default_category']), `merchants.csv ${id}`) });
  }

  const aliases = readCsvObjects(join(dir, 'merchant-aliases.csv')).map((r, i): Alias => {
    const where = `merchant-aliases.csv row ${i + 2}`;
    const merchantId = blank(r['merchant_id']);
    if (merchantId && !merchants.has(merchantId)) throw new Error(`${where}: unknown merchant "${merchantId}"`);
    const appliesTo = (blank(r['applies_to']) ?? 'any') as Alias['appliesTo'];
    if (!['card', 'bank', 'any'].includes(appliesTo)) throw new Error(`${where}: applies_to must be card, bank or any`);
    return { pattern: r['pattern']!.toLowerCase(), merchantId, kind: asKind(r['kind'], where), counterparty: blank(r['counterparty']), appliesTo, excluded: asFlag(r['excluded']) ?? false };
  });

  const tags = readCsvObjects(join(dir, 'tags.csv')).map((r) => ({ tag: r['tag']!, label: r['label'] ?? r['tag']!, color: blank(r['color']) }));
  const tagIds = new Set(tags.map((t) => t.tag));

  const overrides = readCsvObjects(join(dir, 'overrides.csv')).map((r, i): Override => {
    const where = `overrides.csv row ${i + 2}`;
    const tagList = (r['tags'] ?? '').split(';').map((t) => t.trim()).filter(Boolean);
    for (const t of tagList) if (!tagIds.has(t)) throw new Error(`${where}: unknown tag "${t}" (add it to tags.csv)`);
    const merchantId = blank(r['merchant_id']);
    if (merchantId && !merchants.has(merchantId)) throw new Error(`${where}: unknown merchant "${merchantId}"`);
    return {
      txnId: r['txn_id']!,
      accountId: r['account_id']!,
      date: r['date']!,
      amount: Number(r['amount_cents']),
      excerpt: r['excerpt'] ?? '',
      category: checkCategory(blank(r['category']), where),
      kind: asKind(r['kind'], where),
      merchantId,
      tags: tagList,
      note: blank(r['note']),
      excluded: asFlag(r['excluded']),
    };
  });

  const cardColors = new Map<string, string>();
  const cardsFile = join(dir, 'cards.csv');
  if (existsSync(cardsFile)) {
    for (const [i, r] of readCsvObjects(cardsFile).entries()) {
      const where = `cards.csv row ${i + 2}`, id = r['account_id'] ?? '', color = (r['color'] ?? '').toLowerCase();
      if (!ACCOUNTS.some((a) => a.id === id)) throw new Error(`${where}: unknown account "${id}"`);
      if (!/^#[0-9a-f]{6}$/.test(color)) throw new Error(`${where}: colour "${r['color']}" isn't #rrggbb`);
      cardColors.set(id, color);
    }
  }

  return { categories, merchants, aliases, tags, overrides, cardColors };
}

/** blank → null; true/1/yes → true; anything else → false */
function asFlag(v: string | undefined): boolean | null {
  const x = blank(v);
  return x === null ? null : x === 'true' || x === '1' || x === 'yes';
}
