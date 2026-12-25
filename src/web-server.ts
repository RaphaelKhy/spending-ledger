// The web app's edit server, forked by web/vite.config.ts and spoken to over IPC.
//
// It reads the CSV files once and keeps them; for every batch of edits it applies
// them to the rules folder (RULES_DIR; web-edits.ts), derives the ledger again from the kept parse, writes the usual outputs
// (ledger.sqlite, checks.md, web-dataset.json) and replies with the new dataset. A batch that fails
// leaves the rules exactly as it was. Each batch snapshots the rules files first, which is what undo
// restores; undo refuses if the files were changed outside the app in between.
//
// Messages: { id, type: 'edit', ops: Op[] } | { id, type: 'undo' }
// Replies:  { id, ok: true, dataset: string, undoable: boolean, notice?: string } | { id, ok: false, error: string }
//           (notice: what the edit couldn't do as asked, for the app to show)

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACCOUNTS } from './accounts.ts';
import { deriveLedger, parseStatements, type Ledger, type Parsed } from './ledger.ts';
import { writeOutputs } from './outputs.ts';
import { RULES_DIR } from './paths.ts';
import { loadRules, requireRules } from './rules.ts';
import { LEDGER_DIR, statementSignature } from './sources.ts';
import { applyOps, EditError, RULE_FILES, type Op } from './web-edits.ts';

type Msg = { id: number; type: 'edit'; ops: Op[] } | { id: number; type: 'undo' };
type Files = Record<string, string>;

const tracked = ACCOUNTS.filter((a) => a.tracked);
let parsed: Parsed | undefined;
let signature = '';
let derived: { files: string; ledger: Ledger } | undefined;
const undoStack: { before: Files; after: Files }[] = [];
let backedUp = false;
/** category ids renamed so far (old → new), for edits the app sent before it saw the rename */
const renames = new Map<string, string>();

const readRules = (): Files => { requireRules(); return Object.fromEntries(RULE_FILES.map((f) => [f, readFileSync(join(RULES_DIR, f), 'utf8')])); };
const writeRules = (files: Files): void => { for (const [f, text] of Object.entries(files)) writeFileSync(join(RULES_DIR, f), text); };
const same = (a: Files, b: Files): boolean => RULE_FILES.every((f) => a[f] === b[f]);

/** the CSV files as read, read again when one was added or replaced */
function statements(): Parsed {
  const sig = statementSignature(tracked);
  if (!parsed || sig !== signature) {
    const t0 = Date.now();
    parsed = parseStatements();
    signature = sig;
    derived = undefined;
    console.log(`[edit server] read ${parsed.statements.length} files in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  }
  return parsed;
}

/** the ledger for the rules as they are on disk now (reused while the files are unchanged) */
function ledgerFor(files: Files): Ledger {
  const key = RULE_FILES.map((f) => files[f]).join('\u0000');
  const p = statements();
  if (derived?.files !== key) derived = { files: key, ledger: deriveLedger(p, loadRules()) };
  return derived.ledger;
}

/** a copy of the rules the first time this server changes it, in Ledger/rules-backups/<time>/ */
function backupOnce(): void {
  if (backedUp) return;
  const dir = join(LEDGER_DIR, 'rules-backups', new Date().toISOString().replace(/[:.]/g, '-'));
  mkdirSync(dir, { recursive: true });
  for (const f of RULE_FILES) copyFileSync(join(RULES_DIR, f), join(dir, f));
  backedUp = true;
}

function rebuild(files: Files): string {
  return writeOutputs(ledgerFor(files)).datasetJson;
}

function handle(msg: Msg): object {
  const before = readRules();
  if (msg.type === 'undo') {
    const last = undoStack.pop();
    if (!last) return { ok: false, error: 'Nothing to undo' };
    if (!same(before, last.after)) { undoStack.length = 0; return { ok: false, error: 'The rules files changed outside the app, so undo is off' }; }
    writeRules(last.before);
    return { ok: true, dataset: rebuild(last.before), undoable: undoStack.length > 0 };
  }
  try {
    backupOnce();
    const r = new Map(renames);
    const notices = applyOps(msg.ops, ledgerFor(before), RULES_DIR, r);
    const after = readRules();
    const dataset = rebuild(after); // loadRules() inside validates what was written
    for (const [k, v] of r) renames.set(k, v);
    undoStack.push({ before, after });
    if (undoStack.length > 30) undoStack.shift();
    return { ok: true, dataset, undoable: true, ...(notices.length ? { notice: notices.join(' ') } : {}) };
  } catch (e) {
    writeRules(before);
    derived = undefined;
    if (!(e instanceof EditError)) console.error('[edit server]', e);
    return { ok: false, error: (e as Error).message };
  }
}

process.on('message', (msg: Msg) => {
  const t0 = Date.now();
  const reply = handle(msg);
  if (msg.type === 'edit') console.log(`[edit server] ${msg.ops.map((o) => o.op).join(', ')} in ${Date.now() - t0} ms`);
  process.send!({ id: msg.id, ...reply });
});
// parse now, so the first edit doesn't wait for it
setImmediate(() => { try { ledgerFor(readRules()); } catch (e) { console.error('[edit server]', e); } });
process.on('disconnect', () => process.exit(0));
