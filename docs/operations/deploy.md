# Deploy (pull-based, signed)

Nothing here has run on a real server yet (no server was available to the build).

1. On a clean checkout with the gate passing: `npm run release` → `release-out/<version>/` with `SHA256SUMS`, `release-requires.json`; the script smoke-starts the package and checks `/up` returns `X-App-Version`.
2. The key holder signs on their own machine: `RELEASE_SIGNING_KEY=<path> node scripts/sign-release.mjs <version>`. First time: `node scripts/sign-release.mjs --new-key <dir outside the repo>`; the public key is appended to `deploy/release-keys.pem` (commit it). Never paste a private key anywhere.
3. The server's updater (its own user) pulls the folder, runs `VERIFY_KEY_OWNER=1 node scripts/verify-release.mjs <dir> /etc/tahator/release-keys.pem`, backs up the data folder, switches the blue/green port, waits for `/up`, and switches back if it does not come up.
4. The web app never builds, never unpacks a release, never runs a command.

Process: `node --import tsx server/src/main.ts` under systemd as a dedicated user, listening on 127.0.0.1; a reverse proxy terminates TLS (set NODE_ENV=production for secure cookies and HSTS). Database: MariaDB 10.11 on the same server, its own user with rights only on the app database (DB_* settings).
Data: MariaDB holds the records; `DATA_DIR` holds `app.key` (mode 600, back it up separately — without it sealed fields and files cannot be read) and `files/` (encrypted).
Backup: nightly `mariadb-dump --single-transaction` plus `files/` and `app.key` to the backup host; test a restore monthly (decision 0012 builds this). Provider still open.
Health: `/up` (cheap, with version), `/health` (database and queue); slow requests (> 500 ms or > 50 queries) are logged.
Bale: set `BALE_BOT_TOKEN`; each user's chat id goes in users.bale_chat_id (a linking page is a next step).
