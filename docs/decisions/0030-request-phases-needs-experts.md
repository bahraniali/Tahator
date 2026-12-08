# 0030 A case starts as a request: four phases, need cards, chosen experts

Date: 2026-12-08. 0.4 phase 1 (owner approved the six-phase plan in the Claude Doc «برنامهٔ نسخهٔ بعد: فازبندی اصلاح محصول»).

## Why
In the meeting with the owner and the commercial manager, three problems came up:
- Staff could issue a quote or build a deal while the case was still in «ارزیابی اولیه».
- Stages moved by ticking tasks («کارگزار انتخاب شد» without choosing anyone).
- Opening a case forced a counterparty that is not known yet.

## Decision
- **The case starts as a request.** A request belongs to one project. The project's builder joins the case by itself. No supplier is asked for. The title defaults to «درخواست» plus the project name.
- **Need cards.** A request holds need cards (`case_needs`), one per item:
  - barter, cash or both;
  - for barter, against this project's property or against another asset;
  - an optional category, quantity, rough value and note.
  A card is never deleted. It is dropped with a reason and can be opened again.
- **Case experts.** A case has one or more experts (`case_experts`), chosen by name. Anyone acting as «کارشناس پرونده» (the ready role, a role based on it, or an admin) can be chosen. Nobody is chosen by default.
- **Today list.** Expert tasks reach only the chosen experts. While no expert is chosen, they reach every expert.
- **New role «کارشناس پذیرش» (`intake`).** This person opens requests, adds projects and need cards, and chooses experts. They never build deals or touch money.
- **Renames.** `broker` is labelled «کارشناس پرونده».
- **Four phases.** The board shows four columns: درخواست، ارزیابی، توافق، پایش. Board templates v2 give each stage a `phase`. Stage keys stay the same, so gates, hooks and automatic ticks keep working.
  - Barter stages: ثبت درخواست → ارزیابی سازنده → ساختن معامله → کمیته ریسک → قرارداد → اجرا → تحویل و انتقال → تسویه و بستن.
  - Purchase stages: ثبت نیاز خرید → استعلام قیمت → انتخاب تأمین‌کننده → قرارداد → تحویل و پایش → تسویه.
  - The old «ارزیابی اولیه» stage is merged into the request. A request leaves «ثبت درخواست» only with an expert, an open need card, and (for barter) a project and a builder.
  - Assessment is no longer skipped automatically. Its score task ticks itself when the scores already exist.
  - A supplier joins in the agreement phase and is checked by the same qualification rule before the committee.
- **Tasks tick from records.** A template task is `auto` (the system ticks it when its record exists and there is no «انجام شد») or `note` (a person finishes it with a one-line note, stored on the task).
  - Task checks (`registerTaskCheck`) tick `auto` tasks whose record existed before the stage began.
  - Mandatory `auto` tasks have a check. Other `auto` tasks are progress marks, because the stage gate already carries the rule.
- **Work waits for its phase, on the server and on the page.**
  - A deal and a quote need the agreement phase. An RFQ needs the assessment phase.
  - The case page shows those tabs as «(بسته)» with the phase that opens them.
- **One task list.** The stage's tasks and the case's own tasks (decision 0027) are shown in one list.
- **Test data reset.** The owner said all data so far is test data. Migration 0018 empties the business data once and keeps users, roles, settings, categories, currencies and templates.
  - From the go-live day on, no update deletes data.

## Not done (later phases of the plan)
- Builder and supplier profile fields, scoring per role, the referrer («معرف») role: phase 2.
- An RFQ per need card for barter, and an anonymous comparison in the builder portal: phase 3.
- Mandate contract, fee and property valuation with validity: phase 4.
- Several deals per request, built from winning offers. Closing a request when every card is resolved: phase 5. Until then a case has one deal, as before.
- Removing the old requests page and the v1 templates: phase 6.
