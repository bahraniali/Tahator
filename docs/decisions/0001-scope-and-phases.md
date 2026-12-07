# 0001 Scope and phases: barter and cash purchasing on one board
- Date: 2026-12-07 (owner: «از فاز یک تا فاز نهایی ساخت رو شروع کن / در فاز آخر به من گزارش بده»)
- Status: accepted
## Why
The owner wants one platform for construction barter (goods and services against units and other assets, mixed with cash, one unit split among several suppliers) and for ordinary cash purchasing with contract monitoring. There are no active barter cases today, only experience, so the first real use is likely a cash purchase.
## Decision
Phases: 0 base; 1 cases and board; 2 deals, ledger, contracts, purchasing; 3 execution and monitoring; 4 disputes and closing; 5 party portal; 6 liquidity, intermediary, fractional, matching. Barter and purchase share the board machinery (templates, gates, obligations, ledger); purchase has its own template (RFQ → award → contract → delivery → settlement).
## Measured
All six phases built; 45 server tests and a phone-size browser test pass (see progress.md).
## Consequences
Business gates (lawyer-approved contract text, first real deals, Bale bot token, a real server) are outside the code and still open.
## Decided by the build thread; to review
Barter types and their extra tasks (cash schedule, service schedule, asset documents, co-ownership) were chosen from the product review, not from interviews.
