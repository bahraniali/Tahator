# 0031 What we know about the people we deal with: profiles, referrers, a score per role, project facts

Date: 2026-12-08. 0.4 phase 2 (the owner's six-phase plan, «باقی فازها رو پیش ببر»).

## Why
The meeting listed what intake asks a builder and a supplier on the first call. That covers:
- the address, the manager and the line of work;
- who the company talks to there;
- who introduced them (a real-estate agent is paid a commission);
- the project's usage and stage, its areas and unit value, and what the builder will trade.

The single score used the same five axes for both roles. Yet a builder is judged on its project and on-time delivery, and a supplier on its technical power and capacity.

## Decision
- **Party profile.** A party has an address, a manager name and phone, and an activity. It also has contact people (`party_contacts`: name, job, phone). A contact is a phone-book entry: removing it is undone from the toast, and nothing depends on it.
- **Referrer («معرف»).** This is a new party role.
  - A party may name its referrer (`referrer_party_id`). The referrer must hold the role and cannot refer itself.
  - A referrer has its own commission in basis points (`commission_bp`, 0–10000). The commission is posted to the ledger in phase 4.
  - On the portal, a referrer sees the parties it introduced and only the phase of their top-level requests. It never sees their terms, and it is not a side of those cases.
- **Score per role.** A score is given for one role, and `party_scores.role` stores it.
  - Builder axes: legal, financial, project, history, delivery.
  - Supplier axes: legal, financial, technical, history, capacity.
  - When no role is named, a party that builds is scored as a builder; otherwise it is scored as a supplier.
  - The axes come from the server (`AXES_BY_ROLE`, sent with the party page), so the page never keeps its own list.
- **Project facts.**
  - Usage: residential, commercial, office or mixed.
  - Construction stage: permit … done.
  - Total area, unit count, unit area, the unit value in rials, and a free line on what is open to trade.
  - All are optional and can be edited later.
- **Unit open to trade.** Each asset has a `tradable` flag, on by default. When it is off, `addLeg` refuses the asset with «سازنده این دارایی را برای تهاتر نمی‌دهد». The toggle is undone from the toast.

## Not done here
- The commission is not posted yet (phase 4).
- Valuation expiry for a property is phase 4.
