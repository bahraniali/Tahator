-- 0.5 (process review, owner's choice «دو قرارداد جدا ولی به‌هم‌بسته»): need cards won by different suppliers can go into
-- linked contracts; each supplier has its own contract case, they share a group, and none starts execution until all are signed.
ALTER TABLE cases
  ADD COLUMN contract_group INT UNSIGNED NULL AFTER parent_case_id,
  ADD KEY cases_contract_group (contract_group);
