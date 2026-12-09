#!/usr/bin/env node
/**
 * Real dev:mcp Electron UI → preload → main → Get Modular reader → gh process.
 * External provider fixtures and a test-only real isolated context registration.
 * Uses disposable projects/config; denies every agent-runtime launch. Requires DISPLAY.
 */
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { connectFixtureCdp, requestFixtureAppQuit, type FixtureCdp } from './pr-monitor/cdp.ts';
import { contextFixturePlugin } from './pr-monitor/context-fixture.ts';
import { applicationFailureDiagnostics, redactDiagnosticLog } from './pr-monitor/diagnostic-log.ts';
import { observeInitialBoardRead } from './pr-monitor/initial-read.ts';
import { qualifyObservedAccuracy } from './pr-monitor/accuracy-scenario.ts';
import {
  qualifyDeviceLogin,
  qualifyHealthFailures,
  qualifyOfflineRecovery,
} from './pr-monitor/failure-scenarios.ts';
import {
  qualifyHeadTransition,
  qualifyInventory,
  qualifyQueueAndHistory,
  qualifyWorkflowDefinition,
} from './pr-monitor/provider-scenarios.ts';
import { qualifyProjectScope } from './pr-monitor/scope-scenario.ts';
import { nativeReadReceiptPlugin } from './pr-monitor/revocation-scenario.ts';
import { qualifyMultipleImages } from './pr-monitor/production-scenarios.ts';
import { qualifySharedShipping } from './pr-monitor/shipping-scenario.ts';
import {
  assertHostLink,
  boardRoot,
  ensureInspectorOpen,
  hostButton,
  nativeExternalLinkReceiptPlugin,
  readBoard,
} from './pr-monitor/scenario.ts';
import {
  DefaultProcessLedger,
  stopUnregisteredApp,
} from './anthropic-compatible-status/packaged-default-processes.ts';
import {
  buildPackagedFixture,
  selectRegisteredFixtureProject,
} from './pr-monitor/packaged-launch.ts';
import { observePackagedFont, type PackagedFontReceipt } from './pr-monitor/packaged-font.ts';
import { freezeVisualEnvironment, VisualBoard } from './pr-monitor/visual-driver.ts';
import {
  ORIGINAL_PIN,
  originalWindowBanner,
  prepareOriginalFixture,
  serveOriginalFixture,
  visualRendererPlugin,
  type OriginalFixture,
  type OriginalServer,
} from './pr-monitor/visual-original.ts';
import { qualifyVisualParity } from './pr-monitor/visual-parity.ts';
import { writeExecutableFixture } from './pr-monitor/executable-fixture.ts';
import {
  type FixturePhase,
  type FixtureState,
  parseFixtureState,
  writeFixtureState,
} from './pr-monitor/fixture-state.ts';
import { assertNoAgentRuntimeLaunch } from './pr-monitor/runtime-audit.ts';
import {
  ENVIRONMENT,
  HEALTH_HOST,
  IMAGE,
  SECONDARY_IMAGE,
  productionMetadataBanner,
} from './pr-monitor/production-fixture.ts';
import {
  createLocalEvidenceFixture,
  detachOtherWorktreeAndRemoveUpstream,
  snapshotGitFixture,
  startOwnedCommand,
  stopOwnedCommand,
  writeIdleSession,
  type LocalEvidenceFixture,
} from './pr-monitor/local-evidence-fixture.ts';

interface Receipt {
  scope: string;
  root: string;
  output: string;
  passed: boolean;
  checks: string[];
  packagedFont?: PackagedFontReceipt;
  error?: string;
  boardReadFailureTrace?: Record<string, unknown>[];
  boardReadFailureTraceUnavailable?: true;
  providerFailureTrace?: Record<string, unknown>[];
  applicationFailureDiagnostics?: string[];
  initialBoardReadTiming?: {
    waitForStartMs: number;
    waitForContentMs?: number;
  };
}

const deviceFlow = process.argv.includes('--device-flow');
const packaged = process.argv.includes('--packaged');
const visual = process.argv.includes('--visual');
assert(
  !(visual && (packaged || deviceFlow)),
  'Visual baseline uses its separate dev:mcp scenario; packaged/device scenarios retain native fixtures.'
);
const launchMode = packaged ? 'packaged file:// renderer' : 'dev:mcp';
const noSandbox = process.env.PR_MONITOR_E2E_NO_SANDBOX === '1';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-TEST-')));
const isolatedTemp = path.join(root, 'tmp');
await mkdir(isolatedTemp, { recursive: true });
const output = process.env.PR_MONITOR_E2E_OUTPUT_DIR ?? path.join(root, 'evidence');
const claude = path.join(root, 'claude');
const userData = path.join(root, 'user-data');
const project = path.join(root, 'TEST-project');
const statePath = path.join(root, 'github-state.json');
const productionAt = new Date(Date.now() - 5 * 60_000).toISOString();
const auditPath = path.join(root, 'github-audit.ndjson');
const runtimeAudit = path.join(root, 'runtime-audit.ndjson');
const externalLinkAudit = path.join(output, 'external-links.jsonl');
const receipt: Receipt = {
  scope: deviceFlow
    ? `${process.platform}/${process.arch} ${launchMode}; real Device Flow, encrypted keychain store and fetch transport; fixture GitHub only`
    : `${process.platform}/${process.arch} ${launchMode}; real Electron and gh subprocess, fixture GitHub only`,
  root,
  output,
  passed: false,
  checks: [],
};
let app: ChildProcess | undefined;
let cdp: FixtureCdp | undefined;
let packagedFont: ReturnType<typeof observePackagedFont> | undefined;
let log = '';
let stopping = false;
let localFixture: LocalEvidenceFixture;
let secondaryFixture: LocalEvidenceFixture;
let launchSpec: {
  executable: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  rendererPort: number;
};
let gitWitness: Record<string, string>;
const observedCommands: ChildProcess[] = [];
let appOwnership = new DefaultProcessLedger();
let registeredApp = false;
let cdpPort: string | undefined;
let originalFixture: OriginalFixture | undefined;
let originalServer: OriginalServer | undefined;
const rendererErrors: unknown[] = [];
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
function client(): FixtureCdp {
  assert(cdp, 'Connect the owned renderer before issuing CDP commands.');
  return cdp;
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function stopApp() {
  if (app?.pid && app.exitCode === null && app.signalCode === null) {
    try {
      app.kill('SIGTERM');
    } catch {
      // The owned process may already have exited.
    }
  }
}
function stop() {
  stopping = true;
  stopApp();
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);

async function until(check: () => unknown | Promise<unknown>, label: string, timeout = 45_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (stopping) throw new Error('Native E2E interrupted.');
    if (app?.exitCode !== null && app?.exitCode !== undefined)
      throw new Error('Electron exited: ' + log.slice(-5000));
    if (await check()) return;
    await pause(100);
  }
  throw new Error('Timed out: ' + label);
}
const evaluate = (expression: string): Promise<unknown> => client().evaluate(expression);
const page = `document.querySelector('section[aria-label="Pull Requests"]')`;
const button = (name: string) =>
  `Array.from(${page}.querySelectorAll('button')).find(e => e.textContent?.trim() === ${JSON.stringify(name)})`;
