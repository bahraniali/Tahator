/**
 * Named routes shared by server and client: the client builds URLs with route('cases.show', { id }), the server registers handlers by the same name.
 * Page routes (names starting with «page.») answer with an Inertia page; the rest are JSON actions under /api.
 *
 * Rules: one table, no route string written twice; a renamed path changes in one place.
 * Never: holds handlers or permissions (those live on the server).
 */
export const PAGES = {
  'page.login': ['GET', '/login'],
  'page.home': ['GET', '/'],
  'page.today': ['GET', '/today'],
  'page.board': ['GET', '/board/:kind'],
  'page.case': ['GET', '/cases/:id'],
  'page.requests': ['GET', '/requests'],
  'page.parties': ['GET', '/parties'],
  'page.party': ['GET', '/parties/:id'],
  'page.projects': ['GET', '/projects'],
  'page.catalog': ['GET', '/catalog'],
  'page.users': ['GET', '/users'],
  'page.rfq': ['GET', '/rfqs/:id'],
  'page.inspect': ['GET', '/inspect'],
  'page.disputes': ['GET', '/disputes'],
  'page.dispute': ['GET', '/disputes/:id'],
  'page.liquidity': ['GET', '/liquidity'],
  'page.investors': ['GET', '/investors'],
  'page.reports': ['GET', '/reports'],
  'page.portal': ['GET', '/portal'],
  'page.portalCase': ['GET', '/portal/cases/:id'],
  'page.updates': ['GET', '/settings/updates'],
  'page.appearance': ['GET', '/settings/appearance'],
} as const;

