/**
 * The frame around every page: a grouped side menu on desktop; on a phone a bottom bar with the four daily places of the person's role
 * (icon, one or two words, a count of what waits) plus «بیشتر», which opens the rest in the same groups.
 *
 * Rules: labels come from NAV_LABEL and icons from lib/icons.tsx under the same key; menu items only show what the person's role can open;
 * the system manager's first place is «داشبورد», an inspector's «تأیید مدرک», other staff «امروز»; counts are the length of the list
 * the page shows (nav.counts) and are simply left out when they cannot be loaded.
 * A part the system manager switched off (decision 0037) has no menu item.
 * A party's menu has no «تنظیمات»: its foot row is «حساب من», the day/night switch and «خروج» (owner, 2026-12-15).
 * Never: shows a menu item whose page the server would refuse; shows an icon without its word.
 */
import { NewMenu } from './NewMenu.tsx';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, navigate } from '../lib/router.tsx';
import { get, post } from '../lib/api.ts';
import { Icon, type IconName } from '../lib/icons.tsx';
import { useNetwork } from '../lib/network.ts';
import { isNight, readMode, toggleMode } from '../lib/theme.ts';
import { flush, useQueuedEvidence } from '../lib/offline.ts';
import { router } from '@inertiajs/react';
import type { Me } from '../main.tsx';
import { cx } from './ui.tsx';
import { NAV_GROUP_LABEL, NAV_LABEL, STAFF_ROLE_LABEL, STATUS_LABEL } from '../../../shared/glossary.ts';

type Group = keyof typeof NAV_GROUP_LABEL;
type CountKey = 'today' | 'requests' | 'review' | 'notifications';
export interface Item { key: keyof typeof NAV_LABEL; icon?: IconName; to: string; group: Group; perm?: string; count?: CountKey; also?: string[]; feature?: string }

function staffItems(me: Me): Item[] {
  // the dashboard is home for the system manager and for someone who only follows (viewer)
  const admin = me.roles.includes('admin') || (me.roles.length === 1 && me.roles[0] === 'viewer');
  return [
    { key: 'dashboard', to: admin ? '/' : '/reports', group: 'daily', perm: 'reports.read', also: admin ? ['/reports'] : [] },
    { key: 'today', to: admin ? '/today' : '/', group: 'daily', perm: 'tasks.write', count: 'today', also: admin ? [] : ['/today'] },
    { key: 'requests', icon: 'needs', to: '/requests', group: 'daily', perm: 'cases.read', count: 'requests', also: ['/needs'] },
    { key: 'cases', to: '/agreements', group: 'daily', perm: 'cases.read' },
    { key: 'review', to: '/inspect', group: 'daily', perm: 'obligations.review', count: 'review' },
    { key: 'notifications', to: '/notifications', group: 'daily', count: 'notifications' },
    { key: 'disputes', to: '/disputes', group: 'daily', perm: 'cases.read' },
    { key: 'parties', to: '/parties', group: 'people', perm: 'parties.read' },
    { key: 'projects', to: '/projects', group: 'people', perm: 'cases.read' },
    { key: 'catalog', to: '/catalog', group: 'people', perm: 'cases.read' },
    { key: 'liquidity', to: '/liquidity', group: 'money', perm: 'cases.read', feature: 'liquidity' },
    { key: 'investors', to: '/investors', group: 'money', perm: 'ledger.read', feature: 'investors' },
    ...settingsEntry(settingsItems(me)),
  ];
}

/** The order of the bottom bar for a role; the first four the person can open are shown. */
function barOrder(me: Me): Item['key'][] {
  if (me.roles.includes('admin')) return ['dashboard', 'today', 'requests', 'cases'];
  if (me.roles.includes('inspector')) return ['review', 'today', 'cases', 'requests'];
  if (me.roles.includes('broker')) return ['today', 'requests', 'cases', 'parties'];
  if (me.roles.length === 1 && me.roles[0] === 'viewer') return ['dashboard', 'cases', 'requests', 'parties'];
  return ['today', 'cases', 'requests', 'review', 'dashboard'];
}

