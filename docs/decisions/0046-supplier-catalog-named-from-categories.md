# 0046 «کاتالوگ تأمین‌کنندگان»: items named from the category table, kept on the supplier's page

Date: 2026-12-14. The owner asked what «کالا و خدمات» is for: a shop, stock, or part of barter? It is the suppliers' catalog: what each
supplier can give with cash and barter prices. It feeds «whom to ask for a price», the price list and deal legs (a package splits into
goods and service legs). It holds no stock. The owner agreed to rename it and group it by category, and asked: «اضافه و کم شدن کاتالوگ رو
در پروفایل تامین کننده هم ببینیم. عنوان‌هایش از دسته‌بندی‌های تنظیمات بیاید.»

## Decision
- The menu and page are «کاتالوگ تأمین‌کنندگان», grouped by the top category in the order of the category table.
- A new item is picked from the category table; its name is the item's name plus an optional spec («میلگرد، سایز ۱۴»). The form has no
  free-text title. Older items keep their titles.
- A supplier's page has a «کاتالوگ» card: its items by group, «قلم تازه» for that supplier, «برداشتن از کاتالوگ» (undo in the toast)
  and «برداشته‌شده‌ها» with «برگرداندن». Items are switched off (`offerings.active`), never deleted, because deals and prices point at
  them; a switched-off item leaves the catalog page and matching. Both changes are audited with the supplier's id.