async function click(expression: string) {
  let point: unknown;
  await until(async () => {
    // Switching tabs starts the host's smooth auto-scroll in an effect. Wait
    // for stable geometry after bringing the target into view, then dispatch
    // to that same hit-tested point instead of sampling a moving tab again.
    point = await evaluate(`(async () => {
        const e=${expression};
        if(!e || e.disabled)return null;
        e.scrollIntoView({behavior:'instant',block:'center',inline:'nearest'});
        const before=e.getBoundingClientRect();
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        if(!e.isConnected || e.disabled)return null;
        const r=e.getBoundingClientRect();
        if(['x','y','width','height'].some(key=>Math.abs(r[key]-before[key])>0.5))return null;
        const x=r.x+r.width/2,y=r.y+r.height/2;
        const hit=document.elementFromPoint(x,y);
        return r.width>0&&r.height>0&&(hit===e||e.contains(hit))?{x,y}:null;
      })()`);
    return isRecord(point) && typeof point.x === 'number' && typeof point.y === 'number';
  }, 'enabled visible control with stable native hit point');
  assert(isRecord(point) && typeof point.x === 'number' && typeof point.y === 'number');
  for (const type of ['mousePressed', 'mouseReleased'])
    await client().send('Input.dispatchMouseEvent', {
      type,
      ...point,
      button: 'left',
      clickCount: 1,
    });
}
async function assertBoardLayout(stage: 'detail' | 'inspector') {
  const geometry = await evaluate(`(() => {
    const board = ${boardRoot()};
    const rect = e => e?.getBoundingClientRect().toJSON() ?? null;
    const viewport = rect(board?.parentElement);
    const bounds = rect(board);
    const panel = rect(board?.querySelector('[aria-label="PR 3"]'));
    const trigger = Array.from(${page}?.querySelectorAll('button[aria-expanded]') ?? [])
      .find(e => e.textContent?.includes('Detailed PR inspector'));
    const inspector = rect(trigger?.parentElement);
    return {
      viewport, board: bounds, panel, inspector,
      minimum: Boolean(viewport && viewport.height >= 520 && bounds && bounds.width > 0 && bounds.height > 0),
      contained: Boolean(bounds && panel && panel.width > 0 && panel.height > 0 &&
        panel.left >= bounds.left - 1 && panel.right <= bounds.right + 1 &&
        panel.top >= bounds.top - 1 && panel.bottom <= bounds.bottom + 1),
      separated: Boolean(bounds && inspector && inspector.width > 0 && inspector.height > 0 &&
        inspector.top >= bounds.bottom - 1)
    };
  })()`);
  await writeFile(
    path.join(output, `e11-${stage}-layout.json`),
    JSON.stringify(geometry, null, 2) + '\n'
  );
  assert(isRecord(geometry) && geometry.minimum === true, 'Board lost its minimum usable height');
  assert.equal(
    stage === 'detail' ? geometry.contained : geometry.separated,
    true,
    stage === 'detail'
      ? 'Original fixed detail panel escaped the board viewport into host controls'
      : 'Detailed inspector overlaps the original board instead of following it in page scroll'
  );
}
async function audit() {
  return (await readFile(auditPath, 'utf8'))
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line): unknown => JSON.parse(line));
}
async function setPhase(phase: FixturePhase, change: Partial<FixtureState> = {}) {
  const previous = await readFile(statePath, 'utf8')
    .then(parseFixtureState)
    .catch(() => ({ cliAuthenticated: !deviceFlow, oauthApproved: false }));
  await writeFixtureState(statePath, { ...previous, ...change, phase, productionAt });
}
async function text(): Promise<string> {
  const value = await evaluate(`${page}.innerText`);
  assert(typeof value === 'string');
  return value;
}

async function qualifyCliConnection(): Promise<void> {
  // The demo board is fixture-backed and can render before the native reader
  // writes its asynchronous GraphQL inventory audit. Wait for the actual read.
  await until(
    async () =>
      (await audit()).some(
        (event) =>
          isRecord(event) &&
          event.path === '/graphql' &&
          event.method === 'POST' &&
          event.operation === 'RepositoryBoardInventory' &&
          event.repository === 'fixture'
      ),
    'E02 repository-scoped GraphQL inventory audit'
  );
  const events = await audit();
  const calls = events.filter(
    (event): event is Record<string, unknown> => isRecord(event) && Array.isArray(event.args)
  );
  const isUserProbe = (event: Record<string, unknown>) => {
    const args = event.args;
    return Array.isArray(args) && args[0] === 'api' && args[6] === '/user';
  };
  const initialUser = calls.findIndex(isUserProbe);
  const credential = calls.findIndex((event) => {
    const args = event.args;
    return (
      Array.isArray(args) &&
      args[0] === 'auth' &&
      args[1] === 'token' &&
      args[2] === '--hostname' &&
      args[3] === 'github.com'
    );
  });
  const credentialUser = calls.findIndex(
    (event, index) => index > credential && isUserProbe(event)
  );
  assert(
    initialUser >= 0 && credential > initialUser,
    'E02 did not probe the signed-in GitHub CLI identity before obtaining its short-lived credential'
  );
  assert(
    credentialUser > credential,
    'E02 did not rebind the short-lived CLI credential to the same /user identity'
  );
  assert(
    events.some(
      (event) =>
        isRecord(event) &&
        event.path === '/graphql' &&
        event.method === 'POST' &&
        event.operation === 'RepositoryBoardInventory' &&
        event.repository === 'fixture'
    ),
    'E02 did not complete a repository-scoped GraphQL inventory read'
  );
  const auditText = JSON.stringify(events);
  assert(
    !auditText.includes('TEST_PRIVATE_CLI_ACCESS'),
    'E02 leaked the CLI credential into its audit'
  );
  assert(
    !(await text()).includes('TEST_PRIVATE_CLI_ACCESS'),
    'E02 leaked the CLI credential into the renderer'
  );
  receipt.checks.push(
    'E02: real gh auth token, initial and token-bound /user identity probes, repository GraphQL inventory, no credential in audit or renderer'
  );
}