/** A builder (or landowner) has its projects, a supplier its catalog; both in one place («ثبت‌شده‌های من») when it is both. */
export function partyItems(me: Me): Item[] {
  const r = me.partyRoles ?? [];
  const builds = r.includes('builder') || r.includes('landowner');
  const sells = r.includes('supplier') || r.includes('service_provider');
  const own: Item[] = builds || sells ? [{ key: builds && sells ? 'myOwn' : builds ? 'myProjects' : 'myCatalog', icon: builds ? 'projects' : 'catalog', to: '/portal/own', group: 'daily' }] : [];
  return [
    { key: 'portal', icon: 'home', to: '/', group: 'daily', also: ['/portal/cases'] },
    ...own,
    { key: 'notifications', to: '/notifications', group: 'daily', count: 'notifications' },
  ];
}

/** Everything under «تنظیمات» (the settings page lists these; the menu shows only one «تنظیمات» item). */
export function settingsItems(me: Me): Item[] {
  // a party has no settings (owner, 2026-12-15): Bale and the password are in «حساب من», day/night is a button in the menu
  const all: Item[] = me.kind === 'party' ? [] : [
    { key: 'prices', to: '/settings/prices', group: 'money', perm: 'prices.write' },
    { key: 'currencies', icon: 'prices', to: '/settings/currencies', group: 'money', perm: 'prices.write' },
    { key: 'categories', icon: 'category', to: '/settings/categories', group: 'admin', perm: 'settings.write' },
    { key: 'assetTypes', to: '/settings/asset-types', group: 'admin', perm: 'settings.write' },
    { key: 'contracts', to: '/settings/contracts', group: 'admin', perm: 'contracts.write' },
    { key: 'users', to: '/users', group: 'admin', perm: 'users.manage' },
    { key: 'roles', to: '/settings/roles', group: 'admin', perm: 'users.manage' },
    { key: 'updates', to: '/settings/updates', group: 'admin', perm: 'system.update' },
    { key: 'bale', to: '/settings/bale', group: 'admin' },
    { key: 'appearance', to: '/settings/appearance', group: 'admin' },
    { key: 'map', to: '/settings/map', group: 'admin', perm: 'settings.write' },
  ];
  return all.filter((i) => (!i.perm || me.permissions.includes(i.perm)) && (!i.feature || (me.features ?? []).includes(i.feature)));
}

/** The one «تنظیمات» menu item; it stays lit on every settings page. */
function settingsEntry(list: Item[]): Item[] {
  return list.length ? [{ key: 'settings', to: '/settings', group: 'admin', also: list.map((i) => i.to) }] : [];
}

/** Waiting counts for the badges, refreshed on navigation at most every 30 seconds; missing when offline. */
function useCounts(me: Me, path: string): Partial<Record<CountKey, number>> {
  const [counts, setCounts] = useState<Partial<Record<CountKey, number>>>({});
  const last = useRef(0);
  useEffect(() => {
    if (Date.now() - last.current < 30_000) return;
    last.current = Date.now();
    get<Partial<Record<CountKey, number>>>('nav.counts').then(setCounts, () => { last.current = 0; });
  }, [me.kind, path]);
  return counts;
}

/** The thin strip at the top when the network is gone or evidence waits on the phone; what is on screen stays. */
function NetworkStrip() {
  const net = useNetwork();
  const queued = useQueuedEvidence();
  if (!net.offline && queued.length === 0) return null;
  const time = new Date(net.lastOkAt).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' });
  return (
    <div role="status" className="sticky top-0 z-30 flex min-h-11 items-center gap-2 border-b border-line bg-warn-soft px-3 text-sm text-warn">
      <Icon of={net.offline ? 'offline' : 'queued'} />
      <span className="flex flex-1 flex-col py-1">
        {net.offline && <span>اینترنت وصل نیست · <span className="num-tab">{time}</span></span>}
        {queued.length > 0 && <span>{queued.length.toLocaleString('fa-IR')} مدرک {STATUS_LABEL.queued}</span>}
      </span>
      <button className="min-h-11 px-2 font-semibold underline" onClick={() => { void flush(); router.reload(); }}>دوباره</button>
    </div>
  );
}

