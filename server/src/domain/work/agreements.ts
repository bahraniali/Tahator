/**
 * Building an agreement from liked offers (decision 0037), the links between agreements, the agreement page and the list.
 *
 * Rules: an agreement is with one supplier for one or more open needs of one builder; each need comes with the current offer version the
 * builder liked, and that version is kept (agreement_offers); the agreement is a cash purchase when no offer asks for property, else a
 * barter whose property part the expert completes with a share of an asset; its deal starts with the goods and services from the supplier
 * and a cash leg for the part not paid in property; its needs are done once its contract is signed; a cancelled or rejected agreement gives
 * its needs back (with their offers) and holds every agreement linked to it until its expert decides (owner: «متوقف تا تصمیم کارشناس»).
 * Never: puts a need in two live agreements; builds an agreement from an offer the builder did not like.
 */
import { audit, nowIso, requirePerm, today, type Actor, type Deps } from '../context.ts';
import { ensure } from '../../lib/errors.ts';
import {
  assertCaseVisible, caseEvent, CLOSED, ENDED, gateBlockers, getCaseRow, holdCase, lifecycle, onEnterStage, openCase, stageOf, type CaseRow,
} from '../board/cases.ts';
import { addLeg, createDeal, dealOfCase } from '../deals/deals.ts';
import { approverOf } from '../deals/approval.ts';
import { mandateOfParty, missingMandates } from '../deals/mandates.ts';
import { addDays } from '../../../../shared/time.ts';
import { applyBp } from '../../../../shared/money.ts';
import { registerInboxProvider, urgencyOf, type InboxItem } from '../board/inbox.ts';
import { sql } from 'kysely';
import { listNeeds } from './needs.ts';

/** Opens an agreement from current offers of one supplier that the builder liked. Returns the agreement id. */
export async function createAgreement(deps: Deps, actor: Actor, input: { offerIds: number[]; title?: string }): Promise<number> {
  requirePerm(actor, 'cases.write');
  const ids = [...new Set((input.offerIds ?? []).map(Number))];
  ensure(ids.length > 0, 'دست‌کم یک پیشنهاد پسندیده انتخاب کنید.', 'offers');
  return deps.db.tx(async () => {
    const offers = await deps.db.q.selectFrom('offers as o').innerJoin('needs as n', 'n.id', 'o.need_id')
      .select(['o.id', 'o.need_id', 'o.supplier_party_id', 'o.state', 'o.builder_response', 'o.goods_rials', 'o.services_rials', 'o.property_bp', 'o.delivery_days',
        'n.title', 'n.builder_party_id', 'n.project_id', 'n.status', 'n.agreement_id', 'n.owner_user_id'])
      .where('o.id', 'in', ids).forUpdate().execute();
    ensure(offers.length === ids.length, 'یکی از پیشنهادها پیدا نشد.', 'offers');
    for (const o of offers) {
      ensure(o.state === 'current', `پیشنهاد «${o.title}» نسخهٔ جاری نیست.`, 'offers');
      ensure(o.builder_response === 'liked', `سازنده پیشنهاد «${o.title}» را هنوز نپسندیده است.`, 'offers');
      ensure(o.status === 'open' && !o.agreement_id, `نیاز «${o.title}» در توافق دیگری است یا بسته است.`, 'offers');
    }
    ensure(new Set(offers.map((o) => o.supplier_party_id)).size === 1, 'هر توافق با یک تأمین‌کننده است؛ برای هر تأمین‌کننده جدا بسازید.', 'offers');
    ensure(new Set(offers.map((o) => o.builder_party_id)).size === 1, 'نیازها باید مال یک سازنده باشند.', 'offers');
    ensure(new Set(offers.map((o) => o.need_id)).size === offers.length, 'برای هر نیاز یک پیشنهاد انتخاب کنید.', 'offers');
    const builder = offers[0]!.builder_party_id;
    const supplier = offers[0]!.supplier_party_id;
    const projects = [...new Set(offers.map((o) => o.project_id).filter((p): p is number => p != null))];
    const barter = offers.some((o) => o.property_bp > 0);
    const title = input.title?.trim() || (offers.length === 1 ? offers[0]!.title : `${offers[0]!.title} و ${(offers.length - 1).toLocaleString('fa-IR')} نیاز دیگر`);
    const caseId = await openCase(deps, actor, {
      kind: barter ? 'barter' : 'purchase', title, projectId: projects.length === 1 ? projects[0] : null, ownerUserId: offers[0]!.owner_user_id ?? actor.userId,
      parties: [{ partyId: builder, side: 'builder' }, { partyId: supplier, side: 'supplier' }],
    });
    const dealId = await createDeal(deps, actor, caseId);
    for (const o of offers) {
      const due = addDays(today(deps), o.delivery_days);
      if (o.goods_rials > 0) await addLeg(deps, actor, dealId, { fromPartyId: supplier, toPartyId: builder, kind: 'goods', title: `کالای ${o.title}`, valueRials: o.goods_rials, dueDay: due });
      if (o.services_rials > 0) await addLeg(deps, actor, dealId, { fromPartyId: supplier, toPartyId: builder, kind: 'service', title: `خدمات ${o.title}`, valueRials: o.services_rials, dueDay: due });
      const cash = o.goods_rials + o.services_rials - applyBp(o.goods_rials + o.services_rials, o.property_bp);
      if (cash > 0) await addLeg(deps, actor, dealId, { fromPartyId: builder, toPartyId: supplier, kind: 'cash', title: `پرداخت نقدی ${o.title}`, valueRials: cash, dueDay: due });
      await deps.db.q.insertInto('agreement_offers').values({ agreement_id: caseId, offer_id: o.id }).execute();
      await deps.db.q.updateTable('needs').set({ agreement_id: caseId, updated_at: nowIso(deps) }).where('id', '=', o.need_id).execute();
    }
    if (barter) await caseEvent(deps, actor, caseId, 'deal', 'بخش ملکی پیشنهاد را با «سهم دارایی» از ملک سازنده کامل کنید.');
    await audit(deps, actor, 'agreement.create', 'case', caseId, { offers: ids });
    return caseId;
  });
}

