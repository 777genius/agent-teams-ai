import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  assertRoundTrip,
  nonCohortDependencyGraph,
  PACKAGE_NAMES,
  PREVIOUS_DESKTOP,
  PREVIOUS_SOURCE,
  pruneConsumerLock,
  sha256,
  validateCohort,
  verifyArchive,
} from './cohort-rollback.ts';

const currentManifest = JSON.parse(
  await readFile(new URL('../../../vendor/pr-monitor/manifest.json', import.meta.url), 'utf8')
);
const current = validateCohort(currentManifest);
const hashes = [
  '3602ed10f827bfc259fe3b3669b0f8e53587b180c70d3fcbc830fdebd1d18915',
  'a39cc0173c0e254e61c1fa4b2e7776013a59a35142b35fd6dd0efdc130c38852',
  '8a2057745e27189170a8007a5b6f870085a7a6373533febe15c2511c6a7e56ab',
];
const previousManifest = {
  sourceRepository: 'https://github.com/777genius/pr-monitor',
  sourceSha: PREVIOUS_SOURCE,
  packages: PACKAGE_NAMES.map((name, i) => ({
    name,
    version: '0.2.0',
    file: name.replace('@', '').replace('/', '-') + '-0.2.0.tgz',
    sha256: hashes[i],
  })),
};

test('registry deprecation text does not hide changes to resolved dependencies', () => {
  const baseline = {
    packages: {
      'tw-animate-css@1.4.0': { resolution: { integrity: 'sha512-pinned' } },
      '@pr-monitor/core@0.2.0': { resolution: { integrity: 'cohort' } },
    },
    snapshots: { 'tw-animate-css@1.4.0': { dependencies: { example: '1.0.0' } } },
  };
  const withAdvisory = structuredClone(baseline);
  const cssPackage: { resolution: { integrity: string }; deprecated?: string } =
    withAdvisory.packages['tw-animate-css@1.4.0'];
  cssPackage.deprecated = 'No longer maintained';
  assert.deepEqual(nonCohortDependencyGraph(withAdvisory), nonCohortDependencyGraph(baseline));
  assert.equal(cssPackage.deprecated, 'No longer maintained');
  cssPackage.resolution.integrity = 'sha512-changed';
  assert.notDeepEqual(nonCohortDependencyGraph(withAdvisory), nonCohortDependencyGraph(baseline));
  cssPackage.resolution.integrity = 'sha512-pinned';
  withAdvisory.snapshots['tw-animate-css@1.4.0'].dependencies.example = '2.0.0';
  assert.notDeepEqual(nonCohortDependencyGraph(withAdvisory), nonCohortDependencyGraph(baseline));
  const malformed = structuredClone(baseline);
  Reflect.set(malformed.packages['tw-animate-css@1.4.0'], 'deprecated', { unexpected: true });
  assert.notDeepEqual(nonCohortDependencyGraph(malformed), nonCohortDependencyGraph(baseline));
});

test('consumer selection retains exact peer/optional dependencies and only their existing patches', () => {
  const lock = {
    importers: {
      '.': { dependencies: { host: { version: '1.0.0(react@19.2.5)' } }, devDependencies: {} },
    },
    packages: {
      'host@1.0.0': {},
      'react@19.2.5': {},
      'patched@1.0.0': {},
      'optional@2.0.0': {},
      'unused@3.0.0': {},
    },
    snapshots: {
      'host@1.0.0(react@19.2.5)': {
        dependencies: { react: '19.2.5', patched: '1.0.0(patch_hash=TEST)' },
      },
      'react@19.2.5': {},
      'patched@1.0.0(patch_hash=TEST)': { optionalDependencies: { optional: '2.0.0' } },
      'optional@2.0.0': {},
      'unused@3.0.0': {},
    },
    patchedDependencies: {
      'patched@1.0.0': { hash: 'TEST', path: 'patches/used.patch' },
      'unused@3.0.0': { hash: 'UNUSED', path: 'patches/unused.patch' },
    },
  };
  const expected = structuredClone(lock.snapshots['host@1.0.0(react@19.2.5)']);
  assert.deepEqual([...pruneConsumerLock(lock)].sort(), [
    'host@1.0.0',
    'optional@2.0.0',
    'patched@1.0.0',
    'react@19.2.5',
  ]);
  assert.deepEqual(lock.snapshots['host@1.0.0(react@19.2.5)'], expected);
  assert.deepEqual(lock.snapshots['optional@2.0.0'], { optional: true });
  assert.deepEqual(Object.keys(lock.patchedDependencies), ['patched@1.0.0']);
  assert(!Object.hasOwn(lock.snapshots, 'unused@3.0.0'));
  assert(!Object.hasOwn(lock.packages, 'unused@3.0.0'));
  Reflect.deleteProperty(lock.snapshots, 'optional@2.0.0');
  assert.throws(() => pruneConsumerLock(lock), /Expected an object/);
});

test('a required path wins when a shared dependency was first visited through an optional path', () => {
  const lock = {
    importers: {
      '.': {
        dependencies: { required: { version: '1.0.0' }, host: { version: '1.0.0' } },
        devDependencies: {},
      },
    },
    packages: { 'host@1.0.0': {}, 'required@1.0.0': {}, 'shared@1.0.0': {}, 'leaf@1.0.0': {} },
    snapshots: {
      'host@1.0.0': { optionalDependencies: { shared: '1.0.0' } },
      'required@1.0.0': { dependencies: { shared: '1.0.0' } },
      'shared@1.0.0': { dependencies: { leaf: '1.0.0' }, optional: true },
      'leaf@1.0.0': { optional: true },
    },
  };
  pruneConsumerLock(lock);
  assert(!Object.hasOwn(lock.snapshots['shared@1.0.0'], 'optional'));
  assert(!Object.hasOwn(lock.snapshots['leaf@1.0.0'], 'optional'));
});

