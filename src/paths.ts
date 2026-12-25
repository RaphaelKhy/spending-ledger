import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('..', import.meta.url));

/** your own files, kept out of the repo: a folder beside it, unless SPENDING_DATA names another */
export const DATA_DIR = process.env.SPENDING_DATA ?? join(REPO, '../spending-ledger-data');
export const RULES_DIR = join(DATA_DIR, 'rules');
export const ACCOUNTS_FILE = join(DATA_DIR, 'accounts.csv');
/** generic rules (common chains, card payments, fees) that `spending init` copies for a new user */
export const STARTER_RULES_DIR = join(REPO, 'starter-rules');
