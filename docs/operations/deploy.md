# Deploy (pull-based, signed; decisions 0012, 0014)

0.1.1 runs on the owner's server (62.3.41.30) and was installed by this path. Tests run the updater with a fake machine and the backup, restore drill and heartbeat scripts against a local MariaDB; systemd, Nginx and Bale are not exercised.

## Making a release (only when the owner says «نسخه بساز»)
1. Write `docs/releases/<version>.md` (Persian notes for the owner), set the version in package.json, merge to main.
2. On a clean checkout of main: `npm run release` → runs the full gate with e2e, packs `release-out/<version>/`, smoke-starts the packed app, prints `TAHATOR-SIGN:…`.
3. The owner opens the signing page on the phone (deploy/signing/sign.html), pastes that line with the passphrase, and pastes back `TAHATOR-SIG:<version>:…`.
4. `node scripts/sign-release.mjs <version> --signature '<that line>'` (verifies before writing), then `npm run release:publish -- <version>` → commits the folder to the `releases` branch, tags `v<version>`, writes `release-out/tahator-<version>.release` for upload when GitHub is cut off.

### Automatic signing in GitHub (decision 0022)
Once the CI key exists (phone signing page, section 3: the private part goes straight into the repository secret `RELEASE_SIGNING_KEY`, the public `TAHATOR-PUBKEY ci …` line is appended to deploy/release-keys.pem), steps 2–4 run by themselves: merging a version bump to main starts `.github/workflows/release.yml`, which runs the gate, packs, signs with the secret, publishes the `releases` branch folder and tag, and keeps the upload bundle as a workflow artifact for 90 days. Without the secret the job stops at «Sign» with a clear message; the phone way above still works.

After a healthy install the updater copies the release's deploy/release-keys.pem, deploy/updater/*.mjs and deploy/bin/tahator-* into place, so a server trusts the keys of the newest installed release. A server whose updater is older than 0.2.0 needs this once, as root, after installing 0.2.0 (it re-runs the installer from the live slot; settings and keys are kept):
`sudo bash /opt/tahator/slots/$(grep -q 8302 /etc/nginx/tahator-upstream.conf && echo green || echo blue)/deploy/install.sh --no-install`
An updater older than 0.3.1 never re-checks a release it refused, so a release signed with a key the server learned later stays hidden; clear the GitHub refusals once after the line above:
`sudo node -e 'const f="/var/lib/tahator/updates/state.json",fs=require("fs"),s=JSON.parse(fs.readFileSync(f,"utf8"));s.rejected=(s.rejected||[]).filter(r=>!r.name.startsWith("github:"));fs.writeFileSync(f,JSON.stringify(s,null,2))'`
From 0.3.1 a refusal remembers the trusted keys it was checked against and is checked again when they change.

## First server from the phone (step ج, playbook 5.10)
1. The owner makes a Bale bot with @botfather and keeps the token on the phone.
2. Opens deploy/setup/server-setup.html (built by `npm run setup-page` from its template, deploy/setup/user-data.mjs, first-boot.sh and release-keys.pem), pastes the token, and copies the text into the provider's «user data» box when creating an Ubuntu 24.04 server.
3. The text writes /etc/tahator/bootstrap.env (token, pairing word; 0600), the trusted keys, /usr/local/sbin/tahator-first-boot and a timer that runs it every minute until /etc/tahator/first-boot.done exists.
4. First boot waits for the network, pairs with the owner's chat (the owner sends the pairing word to the bot), makes the read-only deploy key and sends the GitHub link, fetches and verifies the newest signed release, runs its install.sh; the installer sends the address and the 8-digit code for /setup.
Needs a published release first («نسخه بساز»). Tested with bash under a temporary root and headless Chromium only; systemd, cloud-init and Bale have not run.

## First server by hand (Ubuntu 22.04/24.04)
`sudo bash deploy/install.sh` from a copy of the repository or of a release (`--release <file>` to install from an uploaded file). It installs packages and Node 22 (NodeSource, else `NODE_MIRROR`), creates the tahator user, the database with a generated password, a self-signed certificate for the IP, Nginx, the systemd units and timers, the firewall (ssh, 80, 443), and a GitHub deploy key whose public line it prints; add that line as a read-only deploy key and run it again. It then installs the newest signed release. The admin account is made on the setup page (step ج).

## Domain (decision 0049)
Set the A records @ and www to the server's IP at the DNS provider, then type the domain in Settings → «به‌روزرسانی» → «دامنه» and tap «وصل کن». The updater runs `tahator-domain <domain>`: DNS check, Let's Encrypt certificate (webroot), /etc/tahator/tls/server.crt|key become links to it (the self-signed pair stays as server-ip.crt|key), `nginx -t` before every reload, result in domain.json and Bale. certbot.timer renews it. By hand as root: `sudo /opt/tahator/bin/tahator-domain example.ir`. Tested with stub commands only; real certbot, Let's Encrypt and Nginx have not run.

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
