# 0042 Lessons from the Kashi design system; parking, storerooms, shared spaces and floors to scale in «پروژه تازه»

Date: 2026-12-14. The owner asked to evaluate the Kashi design system (github.com/Sepantapouya/Kashi, MIT). The answer was not to adopt
it (two months old, one author, its own tokens, font, icons and built-in words clash with decisions 0015/0016 and glossary.ts; its CSS is
67 KB gzip), but to build what it does well. The owner then said «همه رو بساز در نسخه بعد» and, with a photo of the wizard, asked for
floors that can be added, parking spaces and storerooms with a price for each, unit cells as wide as their area («سلول ۲۰۰ متری برابر
با سلول ۱۰۰ متری هست») and the project's shared spaces («مشاعات: استخر، سالن اجتماعات …»).

## Decision
- **shared/persian.ts** (several tables and algorithms adapted from Kashi, MIT): search folding (Arabic ی/ک, half-spaces, Persian digits,
  spaces) with a wrong-keyboard fix; numbers in words; IBAN (ISO 13616) and card (Luhn) checks with the bank as a hint; company national id
  check digit; one stored form for mobile numbers; fixed and lunar (Umm al-Qura, reported as «احتمالاً») holidays; bidi-control stripping.
- **Where they act.** Every JSON body loses invisible direction controls when parsed (app.ts). Parties: a wrong IBAN/card/company id/mobile
  is refused on its field; names are searched through `parties.name_search`. «مبلغ به حروف» under every amount field and in the contract
  text (legs and guarantees). DateField says when the day is a Friday or a holiday. Pickers and the price list use the same folding.
- **Stepper** (ui.tsx): numbered circles on one line, used by the project wizard, agreements, the contract builder and disputes.
- **Project wizard.** Defaults per unit for parking spaces and storerooms with the price of one of each; a unit's value is
  area × price per m² + its extras until typed by hand; floors added above or below (down to basement); a «مشاعات» step with one-tap
  chips (AMENITY_OPTIONS) and free text. Migration 0028: `assets.parking_count/storage_count/parking_price_rials/storage_price_rials`,
  `projects.price_m2_rials/parking_price_rials/storage_price_rials`, `project_amenities`, `parties.name_search`.
  FloorPlan draws each unit as wide as its share of the widest floor's area (wizard and project page); «مشاعات» is editable on the project.
- **Gate.** The browser test runs axe (WCAG 2.2 AA; serious or critical fails), compares every screenshot with its approved copy in
  e2e/screens (0.2 % of pixels; E2E_UPDATE_SCREENS=1 approves), on a fixed day (E2E_NOW, honoured only for an «_e2e» database), with
  random values and toasts covered ([data-volatile]). Repo rules: no left/right Tailwind classes, clean Persian in glossary.ts, Arabic
  ي/ك only in shared/persian.ts, no raw bidi control in source.

## Consequences
Seven accessibility findings were fixed on the way (a tablist of links, a list with non-list children, buttons with role listitem,
scrollable text that the keyboard could not reach). Lists of obligations now order by id after the due day, because two obligations on
the same day showed in a different order from run to run. Approved screenshots must be refreshed (E2E_UPDATE_SCREENS=1, then look at
them) whenever a page changes on purpose. Lunar holidays may be a day off; they are a warning, never a block.