/** Records a real dependency between two agreements, with its reason. */
export async function linkAgreements(deps: Deps, actor: Actor, aId: number, bId: number, reason: string): Promise<void> {
  requirePerm(actor, 'cases.write');
  ensure(aId !== bId, 'یک توافق به خودش وابسته نمی‌شود.', 'otherId');
  ensure(reason?.trim(), 'بنویسید چرا این دو توافق به هم وابسته‌اند.', 'reason');
  const a = await getCaseRow(deps, aId);
  const b = await getCaseRow(deps, bId);
  const [x, y] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
  await deps.db.q.insertInto('agreement_links').ignore().values({ a_id: x, b_id: y, reason: reason.trim().slice(0, 300), created_by: actor.userId, created_at: nowIso(deps) }).execute();
  await caseEvent(deps, actor, a.id, 'link', `به توافق ${b.number} وابسته شد: ${reason.trim()}`);
  await caseEvent(deps, actor, b.id, 'link', `به توافق ${a.number} وابسته شد: ${reason.trim()}`);
}

async function linkedOf(deps: Deps, caseId: number) {
  return await deps.db.q.selectFrom('agreement_links as l').innerJoin('cases as c', (j) => j.on(sql<boolean>`c.id = IF(l.a_id = ${caseId}, l.b_id, l.a_id)`))
    .select(['c.id', 'c.number', 'c.title', 'c.status', 'c.stage_key as stageKey', 'l.reason'])
    .where((eb) => eb.or([eb('l.a_id', '=', caseId), eb('l.b_id', '=', caseId)])).orderBy('c.id').execute();
}

// the needs are done once the contract is signed (the agreement enters execution)
onEnterStage('execution', async (deps, _actor, c) => {
  await deps.db.q.updateTable('needs').set({ status: 'done', status_reason: `توافق ${c.number} امضا شد`, updated_at: nowIso(deps) }).where('agreement_id', '=', c.id).where('status', '=', 'open').execute();
});
onEnterStage(CLOSED, async (deps, _actor, c) => {
  await deps.db.q.updateTable('needs').set({ status: 'done', updated_at: nowIso(deps) }).where('agreement_id', '=', c.id).where('status', '=', 'open').execute();
});
// a cancelled or rejected agreement gives its open needs back and holds the agreements linked to it
onEnterStage(ENDED, async (deps, actor, c) => {
  await deps.db.q.updateTable('needs').set({ agreement_id: null, updated_at: nowIso(deps) }).where('agreement_id', '=', c.id).where('status', '=', 'open').execute();
  for (const l of await linkedOf(deps, c.id)) {
    if (l.status !== 'active') continue;
    await holdCase(deps, actor, l.id, true, `توافق وابستهٔ ${c.number} لغو شد؛ کارشناس تصمیم بگیرد ادامه یا لغو.`);
  }
});

