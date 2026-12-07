-- Fixed two-level category tree for goods and services (product meeting 1, owner request 2026-12-07).
-- The admin may add or switch off a category; a used one is never deleted. Offerings and requests point at a node.
CREATE TABLE categories (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  parent_id INT UNSIGNED NULL,
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('goods', 'service')),
  name VARCHAR(60) NOT NULL,
  units VARCHAR(120) NULL,
  sort INT NOT NULL DEFAULT 0,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at VARCHAR(32) NOT NULL,
  UNIQUE KEY categories_name (parent_id, name),
  KEY categories_parent (parent_id),
  FOREIGN KEY (parent_id) REFERENCES categories(id)
);

INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (1, NULL, 'goods', 'مصالح پایه', 'تن، کیسه، مترمکعب', 1, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (2, 1, 'goods', 'سیمان', 'تن، کیسه، مترمکعب', 1, '2026-12-08T00:00:00.000Z'),
  (3, 1, 'goods', 'گچ', 'تن، کیسه، مترمکعب', 2, '2026-12-08T00:00:00.000Z'),
  (4, 1, 'goods', 'آهک', 'تن، کیسه، مترمکعب', 3, '2026-12-08T00:00:00.000Z'),
  (5, 1, 'goods', 'شن و ماسه', 'تن، کیسه، مترمکعب', 4, '2026-12-08T00:00:00.000Z'),
  (6, 1, 'goods', 'آجر', 'تن، کیسه، مترمکعب', 5, '2026-12-08T00:00:00.000Z'),
  (7, 1, 'goods', 'بلوک سفالی', 'تن، کیسه، مترمکعب', 6, '2026-12-08T00:00:00.000Z'),
  (8, 1, 'goods', 'بلوک سیمانی', 'تن، کیسه، مترمکعب', 7, '2026-12-08T00:00:00.000Z'),
  (9, 1, 'goods', 'بتن آماده', 'تن، کیسه، مترمکعب', 8, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (10, NULL, 'goods', 'آهن‌آلات', 'تن، کیلوگرم', 2, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (11, 10, 'goods', 'میلگرد', 'تن، کیلوگرم', 1, '2026-12-08T00:00:00.000Z'),
  (12, 10, 'goods', 'تیرآهن', 'تن، کیلوگرم', 2, '2026-12-08T00:00:00.000Z'),
  (13, 10, 'goods', 'ناودانی و نبشی', 'تن، کیلوگرم', 3, '2026-12-08T00:00:00.000Z'),
  (14, 10, 'goods', 'ورق', 'تن، کیلوگرم', 4, '2026-12-08T00:00:00.000Z'),
  (15, 10, 'goods', 'پروفیل', 'تن، کیلوگرم', 5, '2026-12-08T00:00:00.000Z'),
  (16, 10, 'goods', 'سیم و توری', 'تن، کیلوگرم', 6, '2026-12-08T00:00:00.000Z'),
  (17, 10, 'goods', 'اسکلت فلزی پیش‌ساخته', 'تن، کیلوگرم', 7, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (18, NULL, 'goods', 'نما و سنگ', 'مترمربع', 3, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (19, 18, 'goods', 'سنگ نما', 'مترمربع', 1, '2026-12-08T00:00:00.000Z'),
  (20, 18, 'goods', 'سنگ پله و کف', 'مترمربع', 2, '2026-12-08T00:00:00.000Z'),
  (21, 18, 'goods', 'کامپوزیت', 'مترمربع', 3, '2026-12-08T00:00:00.000Z'),
  (22, 18, 'goods', 'آجرنما', 'مترمربع', 4, '2026-12-08T00:00:00.000Z'),
  (23, 18, 'goods', 'شیشهٔ نما', 'مترمربع', 5, '2026-12-08T00:00:00.000Z'),
  (24, 18, 'goods', 'GRC', 'مترمربع', 6, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (25, NULL, 'goods', 'کاشی و کفپوش', 'مترمربع', 4, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (26, 25, 'goods', 'کاشی', 'مترمربع', 1, '2026-12-08T00:00:00.000Z'),
  (27, 25, 'goods', 'سرامیک', 'مترمربع', 2, '2026-12-08T00:00:00.000Z'),
  (28, 25, 'goods', 'پارکت و لمینت', 'مترمربع', 3, '2026-12-08T00:00:00.000Z'),
  (29, 25, 'goods', 'موزاییک', 'مترمربع', 4, '2026-12-08T00:00:00.000Z'),
  (30, 25, 'goods', 'کفپوش پارکینگ', 'مترمربع', 5, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (31, NULL, 'goods', 'در و پنجره', 'عدد، مترمربع', 5, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (32, 31, 'goods', 'پنجرهٔ UPVC', 'عدد، مترمربع', 1, '2026-12-08T00:00:00.000Z'),
  (33, 31, 'goods', 'پنجرهٔ آلومینیوم', 'عدد، مترمربع', 2, '2026-12-08T00:00:00.000Z'),
  (34, 31, 'goods', 'درب ضدسرقت', 'عدد، مترمربع', 3, '2026-12-08T00:00:00.000Z'),
  (35, 31, 'goods', 'درب داخلی', 'عدد، مترمربع', 4, '2026-12-08T00:00:00.000Z'),
  (36, 31, 'goods', 'درب پارکینگ', 'عدد، مترمربع', 5, '2026-12-08T00:00:00.000Z'),
  (37, 31, 'goods', 'شیشه', 'عدد، مترمربع', 6, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (38, NULL, 'goods', 'تأسیسات مکانیکی', 'عدد، دستگاه', 6, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (39, 38, 'goods', 'لوله و اتصالات', 'عدد، دستگاه', 1, '2026-12-08T00:00:00.000Z'),
  (40, 38, 'goods', 'موتورخانه', 'عدد، دستگاه', 2, '2026-12-08T00:00:00.000Z'),
  (41, 38, 'goods', 'پکیج و رادیاتور', 'عدد، دستگاه', 3, '2026-12-08T00:00:00.000Z'),
  (42, 38, 'goods', 'کولر و اسپلیت', 'عدد، دستگاه', 4, '2026-12-08T00:00:00.000Z'),
  (43, 38, 'goods', 'آبگرمکن', 'عدد، دستگاه', 5, '2026-12-08T00:00:00.000Z'),
  (44, 38, 'goods', 'شیرآلات', 'عدد، دستگاه', 6, '2026-12-08T00:00:00.000Z'),
  (45, 38, 'goods', 'پمپ و منبع', 'عدد، دستگاه', 7, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (46, NULL, 'goods', 'تأسیسات برقی', 'متر، عدد', 7, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (47, 46, 'goods', 'سیم و کابل', 'متر، عدد', 1, '2026-12-08T00:00:00.000Z'),
  (48, 46, 'goods', 'تابلو برق', 'متر، عدد', 2, '2026-12-08T00:00:00.000Z'),
  (49, 46, 'goods', 'کلید و پریز', 'متر، عدد', 3, '2026-12-08T00:00:00.000Z'),
  (50, 46, 'goods', 'روشنایی', 'متر، عدد', 4, '2026-12-08T00:00:00.000Z'),
  (51, 46, 'goods', 'اعلام حریق', 'متر، عدد', 5, '2026-12-08T00:00:00.000Z'),
  (52, 46, 'goods', 'هوشمندسازی', 'متر، عدد', 6, '2026-12-08T00:00:00.000Z'),
  (53, 46, 'goods', 'دوربین و آیفون', 'متر، عدد', 7, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (54, NULL, 'goods', 'آسانسور', 'دستگاه', 8, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (55, 54, 'goods', 'آسانسور مسافربر', 'دستگاه', 1, '2026-12-08T00:00:00.000Z'),
  (56, 54, 'goods', 'آسانسور خودرو', 'دستگاه', 2, '2026-12-08T00:00:00.000Z'),
  (57, 54, 'goods', 'پله‌برقی', 'دستگاه', 3, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (58, NULL, 'goods', 'عایق', 'مترمربع، رول', 9, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (59, 58, 'goods', 'قیر و ایزوگام', 'مترمربع، رول', 1, '2026-12-08T00:00:00.000Z'),
  (60, 58, 'goods', 'عایق حرارتی', 'مترمربع، رول', 2, '2026-12-08T00:00:00.000Z'),
  (61, 58, 'goods', 'عایق صوتی', 'مترمربع، رول', 3, '2026-12-08T00:00:00.000Z'),
  (62, 58, 'goods', 'عایق رطوبتی', 'مترمربع، رول', 4, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (63, NULL, 'goods', 'کابینت و دکوراسیون', 'متر طول، مترمربع', 10, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (64, 63, 'goods', 'کابینت', 'متر طول، مترمربع', 1, '2026-12-08T00:00:00.000Z'),
  (65, 63, 'goods', 'کمد دیواری', 'متر طول، مترمربع', 2, '2026-12-08T00:00:00.000Z'),
  (66, 63, 'goods', 'سقف کاذب', 'متر طول، مترمربع', 3, '2026-12-08T00:00:00.000Z'),
  (67, 63, 'goods', 'کاغذدیواری', 'متر طول، مترمربع', 4, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (68, NULL, 'goods', 'رنگ و پوشش', 'لیتر، کیلوگرم', 11, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (69, 68, 'goods', 'رنگ ساختمانی', 'لیتر، کیلوگرم', 1, '2026-12-08T00:00:00.000Z'),
  (70, 68, 'goods', 'رنگ صنعتی', 'لیتر، کیلوگرم', 2, '2026-12-08T00:00:00.000Z'),
  (71, 68, 'goods', 'پوشش ضدآب', 'لیتر، کیلوگرم', 3, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (72, NULL, 'goods', 'بهداشتی', 'عدد', 12, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (73, 72, 'goods', 'چینی بهداشتی', 'عدد', 1, '2026-12-08T00:00:00.000Z'),
  (74, 72, 'goods', 'وان و دوش', 'عدد', 2, '2026-12-08T00:00:00.000Z'),
  (75, 72, 'goods', 'سینک', 'عدد', 3, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (76, NULL, 'goods', 'محوطه و فضای سبز', 'مترمربع', 13, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (77, 76, 'goods', 'سنگ‌فرش', 'مترمربع', 1, '2026-12-08T00:00:00.000Z'),
  (78, 76, 'goods', 'روشنایی محوطه', 'مترمربع', 2, '2026-12-08T00:00:00.000Z'),
  (79, 76, 'goods', 'آبیاری', 'مترمربع', 3, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (80, NULL, 'service', 'طراحی و مهندسی', 'سرویس', 1, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (81, 80, 'service', 'معماری', 'سرویس', 1, '2026-12-08T00:00:00.000Z'),
  (82, 80, 'service', 'سازه', 'سرویس', 2, '2026-12-08T00:00:00.000Z'),
  (83, 80, 'service', 'تأسیسات', 'سرویس', 3, '2026-12-08T00:00:00.000Z'),
  (84, 80, 'service', 'نقشه‌برداری', 'سرویس', 4, '2026-12-08T00:00:00.000Z'),
  (85, 80, 'service', 'نظارت', 'سرویس', 5, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (86, NULL, 'service', 'گودبرداری و پی', 'مترمکعب، سرویس', 2, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (87, 86, 'service', 'تخریب', 'مترمکعب، سرویس', 1, '2026-12-08T00:00:00.000Z'),
  (88, 86, 'service', 'گودبرداری', 'مترمکعب، سرویس', 2, '2026-12-08T00:00:00.000Z'),
  (89, 86, 'service', 'نیلینگ و سازهٔ نگهبان', 'مترمکعب، سرویس', 3, '2026-12-08T00:00:00.000Z'),
  (90, 86, 'service', 'پی', 'مترمکعب، سرویس', 4, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (91, NULL, 'service', 'اسکلت', 'مترمربع', 3, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (92, 91, 'service', 'اسکلت بتنی', 'مترمربع', 1, '2026-12-08T00:00:00.000Z'),
  (93, 91, 'service', 'اسکلت فلزی', 'مترمربع', 2, '2026-12-08T00:00:00.000Z'),
  (94, 91, 'service', 'قالب‌بندی', 'مترمربع', 3, '2026-12-08T00:00:00.000Z'),
  (95, 91, 'service', 'سقف', 'مترمربع', 4, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (96, NULL, 'service', 'سفت‌کاری و نازک‌کاری', 'مترمربع', 4, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (97, 96, 'service', 'بنایی', 'مترمربع', 1, '2026-12-08T00:00:00.000Z'),
  (98, 96, 'service', 'گچ‌کاری', 'مترمربع', 2, '2026-12-08T00:00:00.000Z'),
  (99, 96, 'service', 'کاشی‌کاری', 'مترمربع', 3, '2026-12-08T00:00:00.000Z'),
  (100, 96, 'service', 'نقاشی', 'مترمربع', 4, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (101, NULL, 'service', 'اجرای تأسیسات', 'سرویس', 5, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (102, 101, 'service', 'لوله‌کشی', 'سرویس', 1, '2026-12-08T00:00:00.000Z'),
  (103, 101, 'service', 'برق‌کشی', 'سرویس', 2, '2026-12-08T00:00:00.000Z'),
  (104, 101, 'service', 'موتورخانه', 'سرویس', 3, '2026-12-08T00:00:00.000Z'),
  (105, 101, 'service', 'گاز', 'سرویس', 4, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (106, NULL, 'service', 'اجرای نما', 'مترمربع', 6, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (107, 106, 'service', 'نصب سنگ', 'مترمربع', 1, '2026-12-08T00:00:00.000Z'),
  (108, 106, 'service', 'کامپوزیت', 'مترمربع', 2, '2026-12-08T00:00:00.000Z'),
  (109, 106, 'service', 'شیشه', 'مترمربع', 3, '2026-12-08T00:00:00.000Z'),
  (110, 106, 'service', 'نمای خشک', 'مترمربع', 4, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (111, NULL, 'service', 'ماشین‌آلات و حمل', 'ساعت، سرویس', 7, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (112, 111, 'service', 'جرثقیل', 'ساعت، سرویس', 1, '2026-12-08T00:00:00.000Z'),
  (113, 111, 'service', 'پمپ بتن', 'ساعت، سرویس', 2, '2026-12-08T00:00:00.000Z'),
  (114, 111, 'service', 'بیل و لودر', 'ساعت، سرویس', 3, '2026-12-08T00:00:00.000Z'),
  (115, 111, 'service', 'حمل مصالح', 'ساعت، سرویس', 4, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (116, NULL, 'service', 'اداری و حقوقی', 'سرویس', 8, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (117, 116, 'service', 'پروانه', 'سرویس', 1, '2026-12-08T00:00:00.000Z'),
  (118, 116, 'service', 'پایان‌کار', 'سرویس', 2, '2026-12-08T00:00:00.000Z'),
  (119, 116, 'service', 'تفکیک و سند', 'سرویس', 3, '2026-12-08T00:00:00.000Z'),
  (120, 116, 'service', 'بیمه', 'سرویس', 4, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES (121, NULL, 'service', 'نگهداری', 'ماه', 9, '2026-12-08T00:00:00.000Z');
INSERT INTO categories (id, parent_id, kind, name, units, sort, created_at) VALUES
  (122, 121, 'service', 'تأسیسات', 'ماه', 1, '2026-12-08T00:00:00.000Z'),
  (123, 121, 'service', 'آسانسور', 'ماه', 2, '2026-12-08T00:00:00.000Z'),
  (124, 121, 'service', 'نظافت و مدیریت ساختمان', 'ماه', 3, '2026-12-08T00:00:00.000Z');

ALTER TABLE offerings ADD COLUMN category_id INT UNSIGNED NULL AFTER category, ADD KEY offerings_category_id (category_id), ADD FOREIGN KEY (category_id) REFERENCES categories(id);
ALTER TABLE requests ADD COLUMN category_id INT UNSIGNED NULL AFTER category, ADD KEY requests_category_id (category_id), ADD FOREIGN KEY (category_id) REFERENCES categories(id);

-- Existing free-text categories go to the node with the same name (a top category first); others stay as text until edited.
UPDATE offerings o SET o.category_id = (SELECT c.id FROM categories c WHERE c.name = o.category ORDER BY c.parent_id IS NOT NULL, c.id LIMIT 1);
UPDATE requests r SET r.category_id = (SELECT c.id FROM categories c WHERE c.name = r.category ORDER BY c.parent_id IS NOT NULL, c.id LIMIT 1);
