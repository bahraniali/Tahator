# 0043 One «درخواست‌ها» for everything incoming; a need is one item of a request; the request wizard

Date: 2026-12-14. The owner found that «نیازها» and «درخواست‌های رسیده» overlap: a request already covers a need, but also an offer to
sell goods and the like, and the two made two paths. After the product review (team note «نظر تیم») the owner said: «می‌خوام نیاز و
درخواست‌های رسیده ادغام بشه … اگر فقط درخواست داشته باشیم و دیفالت درخواست نیاز به کالا یا خدمت باشه» and asked how several needs fit
in one request. For the form the owner asked for a wizard «بیشترش با کارت‌های بزرگ» and, from three drawn designs (one question per
screen, a basket of items, ready bundles), chose the combination: the basket as the frame, big cards for the kind and the item, bundles as
an optional shortcut.

## Decision
- **Model.** A request is the envelope: party, project, kind, payment (`requests.mode`), urgency, source. Kinds: `need` (default),
  `offer` (a supplier's goods or services), `asset` (property, car, coin, currency, goods on offer). «خرید نقدی» is a need paid in cash;
  old `purchase` rows became `need` + `cash`. A need request holds one to thirty items; each item is a row of `needs` with `request_id`,
  and each runs its own way (price asks, offers, builder's answer, agreement) as before (0037). One agreement may cover several items.
- **Who and when.** A request from the portal, or from staff who cannot work on needs, waits as «تازه» and its items as `needs.status =
  'new'`; accepting it opens them all at once, dropping it (with a reason) drops them. A request filed by an expert starts in progress.
  A need made on its own (an older path) gets its own one-item request, so every need has its request (migration 0029 back-filled them).
  Accepting a supplier's offer adds the item to its activity scope (`party_categories`), so it is suggested for matching needs; an asset
  on offer is noted until asset types exist.
- **Screens.** One menu item «درخواست‌ها» with three tabs: «تازه» (requests to review, with their items), «در جریان» and «بسته»
  (items, the old needs list). «درخواست تازه» everywhere (menu «+ جدید», the lists, the portal) opens the wizard at /requests/new:
  kind as big cards → party and project as cards (staff only) → items as a basket (each added with big tiles: group, item, what exactly,
  how much) with ready bundles (REQUEST_BUNDLES, by item names of the table) → payment as cards, urgency, note, summary. The draft stays on
  the phone until it is sent.

## Consequences
The old one-line forms (new need, new request, portal request) are gone; their routes stay and still accept the old fields. Bundles are
constants for now; they move to Settings with asset types. Tested only with fakes (unit tests and the browser test).
