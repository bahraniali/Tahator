/**
 * The app entry: Inertia shows the page the server named, with its props; who is signed in comes with every page.
 *
 * Rules: daily pages (my work, needs, agreements) load with the app; rare pages load in the background as chunks;
 * a party user never sees a staff page (the server also refuses, this only avoids a dead screen).
 * Never: decides permissions here; the server decides, the UI only hides what would be refused.
 */
import { createRoot } from 'react-dom/client';
import { markOffline, markOnline } from './lib/network.ts';
import { createInertiaApp, router, usePage } from '@inertiajs/react';
import { createContext, useContext, type ComponentType } from 'react';
import './app.css';
import { setCsrf } from './lib/api.ts';
import { navigate, registerPrefetch } from './lib/router.tsx';
import { ToastHost } from './Components/ui.tsx';
import { Shell, type Brand } from './Components/Shell.tsx';
import { Login } from './Pages/Login.tsx';
import { Today } from './Pages/Today.tsx';
import { Needs } from './Pages/Needs.tsx';
import { NeedShow } from './Pages/NeedShow.tsx';
import { Agreements } from './Pages/Agreements.tsx';
import { AgreementShow } from './Pages/AgreementShow.tsx';
import { NotFound } from './Pages/NotFound.tsx';

export interface Me { userId: number; name: string; kind: 'staff' | 'party'; roles: string[]; roleNames?: string[]; partyId: number | null; permissions: string[]; features?: string[]; csrf?: string; partyRoles?: string[] }
const MeCtx = createContext<Me | null>(null);
export const useMe = () => useContext(MeCtx)!;
export const can = (me: Me, perm: string) => me.permissions.includes(perm);

const load = {
  requests: () => import('./Pages/Requests.tsx'),
  parties: () => import('./Pages/Parties.tsx'),
  projects: () => import('./Pages/Projects.tsx'),
  catalog: () => import('./Pages/Catalog.tsx'),
  users: () => import('./Pages/Users.tsx'),
  inspect: () => import('./Pages/Inspect.tsx'),
  disputes: () => import('./Pages/Disputes.tsx'),
  liquidity: () => import('./Pages/Liquidity.tsx'),
  investors: () => import('./Pages/Investors.tsx'),
  reports: () => import('./Pages/Reports.tsx'),
  portal: () => import('./Pages/Portal.tsx'),
  updates: () => import('./Pages/Updates.tsx'),
  setup: () => import('./Pages/Setup.tsx'),
  verify: () => import('./Pages/Verify.tsx'),
  monthlyReport: () => import('./Pages/MonthlyReport.tsx'),
  notifications: () => import('./Pages/Notifications.tsx'),
  bale: () => import('./Pages/Bale.tsx'),
  appearance: () => import('./Pages/Appearance.tsx'),
  mapSettings: () => import('./Pages/MapSettings.tsx'),
  settings: () => import('./Pages/Settings.tsx'),
  account: () => import('./Pages/Account.tsx'),
  portalOwn: () => import('./Pages/PortalOwn.tsx'),
  requestWizard: () => import('./Pages/RequestWizard.tsx'),
  roles: () => import('./Pages/Roles.tsx'),
  categories: () => import('./Pages/Categories.tsx'),
  assetTypes: () => import('./Pages/AssetTypes.tsx'),
  contractLibrary: () => import('./Pages/ContractLibrary.tsx'),
  prices: () => import('./Pages/Prices.tsx'),
  currencies: () => import('./Pages/Currencies.tsx'),
  projectShow: () => import('./Pages/ProjectShow.tsx'),
  projectWizard: () => import('./Pages/ProjectWizard.tsx'),
};

