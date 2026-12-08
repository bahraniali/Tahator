# 0034 One request, several deals; a committee limit; the draft contract on the portal

Date: 2026-12-08. 0.4 phase 5.

## Why
In practice, one builder's request has many needs (HVAC, elevator, facade), and each is won by a different supplier. Each winner signs its own contract and delivers on its own timeline. Until now a request carried at most one deal, or a fractional mother split one asset among children.

The committee also met for every small deal. The owner asked for a limit below which the risk check is automatic.

Parties wanted to read the contract before signing.

## Decision
- **Deal case per winner.**
  - On a top-level barter request (not fractional, with no deal of its own), «معامله با X» opens a deal case: a child case with the builder and the winning supplier. It holds the cards that supplier won (`case_needs.deal_case_id`).
  - Every card in a deal case has a winner, the same one, and belongs to no other deal case.
  - The deal case starts at assessment. Its intake tasks are marked done with «در درخواست مادر انجام شد», because the request already did them.
  - It uses the request's brokerage contract (0033).
  - Its deal starts with the winning quotes as legs (goods and services, supplier to builder, due after the quoted days). The expert adds what the builder gives, then balances.
  - The request itself builds no deal once it has deal cases.
- **Cards follow the deal.**
  - When a deal case enters execution (its contract is signed), its open cards become «resolved».
  - When a deal case is cancelled or rejected, its open cards go back to the request with their winner kept, so another deal case can take them.
  - A new `ENDED` hook runs for rejected and cancelled cases.
- **The request closes by itself** once it has deal cases, none is still active, and no card is open (each is resolved or dropped). It closes when the last deal case finishes or the last card is dropped.
- **Committee limit.**
  - The setting is `committee_limit_rials`, on Settings → «نقش‌ها» (`settings.write`). 0 means every deal goes to the committee.
  - The barter template v3 marks the committee stage `skipWhen: below_committee_limit`. The stage is skipped when every draft deal of the case is balanced, its size (the most any one party gives) is at or below the limit, and no party is above its own score limit.
  - On reaching the contract stage, such deals are approved. A committee decision row is written with `automatic = 1` and the reason, by the person who moved the case.
- **Draft contract on the portal.** While a deal's first contract is still a draft, its parties read the text on the portal («پیش‌نویس قرارداد (نسخه n)»). Once it is signed, the portal shows the signed contract instead. Amendments keep their accept/reject flow.
