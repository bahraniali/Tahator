# 0037 Core reset: needs, offers and agreements instead of the case board

Date: 2026-12-11. 0.6, after the CEO meeting «بازنگری کل ورک‌فلو» (report: project files `reports/tahator-ceo-workflow-reset-meeting.md`). The owner chose option B, «جایگزینی هسته», and asked for the build to start straight away («بله، مستقیم ساخت»).

## Why
- In 0.4–0.5 the work moved through one «پرونده» with a nine-stage board, template tasks, phases, need cards, RFQs, quotes, proformas and child deal cases. Staff had to learn three nested flowcharts.
- Most of the tasks only recorded what a record already shows, such as «قرارداد امضا شد».
- No real person had used it yet.

## Decision
The work is three things: **نیاز → پیشنهاد → توافق**.

**Need (`needs`).**
- A need is one thing a builder needs, optionally for a project.
- Its owner is the builder's account owner («مسئول حساب»).
- A need has exactly one next step, worked out from its records (`needStep`) and never stored: ask for prices, waiting for offers, send to the builder, waiting for the builder, make the agreement.

**Offer (`offers`, versioned).**
- An offer is a supplier's price for a need: goods, services, the property share in basis points, and delivery days.
- It can arrive from the portal, by phone, as a file, from the price list, or from a visit.
- A new price is a new version and needs a one-line reason. An earlier version is never edited.
- Suppliers are asked through `offer_requests`. A supplier sees only its own requests and offers.

**The builder's answer.**
- Staff send offers to the builder. The builder likes or declines each one, in the portal or by phone (staff record it).
- Suppliers stay anonymous («پیشنهاددهندهٔ ۱») until the builder's brokerage contract is signed.

**Agreement (a `cases` row, kind barter or purchase).**
- An agreement is made in one tap from liked offers of one supplier.
- Its deal is built from the offers: goods leg, service leg, and a cash leg for the part not paid in property.
- If no offer has a property share, it is a cash purchase.
- Its five steps are fixed: شرایط توافق → تأیید → قرارداد → اجرا و تحویل → تسویه. Each step has gates written in plain words.
- An agreement moves on by itself when the record that cleared its last gate is made. «مرحلهٔ بعد» stays as a fallback.
- Two agreements can be linked. If one is cancelled, the other is put on hold with «کارشناس تصمیم بگیرد».

**«کارهای من».**
- The list comes from providers only (needs, agreements by stage and role, obligations, disputes, free tasks). There are no stored template tasks.
- Items that wait on someone else are listed separately under «منتظر دیگران».

**Removed:**
- the board and phases, template tasks and their checks, the case wizard;
- RFQs, quotes and proformas;
- child and fractional cases, and `contract_group`.

**Data:** migration 0025 empties the business data, because there was no real data yet.

## Owner's answers (decision cards, 2026-12-11)
- Pilot scope: liquidity, investors and the dispute ladder are off (switches in settings, decision 0036 step 1). Currencies stay on.
- The Product Owner is the real commercial manager, who reviews the pilot with a sales expert.
- Every builder has one account owner. A new need goes to them by default and can be reassigned.
- The brokerage contract is made with **both** sides. Each party signs its own (`mandates.party_id`, `side`, `fee_bp`). An agreement's contract cannot be signed until both are signed.
- Supplier names are shown to the builder after the builder's brokerage contract is signed.
- Cash purchases below the committee limit are approved by the commercial manager (permission `purchases.approve`, four eyes against the agreement's owner). Above the limit the committee decides. A barter below the limit is approved automatically.
- A property valuation is valid for 3 months (`VALUATION_VALID_DAYS = 90`).
- The fee is taken after delivery: on entering settlement, one ledger journal per party, `fee:<deal>:<party>`.
- If a linked agreement is cancelled, the other is held until the expert decides.
- Delivery approval: the inspector approves goods and services, and legal approves share transfers.

## Consequences
- New pages: «نیازها», a need page, «توافق‌ها», an agreement page, «کارهای من». The portal gains «قیمت بدهید» (supplier) and «پیشنهادها برای نیازهای شما» (builder).
- The bottom bar for an expert is کارهای من، نیازها، توافق‌ها، طرف‌ها.
- Staff addresses moved from `/cases/:id` to `/agreements/:id`. The portal keeps `/portal/cases/:id`.
- Permission `procurement.write` is renamed `offers.write`. A new role, «مدیر بازرگانی» (`commercial`), is added.
- Everything has been tested only with test data and headless Chromium. No real person has used it yet.
