/**
 * Seeds an end-to-end test installation (a temporary folder only): staff with each role, a builder, two suppliers with portal access,
 * a project with units, a goods+services package, an investor, one case waiting in structuring and one case already in execution.
 *
 * Rules: runs only when E2E_SEED=1, DATA_DIR is inside the system temp folder and the database name ends in «_e2e»; the database is
 * dropped and created again, so it can never touch a real installation.
 * Never: runs against production data. These records are test fixtures for the browser test, not sample data in the product.
 */
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mysql from 'mysql2/promise';
import { Db, dbConfigFromEnv, poolOptions } from '../server/src/db/db.ts';
import { migrate } from '../server/src/db/migrate.ts';
import { deriveKeys, loadOrCreateAppKey } from '../server/src/lib/crypto.ts';
import { today, type Actor, type Deps, type StaffRole } from '../server/src/domain/context.ts';
import { storeDocument } from '../server/src/domain/documents/documents.ts';
import { bootstrapCompany, createPartyUser, createStaffUser } from '../server/src/domain/auth/auth.ts';
import { ensureDefaultTemplates } from '../server/src/domain/board/templates.ts';
import { ensureContractTemplates, draftContract, signContract } from '../server/src/domain/contracts/contracts.ts';
import { createParty } from '../server/src/domain/parties/parties.ts';
import { createAsset, createProject } from '../server/src/domain/projects/projects.ts';
import { createOffering } from '../server/src/domain/catalog/catalog.ts';
import { setPrice } from '../server/src/domain/catalog/prices.ts';
import { advanceStage, getCase, openCase, setTaskState } from '../server/src/domain/board/cases.ts';
import { scoreParty } from '../server/src/domain/qualification/qualification.ts';
import { addGuarantee, addLeg, balanceDeal, committeeDecide, createDeal } from '../server/src/domain/deals/deals.ts';
import { contribute, setLimit } from '../server/src/domain/liquidity/capital.ts';
import { createRequest } from '../server/src/domain/requests/requests.ts';
import { NoNotifier } from '../server/src/worker/notifier.ts';
import { draftMandate, signMandate, valueProperty } from '../server/src/domain/deals/mandates.ts';
import '../server/src/domain/register.ts';

