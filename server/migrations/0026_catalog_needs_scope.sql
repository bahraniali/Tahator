-- Owner feedback on 0.6.1 (decision 0039): a need is picked from the goods-and-services table with an amount in that item's unit;
-- every supplier has an activity scope (items of the same table) and a geographic area, so «whom to ask» shows the few that fit.

-- a need's amount as a number and its unit (the old free-text quantity stays as the shown text)
ALTER TABLE needs
  ADD COLUMN qty DECIMAL(18,3) NULL CHECK (qty IS NULL OR qty > 0),
  ADD COLUMN unit VARCHAR(30) NULL;

-- the goods and services a supplier works in (a top category means all of its items)
CREATE TABLE party_categories (
  party_id INT UNSIGNED NOT NULL,
  category_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (party_id, category_id),
  KEY party_categories_category (category_id),
  FOREIGN KEY (party_id) REFERENCES parties(id),
  FOREIGN KEY (category_id) REFERENCES categories(id)
);

-- where a supplier works: provinces or cities separated by «، »; empty means everywhere
ALTER TABLE parties ADD COLUMN regions VARCHAR(500) NULL;

-- every item has units; its first unit is its default
UPDATE categories c JOIN categories p ON p.id = c.parent_id SET c.units = p.units WHERE (c.units IS NULL OR c.units = '') AND p.units IS NOT NULL;
UPDATE categories SET units = 'عدد' WHERE units IS NULL OR units = '';
