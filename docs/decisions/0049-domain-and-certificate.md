# 0049 A domain and its certificate from the settings page

Date: 2026-12-29. The owner chose the domain pollll.ir and said the app is not reachable on it yet. Until now the server only had a
self-signed certificate for its IP.

## Decision
- The owner sets the A records (@ and www) to the server's IP at the DNS provider, then types the domain in Settings → «به‌روزرسانی»
  → «دامنه» and taps «وصل کن». The app only writes a `domain` request file. The root updater runs `tahator-domain <domain>` within
  a minute. The name is checked against one pattern (DOMAIN_RE) in the app and in the updater, and the script checks it a third time.
  It is passed as an argument, never through a shell.
- tahator-domain does the following:
  1. Checks that the A record points at this server. If it doesn't, it stops with the reason and touches nothing.
  2. Adds the ACME folder to an older Nginx site file once. New installs have it in deploy/nginx/tahator.conf.
  3. Installs certbot if it is missing.
  4. Gets a Let's Encrypt certificate (webroot, no e-mail, cert name `tahator`). www is included only when it also points here.
  5. Keeps the self-signed pair as server-ip.crt/key and makes /etc/tahator/tls/server.crt/key links to the certificate. This means
     the site file, which the installer rewrites, is never edited for the certificate.
  6. Runs every Nginx change through `nginx -t`. If the certificate is refused, the self-signed pair comes back.
  7. Writes domain.json, which the page shows, and sends a Bale message.
- certbot's own timer renews the certificate. Its deploy hook reloads Nginx.
- On a server whose updater is too old to know `domain`, the same script can be run once as root:
  `sudo /opt/tahator/bin/tahator-domain pollll.ir` (after installing a version that has it).

## Risk
- Let's Encrypt checks the domain from abroad. While Iran's international traffic is cut or the DNS servers of the domain cannot be
  reached from outside, issuing or renewing fails. The page then shows the reason and the server keeps working on its IP. A certificate
  lasts 90 days and renewal starts 30 days before the end, so short cuts are absorbed.
- Let's Encrypt may refuse a name under US sanctions rules (subscriber agreement). Then the fallback is a CDN with its own certificate
  in front of the server. That is not built here.
