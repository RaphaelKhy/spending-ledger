# Spending Ledger web

The frontend: Overview, History, Transactions, Recurring, Categories & Tags. Vite + React + TypeScript.

Charts over time come from one filter: Transactions filters by category, tag, card, merchant, search
and dates (`src/lib/filters.ts`, kept in the URL), and once anything but dates narrows the list, a
monthly bar chart of those rows sits above it (`src/components/FilterChart.tsx`; the per-year averages
and event labels are shared with History in `src/lib/series.ts`). So `#/transactions?cat=groceries`
is "Groceries over time", `?merchant=Starbucks` or `?tag=…` likewise; clicking a bar shows that month.

```bash
npm install
npm run dev        # http://localhost:5173
npm run build && npm run preview

# Interactive showcase demo (always uses sample data, relative paths for GitHub Pages)
npm run dev:demo
npm run build:demo && npm run preview:demo
```

`npm run build` puts the ledger it finds into `dist/`, so never publish a build made on a computer that has yours.
`npm run build:demo` always leaves out `web-dataset.json`, uses relative asset paths (`base: './'`), and adds
a quiet `Demo` pill with reset and GitHub links (`.github/workflows/pages.yml` publishes it to GitHub Pages).

## Data

The app reads the real ledger when it exists: `bin/spending rebuild` (repo root) writes
`~/Documents/Finance/Ledger/web-dataset.json`, and the `ledger` plugin in `vite.config.ts`
serves it as `virtual:ledger-dataset` (`src/data/source.ts`). Personal data never lives in this repo;
a running dev server reloads when a rebuild in a terminal rewrites the file. Without the file the app falls back to
**`src/data/mock.ts`** (shape in `src/data/types.ts`).

Amounts are integer cents: positive is a charge, negative a refund or card payment (the export flips
the ledger's sign). Categories with `countsAsSpending: false` (Card payment, Transfers and income,
Cash back, Excluded) are left out of every spending total. `incomplete` marks months whose files
aren't all in yet; Overview opens on the newest complete month and notes why a month isn't final.

## Edits

With the real ledger, every edit is saved to your rules files (`spending-ledger-data/rules/`, beside the repo), so `bin/spending rebuild` and the
CLI see exactly what the app shows: notes, per-transaction categories and tags (`overrides.csv`),
"apply to all from this merchant" (the merchant's category in `merchants.csv`, plus a new merchant and
alias for rows that had none), and the category and tag lists with their emoji and colors
(`categories.csv`, `tags.csv`), and card colours from Settings → Cards (`cards.csv`: account id and `#rrggbb`; a card not listed gets a built-in colour). The page shows an edit at once and sends it to `POST /api/edit`; the
`ledger` plugin in `vite.config.ts` forks the backend's edit server (`../src/web-server.ts`), which
reads the CSV files once, applies the edit (`../src/web-edits.ts`), rebuilds in about 0.2 s and
replies with the new dataset. Undo restores the rules files from a snapshot taken before the edit (and
refuses if they changed outside the app since). Saving a file under `../src/` restarts the edit server (after any edit in progress),
so edits never run old code. The first edit of each dev-server session copies
the rules to `~/Documents/Finance/Ledger/rules-backups/`.

With the mock, edits stay in `localStorage` (`spending-ledger:edits:v1`) as a layer over the dataset,
and "Reset all edits" on Categories & Tags clears them. The theme and chart settings are always saved
in `localStorage` under `spending-ledger:prefs`.

`?theme=light|dark|system` in the URL sets the appearance (handy for screenshots).
