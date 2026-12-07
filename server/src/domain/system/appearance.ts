/**
 * Appearance settings: the company's main colour (chosen by the system manager from the checked presets in shared/theme.ts)
 * and the small stylesheet /theme.css that applies it by day and by night for everyone.
 *
 * Rules: only a preset key is stored; anything else is refused; the change is audited; the stylesheet is built from the stored key only.
 * Never: writes a value from the request into CSS; lets anyone but the settings permission change the colour.
 */
import { audit, can, nowIso, requirePerm, type Actor, type Deps } from '../context.ts';
import { ensure } from '../../lib/errors.ts';
import { BRAND_PRESETS, brandVars, presetOf } from '../../../../shared/theme.ts';
import { fontCss, identity } from './identity.ts';

const BRAND_KEY = 'brand';

export async function currentBrand(deps: Deps): Promise<string> {
  const row = await deps.db.q.selectFrom('app_settings').select('v').where('k', '=', BRAND_KEY).executeTakeFirst();
  return presetOf(row?.v).key;
}

/** What the appearance page needs: the colour in use, the choices, the name, logo and font, and whether this person may change them. */
export async function appearance(deps: Deps, actor: Actor) {
  return {
    brand: await currentBrand(deps),
    presets: BRAND_PRESETS.map((p) => ({ key: p.key, label: p.label, light: p.light, dark: p.dark })),
    canEdit: actor.kind === 'staff' && can(actor, 'settings.write'),
    identity: await identity(deps, actor),
  };
}

export async function setBrand(deps: Deps, actor: Actor, key: string): Promise<{ brand: string }> {
  requirePerm(actor, 'settings.write');
  ensure(BRAND_PRESETS.some((p) => p.key === key), 'یکی از رنگ‌های فهرست را انتخاب کنید.', 'brand');
  const before = await currentBrand(deps);
  await deps.db.tx(async () => {
    await deps.db.q.insertInto('app_settings').values({ k: BRAND_KEY, v: key, updated_at: nowIso(deps), updated_by: actor.userId })
      .onDuplicateKeyUpdate({ v: key, updated_at: nowIso(deps), updated_by: actor.userId }).execute();
    await audit(deps, actor, 'settings.brand', 'app_settings', null, { from: before, to: key });
  });
  return { brand: key };
}

/** The stylesheet that sets the brand variables and the font; :root:root outranks app.css whatever the load order. */
export async function themeCss(deps: Deps, version = ''): Promise<string> {
  const v = brandVars(presetOf(await currentBrand(deps)));
  const block = (x: { brand: string; soft: string; onBrand: string }) => `--t-brand:${x.brand};--t-brand-soft:${x.soft};--t-on-brand:${x.onBrand};`;
  return `${await fontCss(deps, version)}:root:root{${block(v.light)}}\n:root:root[data-theme="dark"]{${block(v.dark)}}\n@media (prefers-color-scheme: dark){:root:root:not([data-theme="light"]){${block(v.dark)}}}\n`;
}
