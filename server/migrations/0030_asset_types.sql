-- Asset types (owner 2026-12-14, decision 0044): not every asset is a unit of a project, and not every asset has an area. Each type has a
-- family, a unit of measure, how it is valued and its own attributes; types and attributes are switched off, never deleted or renamed.
-- Goods that come from products (rebar, cement) point at the goods-and-services table; a currency asset points at the currencies.
CREATE TABLE asset_types (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  `key` VARCHAR(30) NOT NULL UNIQUE,
  name VARCHAR(60) NOT NULL,
  family VARCHAR(20) NOT NULL CHECK (family IN ('real_estate', 'share', 'vehicle', 'precious_metal', 'currency', 'commodity', 'equipment', 'receivable')),
  measure_unit VARCHAR(20) NOT NULL,
  divisible TINYINT(1) NOT NULL DEFAULT 1,
  needs_project TINYINT(1) NOT NULL DEFAULT 0,
  valuation VARCHAR(12) NOT NULL CHECK (valuation IN ('appraisal', 'unit_price', 'fx_rate', 'face_value')),
  category_id INT UNSIGNED NULL,
  currency_code VARCHAR(3) NULL,
  sort INT NOT NULL DEFAULT 0,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at VARCHAR(32) NOT NULL,
  FOREIGN KEY (category_id) REFERENCES categories(id)
);
CREATE TABLE asset_type_attrs (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  type_id INT UNSIGNED NOT NULL,
  `key` VARCHAR(30) NOT NULL,
  label VARCHAR(60) NOT NULL,
  kind VARCHAR(8) NOT NULL CHECK (kind IN ('text', 'int', 'decimal', 'rials', 'date', 'bool', 'choice')),
  choices VARCHAR(500) NULL,
  required TINYINT(1) NOT NULL DEFAULT 0,
  sort INT NOT NULL DEFAULT 0,
  active TINYINT(1) NOT NULL DEFAULT 1,
  UNIQUE KEY asset_type_attrs_key (type_id, `key`),
  FOREIGN KEY (type_id) REFERENCES asset_types(id)
);
CREATE TABLE asset_attr_values (
  asset_id INT UNSIGNED NOT NULL,
  attr_id INT UNSIGNED NOT NULL,
  value VARCHAR(300) NOT NULL,
  PRIMARY KEY (asset_id, attr_id),
  FOREIGN KEY (asset_id) REFERENCES assets(id),
  FOREIGN KEY (attr_id) REFERENCES asset_type_attrs(id)
);
ALTER TABLE assets
  ADD COLUMN type_id INT UNSIGNED NULL AFTER kind,
  ADD COLUMN quantity_x100 BIGINT NULL CHECK (quantity_x100 IS NULL OR (quantity_x100 > 0 AND quantity_x100 < 100000000000000)) AFTER area_m2_x100,
  ADD KEY assets_type (type_id),
  ADD FOREIGN KEY (type_id) REFERENCES asset_types(id);

