/**
 * 0.4 phase 2 (decision 0031): what the company knows about the people it deals with: a party's profile and contact people,
 * the referrer who introduced it, a score judged on the axes of its role, a project's facts and units the builder will not trade.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { cast, barterCase, toAgreement } from './scenario.ts';
import { addContact, createParty, getParty, partyContacts, removeContact, updatePartyProfile } from '../src/domain/parties/parties.ts';
import { currentScore, partyProfile, scoreParty } from '../src/domain/qualification/qualification.ts';
import { projectDetail, setAssetTradable, updateProjectFacts } from '../src/domain/projects/projects.ts';
import { addLeg, createDeal } from '../src/domain/deals/deals.ts';
import { portalHome } from '../src/domain/portal/portal.ts';

test('a party keeps its address, manager, activity and contact people; the referrer must hold the referrer role', async () => {
  const c = await cast();
  const { w } = c;
  const agent = await createParty(w.deps, w.admin, { kind: 'person', name: 'مشاور املاک کاج', roles: ['referrer'], commissionBp: 150 });
  assert.match((await caught(() => updatePartyProfile(w.deps, w.admin, c.builder, { referrerPartyId: c.supplier })))!.message, /معرف/);
  assert.match((await caught(() => updatePartyProfile(w.deps, w.admin, agent, { commissionBp: 20000 })))!.message, /کمیسیون/);
  assert.equal((await caught(() => updatePartyProfile(w.deps, c.inspector1, c.builder, { address: 'x' })))?.name, 'Forbidden');
  await updatePartyProfile(w.deps, w.admin, c.builder, { address: 'تهران، سعادت‌آباد', managerName: 'آقای نارونی', managerPhone: '09120000000', activity: 'ساخت مسکونی', referrerPartyId: agent });
  const p = await getParty(w.deps, w.admin, c.builder);
  assert.equal(p.address, 'تهران، سعادت‌آباد');
  assert.equal(p.referrerPartyId, agent);
  const cid = await addContact(w.deps, w.admin, c.builder, { name: 'مهندس کاری', job: 'سرپرست کارگاه', phone: '0912' });
  assert.equal((await partyContacts(w.deps, c.builder)).length, 1);
  const prof = await partyProfile(w.deps, w.admin, c.builder);
  assert.equal(prof.referrerName, 'مشاور املاک کاج');
  assert.equal(prof.defaultScoreRole, 'builder');
  assert.deepEqual((await partyProfile(w.deps, w.admin, agent)).referrals.map((r) => r.id), [c.builder]);
  await removeContact(w.deps, w.admin, cid);
  assert.equal((await partyContacts(w.deps, c.builder)).length, 0);
});

test('a builder and a supplier are scored on their own axes, and the score keeps the role', async () => {
  const c = await cast();
  await scoreParty(c.w.deps, c.risk, c.builder, { axes: { legal: 16, financial: 16, project: 16, history: 16, delivery: 16 } });
  const s = (await currentScore(c.w.deps, c.builder))!;
  assert.equal(s.role, 'builder');
  assert.deepEqual(Object.keys(s.axes).sort(), ['delivery', 'financial', 'history', 'legal', 'project']);
  assert.match((await caught(() => scoreParty(c.w.deps, c.risk, c.supplier, { axes: { legal: 16, financial: 16, project: 16, history: 16, delivery: 16 } })))!.message, /۰ تا ۲۰/, 'a supplier needs capacity and technical');
  await scoreParty(c.w.deps, c.risk, c.supplier, { axes: { legal: 16, financial: 16, technical: 16, history: 16, capacity: 16 } });
  assert.equal((await currentScore(c.w.deps, c.supplier))!.role, 'supplier');
});

test('a project keeps its facts; a unit the builder will not trade cannot go into a deal', async () => {
  const c = await cast();
  const { w } = c;
  assert.match((await caught(() => updateProjectFacts(w.deps, w.admin, c.project, { usageKind: 'castle' as never })))!.message, /کاربری/);
  await updateProjectFacts(w.deps, w.admin, c.project, { usageKind: 'residential', constructionStage: 'skeleton', totalAreaM2: 2400.5, unitCount: 20, unitAreaM2: 120, unitValueRials: 100_000_000_000, tradableNote: 'دو واحد طبقهٔ سوم' });
  const p = await projectDetail(w.deps, w.admin, c.project);
  assert.equal(p.usageKind, 'residential');
  assert.equal(p.totalAreaM2x100, 240050);
  assert.equal(p.declaredUnitCount, 20);
  const id = await barterCase(c);
  await toAgreement(c, id);
  const deal = await createDeal(w.deps, c.broker, id);
  await setAssetTradable(w.deps, w.admin, c.unit, false);
  assert.equal((await projectDetail(w.deps, w.admin, c.project)).floors[0]!.units[0]!.tradable, false);
  assert.match((await caught(() => addLeg(w.deps, c.broker, deal, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp: 5000, valueRials: 50_000_000_000 })))!.message, /تهاتر نمی‌دهد/);
  await setAssetTradable(w.deps, w.admin, c.unit, true);
  await addLeg(w.deps, c.broker, deal, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp: 5000, valueRials: 50_000_000_000 });
});

test('a referrer sees on its portal the parties it introduced and the phase of their requests, nothing more', async () => {
  const c = await cast();
  const { w } = c;
  const agent = await createParty(w.deps, w.admin, { kind: 'person', name: 'مشاور املاک کاج', roles: ['referrer'] });
  await updatePartyProfile(w.deps, w.admin, c.builder, { referrerPartyId: agent });
  await barterCase(c);
  const home = await portalHome(w.deps, await w.portal(agent));
  assert.equal(home.referrals.length, 1);
  assert.equal(home.referrals[0]!.name, 'ساختمان‌سازی نارون');
  assert.equal(home.referrals[0]!.requests[0]!.phase, 'درخواست');
  assert.deepEqual(Object.keys(home.referrals[0]!.requests[0]!).sort(), ['number', 'phase', 'status']);
  assert.equal(home.cases.length, 0, 'the referrer is not a side of the case');
});
