# Spending Ledger

See where your money goes, on your own computer. Download the CSV files your bank already offers, and
Spending Ledger turns them into one ledger: sorted into categories by rules you control, and shown in a
local web app, month over month and year over year. Nothing is uploaded, and it never connects to your bank.

**[Try the live demo](https://raphaelkhy.github.io/spending-ledger/)** — interactive showcase with 6 years of
sample transactions (every edit saves locally in your browser).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/overview-dark.png">
  <img src="docs/screenshots/overview.png" alt="Overview: what a month cost, by category, against your average">
</picture>

| History | Transactions | Recurring |
|---|---|---|
| ![History: every month and year](docs/screenshots/history.png) | ![Transactions: one category over time](docs/screenshots/transactions.png) | ![Recurring: what bills next and price rises](docs/screenshots/recurring.png) |

The screenshots use the made-up sample data the app starts with.

## Get started

You need a Mac or Linux computer and [Node 24+](https://nodejs.org). Run every command from the repo's folder.

**1. Try it with sample data**

```bash
npm install
(cd web && npm install && npm run dev)
```

Open http://localhost:5173. Leave it running and use a second terminal for the next steps.

**2. Create your data folder**

```bash
bin/spending init
```

This makes `spending-ledger-data/` next to the repo. Your accounts and rules live there, never in the repo.

**3. List your accounts**

Add one line per account to `spending-ledger-data/accounts.csv`:

```csv
id,institution,product,type,last,dir,opened,closed,note,csv
northwind-visa-1234,Northwind,Visa,credit_card,1234,Northwind/Visa,,,,
northwind-checking-5678,Northwind,Checking,checking,5678,Northwind/Checking,,,,
```

`type` is `checking`, `savings`, `credit_card` or `store_card`. `dir` is the account's folder in step 4.

**4. Add your transactions**

On your bank's site, look for "Download" or "Export" and choose **CSV**. Put the files in the account's folder:

```
~/Documents/Finance/Statements/Northwind/Visa/any-name.csv
                               └─── dir ────┘
```

File names don't matter, and files may overlap: a transaction found in two files counts once.

**5. Build your ledger**

```bash
bin/spending rebuild
```

It prints the money out and in for each account, so you can check them at a glance. The open page switches
from the sample data to yours.

**6. Sort what's left**

Common stores are categorized already. For the rest, open **Transactions** and click a row's category. Tick
**Apply to all** first if you want your choice to cover every charge from that merchant, now and later.

**Each month:** add the new files and run `bin/spending rebuild` again.

### If something looks wrong

| You see | Do this |
|---|---|
| `skipped … files` | Download them again as CSV. PDF, Excel and Quicken files aren't read. |
| `no header row` | Add `Date,Description,Amount` as the file's first line, in the order of its columns. Or name the columns, see below. |
| `can't tell whether purchases are positive or negative` | Set `csv` for that account, see below. |
| Out and in are swapped | The same: set `csv` for that account. |
| The latest month says it isn't final | Its files stop before the month ends. If a file does cover the whole month, name it after its last day, like `2025-01-31.csv`. |

`bin/spending read <account>` shows how each file is read, without saving anything.

## CSV files

The columns are found by name: a date, a description, and either one amount or separate debit and credit
columns. If the file has a running balance, the rows are checked against it. When a file isn't clear, it is
refused rather than guessed at, and the account's `csv` field in `accounts.csv` settles it:

| `csv` | Meaning |
|---|---|
| `purchases=positive` | Purchases are positive numbers (or `negative`) |
| `dates=dmy` | The day comes before the month (or `mdy`) |
| `date=Posted On` | The name of a column: also `description`, `amount`, `debit`, `credit`, `type`, `balance` |

Separate several with semicolons: `purchases=positive; description=Memo`.

## Accounts

- `id`: any unique name. Your edits refer to it, so don't change it later.
- `last`: the last digits of the number. `opened`, `closed`: optional dates (YYYY-MM-DD). `note`: for you.
- An account without files: leave `dir` empty. Payments to it still count as transfers.
- To keep things elsewhere, set `SPENDING_DATA` (accounts and rules), `SPENDING_STATEMENTS` (CSV files) or
  `SPENDING_LEDGER` (the finished ledger, normally in `~/Documents/Finance/Ledger`). The web app reads the
  finished ledger from its normal place.

## Commands

```bash
bin/spending init                    # create your data folder
bin/spending rebuild                 # read every CSV file and build the ledger
bin/spending read <account|all>      # show how the files are read, without saving
bin/spending summary --year 2025     # monthly spending by group (* = incomplete month)
bin/spending find "trader joe"       # search; shows the ids the commands below need
bin/spending categorize Groceries <id>
bin/spending note <id> "birthday gift"
bin/spending tag <tag> <id>          # the tag must be in tags.csv (or add it in the app)
bin/spending exclude <id>            # leave it out of every total
bin/spending kind reimbursement <id>
```

## How it works

- `src/` reads the files (`import.ts`), removes repeats, recognizes merchants, sorts transactions into kinds and
  categories, and writes `ledger.sqlite`, `checks.md` and the web app's data. TypeScript, run directly by
  Node: no build step. `npm test` and `npm run typecheck` check it.
- `schema/schema.sql` has the tables, and the `spending` view: the one rule for what counts as spending.
- `web/` is the app (see [web/README.md](web/README.md)). Changes you make there are saved to your rules.
- `starter-rules/` is what `init` copies for you: common stores, card payments, transfers and fees.
- Your rules, in `spending-ledger-data/rules/`: `categories.csv`, `merchants.csv`, `tags.csv`, `cards.csv`
  (colours), `overrides.csv` (changes to single transactions) and `merchant-aliases.csv`, which turns text in a
  description into a merchant or a kind. The longest match wins.
- A withdrawal that matches a payment one of your cards received is treated as that card payment, so it
  isn't counted twice.

## Contributing

If your bank's CSV isn't read correctly, open an issue with its header row and two or three **made-up** rows.
Never post real transactions or account numbers.

## License

MIT, see [LICENSE](LICENSE).
