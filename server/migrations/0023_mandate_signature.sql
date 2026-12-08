-- 0.5 (process review, owner's note on «امضای سازنده ثبت شد»): recording the builder's signature on the brokerage contract
-- keeps the signed scan and the day it was signed, so the record can be checked later.
ALTER TABLE mandates
  ADD COLUMN signed_on CHAR(10) NULL AFTER signed_at,
  ADD COLUMN signed_document_id INT UNSIGNED NULL AFTER signed_on,
  ADD CONSTRAINT mandates_signed_document FOREIGN KEY (signed_document_id) REFERENCES documents(id);
