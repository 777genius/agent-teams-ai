import assert from 'node:assert/strict';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
    const value = await read();
    if (value) return value;
    await delay(200);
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
  const runtimeOutput = execFileSync(
    process.execPath,
    ['scripts/dev-with-runtime.mjs', '--print-runtime-path'],
    { cwd: repo, env: process.env, encoding: 'utf8', timeout: 180_000 }
  );
  const runtimeCli = runtimeOutput
    .trim()
    .split('\n')
    .reverse()
    .find((line) => path.isAbsolute(line.trim()))
    ?.trim();
  assert(
    runtimeCli && (await stat(runtimeCli)).isFile(),
    'Owning pinned runtime resolver did not return a real CLI'
  );
  await evidence('source-pins.json', {
    sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: repo,
      encoding: 'utf8',
    }).trim(),
    runtimeCli,
    runtimeBinarySha256: createHash('sha256')
      .update(await readFile(runtimeCli))
      .digest('hex'),
    runtimeLock: JSON.parse(await readFile(path.join(repo, 'runtime.lock.json'), 'utf8')),
    nativeArchiveSha256: createHash('sha256')
      .update(await readFile(path.join(repo, 'vendor/gettok/get-tok-native-client-0.1.0.tgz')))
      .digest('hex'),
  });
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
    'pnpm_config_verify_deps_before_run',
  ])
    if (process.env[key]) env[key] = process.env[key];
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
    CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH: runtimeCli,
    AGENT_TEAMS_GETTOK_ORIGIN: fixture.origin,
    AGENT_TEAMS_DISABLE_SOURCEMAPS: '1',
    CLAUDE_TEAM_PROCESS_RUNTIME_READY_TIMEOUT_MS: '120000',
    CLAUDE_TEAM_PROCESS_INBOX_POLLER_READY_TIMEOUT_MS: '120000',
  });
  let app: ChildProcess | undefined, browser: Browser | undefined, page: Page | undefined;
  let logs = '';
  let launchNumber = 0;
  const stop = async () => {
    await browser?.close().catch(() => undefined);
    browser = undefined;
    page = undefined;
    if (app?.pid && app.exitCode === null) {
      try {
        process.kill(-app.pid, 'SIGTERM');
      } catch {
        /* already stopped */
      }
    }
    if (app && app.exitCode === null)
      await Promise.race([new Promise<void>((r) => app!.once('exit', () => r())), delay(8000)]);
    if (app?.pid && app.exitCode === null) {
      try {
        process.kill(-app.pid, 'SIGKILL');
      } catch {
        /* already stopped */
      }
    }
    await writeFile(path.join(dirs.evidence, `desktop-${launchNumber}.log`), redact(logs), {
      mode: 0o600,
    });
    app = undefined;
  };
  const start = async () => {
    launchNumber++;
    logs = '';
    const pnpm = process.env.GETTOK_NATIVE_E2E_PNPM ?? 'pnpm';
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
    app.on('error', (error) => {
      logs += String(error);
    });
    try {
      const port = await poll(
        'owned Electron CDP endpoint',
        async () => {
          assert(
            app?.exitCode === null,
            `Desktop exited ${app?.exitCode}: ${redact(logs.slice(-3000))}`
          );
          return (
            Number(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(logs)?.[1]) || false
          );
        },
        240_000
      );
      browser = await playwright().chromium.connectOverCDP(`http://127.0.0.1:${port}`);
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
      return page;
    } finally {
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
