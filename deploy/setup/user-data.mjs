// Makes the «user data» text for a new server (used by server-setup.html and its test). Plain browser JavaScript, no imports.
// The text is a bash script: it writes the bot token and pairing word (root-only), the trusted release keys, the first-boot script,
// and a systemd service with a timer that runs first boot every minute until it succeeds. TAHATOR_ROOT prefixes every path (tests only).

export const TOKEN_RE = /^[0-9]{5,15}:[A-Za-z0-9_-]{20,80}$/;
export const PAIR_RE = /^tahator-[0-9]{6}$/;

export function makeUserData(o) {
  if (!TOKEN_RE.test(o.token)) throw new Error('bad token');
  if (!PAIR_RE.test(o.pairWord)) throw new Error('bad pairing word');
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(o.repo)) throw new Error('bad repo');
  for (const [name, text] of [['FB', o.firstBoot], ['KEYS', o.keys]]) {
    if (text.split('\n').some((l) => l.trim() === 'TAHATOR_' + name)) throw new Error('the text contains its own end marker');
  }
  const nl = (s) => (s.endsWith('\n') ? s : s + '\n');
  return [
    '#!/bin/bash',
    '# Tahator: first boot of a new server. Made by the phone setup page. It holds the Bale bot token: paste it only into your own server panel.',
    'set -eu',
    'R="${TAHATOR_ROOT:-}"',
    'mkdir -p "$R/etc/tahator" "$R/usr/local/sbin" "$R/etc/systemd/system"',
    'chmod 750 "$R/etc/tahator"',
    '(umask 077; cat > "$R/etc/tahator/bootstrap.env" <<\'TAHATOR_ENV\'',
    `BALE_BOT_TOKEN='${o.token}'`,
    `PAIR_WORD='${o.pairWord}'`,
    `REPO='${o.repo}'`,
    'TAHATOR_ENV',
    ')',
    'cat > "$R/etc/tahator/bootstrap-keys.pem" <<\'TAHATOR_KEYS\'',
    nl(o.keys) + 'TAHATOR_KEYS',
    'cat > "$R/usr/local/sbin/tahator-first-boot" <<\'TAHATOR_FB\'',
    nl(o.firstBoot) + 'TAHATOR_FB',
    'chmod 755 "$R/usr/local/sbin/tahator-first-boot"',
    'cat > "$R/etc/systemd/system/tahator-first-boot.service" <<\'TAHATOR_UNIT\'',
    '[Unit]',
    'Description=Tahator first boot (reports every step in Bale)',
    'Wants=network-online.target',
    'After=network-online.target',
    'ConditionPathExists=!/etc/tahator/first-boot.done',
    '[Service]',
    'Type=oneshot',
    'ExecStart=/usr/local/sbin/tahator-first-boot',
    'TimeoutStartSec=infinity',
    'StandardOutput=journal+console',
    'StandardError=journal+console',
    'TAHATOR_UNIT',
    'cat > "$R/etc/systemd/system/tahator-first-boot.timer" <<\'TAHATOR_TIMER\'',
    '[Unit]',
    'Description=Retry Tahator first boot every minute until it succeeds',
    '[Timer]',
    'OnActiveSec=10s',
    'OnUnitInactiveSec=60s',
    '[Install]',
    'WantedBy=timers.target',
    'TAHATOR_TIMER',
    'if [ -z "$R" ]; then',
    '  systemctl daemon-reload',
    '  systemctl enable --now tahator-first-boot.timer',
    '  echo "Tahator first boot is running; follow it in Bale or with: journalctl -u tahator-first-boot -f" > /dev/console 2>/dev/null || true',
    'fi',
    '',
  ].join('\n');
}
