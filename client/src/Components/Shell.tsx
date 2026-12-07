/**
 * The frame around every page: a side menu on desktop, a bottom bar with the four daily places on a phone.
 *
 * Rules: the bottom bar holds at most four daily places plus «بیشتر»; menu items only show what the person's role can open.
 * Never: shows a menu item whose page the server would refuse.
 */
import { useState, type ReactNode } from 'react';
import { Link, navigate } from '../lib/router.tsx';
import { post } from '../lib/api.ts';
import type { Me } from '../main.tsx';
import { cx } from './ui.tsx';
import { STAFF_ROLE_LABEL } from '../../../shared/glossary.ts';

interface Item { to: string; label: string; perm?: string; role?: string; daily?: boolean }
const STAFF_ITEMS: Item[] = [
  { to: '/', label: 'امروز', daily: true },
  { to: '/board/barter', label: 'تخته تهاتر', perm: 'cases.read', daily: true },
  { to: '/board/purchase', label: 'تخته خرید', perm: 'cases.read', daily: true },
  { to: '/inspect', label: 'بازدید و تأیید', perm: 'obligations.review', daily: true },
  { to: '/requests', label: 'درخواست‌های تازه', perm: 'cases.read' },
  { to: '/parties', label: 'طرف‌ها', perm: 'parties.read' },
  { to: '/projects', label: 'پروژه‌ها و دارایی‌ها', perm: 'cases.read' },
  { to: '/catalog', label: 'کالا و خدمات', perm: 'cases.read' },
  { to: '/disputes', label: 'اختلاف‌ها', perm: 'cases.read' },
  { to: '/liquidity', label: 'نقدشوندگی', perm: 'cases.read' },
  { to: '/investors', label: 'سرمایه و سقف ریسک', perm: 'ledger.read' },
  { to: '/reports', label: 'گزارش', perm: 'reports.read' },
  { to: '/users', label: 'کاربران', perm: 'users.manage' },
  { to: '/settings/updates', label: 'به‌روزرسانی', perm: 'system.update' },
];
const PARTY_ITEMS: Item[] = [{ to: '/portal', label: 'پرونده‌های من', daily: true }];

export function Shell(props: { me: Me; path: string; children?: ReactNode }) {
  const [more, setMore] = useState(false);
  const items = (props.me.kind === 'party' ? PARTY_ITEMS : STAFF_ITEMS).filter((i) => !i.perm || props.me.permissions.includes(i.perm));
  const daily = items.filter((i) => i.daily).slice(0, 4);
  const isActive = (to: string) => (to === '/' ? props.path === '/' : props.path.startsWith(to));
  const logout = async () => {
    try { await post('auth.logout', {}, {}); } finally { navigate('/login'); }
  };
  const roleText = props.me.roles.map((r) => STAFF_ROLE_LABEL[r] ?? r).join('، ');

  return (
    <div className="min-h-dvh md:flex">
      <a href="#main" className="sr-only focus:not-sr-only">رفتن به محتوا</a>
      <aside className="hidden w-60 shrink-0 border-e border-line bg-surface md:block">
        <div className="sticky top-0 flex h-dvh flex-col p-3">
          <div className="mb-4 px-2">
            <p className="font-bold">تهاتر ساختمانی</p>
            <p className="text-xs text-muted">{props.me.name}، {roleText}</p>
          </div>
          <nav className="flex-1 space-y-1 overflow-y-auto" aria-label="منوی اصلی">
            {items.map((i) => (
              <Link key={i.to} to={i.to} aria-current={isActive(i.to) ? 'page' : undefined}
                className={cx('flex min-h-11 items-center rounded-lg px-3 text-sm', isActive(i.to) ? 'bg-brand-soft font-semibold text-brand' : 'hover:bg-sunken')}>
                {i.label}
              </Link>
            ))}
          </nav>
          <button className="min-h-11 rounded-lg px-3 text-start text-sm text-muted hover:bg-sunken" onClick={logout}>خروج</button>
        </div>
      </aside>

      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-3 pb-24 pt-4 md:px-6 md:pb-8">{props.children}</main>

      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden" aria-label="منوی پایین">
        <div className="flex">
          {daily.map((i) => (
            <Link key={i.to} to={i.to} aria-current={isActive(i.to) ? 'page' : undefined}
              className={cx('flex min-h-14 flex-1 items-center justify-center px-1 text-center text-xs', isActive(i.to) ? 'font-bold text-brand' : 'text-muted')}>
              {i.label}
            </Link>
          ))}
          <button className={cx('min-h-14 flex-1 text-xs', more ? 'font-bold text-brand' : 'text-muted')} onClick={() => setMore((x) => !x)} aria-expanded={more}>بیشتر</button>
        </div>
        {more && (
          <div className="max-h-[60dvh] overflow-y-auto border-t border-line p-2" onClick={() => setMore(false)}>
            <p className="px-3 py-2 text-xs text-muted">{props.me.name}، {roleText}</p>
            {items.filter((i) => !daily.includes(i)).map((i) => (
              <Link key={i.to} to={i.to} className="flex min-h-11 items-center rounded-lg px-3 text-sm hover:bg-sunken">{i.label}</Link>
            ))}
            <button className="flex min-h-11 w-full items-center rounded-lg px-3 text-sm text-muted" onClick={logout}>خروج</button>
          </div>
        )}
      </nav>
    </div>
  );
}