/** The agreement page: lifecycle, what blocks it, who approves, brokerage contracts, needs and offers, links and history. */
export async function agreementDetail(deps: Deps, actor: Actor, caseId: number) {
  const c = await getCaseRow(deps, caseId);
  await assertCaseVisible(deps, actor, c);
  const q = deps.db.q;
  const parties = await q.selectFrom('case_parties as cp').innerJoin('parties as p', 'p.id', 'cp.party_id').select(['p.id as partyId', 'p.name', 'cp.side']).where('cp.case_id', '=', c.id).orderBy('cp.side').execute();
  const mandates = [];
  for (const p of parties.filter((x) => x.side === 'builder' || x.side === 'supplier')) {
    const m = await mandateOfParty(deps, p.partyId);
    mandates.push({ partyId: p.partyId, name: p.name, side: p.side, status: m?.status ?? null, feeBp: m?.feeBp ?? null });
  }
  const { stage } = await stageOf(deps, c);
  return {
    agreement: {
      id: c.id, number: c.number, kind: c.kind, title: c.title, stageKey: c.stage_key, stageName: stage.name, status: c.status, statusReason: c.status_reason,
      onHold: !!c.on_hold, onHoldReason: c.on_hold_reason, disputed: !!c.disputed, projectId: c.project_id, ownerUserId: c.owner_user_id, createdAt: c.created_at,
      backTo: stage.backTo ?? [],
    },
    owner: c.owner_user_id ? (await q.selectFrom('users').select('display_name').where('id', '=', c.owner_user_id).executeTakeFirst())?.display_name ?? null : null,
    steps: await lifecycle(deps, c),
    blockers: c.status === 'active' ? await gateBlockers(deps, c) : [],
    approver: c.status === 'active' && c.stage_key === 'approval' ? await approverOf(deps, c) : null,
    missingMandates: await missingMandates(deps, c.id),
    parties, mandates,
    offers: await q.selectFrom('agreement_offers as ao').innerJoin('offers as o', 'o.id', 'ao.offer_id').innerJoin('needs as n', 'n.id', 'o.need_id')
      .select(['o.id', 'n.id as needId', 'n.title', 'o.version', 'o.goods_rials as goodsRials', 'o.services_rials as servicesRials', 'o.property_bp as propertyBp', 'o.delivery_days as deliveryDays', 'o.scope_note as scopeNote'])
      .where('ao.agreement_id', '=', c.id).orderBy('n.id').execute(),
    links: await linkedOf(deps, c.id),
    events: await q.selectFrom('case_events as e').leftJoin('users as u', 'u.id', 'e.actor_user_id').select(['e.id', 'e.kind', 'e.text', 'e.at', 'u.display_name as who'])
      .where('e.case_id', '=', c.id).orderBy('e.id', 'desc').limit(100).execute(),
  };
}

/** Agreements for the staff list: live ones by default, each with its stage and whether it waits. */
export async function listAgreements(deps: Deps, actor: Actor, filter: { status?: 'active' | 'ended'; mine?: boolean; projectId?: number } = {}) {
  requirePerm(actor, 'cases.read');
  let q = deps.db.q.selectFrom('cases as c').leftJoin('users as u', 'u.id', 'c.owner_user_id')
    .select(['c.id', 'c.number', 'c.title', 'c.kind', 'c.stage_key as stageKey', 'c.status', 'c.on_hold as onHold', 'c.disputed', 'c.template_id', 'u.display_name as ownerName', 'c.stage_entered_at as since',
      sql<string>`(SELECT GROUP_CONCAT(p.name SEPARATOR '، ') FROM case_parties cp JOIN parties p ON p.id = cp.party_id WHERE cp.case_id = c.id AND p.is_platform = 0)`.as('partyNames')])
    .where('c.kind', 'in', ['barter', 'purchase']);
  q = filter.status === 'ended' ? q.where('c.status', '<>', 'active') : q.where('c.status', '=', 'active');
  if (filter.mine) q = q.where('c.owner_user_id', '=', actor.userId);
  if (filter.projectId) q = q.where('c.project_id', '=', filter.projectId);
  const rows = await q.orderBy('c.id', 'desc').limit(300).execute();
  const out = [];
  for (const r of rows) {
    const { stage } = await stageOf(deps, { ...(r as unknown as CaseRow), stage_key: r.stageKey, template_id: r.template_id });
    out.push({ ...r, stageName: stage.name, onHold: !!r.onHold, disputed: !!r.disputed });
  }
  return out;
}

