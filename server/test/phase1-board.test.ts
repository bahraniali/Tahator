/**
 * Phase 1: parties with sealed fields, projects and assets, requests (need cards, experts), the four-phase board and task rules.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught, world } from './helpers.ts';
import { createParty, findByNationalId, getParty, listParties, revealSealed, validNationalId } from '../src/domain/parties/parties.ts';
import { createAsset, createProject, listAssets } from '../src/domain/projects/projects.ts';
import { createOffering, listOfferings } from '../src/domain/catalog/catalog.ts';
import { createRequest, listRequests, openCaseFromRequest } from '../src/domain/requests/requests.ts';
import { advanceStage, board, exitCase, getCase, moveBack, openCase, setBarterType, setHold, setTaskState } from '../src/domain/board/cases.ts';
import { addNeed, setCaseExperts, setCaseProject, setNeedDropped } from '../src/domain/board/requestCase.ts';
import { createDeal } from '../src/domain/deals/deals.ts';
import { todayInbox } from '../src/domain/board/inbox.ts';
import { addTemplateVersion, BARTER_BOARD, latestTemplateId } from '../src/domain/board/templates.ts';
import { login, actorFromSession, setRoles } from '../src/domain/auth/auth.ts';

test('national id check digit', () => {
  assert.equal(validNationalId('0499370899', 'person'), true);
  assert.equal(validNationalId('۰۴۹۹۳۷۰۸۹۹', 'person'), true);
  assert.equal(validNationalId('0499370898', 'person'), false);
  assert.equal(validNationalId('1111111111', 'person'), false);
});

test('sealed national id: stored encrypted, searchable by blind index, revealed only with permission and audited', async () => {
  const w = await world();
  const id = await createParty(w.deps, w.admin, { kind: 'person', name: 'علی رضایی', nationalId: '0499370899', bankAccount: 'IR820540102680020817909002', roles: ['supplier'] });
  const raw = (await w.deps.db.get<{ national_id_sealed: string }>('SELECT national_id_sealed FROM parties WHERE id = ?', id))!;
  assert.ok(raw.national_id_sealed.startsWith('v1:'));
  assert.ok(!raw.national_id_sealed.includes('0499370899'));
  assert.equal(await findByNationalId(w.deps, w.admin, '۰۴۹۹-۳۷۰۸۹۹'), id);
  const list = await listParties(w.deps, w.admin);
  assert.equal(JSON.stringify(list).includes('0499370899'), false);
  const broker = await w.staff(['broker']);
  assert.equal((await caught(async () => await revealSealed(w.deps, broker, id, 'nationalId')))?.name, 'Forbidden');
  const risk = await w.staff(['risk']);
  assert.equal(await revealSealed(w.deps, risk, id, 'nationalId'), '0499370899');
  assert.ok(await w.deps.db.get("SELECT 1 FROM audit_log WHERE action = 'party.reveal' AND entity_id = ?", id));
  assert.match((await caught(async () => await createParty(w.deps, w.admin, { kind: 'person', name: 'تکراری', nationalId: '0499370899', roles: ['buyer'] })))!.message, /قبلاً ثبت/);
});

test('a party sees only itself: another party answers 404, not 403', async () => {
  const w = await world();
  const mine = await w.party(['supplier'], 'آسانسور الف');
  const other = await w.party(['supplier'], 'آسانسور ب');
  const me = await w.portal(mine);
  assert.equal((await getParty(w.deps, me, mine)).name, 'آسانسور الف');
  assert.equal((await caught(async () => await getParty(w.deps, me, other)))?.name, 'NotFound');
});

test('projects, assets and unique ids', async () => {
  const w = await world();
  const builder = await w.party(['builder'], 'سازنده نمونه');
  const supplier = await w.party(['supplier']);
  assert.equal((await caught(async () => await createProject(w.deps, w.admin, { name: 'برج', builderPartyId: supplier })))?.name, 'Forbidden');
  const p = await createProject(w.deps, w.admin, { name: 'برج یاس', builderPartyId: builder, progressPct: 35 });
  await createAsset(w.deps, w.admin, { projectId: p, ownerPartyId: builder, kind: 'unit_under_construction', title: 'واحد ۴', uniqueId: 'U-1001', areaM2: 120.5, floor: 4, baseValueRials: 80_000_000_000 });
  assert.match((await caught(async () => await createAsset(w.deps, w.admin, { projectId: p, ownerPartyId: builder, kind: 'unit_under_construction', title: 'واحد ۵', uniqueId: 'U-1001', baseValueRials: 1 })))!.message, /شناسه یکتا/);
  assert.match((await caught(async () => await createAsset(w.deps, w.admin, { ownerPartyId: builder, kind: 'unit_under_construction', title: 'بی‌پروژه', baseValueRials: 1 })))!.message, /پروژه/);
  await createAsset(w.deps, w.admin, { ownerPartyId: builder, kind: 'ready_property', title: 'آپارتمان آماده', baseValueRials: 50_000_000_000 });
  assert.equal((await listAssets(w.deps, w.admin)).length, 2);
});

test('package offerings need goods and service lines; price is the sum', async () => {
  const w = await world();
  const s = await w.party(['supplier', 'service_provider']);
  assert.match((await caught(async () => await createOffering(w.deps, w.admin, { supplierPartyId: s, category: 'تأسیسات مکانیکی', title: 'موتورخانه', kind: 'package', lines: [{ lineKind: 'goods', title: 'دیگ', priceRials: 10 }] })))!.message, /دست‌کم یک قلم کالا و یک قلم خدمت/);
  await createOffering(w.deps, w.admin, { supplierPartyId: s, category: 'تأسیسات مکانیکی', title: 'موتورخانه کامل', kind: 'package', lines: [
        { lineKind: 'goods', title: 'دیگ و پمپ', priceRials: 3_000_000_000 }, { lineKind: 'service', title: 'نصب و راه‌اندازی', priceRials: 700_000_000 },
      ] });
  const o = (await listOfferings(w.deps, w.admin))[0]!;
  assert.equal(o.cashPriceRials, 3_700_000_000);
  assert.equal(o.lines.length, 2);
});

test('a request opens without a counterparty; it leaves «ثبت درخواست» only with an expert, a need card, a project and a builder', async () => {
  const w = await world();
  const intake = await w.staff(['intake'], 'پذیرش');
  const broker = await w.staff(['broker'], 'کارشناس الف');
  const broker2 = await w.staff(['broker'], 'کارشناس ب');
  const risk = await w.staff(['risk']);
  const risk2 = await w.staff(['risk']);
  const builder = await w.party(['builder'], 'ساختمان‌سازی یاس');
  const project = await createProject(w.deps, w.admin, { name: 'برج یاس', builderPartyId: builder, progressPct: 20 });
  // the intake officer opens the request with the project only: the builder comes from the project, no supplier is asked for
  const caseId = await openCase(w.deps, intake, { kind: 'barter', projectId: project });
  let c = await getCase(w.deps, broker, caseId);
  assert.equal(c.title, 'درخواست برج یاس');
  assert.equal(c.phase, 'request');
  assert.deepEqual(c.parties.map((p) => p.side), ['builder']);
  assert.equal(c.tasks.find((t) => t.key === 'register')!.state, 'done');
  assert.deepEqual({ ...c.tabs }, { needs: true, rfq: false, proforma: false, deal: false, contract: false, obligations: false });
  const gate = (await caught(async () => await advanceStage(w.deps, intake, caseId)))!.message;
  assert.match(gate, /کارشناس پرونده/);
  assert.match(gate, /کارت نیاز/);
  // the expert task has no «انجام شد»: it ticks itself when an expert is chosen by name
  const expertsTask = c.tasks.find((t) => t.key === 'experts')!;
  assert.match((await caught(async () => await setTaskState(w.deps, broker, expertsTask.id, 'done')))!.message, /خودکار/);
  assert.match((await caught(async () => await setCaseExperts(w.deps, intake, caseId, [risk.userId])))!.message, /کارشناس پرونده نیست/);
  await setCaseExperts(w.deps, intake, caseId, [broker.userId, broker2.userId]);
  await addNeed(w.deps, intake, caseId, { title: 'آسانسور ۸ نفره، دو دستگاه', mode: 'barter', against: 'own_property', estValueRials: 40_000_000_000 });
  const cashNeed = await addNeed(w.deps, intake, caseId, { title: 'میلگرد', mode: 'cash', against: 'other_asset' });
  c = await getCase(w.deps, broker, caseId);
  assert.equal(c.needs.find((n) => n.id === cashNeed)!.against, null, 'a cash need is not «against» anything');
  assert.deepEqual(c.experts.map((e) => e.name), ['کارشناس الف', 'کارشناس ب']);
  assert.equal(c.tasks.find((t) => t.key === 'experts')!.state, 'done');
  assert.equal(c.tasks.find((t) => t.key === 'needs')!.state, 'done');
  // the request's hand tasks reach its chosen experts only; tasks the system finishes are not listed
  const outsider = await w.staff(['broker'], 'کارشناس دیگر');
  assert.ok((await todayInbox(w.deps, broker)).some((i) => i.title.startsWith('تماس با سازنده')));
  assert.equal((await todayInbox(w.deps, outsider)).some((i) => i.link === `/cases/${caseId}`), false);
  assert.equal((await todayInbox(w.deps, broker)).some((i) => i.title.startsWith('ثبت درخواست') || i.title.startsWith('کارت‌های نیاز')), false);
  // a note task is finished with a note
  const call = c.tasks.find((t) => t.key === 'call')!;
  assert.match((await caught(async () => await setTaskState(w.deps, broker, call.id, 'done')))!.message, /بنویسید چه کردید/);
  await setTaskState(w.deps, broker, call.id, 'done', { note: 'با مدیر پروژه صحبت شد؛ آسانسور تا پاییز لازم است' });
  assert.equal((await getCase(w.deps, broker, caseId)).tasks.find((t) => t.key === 'call')!.note, 'با مدیر پروژه صحبت شد؛ آسانسور تا پاییز لازم است');
  // a deal or a quote waits for the agreement phase
  assert.match((await caught(async () => await createDeal(w.deps, broker, caseId)))!.message, /توافق/);
  // a dropped need is kept with its reason; the request still has an open one
  await setNeedDropped(w.deps, broker, cashNeed, true, 'خودش نقدی خرید');
  assert.equal((await getCase(w.deps, broker, caseId)).needs.find((n) => n.id === cashNeed)!.status, 'dropped');
  assert.equal(await advanceStage(w.deps, broker, caseId), 'qualification');
  c = await getCase(w.deps, broker, caseId);
  assert.equal(c.phase, 'assessment');
  const visit = c.tasks.find((t) => t.key === 'visit')!;
  assert.equal((await caught(async () => await setTaskState(w.deps, broker, visit.id, 'doing')))?.name, 'Forbidden');
  await setTaskState(w.deps, risk, visit.id, 'doing');
  assert.match((await caught(async () => await setTaskState(w.deps, risk, visit.id, 'done')))!.message, /بازبینی/);
  await setTaskState(w.deps, risk, visit.id, 'review', { note: 'پروژه در مرحلهٔ اسکلت است' });
  assert.match((await caught(async () => await setTaskState(w.deps, risk, visit.id, 'done')))!.message, /کس دیگری/);
  await setTaskState(w.deps, risk2, visit.id, 'done');
  const docs = c.tasks.find((t) => t.key === 'documents')!;
  assert.match((await caught(async () => await setTaskState(w.deps, risk, docs.id, 'blocked')))!.message, /منتظر/);
  await setTaskState(w.deps, risk, docs.id, 'blocked', { reason: 'منتظر صورت‌های مالی سازنده' });
  const inbox = await todayInbox(w.deps, risk);
  assert.ok(inbox.some((i) => i.because.includes('منتظر صورت‌های مالی')));
  assert.equal((await todayInbox(w.deps, broker2)).some((i) => i.title.includes('بازدید')), false);
  await setHold(w.deps, broker, caseId, true, 'سازنده در سفر است');
  assert.equal((await todayInbox(w.deps, risk)).length, 0);
  assert.match((await caught(async () => await advanceStage(w.deps, broker, caseId)))!.message, /انتظار/);
  await setHold(w.deps, broker, caseId, false);
  const b = await board(w.deps, broker, 'barter');
  assert.deepEqual(b.phases.map((p) => p.name), ['درخواست', 'ارزیابی', 'توافق', 'پایش']);
  assert.equal(b.cards[0]!.phase, 'assessment');
  assert.equal(b.cards[0]!.stageName, 'ارزیابی سازنده');
  assert.deepEqual(b.cards[0]!.experts, ['کارشناس الف', 'کارشناس ب']);
  assert.equal(b.cards[0]!.blocked, true);
});

test('a request from the portal list becomes a request case with its need card; it waits for its project and expert', async () => {
  const w = await world();
  const broker = await w.staff(['broker']);
  const builder = await w.party(['builder'], 'سازنده نمونه');
  const project = await createProject(w.deps, w.admin, { name: 'برج نمونه', builderPartyId: builder });
  await createProject(w.deps, w.admin, { name: 'برج دوم', builderPartyId: builder });
  const rid = await createRequest(w.deps, broker, { partyId: builder, direction: 'need', category: 'آسانسور', title: 'دو دستگاه آسانسور', estValueRials: 40_000_000_000 });
  assert.equal((await listRequests(w.deps, broker)).length, 1);
  const caseId = await openCaseFromRequest(w.deps, broker, rid);
  const opened = await getCase(w.deps, broker, caseId);
  assert.deepEqual(opened.needs.map((n) => [n.title, n.mode, n.estValueRials]), [['دو دستگاه آسانسور', 'barter', 40_000_000_000]], 'the request is the first need card');
  assert.equal(opened.project, null, 'two projects: the expert chooses');
  assert.match((await caught(async () => await advanceStage(w.deps, broker, caseId)))!.message, /پروژه/);
  await setCaseProject(w.deps, broker, caseId, project);
  await setCaseExperts(w.deps, broker, caseId, [broker.userId]);
  const call = (await getCase(w.deps, broker, caseId)).tasks.find((t) => t.key === 'call')!;
  await setTaskState(w.deps, broker, call.id, 'done', { note: 'تماس گرفته شد' });
  assert.equal(await advanceStage(w.deps, broker, caseId), 'qualification');
  await setBarterType(w.deps, broker, caseId, 'combined');
});

test('move back only to allowed stages; exits need a reason', async () => {
  const w = await world();
  const broker = await w.staff(['broker']);
  const s = await w.party(['supplier']);
  const id = await openCaseFromRequest(w.deps, broker, await createRequest(w.deps, broker, { partyId: s, direction: 'offer', category: 'نما و سنگ', title: 'نمای سنگی' }));
  assert.match((await caught(async () => await moveBack(w.deps, broker, id, 'intake', 'اشتباه')))!.message, /مجاز/);
  assert.match((await caught(async () => await exitCase(w.deps, broker, id, 'rejected', '')))!.message, /دلیل/);
  await exitCase(w.deps, broker, id, 'rejected', 'خارج از منطقه کاری');
  assert.equal((await board(w.deps, broker, 'barter')).cards.length, 0);
});

test('a case keeps the template version it started with', async () => {
  const w = await world();
  const broker = await w.staff(['broker']);
  const s = await w.party(['supplier']);
  const id = await openCaseFromRequest(w.deps, broker, await createRequest(w.deps, broker, { partyId: s, direction: 'offer', category: 'نما و سنگ', title: 'نمای سنگی' }));
  const v1 = await latestTemplateId(w.deps, 'barter');
  const changed = structuredClone(BARTER_BOARD);
  changed.stages[0]!.tasks.push({ key: 'extra', title: 'کار تازه', role: 'broker', mandatory: true });
  const v2 = await addTemplateVersion(w.deps, 'barter', changed);
  assert.notEqual(v1, v2);
  assert.equal((await w.deps.db.get<{ template_id: number }>('SELECT template_id FROM cases WHERE id = ?', id))!.template_id, v1);
  await assert.rejects(async () => await w.deps.db.run('UPDATE board_templates SET definition = ? WHERE id = ?', '{}', v1));
});

test('login: generic error, lockout after five failures, roles guard', async () => {
  const w = await world();
  const u = await w.staff(['broker']);
  const username = (await w.deps.db.get<{ username: string }>('SELECT username FROM users WHERE id = ?', u.userId))!.username;
  const e1 = (await caught(async () => await login(w.deps, username, 'wrong-password')))!.message;
  const e2 = (await caught(async () => await login(w.deps, 'nobody-here', 'wrong-password')))!.message;
  assert.equal(e1, e2);
  for (let i = 0; i < 4; i++) await caught(async () => await login(w.deps, username, 'wrong-password'));
  assert.match((await caught(async () => await login(w.deps, username, 'password-12345')))!.message, /قفل/);
  w.clock.advanceDays(1);
  const s = await login(w.deps, username, 'password-12345');
  assert.equal((await actorFromSession(w.deps, s.token)).actor.userId, u.userId);
  assert.match((await caught(async () => await setRoles(w.deps, w.admin, w.admin.userId, ['broker'])))!.message, /خودتان/);
});