const dataDir = process.env.DATA_DIR ?? '';
const config = dbConfigFromEnv();
if (process.env.E2E_SEED !== '1' || !dataDir.startsWith(tmpdir()) || !/^[a-z0-9_]+_e2e$/.test(config.database)) {
  console.error('refusing to seed: E2E_SEED=1, a DATA_DIR inside the temp folder and a database name ending in _e2e are required');
  process.exit(2);
}
mkdirSync(dataDir, { recursive: true });
const admin0 = await mysql.createConnection(poolOptions({ ...config, database: '' }) as mysql.ConnectionOptions);
await admin0.query(`DROP DATABASE IF EXISTS \`${config.database}\``);
await admin0.query(`CREATE DATABASE \`${config.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
await admin0.end();
await migrate(config);
const db = new Db(config);
const deps: Deps = { db, keys: deriveKeys(loadOrCreateAppKey(join(dataDir, 'app.key'))), dataDir, clock: () => new Date(), notifier: new NoNotifier() };
const PASS = 'e2e-password-1';
const { userId } = await bootstrapCompany(deps, 'مجموعه آزمون مرورگر', { username: 'admin', displayName: 'مدیر', password: PASS });
await ensureDefaultTemplates(deps);
await ensureContractTemplates(deps);
const admin: Actor = { userId, kind: 'staff', roles: ['admin'], partyId: null, name: 'مدیر' };
const staff = async (username: string, name: string, roles: StaffRole[]): Promise<Actor> => ({ userId: await createStaffUser(deps, admin, { username, displayName: name, password: PASS, roles }), kind: 'staff', roles, partyId: null, name });
const broker = await staff('broker', 'سارا کارشناس', ['broker']);
await staff('intake', 'نگار پذیرش', ['intake']);
const risk = await staff('risk', 'رضا اعتبارسنج', ['risk']);
const appraiser = await staff('appraiser', 'کیان ارزیاب', ['appraiser']);
const committee = await staff('committee', 'کمیته ریسک', ['committee']);
const legal1 = await staff('legal1', 'حقوقی یک', ['legal']);
const legal2 = await staff('legal2', 'حقوقی دو', ['legal']);
const finance = await staff('finance', 'مینا مالی', ['finance']);
await staff('inspector', 'ناظر میدانی', ['inspector']);
const admin2 = await staff('admin2', 'مدیر دوم', ['admin']);

const B = 1_000_000_000;
const builder = await createParty(deps, admin, { kind: 'company', name: 'ساختمان‌سازی نارون', roles: ['builder'], city: 'تهران' });
const supplier = await createParty(deps, admin, { kind: 'company', name: 'تأسیسات پارس', roles: ['supplier', 'service_provider'], city: 'تهران' });
const elevator = await createParty(deps, admin, { kind: 'company', name: 'آسانسور البرز', roles: ['supplier'], city: 'کرج' });
const investor = await createParty(deps, admin, { kind: 'person', name: 'سرمایه‌گذار الف', roles: ['investor'] });
await createPartyUser(deps, admin, { partyId: supplier, username: 'supplier', displayName: 'تأسیسات پارس', password: PASS });
await createPartyUser(deps, admin, { partyId: builder, username: 'builder', displayName: 'ساختمان‌سازی نارون', password: PASS });
const project = await createProject(deps, admin, { name: 'برج نارون', city: 'تهران', builderPartyId: builder, progressPct: 40, plannedDeliveryDay: '2027-12-20' });
const unit7 = await createAsset(deps, admin, { projectId: project, ownerPartyId: builder, kind: 'unit_under_construction', title: 'واحد ۷', uniqueId: 'NAR-07', areaM2: 120, floor: 3, baseValueRials: 100 * B });
await createAsset(deps, admin, { projectId: project, ownerPartyId: builder, kind: 'unit_under_construction', title: 'واحد ۸', uniqueId: 'NAR-08', areaM2: 95, floor: 4, baseValueRials: 80 * B });
const pkg = await createOffering(deps, admin, { supplierPartyId: supplier, category: 'تأسیسات مکانیکی', title: 'موتورخانه و چیلر', kind: 'package', region: 'تهران', lines: [{ lineKind: 'goods', title: 'چیلر و پمپ‌ها', priceRials: 60 * B }, { lineKind: 'service', title: 'نصب و راه‌اندازی', priceRials: 20 * B }] });
const lifts = await createOffering(deps, admin, { supplierPartyId: elevator, category: 'آسانسور', title: 'دو دستگاه آسانسور ۸ نفره', kind: 'goods', barterPriceRials: 40 * B, region: 'کرج' });
// finance's price list (0.3): the quote menu takes these prices
await setPrice(deps, admin, pkg, { cashPriceRials: 75 * B, barterPriceRials: 80 * B, maxDiscountBp: 300, validFrom: '2026-01-01' });
await setPrice(deps, admin, lifts, { barterPriceRials: 40 * B, maxDiscountBp: 500, validFrom: '2026-01-01' });
for (const p of [builder, supplier, elevator]) await scoreParty(deps, risk, p, { axes: { legal: 17, financial: 16, technical: 18, history: 17, project: 16, delivery: 17, capacity: 18 } });
await createRequest(deps, broker, { partyId: elevator, direction: 'offer', category: 'آسانسور', title: 'آسانسور در برابر واحد', estValueRials: 40 * B, region: 'تهران', urgency: 'soon' });
await setLimit(deps, finance, 'total', 0, 300 * B);
await contribute(deps, finance, investor, 120 * B, 'قرارداد خصوصی شماره ۱');

async function finish(caseId: number) {
  const note = 'انجام شد طبق روال';
  for (const t of (await getCase(deps, admin, caseId)).tasks) {
    if (t.state === 'done' || t.state === 'skipped' || !t.mandatory || t.auto) continue;
    if (t.needsReview) { if (t.state !== 'review') await setTaskState(deps, admin, t.id, 'review', { note }); await setTaskState(deps, admin2, t.id, 'done'); }
    else await setTaskState(deps, admin, t.id, 'done', { note });
  }
  return await advanceStage(deps, broker, caseId);
}
// 0.4 phase 4: the project's valuation (valid a year) covers its units; each barter request has its builder's signed brokerage contract
await valueProperty(deps, appraiser, { subjectType: 'project', subjectId: project, valueRials: 2000 * B, validUntil: '2099-03-20' });
const sealed = async (caseId: number) => { await draftMandate(deps, broker, caseId, { feeBp: 300, scope: 'تأمین کالا و خدمات در برابر واحد' }); await signMandate(deps, legal1, caseId, {
  documentId: await storeDocument(deps, legal1, { type: 'case', id: caseId }, { name: 'قرارداد کارگزاری.pdf', kind: 'contract', data: Buffer.from('%PDF-1.4 signed mandate') }), signedOn: today(deps),
}); };
const request = (need: string) => ({ projectId: project, experts: [broker.userId], needs: [{ title: need, mode: 'barter' as const, against: 'own_property' as const }] });

// a case in execution: the HVAC package for unit 7 (the supplier pays the difference in cash)
const live = await openCase(deps, broker, { kind: 'barter', title: 'موتورخانه برج نارون در برابر واحد ۷', barterType: 'package', parties: [{ partyId: builder, side: 'builder' }, { partyId: supplier, side: 'supplier' }], ...request('موتورخانه و چیلر') });
await sealed(live);
await finish(live); await finish(live);
const deal = await createDeal(deps, broker, live);
await addLeg(deps, broker, deal, { fromPartyId: supplier, toPartyId: builder, offeringId: pkg, dueDay: '2026-12-25' });
await addLeg(deps, broker, deal, { fromPartyId: builder, toPartyId: supplier, kind: 'asset_share', assetId: unit7, shareBp: 10000, valueRials: 100 * B, dueDay: '2027-12-20' });
await balanceDeal(deps, broker, deal);
await finish(live);
await committeeDecide(deps, committee, deal, { decision: 'approve' });
await finish(live);
await signContract(deps, legal2, await draftContract(deps, legal1, deal));
await addGuarantee(deps, finance, deal, { partyId: supplier, kind: 'cheque', amountRials: 30 * B, reference: 'چک ۱۲۳۴' });
await finish(live);

// a case waiting in the agreement phase (structuring): elevators for 40 % of unit 8, deal not built yet
const waiting = await openCase(deps, broker, { kind: 'barter', title: 'آسانسور در برابر سهم واحد ۸', barterType: 'simple', parties: [{ partyId: builder, side: 'builder' }, { partyId: elevator, side: 'supplier' }], ...request('دو دستگاه آسانسور') });
await sealed(waiting);
await finish(waiting); await finish(waiting);

// 0.4 phase 3: a request in assessment whose need card is ready for a request for quotes
const assessing = await openCase(deps, broker, { kind: 'barter', title: 'نمای برج نارون', parties: [{ partyId: builder, side: 'builder' }], ...request('نمای کامپوزیت ۶۰۰ متر') });
await finish(assessing);

console.log(JSON.stringify({ live, waiting, assessing, password: 'set' }));
await db.close();
