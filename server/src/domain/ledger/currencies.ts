/**
 * Currencies (Settings → «واحدهای پول»): which foreign currencies are on, and finance's rate of the day in rials, with history.
 * An amount in a currency keeps three things: the amount in the currency's smallest unit, the currency and the rate it was booked at;
 * the ledger stays in rials, and the difference at settlement is a separate «سود و زیان ارزی» journal (decision 0026).
 *
 * Rules: rates are entered by hand (no online service is trusted) and never edited; the rate on a day is the newest one on or before it;
 * rials = amount × rate ÷ 10^decimals, rounded to the nearest rial; only prices.write enters rates, only settings.write switches currencies.
 * Never: converts with a rate from the future; books a foreign amount without its rate.
 */
import { audit, nowIso, requirePerm, today, type Actor, type Deps } from '../context.ts';
import { ensure, NotFound } from '../../lib/errors.ts';
import { isValidRials, MAX_RIALS } from '../../../../shared/money.ts';
import { postJournal } from './ledger.ts';
import { idOf } from '../../db/db.ts';

export interface Currency { code: string; name: string; symbol: string; decimals: number; active: boolean }

export async function getCurrency(deps: Deps, code: string): Promise<Currency> {
  const c = await deps.db.q.selectFrom('currencies').select(['code', 'name', 'symbol', 'decimals', 'active']).where('code', '=', code).executeTakeFirst();
  if (!c) throw new NotFound('این واحد پول تعریف نشده.');
  return { ...c, active: !!c.active };
}

/** The rate of a currency on a day (default today), or null when finance has not entered one yet. */
export async function rateOn(deps: Deps, code: string, day = today(deps)): Promise<number | null> {
  const r = await deps.db.q.selectFrom('currency_rates').select('rate_rials').where('code', '=', code).where('day', '<=', day)
    .orderBy('day', 'desc').orderBy('id', 'desc').limit(1).executeTakeFirst();
  return r ? r.rate_rials : null;
}

/** Rials for an amount in a currency at a rate. */
export function toRials(amountMinor: number, rateRials: number, decimals: number): number {
  return Math.round((amountMinor * rateRials) / 10 ** decimals);
}

/** Converts at today's rate; refuses an inactive currency or one without a rate. */
export async function convert(deps: Deps, code: string, amountMinor: number): Promise<{ rials: number; rate: number; currency: Currency }> {
  const c = await getCurrency(deps, code);
  ensure(c.active, `«${c.name}» روشن نیست؛ در تنظیمات ← واحدهای پول روشنش کنید.`, 'currency');
  ensure(Number.isSafeInteger(amountMinor) && amountMinor > 0, 'مبلغ ارزی درست نیست.', 'amountMinor');
  const rate = await rateOn(deps, code);
  ensure(rate, `نرخ امروز «${c.name}» هنوز ثبت نشده.`, 'currency');
  const rials = toRials(amountMinor, rate, c.decimals);
  ensure(isValidRials(rials) && rials > 0, 'مبلغ از سقف بیشتر است.', 'amountMinor');
  return { rials, rate, currency: c };
}

/** «۱۲٬۰۰۰ دلار آمریکا» from an amount in the smallest unit. */
export function showForeign(amountMinor: number, c: Pick<Currency, 'name' | 'decimals'>): string {
  return `${(amountMinor / 10 ** c.decimals).toLocaleString('fa-IR', { maximumFractionDigits: c.decimals })} ${c.name}`;
}

/** Every currency with its latest rate and the last few rates. */
export async function listCurrencies(deps: Deps, actor: Actor) {
  requirePerm(actor, 'cases.read');
  const cs = await deps.db.q.selectFrom('currencies').select(['code', 'name', 'symbol', 'decimals', 'active']).orderBy('active', 'desc').orderBy('code').execute();
  const rates = await deps.db.q.selectFrom('currency_rates').select(['id', 'code', 'rate_rials as rateRials', 'day']).orderBy('day', 'desc').orderBy('id', 'desc').execute();
  return cs.map((c) => ({ ...c, active: !!c.active, rates: rates.filter((r) => r.code === c.code).slice(0, 6).map(({ code: _, ...r }) => r) }));
}

