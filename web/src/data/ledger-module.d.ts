declare module 'virtual:ledger-dataset' {
  import type { Dataset } from './types';
  /** the real ledger export, or null when `bin/spending rebuild` hasn't written one yet */
  const ledger: Dataset | null;
  export default ledger;
}

interface ImportMetaEnv {
  readonly VITE_REPO_URL?: string;
}
