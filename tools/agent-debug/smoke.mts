#!/usr/bin/env node
// Owns a disposable desktop and its MCP clients. It never starts an agent team.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { drainMcpStderr } from './mcp-stderr.mts';
import { signalOwnedSupervisorChild, stopOwnedSupervisor } from './supervisor-client.mts';

if (process.platform === 'win32')
  throw new Error('This owned-process smoke currently requires macOS or Linux.');
if (
  process.argv.length > 3 ||
  (process.argv[2] &&
    !['--no-react', '--interrupt-launcher', '--hangup-launcher'].includes(process.argv[2]))
)
  throw new Error('Only --no-react, --interrupt-launcher or --hangup-launcher is supported.');
const reactEnabled = process.argv[2] !== '--no-react';
const launcherSignal =
  process.argv[2] === '--interrupt-launcher'
    ? 'SIGTERM'
    : process.argv[2] === '--hangup-launcher'
      ? 'SIGHUP'
      : undefined;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sandbox = await mkdtemp(path.join(os.tmpdir(), 'agent-debug-TEST-'));
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const dirs = {
  HOME: 'home',
  TMPDIR: 'tmp',
  CLAUDE_CONFIG_DIR: 'claude-config',
  AGENT_TEAMS_ELECTRON_CLAUDE_ROOT: 'claude',
  AGENT_TEAMS_ELECTRON_USER_DATA_DIR: 'user-data',
  XDG_CONFIG_HOME: 'xdg-config',
  XDG_DATA_HOME: 'xdg-data',
  XDG_CACHE_HOME: 'xdg-cache',
  XDG_STATE_HOME: 'xdg-state',
  XDG_RUNTIME_DIR: 'xdg-runtime',
  CLAUDE_MULTIMODEL_DATA_HOME: 'multimodel-data',
  CLAUDE_MULTIMODEL_CACHE_HOME: 'multimodel-cache',
};
const isolated = Object.fromEntries(
  Object.entries(dirs).map(([key, value]) => [key, path.join(sandbox, value)])
);
await Promise.all(Object.values(isolated).map((dir) => mkdir(dir, { recursive: true })));
await chmod(isolated.XDG_RUNTIME_DIR, 0o700);
const runtime = path.join(sandbox, 'deny-runtime.sh');
const runtimeVersion = JSON.parse(
  await readFile(path.join(root, 'runtime.lock.json'), 'utf8')
).version;
await writeFile(
  runtime,
  `#!/bin/sh\nif [ "$#" -eq 1 ] && [ "$1" = "--version" ]; then printf '%s\\n' '${String(runtimeVersion).replaceAll("'", "'\\''")}'; else exit 77; fi\n`,
  { mode: 0o755 }
);
const env: Record<string, string> = {
  ...Object.fromEntries(
    ['PATH', 'DISPLAY', 'XAUTHORITY', 'LANG', 'LC_ALL', 'TZ', 'COREPACK_HOME'].flatMap((key) =>
      process.env[key] === undefined ? [] : [[key, process.env[key]]]
    )
  ),
  ...isolated,
  SHELL: '/bin/sh',
  AGENT_TEAMS_ELECTRON_MOCK_KEYCHAIN: '1',
  pnpm_config_verify_deps_before_run: 'false',
  CLAUDE_DEV_RUNTIME_DISABLE_GH: '1',
  CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH: runtime,
  AGENT_TEAMS_MCP_HTTP: '0',
  CLAUDE_TEAM_OPENCODE_MCP_HTTP: '0',
};
// Match the existing desktop E2E launcher on Linux CI, where Chromium's sandbox
// is unavailable. Regular developer launches keep their normal sandbox settings.
const noSandbox = process.platform === 'linux' && (process.env.CI || process.getuid?.() === 0);
const app = spawn(
  process.execPath,
  [
    path.join(root, 'tools/agent-debug/group-supervisor.mts'),
    launcherSignal ? 'smoke-direct' : 'smoke',
    ...(launcherSignal ? [] : [reactEnabled ? 'dev:mcp' : 'dev:mcp:plain']),
    ...(noSandbox ? ['--noSandbox'] : []),
  ],
  {
    cwd: root,
    env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  }
);
assert(app.stdout && app.stderr, 'Owned desktop output pipes are unavailable');
const appStdout = app.stdout;
const appStderr = app.stderr;
let output = '';
let launchError: Error | undefined;
app.on('error', (error) => {
  launchError = error;
});
for (const stream of [appStdout, appStderr])
  stream.on('data', (chunk) => {
    output = (output + chunk).slice(-2_000_000);
  });