test('rollback requires one qualified whole cohort, exact source and pinned archive identities', () => {
  assert.equal(validateCohort(previousManifest, PREVIOUS_SOURCE).packages.length, 3);
  assert.throws(() =>
    validateCohort({ ...previousManifest, packages: previousManifest.packages.slice(1) })
  );
  assert.throws(() =>
    validateCohort({
      ...previousManifest,
      packages: [
        previousManifest.packages[0],
        previousManifest.packages[0],
        previousManifest.packages[2],
      ],
    })
  );
  assert.throws(() =>
    validateCohort({ ...previousManifest, sourceSha: current.sourceRef }, PREVIOUS_SOURCE)
  );
  assert.throws(() => validateCohort({ ...previousManifest, sourceRef: current.sourceRef }));
  assert.throws(() =>
    validateCohort({
      ...previousManifest,
      packages: previousManifest.packages.map((pin, i) =>
        i === 0 ? { ...pin, sha256: 'a'.repeat(64) } : pin
      ),
    })
  );
  assert.throws(() =>
    validateCohort({
      ...previousManifest,
      packages: previousManifest.packages.map((pin, i) =>
        i === 0 ? { ...pin, file: '../escape.tgz' } : pin
      ),
    })
  );
});

test('archive byte tamper fails before an install can use the changed package', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-cohort-hash-TEST-'));
  try {
    const file = path.join(root, 'package.tgz');
    const bytes = Buffer.from('TEST immutable archived input');
    const pin = { ...current.packages[0], sha256: sha256(bytes) };
    await writeFile(file, bytes);
    await verifyArchive(file, pin);
    await writeFile(file, Buffer.from('TEST changed archived input'));
    await assert.rejects(verifyArchive(file, pin), /Archive digest mismatch/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

function receipt(): Parameters<typeof assertRoundTrip>[0] {
  return (['current', 'rollback', 'recovery'] as const).map((name) => ({
    name,
    sourceRef: name === 'rollback' ? PREVIOUS_SOURCE : current.sourceRef,
    desktopRevision: name === 'rollback' ? PREVIOUS_DESKTOP : 'b'.repeat(40),
    desktopTree: 'c'.repeat(40),
    sourceFiles: Array.from({ length: 12 }, (_, i) => ({
      path: 'TEST-source-' + i,
      blob: 'b'.repeat(40),
      sha256: 'c'.repeat(64),
    })),
    packages: name === 'rollback' ? validateCohort(previousManifest).packages : current.packages,
    lockSha256: name === 'rollback' ? 'a'.repeat(64) : 'b'.repeat(64),
    installedFiles: 811,
    probe: {
      passed: true,
      phase: name,
      storage: 'node-webstorage-file; separate process per installation',
      hostRenderer: true,
      hostGitHubModule: true,
      publicExports: { core: ['projectSnapshot'] },
      hostVersions: { react: '19.2.5', tailwindcss: '3.4.19' },
      preferencesBefore:
        name === 'current'
          ? null
          : name === 'rollback'
            ? { group: 'conversation' }
            : { group: 'none' },
      preferencesAfter: name === 'current' ? { group: 'conversation' } : { group: 'none' },
    },
  }));
}

test('an incomplete, mixed, stale or non-restoring execution cannot receive a round-trip PASS', () => {
  assertRoundTrip(receipt(), current);
  assert.throws(() => assertRoundTrip(receipt().slice(0, 2), current));
  const changed = (mutate: (stages: ReturnType<typeof receipt>) => void) => {
    const stages = structuredClone(receipt());
    mutate(stages);
    assert.throws(() => assertRoundTrip(stages, current));
  };
  changed((stages) => {
    stages[1].packages = current.packages;
  });
  changed((stages) => {
    stages[2].lockSha256 = 'a'.repeat(64);
  });
  changed((stages) => {
    stages[1].probe.phase = 'current';
  });
  changed((stages) => {
    stages[1].probe.preferencesBefore = null;
  });
  changed((stages) => {
    stages[2].probe.preferencesBefore = { group: 'stage' };
  });
  changed((stages) => {
    stages[2].probe.hostVersions = { react: '18.0.0' };
  });
  changed((stages) => {
    stages[1].probe.hostGitHubModule = false;
  });
  changed((stages) => {
    stages[2].probe.publicExports = {};
  });
});

test('additive APIs preserve rollback compatibility while removed or renamed exports fail', () => {
  const stages = structuredClone(receipt());
  stages[0].probe.publicExports = { core: ['projectSnapshot', 'newHistoryParser'] };
  stages[2].probe.publicExports = { core: ['projectSnapshot', 'newHistoryParser'] };
  assertRoundTrip(stages, current);
  stages[0].probe.publicExports = { core: ['renamedSnapshot', 'newHistoryParser'] };
  stages[2].probe.publicExports = { core: ['renamedSnapshot', 'newHistoryParser'] };
  assert.throws(() => assertRoundTrip(stages, current), /Removed public export/);
  stages[0].probe.publicExports = { renamedCore: ['projectSnapshot'] };
  stages[2].probe.publicExports = { renamedCore: ['projectSnapshot'] };
  assert.throws(() => assertRoundTrip(stages, current), /Removed public module/);
  stages[0].probe.publicExports = { core: ['projectSnapshot', 'newHistoryParser'] };
  stages[2].probe.publicExports = { core: ['projectSnapshot'] };
  assert.throws(() => assertRoundTrip(stages, current), /exact current public API/);
});
