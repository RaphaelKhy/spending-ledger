// A tiny hash router: "#/transactions?cat=dining&from=2026-10-01". Each screen is its own route,
// and the transaction filters live in the query so Overview can link straight to a filtered list.
import { useEffect, useState } from 'react';

export type Params = Record<string, string | undefined>;
export interface Route { path: string; params: URLSearchParams }

const read = (): Route => {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs = ''] = raw.split('?');
  return { path: path || '/', params: new URLSearchParams(qs) };
};

export function href(path: string, params: Params = {}): string {
  const qs = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1])).toString();
  return '#' + path + (qs ? '?' + qs : '');
}

export function navigate(path: string, params: Params = {}, { replace = false } = {}) {
  const next = href(path, params);
  if (replace) history.replaceState(null, '', next); else history.pushState(null, '', next);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

export function useRoute(): Route {
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    window.addEventListener('hashchange', on);
    window.addEventListener('popstate', on);
    return () => { window.removeEventListener('hashchange', on); window.removeEventListener('popstate', on); };
  }, []);
  return route;
}
