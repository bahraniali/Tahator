/**
 * Sign-in for staff and parties: one form, one generic error, password managers welcome.
 *
 * Rules: the same message for a wrong name or a wrong password; the button shows busy at once.
 * Never: says which of the two was wrong.
 */
import { post, setCsrf } from '../lib/api.ts';
import { Link } from '../lib/router.tsx';
import { Button, Field, FormError, Input, useForm } from '../Components/ui.tsx';

export function Login(props: { onDone: () => void; firstRun?: boolean }) {
  const f = useForm({ username: '', password: '' });
  const submit = f.submit(async (v) => {
    const r = await post<{ csrf: string }>('auth.login', {}, v);
    setCsrf(r.csrf);
    props.onDone();
  });
  return (
    <div className="flex min-h-dvh items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-card border border-line bg-surface p-6">
        <div>
          <h1 className="text-xl font-bold">ورود به سامانه تهاتر</h1>
          <p className="mt-1 text-sm text-muted">نام کاربری و رمزی را که مجموعه به شما داده وارد کنید.</p>
        </div>
        <Field label="نام کاربری" id="username" error={f.errors.username}>
          <Input id="username" name="username" value={f.values.username} onChange={(v) => f.set('username', v)} autoComplete="username" dir="ltr" required />
        </Field>
        <Field label="رمز" id="password" error={f.errors.password}>
          <Input id="password" name="password" type="password" value={f.values.password} onChange={(v) => f.set('password', v)} autoComplete="current-password" dir="ltr" required />
        </Field>
        {props.firstRun && (
          <p className="rounded-lg bg-brand-soft p-3 text-sm">سامانه هنوز راه‌اندازی نشده. <Link to="/setup" className="font-medium underline">راه‌اندازی با کد بله</Link></p>
        )}
        <FormError message={f.errors.form} />
        <Button type="submit" busy={f.busy} className="w-full">ورود</Button>
      </form>
    </div>
  );
}
