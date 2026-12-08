# 0024 New roles and changed permissions

Date: 2026-12-08. The owner asked to add roles and set what each may do (meeting 1 §7: copy from a ready role, warn on sensitive permissions, the system manager locked).

## Decision
- Table `roles` (migration 0011). A ready role has a row only when its permissions were changed («پیش‌فرض» deletes it, with «برگرداندن»). A new role always has a row with key `rN`, a name, its permissions and an optional base role.
- Permissions are resolved per request at sign-in time (`resolveRoles`) and carried on the Actor; `can()` uses them. Tests that build actors by hand still get the ready roles' defaults.
- A base role routes board tasks and obligation approvals (the actor acts as that role), but gives none of its permissions beyond those ticked.
- The system manager is locked and cannot be a base. A new role in use cannot be switched off. Every change is audited. Sensitive permissions (private data, money, the system) show a warning. Four eyes is unchanged.
- The menu shows the person's own role names (`roleNames` on /api/me).