export const API = {
  'auth.login': ['POST', '/api/login'],
  'auth.logout': ['POST', '/api/logout'],
  'auth.me': ['GET', '/api/me'],
  'nav.counts': ['GET', '/api/nav/counts'],
  'users.list': ['GET', '/api/users'],
  'users.create': ['POST', '/api/users'],
  'users.roles': ['POST', '/api/users/:id/roles'],
  'parties.list': ['GET', '/api/parties'],
  'parties.create': ['POST', '/api/parties'],
  'parties.show': ['GET', '/api/parties/:id'],
  'parties.reveal': ['POST', '/api/parties/:id/reveal'],
  'parties.portalUser': ['POST', '/api/parties/:id/portal-user'],
  'parties.score': ['POST', '/api/parties/:id/score'],
  'projects.list': ['GET', '/api/projects'],
  'projects.create': ['POST', '/api/projects'],
  'projects.progress': ['POST', '/api/projects/:id/progress'],
  'assets.list': ['GET', '/api/assets'],
  'assets.create': ['POST', '/api/assets'],
  'offerings.list': ['GET', '/api/offerings'],
  'offerings.create': ['POST', '/api/offerings'],
  'requests.list': ['GET', '/api/requests'],
  'requests.create': ['POST', '/api/requests'],
  'requests.openCase': ['POST', '/api/requests/:id/case'],
  'requests.matches': ['GET', '/api/requests/:id/matches'],
  'board.show': ['GET', '/api/board/:kind'],
  'cases.create': ['POST', '/api/cases'],
  'cases.show': ['GET', '/api/cases/:id'],
  'cases.type': ['POST', '/api/cases/:id/type'],
  'cases.advance': ['POST', '/api/cases/:id/advance'],
  'cases.back': ['POST', '/api/cases/:id/back'],
  'cases.hold': ['POST', '/api/cases/:id/hold'],
  'cases.exit': ['POST', '/api/cases/:id/exit'],
  'cases.addParty': ['POST', '/api/cases/:id/parties'],
  'cases.child': ['POST', '/api/cases/:id/children'],
  'tasks.state': ['POST', '/api/tasks/:id/state'],
  'inbox.today': ['GET', '/api/today'],
  'documents.upload': ['POST', '/api/documents'],
  'documents.list': ['GET', '/api/documents'],
  'documents.download': ['GET', '/api/documents/:id'],
  'notifications.list': ['GET', '/api/notifications'],
  'deals.forCase': ['GET', '/api/cases/:id/deal'],
  'deals.create': ['POST', '/api/cases/:id/deal'],
  'deals.addLeg': ['POST', '/api/deals/:id/legs'],
  'deals.removeLeg': ['POST', '/api/legs/:id/remove'],
  'deals.balance': ['POST', '/api/deals/:id/balance'],
  'deals.valuation': ['POST', '/api/deals/:id/valuations'],
  'deals.committee': ['POST', '/api/deals/:id/committee'],
  'deals.lockAssets': ['POST', '/api/deals/:id/lock'],
  'deals.guarantee': ['POST', '/api/deals/:id/guarantees'],
  'guarantees.release': ['POST', '/api/guarantees/:id/release'],
  'deals.retention': ['POST', '/api/deals/:id/retention'],
  'contracts.templates': ['GET', '/api/contract-templates'],
  'contracts.draft': ['POST', '/api/deals/:id/contract'],
  'contracts.sign': ['POST', '/api/contracts/:id/sign'],
  'contracts.register': ['POST', '/api/contracts/:id/register'],
  'contracts.amend': ['POST', '/api/contracts/:id/amend'],
  'ledger.accounts': ['GET', '/api/ledger'],
  'ledger.deal': ['GET', '/api/deals/:id/ledger'],
  'rfqs.create': ['POST', '/api/cases/:id/rfq'],
  'rfqs.show': ['GET', '/api/rfqs/:id'],
  'rfqs.quote': ['POST', '/api/rfqs/:id/quotes'],
  'rfqs.award': ['POST', '/api/rfqs/:id/award'],
  'obligations.forDeal': ['GET', '/api/deals/:id/obligations'],
  'obligations.forCase': ['GET', '/api/cases/:id/obligations'],
  'obligations.mine': ['GET', '/api/inspections'],
  'obligations.evidence': ['POST', '/api/obligations/:id/evidence'],
  'obligations.review': ['POST', '/api/obligations/:id/review'],
  'disputes.open': ['POST', '/api/obligations/:id/dispute'],
  'disputes.list': ['GET', '/api/disputes'],
  'disputes.show': ['GET', '/api/disputes/:id'],
  'disputes.escalate': ['POST', '/api/disputes/:id/escalate'],
  'disputes.resolve': ['POST', '/api/disputes/:id/resolve'],
  'disputes.breach': ['POST', '/api/disputes/:id/breach'],
  'disputes.close': ['POST', '/api/disputes/:id/close'],
  'disputes.bundle': ['GET', '/api/disputes/:id/bundle'],
  'reports.summary': ['GET', '/api/reports/summary'],
  'portal.home': ['GET', '/api/portal'],
  'portal.case': ['GET', '/api/portal/cases/:id'],
  'portal.request': ['POST', '/api/portal/requests'],
  'portal.export': ['GET', '/api/portal/export'],
  'liquidity.list': ['GET', '/api/liquidity'],
  'liquidity.request': ['POST', '/api/liquidity'],
  'liquidity.offer': ['POST', '/api/liquidity/:id/offer'],
  'liquidity.buyback': ['POST', '/api/liquidity/:id/buyback'],
  'liquidity.transfer': ['POST', '/api/liquidity/:id/transfer'],
  'liquidity.intermediary': ['POST', '/api/liquidity/:id/intermediary'],
  'investors.overview': ['GET', '/api/investors'],
  'investors.contribute': ['POST', '/api/investors/:id/contribute'],
  'investors.limits': ['POST', '/api/exposure-limits'],
  'intermediary.guarantee': ['POST', '/api/deals/:id/platform-guarantee'],
  'intermediary.full': ['POST', '/api/cases/:id/full-intermediary'],
  'positions.close': ['POST', '/api/positions/:id/close'],
  'updates.show': ['GET', '/api/settings/updates'],
  'updates.install': ['POST', '/api/settings/updates/install'],
  'updates.rollback': ['POST', '/api/settings/updates/rollback'],
  'updates.cancel': ['POST', '/api/settings/updates/requests/:id/cancel'],
  'updates.upload': ['POST', '/api/settings/updates/upload'],
  'appearance.show': ['GET', '/api/settings/appearance'],
  'appearance.brand': ['POST', '/api/settings/appearance/brand'],
} as const;

export const ROUTES = { ...PAGES, ...API } as const;

export type PageName = keyof typeof PAGES;
export type ApiName = keyof typeof API;
export type RouteName = keyof typeof ROUTES;

/** Builds a URL for a named route, filling :params; extra values become the query string. */
export function route(name: RouteName, params: Record<string, string | number | undefined> = {}): string {
  const rest: Record<string, string> = {};
  let path: string = ROUTES[name][1];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    if (path.includes(`:${k}`)) path = path.replace(`:${k}`, encodeURIComponent(String(v)));
    else rest[k] = String(v);
  }
  const qs = new URLSearchParams(rest).toString();
  return qs ? `${path}?${qs}` : path;
}
