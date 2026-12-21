#!/usr/bin/env node
/** E18 consumer proof. Only a disposable consumer is changed; no native/visual PASS is implied. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual, promisify } from 'node:util';

const exec = promisify(execFile);
const repository = 'https://github.com/777genius/pr-monitor';
export const PREVIOUS_SOURCE = 'bd4f35aefdae6cb9044657cfd11f74018b189c20';
export const PREVIOUS_DESKTOP = 'cab27298860f03c78f932b6b452e87e442e78966';
const previousPublisher = 46787009526;
export const PACKAGE_NAMES = [
  '@pr-monitor/core',
  '@pr-monitor/github',
  '@pr-monitor/react',
] as const;
const previousHashes = [
  '3602ed10f827bfc259fe3b3669b0f8e53587b180c70d3fcbc830fdebd1d18915',
  'a39cc0173c0e254e61c1fa4b2e7776013a59a35142b35fd6dd0efdc130c38852',
  '8a2057745e27189170a8007a5b6f870085a7a6373533febe15c2511c6a7e56ab',
];
const hostDependencies = [
  'react',
  'react-dom',
  '@get-modular/assembly',
  '@radix-ui/react-checkbox',
  '@radix-ui/react-collapsible',
  '@radix-ui/react-select',
  '@radix-ui/react-slot',
  'class-variance-authority',
  'clsx',
  'lucide-react',
  'tailwind-merge',
];
const hostDevDependencies = ['tailwindcss', '@types/node', '@types/react', '@types/react-dom'];
const sourcePaths = [
  'src/features/pr-monitor/main/composition/githubReaders.ts',
  'src/features/pr-monitor/renderer/ui/PullRequestsPage.tsx',
  'src/features/pr-monitor/renderer/ui/GitHubLoginPanel.tsx',
  'src/features/pr-monitor/renderer/ui/ProductionTargetSettings.tsx',
  'src/features/pr-monitor/contracts/index.ts',
  'src/features/pr-monitor/contracts/observedAccuracy.ts',
  'src/features/pr-monitor/contracts/productionTarget.ts',
  'src/renderer/components/ui/button.tsx',
  'src/renderer/components/ui/checkbox.tsx',
  'src/renderer/components/ui/collapsible.tsx',
  'src/renderer/components/ui/select.tsx',
  'src/renderer/lib/utils.ts',
];
type ObjectValue = Record<string, unknown>;
interface PackagePin {
  name: string;
  file: string;
  sha256: string;
  version: string;
}
export interface Cohort {
  sourceRef: string;
  packages: PackagePin[];
}
interface Stage {
  name: 'current' | 'rollback' | 'recovery';
  sourceRef: string;
  desktopRevision: string;
  desktopTree: string;
  sourceFiles: { path: string; blob: string; sha256: string }[];
  packages: PackagePin[];
  lockSha256: string;
  installedFiles: number;
  probe: ObjectValue;
}

function object(value: unknown): ObjectValue {
  assert(value && typeof value === 'object' && !Array.isArray(value), 'Expected an object');
  return value as ObjectValue;
}

/** Compare resolved packages while excluding mutable registry advisory text. */
export function nonCohortDependencyGraph(lock: ObjectValue): Record<string, ObjectValue> {
  return Object.fromEntries(
    ['packages', 'snapshots'].map((section) => [
      section,
      Object.fromEntries(
        Object.entries(object(lock[section]))
          .filter(([id]) => !id.startsWith('@pr-monitor/'))
          .map(([id, entry]) => [
            id,
            section === 'packages'
              ? Object.fromEntries(
                  Object.entries(object(entry)).filter(
                    ([key, value]) => key !== 'deprecated' || typeof value !== 'string'
                  )
                )
              : entry,
          ])
      ),
    ])
  );
}
export const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const parse = (value: string): ObjectValue => object(JSON.parse(value));

