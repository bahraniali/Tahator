# 0022 Releases are signed in GitHub with a second key

Date: 2026-12-08. The owner chose «امضای خودکار در گیت» on the decision card (meeting 2, section 6). Changes the per-release phone step of 0014.

## Decision
- A second Ed25519 key, the CI key, signs releases in GitHub Actions (.github/workflows/release.yml). The owner makes it on the phone signing page (section 3) and pastes the private part straight into the repository secret `RELEASE_SIGNING_KEY`. The private part never appears in chat, on screen or in a file. Only the public `TAHATOR-PUBKEY ci …` line comes to chat, and it is appended to deploy/release-keys.pem.
- The workflow starts when package.json's version on main changes. Versions are still bumped only when the owner says «نسخه بساز». The workflow runs the full gate (`npm run release`), signs, publishes the append-only `releases` folder and the tag, and keeps the upload bundle as an artifact. A version already tagged is skipped.
- The phone key stays trusted, as a fallback and for emergencies. Installing on a server still needs the owner's tap in Settings → «به‌روزرسانی», except on first boot.
- Trusted keys follow the newest installed release. After a healthy switch, the updater copies the release's release-keys.pem, its own files and the bin scripts into place. A release without any key never empties the file. A key left out of a release is no longer trusted after that release is installed, which is how a leaked CI key is revoked: publish a phone-signed release without it.
- Servers whose updater predates 0.2.0 need one root run of the installer from the live slot (docs/operations/deploy.md).

## Risk
Anyone who can merge to main can publish a signed release. Only the owner and Claude can write. main changes only through pull requests, and servers install only on the owner's tap.
