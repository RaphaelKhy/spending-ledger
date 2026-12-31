import { fork, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import { ACCOUNTS_FILE } from '../src/paths.ts';

const DEFAULT_DATASET = join(homedir(), 'Documents/Finance/Ledger/web-dataset.json');
const EDIT_SERVER = fileURLToPath(new URL('../src/web-server.ts', import.meta.url));
/** the backend code the edit server runs: a change there restarts it, so edits never use stale code */
const BACKEND_DIRS = [fileURLToPath(new URL('../src/', import.meta.url))];

/**
 * The real ledger, two ways:
 *
 * - `virtual:ledger-dataset` serves Ledger/web-dataset.json, read from outside the repo so personal
 *   data is never committed. Without the file the module is `null` and the app shows the mock.
 * - `POST /api/edit` hands the app's edits to the backend's edit server (src/web-server.ts, forked
 *   here), which writes them to the rules folder, rebuilds, and replies with the new dataset.
 *
 * The page reloads when the dataset file changes, unless the change is the edit server's own write
 * (the app already has that dataset from the reply). So `bin/spending rebuild` in a terminal still
 * refreshes an open page.
 */
function ledger(demo: boolean): Plugin {
  const file = process.env.SPENDING_WEB_DATASET ?? DEFAULT_DATASET;
  // demo builds always use the mock dataset and never touch personal files on disk;
  // pointing the app at another file (e.g. a missing one, to see the mock) turns editing off
  const editable = !demo && file === DEFAULT_DATASET;
  const id = 'virtual:ledger-dataset';
  const resolved = `\0${id}`;

  let child: ChildProcess | undefined;
  let seq = 0;
  const pending = new Map<number, (reply: Record<string, unknown>) => void>();
  let inFlight = 0;
  let lastWritten: string | undefined;
  let changedDuringEdit = false;
  let codeChanged = false;

  const start = (): ChildProcess => {
    const c = fork(EDIT_SERVER, [], { execArgv: ['--disable-warning=ExperimentalWarning'] });
    c.on('message', (m: { id: number }) => { pending.get(m.id)?.(m); pending.delete(m.id); });
    c.on('exit', () => {
      for (const done of pending.values()) done({ ok: false, error: 'The edit server stopped; try again' });
      pending.clear();
      if (child === c) child = undefined;
    });
    return c;
  };
  const call = (msg: object): Promise<Record<string, unknown>> => new Promise((done) => {
    child ??= start();
    const n = ++seq;
    pending.set(n, done);
    child.send({ ...msg, id: n });
  });

  const readBody = (req: IncomingMessage): Promise<string> => new Promise((ok, bad) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => { body += chunk; if (body.length > 5_000_000) bad(new Error('too large')); });
    req.on('end', () => ok(body));
    req.on('error', bad);
  });

  return {
    name: 'ledger',
    resolveId: (source) => (source === id ? resolved : null),
    load(loadId) {
      if (loadId !== resolved) return null;
      if (demo) return 'export default null;';
      return existsSync(file) ? `export default ${readFileSync(file, 'utf8')};` : 'export default null;';
    },
    configureServer(server: ViteDevServer) {
      if (demo) return;
      const invalidate = () => { const mod = server.moduleGraph.getModuleById(resolved); if (mod) server.moduleGraph.invalidateModule(mod); };
      const reloadUnlessOurs = () => {
        const now = existsSync(file) ? readFileSync(file, 'utf8') : '';
        if (now !== lastWritten) server.ws.send({ type: 'full-reload' });
      };
      server.watcher.add(file);
      server.watcher.add(BACKEND_DIRS);
      server.watcher.add(ACCOUNTS_FILE); // read once, when the edit server starts
      // a new edit server picks up the changed code; one busy with an edit finishes it first
      const restartIfStale = () => {
        if (!codeChanged || inFlight > 0) return;
        codeChanged = false;
        if (!child) return;
        child.kill();
        child = undefined;
        if (editable && existsSync(file)) child = start();
        console.log('[ledger] backend code or accounts changed: edit server restarted');
      };
      const onChange = (changed: string) => {
        if (changed === ACCOUNTS_FILE || (BACKEND_DIRS.some((d) => changed.startsWith(d)) && changed.endsWith('.ts') && !changed.endsWith('.test.ts'))) {
          codeChanged = true; restartIfStale(); return;
        }
        if (changed !== file) return;
        invalidate();
        if (inFlight > 0) changedDuringEdit = true; else reloadUnlessOurs();
      };
      server.watcher.on('change', onChange);
      server.watcher.on('add', onChange);

      server.middlewares.use('/api/edit', async (req, res) => {
        const send = (status: number, body: object | string) => {
          res.statusCode = status;
          res.setHeader('Content-Type', 'application/json');
          res.end(typeof body === 'string' ? body : JSON.stringify(body));
        };
        // only this page may edit: same-origin JSON (a cross-site page can't send that without a preflight)
        const origin = req.headers.origin;
        if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json') || !origin || new URL(origin).host !== req.headers.host) {
          send(403, { ok: false, error: 'Edits must come from the app' }); return;
        }
        if (!editable || !existsSync(file)) { send(409, { ok: false, error: 'Editing needs the real ledger: run bin/spending rebuild' }); return; }
        let msg: unknown;
        try { msg = JSON.parse(await readBody(req)); } catch { send(400, { ok: false, error: 'Bad request' }); return; }
        inFlight++;
        let reply: Record<string, unknown>;
        try { reply = await call(msg as object); } finally { inFlight--; }
        if (reply.ok) { lastWritten = reply.dataset as string; invalidate(); }
        if (inFlight === 0 && changedDuringEdit) { changedDuringEdit = false; reloadUnlessOurs(); }
        restartIfStale();
        // the dataset is already JSON text: splice it in rather than parse and serialize 1–2 MB again
        if (reply.ok) send(200, `{"ok":true,"undoable":${reply.undoable ? 'true' : 'false'}${reply.notice ? `,"notice":${JSON.stringify(reply.notice)}` : ''},"dataset":${reply.dataset as string}}`);
        else send(422, { ok: false, error: reply.error });
      });

      // parse the statements now, so the first edit is quick
      if (editable && existsSync(file)) child ??= start();
      server.httpServer?.on('close', () => child?.kill());
    },
  };
}

export default defineConfig(({ mode }) => {
  const demo = mode === 'demo' || process.env.SPENDING_DEMO === '1';
  return {
    // relative asset paths in demo builds so GitHub Pages project URLs (/repo/) and custom domains both work
    base: demo ? (process.env.VITE_BASE ?? './') : '/',
    plugins: [react(), ledger(demo)],
    // a fixed port, so bookmarks and the settings saved in the browser keep working
    server: { port: 5173, strictPort: true },
    preview: { port: 4173 },
  };
});
