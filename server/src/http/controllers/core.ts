/**
 * Routes for sign-in, users, parties, projects, assets, catalog, requests, the board, tasks, today list, documents and notifications.
 *
 * Rules: each handler reads input, calls one domain function with ctx.actor, and shapes the answer.
 * Never: filters private data here instead of in the domain.
 */
import { on, b, idParam, SESSION_COOKIE, type Ctx } from '../router.ts';
import { createPartyUser, createStaffUser, listUsers, login, logout, setRoles, setUserActive, setUserPassword, type LoginResult } from '../../domain/auth/auth.ts';
import { addContact, createParty, listParties, removeContact, revealSealed, updatePartyProfile, type PartyRole, type ProfileInput } from '../../domain/parties/parties.ts';
import { addUnits, createAsset, createProject, createProjectWithUnits, listAssets, listProjects, projectDetail, setAssetTradable, setProgress, updateProjectFacts, type AssetKind, type ConstructionStage, type ProjectFacts, type UnitInput, type UsageKind } from '../../domain/projects/projects.ts';
import { createOffering, listOfferings, type OfferingLineInput } from '../../domain/catalog/catalog.ts';
import { addCategory, listCategories, setCategoryActive, type CategoryKind } from '../../domain/catalog/categories.ts';
import { createRequest, listRequests, openCaseFromRequest, type Direction } from '../../domain/requests/requests.ts';
import { addCaseParty, advanceStage, board, exitCase, getCase, moveBack, openCase, setBarterType, setHold, setTaskState, type NeedInput, type Side, type TaskState } from '../../domain/board/cases.ts';
import { addNeed, expertOptions, setCaseExperts, setCaseProject, setNeedDropped, updateNeed } from '../../domain/board/requestCase.ts';
import { BARTER_TYPES, type BarterType } from '../../domain/board/templates.ts';
import { todayInbox } from '../../domain/board/inbox.ts';
import { documentMeta, listDocuments, MAX_FILE_BYTES, readDocument, storeDocument, type OwnerType } from '../../domain/documents/documents.ts';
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
    barterTypes: BARTER_TYPES,
    features: a.features ?? [],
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
  return { phone: b.optStr(ctx, 'phone'), city: b.optStr(ctx, 'city'), notes: b.optStr(ctx, 'notes'), address: b.optStr(ctx, 'address'), managerName: b.optStr(ctx, 'managerName'),
    managerPhone: b.optStr(ctx, 'managerPhone'), activity: b.optStr(ctx, 'activity'), referrerPartyId: b.optNum(ctx, 'referrerPartyId') ?? null, commissionBp: b.optNum(ctx, 'commissionBp') ?? null };
}
on('parties.profile', { kind: 'staff', perm: 'parties.write' }, async (ctx) => { await updatePartyProfile(ctx.deps, ctx.actor, idParam(ctx), profileOf(ctx)); return { ok: true }; });
on('parties.contactAdd', { kind: 'staff', perm: 'parties.write' }, async (ctx) => ({ id: await addContact(ctx.deps, ctx.actor, idParam(ctx), { name: b.str(ctx, 'name'), job: b.optStr(ctx, 'job'), phone: b.optStr(ctx, 'phone') }) }));
on('parties.contactRemove', { kind: 'staff', perm: 'parties.write' }, async (ctx) => { await removeContact(ctx.deps, ctx.actor, idParam(ctx)); return { ok: true }; });
on('parties.show', { kind: 'staff', perm: 'parties.read' }, async (ctx) => await partyProfile(ctx.deps, ctx.actor, idParam(ctx)));
on('parties.reveal', { kind: 'staff', perm: 'sealed.read' }, async (ctx) => ({ value: await revealSealed(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'field') === 'bankAccount' ? 'bankAccount' : 'nationalId') }), { idempotent: false });
on('parties.portalUser', { kind: 'staff', perm: 'parties.write' }, async (ctx) => ({ id: await createPartyUser(ctx.deps, ctx.actor, { partyId: idParam(ctx), username: b.str(ctx, 'username'), displayName: b.str(ctx, 'displayName'), password: b.str(ctx, 'password') }) }));

