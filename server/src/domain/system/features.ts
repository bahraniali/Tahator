/**
 * Switchable parts of the product (decision 0037): parts the pilot does not need are off until the system manager turns them on,
 * so the menu stays short and nobody lands in a flow the company does not run yet. Their code and data stay.
 *
 * Rules: the switches live in app_settings under one key; a switched-off part answers «not found» on the server (pages and actions),
 * and its menu item is hidden; only settings.write changes a switch, and the change is audited.
 * Never: deletes data when a part is switched off; trusts the page to hide a part (the server checks).
 */
import { audit, nowIso, requirePerm, type Actor, type Deps } from '../context.ts';
import { ensure, NotFound } from '../../lib/errors.ts';

/** liquidity: buy-back, transfer and intermediary of shares; investors: capital accounts; dispute_ladder: the five-step ladder after a problem is raised. */
export const FEATURES = ['liquidity', 'investors', 'dispute_ladder'] as const;
export type Feature = (typeof FEATURES)[number];
const KEY = 'features';

/** The parts that are on (none by default). */
export async function enabledFeatures(deps: Deps): Promise<Feature[]> {
  const row = await deps.db.q.selectFrom('app_settings').select('v').where('k', '=', KEY).executeTakeFirst();
  if (!row) return [];
  try {
    const v = JSON.parse(row.v) as unknown;
    return Array.isArray(v) ? FEATURES.filter((f) => v.includes(f)) : [];
  } catch {
    return [];
  }
}

export async function featureOn(deps: Deps, f: Feature): Promise<boolean> {
  return (await enabledFeatures(deps)).includes(f);
}

/** Refuses as «not found» when the part is off. */
export async function requireFeature(deps: Deps, f: Feature): Promise<void> {
  if (!(await featureOn(deps, f))) throw new NotFound();
}

export async function setFeatures(deps: Deps, actor: Actor, on: string[]): Promise<Feature[]> {
  requirePerm(actor, 'settings.write');
  ensure(on.every((f) => (FEATURES as readonly string[]).includes(f)), 'این بخش وجود ندارد.', 'features');
  const next = FEATURES.filter((f) => on.includes(f));
  const before = await enabledFeatures(deps);
  await deps.db.tx(async () => {
    const v = JSON.stringify(next);
    await deps.db.q.insertInto('app_settings').values({ k: KEY, v, updated_at: nowIso(deps), updated_by: actor.userId })
      .onDuplicateKeyUpdate({ v, updated_at: nowIso(deps), updated_by: actor.userId }).execute();
    await audit(deps, actor, 'settings.features', 'app_settings', null, { from: before, to: next });
  });
  return next;
}
