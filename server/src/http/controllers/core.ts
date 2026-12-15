/**
 * Routes for sign-in, users, parties, projects, assets, catalog, requests, needs and offers, agreements, the «کارهای من» list, documents and notifications.
 *
 * Rules: each handler reads input, calls one domain function with ctx.actor, and shapes the answer.
 * Never: filters private data here instead of in the domain.
 */
import { on, b, idParam, SESSION_COOKIE, type Ctx } from '../router.ts';
import { changeOwnPassword, createPartyUser, createStaffUser, listUsers, login, logout, setRoles, setUserActive, setUserPassword, type LoginResult } from '../../domain/auth/auth.ts';
import { addContact, createParty, listParties, removeContact, revealSealed, updatePartyProfile, type PartyRole, type ProfileInput } from '../../domain/parties/parties.ts';
import { addUnits, createAsset, createProject, createProjectWithUnits, listAssets, listProjects, projectDetail, setAmenities, setAssetTradable, setProgress, updateProjectFacts, type AssetKind, type ConstructionStage, type ProjectFacts, type ProjectPrices, type UnitInput, type UsageKind } from '../../domain/projects/projects.ts';
import { createOffering, listOfferings, setOfferingActive, type OfferingLineInput } from '../../domain/catalog/catalog.ts';
import { setAssetPrice } from '../../domain/projects/assetPrices.ts';
import { addAssetType, addAssetTypeAttr, listAssetTypes, setAssetAttrActive, setAssetTypeActive, type AssetFamily, type AttrKind, type Valuation } from '../../domain/projects/assetTypes.ts';
import { addCategory, listCategories, setCategoryActive, setCategoryUnits, type CategoryKind } from '../../domain/catalog/categories.ts';
import { deleteAgreement, deleteNeed } from '../../domain/work/deletion.ts';
import { setPartyScope } from '../../domain/parties/scope.ts';
import { createRequestWithItems, dropRequest, listRequests, type Direction, type RequestInput } from '../../domain/requests/requests.ts';
import { advanceStage, exitCase, moveBack, setHold } from '../../domain/board/cases.ts';
import { askForOffers, createNeed, listNeeds, needDetail, recordOffer, respondToOffer, reviewOfferPrice, sendOffersToBuilder, setAccountOwner, setNeedDropped, takeRequest, updateNeed, withdrawOffer, type NeedInput, type NeedMode, type OfferInput, type OfferSource } from '../../domain/work/needs.ts';
import { agreementDetail, createAgreement, linkAgreements, listAgreements } from '../../domain/work/agreements.ts';
import { approvePurchase, approveTerms } from '../../domain/deals/approval.ts';
import { todayInbox } from '../../domain/board/inbox.ts';
import { removeDocument, restoreDocument } from '../../domain/documents/removal.ts';
import { documentMeta, listDocuments, MAX_FILE_BYTES, OWNER_TYPES, readDocument, storeDocument, type OwnerType } from '../../domain/documents/documents.ts';
import { assertOwnerAccess } from '../../domain/documents/access.ts';
import { partyProfile } from '../../domain/qualification/qualification.ts';
import { ALL_PERMISSIONS, can, type StaffRole } from '../../domain/context.ts';
import { resetRole, rolesOverview, saveRole, setRoleActive } from '../../domain/auth/roles.ts';
import { DomainError } from '../../lib/errors.ts';
import { log } from '../../lib/log.ts';
import { navCounts } from '../../domain/board/navCounts.ts';
import { listNotifications, markRead } from '../../domain/notifications/notifications.ts';
import { baleStatus, startLink, unlink } from '../../domain/notifications/bale.ts';
import { addCheck, assignablePeople, createTodo, listTodos, setCheck, setTodoState, updateTodo, type LinkType, type Recur, type TodoInput, type TodoView } from '../../domain/tasks/todos.ts';

const secure = () => process.env.COOKIE_SECURE !== '0' && process.env.NODE_ENV === 'production';

