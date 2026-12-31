// Where the app's rows come from: the real ledger when it has been built, else the mock.
//
// `virtual:ledger-dataset` is served by the Vite plugin in vite.config.ts from
// ~/Documents/Finance/Ledger/web-dataset.json (written by `bin/spending rebuild`), so personal data
// never lives in this repo. It is null when that file doesn't exist yet; a ledger without transactions
// (no statement was read) counts as not built.

import ledger from 'virtual:ledger-dataset';
import { dataset as mock, DATASET_VERSION as MOCK_VERSION } from './mock';
import type { Dataset } from './types';

const built = ledger?.transactions.length ? ledger : null;

export const usingLedger = built !== null;

/** True in GitHub Pages / standalone showcase demo builds (`vite --mode demo`). */
export const isDemoBuild = import.meta.env.MODE === 'demo';

/** Optional repository URL injected by GitHub Actions during Pages deployment. */
export const repoUrl: string | null = (import.meta.env.VITE_REPO_URL as string | undefined)?.trim() || null;

export const dataset: Dataset = built ?? mock;

/**
 * Per-transaction edits are kept only while this stays the same. Ledger transaction ids are stable
 * across rebuilds (a hash of account, date, amount and occurrence), so the version is constant.
 */
export const DATASET_VERSION = usingLedger ? 'ledger-v1' : MOCK_VERSION;

/**
 * With the real ledger, edits are saved by the dev server's edit server into your rules files
 * (see vite.config.ts); with the mock they stay in this browser.
 */
export const serverEdits = usingLedger;
