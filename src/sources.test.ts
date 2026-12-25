import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Account } from './types.ts';

test('CSV files are found in subfolders; other downloads are reported, papers kept on purpose are not', async () => {
  const root = mkdtempSync(join(tmpdir(), 'statements-'));
  try {
    process.env.SPENDING_STATEMENTS = root; // read when the module loads
    const { exportFiles, skippedFiles } = await import('./sources.ts');
    mkdirSync(join(root, 'Bank/Card/2025'), { recursive: true });
    for (const f of ['activity.csv', '2025/more.CSV', '2025/january.pdf', 'activity.qfx', '2025_1099-INT.pdf', 'year-end-summary.pdf', '.hidden.csv']) writeFileSync(join(root, 'Bank/Card', f), '');
    const card: Account = { id: 'card', institution: 'Bank', product: 'Card', type: 'credit_card', last: '1234', tracked: true, dir: 'Bank/Card' };
    assert.deepEqual(exportFiles(card).map((f) => f.name), ['2025/more.CSV', 'activity.csv']);
    assert.deepEqual(skippedFiles(card), ['Bank/Card/2025/january.pdf', 'Bank/Card/activity.qfx']);
    assert.throws(() => exportFiles({ ...card, dir: 'Bank/Nope' }), /Create it, or fix dir for card/);
  } finally { rmSync(root, { recursive: true }); }
});
