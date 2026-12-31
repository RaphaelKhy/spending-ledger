// MOCK DATA: the one file to replace when the real transaction ledger exists.
//
// Everything the app shows comes from `dataset` below. To switch to real data, export a `Dataset`
// (see types.ts) built from the parsed statements instead, with the same card, category and tag ids
// or new ones. Amounts are integer cents: positive is a charge, negative a refund or card payment.
//
// The rows are generated from a fixed seed, so they are the same on every load (transaction ids stay
// stable, which is what lets saved edits find their rows again). Statement months
// Jan 2021 – Oct 2026 across four example cards, opened at different times:
// Everyday Visa throughout, Dining Card from Sep 2021, Travel Card from Oct 2022, Grocery Rewards from
// Jan 2024. The person, the banks and the cards are made up. Food, groceries and travel each move to
// their own card once it is open; everything else stays on Everyday Visa.

import type { Card, Category, Dataset, Tag, Transaction } from './types';

/** bump when the generated rows change, so saved per-transaction edits are not applied to different rows */
export const DATASET_VERSION = 'mock-4';

export const cards: Card[] = [
  { id: 'everyday', name: 'Northwind Everyday Visa', short: 'Everyday Visa', issuer: 'Northwind Bank', last4: '1234', art: '#31456a', artInk: '#ffffff' },
  { id: 'dining', name: 'Northwind Dining Card', short: 'Dining Card', issuer: 'Northwind Bank', last4: '5678', art: '#c8644a', artInk: '#ffffff' },
  { id: 'travel', name: 'Summit Travel Card', short: 'Travel Card', issuer: 'Summit Credit Union', last4: '3456', art: '#e0b84f', artInk: '#3a2c05' },
  { id: 'grocery', name: 'Harbor Grocery Rewards', short: 'Grocery Rewards', issuer: 'Harbor Financial', last4: '9012', art: '#3f8f73', artInk: '#ffffff' },
];

export const categories: Category[] = [
  { id: 'groceries', name: 'Groceries', emoji: '🛒', color: 'green', countsAsSpending: true }, // taste-skill-ignore: emoji-tagged categories are in the brief
  { id: 'dining', name: 'Dining', emoji: '🍜', color: 'orange', countsAsSpending: true }, // taste-skill-ignore: emoji-tagged categories are in the brief
  { id: 'coffee', name: 'Coffee', emoji: '☕', color: 'brown', countsAsSpending: true }, // taste-skill-ignore: emoji-tagged categories are in the brief
  { id: 'shopping', name: 'Shopping', emoji: '🛍️', color: 'pink', countsAsSpending: true }, // taste-skill-ignore: emoji-tagged categories are in the brief
  { id: 'home', name: 'Home', emoji: '🏠', color: 'olive', countsAsSpending: true }, // taste-skill-ignore: emoji-tagged categories are in the brief
  { id: 'transport', name: 'Transport', emoji: '🚕', color: 'amber', countsAsSpending: true }, // taste-skill-ignore: emoji-tagged categories are in the brief
  { id: 'travel', name: 'Travel', emoji: '✈️', color: 'blue', countsAsSpending: true }, // taste-skill-ignore: emoji-tagged categories are in the brief
  { id: 'subscriptions', name: 'Subscriptions', emoji: '📺', color: 'red', countsAsSpending: true }, // taste-skill-ignore: emoji-tagged categories are in the brief
  { id: 'bills', name: 'Bills & utilities', emoji: '💡', color: 'teal', countsAsSpending: true }, // taste-skill-ignore: emoji-tagged categories are in the brief
  { id: 'health', name: 'Health & fitness', emoji: '💪', color: 'teal', countsAsSpending: true }, // taste-skill-ignore: emoji-tagged categories are in the brief
  { id: 'personal', name: 'Personal care', emoji: '💈', color: 'pink', countsAsSpending: true }, // taste-skill-ignore: emoji-tagged categories are in the brief
  { id: 'entertainment', name: 'Entertainment', emoji: '🎟️', color: 'amber', countsAsSpending: true }, // taste-skill-ignore: emoji-tagged categories are in the brief
  { id: 'gifts', name: 'Gifts', emoji: '🎁', color: 'red', countsAsSpending: true }, // taste-skill-ignore: emoji-tagged categories are in the brief
  { id: 'fees', name: 'Fees', emoji: '🧾', color: 'brown', countsAsSpending: true }, // taste-skill-ignore: emoji-tagged categories are in the brief
  { id: 'uncategorized', name: 'Uncategorized', emoji: '📥', color: 'slate', countsAsSpending: true, locked: 'uncategorized' }, // taste-skill-ignore: emoji-tagged categories are in the brief
  { id: 'payment', name: 'Card payment', emoji: '💳', color: 'slate', countsAsSpending: false, locked: 'payment' }, // taste-skill-ignore: emoji-tagged categories are in the brief
];

