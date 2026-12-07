# Deploy (pull-based, signed; decisions 0012, 0014)

Nothing here has run on a real server yet. Tests run the updater with a fake machine and the backup, restore drill and heartbeat scripts against a local MariaDB; systemd, Nginx and Bale are not exercised.

## Making a release (only when the owner says «نسخه بساز»)
1. Write `docs/releases/<version>.md` (Persian notes for the owner), set the version in package.json, merge to main.
2. On a clean checkout of main: `npm run release` → runs the full gate with e2e, packs `release-out/<version>/`, smoke-starts the packed app, prints `TAHATOR-SIGN:…`.
3. The owner opens the signing page on the phone (deploy/signing/sign.html), pastes that line with the passphrase, and pastes back `TAHATOR-SIG:<version>:…`.
4. `node scripts/sign-release.mjs <version> --signature '<that line>'` (verifies before writing), then `npm run release:publish -- <version>` → commits the folder to the `releases` branch, tags `v<version>`, writes `release-out/tahator-<version>.release` for upload when GitHub is cut off.

## First server from the phone (step ج, playbook 5.10)
1. The owner makes a Bale bot with @botfather and keeps the token on the phone.
2. Opens deploy/setup/server-setup.html (built by `npm run setup-page` from its template, deploy/setup/user-data.mjs, first-boot.sh and release-keys.pem), pastes the token, and copies the text into the provider's «user data» box when creating an Ubuntu 24.04 server.
3. The text writes /etc/tahator/bootstrap.env (token, pairing word; 0600), the trusted keys, /usr/local/sbin/tahator-first-boot and a timer that runs it every minute until /etc/tahator/first-boot.done exists.
4. First boot waits for the network, pairs with the owner's chat (the owner sends the pairing word to the bot), makes the read-only deploy key and sends the GitHub link, fetches and verifies the newest signed release, runs its install.sh; the installer sends the address and the 8-digit code for /setup.
Needs a published release first («نسخه بساز»). Tested with bash under a temporary root and headless Chromium only; systemd, cloud-init and Bale have not run.

## First server by hand (Ubuntu 22.04/24.04)
`sudo bash deploy/install.sh` from a copy of the repository or of a release (`--release <file>` to install from an uploaded file). It installs packages and Node 22 (NodeSource, else `NODE_MIRROR`), creates the tahator user, the database with a generated password, a self-signed certificate for the IP, Nginx, the systemd units and timers, the firewall (ssh, 80, 443), and a GitHub deploy key whose public line it prints; add that line as a read-only deploy key and run it again. It then installs the newest signed release. The admin account is made on the setup page (step ج).

## On the server
| what | where |
|---|---|
| app slots | /opt/tahator/slots/{blue,green}, `tahator@blue` :8301, `tahator@green` :8302, user tahator, hardened unit |
| settings | /etc/tahator/app.env (DB_*, DATA_DIR, UPDATE_DIR; 0640 root:tahator), slot-*.env (PORT), updater.env (deploy key command, Bale token, HEARTBEAT_URL; 0600 root) |
| data | /var/lib/tahator/data (app.key, encrypted files), MariaDB database `tahator` |
| updates | /var/lib/tahator/updates (requests/ and inbox/ written by the app; state.json and the status files by root), /var/lib/tahator-updater (verified releases, git mirror) |
| timers | tahator-updater every minute, tahator-backup 03:30 Tehran, tahator-restore-drill Friday 05:00, tahator-heartbeat every 5 minutes |
| backups | /var/backups/tahator/<stamp>-<reason>/ with db.sql.gz, data.tar.gz, SHA256SUMS; 14 nightly kept, pre-install backups never deleted |
| Nginx | /etc/nginx/sites-available/tahator, upstream in /etc/nginx/tahator-upstream.conf (rewritten by the updater), cert in /etc/tahator/tls |

Install/rollback: the owner taps in Settings → «به‌روزرسانی»; the updater backs up, unpacks into the idle slot, starts it, needs three good `/up` answers with the new version, switches Nginx, stops the old slot and keeps its files for one-tap rollback. A failure leaves the old version serving and is reported on the page and in Bale.
Health: `/up` (cheap, with X-App-Version), `/health` (database and queue).
