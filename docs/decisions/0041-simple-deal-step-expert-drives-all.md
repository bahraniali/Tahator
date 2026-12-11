# 0041 A simple «معامله» step; no risk committee; the case expert moves every step

Date: 2026-12-11. After 0.6.3 the owner asked for a much simpler path after the price and the contract («فرآیند بعد از اعلام قیمت و
قرارداد باید بسیار ساده باشه»), with no risk committee, the pricing expert doing pricing and terms, the leg form («دهنده / گیرنده /
چه می‌دهد») replaced because it misleads, and the admin or the case expert able to move every step without waiting for both sides.
The flow was drawn on the design canvas «مسیر ساده از قیمت تا قرارداد» and checked against the UI/UX Pro Max guidelines (uupm.cc):
44 px targets, errors next to the field, step indicator, colour never alone.

## Decision
- **Path.** The agreement shows four steps: معامله → قرارداد و تضامین → اجرا و تحویل → تسویه. The stored «تأیید» stage stays in
  the template but is always passed (`registerSkipRule` returns true) and is hidden from the progress strip.
- **«معامله».** One screen with three cards:
  1. the deal amount: what the supplier gives (from the liked offer), plus «افزودن کالا یا خدمت دیگر به قرارداد»;
  2. how the builder pays: part of a property by area × price per metre with the appraiser and day (`deals.addProperty`,
     payments.ts), cash, or something else;
  3. the balance: a bar, the difference in toman and who owes it, one-tap «نقد از/به سازنده», «متراژ بیشتر» (prefilled from the
     price per metre) or «روش دیگر…».
  Directions are implied: nobody picks a giver and a receiver. An agreement with other parties falls back to the full deal panel.
- **Approval.** «تأیید مبلغ و مفاد» by the pricing expert (`valuation.write`), the case expert or an admin, on a balanced draft deal
  (`approveTerms`): a committee_decisions row marked `appraiser` (migration 0027), the deal approved, the agreement moves on to the
  contract. Going back to the terms reopens the deal (voids unsigned drafts); refused once a contract is signed.
- **No risk gate.** The qualification score no longer blocks the terms; it stays as information.
- **The expert moves every step.** The case expert (`broker`) gains valuation.write, guarantees.write, obligations.review and
  evidence.write, and may draft the contract (`canActForParty`). Four eyes is dropped where it blocked one person: the drafter records
  the contract signature and the legal review, the sender of evidence may accept it, and staff record «گیرنده دریافت کرد» for a party.
  Every such step keeps who did it in the history and the audit log.

## Why
The owner runs a small team; most agreements are handled by one expert by phone and in person. Waiting for a second person or for a
party that never uses the portal stalled the work.

## Never
- Approves an unbalanced deal or reopens one with a signed contract.
- Lets a party act on another party's rows (portal rules are unchanged).
