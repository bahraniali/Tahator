/**
 * The inspector's offline queue: a photo and note taken without signal are kept on the phone (IndexedDB) and sent when the
 * connection returns, in order, each with its own client key, so a send that is repeated is recorded once by the server.
 *
 * Rules: an item leaves the queue only after the server answered; the photo's own time and the phone's location travel with it;
 * the same client key is used for the file upload (with a «-doc» suffix) and the evidence, so a retry never duplicates either.
 * Never: drops an item silently; stores a password or a session token.
 */
import { useEffect, useState } from 'react';
import { post, ApiError } from './api.ts';
import { fileToBase64 } from '../Components/Files.tsx';

export interface QueuedEvidence { clientKey: string; obligationId: number; note?: string; lat?: number; lng?: number; takenAt: string; file?: Blob; fileName?: string; mime?: string; lastError?: string }

const DB = 'tahator-offline';
const STORE = 'evidence';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'clientKey' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const queue = {
  add: (item: QueuedEvidence) => tx('readwrite', (s) => s.put(item)),
  all: () => tx<QueuedEvidence[]>('readonly', (s) => s.getAll() as IDBRequest<QueuedEvidence[]>),
  remove: (key: string) => tx('readwrite', (s) => s.delete(key)),
};

const listeners = new Set<() => void>();
export function onQueueChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
const changed = () => listeners.forEach((l) => l());

/** Sends one item; throws when the network is down so it stays queued. */
async function send(item: QueuedEvidence): Promise<void> {
  let documentId: number | undefined;
  if (item.file) {
    const f = new File([item.file], item.fileName ?? 'photo.jpg', { type: item.mime ?? 'image/jpeg' });
    const up = await post<{ id: number }>('documents.upload', {}, { ownerType: 'obligation', ownerId: item.obligationId, name: f.name, mime: f.type, base64: await fileToBase64(f) }, `${item.clientKey}-doc`);
    documentId = up.id;
  }
  await post('obligations.evidence', { id: item.obligationId }, { clientKey: item.clientKey, note: item.note, documentId, lat: item.lat, lng: item.lng, takenAt: item.takenAt }, item.clientKey);
}

let flushing = false;
/** Sends everything waiting, oldest first. Items the server refuses (not a network error) stay with their reason. */
export async function flush(): Promise<{ sent: number; left: number }> {
  if (flushing) return { sent: 0, left: (await queue.all()).length };
  flushing = true;
  let sent = 0;
  try {
    const items = (await queue.all()).sort((a, b) => a.takenAt.localeCompare(b.takenAt));
    for (const it of items) {
      try {
        await send(it);
        await queue.remove(it.clientKey);
        sent++;
      } catch (e) {
        if (e instanceof ApiError && e.status === 0) break;
        await queue.add({ ...it, lastError: (e as Error).message });
      }
    }
  } finally {
    flushing = false;
    changed();
  }
  return { sent, left: (await queue.all()).length };
}

/** Records evidence: sends now when online, otherwise keeps it for later. Returns true when it was sent now. */
export async function recordEvidence(item: QueuedEvidence): Promise<boolean> {
  await queue.add(item);
  changed();
  if (!navigator.onLine) return false;
  const r = await flush();
  return !(await queue.all()).some((x) => x.clientKey === item.clientKey) || r.sent > 0;
}

/** Evidence still on this phone (all of it, or one obligation's), kept current as the queue changes. */
export function useQueuedEvidence(obligationId?: number): QueuedEvidence[] {
  const [items, setItems] = useState<QueuedEvidence[]>([]);
  useEffect(() => {
    let live = true;
    const load = () => { queue.all().then((xs) => { if (live) setItems(obligationId == null ? xs : xs.filter((x) => x.obligationId === obligationId)); }, () => {}); };
    load();
    const off = onQueueChange(load);
    return () => { live = false; off(); };
  }, [obligationId]);
  return items;
}

/** Best-effort location (does not block the photo if refused or slow). */
export function locate(timeoutMs = 4000): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve(null);
    const t = setTimeout(() => resolve(null), timeoutMs);
    navigator.geolocation.getCurrentPosition((p) => { clearTimeout(t); resolve({ lat: p.coords.latitude, lng: p.coords.longitude }); }, () => { clearTimeout(t); resolve(null); }, { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60_000 });
  });
}

window.addEventListener('online', () => { void flush(); });