on('projects.list', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await listProjects(ctx.deps, ctx.actor));
on('projects.create', { kind: 'staff', perm: 'projects.write' }, async (ctx) => ({
  id: await createProject(ctx.deps, ctx.actor, { name: b.str(ctx, 'name'), city: b.optStr(ctx, 'city'), address: b.optStr(ctx, 'address'), permitNo: b.optStr(ctx, 'permitNo'), builderPartyId: b.num(ctx, 'builderPartyId'), landownerPartyId: b.optNum(ctx, 'landownerPartyId'), progressPct: b.optNum(ctx, 'progressPct'), supervisor: b.optStr(ctx, 'supervisor'), plannedDeliveryDay: b.optStr(ctx, 'plannedDeliveryDay'), ...factsOf(ctx) }),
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
}));
on('projects.show', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await projectDetail(ctx.deps, ctx.actor, idParam(ctx)));
on('projects.wizard', { kind: 'staff', perm: 'projects.write' }, async (ctx) => ({
  id: await createProjectWithUnits(ctx.deps, ctx.actor, { name: b.str(ctx, 'name'), city: b.optStr(ctx, 'city'), address: b.optStr(ctx, 'address'), permitNo: b.optStr(ctx, 'permitNo'), builderPartyId: b.num(ctx, 'builderPartyId'), landownerPartyId: b.optNum(ctx, 'landownerPartyId'), progressPct: b.optNum(ctx, 'progressPct'), supervisor: b.optStr(ctx, 'supervisor'), plannedDeliveryDay: b.optStr(ctx, 'plannedDeliveryDay'), ...factsOf(ctx), units: unitsOf(ctx) }),
}));
on('projects.units', { kind: 'staff', perm: 'projects.write' }, async (ctx) => ({ ids: await addUnits(ctx.deps, ctx.actor, idParam(ctx), unitsOf(ctx)) }));
on('projects.progress', { kind: 'staff', perm: 'projects.write' }, async (ctx) => { await setProgress(ctx.deps, ctx.actor, idParam(ctx), b.num(ctx, 'progressPct')); return { ok: true }; });
on('assets.list', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await listAssets(ctx.deps, ctx.actor, { projectId: Number(ctx.query.get('projectId')) || undefined, ownerPartyId: Number(ctx.query.get('ownerPartyId')) || undefined }));
on('assets.create', { kind: 'staff', perm: 'projects.write' }, async (ctx) => ({
  id: await createAsset(ctx.deps, ctx.actor, { projectId: b.optNum(ctx, 'projectId'), ownerPartyId: b.num(ctx, 'ownerPartyId'), kind: b.str(ctx, 'kind') as AssetKind, title: b.str(ctx, 'title'), uniqueId: b.optStr(ctx, 'uniqueId'), areaM2: b.optNum(ctx, 'areaM2'), floor: b.optNum(ctx, 'floor'), baseValueRials: b.num(ctx, 'baseValueRials') }),
}));

on('categories.list', { kind: 'auth' }, async (ctx) => await listCategories(ctx.deps, ctx.actor, { includeInactive: ctx.query.get('all') === '1' && ctx.actor.kind === 'staff' }));
on('categories.add', { kind: 'staff', perm: 'settings.write' }, async (ctx) => ({
  id: await addCategory(ctx.deps, ctx.actor, { parentId: b.optNum(ctx, 'parentId') ?? null, kind: b.optStr(ctx, 'kind') as CategoryKind | undefined, name: b.str(ctx, 'name'), units: b.optStr(ctx, 'units') }),
}));
on('categories.active', { kind: 'staff', perm: 'settings.write' }, async (ctx) => { await setCategoryActive(ctx.deps, ctx.actor, idParam(ctx), b.bool(ctx, 'active')); return { ok: true }; });
on('offerings.list', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await listOfferings(ctx.deps, ctx.actor, { category: ctx.query.get('category') ?? undefined, supplierPartyId: Number(ctx.query.get('supplierPartyId')) || undefined }));
on('offerings.create', { kind: 'staff', perm: 'catalog.write' }, async (ctx) => ({
  id: await createOffering(ctx.deps, ctx.actor, { supplierPartyId: b.num(ctx, 'supplierPartyId'), categoryId: b.optNum(ctx, 'categoryId'), category: b.optStr(ctx, 'category'), title: b.str(ctx, 'title'), kind: b.str(ctx, 'kind') as 'goods', unit: b.optStr(ctx, 'unit'), cashPriceRials: b.optNum(ctx, 'cashPriceRials'), barterPriceRials: b.optNum(ctx, 'barterPriceRials'), monthlyCapacity: b.optNum(ctx, 'monthlyCapacity'), region: b.optStr(ctx, 'region'), lines: b.arr<OfferingLineInput>(ctx, 'lines') }),
}));

