#!/usr/bin/env node
/**
 * Rewrites opencode-v2.lock.json from the published engine release.
 *
 * Every platform descriptor is downloaded from the release tag and validated
 * against the tag, the engine package version and the engine contract before
 * the lock changes. Bun executor pins are carried over unchanged: they pin the
 * official Bun release that runs the JavaScript engine.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..', '..');
const releaseRepository = '777genius/agent-teams-ai';
const enginePackage = JSON.parse(
  fs.readFileSync(path.join(repoRoot, 'packages/opencode-v2-engine/package.json'), 'utf8')
);
const version = enginePackage.version;
const releaseTag = `opencode-v2-v${version}`;
const qualifications = JSON.parse(
  fs.readFileSync(
    path.join(
      repoRoot,
      'packages/opencode-v2-engine/src/services/opencode/compatibility/opencode-v2-qualifications.json'
    ),
    'utf8'
  )
);

const platforms = [
  'darwin-arm64',
  'darwin-x64',
  'linux-arm64',
  'linux-x64',
  'win32-arm64',
  'win32-x64',
];

function fail(message) {
  console.error(`[update-opencode-v2-lock] ${message}`);
  process.exit(1);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function compareVersions(left, right) {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) if (a[index] !== b[index]) return a[index] - b[index];
  return 0;
}

function qualified(platformKey) {
  return qualifications.versions
    .filter((record) => record.scope === 'team-launch' && record.platforms.includes(platformKey))
    .map((record) => record.version)
    .sort(compareVersions);
}

const deliveryPlatforms = platforms.filter((key) => qualified(key).length > 0);
const temp = fs.mkdtempSync(path.join(repoRoot, '.opencode-v2-release-'));
const deliveries = {};
for (const platformKey of deliveryPlatforms) {
  const asset = `opencode-v2-delivery-${platformKey}.json`;
  execFileSync(
    'gh',
    [
      'release',
      'download',
      releaseTag,
      '--repo',
      releaseRepository,
      '--pattern',
      asset,
      '--dir',
      temp,
      '--clobber',
    ],
    { stdio: 'inherit' }
  );
  const descriptor = readJson(path.join(temp, asset));
  if (descriptor.runtimeVersion !== version) {
    fail(`${platformKey}: runtimeVersion ${descriptor.runtimeVersion} does not match ${version}`);
  }
  if (`${descriptor.platform}-${descriptor.arch}` !== platformKey) {
    fail(`${platformKey}: descriptor names ${descriptor.platform}-${descriptor.arch}`);
  }
  if (JSON.stringify(descriptor.engineVersions) !== JSON.stringify(qualified(platformKey))) {
    fail(`${platformKey}: engine versions ${descriptor.engineVersions} do not match the contract`);
  }
  deliveries[platformKey] = descriptor;
}
fs.rmSync(temp, { recursive: true, force: true });

const commits = new Set(Object.values(deliveries).map((row) => row.sourceCommit));
if (commits.size !== 1) fail(`release descriptors disagree on sourceCommit: ${[...commits]}`);
const [sourceCommit] = commits;
if (!/^[a-f0-9]{40}$/.test(sourceCommit)) fail(`invalid sourceCommit ${sourceCommit}`);
if (!fs.existsSync(path.join(repoRoot, 'opencode-v2.lock.json'))) fail('lock file missing');

const previous = readJson(path.join(repoRoot, 'opencode-v2.lock.json'));
const lock = {
  version,
  sourceRepository: releaseRepository,
  sourceCommit,
  releaseRepository,
  releaseTag,
  opencodeV2: {
    cliVersionPolicy: 'stable-v2-qualified-engine',
    range: { minimum: '2.0.0', below: '3.0.0' },
    qualified: Object.fromEntries(platforms.map((key) => [key, qualified(key)])),
  },
  opencodeV2Delivery: deliveries,
  opencodeV2Executors: previous.opencodeV2Executors,
};

fs.writeFileSync(
  path.join(repoRoot, 'opencode-v2.lock.json'),
  `${JSON.stringify(lock, null, 2)}\n`
);
console.log(`[update-opencode-v2-lock] wrote ${releaseTag} from ${sourceCommit}`);
