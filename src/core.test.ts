import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dateOrder, parseDate } from './dates.ts';
import { attachOverrides, defaultKind, enrich, matchAlias, normalizeDescription, txnId } from './enrich.ts';
import { parseMoney } from './money.ts';
import { reconcile } from './reconcile.ts';
import type { Alias, Override, Rules } from './rules.ts';
import { cents, type Account, type ParsedLine, type Transaction } from './types.ts';

const card: Account = { id: 'c', institution: 'Northwind', product: 'Card', type: 'credit_card', last: '1234', tracked: true };
const bank: Account = { id: 'b', institution: 'Northwind', product: 'Checking', type: 'checking', last: '5678', tracked: true };
const line = (amount: number, section: ParsedLine['section'] = 'purchases'): ParsedLine =>
  ({ date: '2026-01-01', amount: cents(amount), description: 'x', section, locator: 'row 2' });

test('parseMoney handles every printed form', () => {
  assert.equal(parseMoney('$1,234.56'), 123456);
  assert.equal(parseMoney('-$12.99'), -1299);
  assert.equal(parseMoney('- $12.99'), -1299);
  assert.equal(parseMoney('$ 1.42-'), -142);
  assert.equal(parseMoney('(12.34)'), -1234);
  assert.equal(parseMoney('9.87 CR'), -987);
  assert.equal(parseMoney('+$123.45'), 12345);
  assert.equal(parseMoney('−12.00'), -1200);
  assert.throws(() => parseMoney('abc'));
});

test('parseDate reads the forms banks use', () => {
  for (const s of ['2025-03-05', '20250305', '2025/03/05', '2025-03-05T10:30:00Z', '3/5/2025', '03/05/25', '03-05-2025', '3/5/2025 10:30', 'Mar 5, 2025', 'March 5, 2025', '5 Mar 2025', '05-Mar-2025']) assert.equal(parseDate(s), '2025-03-05', s);
  assert.equal(parseDate('05.03.2025', 'dmy'), '2025-03-05');
  assert.throws(() => parseDate('13/13/2025'));
  assert.equal(dateOrder(['01/02/2025', '01/31/2025']), 'mdy');
  assert.equal(dateOrder(['01/02/2025', '31/01/2025']), 'dmy');
});

test('normalization strips dates, long digit runs and wrappers', () => {
  assert.equal(normalizeDescription('POS DEBIT 01/15 EXAMPLE MART #1234'), 'example mart #');
  assert.equal(normalizeDescription('APPLE PAY EXAMPLE CAFE #123 000000123'), 'example cafe #123');
});

test('the longest alias in scope wins', () => {
  const aliases: Alias[] = [
    { pattern: 'amazon', merchantId: 'amazon', kind: null, counterparty: null, appliesTo: 'any', excluded: false },
    { pattern: 'amazon mktpl', merchantId: 'amazon-mp', kind: null, counterparty: null, appliesTo: 'any', excluded: false },
    { pattern: 'online payment', merchantId: null, kind: 'card_payment', counterparty: null, appliesTo: 'card', excluded: false },
  ];
  assert.equal(matchAlias(aliases, 'amazon mktpl*abc', card)?.merchantId, 'amazon-mp');
  assert.equal(matchAlias(aliases, 'online payment to a loan', bank), null); // card-only alias
  assert.equal(matchAlias(aliases, 'online payment anytown us', card)?.kind, 'card_payment');
});

test('default kind follows section and sign', () => {
  assert.equal(defaultKind(card, line(-500)), 'purchase');
  assert.equal(defaultKind(card, line(500, 'credits')), 'refund');
  assert.equal(defaultKind(card, line(500, 'payments')), 'card_payment');
  assert.equal(defaultKind(card, line(-100, 'interest')), 'interest');
  assert.equal(defaultKind(bank, line(500, 'transaction_detail')), 'income');
  assert.equal(defaultKind(bank, { ...line(500, 'transaction_detail'), description: 'REFUND EXAMPLE STORE' }), 'refund');
  assert.equal(defaultKind(bank, { ...line(500, 'transaction_detail'), description: 'STATE TAX REFUND' }), 'income');
  assert.equal(defaultKind(bank, { ...line(-500, 'transaction_detail'), description: 'REFUND EXAMPLE STORE' }), 'purchase');
  assert.equal(defaultKind({ ...bank, type: 'savings' }, line(-500, 'transaction_detail')), 'transfer');
});

