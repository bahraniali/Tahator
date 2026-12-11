/**
 * The lifecycle of an agreement (decision 0037): terms → approval → contract → execution → settlement. It is the agreement's
 * status, not a board: there are no stage tasks; what to do next is computed from the records (work/next.ts).
 *
 * Rules: a stored version never changes; an agreement keeps the version it started with; a stage may be passed automatically
 * by its skip rule (the approval of a barter below the committee limit).
 * Never: edits a stored definition in place (a database trigger refuses it); adds a task list back to a stage.
 */
import type { Deps, Role } from '../context.ts';
import { nowIso } from '../context.ts';
import { idOf } from '../../db/db.ts';

export interface StageDef { key: string; name: string; ownerRole: Role; slaDays?: number; backTo?: string[]; skipWhen?: 'approval_not_needed' }
export interface TemplateDef { stages: StageDef[] }

/** One lifecycle for every agreement, barter or cash purchase. */
export const AGREEMENT_LIFECYCLE: TemplateDef = {
  stages: [
    { key: 'terms', name: 'شرایط توافق', ownerRole: 'broker', slaDays: 7 },
    { key: 'approval', name: 'تأیید', ownerRole: 'committee', slaDays: 3, backTo: ['terms'], skipWhen: 'approval_not_needed' },
    { key: 'contract', name: 'قرارداد', ownerRole: 'legal', slaDays: 10, backTo: ['terms'] },
    { key: 'execution', name: 'اجرا و تحویل', ownerRole: 'inspector' },
    { key: 'settlement', name: 'تسویه', ownerRole: 'finance' },
  ],
};

export const DEFAULT_TEMPLATES: { key: string; name: string; version: number; def: TemplateDef }[] = [
  { key: 'agreement', name: 'توافق', version: 1, def: AGREEMENT_LIFECYCLE },
];

/** Stores each default template when the database has no version that new (runs at every start; idempotent). */
export async function ensureDefaultTemplates(deps: Deps): Promise<void> {
  for (const tpl of DEFAULT_TEMPLATES) {
    const last = await deps.db.q.selectFrom('board_templates').select('version').where('key', '=', tpl.key).orderBy('version', 'desc').limit(1).executeTakeFirst();
    if (!last || last.version < tpl.version) {
      await deps.db.q.insertInto('board_templates').values({ key: tpl.key, version: tpl.version, name: tpl.name, definition: JSON.stringify(tpl.def), created_at: nowIso(deps) }).execute();
    }
  }
}

/** Adds a new version of a template; existing agreements keep their old version. */
export async function addTemplateVersion(deps: Deps, key: string, def: TemplateDef): Promise<number> {
  const last = await deps.db.q.selectFrom('board_templates').select(['version', 'name']).where('key', '=', key).orderBy('version', 'desc').limit(1).executeTakeFirst();
  return idOf(await deps.db.q.insertInto('board_templates').values({
    key, version: (last?.version ?? 0) + 1, name: last?.name ?? key, definition: JSON.stringify(def), created_at: nowIso(deps),
  }).executeTakeFirstOrThrow());
}

/** The newest version id of a template key. */
export async function latestTemplateId(deps: Deps, key: string): Promise<number> {
  const r = await deps.db.q.selectFrom('board_templates').select('id').where('key', '=', key).orderBy('version', 'desc').limit(1).executeTakeFirst();
  if (!r) throw new Error(`template ${key} missing`);
  return r.id;
}

const cache = new Map<number, TemplateDef>();
/** Reads a stored template version (cached; versions never change). */
export async function templateDef(deps: Deps, templateId: number): Promise<TemplateDef> {
  let d = cache.get(templateId);
  if (!d) {
    const r = await deps.db.q.selectFrom('board_templates').select('definition').where('id', '=', templateId).executeTakeFirst();
    if (!r) throw new Error('template missing');
    d = JSON.parse(r.definition) as TemplateDef;
    cache.set(templateId, d);
  }
  return d;
}
