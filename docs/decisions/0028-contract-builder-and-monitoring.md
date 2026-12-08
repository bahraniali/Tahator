# 0028 Contract builder, verification and two-sided monitoring

Date: 2026-12-08. Meeting 4 (dynamic contract, monitoring until both sides deliver), planned for 0.3 phase 6.

## Decision
- The contract tab opens an eight-step builder:
  1. type of contract (barter, purchase, pre-contract), or «مثل قرارداد قبلی», which loads the choices of a signed contract with the same parties;
  2. parties, 3. items and 5. guarantees, shown from the deal (they are changed in the deal tab);
  4. period and place;
  6. clauses from the approved library, with their numbers;
  7. special clauses;
  8. the server's text and the draft.
  The choices are stored with the version (`contracts.choices`) and carried into an amendment.
- A special clause (one not in the library) marks the version for legal review. Someone other than the drafter must do the review before signing.
- Every version gets a 12-character verification code, written at the end of the text. The public page `/verify/:code` shows only the case number, version, status, dates and SHA-256, so a printed contract can be checked without showing names or amounts. A QR picture was left out: adding the QR library was not allowed from here, so the code and its page carry the check.
- An amendment starts from the current choices. Every party of the case (except the company) is notified and accepts or rejects it in the portal, and a rejection needs a reason. Staff can sign only after all parties have accepted.
- Monitoring:
  - The receiving party confirms «دریافت شد» once. The obligor cannot confirm its own delivery.
  - The obligor (portal) or staff with evidence.write report progress in percent.
  - Deadline alerts go 7, 3 and 1 days before, and once when late. Before, they went 14 and 3 days before, and when late.
  - The health score (0–100) counts each obligation equally:
    - accepted on time: 1;
    - accepted late: 0.7;
    - not yet due: 1, or 0.8 within 7 days;
    - late or rejected: 0;
    - paused for a dispute: 0.3.
    Each open dispute takes 10 off.
  - The monthly report covers a Persian calendar month and is a printable page («چاپ یا PDF» uses the phone's print or share). The parties are told once per case and month, in the first three days of the next month.

## Not done
- A server-made PDF file (the printable page covers it without a new library).
- Electronic signatures by the parties (signing stays on paper and is recorded by staff).