on('requests.list', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await listRequests(ctx.deps, ctx.actor, (ctx.query.get('status') as 'new') ?? 'new'));
on('requests.create', { kind: 'staff', perm: 'requests.write' }, async (ctx) => ({
  id: await createRequest(ctx.deps, ctx.actor, { partyId: b.num(ctx, 'partyId'), direction: b.str(ctx, 'direction') as Direction, categoryId: b.optNum(ctx, 'categoryId'), category: b.optStr(ctx, 'category'), title: b.str(ctx, 'title'), description: b.optStr(ctx, 'description'), estValueRials: b.optNum(ctx, 'estValueRials'), region: b.optStr(ctx, 'region'), urgency: (b.optStr(ctx, 'urgency') as 'normal') ?? 'normal' }),
}));
on('requests.openCase', { kind: 'staff', perm: 'cases.write' }, async (ctx) => ({ id: await openCaseFromRequest(ctx.deps, ctx.actor, idParam(ctx)) }));

on('board.show', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await board(ctx.deps, ctx.actor, ctx.params.kind === 'purchase' ? 'purchase' : 'barter'));
on('cases.create', { kind: 'staff', perm: 'cases.write' }, async (ctx) => ({
  id: await openCase(ctx.deps, ctx.actor, {
    kind: b.str(ctx, 'kind') === 'purchase' ? 'purchase' : 'barter', title: b.optStr(ctx, 'title'), parties: b.arr<{ partyId: number; side: Side }>(ctx, 'parties'),
    barterType: b.optStr(ctx, 'barterType') as BarterType | undefined, projectId: b.optNum(ctx, 'projectId'), experts: b.arr<number>(ctx, 'experts').map(Number), needs: b.arr<NeedInput>(ctx, 'needs'),
  }),
}));
on('cases.show', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await getCase(ctx.deps, ctx.actor, idParam(ctx)));
on('cases.type', { kind: 'staff', perm: 'cases.write' }, async (ctx) => { await setBarterType(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'barterType') as BarterType); return { ok: true }; });
on('cases.advance', { kind: 'staff', perm: 'cases.write' }, async (ctx) => ({ stage: await advanceStage(ctx.deps, ctx.actor, idParam(ctx)) }));
on('cases.back', { kind: 'staff', perm: 'cases.write' }, async (ctx) => { await moveBack(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'toStage'), b.str(ctx, 'reason')); return { ok: true }; });
on('cases.hold', { kind: 'staff', perm: 'cases.write' }, async (ctx) => { await setHold(ctx.deps, ctx.actor, idParam(ctx), b.bool(ctx, 'hold'), b.optStr(ctx, 'reason'), b.optStr(ctx, 'until')); return { ok: true }; });
on('cases.exit', { kind: 'staff', perm: 'cases.write' }, async (ctx) => { await exitCase(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'status') === 'cancelled' ? 'cancelled' : 'rejected', b.str(ctx, 'reason')); return { ok: true }; });
on('cases.addParty', { kind: 'staff', perm: 'cases.write' }, async (ctx) => { await addCaseParty(ctx.deps, ctx.actor, idParam(ctx), b.num(ctx, 'partyId'), b.str(ctx, 'side') as Side); return { ok: true }; });
on('tasks.state', { kind: 'auth' }, async (ctx) => ({ state: await setTaskState(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'state') as TaskState, { reason: b.optStr(ctx, 'reason'), until: b.optStr(ctx, 'until'), note: b.optStr(ctx, 'note') }) }));
const needInput = (ctx: Ctx): NeedInput => ({
  title: b.str(ctx, 'title'), mode: b.str(ctx, 'mode') as NeedInput['mode'], against: (b.optStr(ctx, 'against') ?? null) as NeedInput['against'], categoryId: b.optNum(ctx, 'categoryId') ?? null,
  quantity: b.optStr(ctx, 'quantity') ?? null, estValueRials: b.optNum(ctx, 'estValueRials') ?? null, note: b.optStr(ctx, 'note') ?? null,
});
on('cases.addNeed', { kind: 'staff', perm: 'cases.write' }, async (ctx) => ({ id: await addNeed(ctx.deps, ctx.actor, idParam(ctx), needInput(ctx)) }));
on('needs.update', { kind: 'staff', perm: 'cases.write' }, async (ctx) => { await updateNeed(ctx.deps, ctx.actor, idParam(ctx), needInput(ctx)); return { ok: true }; });
on('needs.drop', { kind: 'staff', perm: 'cases.write' }, async (ctx) => { await setNeedDropped(ctx.deps, ctx.actor, idParam(ctx), b.bool(ctx, 'dropped'), b.optStr(ctx, 'reason')); return { ok: true }; });
on('cases.experts', { kind: 'staff', perm: 'cases.write' }, async (ctx) => { await setCaseExperts(ctx.deps, ctx.actor, idParam(ctx), b.arr<number>(ctx, 'experts').map(Number)); return { ok: true }; });
on('cases.project', { kind: 'staff', perm: 'cases.write' }, async (ctx) => { await setCaseProject(ctx.deps, ctx.actor, idParam(ctx), b.num(ctx, 'projectId')); return { ok: true }; });
on('experts.options', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await expertOptions(ctx.deps, ctx.actor));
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

