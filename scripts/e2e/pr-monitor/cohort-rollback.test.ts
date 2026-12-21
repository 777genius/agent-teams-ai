import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import {
  assertRoundTrip,
  command,
  download,
  nonCohortDependencyGraph,
  PACKAGE_NAMES,
  PREVIOUS_DESKTOP,
  PREVIOUS_SOURCE,
  pruneConsumerLock,
  qualifyCohortRollback,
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

test('a registry deprecation notice is not a resolution change, but every other field still is', () => {
  const integrity = { integrity: 'sha512-same' };
  const lock = (entry: Record<string, unknown>) => ({
    packages: { 'tw-animate-css@1.4.0': entry, '@pr-monitor/core@0.1.0': { x: 1 } },
    snapshots: { 'tw-animate-css@1.4.0': {} },
  });
  const before = nonCohortDependencyGraph(lock({ resolution: integrity }));
  assert.deepEqual(
    nonCohortDependencyGraph(lock({ resolution: integrity, deprecated: 'Update to 1.5.0+' })),
    before
  );
  assert.equal(Object.hasOwn(before.packages, '@pr-monitor/core@0.1.0'), false);
  assert.notDeepEqual(
    nonCohortDependencyGraph(lock({ resolution: { integrity: 'sha512-other' }, deprecated: 'x' })),
    before
  );
  assert.notDeepEqual(
    nonCohortDependencyGraph(lock({ resolution: integrity, os: ['linux'] })),
    before
  );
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

test('qualification downloads confine tokens and fail closed without retries', async () => {
  const originalFetch = globalThis.fetch;
  const previousToken = process.env.PR_MONITOR_COHORT_GITHUB_TOKEN;
  const token = 'TEST-workflow-token';
  const url = 'https://api.github.com/repos/777genius/pr-monitor/actions/runs/46787009526';
  const calls: { input: unknown; init?: Parameters<typeof fetch>[1] }[] = [];
  let status = 200;
  try {
    process.env.PR_MONITOR_COHORT_GITHUB_TOKEN = 'TEST-ambient-token';
    globalThis.fetch = async (input, init) => {
      calls.push({ input, init });
      return new Response('TEST pinned input', { status });
    };
    assert.deepEqual(await download(url, token), Buffer.from('TEST pinned input'));
    assert.equal(calls[0]!.input, url);
    assert.equal(calls[0]!.init?.redirect, 'error');
    assert(calls[0]!.init?.signal instanceof AbortSignal);
    const headers = new Headers(calls[0]!.init?.headers);
    assert.equal(headers.get('Accept'), 'application/vnd.github.raw+json');
    assert.equal(headers.get('Authorization'), 'Bearer TEST-workflow-token');
    for (const invalid of [
      'http://api.github.com/repos/777genius/pr-monitor/actions/runs/1',
      'https://api.github.com.example.invalid/repos/777genius/pr-monitor/actions/runs/1',
      'https://api.github.com/repos/777genius/pr-monitor-other/actions/runs/1',
      'https://api.github.com/repos/777genius/pr-monitor/../other/actions/runs/1',
      'https://user:password@api.github.com/repos/777genius/pr-monitor/actions/runs/1',
    ])
      await assert.rejects(download(invalid, token), /Unexpected qualification input origin/);
    assert.equal(calls.length, 1);
    await download(url);
    assert.equal(new Headers(calls[1]!.init?.headers).has('Authorization'), false);
    for (status of [302, 403]) {
      const before: number = calls.length;
      await assert.rejects(download(url, token), (error: unknown) => {
        assert(error instanceof Error);
        assert.equal(error.message, `Cannot fetch pinned qualification input (${status})`);
        assert(!error.message.includes('TEST-workflow-token'));
        return true;
      });
      assert.equal(calls.length, before + 1);
    }
    const originalError = new Error('TEST transport unavailable');
    globalThis.fetch = async () => {
      throw originalError;
    };
    await assert.rejects(download(url, token), (error: unknown) => error === originalError);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousToken === undefined) delete process.env.PR_MONITOR_COHORT_GITHUB_TOKEN;
    else process.env.PR_MONITOR_COHORT_GITHUB_TOKEN = previousToken;
  }
});

test('qualification scopes token removal across setup and raw children', async (t) => {
  const previousToken = process.env.PR_MONITOR_COHORT_GITHUB_TOKEN;
  const previousSentinel = process.env.PR_MONITOR_COHORT_TEST_SENTINEL;
  const root = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-token-TEST-'));
  const blocked = path.join(root, 'not-a-directory');
  const temporary = t.mock.method(os, 'tmpdir', () => blocked);
  const exec = promisify(execFile);
  let pending: Promise<void> | undefined;
  try {
    await writeFile(blocked, 'TEST owned non-directory');
    process.env.PR_MONITOR_COHORT_TEST_SENTINEL = 'TEST-kept';
    const script =
      'process.stdout.write(JSON.stringify({' +
      'tokenPresent:Object.hasOwn(process.env,"PR_MONITOR_COHORT_GITHUB_TOKEN"),' +
      'sentinel:process.env.PR_MONITOR_COHORT_TEST_SENTINEL,ci:process.env.CI??null}))';
    for (const token of ['TEST-scoped-token', undefined]) {
      if (token === undefined) delete process.env.PR_MONITOR_COHORT_GITHUB_TOKEN;
      else process.env.PR_MONITOR_COHORT_GITHUB_TOKEN = token;
      pending = qualifyCohortRollback(root, path.join(root, 'evidence'));
      const refused = assert.rejects(pending);
      assert.equal(Object.hasOwn(process.env, 'PR_MONITOR_COHORT_GITHUB_TOKEN'), false);
      const concurrent = assert.rejects(
        qualifyCohortRollback(root, path.join(root, 'evidence')),
        /A cohort qualification is already active/
      );
      if (token === undefined) {
        await Promise.all([refused, concurrent]);
      } else {
        const ci = process.env.CI ?? null;
        const [ordinary, raw] = await Promise.all([
          command(process.execPath, ['-e', script], root),
          exec(process.execPath, ['-e', script], { cwd: root, encoding: 'buffer' }),
          refused,
          concurrent,
        ]);
        assert.deepEqual(JSON.parse(ordinary), {
          tokenPresent: false,
          sentinel: 'TEST-kept',
          ci: 'true',
        });
        assert.deepEqual(JSON.parse(raw.stdout.toString('utf8')), {
          tokenPresent: false,
          sentinel: 'TEST-kept',
          ci,
        });
      }
      assert.equal(process.env.PR_MONITOR_COHORT_GITHUB_TOKEN, token);
      assert.equal(
        Object.hasOwn(process.env, 'PR_MONITOR_COHORT_GITHUB_TOKEN'),
        token !== undefined
      );
      assert.equal(process.env.PR_MONITOR_COHORT_TEST_SENTINEL, 'TEST-kept');
    }
  } finally {
    await pending?.catch(() => {});
    temporary.mock.restore();
    if (previousToken === undefined) delete process.env.PR_MONITOR_COHORT_GITHUB_TOKEN;
    else process.env.PR_MONITOR_COHORT_GITHUB_TOKEN = previousToken;
    if (previousSentinel === undefined) delete process.env.PR_MONITOR_COHORT_TEST_SENTINEL;
    else process.env.PR_MONITOR_COHORT_TEST_SENTINEL = previousSentinel;
    await rm(root, { recursive: true, force: true });
  }
});
