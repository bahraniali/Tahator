-- The amount and terms of an agreement are approved by the pricing expert («کارشناس قیمت‌گذاری»), the case expert or an admin (decision 0041):
-- no risk committee. The approval is a committee_decisions row marked «appraiser».
ALTER TABLE committee_decisions
  MODIFY by_role VARCHAR(10) NOT NULL DEFAULT 'committee' CHECK (by_role IN ('committee', 'commercial', 'automatic', 'appraiser'));
