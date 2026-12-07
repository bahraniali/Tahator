/**
 * Whether the app can reach the server right now, for the thin strip at the top of every page: the browser's own online flag,
 * plus any page reload or action that failed for lack of a network; cleared by the next success. Also the time of the last good load.
 *
 * Rules: a network failure never clears what is already on the screen (the page keeps its data, the strip says it may be old);
 * one place keeps the state, every page and the frame read it.
 * Never: says «server» or shows a code to the person; retries in a loop on its own.
 */
import { useSyncExternalStore } from 'react';

let offline = typeof navigator !== 'undefined' ? !navigator.onLine : false;
let lastOkAt = Date.now();
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function markOffline(): void { if (!offline) { offline = true; emit(); } }
export function markOnline(): void { lastOkAt = Date.now(); if (offline) { offline = false; } emit(); }

if (typeof window !== 'undefined') {
  window.addEventListener('offline', markOffline);
  window.addEventListener('online', () => { offline = false; emit(); });
}

let snap = { offline, lastOkAt };
function snapshot() {
  if (snap.offline !== offline || snap.lastOkAt !== lastOkAt) snap = { offline, lastOkAt };
  return snap;
}

export function useNetwork(): { offline: boolean; lastOkAt: number } {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, snapshot, snapshot);
}
