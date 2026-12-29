/**
 * Settings → «به‌روزرسانی»: shows what the server's updater reports (running version, verified versions with their notes, results,
 * the connected domain), records an install, rollback or «connect this domain» request, cancels a request that has not started, and stores an uploaded release bundle for the updater.
 *
 * Rules: admin only (system.update); the web app only writes request files and the uploaded bundle into UPDATE_DIR, and only reads
 * state.json; a request names a version the updater has already verified; one request at a time; every request is audited.
 * Never: downloads, unpacks, verifies or runs a release here (the root updater does, decision 0012); writes outside UPDATE_DIR.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { audit, nowIso, requirePerm, type Actor, type Deps } from '../context.ts';
import { DomainError, ensure, NotFound } from '../../lib/errors.ts';
import { APP_VERSION } from '../../version.ts';
import { DOMAIN_RE, type UpdaterState } from '../../../../deploy/updater/updater-core.mjs';

export const MAX_RELEASE_BYTES = 80 * 1024 * 1024;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

export interface UpdateRequest { id: string; action: 'install' | 'rollback' | 'domain'; version: string | null; domain?: string; by: string; at: string }

/** What tahator-domain last reported (domain.json next to state.json). */
export interface DomainStatus { ok: boolean; at: string; domain: string; ip?: string; detail?: string; expires?: string }

function dir(deps: Deps): string {
  return deps.updateDir ?? process.env.UPDATE_DIR ?? join(deps.dataDir, 'updates');
}

function readState(deps: Deps): UpdaterState | null {
  const f = join(dir(deps), 'state.json');
  if (!existsSync(f)) return null;
  try { return JSON.parse(readFileSync(f, 'utf8')) as UpdaterState; } catch { return null; }
}

export interface ServerChecks {
  backup: { ok: boolean; at: string; reason?: string; folder?: string; kb?: number; error?: string } | null;
  drill: { ok: boolean; at: string; backup?: string; detail?: string } | null;
  heartbeat: { ok: boolean; at: string; version?: string; freePct?: number; problems?: string } | null;
}

/** The status files the server's root scripts write next to state.json (tahator-backup, tahator-restore-drill, tahator-heartbeat). */
function serverChecks(deps: Deps): ServerChecks {
  const read = (name: string) => {
    const f = join(dir(deps), name);
    if (!existsSync(f)) return null;
    try {
      const v = JSON.parse(readFileSync(f, 'utf8')) as { ok?: unknown; at?: unknown };
      return typeof v.ok === 'boolean' && typeof v.at === 'string' ? v : null;
    } catch { return null; }
  };
  return { backup: read('backup.json'), drill: read('restore-drill.json'), heartbeat: read('heartbeat.json') } as ServerChecks;
}

function domainStatus(deps: Deps): DomainStatus | null {
  const f = join(dir(deps), 'domain.json');
  if (!existsSync(f)) return null;
  try {
    const v = JSON.parse(readFileSync(f, 'utf8')) as DomainStatus;
    return typeof v.ok === 'boolean' && typeof v.at === 'string' && typeof v.domain === 'string' ? v : null;
  } catch { return null; }
}

function pending(deps: Deps): (UpdateRequest & { file: string })[] {
  const d = join(dir(deps), 'requests');
  if (!existsSync(d)) return [];
  return readdirSync(d).filter((f) => f.endsWith('.json')).sort().flatMap((file) => {
    try { return [{ ...(JSON.parse(readFileSync(join(d, file), 'utf8')) as UpdateRequest), file }]; } catch { return []; }
  });
}

/** Writes a file so the updater never sees half of it. */
function dropFile(folder: string, name: string, body: string | Buffer): void {
  mkdirSync(folder, { recursive: true });
  const tmp = join(folder, `.${randomUUID()}.tmp`);
  writeFileSync(tmp, body, { mode: 0o640 });
  renameSync(tmp, join(folder, name));
}

/** Everything the page shows. `configured` is false until the updater has run once on this server. */
export function updatesOverview(deps: Deps, actor: Actor) {
  requirePerm(actor, 'system.update');
  const s = readState(deps);
  const reqs = pending(deps).map(({ file: _f, ...r }) => r);
  return {
    runningVersion: APP_VERSION,
    configured: !!s,
    checkedAt: s?.checkedAt ?? null,
    github: s?.github ?? null,
    running: s?.running ?? null,
    previous: s?.previous ?? null,
    available: (s?.available ?? []).map((a) => ({ version: a.version, notes: a.notes, source: a.source, verifiedAt: a.verifiedAt, migrations: a.migrations.length })),
    rejected: (s?.rejected ?? []).slice(0, 5),
    current: s?.current ?? null,
    pending: reqs,
    history: (s?.history ?? []).slice(0, 10),
    checks: serverChecks(deps),
    domain: domainStatus(deps),
  };
}

