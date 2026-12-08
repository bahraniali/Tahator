/**
 * Where each need card stands in its own flowchart (استعلام، پیشنهادها، برنده، قرارداد، تحویل، انجام شد), who it waits on and
 * the next step; and the one timeline of a case (ثبت، قرارداد کارگزاری و ارزیابی، تأمین نیازها، بستن) or of a contract (decision 0036).
 *
 * Rules: pure functions over rows the caller already read; a card past its winner follows the stage of its contract
 * (its deal case, or the case itself for a purchase or a request with its own deal); a dropped card has no step.
 * Never: reads the database; decides anything the gates decide (it only describes).
 */
import { NEED_FLOW_LABEL } from '../../../../shared/glossary.ts';

export type FlowStep = keyof typeof NEED_FLOW_LABEL;
export const FLOW_STEPS = Object.keys(NEED_FLOW_LABEL) as FlowStep[];

export interface FlowInput {
  status: string; rfqId: number | null; quoteCount: number; awardedQuoteId: number | null; winnerName: string | null;
  /** The stage and status of the case that carries this card's contract, once it has one. */
  contractStage: string | null; contractStatus: string | null;
}
export interface Flow { step: FlowStep | null; waitingOn: string | null; next: string | null }

const CONTRACT_STAGE: Record<string, [string, string]> = {
  intake: ['کارشناس', 'شروع قرارداد'], qualification: ['ارزیاب ریسک', 'ارزیابی تأمین‌کننده'], structuring: ['کارشناس', 'اقلام و تراز معامله'],
  committee: ['کمیته ریسک', 'مصوبهٔ کمیته'], award: ['کارشناس', 'انتخاب تأمین‌کننده'], contract: ['حقوقی', 'امضای قرارداد و دریافت ضمانت'],
};
const DELIVERY_STAGE: Record<string, [string, string]> = {
  execution: ['تأمین‌کننده و ناظر', 'انجام و تأیید تعهدها'], handover: ['حقوقی', 'صورت‌جلسه و انتقال'], settlement: ['مالی', 'تسویه'],
};

/** The step of one need card. */
export function needFlow(n: FlowInput): Flow {
  if (n.status === 'dropped') return { step: null, waitingOn: null, next: null };
  if (n.contractStage) {
    if (n.contractStatus === 'closed') return { step: 'done', waitingOn: null, next: null };
    const c = CONTRACT_STAGE[n.contractStage];
    if (c) return { step: 'contract', waitingOn: c[0], next: c[1] };
    const d = DELIVERY_STAGE[n.contractStage];
    if (d) return { step: 'delivery', waitingOn: d[0], next: d[1] };
  }
  if (n.awardedQuoteId) return { step: 'winner', waitingOn: 'کارشناس', next: `ساختن قرارداد با ${n.winnerName ?? 'برنده'}` };
  if (n.rfqId) return n.quoteCount ? { step: 'quotes', waitingOn: 'کارشناس', next: 'بررسی قیمت و انتخاب برنده' } : { step: 'quotes', waitingOn: 'تأمین‌کننده‌ها', next: 'رسیدن پیشنهاد' };
  return { step: 'rfq', waitingOn: 'کارشناس', next: 'فرستادن استعلام' };
}

export type StepState = 'done' | 'current' | 'todo';
export interface TimelineStep { key: string; name: string; state: StepState; detail: string | null }

/** Marks the first step that is not done as current. */
export function markCurrent(steps: { key: string; name: string; done: boolean; detail?: string | null }[], ended: boolean): TimelineStep[] {
  const first = ended ? -1 : steps.findIndex((s) => !s.done);
  return steps.map((s, i) => ({ key: s.key, name: s.name, detail: s.detail ?? null, state: s.done || ended ? 'done' : i === first ? 'current' : 'todo' }));
}
