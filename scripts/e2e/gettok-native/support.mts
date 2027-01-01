import assert from 'node:assert/strict';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { stopOwnedGroup } from '../task-folders/shutdown.ts';
import { publishNativeEvidence, type NativeEvidenceWriter } from './diagnosticEvidence.mts';

import type { ElectronAPI } from '../../../src/shared/types/api.ts';
import type { GetTokSnapshot } from '../../../src/features/gateway-provider/contracts/getTok.ts';

export interface Locator {
  locator(selector: string): Locator;
  getByRole(role: string, options?: { name?: string | RegExp; exact?: boolean }): Locator;
  getByText(text: string | RegExp, options?: { exact?: boolean }): Locator;
  filter(options: { hasText?: string | RegExp; has?: Locator }): Locator;
  first(): Locator;
  nth(index: number): Locator;
  scrollIntoViewIfNeeded(options?: { timeout?: number }): Promise<void>;
  count(): Promise<number>;
  getAttribute(name: string): Promise<string | null>;
  textContent(): Promise<string | null>;
  innerText(options?: { timeout?: number }): Promise<string>;
  isVisible(): Promise<boolean>;
  isDisabled(options?: { timeout?: number }): Promise<boolean>;
  click(options?: { timeout?: number }): Promise<void>;
  focus(): Promise<void>;
  fill(value: string): Promise<void>;
  inputValue(): Promise<string>;
  waitFor(options?: { state?: 'visible' | 'hidden'; timeout?: number }): Promise<void>;
}
export interface Page {
  locator(selector: string): Locator;
  getByRole(role: string, options?: { name?: string | RegExp; exact?: boolean }): Locator;
  getByText(text: string | RegExp, options?: { exact?: boolean }): Locator;
  url(): string;
  goto(url: string): Promise<unknown>;
  evaluate<T, A = undefined>(fn: ((arg: A) => T | Promise<T>) | string, arg?: A): Promise<T>;
  screenshot(options: { path: string; fullPage?: boolean }): Promise<Buffer>;
  keyboard: { press(key: string): Promise<void> };
}
export interface Browser {
  contexts(): { pages(): Page[] }[];
  newContext(options?: { locale?: string }): Promise<{ newPage(): Promise<Page> }>;
  close(): Promise<void>;
}
interface Playwright {
  chromium: {
    connectOverCDP(url: string): Promise<Browser>;
    launch(options: {
      headless: boolean;
      executablePath?: string;
      args?: string[];
    }): Promise<Browser>;
  };
}
export interface NativeFixture {
  origin: string;
  email: string;
  password: string;
  userId: string;
  modelId: string;
  groupId: string;
  profiles: { groupId: string; groupName: string }[];
  subscriptionId: string;
  meteredCost: boolean;
  denialWitness: string;
}
/** UI routing is opaque; retained billing history keeps the original authored name. */
export interface NativeHostTeam {
  authoredName: string;
  selection: string;
}
export const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const nativeStagedOpenCodePath = (temporaryRoot: string) =>
  path.join(temporaryRoot, 'native-gettok-opencode/node_modules/opencode-linux-x64/bin/opencode');

export interface NativeClaudeSelection {
  executable: string;
  binarySha256: string;
  version: string;
}

