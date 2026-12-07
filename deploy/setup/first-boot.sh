#!/bin/bash
# Tahator first boot on a new server, run by systemd (tahator-first-boot.service) until it succeeds; written to the server by the
# user-data text that the phone setup page makes (deploy/setup/server-setup.html). Every step is reported in Bale and on the console.
#   1. wait for the network (up to 10 minutes per try)    2. pair with the owner's Bale chat (the owner sends the pairing word to the bot)
#   3. make a read-only GitHub deploy key and wait until the owner adds it    4. fetch the newest release and check its signature and hashes
#   5. run that release's deploy/install.sh, which installs, then sends the address and the one-time setup code
#   tahator-first-boot --verify <release dir> <keys.pem>   only checks a release folder (used by the tests)
# Rules: resumes where it stopped (the chat id and the deploy key are kept); a release is used only if its SHA256SUMS signature matches a
#        key that came in the user data and every hash matches; each Bale message is tried three times.
# Never: prints the bot token or a private key; runs anything from a release before it is verified; asks the owner for a password.
set -uo pipefail
ETC="${ETC:-/etc/tahator}"
[ -r "$ETC/bootstrap.env" ] && . "$ETC/bootstrap.env"
BALE_API="${BALE_API:-https://tapi.bale.ai}"
REPO="${REPO:-bahraniali/tahator}"
GIT_URL="${GIT_URL:-git@github.com:$REPO.git}"
KEYS="${KEYS:-$ETC/bootstrap-keys.pem}"
WORK="${WORK:-/var/lib/tahator-first-boot}"
FILES_RE='^(tahator-[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}\.tar\.gz|release-requires\.json|NOTES\.md|SHA256SUMS|SHA256SUMS\.sig)$'

log() { printf '[first-boot %s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }

# bale <method> <json body file>: calls the Bot API with the token kept off the command line; prints the answer.
bale() {
  curl -sS --max-time "${3:-20}" -H 'Content-Type: application/json' --data-binary @"$2" -K - 2>/dev/null <<CFG
url = "$BALE_API/bot${BALE_BOT_TOKEN}/$1"
CFG
}

# tell <text>: one message to the paired chat, three tries; also to the log and console.
tell() {
  log "$1"
  [ -n "${CHAT_ID:-}" ] || return 0
  local body; body=$(mktemp)
  python3 -c 'import json,sys; print(json.dumps({"chat_id": sys.argv[1], "text": sys.argv[2]}))' "$CHAT_ID" "$1" > "$body"
  for _ in 1 2 3; do
    case "$(bale sendMessage "$body")" in *'"ok":true'*) rm -f "$body"; return 0 ;; esac
    sleep "${RETRY_SEC:-5}"
  done
  rm -f "$body"
  log "Bale did not accept the message"
}

# tell_once <key> <text>: like tell, but only the first time (the service retries every minute; the owner must not get a flood).
tell_once() {
  [ -f "$WORK/told-$1" ] && { log "$2"; return 0; }
  tell "$2"; touch "$WORK/told-$1"
}

