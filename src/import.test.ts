import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importFiles, parseFormat, withoutRepeats } from './import.ts';
import { reconcile } from './reconcile.ts';
import type { Account, CsvFormat } from './types.ts';

const card: Account = { id: 'card', institution: 'Northwind', product: 'Visa', type: 'credit_card', last: '1234', tracked: true, dir: 'x' };
const bank: Account = { ...card, id: 'bank', product: 'Checking', type: 'checking' };
const read = (account: Account, ...texts: string[]) => importFiles(account, texts.map((text, i) => ({ name: `${i}.csv`, path: `/${i}.csv`, text })));
/** [date, cents] of the first file's rows, or its error */
const rows = (account: Account, text: string, csv?: CsvFormat): unknown => {
  const f = read(csv ? { ...account, csv } : account, text)[0]!;
  return f.error ?? f.statement!.lines.map((l) => [l.date, l.amount]);
};
const EXPECTED = [['2025-01-05', -1250], ['2025-01-09', -800], ['2025-01-20', 2050]];

test('a card reads the same whichever sign its purchases have', () => {
  assert.deepEqual(rows(card, 'Date,Description,Amount\n01/05/2025,CAFE,12.50\n01/09/2025,BAKERY,8.00\n01/20/2025,PAYMENT RECEIVED,-20.50\n'), EXPECTED);
  assert.deepEqual(rows(card, 'Type,Merchant,Amount,Purchase Date,Posted\nPurchase,CAFE,-12.50,2025-01-05,2025-01-06\nPurchase,BAKERY,-8.00,2025-01-09,2025-01-09\nPayment,FROM CHECKING,20.50,2025-01-20,2025-01-20\n'), EXPECTED);
});

test('debit and credit columns, other delimiters, lines above the header, newest first', () => {
  assert.deepEqual(rows(card, 'Date,Payee,Credit,Debit,Status\n01/05/2025,CAFE,,12.50,Posted\n01/08/2025,HOLD,,1.00,Pending\n01/09/2025,BAKERY,,8.00,Posted\n01/20/2025,PAYMENT,20.50,,Posted\n'), EXPECTED);
  assert.deepEqual(rows(bank, 'Account;1234\n\nBooking Date;Payee;Withdrawals (-);Deposits (+)\n2025-01-20;ACME;;20.50\n2025-01-09;BAKERY;8.00;\n2025-01-05;CAFE;12.50;\nTotal;;20.50;20.50\n'.replace('Total;;', ';Total;')), EXPECTED);
});

test('unsigned amounts take their direction from a debit/credit type column', () => {
  assert.deepEqual(rows(bank, 'Date,Description,Type,Amount\n1/5/2025,CAFE,Debit,12.50\n1/9/2025,BAKERY,DEBIT,$8.00\n1/20/2025,ACME,Credit,20.50\n'), EXPECTED);
});

test('files that leave the sign open stop with a message, and a setting answers it', () => {
  const tie = 'Date,Description,Amount\n01/05/2025,CAFE,12.50\n01/09/2025,SHOP,-8.00\n';
  assert.match(String(rows(card, tie)), /can't tell whether purchases are positive or negative/);
  assert.deepEqual(rows(card, tie, { purchases: 'positive' }), [['2025-01-05', -1250], ['2025-01-09', 800]]);
  assert.match(String(rows(bank, 'Date,Description,Amount\n01/05/2025,CAFE,12.50\n')), /money in and money out look the same/);
  assert.match(String(rows(card, 'Date,Description,Amount\n01/05/2025,CAFE,12.50\n01/09/2025,SHOP,8.00\n')), /can't tell/); // too few rows to guess from
  // a longer file with the same header settles it for a short one
  const long = 'Date,Description,Amount\n02/05/2025,CAFE,12.50\n02/06/2025,CAFE,4.00\n02/07/2025,CAFE,5.00\n02/08/2025,PAYMENT RECEIVED,-9.00\n';
  assert.equal(read(card, tie, long)[0]!.statement!.lines[0]!.amount, -1250);
});

test('dates: day first when only that works, never a mix, or as set', () => {
  assert.deepEqual(rows(bank, 'Date,Description,Amount\n05/01/2025,CAFE,-12.50\n20/01/2025,ACME,20.50\n'), [['2025-01-05', -1250], ['2025-01-20', 2050]]);
  assert.match(String(rows(bank, 'Date,Description,Amount\n01/20/2025,CAFE,-12.50\n20/01/2025,ACME,20.50\n')), /some dates put the day first/);
  assert.deepEqual(rows(bank, 'Date,Description,Amount\n05/01/2025,CAFE,-12.50\n', { dates: 'dmy' }), [['2025-01-05', -1250]]);
  assert.match(String(rows(bank, 'Date,Description,Amount\nsoon,CAFE,-12.50\n')), /row 2: "soon" is not a date/);
});

test('unknown columns can be named in accounts.csv; without that the file is refused', () => {
  const text = 'When,What,How much\n2025-01-05,CAFE,-12.50\n';
  assert.match(String(rows(bank, text)), /no header row with a date, a description and an amount/);
  assert.deepEqual(rows(bank, text, parseFormat('date=When; description=What; amount=How much')), [['2025-01-05', -1250]]);
  assert.throws(() => parseFormat('sign=positive'), /should be one of date/);
  assert.throws(() => parseFormat('purchases=plus'), /must be positive or negative/);
});

test('a balance column is checked, also newest first and within one day', () => {
  const status = (text: string): string => reconcile(read(bank, text)[0]!.statement!).status;
  const head = 'Date,Description,Amount,Balance\n';
  assert.equal(status(`${head}01/20/2025,ACME,20.50,100.00\n01/09/2025,BAKERY,-8.00,79.50\n01/05/2025,CAFE,-12.50,87.50\n`), 'reconciled');
  assert.equal(status(`${head}01/05/2025,BAKERY,-8.00,79.50\n01/05/2025,CAFE,-12.50,87.50\n`), 'reconciled');
  assert.equal(status(`${head}01/05/2025,CAFE,-12.50,87.50\n01/20/2025,ACME,20.50,100.00\n`), 'unreconciled');
  assert.equal(status('Date,Description,Amount\n01/05/2025,CAFE,-12.50\n'), 'unverified');
});

test('one bad file leaves the others alone; a dated name says how far a file reaches', () => {
  const good = 'Date,Description,Amount\n01/05/2025,CAFE,-12.50\n';
  const [bad, ok] = importFiles(bank, [{ name: 'a.csv', path: '', text: 'nothing here' }, { name: '2025/2025-01-31.csv', path: '', text: good }]);
  assert.match(bad!.error!, /no header row/);
  assert.equal(ok!.statement!.periodEnd, '2025-01-31');
  assert.equal(importFiles(bank, [{ name: '2025-03-01_download.csv', path: '', text: good }])[0]!.statement!.periodEnd, '2025-01-05');
});

test('overlapping files count a row once, and real same-day repeats as often as they happened', () => {
  const lines = (...ds: string[]) => read(bank, `Date,Description,Amount\n${ds.map((d) => `${d},CAFE,-5.00\n`).join('')}`)[0]!.statement!.lines;
  const a = lines('01/05/2025', '01/05/2025', '01/06/2025'), b = lines('01/05/2025', '01/05/2025', '01/05/2025', '01/07/2025');
  assert.deepEqual(withoutRepeats([a, b]).map((ls) => ls.map((l) => l.date)), [['2025-01-05', '2025-01-05', '2025-01-06'], ['2025-01-05', '2025-01-07']]);
});
