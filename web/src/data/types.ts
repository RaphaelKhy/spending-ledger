// The shapes every screen renders from. The mock dataset (mock.ts) and, later, the real ledger
// both produce a `Dataset`; nothing else in the app knows where the rows came from.

/** A category or tag colour: a pale tile with the dark of its own hue as ink (see styles/tokens.css). */
export type Hue = 'blue' | 'teal' | 'green' | 'olive' | 'amber' | 'orange' | 'red' | 'pink' | 'brown' | 'slate';

export interface Card {
  id: string;
  /** "Northwind Everyday Visa" */
  name: string;
  /** "Everyday Visa", for tight columns */
  short: string;
  issuer: string;
  /** a credit card, or a bank account whose spending (debit card, Zelle, checks) also counts */
  kind?: 'card' | 'bank';
  /** last digits as printed on the statement */
  last4: string;
  /** flat colour of the physical card, for the small card mark */
  art: string;
  artInk: string;
  /** the issuer's colour, which `art` goes back to when a custom one is cleared */
  defaultArt?: string;
}

export interface Category {
  id: string;
  name: string;
  emoji: string;
  color: Hue;
  /** false for card payments and anything else that is money moving, not money spent */
  countsAsSpending: boolean;
  /** built-in categories that cannot be deleted ('system' = the ledger's non-spending buckets) */
  locked?: 'uncategorized' | 'payment' | 'system';
}

export interface Tag {
  id: string;
  name: string;
  color: Hue;
}

export interface Transaction {
  id: string;
  /** transaction date (posting date when the statement shows no other), YYYY-MM-DD */
  date: string;
  /** cleaned merchant name, the key "apply to all from this merchant" groups by */
  merchant: string;
  /** the raw statement descriptor */
  description: string;
  /** integer cents. Positive = a charge; negative = a refund, credit or card payment */
  amount: number;
  cardId: string;
  categoryId: string;
  tagIds: string[];
  /** your note, from the ledger's overrides */
  note?: string;
}

export interface Dataset {
  cards: Card[];
  categories: Category[];
  tags: Tag[];
  transactions: Transaction[];
  /** last statement date covered by the rows, YYYY-MM-DD */
  through: string;
  /** each card's own last statement date, by card id (cards missing here are covered through `through`) */
  coverage?: Record<string, string>;
  /**
   * Months whose spending is not final, by "YYYY-MM": `pending` = accounts whose statement for the
   * month isn't out yet. Only the real ledger sets this.
   */
  incomplete?: Record<string, { pending: string[] }>;
}