function Badge(props: { n?: number }) {
  if (!props.n) return null;
  return <span className="min-w-5 rounded-full bg-bad px-1.5 text-center text-[11px] font-bold leading-5 text-on-brand">{props.n > 99 ? '۹۹+' : props.n.toLocaleString('fa-IR')}</span>;
}

/** The company name and logo chosen in Settings → «ظاهر» (sent with every page). */
export interface Brand { name: string; logo: string | null }

/** Logo and name side by side; without a logo the name stands alone. */
export function BrandMark(props: { brand: Brand | null; size?: 'sm' | 'lg' }) {
  const b = props.brand ?? { name: 'تهاتر ساختمانی', logo: null };
  const lg = props.size === 'lg';
  return (
    <span className={cx('flex items-center gap-2', lg && 'flex-col gap-3')}>
      {b.logo && <img src={b.logo} alt="" className={cx('object-contain', lg ? 'max-h-16 max-w-40' : 'max-h-8 max-w-20')} />}
      <span className={cx('font-bold', lg ? 'text-xl' : '')}>{b.name}</span>
    </span>
  );
}

/** The last row of the menu: «حساب من», the one-tap day/night switch and «خروج», side by side; the narrow side menu shows the sun or moon alone. */
function MenuFoot(props: { side?: boolean; path: string; onLogout: () => void }) {
  const [night, setNight] = useState(() => typeof document !== 'undefined' && isNight(readMode()));
  return (
    <div className="flex items-center gap-1 border-t border-line pt-2">
      <Link to="/account" aria-current={props.path.startsWith('/account') ? 'page' : undefined}
        className={cx('press flex min-h-11 flex-1 items-center gap-2 whitespace-nowrap rounded-ctl text-sm', props.side ? 'px-2' : 'px-3', props.path.startsWith('/account') ? 'bg-sunken font-bold text-brand' : 'text-muted hover:bg-sunken')}>
        <Icon of="account" /> {NAV_LABEL.account}
      </Link>
      <button type="button" id="theme-toggle" className="press flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-ctl px-2 text-sm text-muted hover:bg-sunken" aria-label={night ? NAV_LABEL.day : NAV_LABEL.night}
        onClick={() => setNight(toggleMode() === 'dark')}>
        <Icon of={night ? 'themeLight' : 'themeDark'} />{!props.side && <span aria-hidden="true">{night ? 'روز' : 'شب'}</span>}
      </button>
      <button type="button" className={cx('press flex min-h-11 items-center gap-2 whitespace-nowrap rounded-ctl text-sm text-muted hover:bg-sunken', props.side ? 'px-2' : 'px-3')} onClick={props.onLogout}><Icon of="logout" /> {NAV_LABEL.logout}</button>
    </div>
  );
}

/** Where the side menu was scrolled: the frame is drawn again on every page, so the place is kept here and put back. */
let sideScroll = 0;

