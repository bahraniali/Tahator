/**
 * Routes for Settings → «به‌روزرسانی»: the updater's report, install and rollback requests, cancelling a queued request,
 * and uploading a release bundle (sent as the raw request body, with its name in X-File-Name); and the first-run page (/setup).
 *
 * Rules: updates are admin only (the domain checks system.update); first run is public and the domain refuses it once a company exists;
 * each handler calls one domain function.
 * Never: runs, unpacks or verifies anything here.
 */
import { on, page, b, callRoute } from '../router.ts';
import { completeFirstRun, firstRunStatus } from '../../domain/system/firstRun.ts';
import { sessionCookie } from './core.ts';
import { cancelRequest, MAX_RELEASE_BYTES, requestInstall, requestRollback, updatesOverview, uploadRelease } from '../../domain/system/updates.ts';

const admin = { kind: 'staff', perm: 'system.update' } as const;

on('updates.show', admin, (ctx) => updatesOverview(ctx.deps, ctx.actor));
on('updates.install', admin, async (ctx) => await requestInstall(ctx.deps, ctx.actor, b.str(ctx, 'version')));
on('updates.rollback', admin, async (ctx) => await requestRollback(ctx.deps, ctx.actor));
on('updates.cancel', admin, async (ctx) => { await cancelRequest(ctx.deps, ctx.actor, ctx.params.id ?? ''); return { ok: true }; });
on('updates.upload', admin, async (ctx) => {
  await uploadRelease(ctx.deps, ctx.actor, decodeURIComponent(String(ctx.req.headers['x-file-name'] ?? '')), ctx.raw ?? Buffer.alloc(0));
  return { ok: true };
}, { raw: true, maxBody: MAX_RELEASE_BYTES + 1 });

page('page.updates', { kind: 'staff' }, 'Updates', async (ctx) => ({ data: await callRoute('updates.show', ctx) }));

on('setup.status', { kind: 'public' }, async (ctx) => await firstRunStatus(ctx.deps));
on('setup.complete', { kind: 'public' }, async (ctx) => {
  const r = await completeFirstRun(ctx.deps, {
    code: b.str(ctx, 'code'), companyName: b.str(ctx, 'companyName'), username: b.str(ctx, 'username'), displayName: b.str(ctx, 'displayName'), password: b.str(ctx, 'password'),
  });
  ctx.setCookie(sessionCookie(r.token, 14 * 86400));
  return { ok: true, csrf: r.csrf };
}, { idempotent: false });
page('page.setup', { kind: 'public' }, 'Setup', async (ctx) => ({ status: await callRoute('setup.status', ctx) }));