function assertIdle(deps: Deps): void {
  const s = readState(deps);
  ensure(!s?.current, 'به‌روزرسانی دیگری در جریان است.', 'form');
  ensure(pending(deps).length === 0, 'یک درخواست در صف هست؛ اول آن انجام یا لغو شود.', 'form');
}

/** Records «install this verified version»; the updater picks it up within a minute. */
export async function requestInstall(deps: Deps, actor: Actor, version: string): Promise<UpdateRequest> {
  requirePerm(actor, 'system.update');
  ensure(VERSION.test(version ?? ''), 'نسخه را انتخاب کنید.', 'version');
  const s = readState(deps);
  ensure(s, 'به‌روزرسان روی این سرور هنوز راه نیفتاده است.', 'form');
  ensure(s.available.some((a) => a.version === version), 'این نسخه هنوز بررسی و تأیید نشده است.', 'version');
  ensure(s.running?.version !== version, 'همین نسخه در حال اجراست.', 'version');
  assertIdle(deps);
  const r: UpdateRequest = { id: randomUUID(), action: 'install', version, by: actor.name, at: nowIso(deps) };
  dropFile(join(dir(deps), 'requests'), `${Date.now()}-${r.id}.json`, JSON.stringify(r));
  await audit(deps, actor, 'update.request', 'update', null, { action: 'install', version });
  return r;
}

/** Records «go back to the previous version». */
export async function requestRollback(deps: Deps, actor: Actor): Promise<UpdateRequest> {
  requirePerm(actor, 'system.update');
  const s = readState(deps);
  ensure(s?.previous, 'نسخهٔ قبلی‌ای برای برگشت روی سرور نیست.', 'form');
  assertIdle(deps);
  const r: UpdateRequest = { id: randomUUID(), action: 'rollback', version: s.previous.version, by: actor.name, at: nowIso(deps) };
  dropFile(join(dir(deps), 'requests'), `${Date.now()}-${r.id}.json`, JSON.stringify(r));
  await audit(deps, actor, 'update.request', 'update', null, { action: 'rollback', version: r.version });
  return r;
}

/** Records «connect this domain»: the updater runs tahator-domain (DNS check, Let's Encrypt certificate, Nginx) within a minute. */
export async function requestDomain(deps: Deps, actor: Actor, raw: string): Promise<UpdateRequest> {
  requirePerm(actor, 'system.update');
  const domain = String(raw ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  ensure(DOMAIN_RE.test(domain), 'نام دامنه را بدون http و بدون www بنویسید، مثل example.ir', 'domain');
  ensure(readState(deps), 'به‌روزرسان روی این سرور هنوز راه نیفتاده است.', 'form');
  assertIdle(deps);
  const r: UpdateRequest = { id: randomUUID(), action: 'domain', version: null, domain, by: actor.name, at: nowIso(deps) };
  dropFile(join(dir(deps), 'requests'), `${Date.now()}-${r.id}.json`, JSON.stringify(r));
  await audit(deps, actor, 'update.request', 'update', null, { action: 'domain', domain });
  return r;
}

/** Takes back a request the updater has not started (the undo of «نصب»). */
export async function cancelRequest(deps: Deps, actor: Actor, id: string): Promise<void> {
  requirePerm(actor, 'system.update');
  const r = pending(deps).find((p) => p.id === id);
  if (!r) throw new NotFound('این درخواست دیگر در صف نیست؛ شاید شروع شده باشد.');
  rmSync(join(dir(deps), 'requests', r.file), { force: true });
  await audit(deps, actor, 'update.cancel', 'update', null, { action: r.action, version: r.version });
}

/** Stores an uploaded release bundle for the updater, which verifies it like a GitHub release (for when GitHub is cut off). */
export async function uploadRelease(deps: Deps, actor: Actor, name: string, body: Buffer): Promise<void> {
  requirePerm(actor, 'system.update');
  ensure(/^[\w.-]{1,120}\.release$/.test(name ?? ''), 'فایل نسخه با پسوند .release است (مثل tahator-1.2.0.release).', 'file');
  ensure(body.length > 0, 'فایل خالی است.', 'file');
  if (body.length > MAX_RELEASE_BYTES) throw new DomainError('فایل نسخه بزرگ‌تر از حد مجاز است.', 'file');
  dropFile(join(dir(deps), 'inbox'), `${Date.now()}-${name}`, body);
  await audit(deps, actor, 'update.upload', 'update', null, { name, bytes: body.length });
}
