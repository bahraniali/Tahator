#!/usr/bin/env bash
# Sets up a fresh Ubuntu server (22.04 or 24.04) for Tahator, or brings an existing one up to date; safe to run again at any time.
#   sudo bash deploy/install.sh                      set up, then install the newest signed release from the releases branch
#   sudo bash deploy/install.sh --release <file>     same, but take the release from an uploaded tahator-<v>.release file (GitHub cut off)
#   sudo bash deploy/install.sh --no-install         set up only
# Environment: REPO (default bahraniali/tahator), SERVER_IP (default: first address of the machine), NODE_MIRROR (a nodejs.org/dist mirror
# used when NodeSource cannot be reached), NO_UFW=1 (leave the firewall alone), BALE_BOT_TOKEN and BALE_CHAT_ID (written to updater.env;
# the first-boot script passes them).
# Rules: every secret (database password, deploy key) is made here on the server and stays in root-only files under /etc/tahator;
#        the web app runs as the tahator user and never as root; existing settings and keys are kept on a re-run.
# Never: prints a password or a private key; opens the database or the app ports to the network; creates the admin account (setup page).
set -Eeuo pipefail
umask 022

REPO="${REPO:-bahraniali/tahator}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ETC=/etc/tahator
OPT=/opt/tahator
VAR=/var/lib/tahator
STORE=/var/lib/tahator-updater
BACKUPS=/var/backups/tahator
RELEASE_FILE=""
DO_INSTALL=1
while [ $# -gt 0 ]; do
  case "$1" in
    --release) RELEASE_FILE="$(realpath "${2:?file}")"; shift 2 ;;
    --no-install) DO_INSTALL=0; shift ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

say() { printf '\n== %s\n' "$*"; }
step="start"
on_error() {
  echo "install stopped at line $1 (step: $step)" >&2
  [ -x "$OPT/bin/tahator-notify" ] && "$OPT/bin/tahator-notify" "نصب تهاتر در قدم «$step» متوقف شد (خط $1). اجرای دوبارهٔ نصب از همان‌جا ادامه می‌دهد." || true
}
trap 'on_error $LINENO' ERR
[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
[ -f "$HERE/updater/tahator-updater.mjs" ] || { echo "run from the deploy folder of a Tahator checkout or release" >&2; exit 1; }
. /etc/os-release
[ "${ID:-}" = ubuntu ] || echo "warning: tested only on Ubuntu; this is ${PRETTY_NAME:-unknown}" >&2

step="packages"; say "packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q ca-certificates curl gnupg git openssh-client nginx mariadb-server mariadb-client openssl tar gzip xz-utils ufw

step="Node.js 22"; say "Node.js 22"
node_ok() { command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ]; }
if ! node_ok; then
  if curl -fsSL --max-time 30 https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh && bash /tmp/nodesource_setup.sh && apt-get install -y -q nodejs; then
    :
  else
    mirror="${NODE_MIRROR:-https://nodejs.org/dist}"
    ver=$(curl -fsSL --max-time 30 "$mirror/latest-v22.x/SHASUMS256.txt" | grep -o 'node-v22[0-9.]*-linux-x64.tar.xz' | head -n 1)
    [ -n "$ver" ] || { echo "Node 22 could not be downloaded; set NODE_MIRROR to a reachable nodejs.org/dist mirror" >&2; exit 1; }
    tmp=$(mktemp -d)
    curl -fsSL "$mirror/latest-v22.x/$ver" -o "$tmp/$ver"
    curl -fsSL "$mirror/latest-v22.x/SHASUMS256.txt" | grep " $ver\$" | (cd "$tmp" && sha256sum -c -)
    tar -xJf "$tmp/$ver" -C /usr/local --strip-components=1 --no-same-owner
    rm -rf "$tmp"
  fi
fi
[ -x /usr/bin/node ] || ln -sf "$(command -v node)" /usr/bin/node
node_ok || { echo "Node 22 is not installed" >&2; exit 1; }

step="user and folders"; say "user and folders"
id tahator >/dev/null 2>&1 || useradd --system --home-dir "$VAR" --shell /usr/sbin/nologin tahator
install -d -m 0755 -o root -g root "$OPT" "$OPT/slots" "$OPT/updater" "$OPT/bin"
install -d -m 0750 -o root -g tahator "$ETC" "$VAR" "$VAR/updates"
install -d -m 0700 -o tahator -g tahator "$VAR/data"
install -d -m 0750 -o tahator -g tahator "$VAR/updates/requests" "$VAR/updates/inbox"
install -d -m 0700 -o root -g root "$STORE" "$BACKUPS" "$ETC/tls"

