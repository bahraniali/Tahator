# 0044 Asset types: not every asset is a project unit, and not every asset has an area

Date: 2026-12-14. The owner wrote that units of a project are assets, but an asset need not belong to a project; it may be real estate or
not, and each kind has its own attributes, while every asset form asked for an area. They asked for asset types in Settings with defaults
that come into barters: «خودرو، سکه، دلار و دارایی‌هایی که از محصولات می‌آد، مثل میلگرد». The team note «نظر تیم» proposed families,
a unit of measure per type and attributes per type.

## Decision
- **Model.** `asset_types`: key, name, family (real_estate, share, vehicle, precious_metal, currency, commodity, equipment, receivable),
  unit of measure, divisible or not, needs a project or not, how it is valued (appraisal, unit price, fx rate, face value), an optional
  link to a goods category (rebar, cement) or a currency. `asset_type_attrs`: per type, key, label, kind of answer (text, int, decimal,
  rials, date, bool, choice), choices, required. `asset_attr_values` holds an asset's answers. `assets` gains `type_id` and
  `quantity_x100` (in the type's unit: square metres for property, count for coins and cars, tonnes for rebar).
- **Defaults (migration 0030).** Apartment, land, shop, villa, participation share, car, Bahar Azadi coin, gold by gram, currency
  (dollar and others), rebar, cement, other building goods, machinery; «چک و طلب» exists but starts switched off.
- **Rules.** A type or attribute is switched off, never deleted or renamed; old assets keep their type and values. A required attribute
  must be answered; a choice takes only its choices; an attribute of another type is refused; a non-divisible type takes whole
  quantities. A property's area and floor come from its attributes, so the older columns (area, floor, parking, storage) stay filled for
  deals and reports. The old `kind` is derived from the type (property in a project → unit under construction, land → land, share →
  participation share, others → other). Every older asset got a type in the migration (land → land, share → share, the rest apartment).
- **Screens.** The menu item reads «پروژه‌ها و دارایی‌ها». «دارایی تازه» opens with big type cards, then a form built from that type's
  attributes, with the quantity in its unit. Settings → «انواع دارایی» lists each type with its attributes as chips; tap to switch off
  (undo in the toast), «+ ویژگی», «نوع تازه».

## Not yet
A share of an asset in a deal is still in percent; giving «۳ سکه از ۱۰» by quantity, and pricing commodity assets from the price list,
are the next slice.
