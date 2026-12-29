/**
 * Routes for Settings → «به‌روزرسانی»: the updater's report, install and rollback requests, cancelling a queued request,
 * and uploading a release bundle (sent as the raw request body, with its name in X-File-Name); Settings → «ظاهر» (the company colour,
 * name, logo and font), plus the two public brand files (the sign-in page shows the logo and font before anyone signs in); and the first-run page (/setup).
 *
 * Rules: updates are admin only (the domain checks system.update); the colour needs settings.write, the page itself is open to everyone signed in;
 *        first run is public and the domain refuses it once a company exists; each handler calls one domain function.
 * Never: runs, unpacks or verifies anything here; serves anything but the stored logo and font files on the public brand routes.
 */
import { on, page, b, callRoute } from '../router.ts';
import { completeFirstRun, firstRunStatus } from '../../domain/system/firstRun.ts';
import { sessionCookie } from './core.ts';
import { appearance, setBrand } from '../../domain/system/appearance.ts';
import { fontFile, logoFile, MAX_FONT_BYTES, MAX_LOGO_BYTES, removeCustomFont, removeLogo, setCompanyName, setFont, setFontFile, setLogo } from '../../domain/system/identity.ts';
import { mapKeyStatus, mapPicture, reversePlace, searchPlaces, setMapKey } from '../../domain/system/neshan.ts';
import { cancelRequest, MAX_RELEASE_BYTES, requestDomain, requestInstall, requestRollback, updatesOverview, uploadRelease } from '../../domain/system/updates.ts';

const admin = { kind: 'staff', perm: 'system.update' } as const;

on('updates.show', admin, (ctx) => updatesOverview(ctx.deps, ctx.actor));
on('updates.install', admin, async (ctx) => await requestInstall(ctx.deps, ctx.actor, b.str(ctx, 'version')));
on('updates.rollback', admin, async (ctx) => await requestRollback(ctx.deps, ctx.actor));
on('updates.domain', admin, async (ctx) => await requestDomain(ctx.deps, ctx.actor, b.str(ctx, 'domain')));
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

on('appearance.show', { kind: 'auth' }, async (ctx) => await appearance(ctx.deps, ctx.actor));
on('appearance.brand', { kind: 'staff', perm: 'settings.write' }, async (ctx) => await setBrand(ctx.deps, ctx.actor, b.str(ctx, 'brand')));
page('page.appearance', { kind: 'staff' }, 'Appearance', async (ctx) => ({ data: await callRoute('appearance.show', ctx) }));

const settingsWrite = { kind: 'staff', perm: 'settings.write' } as const;

const qn = (ctx: { query: URLSearchParams }, k: string) => Number(ctx.query.get(k) ?? NaN);
on('map.status', { kind: 'auth' }, async (ctx) => await mapKeyStatus(ctx.deps, ctx.actor));
on('map.setKey', settingsWrite, async (ctx) => await setMapKey(ctx.deps, ctx.actor, b.str(ctx, 'key')));
on('map.reverse', { kind: 'auth' }, async (ctx) => await reversePlace(ctx.deps, ctx.actor, qn(ctx, 'lat'), qn(ctx, 'lng')));
on('map.search', { kind: 'auth' }, async (ctx) => ({ items: await searchPlaces(ctx.deps, ctx.actor, ctx.query.get('term') ?? '', qn(ctx, 'lat'), qn(ctx, 'lng')) }));
on('map.picture', { kind: 'auth' }, async (ctx) => ({ $raw: { ...(await mapPicture(ctx.deps, ctx.actor, qn(ctx, 'lat'), qn(ctx, 'lng'), qn(ctx, 'zoom'), qn(ctx, 'w'), qn(ctx, 'h'))), cache: 'private, max-age=86400' } }));
page('page.mapSettings', { kind: 'staff' }, 'MapSettings', async (ctx) => ({ data: await callRoute('map.status', ctx) }));
const IMMUTABLE = 'public, max-age=31536000, immutable';
on('identity.name', settingsWrite, async (ctx) => await setCompanyName(ctx.deps, ctx.actor, b.str(ctx, 'name')));
on('identity.logo', settingsWrite, async (ctx) => await setLogo(ctx.deps, ctx.actor, ctx.raw), { raw: true, maxBody: MAX_LOGO_BYTES + 1 });
on('identity.logoRemove', settingsWrite, async (ctx) => await removeLogo(ctx.deps, ctx.actor));
on('identity.font', settingsWrite, async (ctx) => await setFont(ctx.deps, ctx.actor, b.str(ctx, 'font')));
on('identity.fontFile', settingsWrite, async (ctx) => await setFontFile(ctx.deps, ctx.actor, ctx.params.weight ?? '', ctx.raw), { raw: true, maxBody: MAX_FONT_BYTES + 1 });
on('identity.fontRemove', settingsWrite, async (ctx) => await removeCustomFont(ctx.deps, ctx.actor));
on('brand.logo', { kind: 'public' }, async (ctx) => { const f = await logoFile(ctx.deps); return { $raw: { type: f.mime, body: f.data, cache: IMMUTABLE } }; });
on('brand.font', { kind: 'public' }, async (ctx) => { const f = await fontFile(ctx.deps, ctx.params.weight ?? ''); return { $raw: { type: f.mime, body: f.data, cache: IMMUTABLE } }; });