export const tags: Tag[] = [
  { id: 'japan', name: 'Japan trip', color: 'red' },
  { id: 'reimbursable', name: 'Reimbursable', color: 'green' },
  { id: 'holiday-gifts', name: 'Holiday gifts', color: 'amber' },
  { id: 'home-office', name: 'Home office', color: 'blue' },
  { id: 'portugal', name: 'Portugal trip', color: 'orange' },
  { id: 'new-apartment', name: 'New apartment', color: 'teal' },
];

// ---------------------------------------------------------------------------------------------
// generator

const FIRST = '2021-01-01';
const THROUGH = '2026-10-31';
const OPEN = { dining: '2021-09-01', travel: '2022-10-01', grocery: '2024-01-01' };
// away: the everyday routine (groceries, coffee, rides at home) pauses
const AWAY: [string, string][] = [['2024-05-10', '2024-05-19'], ['2026-04-02', '2026-04-13']];
// the first months were spent mostly at home: fewer meals out and rides, more delivery
const HOMEBOUND = '2021-06-30';

const pad = (n: number) => String(n).padStart(2, '0'); // taste-skill-ignore: dates
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const MONTHS: [number, number][] = [];
for (let y = 2021, m = 1; iso(y, m, 1) <= THROUGH; m === 12 ? (y++, m = 1) : m++) MONTHS.push([y, m]);