export function validateCohort(value: unknown, expectedSource?: string): Cohort {
  const manifest = object(value);
  assert.equal(manifest.sourceRepository, repository, 'Unexpected producer repository');
  const sourceRef = manifest.sourceRef ?? manifest.sourceSha;
  assert(
    typeof sourceRef === 'string' && /^[a-f0-9]{40}$/.test(sourceRef),
    'Full source SHA required'
  );
  if (manifest.sourceRef && manifest.sourceSha)
    assert.equal(manifest.sourceRef, manifest.sourceSha, 'Conflicting source identities');
  if (expectedSource) assert.equal(sourceRef, expectedSource, 'Wrong producer source');
  assert(
    Array.isArray(manifest.packages) && manifest.packages.length === 3,
    'Whole three-package cohort required'
  );
  const packages = manifest.packages.map((item: unknown): PackagePin => {
    const entry = object(item);
    const { name, file, sha256: hash } = entry;
    const version = entry.version ?? manifest.version;
    assert(typeof name === 'string' && PACKAGE_NAMES.some((expected) => expected === name));
    assert(typeof version === 'string' && /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version));
    assert.equal(file, name.replace('@', '').replace('/', '-') + '-' + version + '.tgz');
    assert(typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash), 'Full archive hash required');
    return { name, file: String(file), version, sha256: hash };
  });
  assert.equal(new Set(packages.map((entry) => entry.name)).size, 3, 'Duplicate/missing package');
  assert.equal(new Set(packages.map((entry) => entry.version)).size, 1, 'Mixed package versions');
  const ordered = PACKAGE_NAMES.map((name) => packages.find((entry) => entry.name === name)!);
  if (sourceRef === PREVIOUS_SOURCE)
    assert.deepEqual(
      ordered.map((entry) => entry.sha256),
      previousHashes,
      'Qualified prior archives changed'
    );
  return { sourceRef, packages: ordered };
}

/**
 * Resolved non-cohort lock graph. The registry may mark an unchanged version deprecated between two
 * lockfile generations; that advisory is not resolution, so only `packages[*].deprecated` is ignored.
 */
export function nonCohortDependencyGraph(lock: ObjectValue): Record<string, ObjectValue> {
  return Object.fromEntries(
    ['packages', 'snapshots'].map((key) => [
      key,
      Object.fromEntries(
        Object.entries(object(lock[key]))
          .filter(([id]) => !id.startsWith('@pr-monitor/'))
          .map(([id, entry]) => {
            if (key !== 'packages') return [id, entry];
            const { deprecated: _deprecated, ...resolved } = object(entry);
            return [id, resolved];
          })
      ),
    ])
  );
}

export async function verifyArchive(file: string, pin: PackagePin): Promise<void> {
  assert.equal(sha256(await readFile(file)), pin.sha256, 'Archive digest mismatch: ' + pin.name);
}

/** Retain the exact resolved dependency closure, including peer suffixes and applied patches. */
export function pruneConsumerLock(lock: ObjectValue): Set<string> {
  const importer = object(object(lock.importers)['.']);
  const snapshots = object(lock.snapshots);
  const queue = Object.entries({
    ...object(importer.dependencies),
    ...object(importer.devDependencies),
  }).map(([name, value]) => {
    const version = object(value).version;
    assert(typeof version === 'string');
    return { id: name + '@' + version, optional: false };
  });
  const retained = new Set<string>();
  const required = new Set<string>();
  const visited = new Set<string>();
  while (queue.length) {
    const { id, optional } = queue.pop()!;
    const visit = String(optional) + ':' + id;
    if (visited.has(visit)) continue;
    visited.add(visit);
    const snapshot = object(snapshots[id]);
    retained.add(id);
    if (!optional) required.add(id);
    for (const field of ['dependencies', 'optionalDependencies']) {
      for (const [name, version] of Object.entries(object(snapshot[field] ?? {}))) {
        assert(typeof version === 'string');
        queue.push({
          id: name + '@' + version,
          optional: optional || field === 'optionalDependencies',
        });
      }
    }
  }
  // Removing host dev tools can make a retained dependency optional-only. Recompute usage,
  // while preserving every resolved identity, integrity, peer suffix and dependency edge.
  for (const id of retained) {
    const snapshot = object(snapshots[id]);
    if (required.has(id)) delete snapshot.optional;
    else snapshot.optional = true;
  }
  const packages = new Set([...retained].map((id) => id.split('(')[0]));
  lock.snapshots = Object.fromEntries(Object.entries(snapshots).filter(([id]) => retained.has(id)));
  lock.packages = Object.fromEntries(
    Object.entries(object(lock.packages)).filter(([id]) => packages.has(id))
  );
  lock.patchedDependencies = Object.fromEntries(
    Object.entries(object(lock.patchedDependencies ?? {})).filter(([id]) => packages.has(id))
  );
  return packages;
}