async function setup() {
  await Promise.all(
    [
      output,
      claude,
      userData,
      path.join(claude, 'projects'),
      path.join(root, 'context-fixture', 'projects'),
      path.join(root, 'context-fixture', 'todos'),
    ].map((dir) => mkdir(dir, { recursive: true }))
  );
  await Promise.all([
    writeFile(auditPath, ''),
    writeFile(runtimeAudit, ''),
    writeFile(externalLinkAudit, ''),
    writeFile(path.join(output, 'e10-host-links.json'), '[]\n'),
    setPhase('queued'),
  ]);
  if (visual) {
    originalFixture = await prepareOriginalFixture(root, (chunk) => {
      log += chunk;
    });
    originalServer = await serveOriginalFixture(originalFixture);
  }
  localFixture = await createLocalEvidenceFixture({ root, project, claude, userData });
  secondaryFixture = await createLocalEvidenceFixture({
    root: path.join(root, 'secondary'),
    project: path.join(root, 'TEST-secondary-project'),
    claude,
    userData,
    repository: 'other-fixture',
  });
  gitWitness = await snapshotGitFixture(localFixture);
  const state = parseFixtureState(await readFile(statePath, 'utf8'));
  await writeFile(
    statePath,
    JSON.stringify({
      ...state,
      headSha: localFixture.headSha,
      baseSha: localFixture.baseSha,
      secondaryHeadSha: secondaryFixture.headSha,
      secondaryBaseSha: secondaryFixture.baseSha,
    })
  );
  await writeFile(
    path.join(claude, 'agent-teams-config.json'),
    JSON.stringify({
      general: {
        appLocale: 'en',
        theme: 'dark',
        defaultTab: 'dashboard',
        customProjectPaths: [
          project,
          localFixture.otherWorktree,
          secondaryFixture.project,
          secondaryFixture.otherWorktree,
        ],
      },
    })
  );
  const runtime = path.join(
    root,
    process.platform === 'win32' ? 'deny-runtime.cmd' : 'deny-runtime'
  );
  const lock: unknown = JSON.parse(await readFile(path.join(repo, 'runtime.lock.json'), 'utf8'));
  assert(isRecord(lock));
  const runtimeVersion = lock.cliVersion ?? lock.version;
  assert(typeof runtimeVersion === 'string');
  const gh = path.join(root, process.platform === 'win32' ? 'gh.cmd' : 'gh');
  await Promise.all([
    writeExecutableFixture(runtime, new URL('./pr-monitor/deny-runtime.ts', import.meta.url)),
    writeExecutableFixture(gh, new URL('./pr-monitor/gh-fixture.ts', import.meta.url)),
  ]);
  const rendererPort = await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      assert(address && typeof address !== 'string');
      const port = address.port;
      server.close(() => resolve(port));
    });
  });
  const oauthFixture = `
if(process.type==='browser' && require('node:worker_threads').isMainThread) {
 const original=globalThis.fetch;
 globalThis.fetch=async (url,init)=>{
  const hostname=new URL(String(url)).hostname;
  if(hostname!=='github.com' && hostname!=='api.github.com')return original(url,init);
  const fixture=await import(${JSON.stringify(pathToFileURL(path.join(repo, 'scripts/e2e/pr-monitor/oauth-fixture.ts')).href)});
  return fixture.githubFixtureFetch(url,init,${JSON.stringify({ statePath, auditPath, gh })});
 };
}`;
  const config = path.join(root, 'electron.pr-monitor.config.ts');
  await writeFile(
    config,
    `import base from ${JSON.stringify(path.join(repo, 'electron.vite.config.ts'))};
const fixture = {name:'pr-monitor-cli-fixture',enforce:'pre',transform(source,id){
if(!id.replaceAll('\\\\','/').endsWith('/features/pr-monitor/main/infrastructure/ghProcess.ts'))return;
const pattern=/export function findGitHubCli\\(\\): string \\| null \\{[\\s\\S]+?\\n\\}/;
if(!pattern.test(source))throw new Error('CLI discovery fixture no longer matches production adapter');
return source.replace(pattern,${JSON.stringify('export function findGitHubCli(): string | null { return ' + JSON.stringify(gh) + '; }')});}};
const output=base.main.build.rollupOptions.output;
const fixtureStore={name:'pr-monitor-owned-fixture-navigation',enforce:'pre',transform(source,id){
if(!id.replaceAll('\\\\','/').endsWith('/renderer/store/index.ts'))return;
const marker="if (import.meta.env.DEV && typeof window !== 'undefined')";
if(!source.includes(marker))throw new Error('Owned fixture navigation bridge changed');
return source.replace(marker,"if (typeof window !== 'undefined')");}};
export default {...base,main:{...base.main,plugins:[fixture,${contextFixturePlugin(path.join(root, 'context-fixture'))},${nativeReadReceiptPlugin(auditPath)},${nativeExternalLinkReceiptPlugin(externalLinkAudit)},...(base.main.plugins??[])],build:{...base.main.build,rollupOptions:{...base.main.build.rollupOptions,output:{...output,banner:(output.banner??'')+'\\n'+${JSON.stringify(oauthFixture + '\n' + productionMetadataBanner({ statePath, auditPath }) + (originalServer ? originalWindowBanner(originalServer.url, path.join(root, 'visual-rendering.json')) : ''))}}}}},renderer:{...base.renderer,plugins:[fixtureStore,${originalFixture && originalServer ? visualRendererPlugin(originalFixture.demoPath, originalServer.url) + ',' : ''}...(base.renderer.plugins??[])],server:{...base.renderer.server,port:${rendererPort},strictPort:true}}};\n`
  );
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    AGENT_TEAMS_ELECTRON_CLAUDE_ROOT: claude,
    CLAUDE_CONFIG_DIR: claude,
    AGENT_TEAMS_ELECTRON_USER_DATA_DIR: userData,
    CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH: runtime,
    CLAUDE_TERMINAL_DAEMON_BINARY: runtime,
    CLAUDE_DEV_RUNTIME_CACHE_ROOT: path.join(root, 'runtime-cache'),
    CLAUDE_MULTIMODEL_DATA_HOME: path.join(root, 'multimodel-data'),
    CLAUDE_MULTIMODEL_CACHE_HOME: path.join(root, 'multimodel-cache'),
    XDG_CONFIG_HOME: path.join(root, 'config'),
    XDG_DATA_HOME: path.join(root, 'data'),
    XDG_CACHE_HOME: path.join(root, 'cache'),
    XDG_STATE_HOME: path.join(root, 'state'),
    // Electron app.getPath('temp') must resolve inside this test's disposable root.
    TMPDIR: isolatedTemp,
    TMP: isolatedTemp,
    TEMP: isolatedTemp,
    AGENT_TEAMS_MCP_HTTP: '0',
    AGENT_TEAMS_DISABLE_SOURCEMAPS: '1',
    CLAUDE_DEV_RUNTIME_DISABLE_GH: '1',
    PR_MONITOR_E2E_STATE: statePath,
    PR_MONITOR_E2E_AUDIT: auditPath,
    PR_MONITOR_E2E_RUNTIME_AUDIT: runtimeAudit,
    PR_MONITOR_E2E_RUNTIME_VERSION: runtimeVersion,
    NODE_BINARY: process.execPath,
  };
  // Fixture process must never inherit a real GitHub credential.
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  delete env.GH_ENTERPRISE_TOKEN;
  delete env.GITHUB_ENTERPRISE_TOKEN;
  delete env.AGENT_TEAMS_GITHUB_CLIENT_ID;
  delete env.AGENT_TEAMS_GITHUB_APP_KIND;
  delete env.ELECTRON_DISABLE_SANDBOX;
  delete env.NO_SANDBOX;
  if (noSandbox) {
    env.ELECTRON_DISABLE_SANDBOX = '1';
    env.NO_SANDBOX = '1';
  }
  if (deviceFlow) {
    env.AGENT_TEAMS_GITHUB_CLIENT_ID = 'TEST_PUBLIC_CLIENT_ID';
    env.AGENT_TEAMS_GITHUB_APP_KIND = 'oauth-app';
  }
  const executable = packaged
    ? await buildPackagedFixture({
        repo,
        root,
        config,
        env,
        log: (chunk) => {
          log += chunk;
        },
      })
    : process.execPath;
  launchSpec = {
    executable,
    rendererPort,
    env,
    args: packaged
      ? [
          '--remote-debugging-address=127.0.0.1',
          '--remote-debugging-port=0',
          ...(noSandbox ? ['--no-sandbox'] : []),
        ]
      : [
          path.join(repo, 'scripts/dev-with-runtime.mjs'),
          '--remoteDebuggingPort',
          '9222',
          ...(noSandbox ? ['--noSandbox'] : []),
          '--config',
          config,
        ],
  };
  await launchApp();
}

