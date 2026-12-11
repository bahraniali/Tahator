# 0039 Needs from the catalog, supplier scope, the expert records party steps, hard delete, real error causes

Date: 2026-12-11. 0.6.2 work, after the owner used 0.6.1 on the phone (three screenshots: the new need form, «از چه کسانی قیمت بخواهیم»,
an offer card whose actions were all text links of the same weight).

## Owner's asks
1. The case expert moves forward every step that depends on the two parties (signatures, answers): a party may never use the portal and
   everything happens by phone or in person.
2. A need or an agreement can be deleted completely; only its history line stays.
3. A need comes from the goods-and-services table; its title is made automatically; «سایر» when the item is not in the table.
4. «تهاتری / نقدی / تهاتری یا نقدی» becomes a multi-choice of «نقدی» and «تهاتری».
5. The amount is in the unit of the item; each item has a default unit.
6. Each supplier has an activity scope (items of the same table) and an area. «از چه کسانی قیمت بخواهیم» and «ثبت پیشنهاد» show only
   the related suppliers, at most three, by fit and score; the rest by search or «+ جدید».
7. The offer buttons need a real hierarchy.
8. Errors must say the real cause and scroll into view.
9. Tabler icons on options wherever possible.

## Decision
- **Party steps by the expert.** `canActForParty` = `contracts.write` or `deals.write`.
  - It may record a brokerage signature (with the signed scan), both sides' contract signature, a party's answer to an amendment
    (`contracts.amendDecide`, staff path of `decideAmendment` naming the party) and a delivery report.
  - The agreement's work rows for these signatures are now the expert's job (role `owner`).
  - Four eyes stays on the contract text: its drafter does not record its signature.
  - Four eyes is dropped on the brokerage signature: the signed scan is the proof of the party's signature. The owner was asked on a card,
    with this as the recommended option.
  - Approvals that are the company's own (inspection, legal review, committee) are unchanged.
- **Hard delete** (`server/src/domain/work/deletion.ts`).
  - A need goes with its offers and price requests. A need inside an agreement goes only after that agreement.
  - An agreement goes only before anything binding: no signed contract, journal, obligation, final share, financing, dispute or child.
    Otherwise it is cancelled as before.
  - Deleting an agreement opens its needs again with their offers.
  - One audit line per party (`need.delete`, `agreement.delete`, with title and reason) is shown on the party page under «حذف‌شده‌ها».
- **Catalog needs** (migration 0026).
  - `needs.qty` and `needs.unit`. The free-text `quantity` stays as the shown text («۱۲ تن»).
  - An item of the table plus an optional detail makes the title («میلگرد سایز ۱۶»).
  - «سایر …» inside a group keeps the group and asks for a name. «در فهرست نیست» has no category and asks for a name.
  - The first unit of an item is its default. Every item got its group's units. The admin edits units per item on the categories page.
- **Payment** is sent as `modes: ['cash','barter']` and stored as before (`cash`, `barter`, `both` = «نقدی و تهاتری»). At least one is required.
- **Supplier scope**: table `party_categories` (an item, or a whole group meaning all its items) and `parties.regions` (empty = everywhere).
  - Edited on the party page («حوزهٔ کار»), and the main item and area can be given in «طرف تازه».
  - `suggestSuppliers` keeps suppliers whose scope or active catalog covers the item (or its group), drops those whose areas exclude the
    project's city and those of tier D, and ranks: item before group, same city, then score. At most three.
  - The reasons come with each row. The UI shows them as cards with why they fit; everyone else is found with a searchable picker that
    has «+ طرف تازه».
- **Offer card**: price review is a labelled three-way group (finance only); the builder's answer is two clear buttons; «نسخهٔ تازه» and
  «پس گرفتن» are quiet buttons at the bottom; all with icons.
- **Errors**:
  - The server names the kind of a database refusal (duplicate, still in use, missing, too long, out of range, busy, database down) and
    adds a short «کد پیگیری» that is also in the log.
  - An answer without a message names the HTTP status.
  - `useForm` shows the server's reason on the form whenever no field of the form shows it, drops a field's message when it changes, and
    scrolls to the first message. `FormError` scrolls itself into view.

## Not done
- No audit viewer beyond the party's «حذف‌شده‌ها».
- Regions are typed text, not a province list.