export async function command(commandName: string, args: string[], cwd: string, timeout = 240_000) {
  const env: NodeJS.ProcessEnv = { ...process.env, CI: 'true' };
  delete env.PR_MONITOR_COHORT_GITHUB_TOKEN;
  try {
    const result = await exec(commandName, args, {
      cwd,
      timeout,
      maxBuffer: 4 * 1024 * 1024,
      env,
    });
    return result.stdout.trim();
  } catch (error) {
    const failure = object(error);
    throw new Error(
      [
        String(failure.message),
        String(failure.stdout ?? '').slice(-3000),
        String(failure.stderr ?? '').slice(-1000),
      ]
        .filter(Boolean)
        .join('\n')
    );
  }
}

export async function download(url: string, token?: string): Promise<Buffer> {
  const target = new URL(url);
  assert(
    target.origin === 'https://api.github.com' &&
      target.pathname.startsWith('/repos/777genius/pr-monitor/') &&
      !target.username &&
      !target.password,
    'Unexpected qualification input origin'
  );
  const result = await fetch(url, {
    signal: AbortSignal.timeout(60_000),
    redirect: 'error',
    headers: {
      Accept: 'application/vnd.github.raw+json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  assert(result.ok, `Cannot fetch pinned qualification input (${result.status})`);
  const bytes = Buffer.from(await result.arrayBuffer());
  assert(
    bytes.length > 0 && bytes.length < 20 * 1024 * 1024,
    'Unexpected qualification input size'
  );
  return bytes;
}

async function files(directory: string, prefix = '', installed = false): Promise<string[]> {
  const result: string[] = [];
  for (const entry of await readdir(path.join(directory, prefix), { withFileTypes: true })) {
    // pnpm may add dependency command shims; they are outside the packed package's file inventory.
    if (installed && prefix === '' && entry.name === 'node_modules') continue;
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) result.push(...(await files(directory, relative)));
    else {
      assert(entry.isFile(), 'Package contains a non-regular member');
      result.push(relative);
    }
  }
  return result.sort();
}

async function installedWitness(
  consumer: string,
  archives: string,
  cohort: Cohort
): Promise<number> {
  let count = 0;
  for (const pin of cohort.packages) {
    const archive = path.join(archives, pin.file);
    await verifyArchive(archive, pin);
    const members = await command('tar', ['-tzf', archive], consumer);
    for (const member of members.split('\n')) {
      assert(
        member.startsWith('package/') &&
          !member.includes('\\') &&
          !member.split('/').includes('..'),
        'Unsafe archive member'
      );
    }
    const modes = await command('tar', ['-tvzf', archive], consumer);
    assert(
      modes.split('\n').every((line) => /^[-d]/.test(line)),
      'Archive links/special files are not allowed'
    );
    const extracted = await mkdtemp(path.join(consumer, 'verify-'));
    try {
      await command('tar', ['-xzf', archive, '-C', extracted], consumer);
      const expected = path.join(extracted, 'package');
      const installed = await realpath(path.join(consumer, 'node_modules', pin.name));
      assert(installed.startsWith(consumer + path.sep), 'Consumer resolved an ambient package');
      const names = await files(expected);
      assert(
        !names.some((file) => file.startsWith('node_modules/')),
        'Unexpected bundled dependencies'
      );
      assert.deepEqual(
        await files(installed, '', true),
        names,
        'Installed archive file inventory changed'
      );
      for (const file of names) {
        assert.equal(
          sha256(await readFile(path.join(installed, file))),
          sha256(await readFile(path.join(expected, file))),
          `Installed bytes differ: ${pin.name}/${file}`
        );
      }
      const metadata = parse(await readFile(path.join(installed, 'package.json'), 'utf8'));
      assert.equal(metadata.name, pin.name);
      assert.equal(metadata.version, pin.version);
      count += names.length;
    } finally {
      await rm(extracted, { recursive: true, force: true });
    }
  }
  return count;
}

/** Fail closed on missing transitions, a stale previous install or a preference-only mock. */
export function assertRoundTrip(stages: readonly Stage[], current: Cohort): void {
  assert.deepEqual(
    stages.map((stage) => stage.name),
    ['current', 'rollback', 'recovery']
  );
  assert.deepEqual(
    stages.map((stage) => stage.sourceRef),
    [current.sourceRef, PREVIOUS_SOURCE, current.sourceRef]
  );
  assert.equal(stages[1].desktopRevision, PREVIOUS_DESKTOP);
  assert.equal(stages[2].desktopRevision, stages[0].desktopRevision);
  assert.deepEqual(stages[0].packages, current.packages);
  assert.deepEqual(
    stages[1].packages.map((pin) => pin.sha256),
    previousHashes
  );
  assert.deepEqual(stages[2].packages, current.packages);
  assert.equal(
    stages[2].lockSha256,
    stages[0].lockSha256,
    'Recovery did not restore the exact consumer lock'
  );
  for (const stage of stages) {
    assert(stage.installedFiles > 100, 'Missing installed-package byte witness');
    assert.equal(
      stage.sourceFiles.length,
      sourcePaths.length,
      'Incomplete actual Desktop source closure'
    );
    assert.equal(stage.probe.passed, true);
    assert.equal(stage.probe.phase, stage.name, 'Stale result from another installed cohort');
    assert.equal(stage.probe.storage, 'node-webstorage-file; separate process per installation');
    assert.equal(stage.probe.hostRenderer, true);
    assert.equal(stage.probe.hostGitHubModule, true);
    assert.deepEqual(
      stage.probe.hostVersions,
      stages[0].probe.hostVersions,
      'Unrelated host dependency changed'
    );
  }
  const currentExports = object(stages[0].probe.publicExports);
  const previousExports = object(stages[1].probe.publicExports);
  assert(Object.keys(previousExports).length > 0, 'Missing previous public API witness');
  for (const [module, previousNames] of Object.entries(previousExports)) {
    const currentNames = currentExports[module];
    assert(Array.isArray(previousNames) && previousNames.length > 0);
    assert(Array.isArray(currentNames), 'Removed public module: ' + module);
    for (const name of previousNames) {
      assert(typeof name === 'string' && name.length > 0);
      assert(currentNames.includes(name), 'Removed public export: ' + module + '.' + name);
    }
  }
  assert.deepEqual(
    stages[2].probe.publicExports,
    currentExports,
    'Recovery did not restore the exact current public API'
  );
  assert.deepEqual(
    stages[1].probe.preferencesBefore,
    stages[0].probe.preferencesAfter,
    'Rollback lost current preferences'
  );
  assert.deepEqual(
    stages[2].probe.preferencesBefore,
    stages[1].probe.preferencesAfter,
    'Recovery lost rollback preferences'
  );
}

let qualificationActive = false;
export async function qualifyCohortRollback(repo: string, output: string): Promise<void> {
  assert(!qualificationActive, 'A cohort qualification is already active');
  const token = process.env.PR_MONITOR_COHORT_GITHUB_TOKEN;
  qualificationActive = true;
  try {
    delete process.env.PR_MONITOR_COHORT_GITHUB_TOKEN;
    await qualifyCohortRollbackInner(repo, output, token);
  } finally {
    if (token === undefined) delete process.env.PR_MONITOR_COHORT_GITHUB_TOKEN;
    else process.env.PR_MONITOR_COHORT_GITHUB_TOKEN = token;
    qualificationActive = false;
  }
}

async function qualifyCohortRollbackInner(
  repo: string,
  output: string,
  token: string | undefined
): Promise<void> {
  const temporary = await realpath(
    await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-cohort-TEST-'))
  );
  const consumer = path.join(temporary, 'consumer');
  const stages: Stage[] = [];
  const receipt: ObjectValue = {
    scope:
      'E18/A38/S108 isolated packed consumer; actual Desktop source contracts and server rendering; no native or visual qualification',
    passed: false,
    startedAt: new Date().toISOString(),
    runtime: { node: process.version, platform: process.platform, architecture: process.arch },
    stages,
    rollbackTarget: {
      source: PREVIOUS_SOURCE,
      desktopRevision: PREVIOUS_DESKTOP,
      pairing:
        'Earlier compatible Desktop feature source with independently qualified prior producer cohort; qualification of this pairing is performed here',
      publisher: `https://github.com/777genius/pr-monitor/actions/runs/${previousPublisher}`,
    },
  };
  await mkdir(output, { recursive: true });
  for (const file of [
    'e18-current.json',
    'e18-rollback.json',
    'e18-recovery.json',
    'e18-consumer-rollback.json',
  ]) {
    await rm(path.join(output, file), { force: true });
  }
  receipt.harnessSha256 = Object.fromEntries(
    await Promise.all(
      ['cohort-rollback.ts', 'cohort-consumer.fixture.ts.txt'].map(async (file) => [
        file,
        sha256(await readFile(path.join(repo, 'scripts/e2e/pr-monitor', file))),
      ])
    )
  );
  const witnessPaths = [
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'vendor/pr-monitor/manifest.json',
    ...PACKAGE_NAMES.map(
      (name) => 'vendor/pr-monitor/' + name.replace('@', '').replace('/', '-') + '-0.2.0.tgz'
    ),
  ];
  const witness = async () =>
    Object.fromEntries(
      await Promise.all(
        witnessPaths.map(async (file) => [file, sha256(await readFile(path.join(repo, file)))])
      )
    );
  const before = await witness();
  try {
    const current = validateCohort(
      parse(await readFile(path.join(repo, 'vendor/pr-monitor/manifest.json'), 'utf8'))
    );
    assert.notEqual(
      current.sourceRef,
      PREVIOUS_SOURCE,
      'Rollback must cross a real producer revision'
    );
    const desktop = await command('git', ['rev-parse', 'HEAD'], repo);
    assert(/^[a-f0-9]{40}$/.test(desktop));
    await command('git', ['cat-file', '-e', PREVIOUS_DESKTOP + '^{commit}'], repo);
    receipt.historicalDesktopCohort = validateCohort(
      parse(
        await command('git', ['show', PREVIOUS_DESKTOP + ':vendor/pr-monitor/manifest.json'], repo)
      )
    ).sourceRef;
    const publisher = parse(
      (
        await download(
          `https://api.github.com/repos/777genius/pr-monitor/actions/runs/${previousPublisher}`,
          token
        )
      ).toString()
    );
    assert.equal(publisher.head_sha, PREVIOUS_SOURCE);
    assert.equal(publisher.conclusion, 'success', 'Prior publisher did not qualify this source');
    receipt.previousPublisher = {
      id: publisher.id,
      head_sha: publisher.head_sha,
      conclusion: publisher.conclusion,
    };
    const artifactUrl = `https://api.github.com/repos/777genius/pr-monitor/contents/packages`;
    const artifactQuery = `?ref=${encodeURIComponent('consumer-artifacts/' + PREVIOUS_SOURCE)}`;
    const priorManifest = await download(artifactUrl + '/manifest.json' + artifactQuery, token);
    const prior = validateCohort(parse(priorManifest.toString()), PREVIOUS_SOURCE);
    receipt.previousManifestSha256 = sha256(priorManifest);
    const priorDir = path.join(temporary, 'previous');
    await mkdir(priorDir);
    for (const pin of prior.packages) {
      const file = path.join(priorDir, pin.file);
      await writeFile(file, await download(artifactUrl + '/' + pin.file + artifactQuery, token));
      await verifyArchive(file, pin);
    }
    await mkdir(path.join(consumer, 'vendor/pr-monitor'), { recursive: true });
    const rootRequire = createRequire(path.join(repo, 'package.json'));
    const viteRequire = createRequire(rootRequire.resolve('vite'));
    const yaml = viteRequire('yaml') as {
      parse(value: string): unknown;
      stringify(value: unknown): string;
    };
    const rootPackage = parse(await readFile(path.join(repo, 'package.json'), 'utf8'));
    const rootLock = object(yaml.parse(await readFile(path.join(repo, 'pnpm-lock.yaml'), 'utf8')));
    const workspace = object(
      yaml.parse(await readFile(path.join(repo, 'pnpm-workspace.yaml'), 'utf8'))
    );
    const importer = object(object(rootLock.importers)['.']);
    const select = (from: unknown, names: readonly string[]) =>
      Object.fromEntries(
        names.map((name) => {
          const value = object(from)[name];
          assert(value !== undefined, 'Missing host dependency: ' + name);
          return [name, value];
        })
      );
    const dependencies = [...hostDependencies, ...PACKAGE_NAMES];
    const packageJson = {
      name: 'pr-monitor-rollback-TEST',
      version: '0.0.0',
      private: true,
      type: 'module',
      packageManager: rootPackage.packageManager,
      dependencies: select(rootPackage.dependencies, dependencies),
      devDependencies: select(rootPackage.devDependencies, hostDevDependencies),
    };
    rootLock.importers = {
      '.': {
        dependencies: select(importer.dependencies, dependencies),
        devDependencies: select(importer.devDependencies, hostDevDependencies),
      },
    };
    workspace.packages = [];
    const overrides = Object.fromEntries(
      Object.entries(object(workspace.overrides)).filter(
        ([name, value]) =>
          name === '@pr-monitor/core' || !(typeof value === 'string' && value.startsWith('file:'))
      )
    );
    workspace.overrides = overrides;
    rootLock.overrides = overrides;
    const retainedPackages = pruneConsumerLock(rootLock);
    workspace.patchedDependencies = Object.fromEntries(
      Object.entries(object(workspace.patchedDependencies)).filter(([id]) =>
        retainedPackages.has(id)
      )
    );
    for (const patch of Object.values(object(workspace.patchedDependencies))) {
      assert(
        typeof patch === 'string' && /^patches\/[\w@.+_-]+\.patch$/.test(patch),
        'Unexpected host patch path'
      );
      await mkdir(path.dirname(path.join(consumer, patch)), { recursive: true });
      await copyFile(path.join(repo, patch), path.join(consumer, patch));
    }
    await writeFile(path.join(consumer, 'package.json'), JSON.stringify(packageJson, null, 2));
    await writeFile(path.join(consumer, 'pnpm-workspace.yaml'), yaml.stringify(workspace));
    await writeFile(path.join(consumer, 'pnpm-lock.yaml'), yaml.stringify(rootLock));
    await copyFile(
      path.join(repo, 'scripts/e2e/pr-monitor/cohort-consumer.fixture.ts.txt'),
      path.join(consumer, 'probe.ts')
    );
    const compiler = path.join(repo, 'node_modules/@typescript/native/bin/tsc');
    const packageManager = await command('pnpm', ['--version'], consumer);
    assert(
      typeof rootPackage.packageManager === 'string' &&
        rootPackage.packageManager.startsWith('pnpm@')
    );
    assert.equal(
      packageManager,
      rootPackage.packageManager.slice('pnpm@'.length).split('+')[0],
      'Use the Desktop-pinned pnpm version'
    );
    receipt.toolchain = {
      packageManager,
      compilerVersion: await command(process.execPath, [compiler, '--version'], repo),
      compilerEntrySha256: sha256(await readFile(compiler)),
      hostTypes: 'strict source; existing host skipLibCheck retained for browser declarations',
      nodeTypes: 'strict source and dependency declarations',
      installation:
        'normal lockfile generation followed by frozen install; lifecycle scripts disabled',
    };
    const tsconfig = {
      compilerOptions: {
        target: 'ES2023',
        module: 'ESNext',
        moduleResolution: 'Bundler',
        jsx: 'react-jsx',
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        types: ['node', 'react'],
        paths: { '@renderer/*': ['./src/renderer/*'] },
      },
      include: ['probe.ts', 'assets.d.ts', 'src/**/*.ts', 'src/**/*.tsx'],
    };
    // Desktop normally obtains this asset declaration from vite/client. The real CSS is verified below.
    await writeFile(
      path.join(consumer, 'assets.d.ts'),
      'declare module "@pr-monitor/react/inflight.css";\n'
    );
    await writeFile(path.join(consumer, 'tsconfig.json'), JSON.stringify(tsconfig));
    await writeFile(
      path.join(consumer, 'tsconfig.node.json'),
      JSON.stringify({
        ...tsconfig,
        compilerOptions: { ...tsconfig.compilerOptions, skipLibCheck: false, types: ['node'] },
        include: ['src/features/pr-monitor/main/composition/githubReaders.ts'],
      })
    );
    const esbuild = viteRequire('esbuild') as { build(options: ObjectValue): Promise<unknown> };
    let initialLock = '';
    let nonCohortGraph: Record<string, ObjectValue> = {};
    for (const name of ['current', 'rollback', 'recovery'] as const) {
      receipt.stageInProgress = name;
      process.stdout.write('E18: installing and qualifying ' + name + ' cohort\n');
      const cohort = name === 'rollback' ? prior : current;
      const archiveDir = name === 'rollback' ? priorDir : path.join(repo, 'vendor/pr-monitor');
      for (const pin of cohort.packages) {
        await verifyArchive(path.join(archiveDir, pin.file), pin);
        await copyFile(
          path.join(archiveDir, pin.file),
          path.join(consumer, 'vendor/pr-monitor', pin.file)
        );
      }
      if (name === 'recovery') await writeFile(path.join(consumer, 'pnpm-lock.yaml'), initialLock);
      else
        await command(
          'pnpm',
          ['install', '--lockfile-only', '--no-frozen-lockfile', '--ignore-scripts'],
          consumer
        );
      const lock = await readFile(path.join(consumer, 'pnpm-lock.yaml'), 'utf8');
      const parsedLock = object(yaml.parse(lock));
      const dependencyGraph = nonCohortDependencyGraph(parsedLock);
      if (name === 'current') {
        initialLock = lock;
        nonCohortGraph = dependencyGraph;
      } else if (!isDeepStrictEqual(dependencyGraph, nonCohortGraph)) {
        const changes = Object.entries(dependencyGraph).flatMap(([section, entries]) =>
          [...new Set([...Object.keys(entries), ...Object.keys(nonCohortGraph[section])])]
            .filter((id) => !isDeepStrictEqual(entries[id], nonCohortGraph[section][id]))
            .map((id) => ({ section, id, before: nonCohortGraph[section][id], after: entries[id] }))
        );
        throw new Error(
          'Rollback changed unrelated resolved dependencies: ' + JSON.stringify(changes.slice(0, 8))
        );
      }
      await command('pnpm', ['install', '--frozen-lockfile', '--ignore-scripts'], consumer);
      const installedFiles = await installedWitness(consumer, archiveDir, cohort);
      const revision = name === 'rollback' ? PREVIOUS_DESKTOP : desktop;
      const sourceFiles: Stage['sourceFiles'] = [];
      for (const sourcePath of sourcePaths) {
        // Preserve exact source bytes and Git blob identity, including line endings.
        const raw = await exec('git', ['show', revision + ':' + sourcePath], {
          cwd: repo,
          encoding: 'buffer',
          maxBuffer: 1024 * 1024,
        });
        const destination = path.join(consumer, sourcePath);
        await mkdir(path.dirname(destination), { recursive: true });
        await writeFile(destination, raw.stdout);
        sourceFiles.push({
          path: sourcePath,
          blob: await command('git', ['rev-parse', revision + ':' + sourcePath], repo),
          sha256: sha256(raw.stdout),
        });
      }
      await command(process.execPath, [compiler, '--noEmit', '-p', 'tsconfig.json'], consumer);
      await command(process.execPath, [compiler, '--noEmit', '-p', 'tsconfig.node.json'], consumer);
      // Every package remains external, resolved by Node in this consumer. Only real host TS is bundled.
      await esbuild.build({
        entryPoints: [path.join(consumer, 'probe.ts')],
        outfile: path.join(consumer, 'probe.mjs'),
        bundle: true,
        platform: 'node',
        format: 'esm',
        packages: 'external',
        jsx: 'automatic',
        tsconfig: path.join(consumer, 'tsconfig.json'),
        alias: {
          '@pr-monitor/react/inflight.css': path.join(
            consumer,
            'node_modules/@pr-monitor/react/dist/features/inflight/inflight.css'
          ),
        },
        loader: { '.css': 'empty' },
        logLevel: 'silent',
      });
      const probeFile = path.join(consumer, 'probe-result.json');
      await command(
        process.execPath,
        [
          '--experimental-webstorage',
          '--localstorage-file=' + path.join(temporary, 'preferences.sqlite'),
          path.join(consumer, 'probe.mjs'),
          name,
          probeFile,
        ],
        consumer
      );
      const probe = parse(await readFile(probeFile, 'utf8'));
      stages.push({
        name,
        sourceRef: cohort.sourceRef,
        desktopRevision: revision,
        desktopTree: await command('git', ['rev-parse', revision + '^{tree}'], repo),
        sourceFiles,
        packages: cohort.packages,
        lockSha256: sha256(lock),
        installedFiles,
        probe,
      });
      await writeFile(
        path.join(output, `e18-${name}.json`),
        JSON.stringify(stages.at(-1), null, 2) + '\n'
      );
    }
    assertRoundTrip(stages, current);
    receipt.stageInProgress = null;
    receipt.passed = true;
  } catch (error) {
    receipt.error = error instanceof Error ? error.message.slice(0, 4000) : 'Qualification failed';
    throw error;
  } finally {
    receipt.finishedAt = new Date().toISOString();
    const after = await witness();
    receipt.rootInputsUnchanged = JSON.stringify(after) === JSON.stringify(before);
    receipt.rootInputSha256 = before;
    if (!receipt.rootInputsUnchanged) receipt.passed = false;
    await writeFile(
      path.join(output, 'e18-consumer-rollback.json'),
      JSON.stringify(receipt, null, 2) + '\n'
    );
    await rm(temporary, { recursive: true, force: true });
    assert.deepEqual(
      after,
      before,
      'Root package cohort/lock changed during isolated qualification'
    );
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const output =
    process.env.PR_MONITOR_E2E_OUTPUT_DIR ?? path.join(os.tmpdir(), 'pr-monitor-cohort-evidence');
  await qualifyCohortRollback(repo, output);
  process.stdout.write(
    'PASS: isolated current → previous → recovered consumer; receipt: ' +
      path.join(output, 'e18-consumer-rollback.json') +
      '\n'
  );
}