async function launchApp() {
  const { executable, args, env, rendererPort } = launchSpec;
  const logOffset = log.length;
  const child = spawn(executable, args, {
    cwd: repo,
    env,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  app = child;
  child.on('error', (error) => {
    log += '\n' + error.message;
  });
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (data: Buffer) => {
      log += data.toString();
    });
  try {
    await appOwnership.register(child);
    registeredApp = true;
    appOwnership.start();
  } catch (error) {
    await stopUnregisteredApp(child);
    throw error;
  }
  await until(
    () => {
      cdpPort = log
        .slice(logOffset)
        .match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//)?.[1];
      return Boolean(cdpPort);
    },
    'owned Electron CDP',
    240_000
  );
  let target: { webSocketDebuggerUrl: string } | undefined;
  await until(
    async () => {
      try {
        const list: unknown = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
        assert(Array.isArray(list));
        const entries: unknown[] = list;
        target = entries.find(
          (entry): entry is { webSocketDebuggerUrl: string } =>
            isRecord(entry) &&
            entry.type === 'page' &&
            typeof entry.url === 'string' &&
            (packaged
              ? new URL(entry.url).protocol === 'file:'
              : new URL(entry.url).port === String(rendererPort)) &&
            typeof entry.webSocketDebuggerUrl === 'string'
        );
        return Boolean(target);
      } catch {
        return false;
      }
    },
    'owned Electron renderer',
    60_000
  );
  assert(target, 'Owned Electron renderer was not discovered.');
  cdp = await connectFixtureCdp(target.webSocketDebuggerUrl);
  cdp.on('Runtime.exceptionThrown', (event) => rendererErrors.push(event));
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  if (originalFixture) await freezeVisualEnvironment(cdp, originalFixture.clock, false);
  if (packaged) {
    packagedFont = observePackagedFont(cdp);
    await cdp.send('Network.enable');
    await cdp.send('Network.setBlockedURLs', { urls: ['http://*', 'https://*'] });
  }
  await cdp.waitFor(
    'window.electronAPI?.prMonitor && window.electronAPI?.startup && window.__agentTeamsDevStore',
    'real preload and dev store',
    90_000
  );
  // The preload can be visible before the repository IPC handlers are wired.
  // Await the real startup response, not the truthiness of a renderer Promise.
  await until(
    async () => {
      const status = await evaluate('window.electronAPI.startup.getStatus()');
      assert(isRecord(status) && typeof status.ready === 'boolean', 'Invalid startup status');
      assert(!status.error && status.phase !== 'failed', 'Owned Electron startup failed');
      return status.ready;
    },
    'owned Electron services ready',
    90_000
  );
  return child.pid;
}

async function restartApp() {
  const previousApp = app;
  assert(previousApp?.pid, 'Restart requires the original owned app process');
  const previousPid = previousApp.pid;
  const previousClient = client();
  const shutdown = await appOwnership.quitNaturally(previousApp, () =>
    requestFixtureAppQuit(previousClient)
  );
  await previousClient.close();
  cdp = undefined;
  app = undefined;
  registeredApp = false;
  appOwnership = new DefaultProcessLedger();
  const readsBeforeLaunch = (await audit()).length;
  const nextPid = await launchApp();
  assert(
    previousPid && nextPid && nextPid !== previousPid,
    'Accuracy restart reused the previous app process'
  );
  return {
    previousPid,
    nextPid,
    readsBeforeLaunch,
    normalQuit: {
      request: shutdown.request,
      exitCode: shutdown.exitCode,
      signal: shutdown.signal,
      observedProcesses: shutdown.observed.length,
      remainingProcesses: shutdown.remaining.length,
    },
  };
}

async function run() {
  process.stdout.write(`[PR Monitor E2E] Building and starting the owned ${launchMode} app.\n`);
  await setup();
  process.stdout.write('[PR Monitor E2E] Driving the renderer through its real preload.\n');
  // This isolated fixture exercises the active-tab path even when the OS hides
  // the owned window behind another app; it does not test visibility changes.
  await evaluate(
    "Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })"
  );
  const projectId = await selectRegisteredFixtureProject(client(), project);
  await evaluate(
    `window.__agentTeamsDevStore.getState().openTeamTab(${JSON.stringify(localFixture.teamName)}, ${JSON.stringify(project)})`
  );
  const teamAction = `document.querySelector('[data-team-name="${localFixture.teamName}"] [aria-label="Open project pull requests"]')`;
  await client().waitFor(teamAction, 'registered sandbox team header action');
  assert.equal(
    await evaluate(`document.querySelectorAll('[aria-label="Open project pull requests"]').length`),
    1,
    'Duplicate global Pull Requests action'
  );
  const hostStyleProbe = `(() => {const e=${teamAction};if(!e)return null;const style=getComputedStyle(e);return {font:style.fontFamily,color:style.color,background:style.backgroundColor,borderRadius:style.borderRadius};})()`;
  const hostStyleBefore = await evaluate(hostStyleProbe);
  await client().screenshot(path.join(output, '00-team-entry.png'));
  await click(teamAction);
  await client().waitFor(page, 'dedicated Pull Requests tab');
  const firstTab = await evaluate(
    `window.__agentTeamsDevStore.getState().getAllPaneTabs().find(t=>t.type==='pr-monitor' && t.projectId===${JSON.stringify(projectId)})?.id`
  );
  assert(typeof firstTab === 'string');
  await evaluate(
    `window.__agentTeamsDevStore.getState().openTeamTab(${JSON.stringify(localFixture.secondTeamName)}, ${JSON.stringify(project)})`
  );
  const secondTeamAction = `document.querySelector('[data-team-name="${localFixture.secondTeamName}"] [aria-label="Open project pull requests"]')`;
  await client().waitFor(secondTeamAction, 'second sandbox team with the same verified project');
  await click(secondTeamAction);
  await client().waitFor(page, 'same project board focused from another team');
  assert.equal(
    await evaluate(
      `window.__agentTeamsDevStore.getState().getAllPaneTabs().filter(t=>t.type==='pr-monitor').length`
    ),
    1,
    'Same project teams created duplicate boards'
  );
  assert.equal(
    await evaluate('window.__agentTeamsDevStore.getState().activeTabId'),
    firstTab,
    'Existing board was not focused'
  );
  receipt.checks.push('E04: two sandbox teams in one project focus the same fixed project board');
  await client().waitFor(button('Connect GitHub'), 'explicit consent');
  assert.equal((await audit()).length, 0, 'Account access before explicit consent');
  const request = { contextId: 'local', projectId };
  const scenario = { client, click, phase: setPhase, audit, request, output };
  const denied = await evaluate(`window.electronAPI.prMonitor.list(${JSON.stringify(request)})`);
  assert(isRecord(denied) && isRecord(denied.error));
  assert.equal(denied.error.kind, 'consent_required');
  await client().screenshot(path.join(output, '01-consent.png'));
  receipt.checks.push(
    'E01: actual stopped sandbox team header → project-bound PR tab; existing Git identity, no account use before consent'
  );
  await click(button('Connect GitHub'));
  if (deviceFlow) {
    process.stdout.write('[PR Monitor E2E] Checking Device Flow and system keychain.\n');
    await until(
      async () => /No signed-in GitHub CLI account/.test(await text()),
      'CLI auth fallback'
    );
    receipt.checks.push(...(await qualifyDeviceLogin(scenario)));
    receipt.checks.push(
      'Unauthenticated CLI falls back to explicit backendless GitHub device authorization'
    );
  }
  if (visual) {
    assert(originalFixture && originalServer && cdpPort);
    await client().waitFor(
      `document.querySelector('.inflight-board [data-pr]')`,
      'exact pinned demo in the actual Desktop board'
    );
    if (!deviceFlow) await qualifyCliConnection();
    receipt.checks.push(
      ...(await qualifyVisualParity({
        embedded: client(),
        cdpPort,
        fixture: originalFixture,
        server: originalServer,
        output,
        renderingReceiptPath: path.join(root, 'visual-rendering.json'),
        reopenEmbedded: async () => {
          // A renderer reload returns to the Desktop dashboard. Re-enter the
          // same project through its real team action before checking the
          // board's separately persisted display preferences.
          await client().waitFor('window.__agentTeamsDevStore', 'reloaded Desktop navigation');
          assert.equal(
            await selectRegisteredFixtureProject(client(), project),
            projectId,
            'Renderer reload changed the registered fixture project'
          );
          await evaluate(
            `window.__agentTeamsDevStore.getState().openTeamTab(${JSON.stringify(localFixture.teamName)}, ${JSON.stringify(project)})`
          );
          await client().waitFor(teamAction, 'same sandbox project entry after renderer reload');
          await click(teamAction);
          await client().waitFor(page, 'same project Pull Requests tab after renderer reload');
          await client().waitFor(
            `Boolean(document.querySelector('.inflight-board')) || Boolean(${button('Connect GitHub')})`,
            'restored project authorization state'
          );
          if (await evaluate(`Boolean(${button('Connect GitHub')})`)) {
            await click(button('Connect GitHub'));
          }
          assert.equal(
            await evaluate(
              `window.__agentTeamsDevStore.getState().getAllPaneTabs().find(t=>t.id===window.__agentTeamsDevStore.getState().activeTabId)?.projectId`
            ),
            projectId,
            'Renderer reload changed the project used for visual preferences'
          );
        },
      }))
    );
    const invocations = (await readFile(runtimeAudit, 'utf8'))
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line): unknown => JSON.parse(line));
    assertNoAgentRuntimeLaunch(invocations);
    await evaluate(
      `window.__agentTeamsDevStore.getState().openTeamTab(${JSON.stringify(localFixture.teamName)}, ${JSON.stringify(project)})`
    );
    await client().waitFor(teamAction, 'host team after original/embed comparison');
    assert.deepEqual(
      await evaluate(hostStyleProbe),
      hostStyleBefore,
      'Original styles leaked into the host team action'
    );
    await client().screenshot(path.join(output, '05-host-after-board.png'));
    assert.equal(rendererErrors.length, 0, JSON.stringify(rendererErrors));
    receipt.passed = true;
    return;
  }
  // Consent/authentication and the native board read have separate product
  // deadlines. Start the unchanged UI budget only once this project's read has
  // actually begun, so a slow CLI login does not consume the read's allowance.
  const timing: NonNullable<Receipt['initialBoardReadTiming']> = { waitForStartMs: 0 };
  receipt.initialBoardReadTiming = timing;
  const waitForStart = performance.now();
  try {
    await until(async () => {
      const read = observeInitialBoardRead(await audit(), request);
      return read !== null;
    }, 'initial native board read for the connected project');
  } finally {
    timing.waitForStartMs = Math.round(performance.now() - waitForStart);
  }
  const waitForContent = performance.now();
  try {
    await until(
      async () => {
        const read = observeInitialBoardRead(await audit(), request);
        assert(read, 'Initial native board read disappeared from its audit');
        return (
          read.completed &&
          (await evaluate(
            `Boolean(${page}?.innerText.includes('TEST deterministic pull request'))`
          ))
        );
      },
      'real reader list',
      30_000
    );
  } finally {
    timing.waitForContentMs = Math.round(performance.now() - waitForContent);
  }
  await client().waitFor(
    `document.querySelector('.inflight-board') && document.querySelector('.inflight-board').innerText.includes('TEST deterministic pull request')`,
    'original Inflight board rendered from repository-wide GraphQL evidence'
  );
  if (!deviceFlow) await qualifyCliConnection();
  const connection = await evaluate(
    `window.electronAPI.prMonitor.describe(${JSON.stringify(request)})`
  );
  assert(isRecord(connection) && connection.ok === true && isRecord(connection.value));
  assert.equal(connection.value.accountKind, deviceFlow ? 'device' : 'cli');
  await client().waitFor(
    `(() => { const board = document.querySelector('.inflight-board'); if (!board) return false; const style = getComputedStyle(board); return style.display === 'flex' && style.getPropertyValue('--gutter').trim() !== '' && style.fontFamily.includes('Allo') && Array.from(document.fonts).some(font => font.family.replace(/["']/g, '') === 'Allo' && font.status === 'loaded'); })()`,
    'packed Inflight stylesheet and original Allo font are applied in real Electron'
  );
  if (packaged) {
    assert.equal(
      await evaluate('location.protocol'),
      'file:',
      'Packaged scenario used a dev server'
    );
    assert(packagedFont, 'Packaged font observer was not installed before navigation');
    receipt.packagedFont = await packagedFont(ORIGINAL_PIN.fontSha256);
    const boardProbe = new VisualBoard(client(), "document.querySelector('.inflight-board')");
    await boardProbe.point(boardProbe.element('.tb-needs'), 'hover');
    await client().waitFor(
      "document.querySelector('.inflight-board [role=tooltip]')",
      'packaged original tooltip stays inside the board root'
    );
    await client().screenshot(path.join(output, '02-packaged-portal.png'));
    await boardProbe.neutralPointer();
    receipt.checks.push(
      'E17: original board, CSS and Allo loaded from packaged file:// with renderer HTTP(S) blocked; original tooltip remains inside the scoped root'
    );
  }
  const boardText = String(await evaluate(`document.querySelector('.inflight-board').innerText`));
  assert(
    /Pull Requests|Need you|Merge queue|Stage/.test(boardText),
    'Original Inflight board controls/sections missing'
  );

  await assertHostLink(
    scenario,
    'board PR number',
    `document.querySelector('.inflight-board [data-pr="3"] .gutter a.pr-link')`,
    'https://github.com/test/fixture/pull/3'
  );

  // The original board supplements the existing detailed inspector; it must not
  // strand the established PR list or the per-PR checks/reviews timeline.
  await ensureInspectorOpen(scenario);
  await click(
    `document.querySelector('section[aria-label="Pull requests"] button[aria-label^="Open pull request #3:"]')`
  );
  await client().waitFor(
    `document.querySelector('section[aria-label="Timeline for pull request #3"]')`,
    'existing per-PR checks and reviews timeline after inspector selection'
  );
  assert.equal(
    await evaluate(
      `Boolean(document.querySelector('section[aria-label="Pull requests"] button[aria-label^="Open pull request #3:"][aria-current="true"]'))`
    ),
    true,
    'Detailed inspector did not retain selected PR state'
  );

  const localSessionsToggle = `Array.from(document.querySelectorAll('label')).find(e=>e.textContent?.includes('Show local agent sessions'))?.querySelector('input[type="checkbox"], [role="checkbox"]') ?? document.querySelector('[role="checkbox"][aria-label^="Show local agent sessions"]')`;
  const toggleChecked = `(() => {const e=(${localSessionsToggle});return e?.getAttribute('aria-checked') === 'true' || e?.checked === true;})()`;
  await client().waitFor(
    `Boolean(${localSessionsToggle}) && !${toggleChecked}`,
    'local session evidence is opt-in by default'
  );
  await writeIdleSession(localFixture);
  observedCommands.push(await startOwnedCommand(root, localFixture.project));
  observedCommands.push(await startOwnedCommand(root, localFixture.otherWorktree));
  await click(localSessionsToggle);
  await client().waitFor(toggleChecked, 'explicit local session evidence opt-in');
  // Opt-in retires the previous board before its replacement read completes.
  // A checked control alone does not mean the current source set is rendered.
  await client().waitFor(
    `Boolean(${boardRoot()}) && (${hostButton('Refresh')})?.disabled===false`,
    'current repository board after local session evidence opt-in'
  );

  const boardAudit = await audit();
  for (const operation of ['RepositoryBoardInventory', 'RepositoryBoardPullRequestDetails']) {
    assert(
      boardAudit.some(
        (event) =>
          isRecord(event) &&
          event.path === '/graphql' &&
          event.method === 'POST' &&
          event.operation === operation
      ),
      `Repository-wide GraphQL operation ${operation} was not exercised`
    );
  }
  assert.equal(
    await evaluate(
      `Array.from((${boardRoot()})?.querySelectorAll('[data-pr="3"] .chip .num') ?? []).some(e=>e.textContent?.trim()==='1')`
    ),
    true,
    'Fixture unresolved review thread was not rendered'
  );
  await click(`document.querySelector('.inflight-board [data-pr="3"] .gutter .title')`);
  await client().waitFor(
    `document.querySelector('.inflight-board [aria-label="PR 3"]')?.innerText.includes('2nd in queue')`,
    'fixture merge queue position in the original detail panel'
  );
  const localPanel = `document.querySelector('.inflight-board [aria-label="PR 3"]')`;
  await assertHostLink(
    scenario,
    'detail GitHub link',
    `${localPanel}?.querySelector('.panel-links a')`,
    'https://github.com/TEST/fixture/pull/3'
  );
  receipt.checks.push(
    'E10: board PR-number and detail GitHub links reach the validated native host callback with exact fixture URLs; no renderer or selection takeover'
  );
  await client().waitFor(
    `${localPanel}?.innerText.includes('TEST local conversation for this pull request') && ${localPanel}.innerText.includes('TEST idle transcript')`,
    'sanitized real local transcript in original agent card'
  );
  await client().waitFor(
    `${localPanel}?.innerText.includes('1 commit not pushed') && ${localPanel}.innerText.includes('2 files changed, not committed') && ${localPanel}.innerText.includes('Committed-tree conflicts with default branch in 1 file')`,
    'real dirty/untracked/unpushed/divergent worktree and isolated conflict preview'
  );
  await client().waitFor(
    `Array.from(${localPanel}.querySelectorAll('.local-fact-main')).some(e=>e.textContent?.includes('claude-code') && e.textContent.includes('running'))`,
    'native owned process observed while transcript remains idle'
  );
  const evidence = (await readBoard(scenario, 'local-witness', {
    includeLocalSessions: true,
  })) as unknown as Record<string, unknown>;
  assert(
    Array.isArray(evidence.localWorktrees) && evidence.localWorktrees.length === 2,
    'Both registered Git worktrees must be observed'
  );
  assert(
    Array.isArray(evidence.localSessions) &&
      evidence.localSessions.some(
        (session: unknown) => isRecord(session) && session.state === 'idle'
      ),
    'Idle transcript must not acquire native process liveness'
  );
  assert(
    Array.isArray(evidence.localProcesses) &&
      evidence.localProcesses.some(
        (process: unknown) => isRecord(process) && process.pid === observedCommands[0]!.pid
      ),
    'Same-worktree native process missing'
  );
  assert(
    !evidence.localProcesses.some(
      (process: unknown) => isRecord(process) && process.pid === observedCommands[1]!.pid
    ),
    'Other-branch worktree process crossed PR evidence scope'
  );
  assert(
    !JSON.stringify(evidence).includes('ghp_' + 'a'.repeat(32)),
    'Raw session secret crossed the native projection'
  );
  const localWorktree = evidence.localWorktrees.find(
    (worktree: unknown) => isRecord(worktree) && worktree.branch === 'TEST-topic'
  );
  assert(
    isRecord(localWorktree) &&
      isRecord(localWorktree.defaultBase) &&
      localWorktree.defaultBase.behind === 1,
    'Wrong default-branch distance'
  );
  assert(
    isRecord(localWorktree) &&
      typeof localWorktree.worktreeId === 'string' &&
      evidence.localProcesses.some(
        (process: unknown) =>
          isRecord(process) &&
          process.worktreeId === localWorktree.worktreeId &&
          process.tool === 'claude-code' &&
          typeof process.command === 'string' &&
          process.command.includes('TEST-pr-monitor-sibling-child')
      ),
    'A same-worktree sibling process below the preselected shell intermediate was not retained'
  );
  assert.deepEqual(
    await snapshotGitFixture(localFixture),
    gitWitness,
    'Read-only board changed Git files/index/HEAD/refs/object database'
  );
  await client().screenshot(path.join(output, '02-local-evidence.png'));
  await click(
    `Array.from(${localPanel}.querySelectorAll('button')).find(e=>e.textContent?.trim()==='Open session')`
  );
  await client().waitFor(
    `(()=>{const s=window.__agentTeamsDevStore.getState(),tab=s.getAllPaneTabs().find(t=>t.id===s.activeTabId);return tab?.type==='session'&&tab.sessionId===${JSON.stringify(localFixture.sessionId)}&&tab.projectId===${JSON.stringify(projectId)};})()`,
    'allowed local session opens the existing registered session tab'
  );
  await click(
    `Array.from(document.querySelectorAll('[role="tab"]')).find(e=>e.textContent?.includes('Pull Requests'))`
  );
  await client().waitFor(
    `window.__agentTeamsDevStore.getState().activeTabId===${JSON.stringify(firstTab)}`,
    'native tab activation returns to the original project board'
  );
  await client().waitFor(
    `${localPanel}?.innerText.includes('TEST idle transcript')`,
    'return to the same project and local detail'
  );
  await stopOwnedCommand(observedCommands[0]!);
  await assertBoardLayout('detail');
  await click(button('Refresh'));
  await client().waitFor(
    `${localPanel}?.innerText.includes('TEST idle transcript') && !Array.from(${localPanel}.querySelectorAll('.local-fact-main')).some(e=>e.textContent?.includes('claude-code') && e.textContent.includes('running'))`,
    'loaded detail retains the idle transcript after the owned process exits'
  );
  await stopOwnedCommand(observedCommands[1]!);
  receipt.checks.push(
    'E11/E12: real registered Git worktrees, dirty/untracked/ahead/behind/conflict witnesses; redacted idle session plus independent scoped native process start/stop; allowed session navigation; no repository mutation by reads'
  );
  await click(`document.querySelector('.inflight-board [aria-label="PR 3"] [aria-label="Close"]')`);
  assert(
    !/live in 0s|build \+ deploy 0s/i.test(boardText),
    'Unavailable stage history must not be presented as a zero-second production ETA'
  );
  await client().screenshot(path.join(output, '02-inflight-board.png'));
  receipt.checks.push(
    'Original Inflight React board, existing PR inspector/list/timeline selection, explicit local-session opt-in, scoped styles, repository inventory, queue/review evidence and no fabricated ETA'
  );
  if (deviceFlow) {
    const file = path.join(userData, 'data', 'pr-monitor-credentials', 'api-keys.json');
    const contents = await readFile(file, 'utf8');
    assert(!contents.includes('TEST_PRIVATE_OAUTH'));
    const credentials: unknown = JSON.parse(contents);
    assert(Array.isArray(credentials));
    assert(
      credentials.every(
        (item: unknown) => isRecord(item) && item.encryptionMethod === 'safeStorage'
      ),
      'OAuth credential used an insecure fallback'
    );
    const generic = await evaluate(
      'window.electronAPI.apiKeys.lookup(["PR_MONITOR_GITHUB_DEVICE_LOGIN"])'
    );
    assert.deepEqual(generic, []);
    receipt.checks.push(
      'Native OS keychain encryption, owner-only feature vault, no token in generic renderer API'
    );
  }
  await ensureInspectorOpen(scenario);
  await assertBoardLayout('inspector');
  await click(
    `document.querySelector('section[aria-label="Pull requests"] button[aria-label^="Open pull request #3:"]')`
  );
  await client().waitFor(
    `document.querySelector('[aria-label="Timeline for pull request #3"]')`,
    'timeline'
  );
  assert(
    (await audit()).some(
      (event) =>
        isRecord(event) &&
        event.responseStatus === 304 &&
        event.path === '/repos/test/fixture/pulls/3'
    ),
    'The current-head recheck must receive a real fixture 304 before displaying the timeline'
  );
  await until(async () => (await text()).includes('Queued'), 'queued workflow');
  for (const lane of ['CI lane', 'Review lane', 'Merge lane'])
    assert(
      await evaluate(`Boolean(document.querySelector('[aria-label=${JSON.stringify(lane)}]'))`),
      lane
    );
  await client().screenshot(path.join(output, '02-queued.png'));
  receipt.checks.push(
    'Real preload → IPC → Get Modular group → gh process → conditional 304 and all independent lanes'
  );
  process.stdout.write('[PR Monitor E2E] Checking new heads, retries and authorization errors.\n');
  await setPhase('passed');
  await click(button('Refresh'));
  await until(async () => /Passed/.test(await text()), 'passed current CI');
  const passed = await text();
  assert(
    /Awaiting approval on this head/.test(passed),
    'Old-SHA approval must not become current approval'
  );
  assert(/Eligibility not established/.test(passed), 'Green CI must not imply merge readiness');
  assert(passed.includes('Attempt 1') && passed.includes('Attempt 2'), 'Retry history missing');
  await client().screenshot(path.join(output, '03-passed-stale-approval.png'));
  receipt.checks.push(
    'Green CI preserves pending stale-SHA review, merge not ready, retry attempts and jobs'
  );
  // The strict current-attempt success/DAG witness belongs to this completed phase.
  await ensureInspectorOpen(scenario);
  await click(`document.querySelector('.inflight-board [data-pr="3"] .gutter .title')`);
  await client().waitFor(
    `Array.from(document.querySelectorAll('.inflight-board [aria-label="PR 3"] .path-item')).some(e=>e.textContent?.includes('TEST Build'))`,
    'fixture-specific workflow attempts in the original detail panel'
  );
  await click(
    `Array.from(document.querySelectorAll('.inflight-board [aria-label="PR 3"] button.path-item')).find(e=>e.textContent?.includes('TEST Build'))`
  );
  await client().waitFor(
    `document.querySelector('.inflight-board [aria-label="Run graph"]')?.innerText.includes('TEST matrix')`,
    'original run graph with actual attempt jobs from the provider fixture'
  );
  if (deviceFlow) {
    const source = await readBoard(scenario, 'device-flow-workflow-file-boundary');
    const run = source.pullRequests
      .find((pull) => pull.number === 3)
      ?.ci?.runs.find((candidate) => candidate.id === 40 && candidate.attempt === 2);
    assert(run, 'Device Flow must retain the original Actions run metadata');
    assert.equal(
      run.definition,
      undefined,
      'Device Flow must not acquire private workflow definitions'
    );
    assert(
      !(await audit()).some(
        (event) => isRecord(event) && event.operation === 'RepositoryBoardWorkflowFiles'
      ),
      'Device Flow must not issue private workflow-file GraphQL requests'
    );
    receipt.checks.push(
      'Device Flow preserves Actions run metadata while withholding private workflow definitions without issuing workflow-file GraphQL requests'
    );
  } else {
    receipt.checks.push(...(await qualifyWorkflowDefinition(scenario)));
  }
  await click(`document.querySelector('.inflight-board [aria-label="Close run graph"]')`);
  await click(`document.querySelector('.inflight-board [aria-label="PR 3"] [aria-label="Close"]')`);

  receipt.checks.push(
    ...(await qualifyProjectScope(scenario, {
      primary: localFixture,
      secondary: secondaryFixture,
      firstTab,
    }))
  );
  receipt.checks.push(...(await qualifyInventory(scenario)));
  receipt.checks.push(
    ...(await qualifyQueueAndHistory(scenario, { workflowDefinitions: !deviceFlow }))
  );
  const openProject = async () => {
    assert.equal(
      await selectRegisteredFixtureProject(client(), project),
      projectId,
      'Fresh renderer resolved a different sandbox project'
    );
    await evaluate(
      `(()=>{const s=window.__agentTeamsDevStore.getState();const old=s.getAllPaneTabs().find(t=>t.type==='pr-monitor'&&t.contextId==='local'&&t.projectId===${JSON.stringify(projectId)});if(old)s.closeTab(old.id);s.openTeamTab(${JSON.stringify(localFixture.teamName)},${JSON.stringify(project)});})()`
    );
    await client().waitFor(teamAction, 'team header before fresh view/restart revalidation');
    await click(teamAction);
    await client().waitFor(
      `Boolean(${boardRoot()}) || Boolean(${hostButton('Connect GitHub')})`,
      'reopened fixed project tab'
    );
    if (await evaluate(`Boolean(${hostButton('Connect GitHub')})`)) {
      assert.equal(
        await evaluate(`Boolean(${boardRoot()})`),
        false,
        'Restart exposed private board before consent'
      );
      await click(hostButton('Connect GitHub'));
    }
    await client().waitFor(`Boolean(${boardRoot()})`, 'revalidated native board');
  };
  receipt.checks.push(
    ...(await qualifyObservedAccuracy(scenario, {
      userData,
      headSha: localFixture.headSha,
      workflowDefinitions: !deviceFlow,
      local: {
        fixture: localFixture,
        gitWitness,
        stoppedPids: observedCommands.map((command) => {
          assert(command.pid);
          return command.pid;
        }),
      },
      openProject,
      restart: restartApp,
    }))
  );
  // Preserve the upstream through E09 so production can correlate restored
  // local history. The separate detached/missing-upstream transition still runs.
  await detachOtherWorktreeAndRemoveUpstream(localFixture);
  const detachedWitness = await snapshotGitFixture(localFixture);
  const detachedRead = await readBoard(scenario, 'detached-witness', {
    includeLocalSessions: true,
  });
  assert(Array.isArray(detachedRead.localWorktrees));
  assert.equal(
    detachedRead.localWorktrees.length,
    1,
    'Detached worktree was presented as an established branch'
  );
  assert(
    detachedRead.localWorktrees[0]?.branch === 'TEST-topic' &&
      detachedRead.localWorktrees[0].upstream === null,
    'Missing upstream was reported as zero unpushed commits'
  );
  assert.deepEqual(
    await snapshotGitFixture(localFixture),
    detachedWitness,
    'Detached/no-upstream read modified repository evidence'
  );
  receipt.checks.push(
    'E12: after real restart continuity, detached and missing-upstream evidence remains explicit and read-only'
  );
  await ensureInspectorOpen(scenario);
  await click(
    `document.querySelector('section[aria-label="Pull requests"] button[aria-label^="Open pull request #3:"]')`
  );
  await client().waitFor(
    `document.querySelector('[aria-label="Timeline for pull request #3"]')`,
    'legacy inspector still works after native process restart'
  );

  // Exercise the original board with a real native project target configuration.
  await setPhase('production');
  const productionEvents = async () =>
    (await audit()).filter((event) => isRecord(event) && event.provider === 'production-metadata');
  assert.equal(
    (await productionEvents()).length,
    0,
    'No metadata reads before explicit configuration'
  );
  const targetSummary = `Array.from(${page}.querySelectorAll('button[aria-expanded]')).find(e=>e.textContent?.startsWith('Production target'))`;
  await click(targetSummary);
  for (const [name, value] of [
    ['production-environment', ENVIRONMENT],
    ['production-image', IMAGE],
    ['production-health', 'https://' + HEALTH_HOST + '/status'],
  ]) {
    await evaluate(
      `(() => {const input=document.querySelector('input[name="'+${JSON.stringify(name)}+'"]');if(!input)throw new Error('Missing production setting');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)});input.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`
    );
  }
  await evaluate(
    `(()=>{const input=document.querySelector('textarea[name="production-additional-images"]');if(!input)throw new Error('Missing additional image setting');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,${JSON.stringify(SECONDARY_IMAGE)});input.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`
  );
  await click(button('Apply production target'));
  const shippedSection = `Array.from(document.querySelectorAll('.inflight-board .section-head')).find(e=>e.querySelector('.section-name')?.textContent?.trim()==='Shipped')`;
  await client().waitFor(`Boolean(${shippedSection})`, 'recent merged production group');
  if (
    await evaluate(
      `Boolean((${shippedSection})?.closest('.section')?.classList.contains('collapsed'))`
    )
  )
    await click(shippedSection);
  await client().waitFor(
    `document.querySelector('.inflight-board [data-pr="4"]')?.innerText.includes('TEST merged production change')`,
    'recent merged production PR'
  );
  await click(`document.querySelector('.inflight-board [data-pr="4"] .gutter .title')`);
  const productionPanel = `document.querySelector('.inflight-board [aria-label="PR 4"]')`;
  await client().waitFor(
    `${productionPanel}?.innerText.includes('observed live') && ${productionPanel}.innerText.includes('test/fixture')`,
    'configured health and GHCR evidence in original PR panel'
  );
  assert.equal(
    await evaluate(`${productionPanel}?.innerText.includes('Reported GitHub deployments')`),
    !deviceFlow,
    'GitHub deployment reports do not match the current account capability'
  );
  assert(
    (await productionEvents()).some(
      (event) => isRecord(event) && event.host === HEALTH_HOST && event.hasBearer === false
    )
  );
  assert(
    (await productionEvents()).some(
      (event) =>
        isRecord(event) &&
        event.host === 'ghcr.io' &&
        event.path === '/token' &&
        event.hasBearer === false
    )
  );
  assert(
    (await productionEvents()).some(
      (event) => isRecord(event) && event.host === 'ghcr.io' && event.hasBearer === true
    )
  );
  await client().screenshot(path.join(output, '03-production-observed.png'));
  receipt.checks.push(...(await qualifyMultipleImages(scenario, productionPanel)));
  receipt.checks.push(...(await qualifyHealthFailures(scenario, productionPanel)));
  receipt.checks.push(
    ...(await qualifySharedShipping(scenario, { observeDeployments: !deviceFlow }))
  );
  await setPhase('rollback');
  await click(button('Refresh'));
  await client().waitFor(
    `${productionPanel}?.innerText.includes('different commit') && !${productionPanel}.innerText.includes('observed live')`,
    'rollback supersedes previous live evidence'
  );
  await click(`${productionPanel}.querySelector('[aria-label="Close"]')`);
  const openSettings = await evaluate(`(${targetSummary})?.getAttribute('aria-expanded')==='true'`);
  if (!openSettings) await click(targetSummary);
  await click(button('Clear production target'));
  await client().waitFor(
    `${page}.innerText.includes('Production target · Not configured') && Boolean(document.querySelector('.inflight-board'))`,
    'production target revoked'
  );
  const retired = (await productionEvents()).length;
  await setPhase('passed');
  await click(button('Refresh'));
  await client().waitFor(
    `!document.querySelector('.inflight-board [data-pr="4"]')`,
    'production fixture history removed'
  );
  assert.equal(
    (await productionEvents()).length,
    retired,
    'No production reads after target revocation'
  );
  receipt.checks.push(
    'Configured native production: pinned DNS, health commit, anonymous GHCR manifest, capability-scoped deployment evidence, rollback and revocation'
  );
  receipt.checks.push(...(await qualifyHeadTransition(scenario)));
  await ensureInspectorOpen(scenario);
  await until(
    async () => /Queued/.test(await text()) && (await text()).includes('ccccccc'),
    'new head SHA'
  );
  receipt.checks.push('Push replaces current-head projection and invalidates prior success');
  const safe = await evaluate(
    `window.electronAPI.prMonitor.get(${JSON.stringify({ ...request, number: 3 })})`
  );
  assert(!JSON.stringify(safe).includes('TEST_SECRET_PROVIDER_PAYLOAD'));
  assert(!JSON.stringify(safe).includes('TEST_PRIVATE_CLI_ACCESS'));
  assert(!(await text()).includes('TEST_PRIVATE_CLI_ACCESS'));
  await setPhase('unauthorized');
  await click(button('Refresh'));
  await until(
    async () =>
      /GitHub access changed|sign in|authentication|account|authorized/i.test(
        String(await evaluate(`${page}.querySelector('[role="alert"]')?.textContent ?? ''`))
      ),
    'safe authentication error'
  );
  assert(!(await text()).includes('TEST_SECRET_PROVIDER_PAYLOAD'));
  await client().waitFor(
    button('Connect GitHub'),
    'authorization loss clears the old account view'
  );
  assert(
    !(await evaluate(
      'Boolean(document.querySelector(\'[aria-label="Timeline for pull request #3"]\'))'
    ))
  );
  receipt.checks.push(
    '401 revokes access immediately; provider payload is absent from IPC and renderer'
  );
  await setPhase('passed');
  await click(button('Connect GitHub'));
  await client().waitFor(
    `${page}.innerText.includes('TEST deterministic pull request')`,
    'reconnected list'
  );
  await ensureInspectorOpen(scenario);
  await click(
    `Array.from(${page}.querySelectorAll('button')).find(e=>e.textContent?.includes('TEST deterministic pull request'))`
  );
  await client().waitFor(
    `document.querySelector('[aria-label="Timeline for pull request #3"]')`,
    'reconnected timeline'
  );
  receipt.checks.push(...(await qualifyOfflineRecovery(scenario)));
  await setPhase('limited');
  await click(button('Refresh'));
  await until(async () => /Retry after/.test(await text()), 'rate limit deadline');
  assert.equal(
    await evaluate(
      'Boolean(document.querySelector(\'[aria-label="Timeline for pull request #3"]\'))'
    ),
    false,
    'Unverified cached PR detail remains visible'
  );
  assert.equal(
    await evaluate("Boolean(document.querySelector('.inflight-board'))"),
    false,
    'Unverified cached board remains visible'
  );
  const before = (await audit()).length;
  await click(button('Refresh'));
  await pause(500);
  assert.equal((await audit()).length, before, 'Manual refresh bypassed Retry-After');
  await client().screenshot(path.join(output, '04-rate-limit.png'));
  receipt.checks.push(
    '429 Retry-After blocks manual and scheduled retry; unverified private observations are withheld'
  );
  await click(button(deviceFlow ? 'Sign out' : 'Disconnect'));
  await client().waitFor(button('Connect GitHub'), 'revoked consent');
  const revoked = await evaluate(`window.electronAPI.prMonitor.list(${JSON.stringify(request)})`);
  assert(isRecord(revoked) && isRecord(revoked.error));
  assert.equal(revoked.error.kind, 'consent_required');
  assert.equal((await audit()).length, before, 'Revocation accessed GitHub');
  if (deviceFlow)
    assert.deepEqual(
      JSON.parse(
        await readFile(
          path.join(userData, 'data', 'pr-monitor-credentials', 'api-keys.json'),
          'utf8'
        )
      ),
      []
    );
  const invocations = (await readFile(runtimeAudit, 'utf8'))
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line): unknown => JSON.parse(line));
  assertNoAgentRuntimeLaunch(invocations);
  await evaluate(
    `window.__agentTeamsDevStore.getState().openTeamTab(${JSON.stringify(localFixture.teamName)}, ${JSON.stringify(project)})`
  );
  await client().waitFor(teamAction, 'return to unchanged sandbox team view');
  assert.deepEqual(
    await evaluate(hostStyleProbe),
    hostStyleBefore,
    'Inflight CSS changed host team action styles'
  );
  await client().screenshot(path.join(output, '05-host-after-board.png'));
  assert.equal(rendererErrors.length, 0, JSON.stringify(rendererErrors));
  receipt.checks.push('Disconnect revokes access, no runtime launch, no renderer exception');
  if (deviceFlow) {
    const events = (await audit()).filter(isRecord);
    assert(
      !events.some(
        (event) =>
          event.operation === 'RepositoryBoardWorkflowFiles' ||
          (typeof event.path === 'string' &&
            /\/contents\/\.github\/workflows(?:\/|$)/.test(event.path))
      ),
      'Device Flow issued a private workflow source request during the native journey'
    );
    const shipping = events.filter((event) => event.operation === 'RepositoryBoardShipping');
    assert(shipping.length > 0 && shipping.every((event) => event.includeDeployments === false));
    assert(
      !events.some(
        (event) => typeof event.path === 'string' && /\/deployments(?:\/|$)/.test(event.path)
      ),
      'Device Flow issued a GitHub deployment request during the native journey'
    );
    receipt.checks.push(
      'Device capability boundary holds across the complete journey: no private workflow source requests and all shipping reads explicitly exclude GitHub deployments'
    );
  }
  receipt.passed = true;
}

