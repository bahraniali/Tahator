# 0045 The dashboard shows the work before an agreement

Date: 2026-12-14. The owner wrote that until the first running deal the dashboard is useless: everything is zero while the team is busy
with the work before an agreement. The UX designer and the agile manager (team note «نظر تیم») proposed a funnel from request to
agreement, the items stuck with their age and owner, hiding zero tiles, and a start guide when nothing is recorded.

## Decision
- The summary gains `before`: requests waiting for review (count and the oldest one's age in days), open needs grouped as
  «در قیمت‌گیری» (ask, waiting for offers, declined), «نزد سازنده» (send, waiting for the builder) and «آمادهٔ توافق» (liked), and up
  to five needs that have not changed for seven days or more, oldest first, with their step and owner. Someone without `cases.read`
  gets only the request count.
- Before the first agreement or obligation, the card «پیش از توافق» leads the page, the barter/purchase switch, the big number and the
  obligations card are hidden, and only tiles with a non-zero number show. With no request, need or agreement at all, «شروع کار» shows
  three linked steps: register parties, file a request, get prices and make the agreement.
- Once work has started, the page is as before, with «پیش از توافق» under the tiles.