export function Shell(props: { me: Me; brand: Brand | null; path: string; children?: ReactNode }) {
  const [more, setMore] = useState(false);
  const side = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (side.current) side.current.scrollTop = sideScroll; }, []);
  const counts = useCounts(props.me, props.path);
  useEffect(() => setMore(false), [props.path]);
  const items = (props.me.kind === 'party' ? partyItems(props.me) : staffItems(props.me)).filter((i) => (!i.perm || props.me.permissions.includes(i.perm)) && (!i.feature || (props.me.features ?? []).includes(i.feature)));
  const bar = props.me.kind === 'party' ? items.filter((i) => i.group === 'daily') : barOrder(props.me).map((k) => items.find((i) => i.key === k)).filter((i): i is Item => !!i).slice(0, 4);
  const isActive = (i: Item) => [i.to, ...(i.also ?? [])].some((to) => (to === '/' ? props.path === '/' : props.path.startsWith(to)));
  const iconOf = (i: Item): IconName => i.icon ?? (i.key as IconName);
  const logout = async () => {
    try { await post('auth.logout', {}, {}); } finally { navigate('/login'); }
  };
  const roleText = (props.me.roleNames?.length ? props.me.roleNames : props.me.roles.map((r) => STAFF_ROLE_LABEL[r] ?? r)).join('، ');
  const groups = (Object.keys(NAV_GROUP_LABEL) as Group[]).map((g) => ({ g, list: items.filter((i) => i.group === g) })).filter((x) => x.list.length);
  const label = (i: Item) => NAV_LABEL[i.key];

  const menuList = (hide: Item[] = []) => groups.map(({ g, list }) => {
    const shown = list.filter((i) => !hide.includes(i));
    if (!shown.length) return null;
    return (
      <div key={g} className="mb-3">
        {groups.length > 1 && g !== 'admin' && <p className="px-3 pb-1 text-xs text-muted">{NAV_GROUP_LABEL[g]}</p>}
        {shown.map((i) => (
          <Link key={i.key} to={i.to} aria-current={isActive(i) ? 'page' : undefined}
            className={cx('press flex min-h-11 items-center gap-3 rounded-ctl px-3 text-sm', isActive(i) ? 'bg-sunken font-bold text-brand' : 'hover:bg-sunken')}>
            <Icon of={iconOf(i)} /> <span className="flex-1">{label(i)}</span> <Badge n={i.count && counts[i.count]} />
          </Link>
        ))}
      </div>
    );
  });

  return (
    <div className="min-h-dvh md:flex">
      <a href="#main" className="sr-only focus:not-sr-only">رفتن به محتوا</a>
      <aside className="hidden w-64 shrink-0 border-e border-line bg-surface md:block">
        <div className="sticky top-0 flex h-dvh flex-col p-3">
          <div className="mb-4 px-2">
            <BrandMark brand={props.brand} />
            <p className="mt-1 text-xs text-muted">{props.me.name}، {roleText}</p>
          </div>
          <NewMenu me={props.me} variant="side" />
          <nav ref={side} onScroll={(e) => { sideScroll = e.currentTarget.scrollTop; }} className="flex-1 overflow-y-auto" aria-label="منوی اصلی">{menuList()}</nav>
          <MenuFoot side path={props.path} onLogout={logout} />
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <NetworkStrip />
        <main id="main" className="mx-auto w-full max-w-6xl px-3 pb-28 pt-4 md:px-6 md:pb-8">{props.children}</main>
      </div>

      <NewMenu me={props.me} variant="fab" />
      <nav className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-40 overflow-hidden rounded-card border border-line bg-surface shadow-xl md:hidden" aria-label="منوی پایین">
        {more && (
          <div className="max-h-[60dvh] overflow-y-auto border-b border-line p-2" onClick={() => setMore(false)}>
            <div className="px-3 py-2"><BrandMark brand={props.brand} /><p className="mt-1 text-xs text-muted">{props.me.name}، {roleText}</p></div>
            {menuList(bar)}
            <div onClick={(e) => e.stopPropagation()}><MenuFoot path={props.path} onLogout={logout} /></div>
          </div>
        )}
        <div className="flex p-1.5">
          {bar.map((i) => (
            <Link key={i.key} to={i.to} aria-current={isActive(i) ? 'page' : undefined}
              className={cx('press flex min-h-13 flex-1 flex-col items-center justify-center gap-0.5 rounded-ctl px-1 text-center text-[11px] font-bold', isActive(i) ? 'bg-sunken text-brand' : 'text-muted')}>
              <span className="relative">
                <Icon of={iconOf(i)} size="bar" />
                {i.count && counts[i.count] ? <span className="absolute -end-3 -top-1.5"><Badge n={counts[i.count]} /></span> : null}
              </span>
              <span>{label(i)}</span>
            </Link>
          ))}
          <button className={cx('press flex min-h-13 flex-1 flex-col items-center justify-center gap-0.5 rounded-ctl text-[11px] font-bold', more ? 'bg-sunken text-brand' : 'text-muted')} onClick={() => setMore((x) => !x)} aria-expanded={more}>
            <Icon of="more" size="bar" />
            <span>{NAV_LABEL.more}</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