const OWNER_TYPES: OwnerType[] = ['party', 'project', 'asset', 'case', 'obligation', 'dispute', 'contract', 'offering'];
function owner(ctx: Ctx, from: 'body' | 'query'): { type: OwnerType; id: number } {
  const type = (from === 'body' ? b.str(ctx, 'ownerType') : ctx.query.get('ownerType') ?? '') as OwnerType;
  const id = Number(from === 'body' ? b.num(ctx, 'ownerId') : ctx.query.get('ownerId'));
  if (!OWNER_TYPES.includes(type) || !Number.isSafeInteger(id)) throw new DomainError('محل فایل مشخص نیست.', 'file');
  return { type, id };
}
on('documents.upload', { kind: 'auth' }, async (ctx) => {
  const o = owner(ctx, 'body');
  await assertOwnerAccess(ctx.deps, ctx.actor, o.type, o.id);
  const data = Buffer.from(b.str(ctx, 'base64'), 'base64');
  return { id: await storeDocument(ctx.deps, ctx.actor, o, { name: b.str(ctx, 'name'), kind: b.optStr(ctx, 'kind'), data }) };
}, { maxBody: 21_000_000 });
on('documents.put', { kind: 'auth' }, async (ctx) => {
  const o = owner(ctx, 'query');
  await assertOwnerAccess(ctx.deps, ctx.actor, o.type, o.id);
  const floor = ctx.query.get('floor');
  return { id: await storeDocument(ctx.deps, ctx.actor, o, { name: ctx.query.get('name') ?? 'file', kind: ctx.query.get('kind') ?? undefined, floor: floor ? Number(floor) : null, data: ctx.raw ?? Buffer.alloc(0) }) };
}, { raw: true, maxBody: MAX_FILE_BYTES + 1 });
on('documents.list', { kind: 'auth' }, async (ctx) => {
  const o = owner(ctx, 'query');
  await assertOwnerAccess(ctx.deps, ctx.actor, o.type, o.id);
  return await listDocuments(ctx.deps, o);
});
on('documents.download', { kind: 'auth' }, async (ctx) => {
  const d = await documentMeta(ctx.deps, idParam(ctx));
  await assertOwnerAccess(ctx.deps, ctx.actor, d.owner_type, d.owner_id);
  return { $raw: { type: d.mime, body: await readDocument(ctx.deps, ctx.actor, d), filename: d.name } };
});
on('notifications.list', { kind: 'auth' }, async (ctx) => await listNotifications(ctx.deps, ctx.actor));
on('notifications.read', { kind: 'auth' }, async (ctx) => ({ marked: await markRead(ctx.deps, ctx.actor, b.optNum(ctx, 'id')) }));
on('bale.status', { kind: 'auth' }, async (ctx) => await baleStatus(ctx.deps, ctx.actor));
on('bale.start', { kind: 'auth' }, async (ctx) => await startLink(ctx.deps, ctx.actor));
on('bale.unlink', { kind: 'auth' }, async (ctx) => { await unlink(ctx.deps, ctx.actor); return { ok: true }; });
