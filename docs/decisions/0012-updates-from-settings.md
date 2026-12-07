# 0012 Software updates from the app's own settings page
- Date: 2026-12-07 (owner: «آپدیت نرم افزار رو از طریق تنظیمات انجام بدم و ورژن کنترل درستی داشته باشم»؛ «داخل خود تهاتر»؛ server inside Iran with GitHub reachable; no domain yet)
- Status: accepted
## Decision
- Version control: SemVer; main only through PRs with merge commits; a release is made only when the owner says «نسخه بساز»; each release is a folder on the append-only `releases` branch with SHA256SUMS, release-requires.json and a tag v<version>; nothing there is ever rewritten or deleted.
- Signing: Ed25519; the private key is made and kept on the owner's phone (changed by 0014; never in the repo, never in chat); public keys in deploy/release-keys.pem, copied root-owned to the server.
- Settings → «به‌روزرسانی» (admin only): shows the running version, the signed versions the updater has fetched with their notes, the last install result; «نصب» only records a request. The web app never downloads, unpacks or runs anything.
- Updater: a separate root service on the server (systemd timer) pulls the releases branch from GitHub over a read-only deploy key, verifies signature and hashes, backs up, installs into the idle blue/green slot, runs additive migrations, needs three good /up answers, switches Nginx, keeps the old slot for one-tap rollback, and reports to the settings page and to Bale.
- Because the server is in Iran and GitHub may be cut, a release folder can also be uploaded in the settings page as a file; it goes through the same signature check by the updater.
## Consequences
Until a domain exists the app runs on the server's IP over HTTPS with a self-signed certificate or behind the provider's panel; Bale alerts need the bot token.
Built in step ب (2026-12-07); the details, the release format and the server scripts are in 0014.
