/**
 * The app entry: loads who is signed in, picks the staff app or the party portal, and routes pages.
 *
 * Rules: daily pages (today, board, case) load with the app; rare pages load in the background as chunks;
 * a party user never sees a staff page (the server also refuses, this only avoids a dead screen).
 * Never: decides permissions here; the server decides, the UI only hides what would be refused.
 */
import { createRoot } from 'react-dom/client';
import { lazy, Suspense, createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import './app.css';
import { get, setCsrf } from './lib/api.ts';
import { matchPath, navigate, registerPrefetch, usePath } from './lib/router.tsx';
import { ErrorBox, Skeleton, ToastHost } from './Components/ui.tsx';
import { Shell } from './Components/Shell.tsx';
import { Login } from './Pages/Login.tsx';
import { Today } from './Pages/Today.tsx';
import { Board } from './Pages/Board.tsx';
import { CaseShow } from './Pages/CaseShow.tsx';

export interface Me { userId: number; name: string; kind: 'staff' | 'party'; roles: string[]; partyId: number | null; permissions: string[]; barterTypes: { key: string; label: string }[]; csrf?: string }
const MeCtx = createContext<Me | null>(null);
export const useMe = () => useContext(MeCtx)!;
export const can = (me: Me, perm: string) => me.permissions.includes(perm);

const load = {
  requests: () => import('./Pages/Requests.tsx'),
  parties: () => import('./Pages/Parties.tsx'),
  projects: () => import('./Pages/Projects.tsx'),
  catalog: () => import('./Pages/Catalog.tsx'),
  users: () => import('./Pages/Users.tsx'),
  rfq: () => import('./Pages/Rfq.tsx'),
  inspect: () => import('./Pages/Inspect.tsx'),
  disputes: () => import('./Pages/Disputes.tsx'),
  liquidity: () => import('./Pages/Liquidity.tsx'),
  investors: () => import('./Pages/Investors.tsx'),
  reports: () => import('./Pages/Reports.tsx'),
  portal: () => import('./Pages/Portal.tsx'),
};
const Requests = lazy(() => load.requests().then((m) => ({ default: m.Requests })));
const Parties = lazy(() => load.parties().then((m) => ({ default: m.Parties })));
const PartyShow = lazy(() => load.parties().then((m) => ({ default: m.PartyShow })));
const Projects = lazy(() => load.projects().then((m) => ({ default: m.Projects })));
const Catalog = lazy(() => load.catalog().then((m) => ({ default: m.Catalog })));
const Users = lazy(() => load.users().then((m) => ({ default: m.Users })));
const RfqShow = lazy(() => load.rfq().then((m) => ({ default: m.RfqShow })));
const Inspect = lazy(() => load.inspect().then((m) => ({ default: m.Inspect })));
const Disputes = lazy(() => load.disputes().then((m) => ({ default: m.Disputes })));
const DisputeShow = lazy(() => load.disputes().then((m) => ({ default: m.DisputeShow })));
const Liquidity = lazy(() => load.liquidity().then((m) => ({ default: m.Liquidity })));
const Investors = lazy(() => load.investors().then((m) => ({ default: m.Investors })));
const Reports = lazy(() => load.reports().then((m) => ({ default: m.Reports })));
const PortalHome = lazy(() => load.portal().then((m) => ({ default: m.PortalHome })));
const PortalCase = lazy(() => load.portal().then((m) => ({ default: m.PortalCase })));

registerPrefetch('/requests', load.requests);
registerPrefetch('/parties', load.parties);
registerPrefetch('/projects', load.projects);
registerPrefetch('/catalog', load.catalog);
registerPrefetch('/users', load.users);
registerPrefetch('/rfqs', load.rfq);
registerPrefetch('/inspect', load.inspect);
registerPrefetch('/disputes', load.disputes);
registerPrefetch('/liquidity', load.liquidity);
registerPrefetch('/investors', load.investors);
registerPrefetch('/reports', load.reports);
registerPrefetch('/portal', load.portal);

type Page = { pattern: string; render: (p: Record<string, string>) => ReactNode };
const STAFF_PAGES: Page[] = [
  { pattern: '/', render: () => <Today /> },
  { pattern: '/board/:kind', render: (p) => <Board kind={p.kind === 'purchase' ? 'purchase' : 'barter'} /> },
  { pattern: '/cases/:id', render: (p) => <CaseShow id={Number(p.id)} /> },
  { pattern: '/requests', render: () => <Requests /> },
  { pattern: '/parties', render: () => <Parties /> },
  { pattern: '/parties/:id', render: (p) => <PartyShow id={Number(p.id)} /> },
  { pattern: '/projects', render: () => <Projects /> },
  { pattern: '/catalog', render: () => <Catalog /> },
  { pattern: '/users', render: () => <Users /> },
  { pattern: '/rfqs/:id', render: (p) => <RfqShow id={Number(p.id)} /> },
  { pattern: '/inspect', render: () => <Inspect /> },
  { pattern: '/disputes', render: () => <Disputes /> },
  { pattern: '/disputes/:id', render: (p) => <DisputeShow id={Number(p.id)} /> },
  { pattern: '/liquidity', render: () => <Liquidity /> },
  { pattern: '/investors', render: () => <Investors /> },
  { pattern: '/reports', render: () => <Reports /> },
];
const PARTY_PAGES: Page[] = [
  { pattern: '/', render: () => <PortalHome /> },
  { pattern: '/portal', render: () => <PortalHome /> },
  { pattern: '/portal/cases/:id', render: (p) => <PortalCase id={Number(p.id)} /> },
];

function NotFoundPage() {
  return <ErrorBox message="این صفحه پیدا نشد." retry={() => navigate('/')} />;
}

function App() {
  const path = usePath();
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  const onLogin = path.startsWith('/login');

  useEffect(() => {
    if (onLogin) return;
    get<Me>('auth.me').then((m) => { setCsrf(m.csrf); setMe(m); setError(null); }).catch((e: Error) => setError(e.message));
  }, [onLogin, n]);

  if (onLogin) return <Login onDone={() => { setMe(null); setN((x) => x + 1); navigate('/'); }} />;
  if (error) return <div className="p-4"><ErrorBox message={error} retry={() => setN((x) => x + 1)} /></div>;
  if (!me) return <div className="p-4"><Skeleton lines={5} /></div>;

  const pages = me.kind === 'party' ? PARTY_PAGES : STAFF_PAGES;
  const pathname = path.split('?')[0]!;
  let content: ReactNode = <NotFoundPage />;
  for (const p of pages) {
    const params = matchPath(p.pattern, pathname);
    if (params) { content = p.render(params); break; }
  }
  return (
    <MeCtx.Provider value={me}>
      <Shell me={me} path={pathname}>
        <Suspense fallback={<Skeleton lines={5} />}>{content}</Suspense>
      </Shell>
    </MeCtx.Provider>
  );
}

createRoot(document.getElementById('app')!).render(<ToastHost><App /></ToastHost>);