step="database"; say "database"
systemctl enable --now mariadb
if [ ! -f "$ETC/app.env" ]; then
  pass=$(openssl rand -hex 24)
  mariadb <<SQL
CREATE DATABASE IF NOT EXISTS tahator CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'tahator'@'localhost' IDENTIFIED BY '$pass';
CREATE USER IF NOT EXISTS 'tahator'@'127.0.0.1' IDENTIFIED BY '$pass';
ALTER USER 'tahator'@'localhost' IDENTIFIED BY '$pass';
ALTER USER 'tahator'@'127.0.0.1' IDENTIFIED BY '$pass';
GRANT ALL PRIVILEGES ON tahator.* TO 'tahator'@'localhost', 'tahator'@'127.0.0.1';
GRANT ALL PRIVILEGES ON \`tahator\_restore\_check\`.* TO 'tahator'@'localhost', 'tahator'@'127.0.0.1';
FLUSH PRIVILEGES;
SQL
  (umask 027; cat > "$ETC/app.env.new" <<ENV
NODE_ENV=production
DATA_DIR=$VAR/data
UPDATE_DIR=$VAR/updates
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=tahator
DB_PASSWORD=$pass
DB_DATABASE=tahator
ENV
  )
  unset pass
  chown root:tahator "$ETC/app.env.new"; chmod 0640 "$ETC/app.env.new"; mv "$ETC/app.env.new" "$ETC/app.env"
fi
echo "PORT=8301" > "$ETC/slot-blue.env"
echo "PORT=8302" > "$ETC/slot-green.env"
chmod 0644 "$ETC/slot-blue.env" "$ETC/slot-green.env"

step="release keys, updater and scripts"; say "release keys, updater and scripts"
install -m 0644 -o root -g root "$HERE/release-keys.pem" "$ETC/release-keys.pem"
install -m 0644 -o root -g root "$HERE/updater/release-lib.mjs" "$HERE/updater/updater-core.mjs" "$HERE/updater/tahator-updater.mjs" "$OPT/updater/"
install -m 0755 -o root -g root "$HERE/bin/tahator-backup" "$HERE/bin/tahator-restore-drill" "$HERE/bin/tahator-heartbeat" "$HERE/bin/tahator-notify" "$HERE/bin/tahator-setup-code" "$OPT/bin/"
has_key=0; grep -q 'BEGIN PUBLIC KEY' "$ETC/release-keys.pem" && has_key=1

step="GitHub deploy key (read-only, for the releases branch)"; say "GitHub deploy key (read-only, for the releases branch)"
[ -f "$ETC/deploy_key" ] || ssh-keygen -q -t ed25519 -N '' -C "tahator-server-$(hostname)" -f "$ETC/deploy_key"
chmod 0600 "$ETC/deploy_key"
# GitHub's published SSH host key (docs.github.com, "GitHub's SSH key fingerprints"); pinned so the first connection cannot be intercepted.
echo 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' > "$ETC/known_hosts"
if [ ! -f "$ETC/updater.env" ]; then
  (umask 077; cat > "$ETC/updater.env" <<ENV
# Settings of the root updater, backup, restore drill and heartbeat. Root only (mode 600).
UPDATE_DIR=$VAR/updates
STORE_DIR=$STORE
APP_ROOT=$OPT/slots
KEYS_FILE=$ETC/release-keys.pem
NGINX_UPSTREAM=/etc/nginx/tahator-upstream.conf
BACKUP_SCRIPT=$OPT/bin/tahator-backup
RELEASES_GIT_URL=git@github.com:$REPO.git
GIT_SSH_COMMAND="ssh -i $ETC/deploy_key -o IdentitiesOnly=yes -o UserKnownHostsFile=$ETC/known_hosts -o StrictHostKeyChecking=yes"
# Bale bot for reports to the owner (set from the setup page).
BALE_BOT_TOKEN=
BALE_CHAT_ID=
# An outside monitor pinged every five minutes while the server is healthy (optional).
HEARTBEAT_URL=
ENV
  )
fi
chmod 0600 "$ETC/updater.env"
set_env() { # KEY VALUE: replaces the line in updater.env (values are checked first, so sed cannot be tricked)
  grep -q "^$1=" "$ETC/updater.env" && sed -i "s|^$1=.*|$1=$2|" "$ETC/updater.env" || echo "$1=$2" >> "$ETC/updater.env"
}
if [ -n "${BALE_BOT_TOKEN:-}" ]; then
  [[ "$BALE_BOT_TOKEN" =~ ^[0-9]+:[A-Za-z0-9_-]+$ ]] || { echo "BALE_BOT_TOKEN does not look like a bot token" >&2; exit 1; }
  set_env BALE_BOT_TOKEN "$BALE_BOT_TOKEN"
fi
if [ -n "${BALE_CHAT_ID:-}" ]; then
  [[ "$BALE_CHAT_ID" =~ ^-?[0-9]+$ ]] || { echo "BALE_CHAT_ID must be a number" >&2; exit 1; }
  set_env BALE_CHAT_ID "$BALE_CHAT_ID"
fi

step="TLS certificate and Nginx"; say "TLS certificate and Nginx"
ip="${SERVER_IP:-$(hostname -I | awk '{print $1}')}"
if [ ! -f "$ETC/tls/server.crt" ]; then
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 3650 -subj "/CN=$ip" \
    -addext "subjectAltName=IP:$ip" -keyout "$ETC/tls/server.key" -out "$ETC/tls/server.crt" 2>/dev/null
  chmod 0600 "$ETC/tls/server.key"
fi
[ -f /etc/nginx/tahator-upstream.conf ] || printf '# written by the installer; the updater rewrites it\nupstream tahator_app { server 127.0.0.1:8301; keepalive 16; }\n' > /etc/nginx/tahator-upstream.conf
# IPv6 listeners only where the kernel has IPv6 (some servers have it off, and Nginx then refuses the whole file).
if [ -e /proc/net/if_inet6 ]; then
  install -m 0644 "$HERE/nginx/tahator.conf" /etc/nginx/sites-available/tahator
else
  grep -v '^[[:space:]]*listen \[::\]' "$HERE/nginx/tahator.conf" > /etc/nginx/sites-available/tahator
  chmod 0644 /etc/nginx/sites-available/tahator
fi
ln -sf /etc/nginx/sites-available/tahator /etc/nginx/sites-enabled/tahator
rm -f /etc/nginx/sites-enabled/default
nginx -t -q
systemctl enable nginx
systemctl reload nginx || systemctl restart nginx

step="systemd"; say "systemd"
install -m 0644 "$HERE"/systemd/*.service "$HERE"/systemd/*.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now tahator-updater.timer tahator-backup.timer tahator-restore-drill.timer tahator-heartbeat.timer

if [ "${NO_UFW:-0}" != 1 ]; then
  step="firewall"; say "firewall"
  sshport=$(sshd -T 2>/dev/null | awk '/^port /{print $2; exit}')
  ufw allow "${sshport:-22}/tcp" >/dev/null
  ufw allow 80/tcp >/dev/null
  ufw allow 443/tcp >/dev/null
  ufw --force enable >/dev/null
fi

if [ -n "$RELEASE_FILE" ]; then
  install -m 0640 -o tahator -g tahator "$RELEASE_FILE" "$VAR/updates/inbox/$(basename "$RELEASE_FILE")"
fi

reach=0
set -a; . "$ETC/updater.env"; set +a
git ls-remote --exit-code "$RELEASES_GIT_URL" refs/heads/releases >/dev/null 2>&1 && reach=1

say "result"
echo "address: https://$ip  (self-signed certificate until a domain is connected in Settings > Updates > Domain)"
[ "$has_key" = 1 ] || echo "NOT READY: deploy/release-keys.pem has no public signing key yet; no release can be verified."
if [ "$reach" = 0 ] && [ -z "$RELEASE_FILE" ]; then
  echo "Add this line on GitHub as a read-only deploy key of $REPO (Settings > Deploy keys), then run this script again:"
  cat "$ETC/deploy_key.pub"
fi
if [ "$DO_INSTALL" = 1 ] && [ "$has_key" = 1 ] && { [ "$reach" = 1 ] || [ -n "$RELEASE_FILE" ]; }; then
  if node -e 'process.exit(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).running ? 0 : 1)' "$VAR/updates/state.json" 2>/dev/null; then
    echo "a version is already running; new versions are installed from Settings > Updates"
  else
    step="installing the newest signed release"; say "installing the newest signed release"
    systemctl stop tahator-updater.timer
    while systemctl is-active --quiet tahator-updater.service; do sleep 2; done
    node "$OPT/updater/tahator-updater.mjs" --install-latest && ok=1 || ok=0
    systemctl start tahator-updater.timer
    [ "$ok" = 1 ] || { echo "install failed; see Settings > Updates or $VAR/updates/state.json" >&2; "$OPT/bin/tahator-notify" "نصب نسخه روی سرور انجام نشد؛ جزئیات در $VAR/updates/state.json" || true; exit 1; }
  fi
  step="setup code"
  SERVER_IP="$ip" "$OPT/bin/tahator-setup-code" || true
fi
echo "done"
