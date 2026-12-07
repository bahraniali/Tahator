# 0002 Every tenant row carries org_id from day one
- Date: 2026-12-07 (owner answered «بله» to org_id from day one)
- Status: superseded by 0011 (2026-12-07: owner «چند مستأجری هم نیست. یه مخزن کاملا جدا داره»)
## Why
The brokerage may later run the platform for partner offices; adding tenancy later means touching every query.
## Decision
Every table that holds business rows has org_id; every domain query filters by the actor's organisation or by an id already loaded inside it. Another organisation's row answers 404, never 403. A repository test fails on a tenant-table query without org scope.
## Consequences
Small cost per query; cross-tenant leaks are tested, not assumed.
