/**
 * «تنظیمات»: one page with every settings page the person can open (price list, currencies, categories, contracts, users, roles,
 * updates, Bale, appearance), so the side menu keeps only daily work.
 *
 * Rules: the list is settingsItems() from the menu, so a page shows here exactly when the person's role may open it; labels from NAV_LABEL.
 * Never: decides a permission here (each settings page is checked again by the server).
 */
import { Link } from '../lib/router.tsx';
import { Card, Empty, PageHeader } from '../Components/ui.tsx';
import { Icon, type IconName } from '../lib/icons.tsx';
import { settingsItems } from '../Components/Shell.tsx';
import { useMe } from '../main.tsx';
import { NAV_GROUP_LABEL, NAV_LABEL } from '../../../shared/glossary.ts';

export function Settings() {
  const me = useMe();
  const items = settingsItems(me);
  const groups = (['money', 'admin'] as const).map((g) => ({ g, list: items.filter((i) => i.group === g) })).filter((x) => x.list.length);
  return (
    <div>
      <PageHeader title={NAV_LABEL.settings} />
      {!items.length && <Empty icon="settings" title="تنظیمی برای شما نیست" />}
      <div className="space-y-4">
        {groups.map(({ g, list }) => (
          <Card key={g} title={g === 'money' ? NAV_GROUP_LABEL.money : 'سامانه و دسترسی'}>
            <div className="divide-y divide-line">
              {list.map((i) => (
                <Link key={i.key} to={i.to} className="press flex min-h-12 items-center gap-3 px-1 text-sm">
                  <Icon of={(i.icon ?? i.key) as IconName} /> <span className="flex-1 font-medium">{NAV_LABEL[i.key]}</span>
                  <span aria-hidden="true" className="text-muted">‹</span>
                </Link>
              ))}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
