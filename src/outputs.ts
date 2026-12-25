import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runChecks, type CheckSummary } from './checks.ts';
import { exportWebDataset } from './export-web.ts';
import { writeLedger, type Ledger } from './ledger.ts';
import { LEDGER_DIR } from './sources.ts';

export const CHECKS_FILE = join(LEDGER_DIR, 'checks.md');
/** the web app reads this file (see web/vite.config.ts); a running dev server reloads when it changes */
export const WEB_DATASET_FILE = join(LEDGER_DIR, 'web-dataset.json');

/** Write everything a rebuild produces: ledger.sqlite, checks.md and the web app's dataset. */
export function writeOutputs(l: Ledger): { checks: CheckSummary; datasetJson: string } {
  writeLedger(l);
  const checks = runChecks(l);
  writeFileSync(CHECKS_FILE, checks.markdown);
  const datasetJson = JSON.stringify(exportWebDataset(l, checks));
  writeFileSync(WEB_DATASET_FILE, datasetJson);
  return { checks, datasetJson };
}
