# 0018 The «تیره و پرانرژی» look and motion

Date: 2026-12-07. The owner compared three moving sketches (calm and precise; dark and energetic; construction site) and chose «ب · تیره و پرانرژی».

## Decision
- Night is what a person sees before choosing (cookie values light, dark, system; no cookie means dark). «روز» and «مثل گوشی» remain in Settings → «ظاهر».
- Surfaces: graphite (#0f1114 page, #1b1e23 card, #2a2e35 sunken) by night; a cool light set by day. Cards are 22 px round, buttons 16 px, switches and pills fully round.
- The default company colour is lime (#c8ff5a by night, #3f6b00 by day, both pass 4.5:1 in the contrast test); the other eight colours stay.
- Dashboard: a «تهاتر | خرید نقدی» sliding switch, a large brand-coloured money figure that counts up once, a ring of obligations done, a bento row of four numbers, then the obligations bar and the stage list of the chosen kind.
- Bottom bar floats above the page with the active place on a pill. The board's kind switch uses the same sliding switch.
- Motion (client/src/app.css, client/src/lib/motion.ts): cards rise in one after another on a page's first paint, numbers count once, rings draw once, presses shrink slightly, toasts rise, dialogs slide in; all of it is off under «reduce motion» and none of it replays on a data reload. Nothing moves longer than 0.9 s.

## Why
Phone first, mostly in offices and sites in the evening; one strong colour on graphite reads fast and looks unlike the usual generated admin panel. Motion is used to show change (a number arriving, work done), not decoration.
