# 0038 One work list per agreement stage

Date: 2026-12-11. 0.6.1, after the owner used 0.6.0 on the phone. Owner's words: «بخش ثبت نیازها خیلی خوب شده، ولی هنوز ورک‌فلوی رسیدن به قرارداد گمراه‌کننده است».

Inputs:
- the owner's screenshot of «آسانسور ۲» at the contract stage;
- the handoff from the ChatGPT review (`TAHATOR-CLAUDE-HANDOFF.md`);
- that review's header patch.

## Why
- The stage card said only «قرارداد هنوز امضا نشده». It did not say who should act, where, or with which button.
- The brokerage contracts, the draft contract and the guarantee were in three different places.
- «مرحلهٔ بعد» looked active while it was blocked.
- «کارهای من» and the page used two different rules for whose turn it was.

## Decision
- **Header** (the review's patch): one row of the five steps. The tabs are replaced by expandable sections on the same page. The section for the current stage opens by itself, and the old `?tab=` links open their section.
- **One server list per stage** (`server/src/domain/work/agreementWork.ts`). Each row has:
  - what has to be done;
  - whose job it is (a role, or the agreement's owner);
  - whether it is done;
  - which earlier row it waits for;
  - whether the viewer may do it, after permission and four eyes (the drafter of a contract or of a brokerage contract does not record its signature);
  - whether it is the viewer's job;
  - where it is done.
- **The page and «کارهای من»** both read this list.
- **The line on top** says «نوبت شما: …» or «منتظر [نقش]: …».
- **Every row has its own button on the page.** It opens the matching section, the brokerage contract inline, or the commercial manager's approval inline.
- **The brokerage contracts of both parties** show from the terms stage on, as work that can be done early.
- **«مرحلهٔ بعد» is gone from the daily view:**
  - The terms stage ends with the owner's «فرستادن برای تأیید».
  - Settlement ends with «بستن توافق».
  - The other stages move on by themselves.
  - Hold, back and exit sit under «کارهای دیگر».
- **A guarantee received after signing** is now the record that starts execution, once (`addGuarantee` → `moveOnIfReady`).

## Next (handoff step 3)
Shorten contract drafting: a preview of the approved template, filled in, and one tap to record the draft. A change of amount, due day or share sends the agreement back to terms and asks for approval again.