/** Adds a currency (off until switched on). */
export async function addCurrency(deps: Deps, actor: Actor, input: { code: string; name: string; symbol?: string; decimals?: number }): Promise<void> {
  requirePerm(actor, 'settings.write');
  const code = input.code.trim().toUpperCase();
  ensure(/^[A-Z]{3}$/.test(code) && code !== 'IRR', 'کد سه‌حرفی لاتین بنویسید، مثل CNY.', 'code');
  ensure(input.name.trim().length >= 2 && input.name.trim().length <= 40, 'نام را بنویسید.', 'name');
  const d = input.decimals ?? 2;
  ensure(Number.isInteger(d) && d >= 0 && d <= 3, 'رقم اعشار بین ۰ تا ۳ است.', 'decimals');
  ensure(!(await deps.db.q.selectFrom('currencies').select('code').where('code', '=', code).executeTakeFirst()), 'این واحد پول هست.', 'code');
  await deps.db.q.insertInto('currencies').values({ code, name: input.name.trim(), symbol: (input.symbol ?? code).trim().slice(0, 8), decimals: d, active: 0, created_at: nowIso(deps) }).execute();
  await audit(deps, actor, 'currency.add', 'currency', null, { code });
}

/** Switches a currency on or off; off hides it from forms, old amounts keep it. */
export async function setCurrencyActive(deps: Deps, actor: Actor, code: string, active: boolean): Promise<void> {
  requirePerm(actor, 'settings.write');
  await getCurrency(deps, code);
  await deps.db.q.updateTable('currencies').set({ active: active ? 1 : 0 }).where('code', '=', code).execute();
  await audit(deps, actor, active ? 'currency.on' : 'currency.off', 'currency', null, { code });
}

/** Finance enters the rate of a day (default today) in rials for one unit. */
export async function setRate(deps: Deps, actor: Actor, code: string, rateRials: number, day?: string): Promise<number> {
  requirePerm(actor, 'prices.write');
  await getCurrency(deps, code);
  ensure(Number.isSafeInteger(rateRials) && rateRials > 0 && rateRials <= MAX_RIALS, 'نرخ درست نیست.', 'rateRials');
  const d = day || today(deps);
  ensure(/^\d{4}-\d{2}-\d{2}$/.test(d) && d <= today(deps), 'نرخ برای امروز یا روزهای گذشته ثبت می‌شود.', 'day');
  const id = idOf(await deps.db.q.insertInto('currency_rates').values({ code, rate_rials: rateRials, day: d, created_by: actor.userId, created_at: nowIso(deps) }).executeTakeFirstOrThrow());
  await audit(deps, actor, 'currency.rate', 'currency', null, { code, day: d });
  return id;
}

/**
 * Settles a foreign-currency leg at the day's rate: the difference against the booked rate is posted once as «سود و زیان ارزی»
 * between the two parties of the leg (the receiver owes the currency amount). Returns the difference in rials.
 */
export async function settleFxLeg(deps: Deps, actor: Actor, legId: number, rateRials?: number): Promise<number> {
  requirePerm(actor, 'ledger.write');
  return deps.db.tx(async () => {
    const l = await deps.db.q.selectFrom('deal_legs as l').innerJoin('deals as d', 'd.id', 'l.deal_id')
      .select(['l.id', 'l.deal_id', 'l.from_party_id', 'l.to_party_id', 'l.currency', 'l.amount_minor', 'l.rate_rials', 'l.settle_rate_rials', 'l.value_rials', 'd.status'])
      .where('l.id', '=', legId).executeTakeFirst();
    if (!l) throw new NotFound('قلم پیدا نشد.');
    ensure(l.currency && l.amount_minor && l.rate_rials, 'این قلم ارزی نیست.', 'form');
    ensure(l.settle_rate_rials == null, 'این قلم قبلاً تسویهٔ ارزی شده.', 'form');
    ensure(['approved', 'contracted', 'executing', 'delivered', 'settled'].includes(l.status), 'تسویهٔ ارزی بعد از تأیید معامله است.', 'form');
    const c = await getCurrency(deps, l.currency);
    const rate = rateRials ?? (await rateOn(deps, l.currency));
    ensure(rate && Number.isSafeInteger(rate) && rate > 0, `نرخ امروز «${c.name}» ثبت نشده.`, 'rateRials');
    const diff = toRials(l.amount_minor, rate, c.decimals) - l.value_rials;
    await deps.db.q.updateTable('deal_legs').set({ settle_rate_rials: rate }).where('id', '=', l.id).execute();
    if (diff !== 0) {
      await postJournal(deps, actor, { dealId: l.deal_id, kind: 'fx', ref: `fx:leg:${l.id}`, memo: `سود و زیان ارزی — ${showForeign(l.amount_minor, c)}`,
        lines: [{ account: `party:${l.from_party_id}`, amount: diff }, { account: `party:${l.to_party_id}`, amount: -diff }] });
    }
    await audit(deps, actor, 'leg.fx_settle', 'deal_leg', l.id, { rate, diff });
    return diff;
  });
}
