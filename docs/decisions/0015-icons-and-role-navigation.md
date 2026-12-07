# 0015 Tabler icons through one door; a menu for each role; the manager's first page is «داشبورد»
- Date: 2026-12-07 (owner: «کم کردن نوشته‌های صفحات و استفاده از آیکون‌ها؛ داشبورد و آیکون‌ها از tabler.io»; design meeting of four agents, notes in project files design-meeting/meeting-notes.md; owner chose «داشبورد» over «پیشخوان»)
- Status: accepted
## Decision
- Icons: Tabler Icons (MIT) imported per icon, only in client/src/lib/icons.tsx, named by meaning; one meaning has one icon; directional icons are mirrored; sizes bar 24, inline 20, badge 16, empty 48. An icon always sits next to its word; only close may be icon-only. A repo test enforces the single door and no reused icon.
- Navigation: labels in shared/glossary.ts (NAV_LABEL, NAV_GROUP_LABEL). Bottom bar per role, four places plus «بیشتر»: system manager داشبورد · امروز · پرونده‌ها · درخواست‌ها; inspector تأیید مدرک · امروز · پرونده‌ها · طرف‌ها; broker امروز · پرونده‌ها · درخواست‌ها · طرف‌ها. The side menu and «بیشتر» use the groups کار روزانه · طرف‌ها و دارایی‌ها · پول · مدیریت.
- Badges count what waits (nav.counts): the length of the same list the page shows, so they never disagree.
- The two boards become one place «پرونده‌ها» with a تهاتر / خرید نقدی switch.
- The system manager's / is the dashboard (Reports); «امروز» moves to /today for them.
## Consequences
First load grows about 3 KB (130.7 of 220 KB). Next from the meeting: one card anatomy with status pills and the dashboard cards (2), network states and the proof loop (3).
- Work 2 (same meeting): status as one pill (icon + word, STATUS_LABEL), facts as an icon row (MetaRow), dashboard number cards (StatCard) with what needs action first, the obligations bar in four parts that add up (accepted work is no longer also counted as on time), page subtitles and process explanations removed, empty states with an icon and a short title.
- Work 3 (same meeting): a lost connection keeps what is on screen and shows one thin strip «اینترنت وصل نیست · time · دوباره» (client/src/lib/network.ts) instead of a red error box; evidence waiting on the phone shows «منتظر اینترنت» on its own card; «فرستادن مدرک» opens the camera directly; the inspector's «تأیید» is sent after 6 s with «برگرداندن» (sent at once if the page closes), because acceptance releases shares and has no server undo.
