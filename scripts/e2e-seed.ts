/**
 * Seeds an end-to-end test installation (a temporary folder only): staff with each role, two builders and a supplier with portal access,
 * a project with units, a goods+services package, an investor, one agreement in its terms stage and one already in execution, both made
 * the way staff make them: a need, a supplier's offer, the builder's «پسندید», then the agreement (decision 0037).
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
import { setPartyScope } from '../server/src/domain/parties/scope.ts';
import { setPrice } from '../server/src/domain/catalog/prices.ts';
import { approveTerms } from '../server/src/domain/deals/approval.ts';
import { scoreParty } from '../server/src/domain/qualification/qualification.ts';
import { addGuarantee, addLeg, balanceDeal, dealOfCase } from '../server/src/domain/deals/deals.ts';
import { contribute, setLimit } from '../server/src/domain/liquidity/capital.ts';
import { createRequest } from '../server/src/domain/requests/requests.ts';
import { NoNotifier } from '../server/src/worker/notifier.ts';
import { draftMandate, signMandate, valueProperty } from '../server/src/domain/deals/mandates.ts';
import { createNeed, recordOffer, respondToOffer } from '../server/src/domain/work/needs.ts';
import { createAgreement } from '../server/src/domain/work/agreements.ts';
import { FEATURES, setFeatures } from '../server/src/domain/system/features.ts';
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
// the same fixed day as the server under test (scripts/e2e.mjs sets E2E_NOW and E2E_START)
const e2eShift = process.env.E2E_NOW ? Date.parse(process.env.E2E_NOW) - Number(process.env.E2E_START) : 0;
const deps: Deps = { db, keys: deriveKeys(loadOrCreateAppKey(join(dataDir, 'app.key'))), dataDir, clock: () => new Date(Date.now() + (e2eShift || 0)), notifier: new NoNotifier() };
const PASS = 'e2e-password-1';
const { userId } = await bootstrapCompany(deps, 'مجموعه آزمون مرورگر', { username: 'admin', displayName: 'مدیر', password: PASS });
await ensureDefaultTemplates(deps);
await ensureContractTemplates(deps);
const admin: Actor = { userId, kind: 'staff', roles: ['admin'], partyId: null, name: 'مدیر' };
// the browser test walks the optional parts too (they are off in a new installation)
await setFeatures(deps, admin, [...FEATURES]);
const staff = async (username: string, name: string, roles: StaffRole[]): Promise<Actor> => ({ userId: await createStaffUser(deps, admin, { username, displayName: name, password: PASS, roles }), kind: 'staff', roles, partyId: null, name });
const broker = await staff('broker', 'سارا کارشناس', ['broker']);
await staff('intake', 'نگار پذیرش', ['intake']);
const risk = await staff('risk', 'رضا اعتبارسنج', ['risk']);
const appraiser = await staff('appraiser', 'کیان ارزیاب', ['appraiser']);
await staff('committee', 'کمیته ریسک', ['committee']);
const legal1 = await staff('legal1', 'حقوقی یک', ['legal']);
const legal2 = await staff('legal2', 'حقوقی دو', ['legal']);
const finance = await staff('finance', 'مینا مالی', ['finance']);
await staff('inspector', 'ناظر میدانی', ['inspector']);
await staff('admin2', 'مدیر دوم', ['admin']);

const B = 1_000_000_000;
const builder = await createParty(deps, admin, { kind: 'company', name: 'ساختمان‌سازی نارون', roles: ['builder'], city: 'تهران' });
const supplier = await createParty(deps, admin, { kind: 'company', name: 'تأسیسات پارس', roles: ['supplier', 'service_provider'], city: 'تهران' });
const elevator = await createParty(deps, admin, { kind: 'company', name: 'آسانسور البرز', roles: ['supplier'], city: 'کرج' });
const builder2 = await createParty(deps, admin, { kind: 'company', name: 'ساختمان‌سازی سپیدار', roles: ['builder'], city: 'تهران' });
const investor = await createParty(deps, admin, { kind: 'person', name: 'سرمایه‌گذار الف', roles: ['investor'] });
await createPartyUser(deps, admin, { partyId: supplier, username: 'supplier', displayName: 'تأسیسات پارس', password: PASS });
await createPartyUser(deps, admin, { partyId: builder, username: 'builder', displayName: 'ساختمان‌سازی نارون', password: PASS });
await createPartyUser(deps, admin, { partyId: builder2, username: 'builder2', displayName: 'ساختمان‌سازی سپیدار', password: PASS });
const project = await createProject(deps, admin, { name: 'برج نارون', city: 'تهران', builderPartyId: builder, progressPct: 40, plannedDeliveryDay: '2027-12-20' });
const unit7 = await createAsset(deps, admin, { projectId: project, ownerPartyId: builder, kind: 'unit_under_construction', title: 'واحد ۷', uniqueId: 'NAR-07', areaM2: 120, floor: 3, baseValueRials: 100 * B });
await createAsset(deps, admin, { projectId: project, ownerPartyId: builder, kind: 'unit_under_construction', title: 'واحد ۸', uniqueId: 'NAR-08', areaM2: 95, floor: 4, baseValueRials: 80 * B });
const pkg = await createOffering(deps, admin, { supplierPartyId: supplier, category: 'تأسیسات مکانیکی', title: 'موتورخانه و چیلر', kind: 'package', region: 'تهران', lines: [{ lineKind: 'goods', title: 'چیلر و پمپ‌ها', priceRials: 60 * B }, { lineKind: 'service', title: 'نصب و راه‌اندازی', priceRials: 20 * B }] });
const lifts = await createOffering(deps, admin, { supplierPartyId: elevator, category: 'آسانسور', title: 'دو دستگاه آسانسور ۸ نفره', kind: 'goods', barterPriceRials: 40 * B, region: 'کرج' });
// the supplier's activity scope (0039): mechanical plant rooms in Tehran, so «whom to ask» suggests it for such a need
await setPartyScope(deps, admin, supplier, { categoryIds: [40], regions: ['تهران'] }); // تأسیسات مکانیکی › موتورخانه (migration 0008)
// finance's price list (0.3): the quote menu takes these prices
await setPrice(deps, admin, pkg, { cashPriceRials: 75 * B, barterPriceRials: 80 * B, maxDiscountBp: 300, validFrom: '2026-01-01' });
await setPrice(deps, admin, lifts, { barterPriceRials: 40 * B, maxDiscountBp: 500, validFrom: '2026-01-01' });
for (const p of [builder, builder2, supplier, elevator]) await scoreParty(deps, risk, p, { axes: { legal: 17, financial: 16, technical: 18, history: 17, project: 16, delivery: 17, capacity: 18 } });
await createRequest(deps, broker, { partyId: elevator, direction: 'offer', category: 'آسانسور', title: 'آسانسور در برابر واحد', estValueRials: 40 * B, region: 'تهران', urgency: 'soon' });
await setLimit(deps, finance, 'total', 0, 300 * B);
await contribute(deps, finance, investor, 120 * B, 'قرارداد خصوصی شماره ۱');

// the project's valuation covers its units; both sides of the live agreement have signed brokerage contracts
await valueProperty(deps, appraiser, { subjectType: 'project', subjectId: project, valueRials: 2000 * B });
const sealed = async (partyId: number, side: 'builder' | 'supplier') => {
  await draftMandate(deps, broker, partyId, { side, feeBp: 300, scope: 'تأمین کالا و خدمات در برابر واحد' });
  await signMandate(deps, legal1, partyId, {
    documentId: await storeDocument(deps, legal1, { type: 'party', id: partyId }, { name: 'قرارداد کارگزاری.pdf', kind: 'contract', data: Buffer.from('%PDF-1.4 signed mandate') }), signedOn: today(deps),
  });
};
/** A need of the builder, the supplier's offer recorded by phone, the builder's «پسندید», and the agreement made from it. */
const agreement = async (title: string, supplierPartyId: number, goodsRials: number, servicesRials: number, deliveryDays: number) => {
  const needId = await createNeed(deps, broker, { builderPartyId: builder, projectId: project, title });
  const offerId = await recordOffer(deps, broker, needId, { supplierPartyId, goodsRials, servicesRials, propertyBp: 10000, deliveryDays, source: 'phone' });
  await respondToOffer(deps, broker, offerId, 'liked', 'تلفنی پسندید');
  const id = await createAgreement(deps, broker, { offerIds: [offerId] });
  return { id, dealId: (await dealOfCase(deps, id))!.id };
};

// an agreement in execution: the HVAC package for unit 7 (the supplier pays the difference in cash)
await sealed(builder, 'builder');
await sealed(supplier, 'supplier');
const live = await agreement('موتورخانه برج نارون', supplier, 60 * B, 20 * B, 20);
await addLeg(deps, broker, live.dealId, { fromPartyId: builder, toPartyId: supplier, kind: 'asset_share', assetId: unit7, shareBp: 10000, valueRials: 100 * B, dueDay: '2027-12-20' });
await balanceDeal(deps, broker, live.dealId);
await approveTerms(deps, appraiser, live.id); // the pricing expert approves the amount and terms → contract (0041)
await addGuarantee(deps, finance, live.dealId, { partyId: supplier, kind: 'cheque', amountRials: 30 * B, reference: 'چک ۱۲۳۴' });
await signContract(deps, legal2, await draftContract(deps, legal1, live.dealId)); // → execution

// an agreement in its terms stage: elevators for a share of unit 8, the share leg not added yet
const waiting = await agreement('آسانسور در برابر سهم واحد ۸', elevator, 40 * B, 0, 60);

console.log(JSON.stringify({ live: live.id, waiting: waiting.id, password: 'set' }));
await db.close();
