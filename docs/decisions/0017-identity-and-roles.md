# 0017 Company identity (name, logo, font) and roles review

Date: 2026-12-07. Owner asked: a global font with weights changeable from settings, logo and everything about the visual identity, and a review of roles and access.

## Decision
- Settings → «ظاهر» gains «نام و لوگو» and «فونت» (system manager only, settings.write, audited).
- Fonts: four ready Persian fonts with weights 400–700 (Vazirmatn in app.css; Estedad, IBM Plex Sans Arabic, Noto Sans Arabic from @fontsource 5.3.1, SIL OFL, in client/public/fonts with fonts.css, arabic and latin subsets by unicode-range), or the company's own font uploaded weight by weight (WOFF2, WOFF, TTF, OTF; «معمولی» required; 3 MB each). /theme.css imports fonts.css and sets --font-sans; a font file downloads only when used.
- Logo: PNG, JPEG or WebP up to 512 KB, checked by its first bytes; SVG is refused because it can carry script. Shown in the menu, on sign-in and as the tab icon.
- Brand files are sealed on disk (dataDir/brand) and served by two public routes (/api/brand/logo, /api/brand/font/:w) with content-hash URLs and a one-year immutable cache; sign-in needs them before anyone signs in, and they are not private.
- Roles review: a read-only role «مدیرعامل (فقط دیدن)» (viewer) for a director or partner who follows everything and changes nothing (no sealed fields); its home is the dashboard. The system manager can now turn an account off or on (signs them out at once, with «برگرداندن») and give a new password (signs them out); never their own, and always one active manager. Settings → «نقش‌ها» shows each role, its people and what it may do, built from ROLE_PERMISSIONS (the same table that guards routes).

- «نقدشوندگی» (paying a supplier early) moves money, so only finance and the system manager may offer or execute it; the broker still sees the queue (owner's choice, 2026-12-07).

## Open for the owner
- Whether a role's permissions should be editable from settings (today they are fixed in code and tested).
