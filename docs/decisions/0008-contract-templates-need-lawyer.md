# 0008 Contract templates are samples until the lawyer approves them
- Date: 2026-12-07 (owner did not answer the lawyer question; the build assumed one must be found first)
- Status: proposed
## Decision
The barter and purchase templates contain the staged-delivery, retention, five-step dispute and suspension clauses, rendered from the approved deal; every draft starts with a line saying the text needs the lawyer. Templates are versioned rows; a signed contract never changes (database trigger) and amendments are new versions.
## Consequences
No real contract should be signed from these texts before the lawyer replaces them (a new template version, no code change).
