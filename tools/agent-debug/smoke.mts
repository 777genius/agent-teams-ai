#!/usr/bin/env node
// Owns a disposable desktop and its MCP clients. It never starts an agent team.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

if (process.platform === 'win32')
  throw new Error('This owned-process smoke currently requires macOS or Linux.');
if (
  process.argv.length > 3 ||
  (process.argv[2] && !['--no-react', '--interrupt-launcher'].includes(process.argv[2]))
)
  throw new Error('Only --no-react or --interrupt-launcher is supported.');
const reactEnabled = process.argv[2] !== '--no-react';
const interruptLauncher = process.argv[2] === '--interrupt-launcher';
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
  pnpm_config_verify_deps_before_run: 'false',
  CLAUDE_DEV_RUNTIME_DISABLE_GH: '1',
  CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH: runtime,
};
// Match the existing desktop E2E launcher on Linux CI, where Chromium's sandbox
// is unavailable. Regular developer launches keep their normal sandbox settings.
const noSandbox = process.platform === 'linux' && (process.env.CI || process.getuid?.() === 0);
const app = spawn(
  'pnpm',
  [reactEnabled ? 'dev:mcp:react' : 'dev:mcp', ...(noSandbox ? ['--noSandbox'] : [])],
  {
    cwd: root,
    env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }
);
let output = '';
let launchError: Error | undefined;
app.on('error', (error) => {
  launchError = error;
});
for (const stream of [app.stdout, app.stderr])
  stream.on('data', (chunk) => {
    output = (output + chunk).slice(-2_000_000);
  });
const clients: { client: Client; transport: StdioClientTransport }[] = [];
let cleanupPromise: Promise<void> | undefined;
function cleanup(): Promise<void> {
  return (cleanupPromise ??= (async () => {
    try {
      if (app.pid) {
        const group = -app.pid;
        const signalGroup = (signal: NodeJS.Signals | 0): boolean => {
          try {
            process.kill(group, signal);
            return true;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
            throw error;
          }
        };
        if (signalGroup('SIGTERM')) {
          for (let i = 0; i < 50 && signalGroup(0); i++) await delay(100);
          if (signalGroup(0)) {
            signalGroup('SIGKILL');
            for (let i = 0; i < 50 && signalGroup(0); i++) await delay(100);
            if (signalGroup(0)) throw new Error('Owned desktop process group did not exit');
          }
        }
      }
      for (const { client, transport } of clients.reverse()) {
        await client.close().catch(() => {});
        (transport.stderr as Readable | null)?.destroy();
      }
    } finally {
      app.stdout.destroy();
      app.stderr.destroy();
      await writeFile(path.join(sandbox, 'desktop.log'), output);
      console.log(`Disposable smoke artifacts: ${sandbox}`);
    }
  })());
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void cleanup().then(
      () => process.exit(signal === 'SIGINT' ? 130 : 143),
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
async function connect(
  kind: 'playwright' | 'chrome' | 'stagewright',
  port: string
): Promise<Client> {
  const client = new Client({ name: 'agent-teams-debug-smoke', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(root, 'tools/agent-debug/mcp.mts'), kind],
    env: { ...env, AGENT_TEAMS_DEBUG_PORT: port },
    stderr: 'pipe',
  });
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
async function verifyLauncherInterrupt(port: string): Promise<void> {
  const ps = spawnSync('ps', ['-axo', 'pid=,ppid=,pgid=,command='], { encoding: 'utf8' });
  assert.equal(ps.status, 0, 'Could not inspect the owned launcher');
  const processes = ps.stdout.split('\n').flatMap((line) => {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
    return match
      ? [
          {
            pid: Number(match[1]),
            parent: Number(match[2]),
            group: Number(match[3]),
            command: match[4],
          },
        ]
      : [];
  });
  const launchers = processes.filter(
    (item) =>
      item.group === app.pid &&
      /\bnode\s+\.?\/?tools\/agent-debug\/dev\.mts(?:\s|$)/.test(item.command)
  );
  assert.equal(launchers.length, 1, 'Could not uniquely identify the owned React launcher');
  const launcher = launchers[0];
  const wrapper = processes.find(
    (item) =>
      item.parent === launcher.pid &&
      item.group === item.pid &&
      item.command.includes('scripts/dev-with-runtime.mjs')
  );
  assert(wrapper, 'Could not identify the launcher-owned desktop process group');
  const groupExists = (): boolean => {
    const listing = spawnSync('ps', ['-axo', 'pgid=,stat='], { encoding: 'utf8' });
    assert.equal(listing.status, 0, 'Could not inspect the owned desktop process group');
    return listing.stdout.split('\n').some((line) => {
      const match = line.match(/^\s*(\d+)\s+(\S+)/);
      return match && Number(match[1]) === wrapper.pid && !match[2].startsWith('Z');
    });
  };
  try {
    process.kill(launcher.pid, 'SIGTERM');
    for (let i = 0; i < 100 && groupExists(); i++) await delay(100);
    assert(!groupExists(), 'The desktop survived a signal sent only to the launcher');
    const launcherAlive = (): boolean => {
      const status = spawnSync('ps', ['-p', String(launcher.pid), '-o', 'stat='], {
        encoding: 'utf8',
      });
      return status.status === 0 && !!status.stdout.trim() && !status.stdout.trim().startsWith('Z');
    };
    for (let i = 0; i < 100 && launcherAlive(); i++) await delay(100);
    assert(!launcherAlive(), 'The React launcher did not finish stopping');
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
  } finally {
    if (groupExists()) {
      try {
        process.kill(-wrapper.pid, 'SIGKILL');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
      }
    }
  }
}
try {
  const port = await waitForPort();
  const playwright = await connect('playwright', port);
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
  const button = [...snapshotText.matchAll(/button "([^"\n]+)" \[ref=(e\d+)\]/g)].find((match) =>
    labels.has(match[1])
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
  const chrome = await connect('chrome', port);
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
  const stage = await connect('stagewright', port);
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
  if (interruptLauncher) await verifyLauncherInterrupt(port);
  console.log(
    `PASS: Playwright click and Zustand, React bridge ${reactEnabled ? 'tree and hooks' : 'disabled'}, Stagewright click${interruptLauncher ? ', launcher shutdown' : ''} (port ${port}).`
  );
} finally {
  await cleanup();
}
