/**
 * Navigation over Inertia: links and visits load the next page's props from the server; links prefetch the page's code chunk on touch.
 *
 * Rules: every page path comes from the shared route table on the server; a visit keeps the scroll unless it changes page.
 * Never: prefetches data whose opening is audited (only code chunks are prefetched).
 */
import { Link as InertiaLink, router, usePage } from '@inertiajs/react';
import type { ReactNode } from 'react';

/** Goes to another page (the server loads its props). */
export function navigate(to: string, replace = false): void {
  router.visit(to, { replace });
}

/** The current path with its query string. */
export function usePath(): string {
  return usePage().url;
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
  const prefetch = () => {
    for (const [p, fn] of prefetchers) if (props.to.startsWith(p)) fn();
  };
  return (
    <InertiaLink href={props.to} onTouchStart={prefetch} onMouseEnter={prefetch} className={props.className} aria-current={props['aria-current']}>
      {props.children}
    </InertiaLink>
  );
}

/** Current query string value. */
export function useQuery(key: string): string | null {
  return new URLSearchParams(usePath().split('?')[1] ?? '').get(key);
}
