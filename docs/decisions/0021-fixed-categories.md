# 0021 A fixed category tree for goods and services

Date: 2026-12-08. The owner asked for fixed categories and subcategories, with defaults chosen by us (product meeting 1).

## Decision
- Table `categories`: two levels (top category, subcategory), kind goods or service, suggested units, order, on/off. Migration 0008 seeds 13 goods and 9 service categories with 102 subcategories.
- Offerings and requests keep the name in `category` and point at the node in `category_id`. A name sent as text must match a node (a top category before a subcategory of the same name); anything else is refused.
- The system manager (settings.write) adds a category or subcategory and switches one off or on on Settings → «دسته‌بندی‌ها». Nothing is deleted or renamed, so old rows keep their meaning.
- Forms pick in two taps with CategoryPicker (top card, then subcategory card; search across all); the first unit of the node fills an empty unit.
- Matching: same node «هم‌دسته» (+40), same top category «دسته نزدیک» (+25); rows from before the tree fall back to words.
- Tests: reference rows seeded by a migration are refilled from the template on every reset (SEED_TABLES in server/test/test-db.ts).