/** Select the real Claude leaf already installed by the frozen Host provider closure. */
export async function configureNativeClaudeRuntime(
  desktop: DesktopFixture,
  baseUrl: string
): Promise<NativeClaudeSelection> {
  const origin = new URL(baseUrl);
  assert(origin.origin === baseUrl && origin.hostname === '127.0.0.1');
  const providerRoot = await realpath(
    path.join(repo, 'packages/legacy-agent-host/node_modules/@agent-teams/provider-implementations')
  );
  const readPackage = async (root: string) =>
    JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as {
      name: string;
      version: string;
      dependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
    };
  const provider = await readPackage(providerRoot);
  assert.equal(provider.name, '@agent-teams/provider-implementations');
  const sdkRoot = await realpath(
    path.resolve(providerRoot, '../../@anthropic-ai/claude-agent-sdk')
  );
  const sdk = await readPackage(sdkRoot);
  assert.equal(sdk.name, '@anthropic-ai/claude-agent-sdk');
  assert.equal(sdk.version, provider.dependencies?.[sdk.name]);
  const nativeName = `claude-agent-sdk-${process.platform}-${process.arch}`;
  const nativeRoot = await realpath(path.resolve(sdkRoot, '..', nativeName));
  const native = await readPackage(nativeRoot);
  assert.equal(native.name, `@anthropic-ai/${nativeName}`);
  assert.equal(native.version, sdk.optionalDependencies?.[native.name]);
  const executable = await realpath(path.join(nativeRoot, 'claude'));
  const binarySha256 = createHash('sha256')
    .update(await readFile(executable))
    .digest('hex');
  const { desktopClaudeSha256 } =
    await import('../../legacy-agent-host/desktop-claude-native-selection.ts');
  assert.equal(binarySha256, desktopClaudeSha256(), 'The existing native Claude pin must match');
  await symlink(executable, path.join(desktop.dirs.bin, 'claude'));
  const home = path.join(desktop.dirs.home, '.claude');
  await mkdir(home, { mode: 0o700 });
  const credential = 'synthetic-owned-key';
  desktop.secrets.push(credential);
  const modelEnvironment = { ANTHROPIC_BASE_URL: baseUrl, ANTHROPIC_API_KEY: credential };
  await writeFile(path.join(home, 'settings.json'), JSON.stringify({ env: modelEnvironment }), {
    mode: 0o600,
  });
  Object.assign(desktop.env, modelEnvironment, {
    // resolveNative checks this existing provider override before merged shell PATH.
    CLAUDE_CLI_PATH: executable,
    CLAUDE_CONFIG_DIR: home,
    AGENT_TEAMS_E2E_CLAUDE_LOCAL_MODEL: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    DISABLE_AUTOUPDATER: '1',
    DISABLE_ERROR_REPORTING: '1',
    DISABLE_TELEMETRY: '1',
  });
  const version = execFileSync(executable, ['--version'], {
    env: desktop.env,
    encoding: 'utf8',
    timeout: 30_000,
  }).trim();
  assert(/^\d+\.\d+\.\d+\b/.test(version), 'The selected native CLI must identify its version');
  await desktop.evidence('native-claude-binary.json', {
    executable,
    binarySha256,
    version,
    providerVersion: provider.version,
    sdkVersion: sdk.version,
    isolatedHome: true,
    syntheticLoopbackModel: true,
    source: 'frozen-provider-sdk',
  });
  return { executable, binarySha256, version };
}

/** Both real execution and model admission must use the original selected native CLI. */
export function assertNativeClaudeCapturedPins(
  selected: NativeClaudeSelection,
  runtime: readonly { provider: string; executable: { path: string; sha256: string } }[],
  management: readonly { provider: string; executable: { path: string; sha256: string } }[]
): void {
  for (const rows of [runtime, management]) {
    const claude = rows.filter((row) => row.provider === 'claude');
    assert(claude.length > 0, 'The actual Host must capture native Claude');
    for (const entry of claude)
      assert.deepEqual(
        entry.executable,
        { path: selected.executable, sha256: selected.binarySha256 },
        'The actual Host must select the frozen native executable, not another PATH candidate'
      );
  }
}

