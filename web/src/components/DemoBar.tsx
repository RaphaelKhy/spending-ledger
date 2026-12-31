// Interactive showcase strip shown only in demo builds (`vite --mode demo`).
// Gives first-time visitors direct deep links to the app's key workflows, live feedback when they
// try interactive edits (like re-filing Uber Eats or sorting uncategorized rows), a one-click reset,
// and an optional link back to the GitHub repository.
import { Check, ExternalLink, RotateCcw, X } from 'lucide-react';
import { repoUrl } from '../data/source';
import { monthLong, monthShort, plural } from '../lib/format';
import { href, useRoute } from '../lib/router';
import { useStore } from '../lib/store';

interface Highlight {
  id: string;
  label: string;
  to: string;
  active: boolean;
  done?: boolean;
  hint: string;
}

export function DemoBar({ onDismiss }: { onDismiss: () => void }) {
  const { ledger, hasEdits, resetAll } = useStore();
  const route = useRoute();
  const q = route.params;

  const firstMonth = ledger.months[0];
  const lastMonth = ledger.months[ledger.months.length - 1];
  const firstYear = firstMonth.slice(0, 4);
  const lastYear = lastMonth.slice(0, 4);
  const yearCount = new Set(ledger.months.map((m) => m.slice(0, 4))).size;
  const spanLabel = `${monthShort(firstMonth)} ${firstYear} – ${monthShort(lastMonth)} ${lastYear}`;

  const uncatCount = ledger.txs.filter((t) => t.categoryId === 'uncategorized').length;
  const uberRows = ledger.byMerchant.get('Uber Eats') ?? [];
  const uberFixed = uberRows.length > 0 && uberRows.every((t) => t.categoryId !== 'transport');

  const highlights: Highlight[] = [
    {
      id: 'overview',
      label: 'Overview',
      to: href('/'),
      active: route.path === '/',
      hint: `${monthLong(lastMonth)} against your 12-month average. Click any month bar to jump back, or choose categories for unsorted rows.`,
    },
    {
      id: 'history',
      label: `${yearCount}-year history`,
      to: href('/history'),
      active: route.path === '/history',
      hint: `Compare ${firstYear}–${lastYear} year over year (like-for-like months on part years) and click any cell to inspect its transactions.`,
    },
    {
      id: 'japan',
      label: 'Japan trip',
      to: href('/transactions', { tag: 'japan' }),
      active: route.path === '/transactions' && q.get('tag') === 'japan',
      hint: 'Tags cut across categories and cards — every flight, hotel, meal, and train from the April 2026 trip, charted over time.',
    },
    {
      id: 'uber-eats',
      label: uberFixed ? 'Uber Eats moved' : 'Fix Uber Eats rule',
      to: href('/transactions', { merchant: 'Uber Eats' }),
      active: route.path === '/transactions' && q.get('merchant') === 'Uber Eats',
      done: uberFixed,
      hint: uberFixed
        ? `All ${uberRows.length} Uber Eats charges moved out of Transport — future rows follow the rule. Use Undo or Reset demo anytime.`
        : `Uber Eats landed in Transport. Click Transport on any row, choose Dining, and tick “Apply to all” to re-file all ${uberRows.length} rows at once.`,
    },
    {
      id: 'groceries',
      label: 'Groceries trend',
      to: href('/transactions', { cat: 'groceries' }),
      active: route.path === '/transactions' && q.get('cat') === 'groceries',
      hint: 'Any filter draws a monthly chart with per-year averages above the list. Click a bar to isolate that month, or click again for all dates.',
    },
    {
      id: 'uncat',
      label: uncatCount > 0 ? `Uncategorized (${uncatCount})` : 'Uncategorized',
      to: href('/transactions', { cat: 'uncategorized' }),
      active: route.path === '/transactions' && q.get('cat') === 'uncategorized',
      done: uncatCount === 0,
      hint: uncatCount > 0
        ? `${plural(uncatCount, 'transaction')} waiting for a category. Sort inline or tick checkboxes to bulk-edit categories and tags.`
        : 'Every transaction has a category. Use Undo or Reset demo to start fresh.',
    },
    {
      id: 'recurring',
      label: 'Price rises',
      to: href('/recurring'),
      active: route.path === '/recurring',
      hint: 'Repeat charges, upcoming bills, stopped subscriptions, and price increases (Netflix, Xfinity, Spotify) are detected automatically.',
    },
    {
      id: 'cards',
      label: 'Recolour cards',
      to: href('/settings'),
      active: route.path === '/settings',
      hint: 'Pick a preset or custom colour for any card — the sidebar, Overview, and Transactions update live.',
    },
  ];

  const current = highlights.find((h) => h.active);
  const message = current?.hint ?? `Sample card statements (${spanLabel}). Every chart is clickable and edits save in this browser.`;

  return (
    <section className="panel demo-bar" aria-label="Interactive demo guide">
      <div className="demo-top">
        <span className="demo-badge">Live demo</span>
        <p className="demo-hint">{message}</p>
        <div className="demo-actions">
          {hasEdits && (
            <button type="button" className="btn sm" onClick={resetAll}>
              <RotateCcw aria-hidden="true" /> Reset demo
            </button>
          )}
          {repoUrl && (
            <a className="btn ghost sm" href={repoUrl} target="_blank" rel="noreferrer">
              GitHub <ExternalLink aria-hidden="true" />
            </a>
          )}
          <button type="button" className="btn ghost sm icon" aria-label="Hide demo guide" title="Hide demo guide" onClick={onDismiss}>
            <X aria-hidden="true" />
          </button>
        </div>
      </div>
      <nav className="demo-chips" aria-label="Demo highlights">
        <span className="demo-label" aria-hidden="true">Try:</span>
        {highlights.map((h) => (
          <a key={h.id} className={`demo-chip${h.done ? ' done' : ''}`} href={h.to} aria-current={h.active ? 'page' : undefined}>
            {h.done && <Check aria-hidden="true" />}
            <span>{h.label}</span>
          </a>
        ))}
      </nav>
    </section>
  );
}