registerPrefetch('/requests', load.requests);
registerPrefetch('/parties', load.parties);
registerPrefetch('/projects', load.projects);
registerPrefetch('/catalog', load.catalog);
registerPrefetch('/users', load.users);
registerPrefetch('/inspect', load.inspect);
registerPrefetch('/disputes', load.disputes);
registerPrefetch('/liquidity', load.liquidity);
registerPrefetch('/investors', load.investors);
registerPrefetch('/reports', load.reports);
registerPrefetch('/portal', load.portal);
registerPrefetch('/settings/updates', load.updates);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPage = ComponentType<any>;
/** The page components by the name the server sends; daily pages are in the first load, rare ones are chunks. */
const PAGES: Record<string, () => AnyPage | Promise<AnyPage>> = {
  Login: () => LoginPage,
  NotFound: () => NotFound,
  Today: () => Today,
  Needs: () => Needs,
  NeedShow: () => NeedShow,
  Agreements: () => Agreements,
  AgreementShow: () => AgreementShow,
  Requests: () => load.requests().then((m) => m.Requests),
  Parties: () => load.parties().then((m) => m.Parties),
  PartyShow: () => load.parties().then((m) => m.PartyShow),
  Projects: () => load.projects().then((m) => m.Projects),
  Catalog: () => load.catalog().then((m) => m.Catalog),
  Users: () => load.users().then((m) => m.Users),
  Inspect: () => load.inspect().then((m) => m.Inspect),
  Disputes: () => load.disputes().then((m) => m.Disputes),
  DisputeShow: () => load.disputes().then((m) => m.DisputeShow),
  Liquidity: () => load.liquidity().then((m) => m.Liquidity),
  Investors: () => load.investors().then((m) => m.Investors),
  Reports: () => load.reports().then((m) => m.Reports),
  PortalHome: () => load.portal().then((m) => m.PortalHome),
  PortalCase: () => load.portal().then((m) => m.PortalCase),
  Updates: () => load.updates().then((m) => m.Updates),
  Setup: () => load.setup().then((m) => m.Setup),
  Verify: () => load.verify().then((m) => m.Verify),
  MonthlyReport: () => load.monthlyReport().then((m) => m.MonthlyReport),
  Notifications: () => load.notifications().then((m) => m.Notifications),
  Bale: () => load.bale().then((m) => m.Bale),
  Appearance: () => load.appearance().then((m) => m.Appearance),
  MapSettings: () => load.mapSettings().then((m) => m.MapSettings),
  Settings: () => load.settings().then((m) => m.Settings),
  Account: () => load.account().then((m) => m.Account),
  PortalOwn: () => load.portalOwn().then((m) => m.PortalOwn),
  RequestWizard: () => load.requestWizard().then((m) => m.RequestWizard),
  Roles: () => load.roles().then((m) => m.Roles),
  Categories: () => load.categories().then((m) => m.Categories),
  AssetTypes: () => load.assetTypes().then((m) => m.AssetTypes),
  ContractLibrary: () => load.contractLibrary().then((m) => m.ContractLibrary),
  Prices: () => load.prices().then((m) => m.Prices),
  Currencies: () => load.currencies().then((m) => m.Currencies),
  ProjectShow: () => load.projectShow().then((m) => m.ProjectShow),
  ProjectWizard: () => load.projectWizard().then((m) => m.ProjectWizard),
};

function LoginPage(props: { brand?: Brand | null; firstRun?: boolean }) {
  return <Login brand={props.brand ?? null} firstRun={props.firstRun} onDone={() => navigate('/')} />;
}

/** The frame around a signed-in page: who is signed in, the menu, the toast host. Sign-in has no frame. */
function Framed(props: { page: AnyPage; pageProps: Record<string, unknown> }) {
  const { url } = usePage();
  const me = props.pageProps.me as Me | null;
  const Page = props.page;
  if (!me) return <Page {...props.pageProps} />;
  setCsrf(me.csrf);
  return (
    <MeCtx.Provider value={me}>
      <Shell me={me} brand={(props.pageProps.brand as Brand | null) ?? null} path={url.split('?')[0]!}>
        <Page key={url.split('?')[0]} {...props.pageProps} />
      </Shell>
    </MeCtx.Provider>
  );
}

// Offline, a visit simply does not happen: the page stays, the offline queue keeps evidence, and the strip at the top says so.
router.on('networkError', (e) => { e.preventDefault(); markOffline(); });
router.on('success', () => { markOnline(); });

void createInertiaApp({
  progress: false, // the progress bar injects an inline style, which the CSP refuses
  resolve: async (name: string) => {
    const page = await (PAGES[name] ?? PAGES.NotFound!)();
    return (p: Record<string, unknown>) => <Framed page={page} pageProps={p} />;
  },
  setup({ el, App, props }) {
    createRoot(el!).render(<ToastHost><App {...props} /></ToastHost>);
  },
});
