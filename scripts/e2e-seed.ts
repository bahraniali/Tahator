/**
 * Seeds an end-to-end test installation (a temporary folder only): staff with each role, a builder, two suppliers with portal access,
 * a project with units, a goods+services package, an investor, one case waiting in structuring and one case already in execution.
 *
 * Rules: runs only when E2E_SEED=1 and DATA_DIR is inside the system temp folder, so it can never touch a real installation.
 * Never: runs against production data. These records are test fixtures for the browser test, not sample data in the product.
 */
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Db } from '../server/src/db/db.ts';
import { migrate } from '../server/src/db/migrate.ts';
import { deriveKeys, loadOrCreateAppKey } from '../server/src/lib/crypto.ts';
import type { Actor, Deps, StaffRole } from '../server/src/domain/context.ts';
import { bootstrapOrg, createPartyUser, createStaffUser } from '../server/src/domain/auth/auth.ts';
import { ensureDefaultTemplates } from '../server/src/domain/board/templates.ts';
import { ensureContractTemplates, draftContract, signContract } from '../server/src/domain/contracts/contracts.ts';
import { createParty } from '../server/src/domain/parties/parties.ts';
import { createAsset, createProject } from '../server/src/domain/projects/projects.ts';
import { createOffering } from '../server/src/domain/catalog/catalog.ts';
import { advanceStage, getCase, openCase, setTaskState } from '../server/src/domain/board/cases.ts';
import { scoreParty } from '../server/src/domain/qualification/qualification.ts';
import { addGuarantee, addLeg, balanceDeal, committeeDecide, createDeal } from '../server/src/domain/deals/deals.ts';
import { contribute, setLimit } from '../server/src/domain/liquidity/capital.ts';
import { createRequest } from '../server/src/domain/requests/requests.ts';
import { NoNotifier } from '../server/src/worker/notifier.ts';
import '../server/src/domain/register.ts';

const dataDir = process.env.DATA_DIR ?? '';
if (process.env.E2E_SEED !== '1' || !dataDir.startsWith(tmpdir())) {
  console.error('refusing to seed: E2E_SEED=1 and a DATA_DIR inside the temp folder are required');
  process.exit(2);
}
mkdirSync(dataDir, { recursive: true });
const db = new Db(join(dataDir, 'tahator.sqlite'));
migrate(db);
const deps: Deps = { db, keys: deriveKeys(loadOrCreateAppKey(join(dataDir, 'app.key'))), dataDir, clock: () => new Date(), notifier: new NoNotifier() };
const PASS = 'e2e-password-1';
const { orgId, userId } = bootstrapOrg(deps, 'مجموعه آزمون مرورگر', { username: 'admin', displayName: 'مدیر', password: PASS });
ensureDefaultTemplates(deps, orgId);
ensureContractTemplates(deps, orgId);
const admin: Actor = { orgId, userId, kind: 'staff', roles: ['admin'], partyId: null, name: 'مدیر' };
const staff = (username: string, name: string, roles: StaffRole[]): Actor => ({ orgId, userId: createStaffUser(deps, admin, { username, displayName: name, password: PASS, roles }), kind: 'staff', roles, partyId: null, name });
const broker = staff('broker', 'سارا کارگزار', ['broker']);
const risk = staff('risk', 'رضا اعتبارسنج', ['risk']);
const committee = staff('committee', 'کمیته ریسک', ['committee']);
const legal1 = staff('legal1', 'حقوقی یک', ['legal']);
const legal2 = staff('legal2', 'حقوقی دو', ['legal']);
const finance = staff('finance', 'مینا مالی', ['finance']);
staff('inspector', 'ناظر میدانی', ['inspector']);
const admin2 = staff('admin2', 'مدیر دوم', ['admin']);