const clients: { client: Client; transport: StdioClientTransport }[] = [];
let cleanupPromise: Promise<void> | undefined;
function cleanup(): Promise<void> {
  return (cleanupPromise ??= (async () => {
    let canRemoveProfile = false;
    try {
      await stopOwnedSupervisor(app, 'SIGTERM', 45000);
      assertNoProductMcpServer();
      canRemoveProfile = true;
    } catch (error) {
      // Closing the private channel also asks a still-live supervisor to stop.
      if (app.connected) app.disconnect();
      app.unref();
      throw error;
    } finally {
      for (const { client, transport } of clients.reverse()) {
        await client.close().catch(() => {});
        (transport.stderr as Readable | null)?.destroy();
      }
      appStdout.destroy();
      appStderr.destroy();
      await writeFile(path.join(sandbox, 'desktop.log'), output);
      if (canRemoveProfile) {
        await Promise.all(
          ['user-data', 'xdg-cache'].map((dir) =>
            rm(path.join(sandbox, dir), { recursive: true, force: true })
          )
        );
      }
      console.log(`Disposable smoke artifacts: ${sandbox}`);
    }
  })());
}
for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void cleanup().then(
      () => process.exit(signal === 'SIGHUP' ? 129 : signal === 'SIGINT' ? 130 : 143),
      (error: unknown) => {
        console.error(error);
        process.exit(1);
      }
    );
  });
}
async function waitForPort() {
  const until = Date.now() + 120000;
  while (Date.now() < until) {
    if (launchError) throw launchError;
    if (app.exitCode !== null || app.signalCode !== null) {
      throw new Error(`Desktop exited with ${app.exitCode ?? app.signalCode}`);
    }
    const port = output.match(
      /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\/devtools\/browser\//
    )?.[1];
    if (port) return port;
    await delay(100);
  }
  throw new Error('Timed out waiting for the owned desktop CDP port');
}
async function connect(kind: 'playwright' | 'chrome' | 'stagewright'): Promise<Client> {
  const client = new Client({ name: 'agent-teams-debug-smoke', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(root, 'tools/agent-debug/mcp.mts'), kind],
    env,
    stderr: 'pipe',
  });
  drainMcpStderr(transport);
  clients.push({ client, transport });
  await client.connect(transport);
  return client;
}
interface ToolResult {
  content: { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}
async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {}
): Promise<ToolResult> {
  const result = await client.callTool({ name, arguments: args });
  assert(!result.isError, `${name} returned an MCP error: ${JSON.stringify(result.content)}`);
  assert(Array.isArray(result.content), `${name} returned no content`);
  return result as ToolResult;
}
const content = (result?: ToolResult) =>
  JSON.stringify(result?.content ?? result?.structuredContent ?? '');
