/**
 * Phase 1: parties with sealed fields, projects and assets, requests, the board and task rules.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { caught, world } from './helpers.ts';
import { createParty, findByNationalId, getParty, listParties, revealSealed, validNationalId } from '../src/domain/parties/parties.ts';
import { createAsset, createProject, listAssets } from '../src/domain/projects/projects.ts';
import { createOffering, listOfferings } from '../src/domain/catalog/catalog.ts';
import { createRequest, listRequests, openCaseFromRequest } from '../src/domain/requests/requests.ts';
import { advanceStage, board, exitCase, getCase, moveBack, setBarterType, setHold, setTaskState } from '../src/domain/board/cases.ts';
import { todayInbox } from '../src/domain/board/inbox.ts';
import { addTemplateVersion, BARTER_V1, latestTemplateId } from '../src/domain/board/templates.ts';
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

test('other organisations never see a party (404, not 403)', async () => {
  const a = await world('الف');
  const b = await world('ب');
  const id = await createParty(a.deps, a.admin, { kind: 'company', name: 'آسانسور الف', roles: ['supplier'] });
  // b lives in another database; simulate cross-org on the same database:
  const otherOrg = { ...a.admin, orgId: a.orgId + 999 };
  assert.equal((await caught(async () => await getParty(a.deps, otherOrg, id)))?.name, 'NotFound');
  void b;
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
  assert.match((await caught(async () => await createOffering(w.deps, w.admin, { supplierPartyId: s, category: 'تأسیسات', title: 'موتورخانه', kind: 'package', lines: [{ lineKind: 'goods', title: 'دیگ', priceRials: 10 }] })))!.message, /دست‌کم یک قلم کالا و یک قلم خدمت/);
  await createOffering(w.deps, w.admin, { supplierPartyId: s, category: 'تأسیسات', title: 'موتورخانه کامل', kind: 'package', lines: [
        { lineKind: 'goods', title: 'دیگ و پمپ', priceRials: 3_000_000_000 }, { lineKind: 'service', title: 'نصب و راه‌اندازی', priceRials: 700_000_000 },
      ] });
  const o = (await listOfferings(w.deps, w.admin))[0]!;
  assert.equal(o.cashPriceRials, 3_700_000_000);
  assert.equal(o.lines.length, 2);
});

test('request to case; board moves only through the gate; review needs a second person', async () => {
  const w = await world();
  const broker = await w.staff(['broker']);
  const broker2 = await w.staff(['broker']);
  const risk = await w.staff(['risk']);
  const risk2 = await w.staff(['risk']);
  const supplier = await w.party(['supplier'], 'آسانسور پارس');
  const rid = await createRequest(w.deps, broker, { partyId: supplier, direction: 'offer', category: 'آسانسور', title: 'دو دستگاه آسانسور در برابر واحد', estValueRials: 40_000_000_000 });
  assert.equal((await listRequests(w.deps, broker)).length, 1);
  const caseId = await openCaseFromRequest(w.deps, broker, rid);
  let c = await getCase(w.deps, broker, caseId);
  assert.equal(c.stageKey, 'intake');
  assert.equal(c.tasks.find((t) => t.key === 'register')!.state, 'done');
  assert.match((await caught(async () => await advanceStage(w.deps, broker, caseId)))!.message, /تعیین نوع تهاتر/);
  await setBarterType(w.deps, broker, caseId, 'combined');
  const assign = c.tasks.find((t) => t.key === 'assign')!;
  await setTaskState(w.deps, broker, assign.id, 'done');
  assert.equal(await advanceStage(w.deps, broker, caseId), 'screening');
  c = (await getCase(w.deps, broker, caseId));
  for (const t of c.tasks.filter((t) => t.mandatory)) await setTaskState(w.deps, broker, t.id, 'done');
  const sample = c.tasks.find((t) => t.key === 'sample')!;
  assert.match((await caught(async () => await setTaskState(w.deps, broker, sample.id, 'skipped')))!.message, /دلیل/);
  await setTaskState(w.deps, broker, sample.id, 'skipped', { reason: 'محصول استاندارد است' });
  assert.equal(await advanceStage(w.deps, broker, caseId), 'qualification');
  c = (await getCase(w.deps, broker, caseId));
  const visit = c.tasks.find((t) => t.key === 'visit')!;
  assert.equal((await caught(async () => await setTaskState(w.deps, broker, visit.id, 'doing')))?.name, 'Forbidden');
  await setTaskState(w.deps, risk, visit.id, 'doing');
  assert.match((await caught(async () => await setTaskState(w.deps, risk, visit.id, 'done')))!.message, /بازبینی/);
  await setTaskState(w.deps, risk, visit.id, 'review');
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
  assert.equal(b.stages.length, 9);
  assert.equal(b.cards[0]!.stageKey, 'qualification');
  assert.equal(b.cards[0]!.blocked, true);
});

test('move back only to allowed stages; exits need a reason', async () => {
  const w = await world();
  const broker = await w.staff(['broker']);
  const s = await w.party(['supplier']);
  const id = await openCaseFromRequest(w.deps, broker, await createRequest(w.deps, broker, { partyId: s, direction: 'offer', category: 'نما', title: 'نمای سنگی' }));
  assert.match((await caught(async () => await moveBack(w.deps, broker, id, 'intake', 'اشتباه')))!.message, /مجاز/);
  assert.match((await caught(async () => await exitCase(w.deps, broker, id, 'rejected', '')))!.message, /دلیل/);
  await exitCase(w.deps, broker, id, 'rejected', 'خارج از منطقه کاری');
  assert.equal((await board(w.deps, broker, 'barter')).cards.length, 0);
});

test('a case keeps the template version it started with', async () => {
  const w = await world();
  const broker = await w.staff(['broker']);
  const s = await w.party(['supplier']);
  const id = await openCaseFromRequest(w.deps, broker, await createRequest(w.deps, broker, { partyId: s, direction: 'offer', category: 'نما', title: 'نمای سنگی' }));
  const v1 = await latestTemplateId(w.deps, w.orgId, 'barter');
  const changed = structuredClone(BARTER_V1);
  changed.stages[0]!.tasks.push({ key: 'extra', title: 'کار تازه', role: 'broker', mandatory: true });
  const v2 = await addTemplateVersion(w.deps, w.orgId, 'barter', changed);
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
