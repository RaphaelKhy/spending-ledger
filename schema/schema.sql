-- Spending ledger. Rebuilt from scratch on every run by `spending rebuild`; never edited by hand.
-- Money is integer cents, signed: negative = money left you.

CREATE TABLE accounts (
  account_id   TEXT PRIMARY KEY,
  institution  TEXT NOT NULL,
  product      TEXT NOT NULL,
  type         TEXT NOT NULL CHECK (type IN ('checking', 'savings', 'credit_card', 'store_card')),
  last_digits  TEXT NOT NULL,
  opened       TEXT,
  closed       TEXT,
  tracked      INTEGER NOT NULL
);

-- one row per CSV file
CREATE TABLE statements (
  statement_id   TEXT PRIMARY KEY,
  account_id     TEXT NOT NULL REFERENCES accounts,
  period_start   TEXT,
  period_end     TEXT NOT NULL,
  opening_cents  INTEGER,          -- only for files with a balance column
  closing_cents  INTEGER,
  source_file    TEXT NOT NULL,
  status         TEXT NOT NULL CHECK (status IN ('reconciled', 'unreconciled', 'unverified')),
  diff_cents     INTEGER,
  first_bad_line TEXT
);

CREATE TABLE categories (
  category  TEXT PRIMARY KEY,
  grp       TEXT NOT NULL
);

CREATE TABLE merchants (
  merchant_id      TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  default_category TEXT REFERENCES categories
);

CREATE TABLE transactions (
  txn_id                  TEXT PRIMARY KEY,
  account_id              TEXT NOT NULL REFERENCES accounts,
  statement_id            TEXT NOT NULL REFERENCES statements,
  date                    TEXT NOT NULL,
  posted_date             TEXT,
  amount_cents            INTEGER NOT NULL,
  description_raw         TEXT NOT NULL,
  section                 TEXT NOT NULL,
  running_balance_cents   INTEGER,
  source_locator          TEXT NOT NULL,
  merchant_id             TEXT REFERENCES merchants,
  kind                    TEXT NOT NULL,
  counterparty_account_id TEXT REFERENCES accounts,
  category                TEXT REFERENCES categories,
  note                    TEXT,
  excluded                INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX transactions_date ON transactions (date);
CREATE INDEX transactions_account ON transactions (account_id, date);

CREATE TABLE tags (
  tag   TEXT PRIMARY KEY,
  label TEXT NOT NULL
);

CREATE TABLE transaction_tags (
  txn_id TEXT NOT NULL REFERENCES transactions,
  tag    TEXT NOT NULL REFERENCES tags,
  PRIMARY KEY (txn_id, tag)
);

-- The one rule for what counts as spending: kind alone (plus your exclusions).
CREATE VIEW spending AS
SELECT
  t.*,
  CASE WHEN t.kind IN ('purchase', 'refund', 'reimbursement', 'fee', 'interest', 'cash_withdrawal') AND t.excluded = 0
       THEN -t.amount_cents ELSE 0 END AS spend_cents,
  CASE WHEN t.kind IN ('purchase', 'refund', 'reimbursement', 'fee', 'interest', 'cash_withdrawal')
       THEN c.grp ELSE 'Not spending' END AS budget_group,
  substr(t.date, 1, 7) AS month
FROM transactions t
LEFT JOIN categories c ON c.category = t.category;
