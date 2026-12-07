/**
 * A tiny history router: page paths, links that prefetch the page chunk on touch, and navigation.
 *
 * Rules: one table of pages; daily pages load with the app, rare pages load in the background.
 * Never: prefetches data whose opening is audited (only code chunks are prefetched).
 */
import { useEffect, useState, type ReactNode, type MouseEvent } from 'react';

type Listener = () => void;
const listeners = new Set<Listener>();

export function navigate(to: string, replace = false): void {
  if (replace) history.replaceState(null, '', to);
  else history.pushState(null, '', to);
  window.scrollTo(0, 0);
  listeners.forEach((l) => l());
}

window.addEventListener('popstate', () => listeners.forEach((l) => l()));

/** The current path, re-rendering on navigation. */
export function usePath(): string {
  const [path, setPath] = useState(location.pathname + location.search);
  useEffect(() => {
    const l = () => setPath(location.pathname + location.search);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  return path;
}

/** Matches a pattern like /cases/:id against a path; returns params or null. */
export function matchPath(pattern: string, path: string): Record<string, string> | null {
  const keys: string[] = [];
  const re = new RegExp('^' + pattern.replace(/:([a-zA-Z]+)/g, (_m, k: string) => { keys.push(k); return '([^/?]+)'; }) + '(?:\\?.*)?$');
  const m = re.exec(path);
  if (!m) return null;
  const out: Record<string, string> = {};
  keys.forEach((k, i) => { out[k] = decodeURIComponent(m[i + 1]!); });
  return out;
}

const prefetchers = new Map<string, () => void>();
/** Pages register a chunk prefetcher for their path prefix. */
export function registerPrefetch(prefix: string, fn: () => void): void {
  prefetchers.set(prefix, fn);
}

export function Link(props: { to: string; className?: string; children?: ReactNode; 'aria-current'?: 'page' }) {
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.button !== 0) return;
    e.preventDefault();
    navigate(props.to);
  };
  const prefetch = () => {
    for (const [p, fn] of prefetchers) if (props.to.startsWith(p)) fn();
  };
  return (
    <a href={props.to} onClick={onClick} onTouchStart={prefetch} onMouseEnter={prefetch} className={props.className} aria-current={props['aria-current']}>
      {props.children}
    </a>
  );
}

/** Current query string value. */
export function useQuery(key: string): string | null {
  usePath();
  return new URLSearchParams(location.search).get(key);
}