function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261107);
const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
const chance = (p: number) => rand() < p;
const away = (date: string) => AWAY.some(([a, b]) => date >= a && date <= b);
const code = (n: number) => Array.from({ length: n }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789'[int(0, 33)]).join('');
// prices drift up about 3.5% a year from January 2021
const drift = (date: string) => 1.035 ** ((Date.parse(date) - Date.parse(FIRST)) / (365.25 * 86400000));
const dollars = (lo: number, hi: number, date?: string) => Math.round((lo + rand() * (hi - lo)) * (date ? drift(date) : 1) * 100) / 100;
function weighted<T>(items: [T, number][]): T {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let r = rand() * total;
  for (const [it, w] of items) { r -= w; if (r <= 0) return it; }
  return items[items.length - 1][0];
}
/** the price in force on a date, from a list of [from date, price] */
const priced = (date: string, steps: [string, number][]) => steps.filter(([from]) => date >= from).at(-1)?.[1] ?? null;

// which card this kind of spending goes on, on this date
type Kind = 'grocery' | 'dining' | 'travel' | 'other';
const cardFor = (kind: Kind, d: string): string => (kind !== 'other' && d >= OPEN[kind] ? kind : 'everyday');

type Row = Omit<Transaction, 'id'>;
const rows: Row[] = [];
function add(date: string | null, merchant: string, description: string, amount: number, cardId: string, categoryId: string, tagIds: string[] = [], note?: string) {
  if (!date || date > THROUGH || date < FIRST) return;
  rows.push({ date, merchant, description, amount: Math.round(amount * 100), cardId, categoryId, tagIds, ...(note ? { note } : {}) });
}
const spend = (date: string | null, kind: Kind, merchant: string, description: string, amount: number, categoryId: string, tagIds: string[] = [], note?: string) => {
  if (date) add(date, merchant, description, amount, cardFor(kind, date), categoryId, tagIds, note);
};

const restaurants: [[string, string, number, number], number][] = [
  [['Sweetgreen', 'SWEETGREEN #1234', 12, 17], 4],
  [['Chipotle', 'CHIPOTLE 2291', 10.5, 15], 3],
  [['Cava', 'CAVA 0412', 12, 17], 3],
  [['Shake Shack', 'SHAKE SHACK #1234', 15, 27], 2],
  [['Taqueria Luna', 'TST* TAQUERIA LUNA', 32, 64], 2],
  [['Ramen House', 'RAMEN HOUSE', 28, 52], 2],
  [['Corner Tacos', 'CORNER TACOS', 14, 25], 2],
  [['Noodle Bar', 'NOODLE BAR', 12, 21], 2],
  [["Sal's Pizza", "SAL'S PIZZA", 6, 13], 2],
  [['Trattoria Nove', 'TRATTORIA NOVE', 68, 125], 1],
];
const coffees: [[string, string, number, number], number][] = [
  [['Daybreak Coffee', 'SQ *DAYBREAK COFFEE', 4.6, 6.8], 4],
  [['Starbucks', 'STARBUCKS STORE 08812', 4.3, 6.5], 3],
  [['Paper Crane Coffee', 'PAPER CRANE COFFEE', 4.2, 5.8], 2],
  [['Cafe Marigold', 'TST* CAFE MARIGOLD', 4.8, 6.4], 2],
];
const takeout = ['THAI KITCHEN', 'GREEN BOWL', 'SUSHI HOUSE', 'CORNER TACOS', 'GYRO PLACE'];

for (const [y, m] of MONTHS) {
  const dim = daysIn(y, m), first = iso(y, m, 1);
  // a random day in [lo, hi] of this month that is not a day away; null when the whole range is away
  const D = (lo = 1, hi = dim): string | null => {
    for (let k = 0; k < 40; k++) { const d = iso(y, m, int(lo, Math.min(hi, dim))); if (!away(d)) return d; }
    return null;
  };
  const home = first <= HOMEBOUND;
  const busy = m === 12 ? 2 : 0; // December runs fuller

  // groceries: Trader Joe's most weeks (on Grocery Rewards once it exists), Whole Foods and Costco
  for (let start = 1; start <= dim; start += 7) if (chance(0.92)) { const d = D(start, start + 6); spend(d, 'grocery', "Trader Joe's", 'TRADER JOE S', dollars(home ? 48 : 34, home ? 118 : 98, d ?? first), 'groceries'); }
  for (const [lo, hi] of [[1, 15], [16, dim]]) { const d = D(lo, hi); spend(d, 'grocery', 'Whole Foods', 'WHOLEFDS MKT #1234', dollars(20, 76, d ?? first), 'groceries'); }
  { const d = D(); spend(d, 'grocery', 'Costco', 'COSTCO WHSE #1234', dollars(108, 236, d ?? first), 'groceries'); }

  // dining out and takeout
  for (let k = (home ? int(3, 6) : int(9, 13)) + busy; k > 0; k--) {
    const [name, desc, lo, hi] = weighted(restaurants), d = D();
    spend(d, 'dining', name, desc, dollars(lo, hi, d ?? first), 'dining');
  }
  for (let k = home ? int(4, 7) : int(1, 3); k > 0; k--) { const d = D(); spend(d, 'dining', 'DoorDash', `DOORDASH*${takeout[int(0, takeout.length - 1)]}`, dollars(22, 46, d ?? first), 'dining'); }
  // Uber Eats arrives filed under Transport (the descriptor says UBER): a fix for "apply to all"
  for (let k = int(1, 2); k > 0; k--) { const d = D(); spend(d, 'other', 'Uber Eats', 'UBER *EATS PENDING HELP.UBER.COM', dollars(19, 41, d ?? first), 'transport'); }

  for (let k = home ? int(5, 9) : int(9, 14); k > 0; k--) {
    const [name, desc, lo, hi] = weighted(coffees), d = D();
    spend(d, 'dining', name, desc, dollars(lo, hi, d ?? first), 'coffee');
  }

  // getting around
  for (let k = home ? int(1, 3) : int(3, 6); k > 0; k--) { const d = D(); spend(d, 'travel', 'Uber', 'UBER *TRIP HELP.UBER.COM', dollars(10, 32, d ?? first), 'transport'); }
  for (let k = int(0, 2); k > 0; k--) { const d = D(); spend(d, 'travel', 'Lyft', 'LYFT *RIDE', dollars(11, 25, d ?? first), 'transport'); }
  if (!home && chance(0.35)) { const d = D(); spend(d, 'travel', 'Amtrak', `AMTRAK .COM ${int(1000000, 9999999)}`, dollars(52, 112, d ?? first), 'transport'); }

  // shopping
  for (let k = int(4, 8) + busy; k > 0; k--) { const d = D(); spend(d, 'other', 'Amazon', `AMAZON MKTPL*${code(9)}`, dollars(8, 115, d ?? first), 'shopping'); }
  if (chance(0.5)) { const d = D(); spend(d, 'other', 'Amazon', 'AMAZON MKTPLACE PMTS AMZN.COM/BILL', -dollars(12, 60, d ?? first), 'shopping'); }
  for (let k = int(1, 2); k > 0; k--) { const d = D(); spend(d, 'other', 'Target', 'TARGET 00027821', dollars(20, 86, d ?? first), 'shopping'); }
  if (chance(0.4)) { const d = D(); spend(d, 'other', 'Uniqlo', 'UNIQLO USA 0123', dollars(35, 105, d ?? first), 'shopping'); }
  if (chance(0.3)) { const d = D(); spend(d, 'other', 'The Home Depot', 'THE HOME DEPOT #1234', dollars(16, 58, d ?? first), 'home'); }

  // health and care
  for (let k = int(1, 2); k > 0; k--) { const d = D(); spend(d, 'other', 'CVS Pharmacy', 'CVS/PHARMACY #1234', dollars(7, 42, d ?? first), 'health'); }
  if (chance(0.3)) { const d = D(); spend(d, 'other', 'Sephora', 'SEPHORA.COM', dollars(22, 62, d ?? first), 'personal'); }

  // going out
  for (let k = home ? 0 : int(0, 2); k > 0; k--) { const d = D(); spend(d, 'other', 'AMC Theatres', 'AMC THEATRES #1234', dollars(15, 30, d ?? first), 'entertainment'); }
  if (chance(0.15)) spend(D(), 'other', 'Steam', 'STEAMGAMES.COM 4259522985', weighted([[19.99, 2], [29.99, 1], [59.99, 1]]), 'entertainment');

  // fixed monthly charges, each with its price history (they bill on their day, away or not)
  const monthly: [number, string, string, Kind, string, [string, number][], string?][] = [
    [1, 'Lemonade', 'LEMONADE INSURANCE CO', 'other', 'bills', [['2021-06-01', 10.5], ['2023-09-01', 12.5]]],
    [3, 'Disney+', 'DISNEYPLUS.COM', 'other', 'subscriptions', [['2021-03-01', 7.99], ['2022-12-01', 10.99]]],
    [5, 'Anthropic', 'CLAUDE.AI SUBSCRIPTION', 'other', 'subscriptions', [['2024-04-01', 20]]],
    [9, 'Netflix', 'NETFLIX.COM', 'other', 'subscriptions', [['2020-10-01', 13.99], ['2022-02-01', 15.49], ['2026-01-01', 17.99]]],
    [11, 'HBO Max', 'HBO MAX', 'other', 'subscriptions', [['2021-01-01', 14.99]], '2023-04-30'],
    [12, 'iCloud+', 'APPLE.COM/BILL', 'other', 'subscriptions', [['2020-10-01', 2.99]]],
    [15, 'Xfinity', 'COMCAST XFINITY', 'other', 'bills', [['2020-10-01', 60], ['2023-09-01', 70], ['2026-03-01', 85]]],
    [17, 'YouTube Premium', 'GOOGLE *YouTubePremium', 'other', 'subscriptions', [['2023-02-01', 11.99], ['2023-08-01', 13.99]]],
    [21, 'Verizon', 'VZWRLSS*APOCC VISB', 'other', 'bills', [['2020-10-01', 65]]],
    [22, 'Spotify', 'Spotify USA', 'other', 'subscriptions', [['2020-10-01', 9.99], ['2023-08-01', 10.99], ['2024-07-01', 11.99], ['2026-08-01', 12.99]]],
    [14, 'Planet Fitness', 'PLANET FITNESS CLUB FEES', 'other', 'health', [['2022-08-01', 22.99], ['2024-06-01', 24.99]]],
    [3, 'ClassPass', 'CLASSPASS* MONTHLY', 'other', 'health', [['2026-08-01', 49]]],
  ];
  for (const [day, name, desc, kind, cat, steps, until] of monthly) {
    const d = iso(y, m, Math.min(day, dim)), price = priced(d, steps);
    if (price !== null && (!until || d <= until)) spend(d, kind, name, desc, price, cat);
  }

  // once a year
  if (m === 1 && y >= 2022) spend(iso(y, 1, 6), 'other', '1Password', '1PASSWORD ANNUAL', 35.88, 'subscriptions');
  if (m === 2 && y >= 2021) spend(iso(y, 2, 18), 'other', 'Amazon Prime', 'AMAZON PRIME*MEMBERSHIP FEE', y >= 2022 ? 139 : 119, 'subscriptions');
  if (m === 5 && y >= 2021) spend(iso(y, 5, 10), 'other', 'Costco membership', 'COSTCO *ANNUAL RENEWAL', y >= 2025 ? 65 : 60, 'subscriptions');
  if (m === 10 && y >= 2023) add(iso(y, 10, 6), 'Summit annual fee', 'ANNUAL MEMBERSHIP FEE', 60, 'travel', 'fees');
  // a flight every December
  if (m === 12) spend(iso(y, 12, int(15, 20)), 'travel', 'Delta', `DELTA AIR 006${int(1000000000, 9999999999)}`, dollars(340, 420, first), 'travel');
  // holiday gifts, every December
  if (m === 12) for (let k = int(6, 9); k > 0; k--) {
    const [name, desc, kind]: [string, string, Kind] = weighted([[['Amazon', `AMAZON MKTPL*${code(9)}`, 'other'], 3], [['Etsy', `ETSY.COM*${code(6)}`, 'other'], 2], [['Uniqlo', 'UNIQLO USA 0123', 'other'], 1], [['Bookshop.org', 'BOOKSHOP.ORG', 'other'], 1], [['Sephora', 'SEPHORA.COM', 'other'], 1], [['Le Labo', 'LE LABO', 'other'], 1]]);
    const d = iso(y, 12, int(1, 19));
    spend(d, kind, name, desc, dollars(22, 98, d), 'gifts', ['holiday-gifts']);
  }
}

// a haircut about every five and a half weeks
for (let t = Date.parse('2021-01-08'); ; t += int(35, 42) * 86400000) {
  const d = new Date(t).toISOString().slice(0, 10);
  if (d > THROUGH) break;
  if (!away(d)) spend(d, 'other', 'Fade Studio', 'SQ *FADE STUDIO', d < '2022-06-01' ? 40 : d < '2024-06-01' ? 45 : 52, 'personal');
}

// one-offs
spend('2021-04-17', 'other', 'Peloton', 'PELOTON* ACCESSORIES', 89.5, 'health');
spend('2022-06-11', 'other', 'Apple Store', 'APPLE STORE', 1299, 'shopping', [], 'MacBook Air M2');
spend('2024-11-29', 'other', 'Best Buy', 'BEST BUY 00011221', 449.99, 'shopping');
spend('2026-01-24', 'other', 'IKEA', 'IKEA US', 214.37, 'home');
spend('2026-03-14', 'other', 'Ticketmaster', 'TICKETMASTER*LCD SOUNDSYSTEM', 186.4, 'entertainment', [], 'LCD Soundsystem (2 tickets)');
spend('2026-06-09', 'other', 'Apple Store', 'APPLE STORE', 179, 'shopping');
spend('2026-06-12', 'other', 'Airbnb', `AIRBNB * ${code(10)}`, 486.2, 'travel', [], 'Weekend cabin getaway');
spend('2026-03-20', 'other', 'Etsy', 'ETSY.COM*MOONPRINTSHOP', 36.4, 'gifts');
spend('2026-08-08', 'other', 'Bookshop.org', 'BOOKSHOP.ORG', 28.75, 'gifts');
spend('2026-10-14', 'other', 'Etsy', 'ETSY.COM*CERAMICSBYJO', 52.1, 'gifts', [], 'Housewarming bowls for Sam & Maya');

// New apartment, August 2023
const NA = ['new-apartment'];
const move: [string, string, string, number, string][] = [
  ['2023-08-01', 'U-Haul', 'U-HAUL MOVING & STORAGE', 289.4, 'transport'],
  ['2023-08-02', 'Two Friends Moving', 'TWO FRIENDS MOVING', 1240, 'home'],
  ['2023-08-05', 'IKEA', 'IKEA US', 812.55, 'home'],
  ['2023-08-12', 'West Elm', 'WEST ELM #1234', 1899, 'home'],
  ['2023-08-14', 'The Home Depot', 'THE HOME DEPOT #1234', 164.2, 'home'],
  ['2023-08-19', 'The Container Store', 'THE CONTAINER STORE 49', 132.48, 'home'],
  ['2023-09-02', 'Article', 'ARTICLE.COM', 449, 'home'],
];
for (const [d, name, desc, amt, cat] of move) spend(d, 'other', name, desc, amt, cat, NA);

// Portugal trip, 10–19 May 2024, on Travel Card
const PT = ['portugal'];
const portugal: [string, string, string, number, string, string?][] = [
  ['2024-02-12', 'TAP Air Portugal', 'TAP AIR PORTUGAL 0472156', 1212.8, 'travel'],
  ['2024-03-04', 'Memmo Alfama', 'BOOKING.COM MEMMO ALFAMA', 894.6, 'travel'],
  ['2024-05-10', 'Lisboa Viva', 'METRO LISBOA', 12.6, 'transport'],
  ['2024-05-11', 'Pastéis de Belém', 'PASTEIS DE BELEM', 9.8, 'coffee', 'Six warm tarts straight from the oven'],
  ['2024-05-11', 'Time Out Market', 'TIME OUT MARKET LISBOA', 42.3, 'dining'],
  ['2024-05-12', 'Palácio da Pena', 'PARQUES DE SINTRA', 44, 'entertainment'],
  ['2024-05-12', 'Uber', 'UBER *TRIP LISBOA', 18.4, 'transport'],
  ['2024-05-13', 'Taberna da Rua das Flores', 'TABERNA RUA DAS FLORES', 58.9, 'dining'],
  ['2024-05-14', 'A Vida Portuguesa', 'A VIDA PORTUGUESA', 46.5, 'gifts'],
  ['2024-05-15', 'CP Comboios', 'CP COMBOIOS DE PORTUGAL', 52.4, 'transport'],
  ['2024-05-15', 'Torel Avantgarde', 'TOREL AVANTGARDE PORTO', 612, 'travel'],
  ['2024-05-16', 'Livraria Lello', 'LIVRARIA LELLO PORTO', 11, 'entertainment'],
  ['2024-05-16', "Graham's Port Lodge", 'GRAHAMS PORT LODGE', 38, 'entertainment'],
  ['2024-05-17', 'Cantinho do Avillez', 'CANTINHO DO AVILLEZ', 64.2, 'dining'],
  ['2024-05-18', 'Pingo Doce', 'PINGO DOCE PORTO', 23.15, 'groceries'],
  ['2024-05-19', 'Relay', 'RELAY AEROPORTO LISBOA', 14.3, 'groceries'],
];
for (const [d, name, desc, amt, cat, note] of portugal) add(d, name, desc, amt, 'travel', cat, PT, note);

// Home office, February 2026
const HO = ['home-office'];
spend('2026-02-07', 'other', 'Deskworks', 'DESKWORKS', 649, 'home', HO, 'Standing desk frame — 60×30 walnut');
spend('2026-02-09', 'other', 'Amazon', `AMAZON MKTPL*${code(9)}`, 379.99, 'home', HO);
spend('2026-02-11', 'other', 'Branch', 'BRANCH FURNITURE', 499, 'home', HO);
spend('2026-02-16', 'other', 'Amazon', `AMAZON MKTPL*${code(9)}`, 89.99, 'home', HO);

// Japan trip, 2–13 April 2026, all on Travel Card
const JP = ['japan'];
const japan: [string, string, string, number, string, string?][] = [
  ['2026-01-14', 'Japan Airlines', 'JAPAN AIRLINES 1312470551', 1486.4, 'travel'],
  ['2026-02-20', 'Hotel Gracery Shinjuku', 'BOOKING.COM HOTEL GRACERY', 684.2, 'travel'],
  ['2026-03-02', 'Japan Rail Pass', 'JAPAN RAIL PASS JRPASS.COM', 342, 'travel'],
  ['2026-04-02', '7-Eleven', 'SEVEN-ELEVEN NARITA T1', 8.42, 'groceries'],
  ['2026-04-02', 'Mobile Suica', 'MOBILE SUICA', 33.4, 'transport'],
  ['2026-04-03', 'Ichiran Shibuya', 'ICHIRAN SHIBUYA', 14.8, 'dining'],
  ['2026-04-03', 'Blue Bottle', 'BLUE BOTTLE KIYOSUMI', 6.4, 'coffee'],
  ['2026-04-04', 'teamLab Planets', 'TEAMLAB PLANETS TOKYO', 57.2, 'entertainment'],
  ['2026-04-04', 'Afuri Ebisu', 'AFURI EBISU', 12.9, 'dining'],
  ['2026-04-04', '7-Eleven', 'SEVEN-ELEVEN SHINJUKU 3', 9.82, 'groceries'],
  ['2026-04-05', 'Sushi Dai', 'SUSHI DAI TOYOSU', 62.3, 'dining'],
  ['2026-04-05', 'Uniqlo', 'UNIQLO GINZA', 88.3, 'shopping'],
  ['2026-04-06', 'Don Quijote', 'DON QUIJOTE SHIBUYA', 64.75, 'shopping'],
  ['2026-04-06', 'FamilyMart', 'FAMILYMART SHINJUKU', 7.4, 'groceries'],
  ['2026-04-06', 'Mobile Suica', 'MOBILE SUICA', 20, 'transport'],
  ['2026-04-07', 'Gyukatsu Motomura', 'GYUKATSU MOTOMURA', 18.4, 'dining'],
  ['2026-04-07', 'Shibuya Sky', 'SHIBUYA SKY', 17.6, 'entertainment'],
  ['2026-04-08', 'Ryokan Sakura', 'RYOKAN SAKURA KYOTO', 428, 'travel', 'Two nights in Higashiyama'],
  ['2026-04-08', 'Nishiki Market', 'NISHIKI MARKET KYOTO', 26.1, 'dining'],
  ['2026-04-09', '% Arabica', '% ARABICA ARASHIYAMA', 5.9, 'coffee'],
  ['2026-04-09', 'Lawson', 'LAWSON KYOTO', 9.15, 'groceries'],
  ['2026-04-10', 'Kikunoi', 'KIKUNOI ROAN', 148, 'dining', 'Kaiseki dinner in Kyoto'],
  ['2026-04-10', 'Mobile Suica', 'MOBILE SUICA', 15, 'transport'],
  ['2026-04-11', 'Ippudo', 'IPPUDO GINZA', 13.2, 'dining'],
  ['2026-04-11', 'Itoya', 'ITOYA GINZA', 41.6, 'gifts'],
  ['2026-04-12', 'Ekibenya Matsuri', 'EKIBENYA MATSURI TOKYO', 10.9, 'dining'],
  ['2026-04-12', '7-Eleven', 'SEVEN-ELEVEN TOKYO STN', 6.95, 'groceries'],
  ['2026-04-13', 'Fa-So-La Narita', 'FA-SO-LA NARITA', 54.8, 'gifts'],
];
for (const [d, name, desc, amt, cat, note] of japan) add(d, name, desc, amt, 'travel', cat, JP, note);
spend('2026-04-13', 'other', 'Uber', 'UBER *TRIP HELP.UBER.COM', 64.2, 'transport', JP);

// Reimbursable: a conference most autumns, and client meals
const RB = ['reimbursable'];
const work: [string, Kind, string, string, number, string][] = [
  ['2021-11-09', 'dining', 'Trattoria Nove', 'TRATTORIA NOVE', 118.2, 'dining'],
  ['2022-10-17', 'other', 'Southwest', 'SOUTHWEST AIR 5262144', 286.4, 'travel'],
  ['2022-10-19', 'other', 'Hotel Van Zandt', 'HOTEL VAN ZANDT AUSTIN', 734.1, 'travel'],
  ['2022-10-19', 'dining', 'Franklin Barbecue', 'FRANKLIN BARBECUE', 46.8, 'dining'],
  ['2022-10-20', 'other', 'Uber', 'UBER *TRIP HELP.UBER.COM', 34.6, 'transport'],
  ['2023-10-10', 'other', 'United', 'UNITED 0162209871234', 312.2, 'travel'],
  ['2023-10-12', 'other', 'The Maven Hotel', 'THE MAVEN DENVER', 598, 'travel'],
  ['2023-10-12', 'dining', 'Tavernetta', 'TAVERNETTA DENVER', 92.4, 'dining'],
  ['2025-03-18', 'other', 'Amtrak', 'AMTRAK .COM 8812043', 164, 'transport'],
  ['2025-03-20', 'other', 'Revere Hotel', 'REVERE HOTEL BOSTON', 512.3, 'travel'],
  ['2025-11-18', 'dining', 'Trattoria Nove', 'TRATTORIA NOVE', 126.4, 'dining'],
  ['2026-06-24', 'dining', 'Taqueria Luna', 'TST* TAQUERIA LUNA', 88.3, 'dining'],
  ['2026-09-08', 'other', 'United', 'UNITED 0162345678901', 318.6, 'travel'],
  ['2026-09-14', 'other', 'Uber', 'UBER *TRIP HELP.UBER.COM', 38.2, 'transport'],
  ['2026-09-15', 'dining', "Lou Malnati's", "LOU MALNATI'S PIZZERIA", 38.4, 'dining'],
  ['2026-09-16', 'other', 'Hilton Chicago', 'HILTON CHICAGO', 612.45, 'travel'],
  ['2026-09-16', 'other', 'Uber', 'UBER *TRIP HELP.UBER.COM', 41.75, 'transport'],
];
for (const [d, kind, name, desc, amt, cat] of work) spend(d, kind, name, desc, amt, cat, RB);

// came through without a category
add('2026-09-19', 'KT Market', 'SQ *KT MARKET', 18.5, 'everyday', 'uncategorized');
add('2026-09-27', 'VintageFnd', 'PAYPAL *VINTAGEFND', 42, 'everyday', 'uncategorized');
add('2026-10-04', 'Stall 23', 'TST* STALL 23', 16.25, 'everyday', 'uncategorized');
add('2026-10-11', 'Nomad Goods', 'SP * NOMAD GOODS', 69.95, 'everyday', 'uncategorized', [], 'Leather phone case');
add('2026-10-18', 'Market Stall Co', 'SQ *MARKET STALL CO', 23, 'grocery', 'uncategorized');
add('2026-10-23', 'ParkWhiz', 'CKE*PARKWHIZ', 28, 'everyday', 'uncategorized');
add('2026-10-29', 'Flea Market', 'POPUP*FLEA MARKET', 35, 'everyday', 'uncategorized');

// Card payments: autopay of the previous month's statement balance, around the 20th.
// They are money moving between accounts, not spending, so their category does not count.
const autopay: Record<string, [string, string, number]> = {
  everyday: ['Northwind autopay', 'PAYMENT RECEIVED', 20],
  dining: ['Northwind autopay', 'PAYMENT RECEIVED', 20],
  grocery: ['Harbor autopay', 'PAYMENT RECEIVED', 22],
  travel: ['Summit autopay', 'PAYMENT RECEIVED', 24],
};
const key = (y: number, m: number) => `${y}-${pad(m)}`;
const charged = new Map<string, number>();
for (const r of rows) { const k = r.cardId + ' ' + r.date.slice(0, 7); charged.set(k, (charged.get(k) ?? 0) + r.amount); }
const payments: Row[] = [];
MONTHS.forEach(([y, m], i) => {
  if (i === 0) return;
  const prev = key(...MONTHS[i - 1]);
  for (const c of cards) {
    const owed = charged.get(c.id + ' ' + prev) ?? 0;
    if (owed <= 0) continue;
    const [merchant, description, day] = autopay[c.id];
    payments.push({ date: iso(y, m, day), merchant, description, amount: -owed, cardId: c.id, categoryId: 'payment', tagIds: [] });
  }
});
rows.push(...payments);

const ordered = rows.map((r, i) => ({ r, i })).sort((a, b) => (a.r.date < b.r.date ? -1 : a.r.date > b.r.date ? 1 : a.i - b.i));
export const transactions: Transaction[] = ordered.map(({ r }, i) => ({ id: `tx-${String(i + 1).padStart(5, '0')}`, ...r })); // taste-skill-ignore: ids

export const dataset: Dataset = { cards, categories, tags, transactions, through: THROUGH };

// the figures that must agree
console.assert(transactions.every((t) => Number.isInteger(t.amount)), 'mock: every amount is whole cents');
console.assert(transactions.every((t) => cards.some((c) => c.id === t.cardId) && categories.some((c) => c.id === t.categoryId)), 'mock: every row points at a real card and category');
console.assert(!transactions.some((t) => t.cardId in OPEN && t.date < OPEN[t.cardId as keyof typeof OPEN]), 'mock: no card is used before it opened');
for (let i = 1; i < MONTHS.length; i++) for (const c of cards) {
  const cur = key(...MONTHS[i]), prev = key(...MONTHS[i - 1]);
  const paid = -transactions.filter((t) => t.cardId === c.id && t.categoryId === 'payment' && t.date.startsWith(cur)).reduce((s, t) => s + t.amount, 0);
  const owed = Math.max(0, transactions.filter((t) => t.cardId === c.id && t.categoryId !== 'payment' && t.date.startsWith(prev)).reduce((s, t) => s + t.amount, 0));
  console.assert(paid === owed, `mock: ${c.short} ${cur} autopay ${paid} equals ${prev} charges ${owed}`);
}
