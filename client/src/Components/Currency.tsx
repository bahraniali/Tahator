/**
 * Foreign amounts in forms: a currency picker (rial plus the currencies switched on) and an amount in that currency,
 * turned into the smallest unit (cents) for the server, which converts at the day's rate.
 *
 * Rules: rial is the default and keeps using MoneyInput; a currency without today's rate is shown but says so.
 * Never: converts on the device; the server's rate is the only one.
 */
import { get } from '../lib/api.ts';
import { Field, Input, MoneyInput, Select, useLoad } from './ui.tsx';

export interface CurrencyRow { code: string; name: string; symbol: string; decimals: number; active: boolean; rates: { id: number; rateRials: number; day: string }[] }

export const RIAL = '';

/** The currencies that are switched on. */
export function useCurrencies() {
  const q = useLoad(() => get<CurrencyRow[]>('currencies.list'), []);
  return (q.data ?? []).filter((c) => c.active);
}

const toLatin = (s: string) => s.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٫,]/g, '.').replace(/[٬\s]/g, '');

/** «1250.5» in dollars → 125050 cents; null when empty or not a number. */
export function toMinor(text: string, decimals: number): number | null {
  const t = toLatin(text);
  if (!t || !/^\d+(\.\d+)?$/.test(t)) return null;
  return Math.round(Number(t) * 10 ** decimals);
}

/** A currency choice and an amount: rials through MoneyInput, a foreign currency as a decimal. */
export function AmountField(props: {
  label: string; error?: string; currencies: CurrencyRow[];
  currency: string; onCurrency: (code: string) => void;
  rials: number | null; onRials: (v: number | null) => void;
  foreign: string; onForeign: (v: string) => void;
}) {
  const cur = props.currencies.find((c) => c.code === props.currency);
  return (
    <>
      {props.currencies.length > 0 && (
        <Field label="واحد پول">
          <Select value={props.currency} onChange={props.onCurrency} options={[{ value: RIAL, label: 'تومان' }, ...props.currencies.map((c) => ({ value: c.code, label: c.name }))]} />
        </Field>
      )}
      <Field label={cur ? `${props.label} (${cur.name})` : props.label} error={props.error}
        hint={cur ? (cur.rates[0] ? `نرخ ${cur.rates[0].day}: ${(cur.rates[0].rateRials / 10).toLocaleString('fa-IR')} تومان` : 'نرخ امروز هنوز ثبت نشده.') : undefined}>
        {cur ? <Input value={props.foreign} onChange={props.onForeign} inputMode="decimal" dir="ltr" /> : <MoneyInput rials={props.rials} onChange={props.onRials} />}
      </Field>
    </>
  );
}
