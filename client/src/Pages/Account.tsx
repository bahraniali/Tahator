/**
 * «حساب من»: everyone changes their own password here (the current one first); a party also finds the Bale link and «داده‌های من».
 * Parties have no «تنظیمات» and no «ظاهر» (owner, 2026-12-15); day and night is one button in the menu beside «خروج».
 *
 * Rules: the server checks the current password and counts a wrong one toward the sign-in lock; other sessions end after a change.
 * Never: shows or keeps a password after the form is sent.
 */
import { href, post } from '../lib/api.ts';
import { Link } from '../lib/router.tsx';
import { Button, Card, Field, FormError, Input, PageHeader, useForm, useToast } from '../Components/ui.tsx';
import { Icon } from '../lib/icons.tsx';
import { useMe } from '../main.tsx';
import { NAV_LABEL } from '../../../shared/glossary.ts';

export function Account() {
  const me = useMe();
  const toast = useToast();
  const blank = { current: '', next: '', again: '' };
  const f = useForm(blank);
  const mismatch = !!f.values.again && f.values.again !== f.values.next;
  const save = f.submit(async (v, key) => {
    await post('account.password', {}, { current: v.current, next: v.next }, key);
    f.setValues(blank);
    toast({ tone: 'ok', text: 'رمز عوض شد. در گوشی‌ها و رایانه‌های دیگر باید دوباره وارد شوید.' });
  });
  return (
    <div className="space-y-4">
      <PageHeader title={NAV_LABEL.account} subtitle={me.name} />
      <Card title="تغییر رمز">
        <form className="space-y-3" onSubmit={save}>
          <Field label="رمز فعلی" error={f.errors.current}><Input id="acc-current" type="password" autoComplete="current-password" dir="ltr" value={f.values.current} onChange={(v) => f.set('current', v)} /></Field>
          <Field label="رمز تازه" hint="دست‌کم ۱۰ نویسه" error={f.errors.next}><Input id="acc-next" type="password" autoComplete="new-password" dir="ltr" value={f.values.next} onChange={(v) => f.set('next', v)} /></Field>
          <Field label="تکرار رمز تازه" error={mismatch ? 'دو رمز تازه یکی نیستند.' : undefined}><Input id="acc-again" type="password" autoComplete="new-password" dir="ltr" value={f.values.again} onChange={(v) => f.set('again', v)} /></Field>
          <FormError message={f.errors.form} />
          <Button type="submit" icon="password" busy={f.busy} disabled={!f.values.current || f.values.next.length < 10 || f.values.next !== f.values.again}>عوض کردن رمز</Button>
        </form>
      </Card>
      <Card>
        <div className="divide-y divide-line">
          <Link to="/settings/bale" className="press flex min-h-12 items-center gap-3 px-1 text-sm"><Icon of="bale" /><span className="flex-1 font-medium">{NAV_LABEL.bale}</span><span aria-hidden="true" className="text-muted">‹</span></Link>
          {me.kind === 'party' && <a href={href('portal.export')} download className="press flex min-h-12 items-center gap-3 px-1 text-sm"><Icon of="download" /><span className="flex-1 font-medium">دریافت همهٔ داده‌های من</span></a>}
        </div>
      </Card>
    </div>
  );
}
