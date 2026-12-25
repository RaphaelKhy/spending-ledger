import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readCsvObjects } from './csv.ts';
import { enrich } from './enrich.ts';
import type { Ledger } from './ledger.ts';
import { STARTER_RULES_DIR } from './paths.ts';
import { initRules, loadRules } from './rules.ts';
import { cents, type Account, type Transaction } from './types.ts';
import { applyOps } from './web-edits.ts';

const bank: Account = { id: 'b', institution: 'Bank', product: 'Checking', type: 'checking', last: '1234', tracked: true };

/** a rules/ folder with one transfer alias, and a ledger of the given bank rows enriched by it */
function setup(rows: [id: string, description: string, dollars: number][]): { dir: string; ledger: Ledger } {
  const dir = mkdtempSync(join(tmpdir(), 'web-edits-'));
  const files: Record<string, string> = {
    'categories.csv': 'category,group,emoji,color\nHousing,Essentials,🏠,blue\nOther,Other,•,slate\n',
    'merchants.csv': 'merchant_id,name,default_category\n',
    'merchant-aliases.csv': 'pattern,merchant_id,kind,counterparty,applies_to,excluded\nmove to,,transfer,,bank,\n',
    'tags.csv': 'tag,label,color\n',
    'overrides.csv': 'txn_id,account_id,date,amount_cents,excerpt,category,kind,merchant_id,tags,note,excluded\n',
    'cards.csv': 'account_id,color\n',
  };
  for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text);
  const rules = loadRules(dir);
  const txns = rows.map(([txnId, description, dollars]): Transaction => ({
    txnId, accountId: 'b', statementId: 's', date: '2026-01-05', postedDate: null, amount: cents(-dollars), description,
    section: 'withdrawals', runningBalance: null, locator: 'row 2', merchantId: null, kind: 'purchase', counterpartyAccountId: null,
    category: null, note: null, excluded: false,
  }));
  const accounts = new Map([['b', bank]]);
  return { dir, ledger: { accounts, statements: [], enriched: enrich(txns, accounts, rules), rules, errors: [], repeats: 0 } };
}

test('"apply to all" never re-files transactions outside the group', () => {
  // the group's description sits inside another one, so a rule for it would catch that row too
  const { dir, ledger } = setup([['t1', 'MOVE TO POT', 1200], ['t2', 'MOVE TO POT', 1200], ['t3', 'MOVE TO POT NO 2', 3000]]);
  try {
    const notices = applyOps([{ op: 'setMerchantCategory', merchant: 'MOVE TO POT', categoryId: 'housing' }], ledger, dir);
    assert.equal(notices.length, 1);
    assert.match(notices[0]!, /1 other transaction/);
    // no rule written; the two selected rows are filed one by one, the third is untouched
    assert.equal(readCsvObjects(join(dir, 'merchant-aliases.csv')).length, 1);
    const overrides = readCsvObjects(join(dir, 'overrides.csv'));
    assert.deepEqual(overrides.map((r) => [r['txn_id'], r['category'], r['kind']]), [['t1', 'Housing', 'purchase'], ['t2', 'Housing', 'purchase']]);
  } finally { rmSync(dir, { recursive: true }); }
});

test('"apply to all" saves a rule when it catches nothing else, so new rows follow', () => {
  const { dir, ledger } = setup([['t1', 'MOVE TO LANDLORD', 1200], ['t2', 'MOVE TO LANDLORD', 1200], ['t3', 'MOVE TO POT', 3000]]);
  try {
    const notices = applyOps([{ op: 'setMerchantCategory', merchant: 'MOVE TO LANDLORD', categoryId: 'housing' }], ledger, dir);
    assert.deepEqual(notices, []);
    const alias = readCsvObjects(join(dir, 'merchant-aliases.csv')).find((a) => a['pattern'] === 'move to landlord');
    assert.ok(alias?.['merchant_id']);
    // a withdrawal from a bank account defaults to a purchase, so the rule needs no kind of its own
    assert.equal(alias['kind'], '');
    const merchant = readCsvObjects(join(dir, 'merchants.csv')).find((m) => m['merchant_id'] === alias['merchant_id']);
    assert.equal(merchant?.['default_category'], 'Housing');
    // the rebuilt ledger agrees: both rows are Housing spending, the other transfer stays a transfer
    const after = enrich(ledger.enriched.txns.map((t) => ({ ...t })), ledger.accounts, loadRules(dir)).txns;
    assert.deepEqual(after.map((t) => [t.txnId, t.kind, t.category]), [['t1', 'purchase', 'Housing'], ['t2', 'purchase', 'Housing'], ['t3', 'transfer', null]]);
  } finally { rmSync(dir, { recursive: true }); }
});

test('starter rules load and name no account, transaction or tag of anyone\'s', () => {
  const r = loadRules(STARTER_RULES_DIR);
  assert.ok(r.merchants.size > 100 && r.aliases.length > 200 && r.categories.length > 0);
  assert.deepEqual(r.aliases.filter((a) => a.counterparty && !a.counterparty.startsWith('by-last4:')), []);
  assert.deepEqual([r.overrides.length, r.tags.length, r.cardColors.size], [0, 0, 0]);
});

test('init copies the starter rules once and never overwrites yours', () => {
  const base = mkdtempSync(join(tmpdir(), 'init-')), dir = join(base, 'data/rules');
  try {
    assert.throws(() => loadRules(dir), /No rules folder at .*spending init/);
    assert.equal(initRules(dir), true);
    writeFileSync(join(dir, 'tags.csv'), 'tag,label,color\nmine,Mine,blue\n');
    assert.equal(initRules(dir), false);
    assert.match(readFileSync(join(dir, 'tags.csv'), 'utf8'), /mine/);
  } finally { rmSync(base, { recursive: true }); }
});
