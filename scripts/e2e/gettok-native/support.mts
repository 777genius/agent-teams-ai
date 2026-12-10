import assert from 'node:assert/strict';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { stopOwnedGroup } from '../task-folders/shutdown.ts';

import type { ElectronAPI } from '../../../src/shared/types/api.ts';
import type { GetTokSnapshot } from '../../../src/features/gateway-provider/contracts/getTok.ts';

export interface Locator {
  locator(selector: string): Locator;
  getByRole(role: string, options?: { name?: string | RegExp; exact?: boolean }): Locator;
  getByText(text: string | RegExp, options?: { exact?: boolean }): Locator;
  filter(options: { hasText: string | RegExp }): Locator;
  first(): Locator;
  nth(index: number): Locator;
  count(): Promise<number>;
  getAttribute(name: string): Promise<string | null>;
  textContent(): Promise<string | null>;
  isVisible(): Promise<boolean>;
  isDisabled(): Promise<boolean>;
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
  subscriptionId: string;
  meteredCost: boolean;
}
export const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export async function poll<T>(
  label: string,
  read: () => Promise<T | false | null | undefined>,
  timeout = 120_000
): Promise<T> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    let timer: NodeJS.Timeout | undefined;
    try {
      // An unresponsive renderer read must also exhaust the polling budget.
      // Closing the owned browser during cleanup releases a timed-out CDP read.
      const value = await Promise.race([
        read(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`Timed out: ${label}`)),
            Math.max(1, deadline - Date.now())
          );
        }),
      ]);
      if (value) return value;
    } finally {
      if (timer) clearTimeout(timer);
    }
    await delay(Math.min(200, Math.max(0, deadline - Date.now())));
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
    fixture.meteredCost === true,
    'The native fixture must price input tokens at $0.001/token for actual 3→5 usage proof'
  );
  return fixture;
}
export async function invoke<T>(
  page: Page,
  section: keyof ElectronAPI,
  method: string,
  ...args: unknown[]
): Promise<T> {
  return page.evaluate<T, { section: string; method: string; args: unknown[] }>(
    async (input) => {
      const api = (
        window as unknown as {
          electronAPI: Record<string, Record<string, (...args: unknown[]) => Promise<unknown>>>;
        }
      ).electronAPI;
      return (await api[input.section][input.method](...input.args)) as T;
    },
    { section, method, args }
  );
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

export async function createDesktopFixture(fixture: NativeFixture) {
  const root = await mkdtemp(
    path.join(process.env.GETTOK_NATIVE_E2E_TMP ?? os.tmpdir(), 'gettok-native-desktop-')
  );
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
  await writeFile(path.join(root, '.gettok-native-e2e-owner'), root, { mode: 0o600 });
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
  const evidence = async (name: string, value: unknown) =>
    writeFile(path.join(dirs.evidence, name), redact(JSON.stringify(value, null, 2)) + '\n', {
      mode: 0o600,
    });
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
      page = await poll('actual renderer preload', async () => {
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
      stage = 'secure-storage';
      const storage = await invoke<{ encryptionMethod: string; backend: string }>(
        page,
        'apiKeys',
        'getStorageStatus'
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
