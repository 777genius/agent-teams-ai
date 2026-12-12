import assert from 'node:assert/strict';

type NodeEnvironment = Record<string, string | undefined>;

const finiteGo600Environment = { GOMAXPROCS: '2', GOMEMLIMIT: '600MiB', GOGC: '50' } as const;
const finiteHostBuildModes = ['team-ui', 'emulated-management-ui'];
const finiteUiHostGoEnvironment = { GOMAXPROCS: '1', GOMEMLIMIT: '1GiB', GOGC: '50' } as const;

function assertFiniteGo600Environment(environment: Readonly<NodeEnvironment>): void {
  for (const [key, value] of Object.entries(finiteGo600Environment))
    assert.equal(environment[key], value, `Go600 finite TEST startup requires its fixed ${key}`);
}

/** Fixed optional app resource budget for admitted finite Linux proofs, never ambient Node flags. */
export function desktopFiniteHeapNodeOptions(
  environment: Readonly<NodeEnvironment> = process.env,
  platform: string = process.platform,
  arch: string = process.arch
): '--max-old-space-size=1536' | '--max-old-space-size=4096' | undefined {
  const selected = environment.LEGACY_DESKTOP_TEST_FINITE_HEAP_1536;
  const selectedUv4 = environment.LEGACY_DESKTOP_TEST_FINITE_HEAP_1536_UV4;
  const selectedGo600 = environment.LEGACY_DESKTOP_TEST_FINITE_HEAP_1536_UV4_GO600;
  const selected4096 = environment.LEGACY_DESKTOP_TEST_FINITE_HEAP_4096;
  const selectors = [selected, selectedUv4, selectedGo600, selected4096].filter(value => value !== undefined);
  if (selectors.length === 0) return undefined;
  assert.equal(selectors.length, 1, 'finite TEST heap requires exactly one selector');
  assert.equal(selectors[0], '1', 'finite TEST heap requires its exact selector');
  assert.equal(platform, 'linux', 'finite TEST heap requires Linux');
  assert.equal(arch, 'x64', 'finite TEST heap requires x64');
  assert.equal(environment.LEGACY_DESKTOP_BACKEND_GO, '1', 'finite TEST heap requires explicit launch admission');
  const mode = environment.LEGACY_DESKTOP_PROOF_MODE;
  if (selected4096 !== undefined) {
    assert.equal(environment.LEGACY_DESKTOP_EMULATED_ONLY, '1', '4096 MiB finite TEST heap requires provider emulation');
    assert.ok(['team-ui', 'emulated-management-ui', 'emulated-codex-login-ui', 'emulated-selection-ui'].includes(mode ?? ''),
      '4096 MiB finite TEST heap requires an exact original finite UI mode');
    assert.equal(environment.AGENT_TEAMS_DISABLE_SOURCEMAPS, undefined,
      '4096 MiB finite TEST heap preserves original source maps');
    return '--max-old-space-size=4096';
  }
  if (selectedGo600 !== undefined)
    assert.equal(mode, 'task-board-cross-team-ui', 'Go600 finite TEST heap requires the exact emulated cross-team UI mode');
  if (mode === 'opencode-v2-management-ui' || mode === 'native-mixed-create-launch-ui') {
    assert.equal(selectedUv4, undefined, '1536 MiB UV4 finite TEST heap requires an emulated UI mode');
    assert.equal(environment.LEGACY_DESKTOP_EMULATED_ONLY, undefined,
      'finite TEST heap requires the original native V2 scope');
    if (mode === 'native-mixed-create-launch-ui') {
      assert.equal(environment.LEGACY_DESKTOP_MIXED_MEMBERSHIP_UI, '1',
        'finite TEST heap requires the original membership journey');
      assert.equal(environment.LEGACY_DESKTOP_OPENCODE_GENERATION, 'v2',
        'finite TEST heap requires OpenCode V2 membership');
      assert.equal(environment.LEGACY_DESKTOP_FINITE_V2_MEMBERSHIP, '1',
        'finite TEST heap requires finite initial membership peers');
    }
  } else {
    assert.equal(environment.LEGACY_DESKTOP_EMULATED_ONLY, '1', 'finite TEST heap requires provider emulation');
    assert.ok([
      'emulated-retained-original-ui', 'emulated-import-lifecycle-ui', 'task-board-cross-team-ui',
      'emulated-selection-ui', 'emulated-import-ui', 'emulated-claude-lifecycle-ui', 'emulated-collaboration-ui',
    ].includes(mode ?? ''),
      'finite TEST heap requires an exact finite UI mode');
  }
  if (environment.AGENT_TEAMS_DISABLE_SOURCEMAPS !== undefined)
    assert.equal(environment.AGENT_TEAMS_DISABLE_SOURCEMAPS, '1', 'finite TEST source maps require their exact selector');
  return '--max-old-space-size=1536';
}

/** Validate the captured finite UI TEST environment before the native Host compiler starts. */
export function desktopFiniteHostBuildResources(
  environment: Readonly<NodeEnvironment> = process.env,
  platform: string = process.platform,
  arch: string = process.arch
) {
  if (environment.LEGACY_DESKTOP_TEST_FINITE_HEAP_4096 === undefined) return undefined;
  const nodeOptions = desktopFiniteHeapNodeOptions(environment, platform, arch);
  if (!finiteHostBuildModes.includes(environment.LEGACY_DESKTOP_PROOF_MODE ?? '')) return undefined;
  assert.equal(nodeOptions, '--max-old-space-size=4096');
  assert.equal(environment.NODE_OPTIONS, nodeOptions, 'finite TEST startup requires only its exact Node option');
  assert.notEqual(environment.AGENT_TEAMS_HOST_CANDIDATE, '1', 'finite UI TEST resources require the original Host prebuild');
  assert.notEqual(environment.AGENT_TEAMS_BACKEND, 'legacy', 'finite UI TEST resources require the original Host prebuild');
  for (const [key, value] of Object.entries(finiteUiHostGoEnvironment))
    assert.equal(environment[key], value, `finite UI TEST startup requires its fixed ${key}`);
  return {
    scope: `${environment.LEGACY_DESKTOP_PROOF_MODE} TEST startup only`,
    environment: { NODE_OPTIONS: nodeOptions, ...finiteUiHostGoEnvironment },
    hostBuildArguments: ['--checkers', '1', '--singleThreaded'],
  };
}

