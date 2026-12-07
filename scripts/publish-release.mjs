/**
 * Publishes a signed release: adds release-out/<version>/ as the folder <version>/ on the append-only «releases» branch, tags the
 * source commit v<version>, pushes both, and writes the one-file bundle release-out/tahator-<version>.release for upload by hand
 * (when GitHub is cut off from the server).
 *
 * Rules: runs only after the owner said «نسخه بساز» and the release verifies against deploy/release-keys.pem; a version folder or tag that
 * already exists is refused; versions only go up; the branch only moves forward (a plain push, never --force).
 * Never: rewrites or deletes anything on the releases branch; publishes an unsigned release.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RELEASE_FILES, VERSION_RE, compareVersions, verifyRelease } from '../deploy/updater/release-lib.mjs';

const version = process.argv[2];
const remote = process.env.RELEASE_REMOTE ?? 'origin';
if (!version || !VERSION_RE.test(version)) { console.error('usage: publish-release.mjs <version>'); process.exit(2); }
const git = (args, cwd = process.cwd()) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const src = join('release-out', version);
const r = verifyRelease(src, readFileSync('deploy/release-keys.pem', 'utf8'), version);
if (!r.ok) { console.error(`refused: ${r.reason}`); process.exit(1); }
const commit = r.requires.commit;
if (git(['tag', '--list', `v${version}`]) || git(['ls-remote', '--tags', remote, `refs/tags/v${version}`])) { console.error(`tag v${version} exists`); process.exit(1); }

const work = mkdtempSync(join(tmpdir(), 'tahator-releases-'));
const hasBranch = !!git(['ls-remote', '--heads', remote, 'releases']);
try {
  if (hasBranch) {
    git(['fetch', remote, 'releases']);
    git(['worktree', 'add', '--detach', work, 'FETCH_HEAD']);
  } else {
    git(['worktree', 'add', '--detach', work]);
    git(['checkout', '--orphan', `releases-${version}`], work);
    git(['rm', '-rf', '--quiet', '.'], work);
    writeFileSync(join(work, 'README.md'), '# Tahator releases\n\nAppend-only: one signed folder per version. Never edit or delete a folder here (decision 0012).\n');
  }
  const existing = readdirSync(work).filter((f) => VERSION_RE.test(f));
  if (existing.includes(version)) throw new Error(`releases/${version} exists`);
  const newest = existing.sort(compareVersions).at(-1);
  if (newest && compareVersions(version, newest) <= 0) throw new Error(`version ${version} is not above ${newest}`);
  cpSync(src, join(work, version), { recursive: true });
  git(['add', '--all'], work);
  git(['-c', 'user.name=Tahator release', '-c', 'user.email=release@tahator.invalid', 'commit', '--quiet', '-m', `release v${version} (${commit.slice(0, 12)})`], work);
  git(['push', remote, 'HEAD:refs/heads/releases'], work);
  git(['tag', '-a', `v${version}`, commit, '-m', `Tahator ${version}`]);
  git(['push', remote, `refs/tags/v${version}`]);
} finally {
  try { git(['worktree', 'remove', '--force', work]); } catch { rmSync(work, { recursive: true, force: true }); }
}

const bundle = join('release-out', `tahator-${version}.release`);
if (!existsSync(bundle)) execFileSync('tar', ['--owner=0', '--group=0', '--numeric-owner', '-cf', bundle, '-C', src, ...RELEASE_FILES(version)]);
console.log(`published v${version}: releases/${version} and tag v${version}; upload bundle: ${bundle}`);
