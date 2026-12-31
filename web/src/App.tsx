import { useEffect, useState } from 'react';
import { ChevronDown, History as HistoryIcon, LayoutDashboard, Menu, ReceiptText, Repeat, Settings as SettingsIcon, Tags, X } from 'lucide-react';
import { useRoute, href } from './lib/router';
import { useStore, type Theme } from './lib/store';
import { dayLong, monthShort } from './lib/format';
import { BrandMark, CardMark, Toaster } from './components/ui';
import { DemoBar } from './components/DemoBar';
import { isDemoBuild, repoUrl, usingLedger } from './data/source';
import { Overview } from './screens/Overview';
import { Transactions } from './screens/Transactions';
import { Recurring } from './screens/Recurring';
import { History } from './screens/History';
import { CategoriesTags } from './screens/CategoriesTags';
import { Settings } from './screens/Settings';

const SCREENS = [
  { path: '/', label: 'Overview', icon: LayoutDashboard },
  { path: '/history', label: 'History', icon: HistoryIcon },
  { path: '/transactions', label: 'Transactions', icon: ReceiptText },
  { path: '/recurring', label: 'Recurring', icon: Repeat },
  { path: '/categories', label: 'Categories & Tags', icon: Tags },
  { path: '/settings', label: 'Settings', icon: SettingsIcon },
];

/** which of the sidebar's account lists are folded up; remembered in this browser */
const FOLDED_KEY = 'spending-ledger:sidebar-folded';
const DEMO_HIDDEN_KEY = 'spending-ledger:demo-bar-hidden';
const readFolded = (): string[] => { try { const v = JSON.parse(localStorage.getItem(FOLDED_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const readDemoOpen = (): boolean => {
  if (!isDemoBuild) return false;
  try {
    if (new URLSearchParams(location.search).get('tour') === '0') return false;
    return sessionStorage.getItem(DEMO_HIDDEN_KEY) !== '1';
  } catch { return true; }
};

export function App() {
  const route = useRoute();
  const { ledger, theme, setTheme } = useStore();
  const [menu, setMenu] = useState(false);
  const [demoOpen, setDemoOpenState] = useState(readDemoOpen);
  const setDemoOpen = (open: boolean) => {
    setDemoOpenState(open);
    try { if (open) sessionStorage.removeItem(DEMO_HIDDEN_KEY); else sessionStorage.setItem(DEMO_HIDDEN_KEY, '1'); } catch { /* ignore */ }
  };
  const [folded, setFolded] = useState(readFolded);
  const toggleFold = (id: string) => {
    const next = folded.includes(id) ? folded.filter((x) => x !== id) : [...folded, id];
    setFolded(next);
    try { localStorage.setItem(FOLDED_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  };
  const accountGroups = [
    { id: 'banks', label: 'Bank accounts', list: ledger.cards.filter((c) => c.kind === 'bank') },
    { id: 'cards', label: 'Cards', list: ledger.cards.filter((c) => c.kind !== 'bank') },
  ].filter((g) => g.list.length > 0);
  const screen = SCREENS.find((s) => s.path === route.path) ?? SCREENS[0];

  useEffect(() => { window.scrollTo(0, 0); }, [route.path]);
  // any link closes the phone menu, including one to the screen already shown (e.g. a card's transactions)
  useEffect(() => {
    const close = () => setMenu(false);
    window.addEventListener('hashchange', close);
    return () => window.removeEventListener('hashchange', close);
  }, []);
  useEffect(() => { document.title = `${screen.label} · Spending Ledger`; }, [screen.label]);
  useEffect(() => {
    if (!menu) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [menu]);

  const first = ledger.months[0], last = ledger.months[ledger.months.length - 1];

  return (
    <div className="app">
      <header className="mobilebar">
        <button className="btn ghost icon" type="button" aria-label="Open menu" aria-expanded={menu} aria-controls="sidebar" onClick={() => setMenu(true)}><Menu aria-hidden="true" /></button>
        <span className="where">{screen.label}</span>
        <BrandMark size={26} />
      </header>

      <aside className={`sidebar${menu ? ' open' : ''}`} id="sidebar" aria-label="Main">
        <button className="btn ghost icon close" type="button" aria-label="Close menu" onClick={() => setMenu(false)}><X aria-hidden="true" /></button>
        <a className="brand" href={href('/')}><BrandMark /><span className="brand-name">Spending Ledger</span></a>
        <p className="scope">{monthShort(first)}{'\u00a0'}{first.slice(0, 4)} – {monthShort(last)}{'\u00a0'}{last.slice(0, 4)}</p>
        <nav className="nav" aria-label="Screens">
          {SCREENS.map(({ path, label, icon: Icon }) => (
            <a key={path} className="nav-item" href={href(path)} aria-current={screen.path === path ? 'page' : undefined}>
              <Icon strokeWidth={1.5} aria-hidden="true" /> {label}
            </a>
          ))}
        </nav>
        {accountGroups.map((g) => (
          <div key={g.id} className="nav-accounts">
            <button type="button" className="nav-group nav-fold" id={`nav-${g.id}-label`} aria-expanded={!folded.includes(g.id)} aria-controls={`nav-${g.id}`} onClick={() => toggleFold(g.id)}>
              {g.label}<ChevronDown aria-hidden="true" />
            </button>
            <ul id={`nav-${g.id}`} aria-labelledby={`nav-${g.id}-label`} hidden={folded.includes(g.id)}>
              {g.list.map((c) => (
                <li key={c.id}>
                  <a className="nav-card" href={href('/transactions', { card: c.id })} title={`${c.name} ending ${c.last4}`}>
                    <CardMark card={c} /> <span className="label">{c.short}</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <div className="sidebar-foot">
          <p className="stamp">
            Statements through {dayLong(ledger.through)}.{' '}
            {usingLedger
              ? 'From your parsed statements.'
              : isDemoBuild
                ? 'Interactive demo with sample data. Edits save in this browser.'
                : 'Sample data until the ledger is parsed.'}
          </p>
          {isDemoBuild && !demoOpen && (
            <div className="demo-foot-links">
              <button type="button" className="card-link" onClick={() => { setDemoOpen(true); setMenu(false); }}>Show demo guide</button>
              {repoUrl && <a className="card-link" href={repoUrl} target="_blank" rel="noreferrer">View on GitHub</a>}
            </div>
          )}
          <div className="segmented" role="group" aria-label="Appearance">
            {(['light', 'dark', 'system'] as Theme[]).map((t) => (
              <button key={t} type="button" aria-pressed={theme === t} onClick={() => setTheme(t)}>{t === 'system' ? 'Auto' : t[0].toUpperCase() + t.slice(1)}</button>
            ))}
          </div>
        </div>
      </aside>

      <main className="canvas" id="main">
        {isDemoBuild && demoOpen && <DemoBar onDismiss={() => setDemoOpen(false)} />}
        {screen.path === '/' && <Overview />}
        {screen.path === '/history' && <History />}
        {screen.path === '/transactions' && <Transactions />}
        {screen.path === '/recurring' && <Recurring />}
        {screen.path === '/categories' && <CategoriesTags />}
        {screen.path === '/settings' && <Settings />}
      </main>
      <Toaster />
    </div>
  );
}