const B = 1_000_000_000;
const builder = createParty(deps, admin, { kind: 'company', name: 'ساختمان‌سازی نارون', roles: ['builder'], city: 'تهران' });
const supplier = createParty(deps, admin, { kind: 'company', name: 'تأسیسات پارس', roles: ['supplier', 'service_provider'], city: 'تهران' });
const elevator = createParty(deps, admin, { kind: 'company', name: 'آسانسور البرز', roles: ['supplier'], city: 'کرج' });
const investor = createParty(deps, admin, { kind: 'person', name: 'سرمایه‌گذار الف', roles: ['investor'] });
createPartyUser(deps, admin, { partyId: supplier, username: 'supplier', displayName: 'تأسیسات پارس', password: PASS });
createPartyUser(deps, admin, { partyId: builder, username: 'builder', displayName: 'ساختمان‌سازی نارون', password: PASS });
const project = createProject(deps, admin, { name: 'برج نارون', city: 'تهران', builderPartyId: builder, progressPct: 40, plannedDeliveryDay: '2027-12-20' });
const unit7 = createAsset(deps, admin, { projectId: project, ownerPartyId: builder, kind: 'unit_under_construction', title: 'واحد ۷', uniqueId: 'NAR-07', areaM2: 120, floor: 3, baseValueRials: 100 * B });
createAsset(deps, admin, { projectId: project, ownerPartyId: builder, kind: 'unit_under_construction', title: 'واحد ۸', uniqueId: 'NAR-08', areaM2: 95, floor: 4, baseValueRials: 80 * B });
const pkg = createOffering(deps, admin, { supplierPartyId: supplier, category: 'تأسیسات', title: 'موتورخانه و چیلر', kind: 'package', region: 'تهران', lines: [{ lineKind: 'goods', title: 'چیلر و پمپ‌ها', priceRials: 60 * B }, { lineKind: 'service', title: 'نصب و راه‌اندازی', priceRials: 20 * B }] });
createOffering(deps, admin, { supplierPartyId: elevator, category: 'آسانسور', title: 'دو دستگاه آسانسور ۸ نفره', kind: 'goods', barterPriceRials: 40 * B, region: 'کرج' });
for (const p of [builder, supplier, elevator]) scoreParty(deps, risk, p, { axes: { legal: 17, financial: 16, technical: 18, history: 17, project: 16 } });
createRequest(deps, broker, { partyId: elevator, direction: 'offer', category: 'آسانسور', title: 'آسانسور در برابر واحد', estValueRials: 40 * B, region: 'تهران', urgency: 'soon' });
setLimit(deps, finance, 'total', 0, 300 * B);
contribute(deps, finance, investor, 120 * B, 'قرارداد خصوصی شماره ۱');

function finish(caseId: number) {
  for (const t of getCase(deps, admin, caseId).tasks) {
    if (t.state === 'done' || t.state === 'skipped' || !t.mandatory) continue;
    if (t.needsReview) { if (t.state !== 'review') setTaskState(deps, admin, t.id, 'review'); setTaskState(deps, admin2, t.id, 'done'); }
    else setTaskState(deps, admin, t.id, 'done');
  }
  return advanceStage(deps, broker, caseId);
}

// a case in execution: the HVAC package for unit 7 (the supplier pays the difference in cash)
const live = openCase(deps, broker, { kind: 'barter', title: 'موتورخانه برج نارون در برابر واحد ۷', barterType: 'package', parties: [{ partyId: builder, side: 'builder' }, { partyId: supplier, side: 'supplier' }] });
finish(live); finish(live);
const deal = createDeal(deps, broker, live);
addLeg(deps, broker, deal, { fromPartyId: supplier, toPartyId: builder, offeringId: pkg, dueDay: '2026-12-25' });
addLeg(deps, broker, deal, { fromPartyId: builder, toPartyId: supplier, kind: 'asset_share', assetId: unit7, shareBp: 10000, valueRials: 100 * B, dueDay: '2027-12-20' });
balanceDeal(deps, broker, deal);
finish(live);
committeeDecide(deps, committee, deal, { decision: 'approve' });
finish(live);
signContract(deps, legal2, draftContract(deps, legal1, deal));
addGuarantee(deps, finance, deal, { partyId: supplier, kind: 'cheque', amountRials: 30 * B, reference: 'چک ۱۲۳۴' });
finish(live);

// a case waiting in structuring: elevators for 40 % of unit 8, deal not built yet
const waiting = openCase(deps, broker, { kind: 'barter', title: 'آسانسور در برابر سهم واحد ۸', barterType: 'simple', parties: [{ partyId: builder, side: 'builder' }, { partyId: elevator, side: 'supplier' }] });
finish(waiting); finish(waiting);

console.log(JSON.stringify({ live, waiting, password: 'set' }));
db.close();
