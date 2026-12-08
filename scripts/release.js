// Releases a new version of iD+: bumps idPlusVersion in package.json, adds the changes since the last release to
// IDPLUS_CHANGELOG.md, commits and tags them, and pushes dev and main, which deploys.
//
//   npm run release -- <major|minor|patch> [--dry-run] [--skip-checks]
//
// The changes listed are this fork's own commits since the last idplus-v* tag; commits merged in from upstream iD
// are summed up as the iD version the release is based on.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const PACKAGE = 'package.json';
const CHANGELOG = 'IDPLUS_CHANGELOG.md';
const TAG_PREFIX = 'idplus-v';
const BRANCH = 'dev';
const CHANGELOG_HEADER = '# iD+ changelog\n\nChanges in iD+ itself. For changes in the iD it builds on, see CHANGELOG.md.\n';

const args = process.argv.slice(2);
const level = args.find(arg => !arg.startsWith('--'));
const dryRun = args.includes('--dry-run');
const skipChecks = args.includes('--skip-checks');

function git(...gitArgs) {
  return execFileSync('git', gitArgs, { encoding: 'utf8' }).trim();
}

function run(command, commandArgs) {
  console.info(`$ ${command} ${commandArgs.join(' ')}`);
  if (!dryRun) execFileSync(command, commandArgs, { stdio: 'inherit' });
}

function fail(message) {
  console.error(`release: ${message}`);
  process.exit(1);
}

function bump(version, part) {
  const [major, minor, patch] = version.split('.').map(Number);
  if (part === 'major') return `${major + 1}.0.0`;
  if (part === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}


if (!['major', 'minor', 'patch'].includes(level)) {
  fail('say which part of the version to bump: npm run release -- <major|minor|patch> [--dry-run] [--skip-checks]');
}

if (git('rev-parse', '--abbrev-ref', 'HEAD') !== BRANCH) fail(`check out ${BRANCH} first`);
if (git('status', '--porcelain')) {
  if (!dryRun) fail('commit or stash your changes first');
  console.warn('release: there are uncommitted changes, which a real release would refuse\n');
}

git('fetch', '--quiet', 'origin');
try {
  git('merge-base', '--is-ancestor', `origin/${BRANCH}`, 'HEAD');
} catch {
  fail(`origin/${BRANCH} has commits this ${BRANCH} doesn't: pull them first`);
}

const lastTag = git('tag', '--list', `${TAG_PREFIX}*`, '--sort=-v:refname').split('\n')[0] || null;
const range = lastTag ? [`${lastTag}..HEAD`] : ['HEAD'];
const changes = git('log', '--no-merges', '--reverse', '--format=%s', ...range, '--not', '--remotes=upstream')
  .split('\n')
  .filter(Boolean);

const pkgText = fs.readFileSync(PACKAGE, 'utf8');
const pkg = JSON.parse(pkgText);
const current = pkg.idPlusVersion;
if (!/^\d+\.\d+\.\d+$/.test(current || '')) fail(`idPlusVersion in ${PACKAGE} isn't a version: ${current}`);
const next = bump(current, level);

// a change in the iD version since the last release is worth a line of its own
const lastIdVersion = lastTag ? JSON.parse(git('show', `${lastTag}:${PACKAGE}`)).version : null;
if (lastIdVersion && lastIdVersion !== pkg.version) {
  changes.push(`Update iD from ${lastIdVersion} to ${pkg.version}`);
}
if (!changes.length) fail(`nothing has changed since ${lastTag}`);

const now = new Date();
const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');
const section = `## ${next} (${date}), based on iD ${pkg.version}\n\n` + changes.map(change => `- ${change}`).join('\n') + '\n';

console.info(`iD+ ${current} -> ${next}${lastTag ? `, changes since ${lastTag}` : ''}:\n\n${section}`);

if (!skipChecks) {
  run('npx', ['eslint', 'config', 'scripts', 'test/spec', 'modules']);
  run('npx', ['tsc']);
  run('npx', ['vitest', 'run', '--no-isolate']);
}

if (!dryRun) {
  fs.writeFileSync(PACKAGE, pkgText.replace(/("idPlusVersion":\s*")[^"]*(")/, `$1${next}$2`));
  const log = fs.existsSync(CHANGELOG) ? fs.readFileSync(CHANGELOG, 'utf8') : CHANGELOG_HEADER;
  const body = log.startsWith(CHANGELOG_HEADER) ? log.slice(CHANGELOG_HEADER.length).replace(/^\n+/, '') : log;
  fs.writeFileSync(CHANGELOG, `${CHANGELOG_HEADER}\n${section}\n${body}`);
}

const tag = TAG_PREFIX + next;
run('git', ['add', PACKAGE, CHANGELOG]);
run('git', ['commit', '--quiet', '-m', `Release iD+ ${next}`]);
run('git', ['tag', '--annotate', tag, '--message', `iD+ ${next}\n\n${changes.map(change => `- ${change}`).join('\n')}`]);
// every release tag, so any made before this script pushed tags go up too
run('git', ['push', '--quiet', 'origin', BRANCH, `${BRANCH}:main`, `refs/tags/${TAG_PREFIX}*:refs/tags/${TAG_PREFIX}*`]);
try {
  git('rev-parse', '--verify', '--quiet', 'refs/heads/main');
  run('git', ['branch', '--force', 'main', BRANCH]);
} catch {
  // no local main to keep in step
}

console.info(dryRun ? '\nDry run: nothing was changed.' : `\nReleased iD+ ${next}: pushing main deploys it.`);