try {
  await run();
} catch (error) {
  receipt.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
  // Capture only the test-bundle's sanitized native-read timing/abort receipts.
  // Take the snapshot before process cleanup can obscure the original failure.
  try {
    const events = await audit();
    receipt.boardReadFailureTrace = events
      .filter(isRecord)
      .filter(
        (entry) => entry.provider === 'native-board-read' || entry.provider === 'native-board-abort'
      )
      .slice(-120)
      .map((entry) => ({
        provider: entry.provider,
        event: entry.event,
        requestId: entry.requestId,
        contextId: entry.contextId,
        projectId: entry.projectId,
        monotonicNs: entry.monotonicNs,
        ok: entry.ok,
        hasValue: entry.hasValue,
        errorKind: entry.errorKind,
        abortReason: entry.abortReason,
      }));
    // Provider fixture evidence is strictly allow-listed: never copy argv,
    // authorization, response bodies, URLs with query strings or token material.
    receipt.providerFailureTrace = events
      .filter(isRecord)
      .filter((entry) => entry.provider === 'oauth' || entry.provider === 'held-inventory')
      .slice(-100)
      .map((entry) => {
        const safe: Record<string, unknown> = {};
        for (const key of [
          'provider',
          'event',
          'path',
          'method',
          'operation',
          'phase',
          'states',
          'after',
          'repository',
          'nodes',
          'responseStatus',
          'delayed',
          'id',
          'abortName',
          'aborted',
        ] as const) {
          if (key in entry) safe[key] = entry[key];
        }
        return safe;
      });
  } catch {
    // Preserve the original assertion; never include raw audit errors or payloads.
    receipt.boardReadFailureTraceUnavailable = true;
  }
  receipt.applicationFailureDiagnostics = applicationFailureDiagnostics(log, root);
} finally {
  for (const command of observedCommands)
    await stopOwnedCommand(command).catch((error: unknown) => {
      receipt.passed = false;
      receipt.error = String(error);
      process.exitCode = 1;
    });
  if (cdp) {
    await cdp.screenshot(path.join(output, 'last-renderer.png')).catch(() => {});
    await cdp.close().catch(() => {});
  }
  if (registeredApp)
    await appOwnership.stop().catch((error: unknown) => {
      receipt.passed = false;
      receipt.error = String(error);
      process.exitCode = 1;
    });
  else if (app)
    await stopUnregisteredApp(app).catch(() => {
      receipt.passed = false;
      process.exitCode = 1;
    });
  if (originalServer)
    await originalServer.close().catch((error: unknown) => {
      receipt.passed = false;
      receipt.error = String(error);
      process.exitCode = 1;
    });
  if (receipt.error) receipt.error = redactDiagnosticLog(receipt.error, root);
  await Promise.all([
    writeFile(path.join(output, 'receipt.json'), JSON.stringify(receipt, null, 2)),
    writeFile(path.join(output, 'app.log'), redactDiagnosticLog(log, root)),
  ]);
  process.stdout.write(JSON.stringify(receipt, null, 2) + '\n');
}
