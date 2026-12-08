# 0033 The builder's brokerage contract, a property valuation that expires, the referrer's commission

Date: 2026-12-08. 0.4 phase 4.

## Why
The meeting raised three points:
- **The brokerage contract.** The company works for the builder under a brokerage contract («قرارداد کارگزاری») with a fee. Before it is signed, the builder must not learn who the suppliers are, and no deal is built.
- **Valuations expire.** An appraiser's valuation of a unit or a project holds for a limited time; an old valuation must not price a share in a new deal.
- **Referrers are paid.** The agent who introduced the builder is owed a commission when a deal is signed.

## Decision
- **Brokerage contract (`mandates`).**
  - There is one contract per top-level barter request, with the case's builder, holding the fee in basis points (0–20 %) and its scope.
  - The expert drafts it (`deals.write`) and may change it while it is a draft.
  - The builder signs on paper. Someone other than the drafter records the signature (`contracts.write`, four eyes). After that the contract does not change.
  - A child case uses its top parent's contract.
- **What waits on the contract.**
  - `createDeal` in a barter case refuses until the contract is signed.
  - The builder's portal shows supplier names in its quote comparison only after the signature (`supplierNamesVisible`, decision 0032).
- **Property valuation.**
  - An appraiser (`valuation.write`) values a unit or a whole project with a value and a last valid day, which must be after today (`valuations.valid_until`; subject `project` added).
  - An asset share leg needs a valuation still valid today: the asset's own, or else its project's.
  - The project page shows the newest valuation of the project and of each unit, with valid or expired, and «کارشناسی تازه» for appraisers.
  - Valuations of legs inside a deal stay as before (no expiry).
- **Referrer's commission.**
  - It is posted when the deal's first contract is signed (the deal moves from approved to contracted), in the same transaction.
  - It is computed on what the case's builder gives in the deal (the sum of its outgoing legs) × the referrer's `commission_bp`, rounded down.
  - The journal is `referrer_commission`, with lines platform:fees −X and party:<referrer> +X and ref `referrer:<deal>`, so it is written once. An amendment pays nothing.
  - Nothing is posted without a referrer, a commission or a value.

## Not done here
- The company's own fee is not posted to the ledger yet. It stays a term of the contract.
- The portal does not yet show the referrer what it is owed.
