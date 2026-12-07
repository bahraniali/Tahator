# 0016 Appearance: night mode per person, main colour per company
- Date: 2026-12-07 (owner: «امکان انتخاب حالت شب + تغییر رنگ‌ها رو از تنظیمات فراهم کن»)
- Status: accepted
## Decision
- Settings → «ظاهر» (/settings/appearance), open to everyone signed in, portal included.
- Day / night / «مثل گوشی» is each person's choice on their device: a cookie `tahator_theme`, applied on <html data-theme> by the server on the first load (no flash) and at once by the page. Without the cookie the phone's own setting decides.
- The main colour is one for the company, chosen by the system manager (permission settings.write) from eight ready colours in shared/theme.ts. A test checks each for 4.5:1 contrast by day and by night. Red and green are left out because they already mean «problem» and «fine». The choice is stored in app_settings (migration 0007), audited, and applied by /theme.css (built only from the stored key), with «برگرداندن».
- No free colour picker: contrast could not be guaranteed, and colours that carry meaning (ok, warn, bad) stay fixed.
## Consequences
The dark tokens appear twice in app.css (chosen night, phone night). A colour change reaches other people on their next page load.
