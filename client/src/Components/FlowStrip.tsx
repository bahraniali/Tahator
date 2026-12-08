/**
 * One need card's own flowchart (decision 0036): استعلام › پیشنهادها › برنده › قرارداد › تحویل, the current step highlighted,
 * then the next step and who it waits on (staff) or a plain sentence (portal).
 *
 * Rules: labels come from NEED_FLOW_LABEL; the strip wraps on a narrow phone instead of scrolling.
 * Never: shows a supplier's name on the portal before the brokerage contract (the caller passes the words).
 */
import { NEED_FLOW_LABEL } from '../../../shared/glossary.ts';

export interface Flow { step: keyof typeof NEED_FLOW_LABEL | null; waitingOn: string | null; next: string | null }

const FLOW = Object.entries(NEED_FLOW_LABEL).filter(([k]) => k !== 'done') as [keyof typeof NEED_FLOW_LABEL, string][];

/** One card's own flowchart: استعلام › پیشنهادها › برنده › قرارداد › تحویل, then who it waits on and the next step. */
export function FlowStrip(props: { flow: Flow }) {
  const at = props.flow.step === 'done' ? FLOW.length : FLOW.findIndex(([k]) => k === props.flow.step);
  return (
    <div className="mt-2">
      <ol className="flex flex-wrap items-center gap-0.5 text-[11px]" aria-label="مسیر این نیاز">
        {FLOW.map(([k, label], i) => (
          <li key={k} aria-current={i === at ? 'step' : undefined} className="flex items-center gap-0.5">
            {i > 0 && <span aria-hidden="true" className="text-muted">‹</span>}
            <span className={`rounded-full px-2 py-0.5 ${i < at ? 'bg-ok-soft text-ok' : i === at ? 'bg-brand font-semibold text-on-brand' : 'bg-sunken text-muted'}`}>{label}</span>
          </li>
        ))}
      </ol>
      {props.flow.step === 'done' ? <p className="mt-1 text-xs text-ok">{NEED_FLOW_LABEL.done}</p>
        : props.flow.next && <p className="mt-1 text-xs text-muted">قدم بعد: <span className="text-ink">{props.flow.next}</span>{props.flow.waitingOn && ` · با ${props.flow.waitingOn}`}</p>}
    </div>
  );
}