/** Carry only the validated finite context through the closed original app environment. */
export function desktopFiniteHeapAppEnvironment(
  environment: Readonly<NodeEnvironment> = process.env
): Record<string, string> {
  const options = desktopFiniteHeapNodeOptions(environment);
  return options === undefined ? {} : {
    NODE_OPTIONS: options,
    ...(options === '--max-old-space-size=4096'
      ? { LEGACY_DESKTOP_TEST_FINITE_HEAP_4096: '1',
        ...(finiteHostBuildModes.includes(environment.LEGACY_DESKTOP_PROOF_MODE ?? '') ? finiteUiHostGoEnvironment : {}) }
      : environment.LEGACY_DESKTOP_TEST_FINITE_HEAP_1536_UV4_GO600 === '1'
      ? { ...finiteGo600Environment, LEGACY_DESKTOP_TEST_FINITE_HEAP_1536_UV4_GO600: '1', UV_THREADPOOL_SIZE: '4' }
      : environment.LEGACY_DESKTOP_TEST_FINITE_HEAP_1536_UV4 === '1'
      ? { LEGACY_DESKTOP_TEST_FINITE_HEAP_1536_UV4: '1', UV_THREADPOOL_SIZE: '4' }
      : { LEGACY_DESKTOP_TEST_FINITE_HEAP_1536: '1' }),
    LEGACY_DESKTOP_BACKEND_GO: '1',
    LEGACY_DESKTOP_PROOF_MODE: environment.LEGACY_DESKTOP_PROOF_MODE!,
    ...(environment.AGENT_TEAMS_DISABLE_SOURCEMAPS === '1' ? { AGENT_TEAMS_DISABLE_SOURCEMAPS: '1' } : {}),
    ...(environment.LEGACY_DESKTOP_EMULATED_ONLY === '1' ? { LEGACY_DESKTOP_EMULATED_ONLY: '1' } : {}),
    ...(environment.LEGACY_DESKTOP_PROOF_MODE === 'native-mixed-create-launch-ui' ? {
      LEGACY_DESKTOP_MIXED_MEMBERSHIP_UI: '1',
      LEGACY_DESKTOP_OPENCODE_GENERATION: 'v2',
      LEGACY_DESKTOP_FINITE_V2_MEMBERSHIP: '1',
    } : {}),
  };
}

export function desktopInstallerSourceMapEnvironment(
  environment: Readonly<NodeEnvironment> = process.env,
  platform: string = process.platform,
  arch: string = process.arch
): Record<string, string> {
  const selected = environment.AGENT_TEAMS_DISABLE_SOURCEMAPS;
  if (selected === undefined || platform !== 'darwin' || arch !== 'arm64' ||
      environment.LEGACY_DESKTOP_BACKEND_GO !== '1' ||
      environment.LEGACY_DESKTOP_EMULATED_ONLY !== '1' ||
      environment.LEGACY_DESKTOP_PROOF_MODE !== 'emulated-installer-ui' ||
      environment.LEGACY_DESKTOP_PACKED_CAPTURE_PATH !== undefined) return {};
  assert.equal(selected, '1', 'finite TEST source maps require their exact selector');
  return { AGENT_TEAMS_DISABLE_SOURCEMAPS: '1' };
}

/** The original dev entrypoint supplies its unchanged normalizer at this boundary. */
export function normalizeDesktopDevNodeOptions(
  environment: NodeEnvironment,
  normalize: (environment: NodeEnvironment, minimumMb?: number) => void,
  platform: string = process.platform,
  arch: string = process.arch
): void {
  const finite = desktopFiniteHeapNodeOptions(environment, platform, arch);
  const fixedGo = environment.LEGACY_DESKTOP_TEST_FINITE_HEAP_1536_UV4_GO600 === '1';
  const fixedWorkerPool = environment.LEGACY_DESKTOP_TEST_FINITE_HEAP_1536_UV4 === '1' || fixedGo;
  if (finite !== undefined)
    assert.equal(environment.NODE_OPTIONS, finite, 'finite TEST startup requires only its exact Node option');
  if (fixedWorkerPool)
    assert.equal(environment.UV_THREADPOOL_SIZE, '4', '1536 MiB UV4 finite TEST startup requires its fixed worker pool');
  if (fixedGo) assertFiniteGo600Environment(environment);
  const hostResources = desktopFiniteHostBuildResources(environment, platform, arch);
  normalize(environment, finite === undefined ? undefined : finite === '--max-old-space-size=4096' ? 4096 : 1536);
  if (finite !== undefined)
    assert.equal(environment.NODE_OPTIONS, finite, 'finite TEST startup must retain its fixed Node option');
  if (fixedWorkerPool)
    assert.equal(environment.UV_THREADPOOL_SIZE, '4', '1536 MiB UV4 finite TEST startup must retain its fixed worker pool');
  if (fixedGo) assertFiniteGo600Environment(environment);
  if (hostResources) assert.deepEqual(desktopFiniteHostBuildResources(environment, platform, arch), hostResources,
    'finite UI TEST startup must retain its captured Host resources');
}
