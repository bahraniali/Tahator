# 0010 Ledger accounts and staged release of shares
- Date: 2026-12-07
- Status: accepted
## Decision
Double-entry, append-only (triggers refuse update and delete). A positive balance means the holder is owed. An accepted delivery of value V by A to B posts A +V (minus retention to retention:A) and B −V; a balanced deal therefore ends at zero for every party, which is the settlement gate. Disputes move accepted value into suspense:<id>; compensation is an adjustment plus a payment obligation; buyback books its discount; transfers assign the claim. Investor money: capital:<id> and pool; positions: position:<id>; platform income: platform:fees. A holder's provisional share is released in proportion to its accepted value minus retention still held.
## Measured
Tests prove zero balances after a full barter, after compensation, after buyback and transfer, and a balanced organisation ledger after positions open and close.