INSERT INTO asset_types (id, `key`, name, family, measure_unit, divisible, needs_project, valuation, category_id, currency_code, sort, active, created_at) VALUES (1, 'apartment', 'آپارتمان و واحد مسکونی', 'real_estate', 'متر', 1, 0, 'appraisal', NULL, NULL, 1, 1, '2026-12-14T00:00:00.000Z');
INSERT INTO asset_types (id, `key`, name, family, measure_unit, divisible, needs_project, valuation, category_id, currency_code, sort, active, created_at) VALUES (2, 'land', 'زمین', 'real_estate', 'متر', 1, 0, 'appraisal', NULL, NULL, 2, 1, '2026-12-14T00:00:00.000Z');
INSERT INTO asset_types (id, `key`, name, family, measure_unit, divisible, needs_project, valuation, category_id, currency_code, sort, active, created_at) VALUES (3, 'shop', 'مغازه و تجاری', 'real_estate', 'متر', 1, 0, 'appraisal', NULL, NULL, 3, 1, '2026-12-14T00:00:00.000Z');
INSERT INTO asset_types (id, `key`, name, family, measure_unit, divisible, needs_project, valuation, category_id, currency_code, sort, active, created_at) VALUES (4, 'villa', 'ویلا', 'real_estate', 'متر', 1, 0, 'appraisal', NULL, NULL, 4, 1, '2026-12-14T00:00:00.000Z');
INSERT INTO asset_types (id, `key`, name, family, measure_unit, divisible, needs_project, valuation, category_id, currency_code, sort, active, created_at) VALUES (5, 'participation', 'سهم مشارکت در ساخت', 'share', 'درصد', 1, 1, 'appraisal', NULL, NULL, 5, 1, '2026-12-14T00:00:00.000Z');
INSERT INTO asset_types (id, `key`, name, family, measure_unit, divisible, needs_project, valuation, category_id, currency_code, sort, active, created_at) VALUES (6, 'car', 'خودرو', 'vehicle', 'دستگاه', 0, 0, 'appraisal', NULL, NULL, 6, 1, '2026-12-14T00:00:00.000Z');
INSERT INTO asset_types (id, `key`, name, family, measure_unit, divisible, needs_project, valuation, category_id, currency_code, sort, active, created_at) VALUES (7, 'coin', 'سکهٔ بهار آزادی', 'precious_metal', 'عدد', 0, 0, 'unit_price', NULL, NULL, 7, 1, '2026-12-14T00:00:00.000Z');
INSERT INTO asset_types (id, `key`, name, family, measure_unit, divisible, needs_project, valuation, category_id, currency_code, sort, active, created_at) VALUES (8, 'gold', 'طلای گرمی', 'precious_metal', 'گرم', 1, 0, 'unit_price', NULL, NULL, 8, 1, '2026-12-14T00:00:00.000Z');
INSERT INTO asset_types (id, `key`, name, family, measure_unit, divisible, needs_project, valuation, category_id, currency_code, sort, active, created_at) VALUES (9, 'currency', 'ارز (دلار و…)', 'currency', 'واحد ارز', 1, 0, 'fx_rate', NULL, 'USD', 9, 1, '2026-12-14T00:00:00.000Z');
INSERT INTO asset_types (id, `key`, name, family, measure_unit, divisible, needs_project, valuation, category_id, currency_code, sort, active, created_at) VALUES (10, 'rebar', 'میلگرد', 'commodity', 'تن', 1, 0, 'unit_price', 11, NULL, 10, 1, '2026-12-14T00:00:00.000Z');
INSERT INTO asset_types (id, `key`, name, family, measure_unit, divisible, needs_project, valuation, category_id, currency_code, sort, active, created_at) VALUES (11, 'cement', 'سیمان', 'commodity', 'تن', 1, 0, 'unit_price', 2, NULL, 11, 1, '2026-12-14T00:00:00.000Z');
INSERT INTO asset_types (id, `key`, name, family, measure_unit, divisible, needs_project, valuation, category_id, currency_code, sort, active, created_at) VALUES (12, 'commodity', 'کالای ساختمانی دیگر', 'commodity', 'از دسته', 1, 0, 'unit_price', NULL, NULL, 12, 1, '2026-12-14T00:00:00.000Z');
INSERT INTO asset_types (id, `key`, name, family, measure_unit, divisible, needs_project, valuation, category_id, currency_code, sort, active, created_at) VALUES (13, 'equipment', 'ماشین‌آلات و تجهیزات', 'equipment', 'دستگاه', 0, 0, 'appraisal', NULL, NULL, 13, 1, '2026-12-14T00:00:00.000Z');
INSERT INTO asset_types (id, `key`, name, family, measure_unit, divisible, needs_project, valuation, category_id, currency_code, sort, active, created_at) VALUES (14, 'cheque', 'چک و طلب', 'receivable', 'ریال', 1, 0, 'face_value', NULL, NULL, 14, 0, '2026-12-14T00:00:00.000Z');
INSERT INTO asset_type_attrs (type_id, `key`, label, kind, choices, required, sort) VALUES
  (1, 'floor', 'طبقه', 'int', NULL, 1, 1),
  (1, 'area', 'متراژ (متر)', 'decimal', NULL, 1, 2),
  (1, 'rooms', 'اتاق', 'int', NULL, 0, 3),
  (1, 'parking', 'پارکینگ', 'int', NULL, 0, 4),
  (1, 'storage', 'انباری', 'int', NULL, 0, 5),
  (1, 'plate', 'پلاک ثبتی', 'text', NULL, 0, 6),
  (1, 'deed', 'نوع سند', 'choice', 'تک‌برگ، قولنامه‌ای، پیش‌فروش، وکالتی', 0, 7);