function firstText(result: ToolResult): string {
  const text = result.content.find((item) => item.type === 'text')?.text;
  assert(typeof text === 'string', 'Expected an MCP text result');
  return text;
}
function assertNoProductMcpServer(): void {
  const ps = spawnSync('ps', ['-axo', 'command='], { encoding: 'utf8', timeout: 5000 });
  assert.equal(ps.status, 0, 'Could not inspect processes for the disposable profile');
  assert(
    !ps.stdout.includes(path.join(sandbox, 'user-data', 'mcp-server')),
    'The disposable profile unexpectedly started an internal MCP HTTP server'
  );
}
async function verifyLauncherInterrupt(port: string, signal: 'SIGTERM' | 'SIGHUP'): Promise<void> {
  await signalOwnedSupervisorChild(app, signal);
  for (let i = 0; i < 400 && app.exitCode === null && app.signalCode === null; i++)
    await delay(100);
  assert.equal(app.signalCode, null, 'The smoke supervisor terminated unexpectedly');
  assert.equal(
    app.exitCode,
    signal === 'SIGHUP' ? 129 : 143,
    'The React launcher did not finish stopping'
  );
  await delay(100); // Drain the launcher's final stderr before checking for errors.
  let endpointOpen = true;
  try {
    await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) });
  } catch {
    endpointOpen = false;
  }
  assert(!endpointOpen, 'The owned CDP endpoint stayed open after launcher shutdown');
  assert(
    !output.includes('Could not stop desktop process tree'),
    'Launcher reported a cleanup error'
  );
}
try {
  const port = await waitForPort();
  const playwright = await connect('playwright');
  let state;
  for (let i = 0; i < 60; i++) {
    try {
      state = await call(playwright, 'browser_evaluate', {
        function: '() => Boolean(window.__agentTeamsDevStore?.getState())',
      });
      if (content(state).includes('true')) break;
    } catch {
      /* Renderer is still starting. */
    }
    await delay(1000);
  }
  assert(content(state).includes('true'), 'Zustand dev store was not ready');
  const snap = await call(playwright, 'browser_snapshot');
  await writeFile(path.join(sandbox, 'playwright-snapshot.json'), JSON.stringify(snap, null, 2));
  assert(content(snap).includes('button'), 'Expected interactive UI in Playwright snapshot');
  await call(playwright, 'browser_take_screenshot', { scale: 'css' });
  const localeRoot = path.join(root, 'src/features/localization/renderer/locales');
  const labels = new Set<string>();
  const collapsePrefixes = new Set<string>();
  for (const locale of await readdir(localeRoot)) {
    try {
      const layout = JSON.parse(
        await readFile(path.join(localeRoot, locale, 'common.json'), 'utf8')
      ).layout;
      labels.add(layout.newTab);
      collapsePrefixes.add(layout.collapseSidebarShortcut.split('{{')[0]);
    } catch {
      /* Ignore non-locale entries. */
    }
  }
  const snapshotText = firstText(snap);
  const button = [...snapshotText.matchAll(/button "([^"\n]+)" \[ref=((?:f\d+)?e\d+)\]/g)].find(
    (match) => labels.has(match[1])
  );
  assert(button, 'New-tab button missing from the accessibility snapshot');
  const activeTab = {
    function: '() => window.__agentTeamsDevStore.getState().activeTabId',
    format: 'json',
  };
  const beforeTab = content(await call(playwright, 'browser_evaluate', activeTab));
  await call(playwright, 'browser_click', { target: button[2], element: button[1] });
  const afterTab = content(await call(playwright, 'browser_evaluate', activeTab));
  assert.notEqual(afterTab, beforeTab, 'New-tab click did not change the active tab');
  const chrome = await connect('chrome');
  const pages = await call(chrome, 'list_pages');
  const pageText = content(pages);
  const pageId = Number(
    pageText.match(/(?:^|\\n|\s)(\d+):[^\\]*\[selected\]/)?.[1] ??
      pageText.match(/(?:^|\\n|\s)(\d+):/)?.[1]
  );
  assert(Number.isInteger(pageId), `Unable to identify Chrome page: ${pageText}`);
  const react = await call(chrome, 'list_3p_developer_tools', { pageId });
  if (reactEnabled) {
    assert(content(react).includes('react_get_component_tree'), 'React tools not discovered');
    const tree = await call(chrome, 'execute_3p_developer_tool', {
      pageId,
      toolName: 'react_get_component_tree',
      params: '{}',
    });
    await writeFile(path.join(sandbox, 'react-tree.json'), JSON.stringify(tree, null, 2));
    const treeData = JSON.parse(firstText(tree)) as { nodes?: { name: string; uid: string }[] };
    assert(Array.isArray(treeData.nodes), 'React returned no component nodes');
    assert(
      treeData.nodes?.some((node) => node.name === 'App'),
      'React tree did not include the app'
    );
    const component = treeData.nodes.find((node) => node.name === 'TabbedLayout');
    assert(component?.uid, 'Expected the TabbedLayout component');
    const hooks = await call(chrome, 'execute_3p_developer_tool', {
      pageId,
      toolName: 'react_get_component_by_uid',
      params: JSON.stringify({ uid: component.uid, includeHooks: true }),
    });
    const hookData = JSON.parse(firstText(hooks)) as { error?: string; hooks?: unknown };
    assert(!hookData.error, `React component inspection failed: ${hookData.error}`);
    assert(
      Array.isArray(hookData.hooks) && hookData.hooks.length > 0,
      'React hooks were not returned'
    );
    await writeFile(path.join(sandbox, 'react-hooks.json'), JSON.stringify(hookData, null, 2));
  } else {
    assert(
      !content(react).includes('react_get_component_tree'),
      'React bridge unexpectedly active'
    );
  }
  const stage = await connect('stagewright');
  const attached = await call(stage, 'electron_attach', { port: Number(port) });
  assert.equal(attached.structuredContent?.ok, true, 'Stagewright attach failed');
  const stageSnapshot = await call(stage, 'electron_snapshot', { format: 'text', maxEntries: 100 });
  assert.equal(stageSnapshot.structuredContent?.ok, true, 'Stagewright snapshot failed');
  await writeFile(
    path.join(sandbox, 'stagewright-snapshot.json'),
    JSON.stringify(stageSnapshot, null, 2)
  );
  const stageText = stageSnapshot.structuredContent?.snapshot_text;
  assert(typeof stageText === 'string', 'Stagewright returned no snapshot text');
  const stageButtons = [...stageText.matchAll(/^\[(\d+)\] button "([^"\n]+)"/gm)];
  const collapse = stageButtons.find((match) =>
    [...collapsePrefixes].some((prefix) => prefix && match[2].startsWith(prefix))
  );
  assert(collapse, 'Stagewright did not find the sidebar control');
  const sidebar = {
    function: '() => window.__agentTeamsDevStore.getState().sidebarCollapsed',
    format: 'json',
  };
  const beforeSidebar = content(await call(playwright, 'browser_evaluate', sidebar));
  const clicked = await call(stage, 'electron_click', { ref: Number(collapse[1]) });
  assert.equal(clicked.structuredContent?.ok, true, 'Stagewright sidebar click failed');
  let afterSidebar = beforeSidebar;
  for (let i = 0; i < 50 && afterSidebar === beforeSidebar; i++) {
    await delay(100);
    afterSidebar = content(await call(playwright, 'browser_evaluate', sidebar));
  }
  assert.notEqual(afterSidebar, beforeSidebar, 'Stagewright click did not change sidebar state');
  await call(stage, 'electron_detach');
  assertNoProductMcpServer();
  if (launcherSignal) await verifyLauncherInterrupt(port, launcherSignal);
  console.log(
    `PASS: Playwright click and Zustand, React bridge ${reactEnabled ? 'tree and hooks' : 'disabled'}, Stagewright click${launcherSignal ? `, launcher shutdown (${launcherSignal})` : ''} (port ${port}).`
  );
} finally {
  await cleanup();
}
assertNoProductMcpServer();
const sessionRoot = path.join(isolated.HOME, '.agent-teams', 'debug-sessions');
const sessionDirectories = await readdir(sessionRoot).catch((error: NodeJS.ErrnoException) => {
  if (error.code === 'ENOENT') return [];
  throw error;
});
for (const directory of sessionDirectories) {
  const remaining = await readdir(path.join(sessionRoot, directory));
  assert(!remaining.some((name) => name.endsWith('.json')), 'Owned CDP session was not removed');
}
