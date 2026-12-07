# 0003 Disputes before the portal; alerts through Bale
- Date: 2026-12-07 (owner chose «اختلاف اول» and messenger «بله»)
- Status: accepted
## Why
A barter that goes wrong without a dispute path costs more than a portal that comes a phase later. The owner and the parties read Bale.
## Decision
Phase 4 (five-step dispute ladder, suspense, outcomes, penalties, evidence bundle) before phase 5 (portal). Alerts are in-app notifications plus a Bale message through the job queue (bot API sendMessage), de-duplicated per obligation and kind.
## Measured
The Bale sender is built but never ran against Bale: tests use a fake notifier. It needs BALE_BOT_TOKEN on the server and each user's chat id.
## Consequences
Until the token is set, alerts appear only inside the app; the server logs a warning at start.
