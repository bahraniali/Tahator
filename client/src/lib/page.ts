/**
 * Page props from Inertia: the server loads each page's data with the page; reload asks the server again after an action.
 *
 * Rules: a page reads its data from props, never fetches it on mount; filters live in the query string, so a shared link shows the same list.
 * Never: keeps a second copy of page data in local state (it would go stale after reload); replaces data on screen with an error
 *        because the network failed (lib/network.ts shows the strip instead).
 */
import { router, usePage } from '@inertiajs/react';
import { useState } from 'react';
import { OFFLINE } from './api.ts';
import { markOffline, markOnline } from './network.ts';

/** The page prop `key` with the same shape the pages used before (data, loading, error, reload). */
export function usePageData<T>(key = 'data') {
  const page = usePage();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    data: page.props[key] as T,
    error,
    loading,
    reload: () => router.reload({
      only: [key],
      onStart: () => setLoading(true),
      onFinish: () => setLoading(false),
      onSuccess: () => { setError(null); markOnline(); },
      // keep what is on screen: the strip at the top says the data may be old; only a page with nothing yet shows the error
      onNetworkError: () => { markOffline(); if (page.props[key] === undefined) setError(OFFLINE); return false; },
    }),
  };
}

/** A filter kept in the query string: changing it reloads the page props for the new value, keeping local state and scroll. */
export function useQueryState(name: string, initial: string): [string, (v: string) => void] {
  const [value, setValue] = useState(initial);
  const set = (v: string) => {
    setValue(v);
    const u = new URL(location.href);
    if (v) u.searchParams.set(name, v);
    else u.searchParams.delete(name);
    router.get(u.pathname + u.search, {}, { preserveState: true, preserveScroll: true, replace: true });
  };
  return [value, set];
}
