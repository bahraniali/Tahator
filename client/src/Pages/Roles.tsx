/**
 * Settings → «نقش‌ها»: each staff role with how many people hold it and what it may do, grouped; the portal last.
 *
 * Rules: read-only and built from the server's own permission table (the same one that guards every route), so it cannot disagree;
 *        roles are given to people on «کاربران».
 * Never: decides a permission here; shows permissions a role does not have as if it had them.
 */
import { usePageData } from '../lib/page.ts';
import { Icon } from '../lib/icons.tsx';
import { Card, cx, ErrorBox, PageHeader, Skeleton } from '../Components/ui.tsx';
import { Link } from '../lib/router.tsx';
import { NAV_LABEL, PERMISSION_GROUPS, PERMISSION_LABEL, STAFF_ROLE_LABEL } from '../../../shared/glossary.ts';

interface Data { roles: { role: string; people: number; permissions: string[] }[]; portal: { people: number } }

function People(props: { n: number }) {
  return (
    <span className={cx('flex items-center gap-1 text-sm', props.n ? 'text-muted' : 'text-muted opacity-60')}>
      <Icon of="users" size="badge" /> <span className="num-tab">{props.n.toLocaleString('fa-IR')}</span>
    </span>
  );
}

export function Roles() {
  const q = usePageData<Data>();
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  return (
    <div className="space-y-3">
      <PageHeader title={NAV_LABEL.roles} actions={<Link to="/users" className="flex min-h-11 items-center gap-1 px-2 text-sm font-semibold text-brand"><Icon of="users" /> {NAV_LABEL.users}</Link>} />
      {!q.data ? <Skeleton lines={6} /> : (
        <div className="grid gap-3 md:grid-cols-2">
          {q.data.roles.map((r) => (
            <Card key={r.role}>
              <div className="mb-2 flex items-center justify-between">
                <h2 className="font-bold">{STAFF_ROLE_LABEL[r.role] ?? r.role}</h2>
                <People n={r.people} />
              </div>
              {r.role === 'admin' ? <p className="flex items-center gap-2 text-sm"><Icon of="selected" size="badge" /> همهٔ کارها</p> : (
              <div className="space-y-2">
                {PERMISSION_GROUPS.map((g) => {
                  const has = g.perms.filter((p) => r.permissions.includes(p));
                  if (!has.length) return null;
                  return (
                    <div key={g.label} className="flex gap-2 text-sm">
                      <span className="w-24 shrink-0 text-muted">{g.label}</span>
                      <span className="flex flex-wrap content-start items-start gap-1">
                        {has.map((p) => <span key={p} className="rounded-full bg-sunken px-2 py-0.5 text-xs">{PERMISSION_LABEL[p] ?? p}</span>)}
                      </span>
                    </div>
                  );
                })}
              </div>
              )}
            </Card>
          ))}
          <Card>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-bold">درگاه طرف‌ها</h2>
              <People n={q.data.portal.people} />
            </div>
            <p className="flex items-center gap-2 text-sm"><Icon of="cases" size="badge" /> فقط پرونده‌های طرف خودش</p>
            <p className="mt-1 flex items-center gap-2 text-sm"><Icon of="camera" size="badge" /> {PERMISSION_LABEL['evidence.write']}</p>
          </Card>
        </div>
      )}
    </div>
  );
}
