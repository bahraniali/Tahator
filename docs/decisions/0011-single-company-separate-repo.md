# 0011 One company, one separate repository; standard stack before the server
- Date: 2026-12-07 (owner: «پروژه ربطی به ارتو core و کل ارتو نداره / چند مستأجری هم نیست. یه مخزن کاملا جدا داره»; «اول استاندارد، بعد سرور»)
- Status: accepted
## Why
Tahator serves one brokerage. It shares nothing with Ortho (no core, no shared login, no shared updater). Moving to the standard stack is cheapest before any real data exists.
## Decision
- Own private repository `tahator`; no dependency on any other app.
- Single company: the org_id columns and the organisation table go away in the stack migration (migrations are rewritten once, since nothing has been deployed); the tenant test becomes a party-scope test (portal users see only their own party).
- Before the first server: Express 5, Kysely on MariaDB with generated schema types, Inertia with named routes, Vite, Vitest with one database per worker, real @types/react (decision 0006 is then superseded).
- Also before the server: Persian date picker instead of typed Gregorian dates; self-hosted Vazirmatn.
## Consequences
The domain rules and tests carry over; the SQL dialect, the HTTP layer and the page data loading change.