# verify_release <dir> <keys.pem>: exactly the five files, a signature from a trusted key, every hash right. Prints the version.
verify_release() {
  local dir="$1" keys="$2" v="" f n=0 ok=0 tmpk
  for f in "$dir"/*; do
    n=$((n + 1))
    [[ "$(basename "$f")" =~ $FILES_RE ]] || { log "unexpected file in release: $(basename "$f")"; return 1; }
    [[ "$(basename "$f")" =~ ^tahator-(.*)\.tar\.gz$ ]] && v="${BASH_REMATCH[1]}"
  done
  [ "$n" = 5 ] && [ -n "$v" ] || { log "release folder is incomplete"; return 1; }
  [ "$(basename "$dir")" = "$v" ] || { log "folder name does not match the version"; return 1; }
  base64 -d "$dir/SHA256SUMS.sig" > "$WORK/sig.bin" 2>/dev/null || { log "signature is not base64"; return 1; }
  tmpk=$(mktemp -d)
  awk -v d="$tmpk" '/BEGIN PUBLIC KEY/{n++; f=d"/k"n".pem"} f{print > f} /END PUBLIC KEY/{f=""}' "$keys"
  for k in "$tmpk"/k*.pem; do
    [ -f "$k" ] || continue
    openssl pkeyutl -verify -pubin -inkey "$k" -rawin -in "$dir/SHA256SUMS" -sigfile "$WORK/sig.bin" >/dev/null 2>&1 && ok=1 && break
  done
  rm -rf "$tmpk"
  [ "$ok" = 1 ] || { log "the signature does not match any trusted key"; return 1; }
  grep -Eqv '^[0-9a-f]{64}  [A-Za-z0-9._-]+$' "$dir/SHA256SUMS" && { log "bad line in SHA256SUMS"; return 1; }
  for f in "tahator-$v.tar.gz" release-requires.json NOTES.md; do
    grep -q "  $f\$" "$dir/SHA256SUMS" || { log "SHA256SUMS does not list $f"; return 1; }
  done
  (cd "$dir" && sha256sum --quiet --strict -c SHA256SUMS) || { log "a hash does not match"; return 1; }
  echo "$v"
}

if [ "${1:-}" = "--verify" ]; then
  mkdir -p "$WORK"
  verify_release "$2" "$3"
  exit $?
fi

[ -n "${BALE_BOT_TOKEN:-}" ] && [ -n "${PAIR_WORD:-}" ] || { log "bootstrap.env is missing the bot token or the pairing word"; exit 1; }
[ "$(id -u)" = 0 ] || { log "must run as root"; exit 1; }
mkdir -p "$WORK"; chmod 700 "$WORK"
[ -r "$WORK/chat" ] && CHAT_ID=$(cat "$WORK/chat")

# 1. network
log "waiting for the network"
for i in $(seq 1 60); do
  curl -s --max-time 8 -o /dev/null "$BALE_API" && curl -s --max-time 8 -o /dev/null https://github.com && break
  [ "$i" = 60 ] && { log "no network after 10 minutes; trying again in a minute"; exit 1; }
  sleep 10
done

# 2. pairing: the first message whose text is exactly the pairing word gives the owner's chat id
if [ -z "${CHAT_ID:-}" ]; then
  log "send the pairing word to your Bale bot now"
  offset=0
  for _ in $(seq 1 "${PAIR_POLLS:-120}"); do
    body=$(mktemp)
    printf '{"offset":%s,"timeout":25}' "$offset" > "$body"
    answer=$(bale getUpdates "$body" 40)
    rm -f "$body"
    read -r offset CHAT_ID < <(printf '%s' "$answer" | python3 -c '
import json, sys
word, off, chat = sys.argv[1], int(sys.argv[2]), ""
try:
    for u in json.load(sys.stdin).get("result", []):
        off = max(off, u["update_id"] + 1)
        m = u.get("message") or {}
        if not chat and (m.get("text") or "").strip() == word:
            chat = str(m["chat"]["id"])
except Exception:
    pass
print(off, chat)' "$PAIR_WORD" "$offset")
    [ -n "${CHAT_ID:-}" ] && break
    sleep "${PAIR_SLEEP:-5}"
  done
  [ -n "${CHAT_ID:-}" ] || { log "the pairing word did not arrive; trying again in a minute"; exit 1; }
  printf '%s' "$CHAT_ID" > "$WORK/chat"
  tell "۱ از ۵ — سرور تازهٔ تهاتر به بله وصل شد. از این به بعد هر قدم را اینجا خبر می‌دهم."
fi

# 3. GitHub deploy key (read-only); the owner adds it once
command -v git >/dev/null || { DEBIAN_FRONTEND=noninteractive apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y -q git openssh-client; }
mkdir -p "$ETC"; chmod 750 "$ETC"
[ -f "$ETC/deploy_key" ] || ssh-keygen -q -t ed25519 -N '' -C "tahator-server" -f "$ETC/deploy_key"
echo 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' > "$ETC/known_hosts"
export GIT_SSH_COMMAND="ssh -i $ETC/deploy_key -o IdentitiesOnly=yes -o UserKnownHostsFile=$ETC/known_hosts -o StrictHostKeyChecking=yes"
if ! git ls-remote "$GIT_URL" HEAD >/dev/null 2>&1; then
  tell_once deploy-key "۲ از ۵ — سرور یک کلید فقط‌خواندنی برای گرفتن نسخه‌ها از GitHub ساخت. این را باز کنید:
https://github.com/$REPO/settings/keys/new
در Title بنویسید tahator-server، پیام بعدی را کامل در Key بچسبانید، تیک Allow write access را نزنید و Add key را بزنید."
  tell_once deploy-key-text "$(cat "$ETC/deploy_key.pub")"
  waited=0
  until git ls-remote "$GIT_URL" HEAD >/dev/null 2>&1; do
    sleep 30; waited=$((waited + 30))
    [ $((waited % 1800)) = 0 ] && tell "هنوز منتظر کلید GitHub هستم. دو پیام بالاتر را ببینید."
  done
fi
tell_once access "۳ از ۵ — دسترسی به نسخه‌ها برقرار است؛ نسخهٔ تازه را می‌گیرم و امضایش را بررسی می‌کنم."

# 4. newest signed release
rm -rf "$WORK/releases"
newest=""
if git clone -q --depth 1 --branch releases --single-branch "$GIT_URL" "$WORK/releases" 2>/dev/null; then
  newest=$(ls -1 "$WORK/releases" | grep -E '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$' | sort -V | tail -n 1)
fi
[ -n "$newest" ] || { tell_once no-release "هنوز هیچ نسخه‌ای منتشر نشده. سرور هر دقیقه نگاه می‌کند و وقتی نسخه آمد خودش ادامه می‌دهد."; exit 1; }
v=$(verify_release "$WORK/releases/$newest" "$KEYS") || { tell_once "bad-$newest" "نسخهٔ $newest بررسی امضا را رد کرد؛ نصب نمی‌کنم. Claude را خبر کنید."; exit 1; }
rm -rf "$WORK/app"; mkdir -p "$WORK/app"
tar -xzf "$WORK/releases/$v/tahator-$v.tar.gz" -C "$WORK/app" --no-same-owner
[ -f "$WORK/app/deploy/install.sh" ] || { tell "نسخهٔ $v نصب‌کننده ندارد."; exit 1; }

# 5. install (the installer reports its own stop, and at the end sends the address and the setup code)
tell_once "install-$v" "۴ از ۵ — نسخهٔ $v امضا و هش درست است. نصب شروع شد؛ حدود ۱۰ تا ۱۵ دقیقه طول می‌کشد."
BALE_BOT_TOKEN="$BALE_BOT_TOKEN" BALE_CHAT_ID="$CHAT_ID" REPO="$REPO" bash "$WORK/app/deploy/install.sh" || exit 1
touch "$ETC/first-boot.done"
rm -f "$ETC/bootstrap.env"
log "first boot finished"