test('txn ids ignore the description and separate same-day duplicates', () => {
  assert.equal(txnId('a', '2026-01-01', -1010, 0), txnId('a', '2026-01-01', -1010, 0));
  assert.notEqual(txnId('a', '2026-01-01', -1010, 0), txnId('a', '2026-01-01', -1010, 1));
  assert.match(txnId('a', '2026-01-01', -1010, 0), /^t_[0-9a-f]{12}$/);
});

test('balances must add up, at the end and along the way', () => {
  assert.equal(reconcile({ opening: cents(1000), closing: cents(500), lines: [line(-500)] }).status, 'reconciled');
  assert.equal(reconcile({ opening: cents(1000), closing: cents(400), lines: [line(-500)] }).diff, 100);
  assert.match(reconcile({ opening: cents(1000), closing: cents(500), lines: [{ ...line(-500), runningBalance: cents(700) }] }).firstBadLine!, /^row 2/);
  assert.equal(reconcile({ opening: null, closing: null, lines: [] }).status, 'unverified');
});

test('overrides re-attach by account, amount and date when the id changed', () => {
  const t = { txnId: 't_new', accountId: 'b', date: '2026-01-03', amount: cents(-999) } as Transaction;
  const o = { txnId: 't_old', accountId: 'b', date: '2026-01-01', amount: -999 } as Override;
  const r = attachOverrides([o], [t]);
  assert.equal(r.byTxn.get('t_new'), o);
  assert.equal(r.reattached, 1);
  assert.equal(attachOverrides([{ ...o, date: '2025-12-01' }], [t]).orphans.length, 1);
});

test('an excluding alias hides its rows; an override can bring one back', () => {
  const row = (txnId: string, date: string): Transaction => ({ txnId, accountId: 'b', statementId: 's', date, postedDate: null, amount: cents(50000),
    description: 'FROM ALEX', section: 'deposits', runningBalance: null, locator: 'row 2', merchantId: null, kind: 'income',
    counterpartyAccountId: null, category: null, note: null, excluded: false });
  const rules = {
    categories: [], tags: [], merchants: new Map([['alex', { id: 'alex', name: 'Alex', defaultCategory: null }]]),
    aliases: [{ pattern: 'from alex', merchantId: 'alex', kind: 'transfer', counterparty: null, appliesTo: 'bank', excluded: true }],
    overrides: [{ txnId: 't2', accountId: 'b', date: '2021-01-01', amount: 50000, excerpt: '', category: null, kind: null, merchantId: null, tags: [], note: null, excluded: false }],
    cardColors: new Map(),
  } as Rules;
  const [a, b] = enrich([row('t1', '2026-01-01'), row('t2', '2021-01-01')], new Map([['b', bank]]), rules).txns;
  assert.deepEqual([a!.kind, a!.excluded], ['transfer', true]);
  assert.equal(b!.excluded, false);
});

test('a withdrawal that matches a card payment is that payment, unless another one fits too', () => {
  const row = (txnId: string, accountId: string, date: string, amount: number, description: string): Transaction => ({ txnId, accountId, statementId: 's', date, postedDate: null, amount: cents(amount),
    description, section: accountId === 'c' ? 'payments' : 'transaction_detail', runningBalance: null, locator: 'row 2', merchantId: null, kind: 'purchase', counterpartyAccountId: null, category: null, note: null, excluded: false });
  const rules = { categories: [], tags: [], merchants: new Map(), aliases: [], overrides: [], cardColors: new Map() } as Rules;
  const kinds = (...rows: Transaction[]) => enrich(rows, new Map([['b', bank], ['c', card]]), rules).txns.map((t) => [t.kind, t.counterpartyAccountId]);
  const paid = row('p', 'c', '2026-01-10', 12345, 'PAYMENT RECEIVED');
  assert.deepEqual(kinds(paid, row('x', 'b', '2026-01-08', -12345, 'NORTHWIND WEB 0042'))[1], ['card_payment', 'c']);
  const credit = { ...row('p', 'c', '2026-01-10', 12345, 'BALANCE SETTLED'), section: 'credits' as const };
  assert.deepEqual(kinds(credit, row('x', 'b', '2026-01-08', -12345, 'NORTHWIND WEB 0042')), [['card_payment', null], ['card_payment', 'c']]);
  assert.deepEqual(kinds(credit)[0], ['refund', null]);
  assert.deepEqual(kinds(paid, row('x', 'b', '2026-01-02', -12345, 'NORTHWIND WEB 0042'))[1], ['purchase', null]);
  assert.deepEqual(kinds(paid, row('x', 'b', '2026-01-08', -12345, 'NORTHWIND WEB 0042'), row('y', 'b', '2026-01-09', -12345, 'EXAMPLE SHOP')).slice(1), [['purchase', null], ['purchase', null]]);
});
