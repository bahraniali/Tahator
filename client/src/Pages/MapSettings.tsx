/**
 * Settings → «نقشهٔ نشان»: paste the company's Neshan service key once so the project guide can show the map (decision 0048).
 *
 * Rules: the key is sent once and kept sealed on the server; the page then shows only «روشن» and the key's last four letters;
 *        an empty value turns the map off; the steps to get a key are written here in two lines.
 * Never: shows the saved key, or puts it in the address or the page's data.
 */
import { useState } from 'react';
import { post } from '../lib/api.ts';
import { Badge, Button, Card, ErrorBox, Field, FormError, Input, PageHeader, Skeleton, useForm, useToast } from '../Components/ui.tsx';
import { usePageData } from '../lib/page.ts';
import { NAV_LABEL, UI_LABEL } from '../../../shared/glossary.ts';

interface Status { on: boolean; last4: string | null }

export function MapSettings() {
  const q = usePageData<Status>();
  const toast = useToast();
  const [s, setS] = useState<Status | null>(null);
  const f = useForm({ key: '' });
  const st = s ?? q.data;
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!st) return <Skeleton lines={3} />;
  const off = async () => {
    try { setS(await post<Status>('map.setKey', {}, { key: '' })); toast({ tone: 'ok', text: 'نقشه خاموش شد.' }); } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); }
  };
  return (
    <div className="space-y-3">
      <PageHeader title={NAV_LABEL.map} />
      <Card>
        <p className="mb-3 flex items-center gap-2 text-sm">
          {st.on ? <Badge tone="ok">روشن</Badge> : <Badge>خاموش</Badge>}
          {st.on && st.last4 && <span className="text-muted">کلید ذخیره‌شده با <span dir="ltr">…{st.last4}</span> تمام می‌شود.</span>}
          {!st.on && <span className="text-muted">تا کلید را نگذارید، فرم‌ها فقط فهرست استان و شهر را نشان می‌دهند.</span>}
        </p>
        <ol className="mb-3 list-decimal space-y-1 ps-5 text-sm text-muted">
          <li>در platform.neshan.org وارد شوید و یک «کلید سرویس» (API Key) بسازید که «نقشهٔ ایستا»، «جست‌وجو» و «تبدیل نقطه به آدرس» در آن روشن است.</li>
          <li>کلید را اینجا بچسبانید و ذخیره کنید. کلید فقط روی سرور می‌ماند و به گوشی کسی فرستاده نمی‌شود.</li>
        </ol>
        <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
          setS(await post<Status>('map.setKey', {}, { key: v.key }, key));
          f.setValues({ key: '' });
          toast({ tone: 'ok', text: 'کلید نشان ذخیره شد.' });
        })}>
          <Field label={st.on ? 'کلید تازه (به جای کلید فعلی)' : 'کلید سرویس نشان'} error={f.errors.key}>
            <Input id="map-key" value={f.values.key} onChange={(v) => f.set('key', v)} dir="ltr" autoComplete="off" placeholder="service.…" />
          </Field>
          <FormError message={f.errors.form} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" busy={f.busy} disabled={!f.values.key.trim()}>{UI_LABEL.save}</Button>
            {st.on && <Button variant="secondary" onClick={() => void off()}>خاموش کردن نقشه</Button>}
          </div>
        </form>
      </Card>
    </div>
  );
}
