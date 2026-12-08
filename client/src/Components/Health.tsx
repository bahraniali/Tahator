/**
 * The health score of a contract as one bar with its number and word («خوب», «نیازمند توجه», «در خطر»), plus late and received counts.
 *
 * Rules: the score comes from the server; nothing is shown when there are no obligations yet.
 * Never: colours without the word beside them.
 */
import { cx } from './ui.tsx';

export interface Health { score: number | null; word: string | null; total: number; late: number; received: number }

export function HealthBar(props: { h?: Health | null }) {
  const h = props.h;
  if (!h || h.score == null) return null;
  const tone = h.score >= 80 ? 'bg-ok' : h.score >= 50 ? 'bg-warn' : 'bg-bad';
  return (
    <div className="mb-3" role="img" aria-label={`سلامت قرارداد ${h.score.toLocaleString('fa-IR')} از ۱۰۰، ${h.word}`}>
      <div className="flex items-baseline justify-between text-sm">
        <span>سلامت قرارداد: <b>{h.word}</b></span>
        <span className="num-tab font-bold">{h.score.toLocaleString('fa-IR')}<span className="text-xs text-muted"> / ۱۰۰</span></span>
      </div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-sunken"><div className={cx('h-full', tone)} style={{ width: `${h.score}%` }} /></div>
      <p className="mt-1 text-xs text-muted">{h.total.toLocaleString('fa-IR')} تعهد · {h.late.toLocaleString('fa-IR')} دیرکرد · {h.received.toLocaleString('fa-IR')} دریافت تأییدشده</p>
    </div>
  );
}