/** Read the existing immutable Main-produced selection; never archive or rewrite it. */
export async function assertNativeClaudeRuntimeSelection(
  desktop: DesktopFixture,
  selected: NativeClaudeSelection
): Promise<void> {
  const { captureProfileOriginal, decodeDesktopBackendDescriptor } =
    await import('@agent-teams/legacy-agent-host/owned-process/captured-profile');
  const { teamHostProfileSchema } = await import('@agent-teams/legacy-agent-host/team-host');
  const root = await realpath(path.join(desktop.dirs['user-data'], 'agent-backend', 'host'));
  const pointerPath = path.join(root, 'current-selection.json');
  const pointerBytes = await readFile(pointerPath);
  assert(pointerBytes.length <= 16_384);
  const pointer = JSON.parse(pointerBytes.toString('utf8')) as {
    version: number;
    descriptor: { path: string; sha256: string };
  };
  assert.equal(pointer.version, 1);
  const ownedPath = (value: string) => {
    assert(
      path.isAbsolute(value) && value === path.resolve(value) && value.startsWith(root + path.sep)
    );
    return value;
  };
  const descriptorOriginal = captureProfileOriginal({
    path: ownedPath(pointer.descriptor.path),
    sha256: pointer.descriptor.sha256,
    role: 'desktop-descriptor',
  });
  const descriptor = decodeDesktopBackendDescriptor(descriptorOriginal.value);
  assert.equal(descriptor.owners.length, 1);
  const owner = descriptor.owners[0]!;
  assert.equal(descriptor.defaultOwner.ownerId, owner.ownerId);
  assert.equal(descriptor.defaultOwner.revision, owner.revision);
  const profileOriginal = captureProfileOriginal({
    path: ownedPath(owner.profile.env.LEGACY_AGENT_HOST_PROFILE_PATH!),
    sha256: owner.profile.env.LEGACY_AGENT_HOST_PROFILE_SHA256!,
    role: 'host-profile',
  });
  const profile = teamHostProfileSchema.parse(profileOriginal.value);
  assert.equal(profile.owner.ownerId, owner.ownerId);
  assert.equal(profile.owner.revision, owner.revision);
  assert.equal(profile.owner.storageRoot, owner.storageRoot);
  assert.equal(profile.owner.buildId, owner.profile.expectedBuildId);
  assert.equal(profile.owner.nodeSha256, owner.profile.nodeSha256);
  assert.equal(profile.owner.hostEntrySha256, owner.profile.hostEntrySha256);
  assertNativeClaudeCapturedPins(
    selected,
    profile.runtime?.providerTemplates ?? [],
    profile.management ?? []
  );
  descriptorOriginal.assertCurrent();
  profileOriginal.assertCurrent();
  assert.deepEqual(
    await readFile(pointerPath),
    pointerBytes,
    'The captured Main selection must remain current'
  );
  await desktop.evidence('live-membership-actual-claude-selection.json', {
    ...selected,
    source: 'main-produced-default-host',
    runtimeAndModelAdmissionPinsMatch: true,
  });
}
export const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** Bound a single attempt without retrying an operation with an unknown outcome. */
export async function withDeadline<T>(
  label: string,
  run: () => Promise<T>,
  timeout = 120_000
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timed out: ${label}`)), timeout);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
const POLL_MIN_PAUSE_MS = 200;
const POLL_MAX_PAUSE_MS = 2_000;
/**
 * Pause after an unsatisfied read. Many polls go through the Host (a single JS thread shared with
 * the app's own pollers): a slow read means the Host is busy, so the next attempt waits at least as
 * long, keeping one poll to about half of the Host's time. Fast store/DOM reads keep the 200 ms pace.
 */
export function pollPauseMs(readMs: number): number {
  if (!Number.isFinite(readMs)) return POLL_MAX_PAUSE_MS;
  return Math.min(POLL_MAX_PAUSE_MS, Math.max(POLL_MIN_PAUSE_MS, Math.round(readMs)));
}
// A cold OpenCode server installs its plugin cache first (the Host allows it 60 s to start).
export const POLL_TIMEOUT_MS = 300_000;
/** Pause floor for a poll whose every read is a whole team runtime snapshot (about ten Host requests). */
export const HOST_RUNTIME_POLL_PAUSE_MS = POLL_MAX_PAUSE_MS;
/** Pause floor for a poll whose read is one Host catalog, binding or launch status read. */
export const HOST_READ_POLL_PAUSE_MS = 1_000;
/**
 * minPauseMs raises the pause of a poll that waits for a durable Host state, so it leaves the Host
 * to the app while nothing has changed. The pause still ends at the deadline: the timeout, the last
 * attempt and the timeout error stay where they were.
 */
export async function poll<T>(
  label: string,
  read: () => Promise<T | false | null | undefined>,
  timeout = POLL_TIMEOUT_MS,
  minPauseMs = 0,
  elapsedDeadline?: number
): Promise<T> {
  const deadline = Date.now() + timeout;
  const remaining = () => Math.min(
    deadline - Date.now(),
    elapsedDeadline === undefined ? Number.POSITIVE_INFINITY : elapsedDeadline - performance.now()
  );
  while (remaining() > 0) {
    // An unresponsive renderer read must also exhaust the polling budget.
    // Closing the owned browser during cleanup releases a timed-out CDP read.
    const startedAt = Date.now();
    const value = await withDeadline(label, read, Math.max(1, Math.ceil(remaining())));
    // A delayed timer cannot make a result obtained after either deadline valid.
    if (remaining() <= 0) break;
    if (value) return value;
    const pause = Math.max(minPauseMs, pollPauseMs(Date.now() - startedAt));
    const pauseDeadline = Math.min(deadline, Date.now() + pause);
    // A timer can wake early; finish this same pause before issuing another read.
    while (Date.now() < pauseDeadline && remaining() > 0) {
      await delay(Math.min(pauseDeadline - Date.now(), Math.max(0, remaining())));
    }
  }
  throw new Error(`Timed out: ${label}`);
}
export function playwright(): Playwright {
  const require = createRequire(import.meta.url);
  const explicit = process.env.GETTOK_NATIVE_E2E_PLAYWRIGHT;
  if (explicit) {
    assert(
      path.isAbsolute(explicit),
      'GETTOK_NATIVE_E2E_PLAYWRIGHT must identify an installed absolute package path'
    );
    return require(explicit) as Playwright;
  }
  try {
    return require('playwright') as Playwright;
  } catch {
    const modules =
      process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES ??
      path.join(
        os.homedir(),
        '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules'
      );
    return require(path.join(modules, 'playwright')) as Playwright;
  }
}
export async function loadFixture(): Promise<NativeFixture> {
  const filename = process.env.GETTOK_NATIVE_E2E_FIXTURE;
  assert(
    filename && path.isAbsolute(filename),
    'GETTOK_NATIVE_E2E_FIXTURE must be an absolute synthetic fixture path'
  );
  const metadata = await stat(filename);
  assert(metadata.isFile() && metadata.size < 16_384, 'Invalid fixture file');
  if (process.platform !== 'win32')
    assert.equal(metadata.mode & 0o077, 0, 'Fixture login must be private');
  const fixture = JSON.parse(await readFile(filename, 'utf8')) as NativeFixture;
  const origin = new URL(fixture.origin);
  assert(
    origin.origin === fixture.origin && origin.hostname === '127.0.0.1',
    'Only an owned loopback GetTok origin is allowed'
  );
  assert(origin.protocol === 'http:' || origin.protocol === 'https:');
  for (const key of [
    'email',
    'password',
    'userId',
    'modelId',
    'groupId',
    'subscriptionId',
  ] as const)
    assert(typeof fixture[key] === 'string' && fixture[key].length > 0, `Missing fixture ${key}`);
  assert(
    Array.isArray(fixture.profiles) &&
      fixture.profiles.length === 2 &&
      fixture.profiles.every(
        (profile) =>
          typeof profile?.groupId === 'string' &&
          profile.groupId.length > 0 &&
          typeof profile.groupName === 'string' &&
          profile.groupName.trim().length > 0
      ) &&
      new Set(fixture.profiles.map((profile) => profile.groupId)).size === 2 &&
      new Set(fixture.profiles.map((profile) => profile.groupName.trim().toLowerCase())).size ===
        2 &&
      fixture.profiles[0].groupId === fixture.groupId,
    'The native fixture must expose two distinct backend profiles for the same paid model'
  );
  assert(
    fixture.meteredCost === true,
    'The native fixture must price input tokens at $0.001/token for actual 3→5 usage proof'
  );
  assert(
    typeof fixture.denialWitness === 'string' &&
      path.isAbsolute(fixture.denialWitness) &&
      path.dirname(fixture.denialWitness) === path.dirname(filename),
    'The server denial witness must remain with its original private fixture'
  );
  return {
    ...fixture,
    profiles: fixture.profiles.map((profile) => ({
      ...profile,
      groupName: profile.groupName.trim(),
    })),
  };
}
export async function invoke<T>(
  page: Page,
  section: keyof ElectronAPI,
  method: string,
  ...args: unknown[]
): Promise<T> {
  return page.evaluate<T, { section: string; method: string; args: unknown[] }>(
    async (input) => {
      // Use the same Host owner routing as rendered controls. The frozen
      // preload Teams API still addresses legacy filesystem teams directly.
      const modulePath = '/api/index.ts';
      const { api } = (await import(modulePath)) as {
        api: Record<string, Record<string, (...args: unknown[]) => Promise<unknown>>>;
      };
      return (await api[input.section][input.method](...input.args)) as T;
    },
    { section, method, args }
  );
}

export function invokeBounded<T>(
  page: Page,
  namespace: keyof ElectronAPI,
  method: string,
  payload?: unknown,
  timeoutMs = 30_000
): Promise<T> {
  return withDeadline(
    `${namespace}.${method}`,
    () => invoke<T>(page, namespace, method, payload),
    timeoutMs
  );
}

/** A failed teardown cannot publish a successful native journey. */
export async function finishNativeJourney(
  cleanup: () => Promise<void>,
  publishPass?: () => Promise<void>
): Promise<void> {
  await cleanup();
  await publishPass?.();
}

export function nativeSnapshot(page: Page): Promise<GetTokSnapshot> {
  return page.evaluate(() =>
    (
      window as unknown as { electronAPI: ElectronAPI }
    ).electronAPI.gatewayProvider!.nativeGetTok!.getSnapshot()
  );
}
/** Keep startup evidence finite and public even when child output contains private inputs. */
export function nativeStartupDiagnostic(input: {
  stage: string;
  logs: string;
  exitCode: number | null | undefined;
  signal: string | null | undefined;
  spawnErrorCode: unknown;
}) {
  const stages = [
    'spawn',
    'cdp-wait',
    'cdp-connect',
    'renderer-preload',
    'secure-storage',
    'host-pins',
    'ready',
  ];
  const stage = stages.includes(input.stage) ? input.stage : 'unknown';
  const spawnCodes = ['ENOENT', 'EACCES', 'ENOEXEC', 'EAGAIN', 'ENOMEM'];
  const spawnCode =
    input.spawnErrorCode == null
      ? null
      : typeof input.spawnErrorCode === 'string' && spawnCodes.includes(input.spawnErrorCode)
        ? input.spawnErrorCode
        : 'OTHER';
  const signals = [
    'SIGTERM',
    'SIGKILL',
    'SIGABRT',
    'SIGSEGV',
    'SIGTRAP',
    'SIGILL',
    'SIGBUS',
    'SIGHUP',
    'SIGINT',
  ];
  const signal =
    input.signal == null ? null : signals.includes(input.signal) ? input.signal : 'OTHER';
  const exitCode =
    typeof input.exitCode === 'number' &&
    Number.isInteger(input.exitCode) &&
    input.exitCode >= 0 &&
    input.exitCode <= 255
      ? input.exitCode
      : null;
  const markers = {
    runtimeResolved: /Runtime version:/.test(input.logs),
    terminalRuntimeDownload: /Downloading terminal-platform-runtime-/.test(input.logs),
    terminalRuntimeReady: /(?:Using staged|Staged) terminal-platform runtime /.test(input.logs),
    electronInstallAttempted: /Electron installation is incomplete, running installer:/.test(
      input.logs
    ),
    electronInstallFailure:
      /Electron installer failed with exit code|Electron binary is missing after install:|Electron version is missing or does not match/.test(
        input.logs
      ),
    mainBuilt: /electron main process built successfully/.test(input.logs),
    preloadBuilt: /electron preload scripts built successfully/.test(input.logs),
    rendererServerReady: /dev server running for the electron renderer process at:/.test(
      input.logs
    ),
    moduleResolutionFailure: /\b(?:MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND|ERR_REQUIRE_ESM)\b/.test(
      input.logs
    ),
    addressInUse: /\bEADDRINUSE\b/.test(input.logs),
    dependencyFailure: /ERR_PNPM_/.test(input.logs),
    displayFailure:
      /Missing X server|Unable to open X display|cannot open display|The platform failed to initialize/i.test(
        input.logs
      ),
    sandboxFailure:
      /No usable sandbox|Running as root without --no-sandbox|SUID sandbox helper binary|Failed to move to new namespace/i.test(
        input.logs
      ),
    libraryFailure: /error while loading shared libraries/i.test(input.logs),
    debugEndpointReported: /DevTools listening on ws:\/\/127\.0\.0\.1:\d+\//.test(input.logs),
  };
  // These are observed classes, not a claim that a wrapper's exit proves its cause.
  const failures: [boolean, string][] = [
    [Boolean(spawnCode), 'process-spawn'],
    [markers.electronInstallFailure, 'electron-install'],
    [markers.displayFailure, 'display'],
    [markers.sandboxFailure, 'sandbox'],
    [markers.libraryFailure, 'shared-library'],
    [markers.moduleResolutionFailure, 'module-resolution'],
    [markers.addressInUse, 'address-in-use'],
    [markers.dependencyFailure, 'package-manager'],
    [exitCode !== null || Boolean(signal), 'process-exit'],
    [stage === 'cdp-wait', 'debug-endpoint'],
    [stage === 'cdp-connect', 'debug-connection'],
    [stage === 'renderer-preload', 'renderer-preload'],
    [stage === 'secure-storage', 'secure-storage'],
  ];
  const failureClass =
    stage === 'ready' ? 'none' : (failures.find(([present]) => present)?.[1] ?? 'unknown');
  return {
    schemaVersion: 1,
    owner: 'scripts/e2e/gettok-native/support.mts:start',
    stage,
    failureClass,
    exitCode,
    signal,
    spawnCode,
    markers,
  };
}

/** Retain package-manager launch identity without sharing the parent application profile.
 * CI and PNPM_HOME keep the already verified dependency graph tied to its original
 * install context. Values are inherited only when present; the fixture still
 * creates its own HOME, XDG directories and genuine keychain process environment.
 */
export function nativeDesktopInheritedEnvironment(parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    'PATH',
    'LANG',
    'LC_ALL',
    'LC_CTYPE',
    'DISPLAY',
    'XAUTHORITY',
    'XDG_CURRENT_DESKTOP',
    'DESKTOP_SESSION',
    'WAYLAND_DISPLAY',
    'DBUS_SESSION_BUS_ADDRESS',
    'LD_LIBRARY_PATH',
    'ELECTRON_OVERRIDE_DIST_PATH',
    'ELECTRON_CLI_ARGS',
    'SystemRoot',
    'ComSpec',
    'WINDIR',
    'CI',
    'PNPM_HOME',
    'pnpm_config_verify_deps_before_run',
  ])
    if (parent[key]) env[key] = parent[key];
  return env;
}

const exactEvidenceKeys = new Set([
  'sourceCommit',
  'runtimeBinarySha256',
  'binarySha256',
  'nativeArchiveSha256',
  'archiveSha256',
  'lockSha256',
  'manifestSha256',
  'entrySha256',
  'packageSha256',
  'dependencyLockSha256',
  'providerArchives',
  'runtimeLock',
]);

/** Redact untrusted text fields without rewriting typed booleans or source-pin receipts. */
export function redactNativeEvidence(
  value: unknown,
  redactText: (text: string) => string
): unknown {
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map((item) => redactNativeEvidence(item, redactText));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => {
      if (exactEvidenceKeys.has(key)) return [key, child];
      if (
        /^(?:accessToken|refreshToken|credential|apiKey|api_key|password|authorization|bearerToken)$/i.test(
          key
        )
      )
        return [key, '[REDACTED]'];
      return [key, redactNativeEvidence(child, redactText)];
    })
  );
}

/** Observe the inputs already staged by ordinary dev; never stage or execute another runtime. */
export async function captureNativeHostInputs(repository = repo) {
  const root = await realpath(repository);
  const digest = async (filename: string) => {
    assert.equal(await realpath(filename), filename, 'Runtime pin must identify its actual file');
    assert((await stat(filename)).isFile(), 'Runtime pin must identify a regular file');
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(filename)) hash.update(chunk);
    return hash.digest('hex');
  };
  const lockPath = path.join(root, 'legacy-host.lock.json');
  const lock = JSON.parse(await readFile(lockPath, 'utf8')) as {
    schemaVersion: number;
    nodeVersion: string;
    platforms: Record<string, { sha256: string }>;
  };
  const platform = `${process.platform}-${process.arch}`;
  const artifact = lock?.platforms?.[platform];
  assert(
    lock?.schemaVersion === 1 &&
      /^\d+\.\d+\.\d+$/.test(lock.nodeVersion) &&
      artifact &&
      /^[a-f0-9]{64}$/.test(artifact.sha256),
    'Ordinary Host Node lock is required'
  );
  const nodeRoot = path.join(root, 'resources', 'legacy-agent-host', 'node');
  const versions = (await readdir(nodeRoot)).filter((name) => /^v\d+\.\d+\.\d+$/.test(name));
  assert.equal(
    versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1),
    `v${lock.nodeVersion}`,
    'The ordinary Host resolver must select the locked staged Node'
  );
  const folder = path.join(nodeRoot, `v${lock.nodeVersion}`, platform);
  const manifestPath = path.join(folder, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
    schemaVersion: number;
    platform: string;
    version: string;
    executable: string;
    archiveSha256: string;
    binarySha256: string;
  };
  const executable = process.platform === 'win32' ? 'node.exe' : 'node';
  assert(
    manifest?.schemaVersion === 1 &&
      manifest.platform === platform &&
      manifest.version === lock.nodeVersion &&
      manifest.executable === executable &&
      manifest.archiveSha256 === artifact.sha256 &&
      /^[a-f0-9]{64}$/.test(manifest.binarySha256),
    'Staged Node manifest must match the selected lock'
  );
  const binarySha256 = await digest(path.join(folder, executable));
  assert.equal(binarySha256, manifest.binarySha256, 'Staged Node bytes must match their manifest');
  const hostRoot = path.join(root, 'packages', 'legacy-agent-host');
  const hostPackage = JSON.parse(await readFile(path.join(hostRoot, 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
  };
  const providerArchives: Record<string, string> = {};
  for (const name of [
    '@agent-teams/provider-implementations',
    '@agent-teams/provider-session-contracts',
  ]) {
    const dependency = hostPackage?.dependencies?.[name];
    assert(
      typeof dependency === 'string' && dependency.startsWith('file:'),
      'Host provider archive is required'
    );
    const filename = path.resolve(hostRoot, dependency.slice('file:'.length));
    assert(
      filename.startsWith(root + path.sep),
      'Host provider archive must belong to this checkout'
    );
    providerArchives[name] = await digest(filename);
  }
  return {
    node: {
      platform,
      version: lock.nodeVersion,
      archiveSha256: artifact.sha256,
      binarySha256,
      lockSha256: await digest(lockPath),
      manifestSha256: await digest(manifestPath),
    },
    host: {
      entrySha256: await digest(path.join(hostRoot, 'dist', 'cli.js')),
      packageSha256: await digest(path.join(hostRoot, 'package.json')),
      dependencyLockSha256: await digest(path.join(root, 'pnpm-lock.yaml')),
      providerArchives,
    },
  };
}

export async function createNativeFixtureRoot(temporaryRoot: string): Promise<string> {
  const root = await realpath(await mkdtemp(path.join(temporaryRoot, 'gettok-native-desktop-')));
  await writeFile(path.join(root, '.gettok-native-e2e-owner'), root, { mode: 0o600 });
  return root;
}

export async function createDesktopFixture(fixture: NativeFixture) {
  const root = await createNativeFixtureRoot(process.env.GETTOK_NATIVE_E2E_TMP ?? os.tmpdir());
  const names = [
    'home',
    'claude',
    'user-data',
    'data',
    'cache',
    'state',
    'runtime',
    'tmp',
    'sandbox',
    'evidence',
    'bin',
  ] as const;
  const dirs = Object.fromEntries(names.map((name) => [name, path.join(root, name)])) as Record<
    (typeof names)[number],
    string
  >;
  await Promise.all(Object.values(dirs).map((dir) => mkdir(dir, { recursive: true, mode: 0o700 })));
  await writeFile(
    path.join(dirs.sandbox, 'README.md'),
    '# Disposable native GetTok Desktop fixture\n'
  );
  execFileSync('git', ['init', '-q', dirs.sandbox]);
  const secrets = [fixture.password];
  const redact = (value: string) =>
    secrets
      .reduce((text, secret) => text.replaceAll(secret, '[SYNTHETIC_SECRET]'), value)
      .replace(/Bearer\s+[^\s"']+/gi, 'Bearer [REDACTED]')
      .replace(
        /"(?:accessToken|refreshToken|credential|apiKey|api_key)"\s*:\s*"[^"]*"/g,
        '"secret":"[REDACTED]"'
      );
  const evidence: NativeEvidenceWriter = (name, value, deadline, signal, elapsedDeadline) =>
    publishNativeEvidence(
      dirs.evidence,
      name,
      () => JSON.stringify(redactNativeEvidence(value, redact), null, 2) + '\n',
      deadline,
      signal,
      elapsedDeadline
    );
  const openedFile = path.join(root, 'system-browser-urls.jsonl');
  const opener = path.join(dirs.bin, 'open-browser.mjs');
  await writeFile(
    opener,
    `import {appendFileSync} from 'node:fs';appendFileSync(${JSON.stringify(openedFile)},JSON.stringify(process.argv.at(-1))+'\\n',{mode:0o600});\n`,
    { mode: 0o600 }
  );
  // Actual shell.openExternal remains the app boundary. The test desktop's system browser
  // launcher hands its URL to the separately controlled real Chromium browser.
  const shellQuote = (value: string) => "'" + value.replaceAll("'", "'\"'\"'") + "'";
  const openerShell =
    '#!/bin/sh\nexec ' + shellQuote(process.execPath) + ' ' + shellQuote(opener) + ' "$@"\n';
  await writeFile(path.join(dirs.bin, 'xdg-open'), openerShell, { mode: 0o700 });
  const sourcePins = {
    schemaVersion: 2,
    backendMode: 'normal-host',
    sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: repo,
      encoding: 'utf8',
    }).trim(),
    nativeArchiveSha256: createHash('sha256')
      .update(await readFile(path.join(repo, 'vendor/gettok/get-tok-native-client-0.1.0.tgz')))
      .digest('hex'),
  };
  // Retain intended ordinary startup even if it fails before native installation.
  await evidence('source-pins.json', sourcePins);
  const env = nativeDesktopInheritedEnvironment(process.env);
  Object.assign(env, {
    PATH: dirs.bin + path.delimiter + (process.env.PATH ?? ''),
    BROWSER: path.join(dirs.bin, 'xdg-open'),
    HOME: dirs.home,
    CLAUDE_CONFIG_DIR: dirs.claude,
    CODEX_HOME: path.join(dirs.home, '.codex'),
    AGENT_TEAMS_ELECTRON_CLAUDE_ROOT: dirs.claude,
    AGENT_TEAMS_ELECTRON_USER_DATA_DIR: dirs['user-data'],
    CLAUDE_MULTIMODEL_DATA_HOME: dirs.data,
    CLAUDE_MULTIMODEL_CACHE_HOME: dirs.cache,
    XDG_DATA_HOME: dirs.data,
    XDG_CACHE_HOME: dirs.cache,
    XDG_STATE_HOME: dirs.state,
    XDG_RUNTIME_DIR: dirs.runtime,
    TMPDIR: dirs.tmp,
    SHELL: '/bin/sh',
    NODE_BINARY: process.execPath,
    AGENT_TEAMS_GETTOK_ORIGIN: fixture.origin,
    AGENT_TEAMS_DISABLE_SOURCEMAPS: '1',
    LEGACY_DESKTOP_STARTUP_DIAGNOSTICS: '1',
    CLAUDE_TEAM_PROCESS_RUNTIME_READY_TIMEOUT_MS: '120000',
    CLAUDE_TEAM_PROCESS_INBOX_POLLER_READY_TIMEOUT_MS: '120000',
  });
  let app: ChildProcess | undefined, browser: Browser | undefined, page: Page | undefined;
  let logs = '';
  let launchNumber = 0;
  const stop = async () => {
    const ownedBrowser = browser;
    browser = undefined;
    page = undefined;
    if (ownedBrowser) {
      const closing = ownedBrowser.close();
      // CDP disconnection is best effort; the existing process-group owner
      // below still proves native termination before the profile can reopen.
      await poll('owned browser disconnect', () => closing.then(() => true), 5000).catch(
        () => undefined
      );
    }
    if (app?.pid) {
      // A pnpm exit does not imply Electron exited. This existing helper waits
      // for all live members after TERM/KILL, including a surviving descendant.
      await stopOwnedGroup(app.pid);
      await evidence(`desktop-stop-${launchNumber}.json`, {
        processGroup: app.pid,
        groupExited: true,
      });
    }
    await writeFile(path.join(dirs.evidence, `desktop-${launchNumber}.log`), redact(logs), {
      mode: 0o600,
    });
    app = undefined;
  };
  const start = async () => {
    assert(!app, 'The previous owned Desktop must terminate before reopening its profile');
    launchNumber++;
    logs = '';
    const pnpm = process.env.GETTOK_NATIVE_E2E_PNPM ?? 'pnpm';
    let stage = 'spawn';
    let spawnErrorCode: unknown;
    try {
      app = spawn(pnpm, ['dev:mcp', ...(process.platform === 'linux' ? ['--noSandbox'] : [])], {
        cwd: repo,
        env,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      for (const stream of [app.stdout, app.stderr])
        stream?.on('data', (chunk: Buffer) => {
          logs += chunk.toString();
        });
      app.on('error', (error: NodeJS.ErrnoException) => {
        spawnErrorCode = error.code ?? 'OTHER';
      });
      stage = 'cdp-wait';
      const port = await poll(
        'owned Electron CDP endpoint',
        async () => {
          assert(!spawnErrorCode, 'Owned Desktop process could not start');
          assert(
            app?.exitCode === null && app.signalCode === null,
            'Owned Desktop process exited before its debug endpoint'
          );
          return (
            Number(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(logs)?.[1]) || false
          );
        },
        240_000
      );
      stage = 'cdp-connect';
      browser = await playwright().chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      stage = 'renderer-preload';
      const readyPage = await poll('actual renderer preload', async () => {
        for (const candidate of browser!.contexts().flatMap((context) => context.pages()))
          if (
            await candidate
              .evaluate<boolean>(
                'Boolean(window.electronAPI?.gatewayProvider?.nativeGetTok && window.__agentTeamsDevStore)'
              )
              .catch(() => false)
          )
            return candidate;
        return false;
      });
      page = readyPage;
      stage = 'secure-storage';
      const storage = await poll(
        'native secure storage startup status',
        () =>
          invoke<{ encryptionMethod: string; backend: string }>(
            readyPage,
            'apiKeys',
            'getStorageStatus'
          ),
        30_000
      );
      await evidence('secure-storage.json', storage);
      assert(
        storage.encryptionMethod === 'os-keychain' &&
          !['basic_text', 'unknown'].includes(storage.backend),
        'Real OS secure storage is required; no plaintext or local AES substitute qualifies'
      );
      stage = 'host-pins';
      await evidence('source-pins.json', { ...sourcePins, host: await captureNativeHostInputs() });
      stage = 'ready';
      return page;
    } finally {
      await evidence(
        `desktop-start-${launchNumber}.json`,
        nativeStartupDiagnostic({
          stage,
          logs,
          exitCode: app?.exitCode,
          signal: app?.signalCode,
          spawnErrorCode,
        })
      );
      await writeFile(path.join(dirs.evidence, 'desktop.log'), redact(logs), { mode: 0o600 });
    }
  };
  return {
    root,
    dirs,
    env,
    openedFile,
    secrets,
    evidence,
    redact,
    start,
    stop,
    get page() {
      assert(page, 'Desktop is stopped');
      return page;
    },
  };
}
export type DesktopFixture = Awaited<ReturnType<typeof createDesktopFixture>>;
