import { useEffect, useState } from 'react';
import { ChevronDown, History as HistoryIcon, LayoutDashboard, Menu, ReceiptText, Repeat, Settings as SettingsIcon, Tags, X } from 'lucide-react';
import { useRoute, href } from './lib/router';
import { useStore, type Theme } from './lib/store';
import { dayLong, monthShort } from './lib/format';
import { BrandMark, CardMark, Toaster } from './components/ui';
import { DemoBadge } from './components/DemoBadge';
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
const readFolded = (): string[] => { try { const v = JSON.parse(localStorage.getItem(FOLDED_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };

export function App() {
  const route = useRoute();
  const { ledger, hasEdits, resetAll, theme, setTheme } = useStore();
  const [menu, setMenu] = useState(false);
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
        {isDemoBuild && <DemoBadge />}
        <BrandMark size={26} />
      </header>

      <aside className={`sidebar${menu ? ' open' : ''}`} id="sidebar" aria-label="Main">
        <button className="btn ghost icon close" type="button" aria-label="Close menu" onClick={() => setMenu(false)}><X aria-hidden="true" /></button>
        <a className="brand" href={href('/')}><BrandMark /><span className="brand-name">Spending Ledger</span></a>
        <p className="scope">{monthShort(first)}{'\u00a0'}{first.slice(0, 4)} – {monthShort(last)}{'\u00a0'}{last.slice(0, 4)}</p>
        {isDemoBuild && <div className="sidebar-demo"><DemoBadge /></div>}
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
                ? 'Sample data — edits save in this browser.'
                : 'Sample data until the ledger is parsed.'}
          </p>
          {isDemoBuild && (hasEdits || repoUrl) && (
            <div className="demo-foot-links">
              {repoUrl && <a className="card-link" href={repoUrl} target="_blank" rel="noreferrer">GitHub</a>}
              {hasEdits && <button type="button" className="card-link" onClick={resetAll}>Reset edits</button>}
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
