// Releases a new version of iD+: bumps the version in idplus.json, turns the Unreleased section of
// IDPLUS_CHANGELOG.md into the new version's, commits and tags them, and pushes dev and main, which deploys.
//
//   npm run release -- <major|minor|patch> [--dry-run] [--skip-checks]
//
// The notes are the ones written under Unreleased; the commits since the last release are only listed, to check
// nothing is missing from them.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const PACKAGE = 'package.json';
// kept out of package.json, so a release doesn't change it and the deploy keeps its cached npm install
const VERSION_FILE = 'idplus.json';
const CHANGELOG = 'IDPLUS_CHANGELOG.md';
const TAG_PREFIX = 'idplus-v';
const BRANCH = 'dev';
const UNRELEASED = '## Unreleased';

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
const commits = git('log', '--no-merges', '--reverse', '--format=%s', ...range, '--not', '--remotes=upstream')
  .split('\n')
  .filter(Boolean);

const pkg = JSON.parse(fs.readFileSync(PACKAGE, 'utf8'));
const versionText = fs.readFileSync(VERSION_FILE, 'utf8');
const current = JSON.parse(versionText).version;
if (!/^\d+\.\d+\.\d+$/.test(current || '')) fail(`the version in ${VERSION_FILE} isn't a version: ${current}`);
const next = bump(current, level);

const log = fs.readFileSync(CHANGELOG, 'utf8');
const start = log.indexOf(`\n${UNRELEASED}\n`);
if (start === -1) fail(`${CHANGELOG} has no "${UNRELEASED}" section`);
const bodyStart = start + UNRELEASED.length + 2;
const nextSection = log.indexOf('\n## ', bodyStart);
const bodyEnd = nextSection === -1 ? log.length : nextSection;
let notes = log.slice(bodyStart, bodyEnd).trim();

// a change in the iD version since the last release is worth a line of its own
const lastIdVersion = lastTag ? JSON.parse(git('show', `${lastTag}:${PACKAGE}`)).version : null;
if (lastIdVersion && lastIdVersion !== pkg.version) {
  notes += `${notes ? '\n' : ''}- Update iD from ${lastIdVersion} to ${pkg.version}`;
}
if (!notes) fail(`write what changed under "${UNRELEASED}" in ${CHANGELOG} first`);

const now = new Date();
const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');
const heading = `## ${next} (${date}), based on iD ${pkg.version}`;

console.info(`iD+ ${current} -> ${next}\n\n${heading}\n\n${notes}\n`);
console.info(`Commits since ${lastTag || 'the start'}, to check against the notes:\n${commits.map(c => `  ${c}`).join('\n')}\n`);

if (!skipChecks) {
  run('npx', ['eslint', 'config', 'scripts', 'test/spec', 'modules']);
  run('npx', ['tsc']);
  run('npx', ['vitest', 'run', '--no-isolate']);
}

if (!dryRun) {
  fs.writeFileSync(VERSION_FILE, versionText.replace(/("version":\s*")[^"]*(")/, `$1${next}$2`));
  // a fresh, empty Unreleased section above the new version's
  fs.writeFileSync(CHANGELOG, log.slice(0, start) + `\n${UNRELEASED}\n\n${heading}\n\n${notes}\n` + log.slice(bodyEnd));
}

const tag = TAG_PREFIX + next;
run('git', ['add', VERSION_FILE, CHANGELOG]);
run('git', ['commit', '--quiet', '-m', `Release iD+ ${next}`]);
run('git', ['tag', '--annotate', tag, '--message', `iD+ ${next}\n\n${notes}`]);
// every release tag, so any made before this script pushed tags go up too
run('git', ['push', '--quiet', 'origin', BRANCH, `${BRANCH}:main`, `refs/tags/${TAG_PREFIX}*:refs/tags/${TAG_PREFIX}*`]);
try {
  git('rev-parse', '--verify', '--quiet', 'refs/heads/main');
  run('git', ['branch', '--force', 'main', BRANCH]);
} catch {
  // no local main to keep in step
}

console.info(dryRun ? '\nDry run: nothing was changed.' : `\nReleased iD+ ${next}: pushing main deploys it.`);