// ---- «کارهای من»: needs and agreements -----------------------------------------------------------------

const NEED_ITEM: Record<string, { urgency: number }> = { agree: { urgency: 1 }, send: { urgency: 1 }, declined: { urgency: 2 }, ask: { urgency: 2 } };

registerInboxProvider(async (deps, actor) => {
  if (!actor.roles.some((r) => r === 'admin' || r === 'broker' || r === 'intake')) return [];
  const mine = await listNeeds(deps, actor, { mine: true });
  const items: InboxItem[] = [];
  for (const n of mine) {
    const act = NEED_ITEM[n.step];
    items.push({
      kind: 'need', title: `${n.stepLabel} — ${n.title}`, because: `نیاز ${n.builderName}${n.projectName ? ` (${n.projectName})` : ''}`, link: `/needs/${n.id}`,
      dueDay: null, urgency: act ? act.urgency : 3, waiting: !act,
    });
  }
  return items;
});

const STAGE_ACTOR: Record<string, { roles: string[]; what: string }> = {
  terms: { roles: ['broker'], what: 'شرایط توافق را کامل کنید' },
  contract: { roles: ['legal'], what: 'قرارداد را تنظیم و امضا کنید' },
  settlement: { roles: ['finance'], what: 'تسویه کنید' },
};

registerInboxProvider(async (deps, actor) => {
  const admin = actor.roles.includes('admin');
  const t = today(deps);
  const rows = await deps.db.q.selectFrom('cases').selectAll().where('status', '=', 'active').where('kind', 'in', ['barter', 'purchase']).orderBy('id').limit(300).execute() as CaseRow[];
  const items: InboxItem[] = [];
  for (const c of rows) {
    const own = c.owner_user_id === actor.userId;
    if (c.on_hold) {
      if (own || admin) items.push({ kind: 'agreement', title: `توافق متوقف — ${c.number}`, because: c.on_hold_reason ?? c.title, link: `/agreements/${c.id}`, dueDay: c.on_hold_until, urgency: urgencyOf(c.on_hold_until, t) });
      continue;
    }
    let roles: string[];
    let what: string;
    if (c.stage_key === 'approval') {
      const who = await approverOf(deps, c);
      roles = who === 'commercial' ? ['commercial'] : ['committee'];
      what = who === 'commercial' ? 'خرید را تأیید کنید' : 'در کمیته تصمیم بگیرید';
    } else if (c.stage_key === 'execution') continue;
    else ({ roles, what } = STAGE_ACTOR[c.stage_key] ?? { roles: [], what: '' });
    const mineToDo = (c.stage_key === 'terms' && own) || (c.stage_key !== 'terms' && actor.roles.some((r) => roles.includes(r)));
    const missing = c.stage_key === 'contract' ? await missingMandates(deps, c.id) : [];
    if (missing.length && (own || actor.roles.includes('legal'))) {
      items.push({ kind: 'mandate', title: `قرارداد کارگزاری ${missing.join('، ')} — ${c.number}`, because: 'پیش از امضای توافق لازم است', link: `/agreements/${c.id}`, dueDay: null, urgency: 1 });
    }
    if (mineToDo) {
      items.push({ kind: 'agreement', title: `${what} — ${c.number}`, because: c.title, link: `/agreements/${c.id}`, dueDay: null, urgency: 1 });
    } else if (own) {
      items.push({ kind: 'agreement', title: `${c.number}: منتظر «${roles.map((r) => ({ commercial: 'مدیر بازرگانی', committee: 'کمیته', legal: 'حقوقی', finance: 'مالی', broker: 'کارشناس' })[r] ?? r).join('، ')}»`, because: c.title, link: `/agreements/${c.id}`, dueDay: null, urgency: 3, waiting: true });
    }
  }
  return items;
});

/** The live deal id of an agreement (for pages that open its panels). */
export async function agreementDealId(deps: Deps, caseId: number): Promise<number | null> {
  return (await dealOfCase(deps, caseId))?.id ?? null;
}

