/**
 * First run on a new server (/setup): the owner types the one-time code that came in Bale, the company name, their own name,
 * a username and a password; the company and the admin are made and the owner lands on the today page, signed in.
 *
 * Rules: one screen, phone first; every field keeps what was typed when an error comes back; Persian or Latin digits both work for the code;
 * once the company exists the page only points to sign-in.
 * Never: shows the code back; asks for anything the server can make itself.
 */
import type { ReactNode } from 'react';
import { post, setCsrf } from '../lib/api.ts';
import { Link, navigate } from '../lib/router.tsx';
import { Button, Empty, Field, FormError, Input, useForm } from '../Components/ui.tsx';

export function Setup(props: { status: { needed: boolean; codeReady: boolean } }) {
  const f = useForm({ code: '', companyName: '', displayName: '', username: '', password: '' });
  const submit = f.submit(async (v) => {
    const r = await post<{ csrf: string }>('setup.complete', {}, v);
    setCsrf(r.csrf);
    navigate('/');
  });
  const frame = (children: ReactNode) => <div className="flex min-h-dvh items-center justify-center p-4"><div className="w-full max-w-sm">{children}</div></div>;

  if (!props.status.needed) {
    return frame(<Empty title="سامانه راه‌اندازی شده است" text="برای کار با سامانه وارد شوید." action={<Link to="/login" className="font-medium text-brand underline">رفتن به صفحهٔ ورود</Link>} />);
  }
  if (!props.status.codeReady) {
    return frame(<Empty title="کد راه‌اندازی هنوز ساخته نشده" text="نصب سرور هنوز تمام نشده یا کد ده بار اشتباه وارد شده است. وقتی بله پیام «سرور آماده است» را فرستاد، این صفحه را دوباره باز کنید." action={<Button variant="secondary" onClick={() => location.reload()}>دوباره ببین</Button>} />);
  }
  return frame(
    <form onSubmit={submit} className="space-y-4 rounded-card border border-line bg-surface p-6">
      <div>
        <h1 className="text-xl font-bold">راه‌اندازی سامانه تهاتر</h1>
        <p className="mt-1 text-sm text-muted">یک بار، برای ساختن مجموعه و حساب مدیر.</p>
      </div>
      <Field label="کد راه‌اندازی" id="code" hint="عددی که بله فرستاده" error={f.errors.code}>
        <Input id="code" name="code" value={f.values.code} onChange={(v) => f.set('code', v)} inputMode="numeric" autoComplete="one-time-code" dir="ltr" required />
      </Field>
      <Field label="نام مجموعه" id="companyName" error={f.errors.name}>
        <Input id="companyName" name="companyName" value={f.values.companyName} onChange={(v) => f.set('companyName', v)} autoComplete="organization" required />
      </Field>
      <Field label="نام شما" id="displayName" error={f.errors.displayName}>
        <Input id="displayName" name="displayName" value={f.values.displayName} onChange={(v) => f.set('displayName', v)} autoComplete="name" required />
      </Field>
      <Field label="نام کاربری" id="username" hint="حروف کوچک انگلیسی یا عدد" error={f.errors.username}>
        <Input id="username" name="username" value={f.values.username} onChange={(v) => f.set('username', v)} autoComplete="username" dir="ltr" required />
      </Field>
      <Field label="رمز" id="password" hint="دست‌کم ۱۰ نویسه؛ گوشی می‌تواند بسازد و نگه دارد" error={f.errors.password}>
        <Input id="password" name="password" type="password" value={f.values.password} onChange={(v) => f.set('password', v)} autoComplete="new-password" dir="ltr" required />
      </Field>
      <FormError message={f.errors.form} />
      <Button type="submit" busy={f.busy} className="w-full">ساختن و ورود</Button>
    </form>,
  );
}