INSERT INTO asset_type_attrs (type_id, `key`, label, kind, choices, required, sort) VALUES
  (2, 'area', 'متراژ (متر)', 'decimal', NULL, 1, 1),
  (2, 'usage', 'کاربری', 'choice', 'مسکونی، تجاری، اداری، کشاورزی، صنعتی', 1, 2),
  (2, 'plate', 'پلاک ثبتی', 'text', NULL, 0, 3),
  (2, 'street', 'عرض گذر (متر)', 'decimal', NULL, 0, 4),
  (2, 'deed', 'نوع سند', 'choice', 'تک‌برگ، قولنامه‌ای، پیش‌فروش، وکالتی', 0, 5);
INSERT INTO asset_type_attrs (type_id, `key`, label, kind, choices, required, sort) VALUES
  (3, 'area', 'متراژ (متر)', 'decimal', NULL, 1, 1),
  (3, 'front', 'بَر (متر)', 'decimal', NULL, 0, 2),
  (3, 'floor', 'طبقه', 'int', NULL, 0, 3),
  (3, 'ownership', 'مالکیت', 'choice', 'ملکی، سرقفلی', 1, 4);
INSERT INTO asset_type_attrs (type_id, `key`, label, kind, choices, required, sort) VALUES
  (4, 'land_area', 'متراژ زمین (متر)', 'decimal', NULL, 1, 1),
  (4, 'built_area', 'متراژ بنا (متر)', 'decimal', NULL, 1, 2),
  (4, 'city', 'شهر', 'text', NULL, 1, 3),
  (4, 'deed', 'نوع سند', 'choice', 'تک‌برگ، قولنامه‌ای، پیش‌فروش، وکالتی', 0, 4);
INSERT INTO asset_type_attrs (type_id, `key`, label, kind, choices, required, sort) VALUES
  (5, 'contract', 'شمارهٔ قرارداد مشارکت', 'text', NULL, 0, 1);
INSERT INTO asset_type_attrs (type_id, `key`, label, kind, choices, required, sort) VALUES
  (6, 'maker', 'سازنده', 'text', NULL, 1, 1),
  (6, 'model', 'مدل', 'text', NULL, 1, 2),
  (6, 'year', 'سال ساخت', 'int', NULL, 1, 3),
  (6, 'km', 'کارکرد (کیلومتر)', 'int', NULL, 0, 4),
  (6, 'color', 'رنگ', 'text', NULL, 0, 5),
  (6, 'vin', 'شمارهٔ شاسی', 'text', NULL, 0, 6);
INSERT INTO asset_type_attrs (type_id, `key`, label, kind, choices, required, sort) VALUES
  (7, 'coin_kind', 'نوع سکه', 'choice', 'تمام، نیم، ربع، گرمی', 1, 1),
  (7, 'design', 'طرح', 'choice', 'جدید، قدیم', 0, 2),
  (7, 'year', 'سال ضرب', 'int', NULL, 0, 3),
  (7, 'sealed', 'پلمب بانکی', 'bool', NULL, 0, 4);
INSERT INTO asset_type_attrs (type_id, `key`, label, kind, choices, required, sort) VALUES
  (8, 'karat', 'عیار', 'choice', '۱۸، ۲۴', 1, 1),
  (8, 'form', 'شکل', 'choice', 'آب‌شده، مصنوع', 0, 2);
