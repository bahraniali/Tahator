# 0032 A request for quotes per need card, in barter and in cash

Date: 2026-12-08. 0.4 phase 3.

## Why
In the meeting, the commercial manager described the real work. For each item a builder needs (a need card), several suppliers are asked for a price. Some take the builder's property, some only cash, some either. The company's finance checks whether each price is fair. The builder wants to compare the offers, but must not get the suppliers' names before signing the brokerage contract, or it could go around the company. Until now a request for quotes existed only in a cash purchase case, one per case.

## Decision
- **One request per need card.**
  - `rfqs.need_id` links a request to its card. `rfqs.mode` copies the card's barter, cash or both; a purchase case is cash.
  - A barter request must name a card. A purchase case may still have one request without a card.
  - A card has at most one open request.
  - Requests start in the assessment phase and stop when the case reaches monitoring.
  - A barter request's buyer is the case's builder.
- **Quote.** A quote is:
  - the price split into goods and services, plus delivery days;
  - a technical offer (`tech_note`: brand, specs, warranty);
  - whether the supplier takes property (`accepts_barter`). This is forced on for a barter request and off for a cash one; for «both» the supplier says.
- **Price review by finance (`prices.write`).**
  - The verdict is fair, high or low (`price_review`), with a note and the reviewer.
  - High or low needs a one-line reason.
  - Only while the request is open.
  - A supplier never sees finance's word on its own quote.
- **The builder compares on the portal.**
  - It sees the quotes for its own cards as «پیشنهاد ۱، ۲…»: total, days, technical offer, whether property is taken, finance's word, the supplier's tier, and the winner.
  - Names and ids are never sent until its brokerage contract is signed (`supplierNamesVisible`, filled in by decision 0033).
- **Award per card.**
  - In a barter request, the award closes the request and stores the winner on the card (`case_needs.awarded_quote_id`). The supplier joins the case. The deal is built from the winners in phase 5.
  - A purchase award still builds the approved purchase deal at «انتخاب تأمین‌کننده».
- **On the page.**
  - The «استعلام» tab shows for barter too. It lists the case's requests and makes a new one from a card, with the title and the item filled from the card.
  - A need card links to its request and shows its winner.