export function sessionCookie(token: string, maxAgeSec: number): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure() ? '; Secure' : ''}`;
}

export function me(ctx: Ctx, csrf?: string) {
  const a = ctx.actor;
  return {
    userId: a.userId, name: a.name, kind: a.kind, roles: a.roles, roleNames: a.roleNames ?? [], partyId: a.partyId, csrf,
    permissions: a.kind === 'staff' ? ALL_PERMISSIONS.filter((p) => can(a, p)) : [],
    features: a.features ?? [],
    partyRoles: a.partyRoles ?? [],
  };
}

on('auth.login', { kind: 'public' }, async (ctx) => {
  let r: LoginResult;
  try {
    r = (await login(ctx.deps, b.str(ctx, 'username'), b.str(ctx, 'password')));
  } catch (e) {
    log('info', 'login_failed');
    throw e;
  }
  ctx.setCookie(sessionCookie(r.token, 14 * 86400));
  return { ok: true, csrf: r.csrf };
}, { idempotent: false });

on('account.password', { kind: 'auth' }, async (ctx) => {
  const raw = /tahator_session=([^;]+)/.exec(String(ctx.req.headers.cookie ?? ''))?.[1];
  await changeOwnPassword(ctx.deps, ctx.actor, b.str(ctx, 'current'), b.str(ctx, 'next'), raw ? decodeURIComponent(raw) : undefined);
  return { ok: true };
});

on('auth.logout', { kind: 'auth' }, async (ctx) => {
  const raw = /tahator_session=([^;]+)/.exec(String(ctx.req.headers.cookie ?? ''))?.[1];
  await logout(ctx.deps, raw ? decodeURIComponent(raw) : undefined);
  ctx.setCookie(sessionCookie('', 0));
  return { ok: true };
}, { idempotent: false });

on('auth.me', { kind: 'auth' }, async (ctx) => {
  return me(ctx, ctx.csrf);
});

on('users.list', { kind: 'staff', perm: 'users.manage' }, async (ctx) => await listUsers(ctx.deps, ctx.actor));
on('users.create', { kind: 'staff', perm: 'users.manage' }, async (ctx) => ({ id: await createStaffUser(ctx.deps, ctx.actor, { username: b.str(ctx, 'username'), displayName: b.str(ctx, 'displayName'), password: b.str(ctx, 'password'), roles: b.arr<StaffRole>(ctx, 'roles') }) }));
on('users.roles', { kind: 'staff', perm: 'users.manage' }, async (ctx) => { await setRoles(ctx.deps, ctx.actor, idParam(ctx), b.arr<StaffRole>(ctx, 'roles')); return { ok: true }; });
on('users.active', { kind: 'staff', perm: 'users.manage' }, async (ctx) => { await setUserActive(ctx.deps, ctx.actor, idParam(ctx), b.bool(ctx, 'active')); return { ok: true }; });
on('users.password', { kind: 'staff', perm: 'users.manage' }, async (ctx) => { await setUserPassword(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'password')); return { ok: true }; });
on('roles.show', { kind: 'staff', perm: 'users.manage' }, async (ctx) => await rolesOverview(ctx.deps, ctx.actor));
on('roles.create', { kind: 'staff', perm: 'users.manage' }, async (ctx) => ({ key: await saveRole(ctx.deps, ctx.actor, null, { name: b.str(ctx, 'name'), permissions: b.arr<string>(ctx, 'permissions'), baseRole: b.optStr(ctx, 'baseRole') ?? null }) }));
on('roles.save', { kind: 'staff', perm: 'users.manage' }, async (ctx) => ({ key: await saveRole(ctx.deps, ctx.actor, ctx.params.key ?? '', { name: b.optStr(ctx, 'name'), permissions: b.arr<string>(ctx, 'permissions'), baseRole: b.optStr(ctx, 'baseRole') ?? null }) }));
on('roles.reset', { kind: 'staff', perm: 'users.manage' }, async (ctx) => { await resetRole(ctx.deps, ctx.actor, ctx.params.key ?? ''); return { ok: true }; });
on('roles.active', { kind: 'staff', perm: 'users.manage' }, async (ctx) => { await setRoleActive(ctx.deps, ctx.actor, ctx.params.key ?? '', b.bool(ctx, 'active')); return { ok: true }; });

on('parties.list', { kind: 'staff', perm: 'parties.read' }, async (ctx) => await listParties(ctx.deps, ctx.actor, { role: ctx.query.get('role') ?? undefined, q: ctx.query.get('q') ?? undefined }));
on('parties.create', { kind: 'staff', perm: 'parties.write' }, async (ctx) => ({
  id: await createParty(ctx.deps, ctx.actor, {
        kind: b.str(ctx, 'kind') === 'person' ? 'person' : 'company', name: b.str(ctx, 'name'), nationalId: b.optStr(ctx, 'nationalId'), phone: b.optStr(ctx, 'phone'),
        bankAccount: b.optStr(ctx, 'bankAccount'), roles: b.arr<PartyRole>(ctx, 'roles'), ...profileOf(ctx),
      }),
}));
function profileOf(ctx: Ctx): ProfileInput {
  return { phone: b.optStr(ctx, 'phone'), city: b.optStr(ctx, 'city'), province: b.optStr(ctx, 'province'), notes: b.optStr(ctx, 'notes'), address: b.optStr(ctx, 'address'), managerName: b.optStr(ctx, 'managerName'),
    managerPhone: b.optStr(ctx, 'managerPhone'), activity: b.optStr(ctx, 'activity'), referrerPartyId: b.optNum(ctx, 'referrerPartyId') ?? null, commissionBp: b.optNum(ctx, 'commissionBp') ?? null };
}
on('parties.profile', { kind: 'staff', perm: 'parties.write' }, async (ctx) => { await updatePartyProfile(ctx.deps, ctx.actor, idParam(ctx), profileOf(ctx)); return { ok: true }; });
on('parties.contactAdd', { kind: 'staff', perm: 'parties.write' }, async (ctx) => ({ id: await addContact(ctx.deps, ctx.actor, idParam(ctx), { name: b.str(ctx, 'name'), job: b.optStr(ctx, 'job'), phone: b.optStr(ctx, 'phone') }) }));
on('parties.contactRemove', { kind: 'staff', perm: 'parties.write' }, async (ctx) => { await removeContact(ctx.deps, ctx.actor, idParam(ctx)); return { ok: true }; });
on('parties.show', { kind: 'staff', perm: 'parties.read' }, async (ctx) => await partyProfile(ctx.deps, ctx.actor, idParam(ctx)));
on('parties.reveal', { kind: 'staff', perm: 'sealed.read' }, async (ctx) => ({ value: await revealSealed(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'field') === 'bankAccount' ? 'bankAccount' : 'nationalId') }), { idempotent: false });
on('parties.portalUser', { kind: 'staff', perm: 'parties.write' }, async (ctx) => ({ id: await createPartyUser(ctx.deps, ctx.actor, { partyId: idParam(ctx), username: b.str(ctx, 'username'), displayName: b.str(ctx, 'displayName'), password: b.str(ctx, 'password') }) }));

on('projects.list', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await listProjects(ctx.deps, ctx.actor));
/** The party a portal user writes for is always its own; staff name it in the body (decision 0048: builders add their projects). */
const ownOr = (ctx: Ctx, key: string): number => (ctx.actor.kind === 'party' ? ctx.actor.partyId ?? 0 : b.num(ctx, key));
const placeOf = (ctx: Ctx) => ({ city: b.optStr(ctx, 'city'), province: b.optStr(ctx, 'province'), lat: b.optNum(ctx, 'lat') ?? null, lng: b.optNum(ctx, 'lng') ?? null });
on('projects.create', { kind: 'auth' }, async (ctx) => ({
  id: await createProject(ctx.deps, ctx.actor, { name: b.str(ctx, 'name'), ...placeOf(ctx), address: b.optStr(ctx, 'address'), permitNo: b.optStr(ctx, 'permitNo'), builderPartyId: ownOr(ctx, 'builderPartyId'), landownerPartyId: b.optNum(ctx, 'landownerPartyId'), progressPct: b.optNum(ctx, 'progressPct'), supervisor: b.optStr(ctx, 'supervisor'), plannedDeliveryDay: b.optStr(ctx, 'plannedDeliveryDay'), ...factsOf(ctx) }),
}));
function factsOf(ctx: Ctx): ProjectFacts {
  return { usageKind: (b.optStr(ctx, 'usageKind') as UsageKind | undefined) ?? null, constructionStage: (b.optStr(ctx, 'constructionStage') as ConstructionStage | undefined) ?? null,
    totalAreaM2: b.optNum(ctx, 'totalAreaM2') ?? null, unitCount: b.optNum(ctx, 'unitCount') ?? null, unitAreaM2: b.optNum(ctx, 'unitAreaM2') ?? null,
    unitValueRials: b.optNum(ctx, 'unitValueRials') ?? null, tradableNote: b.optStr(ctx, 'tradableNote') ?? null };
}
on('projects.facts', { kind: 'staff', perm: 'projects.write' }, async (ctx) => { await updateProjectFacts(ctx.deps, ctx.actor, idParam(ctx), factsOf(ctx)); return { ok: true }; });
on('assets.tradable', { kind: 'staff', perm: 'projects.write' }, async (ctx) => { await setAssetTradable(ctx.deps, ctx.actor, idParam(ctx), b.bool(ctx, 'tradable')); return { ok: true }; });
const unitsOf = (ctx: Ctx): UnitInput[] => b.arr<Record<string, unknown>>(ctx, 'units').map((u) => ({
  floor: Number(u.floor), title: String(u.title ?? ''), areaM2: u.areaM2 == null || u.areaM2 === '' ? undefined : Number(u.areaM2),
  baseValueRials: Number(u.baseValueRials ?? 0), ownerPartyId: u.ownerPartyId ? Number(u.ownerPartyId) : undefined, uniqueId: u.uniqueId ? String(u.uniqueId) : undefined,
  parkingCount: u.parkingCount == null ? undefined : Number(u.parkingCount), storageCount: u.storageCount == null ? undefined : Number(u.storageCount),
  parkingPriceRials: u.parkingPriceRials == null ? undefined : Number(u.parkingPriceRials), storagePriceRials: u.storagePriceRials == null ? undefined : Number(u.storagePriceRials),
}));
const pricesOf = (ctx: Ctx): ProjectPrices => ({ priceM2Rials: b.optNum(ctx, 'priceM2Rials') ?? null, parkingPriceRials: b.optNum(ctx, 'parkingPriceRials') ?? null, storagePriceRials: b.optNum(ctx, 'storagePriceRials') ?? null });
const amenitiesOf = (ctx: Ctx): string[] => b.arr(ctx, 'amenities').map((x) => String(x));
on('projects.show', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await projectDetail(ctx.deps, ctx.actor, idParam(ctx)));
on('projects.wizard', { kind: 'auth' }, async (ctx) => ({
  id: await createProjectWithUnits(ctx.deps, ctx.actor, { name: b.str(ctx, 'name'), ...placeOf(ctx), address: b.optStr(ctx, 'address'), permitNo: b.optStr(ctx, 'permitNo'), builderPartyId: ownOr(ctx, 'builderPartyId'), landownerPartyId: b.optNum(ctx, 'landownerPartyId'), progressPct: b.optNum(ctx, 'progressPct'), supervisor: b.optStr(ctx, 'supervisor'), plannedDeliveryDay: b.optStr(ctx, 'plannedDeliveryDay'), ...factsOf(ctx), ...pricesOf(ctx), units: unitsOf(ctx), amenities: amenitiesOf(ctx) }),
}));
on('projects.amenities', { kind: 'staff', perm: 'projects.write' }, async (ctx) => { await setAmenities(ctx.deps, ctx.actor, idParam(ctx), amenitiesOf(ctx)); return { ok: true }; });
on('projects.units', { kind: 'staff', perm: 'projects.write' }, async (ctx) => ({ ids: await addUnits(ctx.deps, ctx.actor, idParam(ctx), unitsOf(ctx)) }));
on('projects.progress', { kind: 'staff', perm: 'projects.write' }, async (ctx) => { await setProgress(ctx.deps, ctx.actor, idParam(ctx), b.num(ctx, 'progressPct')); return { ok: true }; });
on('assets.list', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await listAssets(ctx.deps, ctx.actor, { projectId: Number(ctx.query.get('projectId')) || undefined, ownerPartyId: Number(ctx.query.get('ownerPartyId')) || undefined }));
on('assets.create', { kind: 'auth' }, async (ctx) => ({
  id: await createAsset(ctx.deps, ctx.actor, { projectId: b.optNum(ctx, 'projectId'), ownerPartyId: ownOr(ctx, 'ownerPartyId'), kind: (b.optStr(ctx, 'kind') as AssetKind | undefined), typeId: b.optNum(ctx, 'typeId'), attrs: attrsOf(ctx), quantity: b.optNum(ctx, 'quantity'), title: b.str(ctx, 'title'), uniqueId: b.optStr(ctx, 'uniqueId'), areaM2: b.optNum(ctx, 'areaM2'), floor: b.optNum(ctx, 'floor'), baseValueRials: b.num(ctx, 'baseValueRials') }),
}));

const attrsOf = (ctx: Ctx): Record<string, unknown> => { const v = ctx.body.attrs; return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}; };

on('assetTypes.list', { kind: 'auth' }, async (ctx) => await listAssetTypes(ctx.deps, ctx.actor, { includeInactive: ctx.query.get('all') === '1' && ctx.actor.kind === 'staff' }));
on('assetTypes.add', { kind: 'staff', perm: 'settings.write' }, async (ctx) => ({
  id: await addAssetType(ctx.deps, ctx.actor, { name: b.str(ctx, 'name'), family: b.str(ctx, 'family') as AssetFamily, measureUnit: b.str(ctx, 'measureUnit'), divisible: ctx.body.divisible === undefined ? undefined : b.bool(ctx, 'divisible'), valuation: b.optStr(ctx, 'valuation') as Valuation | undefined }),
}));
on('assetTypes.attr', { kind: 'staff', perm: 'settings.write' }, async (ctx) => ({
  id: await addAssetTypeAttr(ctx.deps, ctx.actor, idParam(ctx), { label: b.str(ctx, 'label'), kind: b.str(ctx, 'kind') as AttrKind, choices: b.optStr(ctx, 'choices'), required: b.bool(ctx, 'required') }),
}));
on('assetTypes.price', { kind: 'staff', perm: 'prices.write' }, async (ctx) => ({
  id: await setAssetPrice(ctx.deps, ctx.actor, idParam(ctx), { priceRials: b.num(ctx, 'priceRials'), day: b.optStr(ctx, 'day'), note: b.optStr(ctx, 'note') }),
}));
on('assetTypes.active', { kind: 'staff', perm: 'settings.write' }, async (ctx) => { await setAssetTypeActive(ctx.deps, ctx.actor, idParam(ctx), b.bool(ctx, 'active')); return { ok: true }; });
on('assetTypes.attrActive', { kind: 'staff', perm: 'settings.write' }, async (ctx) => { await setAssetAttrActive(ctx.deps, ctx.actor, idParam(ctx), b.bool(ctx, 'active')); return { ok: true }; });

on('categories.list', { kind: 'auth' }, async (ctx) => await listCategories(ctx.deps, ctx.actor, { includeInactive: ctx.query.get('all') === '1' && ctx.actor.kind === 'staff' }));
on('categories.add', { kind: 'staff', perm: 'settings.write' }, async (ctx) => ({
  id: await addCategory(ctx.deps, ctx.actor, { parentId: b.optNum(ctx, 'parentId') ?? null, kind: b.optStr(ctx, 'kind') as CategoryKind | undefined, name: b.str(ctx, 'name'), units: b.optStr(ctx, 'units') }),
}));
on('categories.active', { kind: 'staff', perm: 'settings.write' }, async (ctx) => { await setCategoryActive(ctx.deps, ctx.actor, idParam(ctx), b.bool(ctx, 'active')); return { ok: true }; });
on('offerings.list', { kind: 'auth' }, async (ctx) => await listOfferings(ctx.deps, ctx.actor, { category: ctx.query.get('category') ?? undefined, supplierPartyId: Number(ctx.query.get('supplierPartyId')) || undefined, includeInactive: ctx.query.get('all') === '1' }));
on('offerings.active', { kind: 'auth' }, async (ctx) => { await setOfferingActive(ctx.deps, ctx.actor, idParam(ctx), b.bool(ctx, 'active')); return { ok: true }; });
on('offerings.create', { kind: 'auth' }, async (ctx) => ({
  id: await createOffering(ctx.deps, ctx.actor, { supplierPartyId: ownOr(ctx, 'supplierPartyId'), categoryId: b.optNum(ctx, 'categoryId'), category: b.optStr(ctx, 'category'), title: b.optStr(ctx, 'title'), spec: b.optStr(ctx, 'spec'), kind: b.str(ctx, 'kind') as 'goods', unit: b.optStr(ctx, 'unit'), cashPriceRials: b.optNum(ctx, 'cashPriceRials'), barterPriceRials: b.optNum(ctx, 'barterPriceRials'), monthlyCapacity: b.optNum(ctx, 'monthlyCapacity'), region: b.optStr(ctx, 'region'), lines: b.arr<OfferingLineInput>(ctx, 'lines') }),
}));

on('requests.list', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await listRequests(ctx.deps, ctx.actor, (ctx.query.get('status') as 'new') ?? 'new'));
/** A request's fields from the body: the envelope, and for a need its items (each one a need). Used by staff and portal routes. */
export const requestInput = (ctx: Ctx): RequestInput => ({
  direction: (b.optStr(ctx, 'direction') as Direction | undefined) ?? 'need', projectId: b.optNum(ctx, 'projectId') ?? null,
  modes: ctx.body.modes == null ? null : b.arr<string>(ctx, 'modes').map(String) as ('cash' | 'barter')[],
  items: b.arr<Record<string, unknown>>(ctx, 'items').map((i) => ({
    categoryId: i.categoryId == null || i.categoryId === '' ? null : Number(i.categoryId), title: typeof i.title === 'string' ? i.title : '', spec: typeof i.spec === 'string' ? i.spec : null,
    qty: i.qty == null || i.qty === '' ? null : String(i.qty), unit: typeof i.unit === 'string' ? i.unit : null,
    estValueRials: i.estValueRials == null || i.estValueRials === '' ? null : Number(i.estValueRials), note: typeof i.note === 'string' ? i.note : null,
  })),
  categoryId: b.optNum(ctx, 'categoryId'), category: b.optStr(ctx, 'category'), title: b.optStr(ctx, 'title'), description: b.optStr(ctx, 'description'),
  estValueRials: b.optNum(ctx, 'estValueRials'), region: b.optStr(ctx, 'region'), urgency: (b.optStr(ctx, 'urgency') as 'normal') ?? 'normal',
});
on('requests.create', { kind: 'staff', perm: 'requests.write' }, async (ctx) => await createRequestWithItems(ctx.deps, ctx.actor, { ...requestInput(ctx), partyId: b.num(ctx, 'partyId') }));
on('requests.drop', { kind: 'staff', perm: 'offers.write' }, async (ctx) => { await dropRequest(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'reason')); return { ok: true }; });
on('requests.take', { kind: 'staff', perm: 'offers.write' }, async (ctx) => await takeRequest(ctx.deps, ctx.actor, idParam(ctx)));
on('parties.accountOwner', { kind: 'staff', perm: 'parties.write' }, async (ctx) => { await setAccountOwner(ctx.deps, ctx.actor, idParam(ctx), b.optNum(ctx, 'userId') ?? null); return { ok: true }; });

const needInput = (ctx: Ctx): NeedInput => ({
  builderPartyId: b.optNum(ctx, 'builderPartyId'), projectId: b.optNum(ctx, 'projectId') ?? null, title: b.str(ctx, 'title'), categoryId: b.optNum(ctx, 'categoryId') ?? null,
  category: b.optStr(ctx, 'category'), mode: (b.optStr(ctx, 'mode') ?? null) as NeedMode | null, quantity: b.optStr(ctx, 'quantity') ?? null, estValueRials: b.optNum(ctx, 'estValueRials') ?? null,
  modes: Array.isArray(ctx.body.modes) ? b.arr<string>(ctx, 'modes').map(String) as ('cash' | 'barter')[] : null, spec: b.optStr(ctx, 'spec') ?? null,
  qty: b.optStr(ctx, 'qty') ?? b.optNum(ctx, 'qty') ?? null, unit: b.optStr(ctx, 'unit') ?? null,
  note: b.optStr(ctx, 'note') ?? null, ownerUserId: b.optNum(ctx, 'ownerUserId') ?? null,
});
const offerInput = (ctx: Ctx): OfferInput => ({
  supplierPartyId: b.optNum(ctx, 'supplierPartyId'), goodsRials: b.optNum(ctx, 'goodsRials') ?? 0, servicesRials: b.optNum(ctx, 'servicesRials') ?? 0, propertyBp: b.optNum(ctx, 'propertyBp') ?? 0,
  deliveryDays: b.optNum(ctx, 'deliveryDays') ?? -1, scopeNote: b.optStr(ctx, 'scopeNote'), source: b.optStr(ctx, 'source') as OfferSource | undefined, receivedOn: b.optStr(ctx, 'receivedOn'),
  documentId: b.optNum(ctx, 'documentId') ?? null, changeNote: b.optStr(ctx, 'changeNote'),
});
on('needs.list', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await listNeeds(ctx.deps, ctx.actor, {
  status: ctx.query.get('status') === 'closed' ? 'closed' : 'open', mine: ctx.query.get('mine') === '1', builderPartyId: Number(ctx.query.get('builderPartyId')) || undefined, projectId: Number(ctx.query.get('projectId')) || undefined,
}));
on('needs.create', { kind: 'staff', perm: 'offers.write' }, async (ctx) => ({ id: await createNeed(ctx.deps, ctx.actor, needInput(ctx)) }));
on('needs.show', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await needDetail(ctx.deps, ctx.actor, idParam(ctx)));
on('needs.update', { kind: 'staff', perm: 'offers.write' }, async (ctx) => { await updateNeed(ctx.deps, ctx.actor, idParam(ctx), needInput(ctx)); return { ok: true }; });
on('needs.drop', { kind: 'staff', perm: 'offers.write' }, async (ctx) => { await setNeedDropped(ctx.deps, ctx.actor, idParam(ctx), b.bool(ctx, 'dropped'), b.optStr(ctx, 'reason')); return { ok: true }; });
on('needs.delete', { kind: 'staff', perm: 'offers.write' }, async (ctx) => { await deleteNeed(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'reason')); return { ok: true }; });
on('agreements.delete', { kind: 'staff', perm: 'cases.write' }, async (ctx) => { await deleteAgreement(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'reason')); return { ok: true }; });
on('parties.scope', { kind: 'staff', perm: 'parties.write' }, async (ctx) => { await setPartyScope(ctx.deps, ctx.actor, idParam(ctx), { categoryIds: b.arr<number>(ctx, 'categoryIds').map(Number), regions: b.arr<string>(ctx, 'regions').map(String) }); return { ok: true }; });
on('categories.units', { kind: 'staff', perm: 'settings.write' }, async (ctx) => { await setCategoryUnits(ctx.deps, ctx.actor, idParam(ctx), b.arr<string>(ctx, 'units').map(String)); return { ok: true }; });
on('needs.ask', { kind: 'staff', perm: 'offers.write' }, async (ctx) => ({ added: await askForOffers(ctx.deps, ctx.actor, idParam(ctx), b.arr<number>(ctx, 'supplierPartyIds').map(Number)) }));
on('needs.offer', { kind: 'staff', perm: 'offers.write' }, async (ctx) => ({ id: await recordOffer(ctx.deps, ctx.actor, idParam(ctx), offerInput(ctx)) }));
on('needs.send', { kind: 'staff', perm: 'offers.write' }, async (ctx) => ({ sent: await sendOffersToBuilder(ctx.deps, ctx.actor, idParam(ctx), b.arr<number>(ctx, 'offerIds').map(Number)) }));
on('offers.withdraw', { kind: 'staff', perm: 'offers.write' }, async (ctx) => { await withdrawOffer(ctx.deps, ctx.actor, idParam(ctx), b.optStr(ctx, 'reason')); return { ok: true }; });
on('offers.respond', { kind: 'staff', perm: 'offers.write' }, async (ctx) => { await respondToOffer(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'response') === 'declined' ? 'declined' : 'liked', b.optStr(ctx, 'note')); return { ok: true }; });
on('offers.reviewPrice', { kind: 'staff', perm: 'prices.write' }, async (ctx) => {
  const v = b.str(ctx, 'verdict');
  await reviewOfferPrice(ctx.deps, ctx.actor, idParam(ctx), { verdict: (v === 'high' || v === 'low' || v === 'fair' ? v : '') as 'fair', note: b.optStr(ctx, 'note') });
  return { ok: true };
});
on('portal.offer', { kind: 'party' }, async (ctx) => ({ id: await recordOffer(ctx.deps, ctx.actor, idParam(ctx), offerInput(ctx)) }));
on('portal.offerRespond', { kind: 'party' }, async (ctx) => { await respondToOffer(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'response') === 'declined' ? 'declined' : 'liked', b.optStr(ctx, 'note')); return { ok: true }; });

on('agreements.list', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await listAgreements(ctx.deps, ctx.actor, {
  status: ctx.query.get('status') === 'ended' ? 'ended' : 'active', mine: ctx.query.get('mine') === '1', projectId: Number(ctx.query.get('projectId')) || undefined,
}));
on('agreements.create', { kind: 'staff', perm: 'cases.write' }, async (ctx) => ({ id: await createAgreement(ctx.deps, ctx.actor, { offerIds: b.arr<number>(ctx, 'offerIds').map(Number), title: b.optStr(ctx, 'title') }) }));
on('agreements.show', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await agreementDetail(ctx.deps, ctx.actor, idParam(ctx)));
on('agreements.link', { kind: 'staff', perm: 'cases.write' }, async (ctx) => { await linkAgreements(ctx.deps, ctx.actor, idParam(ctx), b.num(ctx, 'otherId'), b.str(ctx, 'reason')); return { ok: true }; });
on('agreements.approveTerms', { kind: 'staff', perm: 'valuation.write' }, async (ctx) => { await approveTerms(ctx.deps, ctx.actor, idParam(ctx), b.optStr(ctx, 'note')); return { ok: true }; });
on('agreements.approvePurchase', { kind: 'staff', perm: 'purchases.approve' }, async (ctx) => {
  const d = b.str(ctx, 'decision');
  await approvePurchase(ctx.deps, ctx.actor, idParam(ctx), { decision: (d === 'revise' || d === 'reject' ? d : 'approve'), note: b.optStr(ctx, 'note') });
  return { ok: true };
});
on('cases.advance', { kind: 'staff', perm: 'cases.write' }, async (ctx) => ({ stage: await advanceStage(ctx.deps, ctx.actor, idParam(ctx)) }));
on('cases.back', { kind: 'staff', perm: 'cases.write' }, async (ctx) => { await moveBack(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'toStage'), b.str(ctx, 'reason')); return { ok: true }; });
on('cases.hold', { kind: 'staff', perm: 'cases.write' }, async (ctx) => { await setHold(ctx.deps, ctx.actor, idParam(ctx), b.bool(ctx, 'hold'), b.optStr(ctx, 'reason'), b.optStr(ctx, 'until')); return { ok: true }; });
on('cases.exit', { kind: 'staff', perm: 'cases.write' }, async (ctx) => { await exitCase(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'status') === 'cancelled' ? 'cancelled' : 'rejected', b.str(ctx, 'reason')); return { ok: true }; });
on('inbox.today', { kind: 'staff' }, async (ctx) => await todayInbox(ctx.deps, ctx.actor));
const todoInput = (ctx: Ctx): TodoInput => ({
  title: b.str(ctx, 'title'), note: b.optStr(ctx, 'note'), assigneeUserId: b.optNum(ctx, 'assigneeUserId'), dueDay: b.optStr(ctx, 'dueDay') ?? null,
  priority: b.optNum(ctx, 'priority'), linkType: (b.optStr(ctx, 'linkType') ?? null) as LinkType | null, linkId: b.optNum(ctx, 'linkId') ?? null,
  recur: (b.optStr(ctx, 'recur') ?? null) as Recur | null, checks: b.arr<string>(ctx, 'checks').map(String),
});
on('todos.list', { kind: 'staff' }, async (ctx) => await listTodos(ctx.deps, ctx.actor, (ctx.query.get('view') ?? 'mine') as TodoView, {
  linkType: (ctx.query.get('linkType') ?? undefined) as LinkType | undefined, linkId: Number(ctx.query.get('linkId')) || undefined, done: ctx.query.get('done') === '1',
}));
on('todos.people', { kind: 'staff', perm: 'tasks.write' }, async (ctx) => await assignablePeople(ctx.deps, ctx.actor));
on('todos.create', { kind: 'staff', perm: 'tasks.write' }, async (ctx) => ({ id: await createTodo(ctx.deps, ctx.actor, todoInput(ctx)) }));
on('todos.update', { kind: 'staff' }, async (ctx) => { await updateTodo(ctx.deps, ctx.actor, idParam(ctx), todoInput(ctx)); return { ok: true }; });
on('todos.state', { kind: 'staff' }, async (ctx) => ({ nextId: await setTodoState(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'state') as 'open' | 'done' | 'cancelled') }));
on('todos.check', { kind: 'staff' }, async (ctx) => ({ id: await addCheck(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'label')) }));
on('todos.tick', { kind: 'staff' }, async (ctx) => { await setCheck(ctx.deps, ctx.actor, idParam(ctx), b.bool(ctx, 'done')); return { ok: true }; });
on('nav.counts', { kind: 'auth' }, async (ctx) => await navCounts(ctx.deps, ctx.actor));

function owner(ctx: Ctx, from: 'body' | 'query'): { type: OwnerType; id: number } {
  const type = (from === 'body' ? b.str(ctx, 'ownerType') : ctx.query.get('ownerType') ?? '') as OwnerType;
  const id = Number(from === 'body' ? b.num(ctx, 'ownerId') : ctx.query.get('ownerId'));
  if (!OWNER_TYPES.includes(type) || !Number.isSafeInteger(id)) throw new DomainError('محل فایل مشخص نیست.', 'file');
  return { type, id };
}
on('documents.upload', { kind: 'auth' }, async (ctx) => {
  const o = owner(ctx, 'body');
  await assertOwnerAccess(ctx.deps, ctx.actor, o.type, o.id, true);
  const data = Buffer.from(b.str(ctx, 'base64'), 'base64');
  return { id: await storeDocument(ctx.deps, ctx.actor, o, { name: b.str(ctx, 'name'), kind: b.optStr(ctx, 'kind'), data }) };
}, { maxBody: 21_000_000 });
on('documents.put', { kind: 'auth' }, async (ctx) => {
  const o = owner(ctx, 'query');
  await assertOwnerAccess(ctx.deps, ctx.actor, o.type, o.id, true);
  const floor = ctx.query.get('floor');
  return { id: await storeDocument(ctx.deps, ctx.actor, o, { name: ctx.query.get('name') ?? 'file', kind: ctx.query.get('kind') ?? undefined, floor: floor ? Number(floor) : null, data: ctx.raw ?? Buffer.alloc(0) }) };
}, { raw: true, maxBody: MAX_FILE_BYTES + 1 });
on('documents.list', { kind: 'auth' }, async (ctx) => {
  const o = owner(ctx, 'query');
  await assertOwnerAccess(ctx.deps, ctx.actor, o.type, o.id);
  return await listDocuments(ctx.deps, o, ctx.actor);
});
on('documents.download', { kind: 'auth' }, async (ctx) => {
  const d = await documentMeta(ctx.deps, idParam(ctx));
  await assertOwnerAccess(ctx.deps, ctx.actor, d.owner_type, d.owner_id);
  return { $raw: { type: d.mime, body: await readDocument(ctx.deps, ctx.actor, d), filename: d.name } };
});
on('documents.remove', { kind: 'auth' }, async (ctx) => { await removeDocument(ctx.deps, ctx.actor, idParam(ctx), b.optNum(ctx, 'replacedBy') ?? null); return { ok: true }; });
on('documents.restore', { kind: 'auth' }, async (ctx) => { await restoreDocument(ctx.deps, ctx.actor, idParam(ctx)); return { ok: true }; });
on('notifications.list', { kind: 'auth' }, async (ctx) => await listNotifications(ctx.deps, ctx.actor));
on('notifications.read', { kind: 'auth' }, async (ctx) => ({ marked: await markRead(ctx.deps, ctx.actor, b.optNum(ctx, 'id')) }));
on('bale.status', { kind: 'auth' }, async (ctx) => await baleStatus(ctx.deps, ctx.actor));
on('bale.start', { kind: 'auth' }, async (ctx) => await startLink(ctx.deps, ctx.actor));
on('bale.unlink', { kind: 'auth' }, async (ctx) => { await unlink(ctx.deps, ctx.actor); return { ok: true }; });