INSERT INTO asset_type_attrs (type_id, `key`, label, kind, choices, required, sort) VALUES
  (9, 'code', 'ارز', 'choice', 'دلار آمریکا، یورو، درهم امارات، لیر ترکیه', 1, 1),
  (9, 'form', 'شکل', 'choice', 'اسکناس، حواله', 0, 2);
INSERT INTO asset_type_attrs (type_id, `key`, label, kind, choices, required, sort) VALUES
  (10, 'size', 'سایز', 'int', NULL, 1, 1),
  (10, 'grade', 'استاندارد', 'choice', 'A2، A3', 0, 2),
  (10, 'factory', 'کارخانه', 'text', NULL, 0, 3);
INSERT INTO asset_type_attrs (type_id, `key`, label, kind, choices, required, sort) VALUES
  (11, 'type', 'تیپ', 'choice', '۱، ۲، ۵، پوزولانی', 1, 1),
  (11, 'factory', 'کارخانه', 'text', NULL, 0, 2),
  (11, 'pack', 'بسته‌بندی', 'choice', 'فله، پاکتی', 0, 3);
INSERT INTO asset_type_attrs (type_id, `key`, label, kind, choices, required, sort) VALUES
  (12, 'spec', 'مشخصات', 'text', NULL, 1, 1);
INSERT INTO asset_type_attrs (type_id, `key`, label, kind, choices, required, sort) VALUES
  (13, 'kind', 'نوع', 'text', NULL, 1, 1),
  (13, 'maker', 'سازنده', 'text', NULL, 0, 2),
  (13, 'year', 'سال ساخت', 'int', NULL, 0, 3),
  (13, 'hours', 'ساعت کارکرد', 'int', NULL, 0, 4);
INSERT INTO asset_type_attrs (type_id, `key`, label, kind, choices, required, sort) VALUES
  (14, 'amount', 'مبلغ اسمی', 'rials', NULL, 1, 1),
  (14, 'due', 'سررسید', 'date', NULL, 1, 2),
  (14, 'issuer', 'صادرکننده', 'text', NULL, 1, 3),
  (14, 'sayad', 'شمارهٔ صیادی', 'text', NULL, 0, 4);

-- every asset gets its type: units and ready property are apartments («دارایی دیگر» too, to be looked at), land is land,
-- a participation share is a share; its quantity is its area (or one)
UPDATE assets SET type_id = CASE kind WHEN 'land' THEN 2 WHEN 'participation_share' THEN 5 ELSE 1 END;
UPDATE assets SET quantity_x100 = COALESCE(area_m2_x100, 100);
INSERT INTO asset_attr_values (asset_id, attr_id, value)
  SELECT a.id, t.id, CAST(a.floor AS CHAR) FROM assets a JOIN asset_type_attrs t ON t.type_id = 1 AND t.`key` = 'floor' WHERE a.type_id = 1 AND a.floor IS NOT NULL;
INSERT INTO asset_attr_values (asset_id, attr_id, value)
  SELECT a.id, t.id, TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM CAST(a.area_m2_x100 / 100 AS DECIMAL(14,2)))) FROM assets a JOIN asset_type_attrs t ON t.type_id = a.type_id AND t.`key` = 'area' WHERE a.area_m2_x100 IS NOT NULL;
INSERT INTO asset_attr_values (asset_id, attr_id, value)
  SELECT a.id, t.id, CAST(a.parking_count AS CHAR) FROM assets a JOIN asset_type_attrs t ON t.type_id = 1 AND t.`key` = 'parking' WHERE a.type_id = 1 AND a.parking_count > 0;
INSERT INTO asset_attr_values (asset_id, attr_id, value)
  SELECT a.id, t.id, CAST(a.storage_count AS CHAR) FROM assets a JOIN asset_type_attrs t ON t.type_id = 1 AND t.`key` = 'storage' WHERE a.type_id = 1 AND a.storage_count > 0;
