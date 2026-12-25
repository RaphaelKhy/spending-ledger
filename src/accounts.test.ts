import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { initAccounts, loadAccounts } from './accounts.ts';
import { enrich } from './enrich.ts';
import type { Rules } from './rules.ts';
import { cents, type Account, type Transaction } from './types.ts';

const HEADER = 'id,institution,product,type,last,dir,opened,closed,note,csv\n';
function withFile<T>(rows: string, f: (file: string) => T, header = HEADER): T {
  const dir = mkdtempSync(join(tmpdir(), 'accounts-')), file = join(dir, 'accounts.csv');
  try { writeFileSync(file, header + rows); return f(file); } finally { rmSync(dir, { recursive: true }); }
}

test('accounts.csv: a dir makes an account tracked, empty fields are left out', () => {
  assert.deepEqual(withFile('a,Northwind,Visa,credit_card,1234,Northwind/Visa,2023-01-01,,mine,purchases=positive\nb,Old Bank,Checking,checking,,,,2021-06-30,,\n', loadAccounts), [
    { id: 'a', institution: 'Northwind', product: 'Visa', type: 'credit_card', last: '1234', tracked: true, dir: 'Northwind/Visa', csv: { purchases: 'positive' }, opened: '2023-01-01' },
    { id: 'b', institution: 'Old Bank', product: 'Checking', type: 'checking', last: '', tracked: false, closed: '2021-06-30' },
  ]);
});

test('accounts.csv mistakes name the row or the column', () => {
  const ok = 'a,Northwind,Visa,credit_card,1,Northwind/Visa,,,,\n';
  for (const [rows, message] of [
    [ok + ok, /row 3: "a" is listed twice/],
    ['a,Northwind,Visa,card,1,,,,,\n', /row 2: type must be one of/],
    ['a,Northwind,Visa,credit_card,1,x,,,,purchases=up\n', /row 2: csv: purchases must be/],
    ['a,Northwind,Visa,credit_card,1,,10\/01\/2020,,,\n', /row 2: opened must be YYYY-MM-DD/],
  ] as const) assert.throws(() => withFile(rows, loadAccounts), message);
  assert.throws(() => withFile(ok, loadAccounts, 'id,institution,product,type,last,folder\n'), /unknown column "folder"/);
});

test('no file means no accounts; init writes an empty one and never overwrites', () => {
  const base = mkdtempSync(join(tmpdir(), 'accounts-')), file = join(base, 'data/accounts.csv');
  try {
    assert.deepEqual(loadAccounts(file), []);
    assert.equal(initAccounts(file), true);
    assert.equal(readFileSync(file, 'utf8'), HEADER);
    assert.deepEqual(loadAccounts(file), []);
    writeFileSync(file, `${HEADER}a,Northwind,Visa,credit_card,1,,,,,\n`);
    assert.equal(initAccounts(file), false);
    assert.equal(loadAccounts(file).length, 1);
  } finally { rmSync(base, { recursive: true }); }
});

test('by-last4 finds the card among the given accounts', () => {
  const acct = (id: string, type: Account['type'], last: string): Account => ({ id, institution: 'Northwind', product: id, type, last, tracked: true });
  const t = { txnId: 't', accountId: 'bank', statementId: 's', date: '2026-01-01', postedDate: null, amount: cents(-500), description: 'CARD PAYMENT 1234',
    section: 'withdrawals', runningBalance: null, locator: 'row 2', merchantId: null, kind: 'purchase', counterpartyAccountId: null, category: null, note: null, excluded: false } as Transaction;
  const rules = { categories: [], tags: [], merchants: new Map(), overrides: [], cardColors: new Map(),
    aliases: [{ pattern: 'card payment', merchantId: null, kind: 'card_payment', counterparty: 'by-last4:Northwind', appliesTo: 'bank', excluded: false }] } as Rules;
  const accounts = new Map([acct('bank', 'checking', '9999'), acct('visa', 'credit_card', '1234')].map((a) => [a.id, a]));
  assert.equal(enrich([t], accounts, rules).txns[0]!.counterpartyAccountId, 'visa');
});
