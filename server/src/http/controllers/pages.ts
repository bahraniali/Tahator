/**
 * Inertia pages: each page names its React component and loads its props by reusing the JSON handler of the same data,
 * so a page and its API never disagree about what a person may see.
 *
 * Rules: staff pages take staff actors, portal pages take party actors (others see the not-found page);
 * the home page is the portal for a party, the dashboard for the system manager and the today list for other staff; filters come from the query string.
 * Never: decides a rule here; adds a prop that the matching JSON route would not return.
 */
import { page, callRoute, REDIRECT_HOME } from '../router.ts';
import type { Actor } from '../../domain/context.ts';

const staff = { kind: 'staff' } as const;
const party = { kind: 'party' } as const;
const id = (p: Record<string, string>) => Number(p.id);

page('page.verify', { kind: 'public' }, 'Verify', async (ctx) => {
  try { return { code: ctx.params.code ?? '', data: await callRoute('contracts.verify', ctx) }; } catch { return { code: ctx.params.code ?? '', data: null }; }
});
page('page.login', { kind: 'public' }, (actor) => (actor ? REDIRECT_HOME : 'Login'), async (ctx) => ({ firstRun: (await callRoute<{ needed: boolean }>('setup.status', ctx)).needed }));
/** The first page differs by who signs in: a party gets the portal, the system manager the dashboard, other staff «امروز». */
const homeOf = (actor: Actor | null) => (actor?.kind === 'party' ? 'PortalHome' : actor?.roles.includes('admin') || (actor?.roles.length === 1 && actor.roles[0] === 'viewer') ? 'Reports' : 'Today');
page('page.home', { kind: 'auth' }, homeOf,
  async (ctx) => ({ data: await callRoute(ctx.actor.kind === 'party' ? 'portal.home' : homeOf(ctx.actor) === 'Reports' ? 'reports.summary' : 'inbox.today', ctx) }));
page('page.today', staff, 'Today', async (ctx) => ({ data: await callRoute('inbox.today', ctx) }));
page('page.needs', staff, 'Needs', async (ctx) => ({ status: ctx.query.get('status') ?? 'open', mine: ctx.query.get('mine') ?? '', data: await callRoute('needs.list', ctx) }));
page('page.need', staff, 'NeedShow', async (ctx) => ({ id: id(ctx.params), data: await callRoute('needs.show', ctx) }));
page('page.agreements', staff, 'Agreements', async (ctx) => ({ status: ctx.query.get('status') ?? 'active', mine: ctx.query.get('mine') ?? '', data: await callRoute('agreements.list', ctx) }));
page('page.case', staff, 'AgreementShow', async (ctx) => ({ id: id(ctx.params), data: await callRoute('agreements.show', ctx) }));
page('page.requests', staff, 'Requests', async (ctx) => ({ status: ctx.query.get('status') ?? 'new', data: await callRoute('requests.list', ctx) }));
page('page.parties', staff, 'Parties', async (ctx) => ({ role: ctx.query.get('role') ?? '', q: ctx.query.get('q') ?? '', data: await callRoute('parties.list', ctx) }));
page('page.party', staff, 'PartyShow', async (ctx) => {
  const data = await callRoute<{ roles: string[] }>('parties.show', ctx);
  const supplies = data.roles.some((r) => r === 'supplier' || r === 'service_provider');
  if (supplies) { ctx.query.set('supplierPartyId', String(id(ctx.params))); ctx.query.set('all', '1'); }
  return { id: id(ctx.params), data, offerings: supplies ? await callRoute('offerings.list', ctx) : null };
});
page('page.projects', staff, 'Projects', async (ctx) => ({ projects: await callRoute('projects.list', ctx), assets: await callRoute('assets.list', ctx) }));
page('page.project', staff, 'ProjectShow', async (ctx) => ({ id: id(ctx.params), data: await callRoute('projects.show', ctx) }));
page('page.projectWizard', { kind: 'auth' }, 'ProjectWizard', async () => ({}));
/** The request wizard: big cards for the kind, the items as a basket, ready bundles; staff and portal parties alike (the server checks who files for whom). */
page('page.requestWizard', { kind: 'auth' }, 'RequestWizard', async () => ({}));
page('page.catalog', staff, 'Catalog', async (ctx) => ({ data: await callRoute('offerings.list', ctx) }));
page('page.users', staff, 'Users', async (ctx) => ({ data: await callRoute('users.list', ctx) }));
page('page.categories', staff, 'Categories', async (ctx) => { ctx.query.set('all', '1'); return { data: await callRoute('categories.list', ctx) }; });
page('page.contractLibrary', staff, 'ContractLibrary', async (ctx) => ({ data: await callRoute('library.show', ctx) }));
page('page.prices', staff, 'Prices', async (ctx) => ({ data: await callRoute('prices.list', ctx) }));
page('page.bale', { kind: 'auth' }, 'Bale', async (ctx) => ({ data: await callRoute('bale.status', ctx) }));
/** Settings: one page that lists every settings page the person can open (the list itself is built from the same items as the menu). */
page('page.assetTypes', staff, 'AssetTypes', async (ctx) => { ctx.query.set('all', '1'); return { types: await callRoute('assetTypes.list', ctx) }; });
page('page.settings', staff, 'Settings', async () => ({}));
/** «حساب من»: own password for everyone; for a party also the Bale link and «داده‌های من» (decision 0048). */
page('page.account', { kind: 'auth' }, 'Account', async () => ({}));
page('page.notifications', { kind: 'auth' }, 'Notifications', async (ctx) => ({ data: await callRoute('notifications.list', ctx) }));
page('page.currencies', staff, 'Currencies', async (ctx) => ({ data: await callRoute('currencies.list', ctx) }));
page('page.roles', staff, 'Roles', async (ctx) => ({ data: await callRoute('roles.show', ctx) }));
page('page.inspect', staff, 'Inspect', async (ctx) => ({ data: await callRoute('obligations.mine', ctx) }));
page('page.disputes', staff, 'Disputes', async (ctx) => ({ status: ctx.query.get('status') ?? 'open', data: await callRoute('disputes.list', ctx) }));
page('page.dispute', staff, 'DisputeShow', async (ctx) => ({ id: id(ctx.params), data: await callRoute('disputes.show', ctx) }));
page('page.liquidity', staff, 'Liquidity', async (ctx) => ({ data: await callRoute('liquidity.list', ctx) }));
page('page.investors', staff, 'Investors', async (ctx) => ({ data: await callRoute('investors.overview', ctx) }));
page('page.reports', staff, 'Reports', async (ctx) => ({ data: await callRoute('reports.summary', ctx) }));
page('page.portal', party, 'PortalHome', async (ctx) => ({ data: await callRoute('portal.home', ctx) }));
page('page.portalOwn', party, 'PortalOwn', async (ctx) => ({ tab: ctx.query.get('tab') ?? '', data: await callRoute('portal.own', ctx) }));
page('page.portalReport', party, 'MonthlyReport', async (ctx) => ({ data: await callRoute('cases.report', ctx) }));
page('page.caseReport', staff, 'MonthlyReport', async (ctx) => ({ data: await callRoute('cases.report', ctx) }));
page('page.portalCase', party, 'PortalCase', async (ctx) => ({ id: id(ctx.params), data: await callRoute('portal.case', ctx) }));
