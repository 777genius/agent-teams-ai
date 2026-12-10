#!/usr/bin/env -S pnpm exec tsx
/**
 * Real Electron renderer -> preload -> main -> native team-files smoke.
 * Synthetic, disposable data only. No provider process or user project is used.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// @ts-expect-error The existing shared CDP transport has no TypeScript declaration.
import { CdpClient } from './comment-notification/cdp.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const keep = process.env.PROJECT_TEAM_E2E_KEEP === '1';
const logs: string[] = [];
let app: ChildProcess | undefined;
let debuggerPort: number | null = null;
let lastReconnectMs = 0;
let cdp: {
  evaluate(expression: string): Promise<unknown>;
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  screenshot(file: string): Promise<void>;
  close(): Promise<void>;
} | undefined;
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

type DiagnosticStage =
  | 'startup' | 'native-history' | 'attention-navigation' | 'ui-history' | 'alias-redirect'
  | 'definition-edit' | 'member-settings' | 'review-flow' | 'cross-team'
  | 'schedules' | 'launch-settings' | 'launch-settings:first-a' | 'launch-settings:second-b'
  | 'launch-settings:unset-b' | 'launch-settings:schedule-a' | 'launch-settings:provider-change-b'
  | 'http-create-launch' | 'mcp-board' | 'budget-enforcement';

const diagnosticOperations = [
  ['window.electronAPI.teams.launchTeam(', 'team-launch'],
  ['window.electronAPI.teams.getSavedRequest(', 'team-saved-request'],
  ['window.electronAPI.schedules.create(', 'schedule-create'],
  ['window.electronAPI.schedules.triggerNow(', 'schedule-trigger-now'],
  ['window.electronAPI.startup.getStatus(', 'startup-status'],
] as const;
type DiagnosticOperation = (typeof diagnosticOperations)[number][1] | 'renderer-evaluate';
let diagnosticStage: { label: DiagnosticStage; startedAtMs: number } = {
  label: 'startup', startedAtMs: Date.now(),
};
interface DiagnosticEvaluation {
  label: DiagnosticOperation; startedAtMs: number; finishedAtMs?: number;
  outcome: 'pending' | 'fulfilled' | 'rejected';
}
let lastEvaluation: DiagnosticEvaluation | null = null;

function noteStage(label: DiagnosticStage): void {
  diagnosticStage = { label, startedAtMs: Date.now() };
  lastEvaluation = null;
}

/** Record fixed labels only: never serialize renderer expressions or IPC arguments. */
function observeEvaluations(client: NonNullable<typeof cdp>): NonNullable<typeof cdp> {
  const evaluate = client.evaluate.bind(client);
  client.evaluate = async (expression: string) => {
    const operation: DiagnosticEvaluation = {
      label: diagnosticOperations.find(([prefix]) => expression.includes(prefix))?.[1]
        ?? 'renderer-evaluate',
      startedAtMs: Date.now(), outcome: 'pending',
    };
    lastEvaluation = operation;
    try {
      const result = await evaluate(expression);
      operation.outcome = 'fulfilled';
      return result;
    } catch (error) {
      operation.outcome = 'rejected';
      lastEvaluation = operation;
      throw error;
    } finally {
      operation.finishedAtMs = Date.now();
    }
  };
  return client;
}

function failureDiagnostics() {
  const now = Date.now();
  return {
    stage: diagnosticStage.label,
    stageElapsedMs: Math.max(0, now - diagnosticStage.startedAtMs),
    operation: lastEvaluation ? {
      label: lastEvaluation.label,
      outcome: lastEvaluation.outcome,
      elapsedMs: Math.max(0, (lastEvaluation.finishedAtMs ?? now) - lastEvaluation.startedAtMs),
    } : null,
  };
}

async function json(file: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(data, null, 2) + '\n');
}

async function fixture() {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'project-team-desktop-')));
  const claudeRoot = path.join(root, '.claude');
  const userData = path.join(root, 'user-data');
  const projectA = path.join(root, 'project-a');
  const projectB = path.join(root, 'project-b');
  const projectC = path.join(root, 'project-empty');
  const token = randomUUID().replaceAll('-', '').slice(0, 14);
  const logical = 'history-' + token;
  const nativeA = 'ptc-' + token + '-a';
  const nativeB = 'ptc-' + token + '-b';
  const screenshots = process.env.PROJECT_TEAM_E2E_ARTIFACT_DIR ?? path.join(root, 'screenshots');
  const audit = path.join(root, 'runtime-audit.ndjson');
  const runtimeScript = path.join(root, 'fixture-runtime-deny.cjs');
  const runtimeCommand = process.platform === 'win32'
    ? path.join(root, 'fixture-runtime-deny.cmd')
    : runtimeScript;
  const env = {
    AGENT_TEAMS_ELECTRON_CLAUDE_ROOT: claudeRoot,
    AGENT_TEAMS_ELECTRON_USER_DATA_DIR: userData,
    HOME: path.join(root, 'home'),
    CLAUDE_CONFIG_DIR: path.join(root, 'claude-config'),
    CLAUDE_MULTIMODEL_DATA_HOME: path.join(root, 'multimodel-data'),
    CLAUDE_MULTIMODEL_CACHE_HOME: path.join(root, 'multimodel-cache'),
    XDG_CONFIG_HOME: path.join(root, 'xdg-config'),
    XDG_DATA_HOME: path.join(root, 'xdg-data'),
    XDG_CACHE_HOME: path.join(root, 'xdg-cache'),
    XDG_STATE_HOME: path.join(root, 'xdg-state'),
    XDG_RUNTIME_DIR: path.join(root, 'xdg-runtime'),
  };
  await Promise.all([
    projectA, projectB, projectC, screenshots, ...Object.values(env),
    path.join(claudeRoot, 'projects'),
  ].map((dir) => mkdir(dir, { recursive: true })));
  await writeFile(path.join(projectA, 'README.md'), '# Disposable project A\n');
  await writeFile(path.join(projectB, 'README.md'), '# Disposable project B\n');
  const lockedRuntime = JSON.parse(
    await readFile(path.join(repoRoot, 'runtime.lock.json'), 'utf8')
  ) as { version: string };
  const node = await realpath(process.execPath);
  await writeFile(runtimeScript, [
    '#!' + node,
    "'use strict';",
    "const fs = require('node:fs');",
    'const args = process.argv.slice(2);',
    "if (args.length === 1 && args[0] === '--version') {",
    '  console.log(' + JSON.stringify(lockedRuntime.version) + '); process.exit(0);',
    '}',
    "if (args.length === 1 && args[0] === '--help') { console.log('Usage: synthetic'); process.exit(0); }",
    'fs.appendFileSync(' + JSON.stringify(audit) + ", JSON.stringify(args) + '\\n');",
    // The only thing answered: Windows' start-up cleanup of OpenCode hosts (nothing to clean).
    // Without it the app refuses every launch of the session there. All else is denied below.
    'const { answerStartupCleanup } = require(' + JSON.stringify(
      path.join(repoRoot, 'scripts', 'e2e', 'lib', 'opencodeStartupCleanupReply.cjs')) + ');',
    'const cleanupReply = answerStartupCleanup(args);',
    'if (cleanupReply) {',
    "  if (cleanupReply.outputPath) fs.writeFileSync(cleanupReply.outputPath, cleanupReply.line + '\\n');",
    "  process.stdout.write(cleanupReply.line + '\\n'); process.exit(0);",
    '}',
    "process.stderr.write('Disposable smoke denies all real agent execution\\n'); process.exit(77);",
  ].join('\n') + '\n');
  if (process.platform === 'win32') {
    await writeFile(runtimeCommand, '@echo off\r\n"' + node + '" "' + runtimeScript + '" %*\r\n');
  } else {
    await chmod(runtimeScript, 0o755);
  }
  await writeFile(audit, '');

  // This is the existing app-profile scope encoding. Never copy real profile
  // markers or credentials from the user's HOME into a test fixture.
  const profileScope = createHash('sha256')
    .update(JSON.stringify([userData, claudeRoot])).digest('hex');
  const owner = {
    schemaVersion: 1, profileScope, claimedAt: new Date().toISOString(), reason: 'create',
  };
  const joinedAt = Date.now() - 60_000;
  const members = (name: string) => [
    {
      name: 'lead', agentId: 'lead@' + name, agentType: 'team-lead',
      role: 'Lead', providerId: 'opencode', providerBackendId: 'opencode-cli',
      model: 'test-model', joinedAt, cwd: projectA,
    },
    {
      name: 'alice', agentId: 'alice@' + name, agentType: 'developer',
      role: 'Developer', providerId: 'opencode', providerBackendId: 'opencode-cli',
      model: 'test-model', joinedAt, cwd: projectA,
    },
  ];
  const rootTeams = path.join(claudeRoot, 'teams');
  const rootTasks = path.join(claudeRoot, 'tasks');
  const logicalDir = path.join(rootTeams, logical);
  // The HTTP control API is started by the HTTP section only, on a port of its own.
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const controlPort = (probe.address() as { port: number }).port;
  await new Promise((resolve) => probe.close(resolve));
  await json(path.join(claudeRoot, 'agent-teams-config.json'), {
    general: { appLocale: 'en', agentLanguage: 'en', theme: 'dark', defaultTab: 'teams' },
    httpServer: { enabled: false, port: controlPort },
  });
  await json(path.join(logicalDir, 'team.meta.json'), {
    version: 1, createdAt: joinedAt, cwd: projectA, displayName: 'History fixture',
    projectContextMode: 'per_project', prompt: 'Disposable fixture only. Do not run providers.',
  });
  await json(path.join(logicalDir, 'members.meta.json'), {
    version: 1, members: members(logical),
  });
  await json(path.join(logicalDir, '.agent-teams-owner.json'), owner);
  await mkdir(path.join(rootTasks, logical), { recursive: true });
  const contexts: {
    id: string; projectKey: string; projectPath: string;
    executionTeamName: string; state: 'ready';
  }[] = [];
  for (const [alias, cwd, subject, message] of [
    [nativeA, projectA, 'PROJECT_A_TASK_ONLY', 'PROJECT_A_CHAT_ONLY'],
    [nativeB, projectB, 'PROJECT_B_TASK_ONLY', 'PROJECT_B_CHAT_ONLY'],
  ]) {
    const teamDir = path.join(rootTeams, alias);
    const ownMembers = members(alias).map((item) => ({ ...item, cwd }));
    await json(path.join(teamDir, 'config.json'), {
      name: alias, createdAt: joinedAt, description: 'Disposable project context',
      leadAgentId: 'lead@' + alias, members: ownMembers, projectPath: cwd,
      projectPathHistory: [cwd], leadSessionId: 'lead-' + alias,
    });
    await json(path.join(teamDir, 'team.meta.json'), {
      version: 1, cwd, createdAt: joinedAt, projectContextMode: 'shared',
    });
    await json(path.join(teamDir, 'members.meta.json'), { version: 1, members: ownMembers });
    await json(path.join(teamDir, '.agent-teams-owner.json'), owner);
    await json(path.join(teamDir, 'inboxes', 'user.json'), [{
      from: 'alice', to: 'user', text: message, timestamp: new Date().toISOString(),
      read: false, messageId: randomUUID(), source: 'inbox',
    }]);
    await json(path.join(rootTasks, alias, '1.json'), {
      id: '1', subject, description: 'Isolation sentinel', owner: 'alice',
      status: 'pending', createdAt: new Date().toISOString(), projectPath: cwd,
    });
    contexts.push({
      id: randomUUID(), projectKey: cwd, projectPath: cwd,
      executionTeamName: alias, state: 'ready',
    });
  }
  const indexPath = path.join(logicalDir, 'project-contexts.json');
  await json(indexPath, { version: 1, logicalTeamName: logical, contexts });
  // Ordinary (shared) teams for cross-team messages: one works in project A, one
  // in a project where the per-project team never ran.
  const partnerA = 'partner-' + token + '-a';
  const partnerC = 'partner-' + token + '-c';
  for (const [partner, cwd] of [[partnerA, projectA], [partnerC, projectC]]) {
    const teamDir = path.join(rootTeams, partner);
    const ownMembers = members(partner).map((item) => ({ ...item, cwd }));
    await json(path.join(teamDir, 'config.json'), {
      name: partner, createdAt: joinedAt, description: 'Disposable cross-team partner',
      leadAgentId: 'lead@' + partner, members: ownMembers, projectPath: cwd,
      projectPathHistory: [cwd],
    });
    await json(path.join(teamDir, 'team.meta.json'), {
      version: 1, cwd, createdAt: joinedAt, projectContextMode: 'shared',
    });
    await json(path.join(teamDir, 'members.meta.json'), { version: 1, members: ownMembers });
    await json(path.join(teamDir, '.agent-teams-owner.json'), owner);
    await mkdir(path.join(teamDir, 'inboxes'), { recursive: true });
    await mkdir(path.join(rootTasks, partner), { recursive: true });
  }
  // Seed a single completed usage record in the disposable app ledger, under
  // the physical project alias. The app must attribute it to the logical team.
  const usageTime = new Date().toISOString();
  await json(path.join(userData, 'data', 'token-usage', 'ledger.json'), {
    schemaVersion: 1,
    runs: {
      'budget-fixture-run': {
        appRunId: 'budget-fixture-run', runtimeKind: 'codex', teamName: nativeA,
        startedAt: usageTime, endedAt: usageTime, status: 'completed',
        source: 'manual_import', sources: [],
      },
    },
    events: {
      'budget-fixture-event': {
        id: 'budget-fixture-event', appRunId: 'budget-fixture-run', runtimeKind: 'codex',
        tokens: { totalTokens: 100, inputTokens: 100 },
        cost: {}, usageSourceKind: 'log_parsed', occurredAt: usageTime, createdAt: usageTime,
      },
    },
    sourceStates: {},
  });
  return {
    root, env, claudeRoot, rootTeams, indexPath, logical,
    nativeA, nativeB, projectA, projectB, projectC, partnerA, partnerC,
    screenshots, audit, runtimeCommand,
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

async function start(f: Fixture): Promise<void> {
  // CI Chromium's SUID helper is not configured setuid/root. Disable the
  // sandbox ONLY for this disposable Electron smoke, never in production.
  // Windows pnpm resolves to pnpm.cmd on Node 22+, requiring cmd.exe.
  app = spawn('pnpm', ['dev:mcp'], {
    cwd: repoRoot, detached: process.platform !== 'win32',
    shell: process.platform === 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env, ...f.env,
      NODE_BINARY: await realpath(process.execPath),
      CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH: f.runtimeCommand,
      CLAUDE_TERMINAL_DAEMON_BINARY: f.runtimeCommand,
      AGENT_TEAMS_MCP_HTTP: '0',
      AGENT_TEAMS_DISABLE_SOURCEMAPS: '1',
      ELECTRON_DISABLE_SANDBOX: '1',
      pnpm_config_verify_deps_before_run: 'false',
    },
  });
  app.on('error', (error) => logs.push('launcher error: ' + String(error)));
  for (const stream of [app.stdout, app.stderr]) {
    stream?.on('data', (chunk: Buffer) => {
      logs.push(chunk.toString());
      if (logs.length > 300) logs.shift();
    });
  }
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (app.exitCode !== null) throw new Error('Owned Electron exited: ' + app.exitCode);
    const match = logs.join('').match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\/devtools\/browser\//);
    if (match) {
      try {
        const targets = await fetch('http://127.0.0.1:' + match[1] + '/json/list')
          .then((r) => r.json()) as {
            type: string; url: string; webSocketDebuggerUrl: string;
          }[];
        const renderer = targets.find(
          (target) => target.type === 'page' && target.url.startsWith('http://localhost:')
        );
        if (renderer) {
          debuggerPort = Number(match[1]);
          cdp = observeEvaluations(await CdpClient.connect(renderer.webSocketDebuggerUrl));
          return;
        }
      } catch {
        // Dev server and renderer are not ready yet.
      }
    }
    await pause(120);
  }
  throw new Error('Owned Electron renderer did not appear');
}

/** Electron can replace the inspected DevTools target on renderer reload (macOS).
 * Reconnect to the same disposable application's active renderer, never to
 * another process or an arbitrary page. */
async function reconnectRenderer(): Promise<boolean> {
  if (debuggerPort === null) return false;
  const targets = await fetch('http://127.0.0.1:' + debuggerPort + '/json/list')
    .then((response) => response.json()) as {
      type: string; url: string; webSocketDebuggerUrl: string;
    }[];
  const renderer = targets.find(
    (target) => target.type === 'page' && target.url.startsWith('http://localhost:')
  );
  if (!renderer) return false;
  const next = observeEvaluations(await CdpClient.connect(renderer.webSocketDebuggerUrl));
  const old = cdp;
  cdp = next;
  if (old && old !== next) void old.close().catch(() => undefined);
  return true;
}

function visibleTask(alias: string, task: string): string {
  const selector = JSON.stringify('[data-team-name="' + alias + '"]');
  // Team tabs remain mounted. The grid also mounts actual cards with opacity-0
  // behind a temporary skeleton overlay. Neither hidden tabs nor invisible
  // task text prove that the user can see a project-specific Kanban card.
  return 'Array.from(document.querySelectorAll(' + selector + ')).some(' +
    'pane => pane.getClientRects().length > 0 && ' +
    'Array.from(pane.querySelectorAll(".kanban-task-card")).some(card => ' +
    'card.getClientRects().length > 0 && !card.closest(".opacity-0") && ' +
    'getComputedStyle(card).visibility !== "hidden" && ' +
    'card.textContent?.includes(' + JSON.stringify(task) + ')))';
}

function hasVisibleTeam(alias: string): string {
  return 'Array.from(document.querySelectorAll(' +
    JSON.stringify('[data-team-name="' + alias + '"]') +
    ')).some(node => node.getClientRects().length > 0)';
}

async function waitFor(expression: string, label: string, timeoutMs = 45_000) {
  assert(cdp);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await cdp.evaluate('(async () => Boolean(await (' + expression + ')))()')) return;
    } catch (error) {
      const message = String(error);
      const lostTarget = /inspected target navigated or closed|CDP connection closed|target closed|WebSocket is not open/i.test(message);
      const transientContext = /execution context was destroyed|cannot find (?:default )?execution context|cannot find context with specified id/i.test(message);
      if (!lostTarget && !transientContext) throw error;
      if (lostTarget && Date.now() - lastReconnectMs > 500) {
        lastReconnectMs = Date.now();
        await reconnectRenderer().catch(() => false);
      }
    }
    await pause(75);
  }
  throw new Error('Timed out: ' + label);
}

async function selectProject(f: Fixture, id: 'project-a' | 'project-b' | 'project-empty') {
  assert(cdp);
  const projects = [
    { id: 'project-a', name: 'A', path: f.projectA, sessions: [], createdAt: 1 },
    { id: 'project-b', name: 'B', path: f.projectB, sessions: [], createdAt: 1 },
    { id: 'project-empty', name: 'Empty', path: f.projectC, sessions: [], createdAt: 1 },
  ];
  // The renderer may reload between startup and navigation on CI. Poll
  // the actual state change until the live dev-store bridge is available.
  await waitFor('(() => { const store = window.__agentTeamsDevStore;' +
    'if (!store || typeof store.setState !== "function") return false;' +
    'store.setState(' + JSON.stringify({
      projects, selectedRepositoryId: null, selectedWorktreeId: null,
      selectedProjectId: id, activeProjectId: id,
    }) + '); return true; })()', 'select project ' + id, 60_000);
}

interface NativeState {
  teamNames: string[];
  a: { state: string; executionTeamName?: string };
  b: { state: string; executionTeamName?: string };
  empty: { state: string };
  taskA: string[]; taskB: string[]; messagesA: string[]; messagesB: string[];
}

async function readNativeState(f: Fixture): Promise<NativeState> {
  assert(cdp);
  const input = JSON.stringify(f);
  return await cdp.evaluate('(async () => { const f = ' + input + ';' +
    'const teams = await window.electronAPI.teams.list();' +
    'const a = await window.electronAPI.teams.getProjectContextView(f.logical, f.projectA);' +
    'const b = await window.electronAPI.teams.getProjectContextView(f.logical, f.projectB);' +
    'const empty = await window.electronAPI.teams.getProjectContextView(f.logical, f.projectC);' +
    'const aa = await window.electronAPI.teams.getData(f.nativeA);' +
    'const bb = await window.electronAPI.teams.getData(f.nativeB);' +
    'const ma = await window.electronAPI.teams.getMessagesPage(f.nativeA, { limit: 100 });' +
    'const mb = await window.electronAPI.teams.getMessagesPage(f.nativeB, { limit: 100 });' +
    'return {' +
      'teamNames: teams.map(x => x.teamName),' +
      'a, b, empty,' +
      'taskA: aa.tasks.map(t => t.subject), taskB: bb.tasks.map(t => t.subject),' +
      'messagesA: ma.messages.map(m => m.text), messagesB: mb.messages.map(m => m.text)' +
    '}; })()') as NativeState;
}

/**
 * Isolation is asserted on EVERY read and fails at once: another project's data must never be
 * seen, not even once. What is only a read of the project's own data (a view or a feed that is
 * still warming up and answers empty) is read again until it is complete, for up to 30 s; the
 * failure then says exactly what the last read returned.
 */
async function verifyNative(f: Fixture) {
  const deadline = Date.now() + 30_000;
  let state = await readNativeState(f);
  for (let reads = 1; ; reads += 1) {
    const shown = () => JSON.stringify(state);
    assert(!state.teamNames.includes(f.nativeA) && !state.teamNames.includes(f.nativeB),
      'Verified owned aliases leaked into visible team list: ' + shown());
    assert(!state.taskA.includes('PROJECT_B_TASK_ONLY') && !state.taskB.includes('PROJECT_A_TASK_ONLY'),
      'A task of another project is visible: ' + shown());
    assert(!state.messagesA.includes('PROJECT_B_CHAT_ONLY') && !state.messagesB.includes('PROJECT_A_CHAT_ONLY'),
      'A chat message of another project is visible: ' + shown());
    const missing: string[] = [];
    if (!state.teamNames.includes(f.logical)) missing.push('logical team in the team list');
    if (state.a.state !== 'ready' || state.a.executionTeamName !== f.nativeA) missing.push('project A view');
    if (state.b.state !== 'ready' || state.b.executionTeamName !== f.nativeB) missing.push('project B view');
    if (state.empty.state !== 'empty') missing.push('empty project view');
    if (!state.taskA.includes('PROJECT_A_TASK_ONLY')) missing.push('task of project A');
    if (!state.taskB.includes('PROJECT_B_TASK_ONLY')) missing.push('task of project B');
    if (!state.messagesA.includes('PROJECT_A_CHAT_ONLY')) missing.push('chat message of project A');
    if (!state.messagesB.includes('PROJECT_B_CHAT_ONLY')) missing.push('chat message of project B');
    if (missing.length === 0) return;
    assert(Date.now() < deadline,
      'Own data of the native projects is still missing after ' + reads + ' reads over 30 s (' +
      missing.join(', ') + '): ' + shown());
    await pause(1_000);
    state = await readNativeState(f);
  }
}

/** Attention must target the owned execution history, not just the logical tab.
 * Both fixtures have an Alice, so a participant-only assertion is insufficient.
 */
async function verifyAttentionProjectNavigation(f: Fixture) {
  assert(cdp);
  await selectProject(f, 'project-a');
  await cdp.evaluate('(() => { const s = window.__agentTeamsDevStore.getState();' +
    's.setMessagesPanelMode("sidebar"); s.openDashboard(); })()');

  const targets = [
    { alias: f.nativeB, other: f.nativeA, project: f.projectB, projectId: 'project-b', marker: 'PROJECT_B_CHAT_ONLY' },
    { alias: f.nativeA, other: f.nativeB, project: f.projectA, projectId: 'project-a', marker: 'PROJECT_A_CHAT_ONLY' },
  ];
  await waitFor('(async () => { const snapshot = await window.electronAPI.getUserAttentionSnapshot();' +
    'return ' + JSON.stringify(targets) + '.every(target => snapshot.teams.some(team =>' +
    'team.teamName === target.alias && team.logicalTeamName === ' + JSON.stringify(f.logical) +
    ' && team.projectPath === target.project && team.messages.some(message => message.text === target.marker))); })()',
    'Attention snapshot preserves both verified execution histories');

  const visiblePanel = 'Array.from(document.querySelectorAll("[data-testid=user-attention-inbox]"))' +
    '.find(panel => panel.getClientRects().length > 0 && getComputedStyle(panel).visibility !== "hidden")';
  const rowFor = (marker: string) =>
    'Array.from(panel.querySelectorAll("button")).find(row => row.textContent.includes(' +
    JSON.stringify(marker) + '))';
  await waitFor('(() => { const panel = ' + visiblePanel + '; return !!panel && !!' +
    rowFor(targets[0].marker) + ' && !!' + rowFor(targets[1].marker) + '; })()',
    'both project-specific Attention conversations');

  for (const target of targets) {
    await waitFor('(() => { const panel = ' + visiblePanel + '; if (!panel) return false;' +
      'const row = ' + rowFor(target.marker) + '; if (!row) return false; row.click(); return true; })()',
      'open Attention conversation in ' + target.projectId);
    await waitFor('(() => { const s = window.__agentTeamsDevStore.getState();' +
      'const tab = s.getAllPaneTabs().find(t => t.id === s.activeTabId);' +
      'return tab?.type === "team" && tab.teamName === ' + JSON.stringify(f.logical) +
      ' && s.selectedProjectId === ' + JSON.stringify(target.projectId) + '; })()',
      'Attention selects the logical tab and exact project');
    await waitFor(hasVisibleTeam(target.alias), 'Attention selects the owned execution team');
    assert.equal(await cdp.evaluate(hasVisibleTeam(target.other)), false,
      'Attention opened the other project history');
    const readSidebarState = '(async () => { const ui = await import("/components/team/sidebar/teamSidebarUiState.ts");' +
      'const s = window.__agentTeamsDevStore.getState();' +
      'const chat = ui.getTeamMessagesSidebarUiState(JSON.stringify([s.activeContextId, ' +
      JSON.stringify(target.alias) + ']));' +
      'return { conversationSurface: chat.conversationSurface, conversationScope: chat.conversationScope,' +
      ' messagesCollapsed: chat.messagesCollapsed, messagesSearchQuery: chat.messagesSearchQuery }; })()';
    try {
      await waitFor('(async () => { const chat = await (' + readSidebarState + ');' +
        'return chat.conversationSurface === "thread" && chat.conversationScope.kind === "direct"' +
        ' && chat.conversationScope.participant === "alice" && !chat.messagesCollapsed; })()',
        'Attention opens the exact Messenger thread on the physical alias');
    } catch (error) {
      const actual = await cdp.evaluate(readSidebarState);
      throw new Error(String(error) + '; sidebar=' + JSON.stringify(actual) + '; project=' + target.projectId);
    }
    await waitFor('document.body.innerText.includes(' + JSON.stringify(target.marker) + ')',
      'visible native message in the selected project');
    await cdp.screenshot(path.join(f.screenshots, 'attention-' + target.projectId + '.png'));
    await cdp.evaluate('window.__agentTeamsDevStore.getState().openDashboard()');
  }
}

async function verifyUi(f: Fixture) {
  assert(cdp);
  await selectProject(f, 'project-a');
  await waitFor('(() => { const store = window.__agentTeamsDevStore;' +
    'if (!store?.getState) return false; const s = store.getState();' +
    'if (!s.openTeamTab || !s.setMessagesPanelMode) return false;' +
    's.openTeamTab(' + JSON.stringify(f.logical) + ', ' + JSON.stringify(f.projectA) +
    '); s.setMessagesPanelMode("sidebar"); return true; })()', 'open project team tab', 60_000);

  await waitFor(visibleTask(f.nativeA, 'PROJECT_A_TASK_ONLY'), 'A task through UI');
  const friendlyHeading = await cdp.evaluate('(() => document.querySelector(' +
    JSON.stringify('[data-team-name="' + f.nativeA + '"] h2') +
    ')?.textContent?.trim() === "History fixture")()');
  assert.equal(friendlyHeading, true, 'Project runtime alias leaked as the visible team title');
  assert.equal(await cdp.evaluate(hasVisibleTeam(f.nativeB)), false);
  await cdp.screenshot(path.join(f.screenshots, 'history-a.png'));

  await selectProject(f, 'project-b');
  await waitFor(visibleTask(f.nativeB, 'PROJECT_B_TASK_ONLY'), 'B task through UI');
  assert.equal(await cdp.evaluate(hasVisibleTeam(f.nativeA)), false);
  await cdp.screenshot(path.join(f.screenshots, 'history-b.png'));

  await selectProject(f, 'project-a');
  await waitFor(visibleTask(f.nativeA, 'PROJECT_A_TASK_ONLY'), 'restored A task through UI');

  try {
    await cdp.send('Page.reload');
  } catch (error) {
    // macOS may replace the inspected renderer target as Page.reload executes.
    // The following waitFor() reconnects to the new target before asserting UI.
    if (!/inspected target navigated or closed|CDP connection closed|target closed/i.test(String(error))) {
      throw error;
    }
  }
  await waitFor('window.electronAPI?.teams && window.__agentTeamsDevStore', 'renderer after reload', 60_000);
  await waitFor('(async () => Boolean((await window.electronAPI.startup.getStatus()).ready))()', 'app after reload', 60_000);
  await selectProject(f, 'project-a');
  await cdp.evaluate('(() => window.__agentTeamsDevStore.getState().openTeamTab(' +
    JSON.stringify(f.logical) + ', ' + JSON.stringify(f.projectA) + '))()');
  await waitFor(visibleTask(f.nativeA, 'PROJECT_A_TASK_ONLY'), 'A history after reload');
  await verifyNative(f);
  await cdp.screenshot(path.join(f.screenshots, 'history-after-reload.png'));
}

async function verifyAliasRedirect(f: Fixture) {
  assert(cdp);
  const view = await cdp.evaluate('(async () => {' +
    'const f = ' + JSON.stringify(f) + ';' +
    'return window.electronAPI.teams.getProjectContextView(f.nativeA, f.projectA);' +
    '})()') as { mode: string; state: string; logicalTeamName?: string; projectPath?: string };
  assert.deepEqual(view, {
    mode: 'per_project', state: 'redirect',
    logicalTeamName: f.logical, projectPath: f.projectA,
  }, 'A verified project alias must resolve to its logical team and project');

  // Open via the original physical task identity, as global task deep links do,
  // while another project is selected: it must land on the logical team tab.
  await selectProject(f, 'project-b');
  await cdp.evaluate('(() => window.__agentTeamsDevStore.getState().openTeamTab(' +
    JSON.stringify(f.nativeA) + '))()');
  await waitFor('(() => { const s = window.__agentTeamsDevStore.getState();' +
    'const tab = s.getAllPaneTabs().find((t) => t.id === s.activeTabId);' +
    'return tab?.teamName === ' + JSON.stringify(f.logical) + '; })()',
    'alias deep link redirected to the logical team tab');
  await waitFor(visibleTask(f.nativeA, 'PROJECT_A_TASK_ONLY'),
    'project A task after the alias redirect');
  assert.equal(await cdp.evaluate(hasVisibleTeam(f.nativeB)), false,
    'Project B leaked into the redirected project A history');
  await cdp.screenshot(path.join(f.screenshots, 'history-alias-redirect.png'));
}


async function readJsonFile<T = Record<string, unknown>>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, 'utf8')) as T;
}

async function waitForJson<T = Record<string, unknown>>(
  file: string,
  predicate: (value: T) => boolean,
  label: string,
  timeoutMs = 30_000
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: T | null = null;
  while (Date.now() < deadline) {
    try {
      last = await readJsonFile<T>(file);
      if (predicate(last)) return last;
    } catch {
      // The file is being replaced atomically; read again.
    }
    await pause(100);
  }
  throw new Error('Timed out: ' + label + ' (last: ' + JSON.stringify(last)?.slice(0, 400) + ')');
}

async function ipcOutcome(
  expression: string
): Promise<{ ok: boolean; error?: string; value?: Record<string, unknown> }> {
  assert(cdp);
  return await cdp.evaluate('(async () => { try { const value = await (' + expression + ');' +
    ' return { ok: true, value: value && typeof value === "object" ? value : undefined }; }' +
    ' catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) }; } })()') as {
    ok: boolean; error?: string; value?: Record<string, unknown>;
  };
}

/**
 * The app's own sign-in check of the runtime (CLI installer status and provider status, run at
 * start-up and whenever a status panel refreshes): it reads the state and starts nothing. When it
 * runs is timing-dependent (earlier on Windows), so every audit of the denying runtime allows it.
 */
const isAuthStatusQuery = (args: string[]): boolean => args[0] === 'auth' && args[1] === 'status';

/**
 * A scheduled run on a runtime that denies agents ends only after the dispatcher has waited for
 * the agent to become ready (45 checks, 2 s apart: 90 s and a little more, longer on slow CI
 * runners). Every wait for the final status of such a run must be longer than that.
 */
const SCHEDULED_RUN_SETTLE_MS = 180_000;

async function clickSelector(selector: string, label: string) {
  assert(cdp);
  await waitFor('(() => { const el = document.querySelector(' + JSON.stringify(selector) + ');' +
    'return Boolean(el) && !el.disabled; })()', label);
  await cdp.evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
}

async function setField(selector: string, value: string) {
  assert(cdp);
  await waitFor('Boolean(document.querySelector(' + JSON.stringify(selector) + '))',
    'field ' + selector);
  await cdp.evaluate('(() => { const el = document.querySelector(' + JSON.stringify(selector) + ');' +
    'const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;' +
    'Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ' + JSON.stringify(value) + ');' +
    'el.dispatchEvent(new Event("input", { bubbles: true })); return true; })()');
}

async function clickDialogSave() {
  assert(cdp);
  const save = '(() => Array.from(document.querySelectorAll("[role=dialog] button"))' +
    '.find((b) => b.textContent?.trim() === "Save"))()';
  await waitFor('(() => { const b = ' + save + '; return Boolean(b) && !b.disabled; })()',
    'Save button enabled');
  await cdp.evaluate('(() => { const b = ' + save + '; b.click(); return true; })()');
}

async function openEditDialog(f: Fixture) {
  assert(cdp);
  await selectProject(f, 'project-a');
  await cdp.evaluate('(() => window.__agentTeamsDevStore.getState().openTeamTab(' +
    JSON.stringify(f.logical) + ', ' + JSON.stringify(f.projectA) + '))()');
  await waitFor(visibleTask(f.nativeA, 'PROJECT_A_TASK_ONLY'), 'project A open for editing');
  await clickSelector('button[aria-label="Edit team"]', 'the Edit team pencil of a per-project team');
  await waitFor('Boolean(document.querySelector("#edit-team-name"))', 'Edit team dialog');
}

/**
 * A per-project team is one team: the real Edit Team dialog edits its logical
 * definition (the single source of truth); the project copies are refreshed
 * from it and their tasks, inboxes and history stay untouched; editing is
 * refused while a project context is not stopped; a project copy is never
 * edited directly.
 */
async function verifyDefinitionEdit(f: Fixture) {
  assert(cdp);
  const logicalDir = path.join(f.rootTeams, f.logical);
  const aliasFile = (alias: string, name: string) => path.join(f.rootTeams, alias, name);
  const history = async () => JSON.stringify([
    await readJsonFile(path.join(f.claudeRoot, 'tasks', f.nativeA, '1.json')),
    await readJsonFile(path.join(f.claudeRoot, 'tasks', f.nativeB, '1.json')),
    await readJsonFile(aliasFile(f.nativeA, path.join('inboxes', 'user.json'))),
    await readJsonFile(aliasFile(f.nativeB, path.join('inboxes', 'user.json'))),
  ]);
  const historyBefore = await history();
  const indexBefore = await readFile(f.indexPath, 'utf8');
  const activeNames = (file: { members?: { name: string; removedAt?: number }[] }) =>
    (file.members ?? []).filter((member) => !member.removedAt).map((member) => member.name);

  // 1. The same editor as before, opened from the per-project team screen.
  await openEditDialog(f);
  assert.equal(await cdp.evaluate('document.querySelector("#edit-team-name").value'),
    'History fixture', 'The dialog must show the saved team definition');
  await cdp.screenshot(path.join(f.screenshots, 'edit-dialog.png'));
  await setField('#edit-team-name', 'History fixture edited');
  await setField('#edit-team-description', 'Edited through the real dialog');
  await clickSelector('[role=dialog] button[title="orange"]', 'orange color choice');
  // Saved lead instructions are part of the same definition and the same dialog.
  const leadPrompt = 'Lead instructions edited through the real dialog';
  await waitFor('Boolean(document.querySelector("#edit-team-lead-prompt"))',
    'lead instructions field in the dialog of a per-project team');
  await setField('#edit-team-lead-prompt', leadPrompt);
  await cdp.screenshot(path.join(f.screenshots, 'edit-dialog-lead-prompt.png'));
  await clickDialogSave();
  await waitFor('!document.querySelector("#edit-team-name")', 'Edit team dialog closed after save');

  const logicalMeta = await waitForJson<Record<string, unknown>>(
    path.join(logicalDir, 'team.meta.json'),
    (meta) => meta.displayName === 'History fixture edited' && meta.prompt === leadPrompt,
    'logical team metadata and lead instructions saved'
  );
  assert.equal(logicalMeta.description, 'Edited through the real dialog');
  assert.equal(logicalMeta.prompt, leadPrompt);
  assert.equal(logicalMeta.color, 'orange');
  assert.equal(logicalMeta.projectContextMode, 'per_project');
  const logicalConfigExists = await readFile(path.join(logicalDir, 'config.json'), 'utf8')
    .then(() => true, () => false);
  assert.equal(logicalConfigExists, false,
    'The logical definition must stay config-less (no second source of truth)');
  // The stopped project copies are projections of it.
  for (const alias of [f.nativeA, f.nativeB]) {
    await waitForJson<Record<string, unknown>>(
      aliasFile(alias, 'config.json'),
      (config) => config.description === 'Edited through the real dialog' && config.color === 'orange' &&
        config.name === 'History fixture edited',
      'project copy ' + alias + ' shows the edited name, description and color'
    );
    // The lead instructions are projected into the stopped copy's saved launch settings,
    // never into its config.json.
    await waitForJson<Record<string, unknown>>(
      aliasFile(alias, 'team.meta.json'),
      (meta) => meta.prompt === leadPrompt,
      'project copy ' + alias + ' carries the edited lead instructions'
    );
    assert.equal(
      (await readJsonFile<Record<string, unknown>>(aliasFile(alias, 'config.json'))).prompt,
      undefined,
      'Lead instructions must not leak into config.json of ' + alias
    );
  }
  // Reopening the dialog shows the saved instructions from the definition.
  await openEditDialog(f);
  assert.equal(await cdp.evaluate('document.querySelector("#edit-team-lead-prompt").value'), leadPrompt,
    'The dialog must show the saved lead instructions after reopening');
  await cdp.evaluate('(() => Array.from(document.querySelectorAll("[role=dialog] button"))' +
    '.find((b) => b.textContent?.trim() === "Cancel")?.click())()');
  await waitFor('!document.querySelector("#edit-team-name")', 'dialog closed after the check');
  await waitFor('document.querySelector(' + JSON.stringify('[data-team-name="' + f.nativeA + '"] h2') +
    ')?.textContent?.trim() === "History fixture edited"', 'edited team name visible on the screen');
  await cdp.screenshot(path.join(f.screenshots, 'edit-after-metadata.png'));

  // 2. Roster: add a teammate through the real Add member dialog of the team screen, see it
  // in the logical definition and in every project copy.
  await selectProject(f, 'project-a');
  await cdp.evaluate('(() => window.__agentTeamsDevStore.getState().openTeamTab(' +
    JSON.stringify(f.logical) + ', ' + JSON.stringify(f.projectA) + '))()');
  await waitFor(visibleTask(f.nativeA, 'PROJECT_A_TASK_ONLY'), 'project A open for adding a member');
  await clickSelector('button[aria-label="Add"]', 'Add member button of a per-project team');
  await setField('[role=dialog] input[placeholder="member-name"]', 'carol');
  const dialogText = await cdp.evaluate('document.querySelector("[role=dialog]").innerText') as string;
  assert(dialogText.includes('History fixture edited') && !dialogText.includes('ptc-'),
    'The Add member dialog must name the team, not its project copy: ' + dialogText.slice(0, 200));
  await cdp.screenshot(path.join(f.screenshots, 'add-member-dialog.png'));
  const addSubmit = '(() => Array.from(document.querySelectorAll("[role=dialog] button"))' +
    '.find((b) => b.textContent?.trim() === "Add member"))()';
  await waitFor('(() => { const b = ' + addSubmit + '; return Boolean(b) && !b.disabled; })()', 'Add member enabled');
  await cdp.evaluate('(() => { ' + 'const b = ' + addSubmit + '; b.click(); return true; })()');
  await waitFor('!document.querySelector("[role=dialog] input[placeholder=\'member-name\']")',
    'Add member dialog closed after save');
  const logicalMembers = await waitForJson<{ members: { name: string; removedAt?: number }[] }>(
    path.join(logicalDir, 'members.meta.json'),
    (file) => activeNames(file).includes('carol'),
    'carol in the logical roster'
  );
  assert(activeNames(logicalMembers).includes('alice'));
  for (const alias of [f.nativeA, f.nativeB]) {
    await waitForJson<{ members: { name: string; removedAt?: number }[] }>(
      aliasFile(alias, 'members.meta.json'),
      (file) => activeNames(file).includes('carol') && activeNames(file).includes('alice'),
      'carol projected into ' + alias
    );
  }

  // 3. Roster through the dialog: it lists the saved definition, the trash button removes carol.
  await openEditDialog(f);
  await clickSelector('[role=dialog] button[aria-label="Remove carol"]', 'remove carol in the dialog');
  await clickDialogSave();
  await waitFor('!document.querySelector("#edit-team-name")', 'Edit team dialog closed after roster save');
  await waitForJson<{ members: { name: string; removedAt?: number }[] }>(
    path.join(logicalDir, 'members.meta.json'),
    (file) => !activeNames(file).includes('carol') && activeNames(file).includes('alice'),
    'carol removed from the logical roster'
  );
  for (const alias of [f.nativeA, f.nativeB]) {
    await waitForJson<{ members: { name: string; removedAt?: number }[] }>(
      aliasFile(alias, 'members.meta.json'),
      (file) => !activeNames(file).includes('carol') && activeNames(file).includes('alice'),
      'carol removal projected into ' + alias
    );
  }
  await cdp.screenshot(path.join(f.screenshots, 'edit-after-roster.png'));

  // 3b. A project without history shows the placeholder screen; the team is still editable there.
  await selectProject(f, 'project-empty');
  await cdp.evaluate('(() => window.__agentTeamsDevStore.getState().openTeamTab(' +
    JSON.stringify(f.logical) + ', ' + JSON.stringify(f.projectC) + '))()');
  await waitFor('document.body.innerText.includes("Not launched in this project yet")',
    'placeholder screen of a project without history');
  const editButton = '(() => Array.from(document.querySelectorAll("button"))' +
    '.find((b) => b.textContent?.trim() === "Edit team"))()';
  await waitFor('Boolean(' + editButton + ')', 'Edit team on the placeholder screen');
  await cdp.evaluate('(() => { const b = ' + editButton + '; b.click(); return true; })()');
  await waitFor('Boolean(document.querySelector("#edit-team-name"))', 'Edit team dialog from the placeholder');
  assert.equal(await cdp.evaluate('document.querySelector("#edit-team-name").value'),
    'History fixture edited', 'The placeholder editor must show the same saved definition');
  await cdp.screenshot(path.join(f.screenshots, 'edit-from-empty-project.png'));
  await cdp.evaluate('(() => Array.from(document.querySelectorAll("[role=dialog] button"))' +
    '.find((b) => b.textContent?.trim() === "Cancel")?.click())()');
  await waitFor('!document.querySelector("#edit-team-name")', 'placeholder editor closed');

  // 4. History is never touched by editing.
  assert.equal(await history(), historyBefore, 'Editing the team mutated project tasks or inboxes');
  assert.equal(await readFile(f.indexPath, 'utf8'), indexBefore,
    'Editing the team mutated the durable context mapping');

  // 5. A project copy is a projection: refused, nothing written.
  const direct = await ipcOutcome('window.electronAPI.teams.updateConfig(' + JSON.stringify(f.nativeA) +
    ', { description: "direct edit" })');
  assert(!direct.ok && /project copy/i.test(direct.error ?? ''),
    'Direct edit of a project copy must be refused: ' + JSON.stringify(direct));
  assert.notEqual((await readJsonFile<Record<string, unknown>>(aliasFile(f.nativeA, 'config.json'))).description,
    'direct edit');

  // 6. Gate: a project that is not stopped/reconciled blocks every edit; nothing is written.
  const blockedContext = {
    id: randomUUID(), projectKey: f.projectC, projectPath: f.projectC,
    executionTeamName: f.nativeA.replace(/-a$/, '-c'), state: 'reserved',
  };
  const index = JSON.parse(indexBefore) as { contexts: unknown[] };
  await writeFile(f.indexPath, JSON.stringify({ ...index, contexts: [...index.contexts, blockedContext] }, null, 2));
  try {
    const blocked = await ipcOutcome('window.electronAPI.teams.updateConfig(' + JSON.stringify(f.logical) +
      ', { description: "must not apply" })');
    assert(!blocked.ok && /prepared|running|launching/i.test(blocked.error ?? ''),
      'Editing while a project is not stopped must be refused: ' + JSON.stringify(blocked));
    const blockedMember = await ipcOutcome('window.electronAPI.teams.addMember(' + JSON.stringify(f.logical) +
      ', { name: "dave" })');
    assert(!blockedMember.ok, 'Adding a member while a project is not stopped must be refused');
    assert.equal((await readJsonFile<Record<string, unknown>>(path.join(logicalDir, 'team.meta.json'))).description,
      'Edited through the real dialog');
    assert(!activeNames(await readJsonFile(path.join(logicalDir, 'members.meta.json'))).includes('dave'));
  } finally {
    await writeFile(f.indexPath, indexBefore);
  }
}

interface MembersFile { members: { name: string; isolation?: string; role?: string; workflow?: string; removedAt?: number }[] }

/**
 * Member settings of a per-project team are edited in its definition, through the real member
 * settings dialog of the project screen and the same router as the roster: saved in the logical
 * team (the lead's model and effort into the team launch settings), projected onto every stopped
 * project copy, refused for a copy, for a settings-originated relaunch and while a project is not
 * stopped. Nothing here reaches the runtime.
 */
async function verifyMemberSettings(f: Fixture) {
  assert(cdp);
  const logicalDir = path.join(f.rootTeams, f.logical);
  const membersOf = (team: string) => path.join(f.rootTeams, team, 'members.meta.json');
  const alice = (file: MembersFile) => file.members.find((member) => member.name === 'alice' && !member.removedAt);
  const history = async () => JSON.stringify(await Promise.all([
    readJsonFile(path.join(f.claudeRoot, 'tasks', f.nativeA, '1.json')),
    readJsonFile(path.join(f.claudeRoot, 'tasks', f.nativeB, '1.json')),
    readJsonFile(path.join(f.rootTeams, f.nativeA, 'inboxes', 'user.json')),
    readJsonFile(path.join(f.rootTeams, f.nativeB, 'inboxes', 'user.json')),
  ]));
  const historyBefore = await history();
  const indexBefore = await readFile(f.indexPath, 'utf8');
  const dialogTitle = 'Settings: alice';
  const dialogOpen = '(() => Array.from(document.querySelectorAll("[role=dialog] h2"))' +
    '.some((h) => h.textContent?.trim() === ' + JSON.stringify(dialogTitle) + '))()';
  const isolationBox = '[role=dialog] button[role=checkbox][id$="-worktree-isolation"]';

  const setIsolationThroughDialog = async (worktree: boolean, screenshot: string) => {
    await selectProject(f, 'project-a');
    await cdp!.evaluate('(() => window.__agentTeamsDevStore.getState().openTeamTab(' +
      JSON.stringify(f.logical) + ', ' + JSON.stringify(f.projectA) + '))()');
    await waitFor(visibleTask(f.nativeA, 'PROJECT_A_TASK_ONLY'), 'project A open for member settings');
    // The member card's settings action (hover-revealed; a click on the element is what a user does).
    const settingsButton = '(() => Array.from(document.querySelectorAll(' +
      JSON.stringify('[data-team-name="' + f.nativeA + '"] button[aria-label="Settings"]') + '))' +
      '.find((b) => b.closest("[class*=\\"group/member\\"]")?.textContent?.includes("alice")))()';
    await waitFor('Boolean(' + settingsButton + ')', 'settings action on the card of alice');
    await cdp!.evaluate('(() => { ' + settingsButton + '.click(); return true; })()');
    await waitFor(dialogOpen, 'member settings dialog of a per-project team');
    await waitFor('Boolean(document.querySelector(' + JSON.stringify(isolationBox) + '))', 'worktree option');
    const checked = await cdp!.evaluate('document.querySelector(' + JSON.stringify(isolationBox) +
      ').getAttribute("aria-checked") === "true"');
    assert.equal(checked, !worktree, 'The dialog must show the saved definition of alice');
    const dialogText = await cdp!.evaluate('document.querySelector("[role=dialog]").innerText') as string;
    assert(!dialogText.includes('ptc-'), 'The member settings dialog shows a project copy name: ' +
      dialogText.slice(0, 200));
    await cdp!.evaluate('(() => { document.querySelector(' + JSON.stringify(isolationBox) +
      ').click(); return true; })()');
    await cdp!.screenshot(path.join(f.screenshots, screenshot));
    await clickDialogSave();
    await waitFor('!' + dialogOpen, 'member settings dialog closed after save');
  };

  // 1. The real dialog writes the definition; both stopped project copies follow it.
  await setIsolationThroughDialog(true, 'member-settings-dialog.png');
  await waitForJson<MembersFile>(membersOf(f.logical), (file) => alice(file)?.isolation === 'worktree',
    'alice isolated in the team definition');
  for (const alias of [f.nativeA, f.nativeB]) {
    await waitForJson<MembersFile>(membersOf(alias), (file) => alice(file)?.isolation === 'worktree',
      'alice isolation projected into ' + alias);
  }
  assert.equal(await readFile(path.join(logicalDir, 'config.json'), 'utf8').then(() => true, () => false),
    false, 'The logical definition must stay config-less');
  const target = await ipcOutcome('window.electronAPI.teams.getMemberSettingsTarget(' +
    JSON.stringify({ teamName: f.logical, memberName: 'alice' }) + ')');
  assert(target.ok && (target.value?.settings as { isolation?: string })?.isolation === 'worktree',
    'The definition target must show the saved setting: ' + JSON.stringify(target));
  // A second save starts from the saved definition (fresh fingerprint) and is projected the same way.
  await setIsolationThroughDialog(false, 'member-settings-dialog-revert.png');
  await waitForJson<MembersFile>(membersOf(f.logical), (file) => Boolean(alice(file)) && !alice(file)!.isolation,
    'alice back to the shared checkout in the definition');
  for (const alias of [f.nativeA, f.nativeB]) {
    await waitForJson<MembersFile>(membersOf(alias), (file) => Boolean(alice(file)) && !alice(file)!.isolation,
      'alice back to the shared checkout in ' + alias);
  }

  // 2. Refusals answer with a reason and write nothing.
  const settings = {
    role: 'Developer', workflow: null, isolation: 'worktree', providerId: null, providerBackendId: null,
    model: null, effort: null, fastMode: null, mcpPolicy: null,
  };
  const request = (teamName: string, extra: Record<string, unknown> = {}) => JSON.stringify({
    commandId: randomUUID(), idempotencyKey: randomUUID(), teamName, memberName: 'alice',
    expectedFingerprint: 'not-checked-before-the-refusal', targetKind: 'member', settings, ...extra,
  });
  // A refusal is an answer with a stable code (the app shows it in its language), not an error.
  const isRefused = (outcome: { ok: boolean; value?: Record<string, unknown> }, reason: string) =>
    outcome.ok && outcome.value?.outcome === 'refused' && outcome.value?.reason === reason;
  const copyEdit = await ipcOutcome('window.electronAPI.teams.updateMemberSettings(' + request(f.nativeA) + ')');
  assert(isRefused(copyEdit, 'project_copy'),
    'Member settings of a project copy must be refused: ' + JSON.stringify(copyEdit));
  const relaunch = await ipcOutcome('window.electronAPI.teams.replaceMembers(' + JSON.stringify(f.logical) +
    ', ' + JSON.stringify({
      members: [{ name: 'alice', role: 'Developer' }],
      memberSettingsRelaunch: { memberName: 'alice', targetKind: 'member' },
    }) + ')');
  // The exact refusal of the router: an invalid intent would also mention a relaunch.
  assert(!relaunch.ok && /cannot change them as part of a relaunch/.test(relaunch.error ?? ''),
    'A settings-originated relaunch of a per-project team must be refused: ' + JSON.stringify(relaunch));
  const index = JSON.parse(indexBefore) as { contexts: unknown[] };
  await writeFile(f.indexPath, JSON.stringify({ ...index, contexts: [...index.contexts, {
    id: randomUUID(), projectKey: f.projectC, projectPath: f.projectC,
    executionTeamName: f.nativeA.replace(/-a$/, '-c'), state: 'reserved',
  }] }, null, 2));
  try {
    const blocked = await ipcOutcome('window.electronAPI.teams.updateMemberSettings(' + request(f.logical) + ')');
    assert(isRefused(blocked, 'project_unreconciled'),
      'Member settings while a project is not stopped must be refused: ' + JSON.stringify(blocked));
    const blockedLead = await ipcOutcome('window.electronAPI.teams.updateMemberSettings(' + request(f.logical, {
      memberName: 'lead', targetKind: 'lead', leadRuntime: { model: 'blocked-model', effort: 'low' },
      settings: undefined,
    }) + ')');
    assert(isRefused(blockedLead, 'project_unreconciled'),
      'The lead settings while a project is not stopped must be refused: ' + JSON.stringify(blockedLead));
  } finally {
    await writeFile(f.indexPath, indexBefore);
  }
  for (const team of [f.logical, f.nativeA, f.nativeB]) {
    const member = alice(await readJsonFile<MembersFile>(membersOf(team)));
    assert(member && !member.isolation, 'A refused member settings call changed ' + team);
    const meta = await readJsonFile<Record<string, unknown>>(path.join(f.rootTeams, team, 'team.meta.json'));
    assert.notEqual(meta.model, 'blocked-model', 'A refused lead settings call changed ' + team);
  }

  // 2b. The lead: its model and effort are the team launch settings. The real dialog opens for it
  // with the definition's values; a save goes to the definition and both stopped copies follow.
  await selectProject(f, 'project-a');
  await cdp.evaluate('(() => window.__agentTeamsDevStore.getState().openTeamTab(' +
    JSON.stringify(f.logical) + ', ' + JSON.stringify(f.projectA) + '))()');
  await waitFor(visibleTask(f.nativeA, 'PROJECT_A_TASK_ONLY'), 'project A open for the lead settings');
  const leadSettingsButton = '(() => Array.from(document.querySelectorAll(' +
    JSON.stringify('[data-team-name="' + f.nativeA + '"] button[aria-label="Settings"]') + '))' +
    '.find((b) => { const text = b.closest("[class*=\\"group/member\\"]")?.textContent ?? "";' +
    ' return text.includes("lead") && !text.includes("alice"); }))()';
  await waitFor('Boolean(' + leadSettingsButton + ')', 'settings action on the card of the lead');
  await cdp.evaluate('(() => { ' + leadSettingsButton + '.click(); return true; })()');
  const leadDialogOpen = '(() => Array.from(document.querySelectorAll("[role=dialog] h2"))' +
    '.some((h) => h.textContent?.trim() === "Settings: lead"))()';
  await waitFor(leadDialogOpen, 'member settings dialog of the lead of a per-project team');
  assert.equal(await cdp.evaluate('Boolean(document.querySelector(' + JSON.stringify(isolationBox) + '))'),
    false, 'The lead dialog edits only the lead runtime (no worktree option)');
  await cdp.screenshot(path.join(f.screenshots, 'lead-settings-dialog.png'));
  await cdp.evaluate('(() => Array.from(document.querySelectorAll("[role=dialog] button"))' +
    '.find((b) => b.textContent?.trim() === "Cancel")?.click())()');
  await waitFor('!' + leadDialogOpen, 'lead settings dialog closed');

  const metaOf = (team: string) => path.join(f.rootTeams, team, 'team.meta.json');
  const saveLead = async (leadRuntime: { model: string | null; effort: string | null }) => {
    // The fingerprint of the saved lead, as the dialog sends it (a stale one answers with the actual one).
    const probe = await ipcOutcome('window.electronAPI.teams.updateMemberSettings(' + request(f.logical, {
      memberName: 'lead', targetKind: 'lead', leadRuntime, settings: undefined, expectedFingerprint: 'stale',
    }) + ')');
    assert(probe.ok && probe.value?.outcome === 'target_conflict' && typeof probe.value.actualFingerprint === 'string',
      'A stale lead fingerprint must be a conflict with the actual one: ' + JSON.stringify(probe));
    return ipcOutcome('window.electronAPI.teams.updateMemberSettings(' + request(f.logical, {
      memberName: 'lead', targetKind: 'lead', leadRuntime, settings: undefined,
      expectedFingerprint: probe.value.actualFingerprint,
    }) + ')');
  };
  const leadMembersBefore = await readFile(membersOf(f.logical), 'utf8');
  const leadSaved = await saveLead({ model: 'e2e-lead-model', effort: 'high' });
  assert(leadSaved.ok && leadSaved.value?.outcome === 'completed' && leadSaved.value?.effect === 'persisted_only',
    'The lead settings of a stopped per-project team must be saved: ' + JSON.stringify(leadSaved));
  for (const team of [f.logical, f.nativeA, f.nativeB]) {
    await waitForJson<Record<string, unknown>>(metaOf(team),
      (meta) => meta.model === 'e2e-lead-model' && meta.effort === 'high',
      'lead model and effort in the launch settings of ' + team);
  }
  assert.equal(await readFile(membersOf(f.logical), 'utf8'), leadMembersBefore,
    'The lead settings must not write a member row of the definition');
  const shownLead = await ipcOutcome('window.electronAPI.teams.getMemberSettingsTarget(' +
    JSON.stringify({ teamName: f.logical, memberName: 'lead' }) + ')');
  assert((shownLead.value?.settings as { model?: string })?.model === 'e2e-lead-model',
    'The lead is shown with the saved launch settings: ' + JSON.stringify(shownLead));
  // Back to the provider default, so later sections start from the fixture's settings.
  const leadReset = await saveLead({ model: null, effort: null });
  assert(leadReset.ok && leadReset.value?.effect === 'persisted_only', 'Lead reset: ' + JSON.stringify(leadReset));
  for (const team of [f.logical, f.nativeA, f.nativeB]) {
    await waitForJson<Record<string, unknown>>(metaOf(team),
      (meta) => meta.model === undefined && meta.effort === undefined,
      'lead model and effort cleared in ' + team);
  }

  // A confirmed settings relaunch commits only against the exact team and roster baseline.
  const baseline = async () => {
    const saved = await ipcOutcome('window.electronAPI.teams.getSavedRequest(' + JSON.stringify(f.logical) + ')');
    assert(saved.ok && typeof saved.value?.savedSettingsFingerprint === 'string', 'Saved team fingerprint required');
    const rows: { memberName: string; expectedFingerprint: string }[] = [];
    let aliceSettings: Record<string, unknown> | undefined;
    for (const memberName of ['lead', 'alice']) {
      const member = await ipcOutcome('window.electronAPI.teams.getMemberSettingsTarget(' +
        JSON.stringify({ teamName: f.logical, memberName }) + ')');
      assert(member.ok && member.value?.settings, 'Saved target required: ' + JSON.stringify(member));
      const currentSettings = member.value.settings as Record<string, unknown>;
      const probe = await ipcOutcome('window.electronAPI.teams.updateMemberSettings(' + request(f.logical, {
        memberName, expectedFingerprint: 'stale', ...(memberName === 'lead'
          ? { targetKind: 'lead', leadRuntime: { model: null, effort: null }, settings: undefined }
          : { settings: currentSettings }),
      }) + ')');
      assert(probe.ok && probe.value?.outcome === 'target_conflict' && typeof probe.value.actualFingerprint === 'string',
        'Current target fingerprint required: ' + JSON.stringify(probe));
      rows.push({ memberName, expectedFingerprint: probe.value.actualFingerprint });
      if (memberName === 'alice') aliceSettings = currentSettings;
    }
    assert(aliceSettings);
    return { teamFingerprint: saved.value.savedSettingsFingerprint as string, rows, aliceSettings };
  };
  const beforeGuard = await baseline();
  const guardedWrite = (value: Awaited<ReturnType<typeof baseline>>, workflow: string | null, teamFingerprint = value.teamFingerprint) =>
    ipcOutcome('window.electronAPI.teams.updateMemberSettings(' + request(f.logical, {
      expectedFingerprint: value.rows.find((row) => row.memberName === 'alice')!.expectedFingerprint,
      settings: { ...value.aliceSettings, workflow },
      relaunchGuard: { expectedTeamSettingsFingerprint: teamFingerprint, baseline: value.rows },
    }) + ')');
  const rejectedGuard = await guardedWrite(beforeGuard, 'E2E guarded workflow', 'stale');
  assert(!rejectedGuard.ok && /launch settings changed/.test(rejectedGuard.error ?? ''),
    'A stale relaunch baseline must fail: ' + JSON.stringify(rejectedGuard));
  const savedGuard = await guardedWrite(beforeGuard, 'E2E guarded workflow');
  assert(savedGuard.ok && savedGuard.value?.effect === 'persisted_only', 'Guarded member save: ' + JSON.stringify(savedGuard));
  for (const team of [f.logical, f.nativeA, f.nativeB]) {
    await waitForJson<MembersFile>(membersOf(team), (file) => alice(file)?.workflow === 'E2E guarded workflow',
      'guarded member settings projected into ' + team);
  }
  const afterGuard = await baseline();
  const resetGuard = await guardedWrite(afterGuard, null);
  assert(resetGuard.ok && resetGuard.value?.effect === 'persisted_only', 'Guarded member reset: ' + JSON.stringify(resetGuard));

  assert.equal(await history(), historyBefore, 'Member settings mutated project tasks or inboxes');
  assert.equal(await readFile(f.indexPath, 'utf8'), indexBefore, 'The durable context mapping changed');
}

/**
 * The review flow of a per-project team is one setting of the team: saved with the team and written
 * into the board of every project copy (agents read the board of their own project). Before the team
 * saves one, each project keeps what it had and the app says that they differ; one save from the
 * board popover of a project applies one setting to all of them. A copy cannot be set on its own.
 * Nothing here reaches the runtime.
 */
async function verifyTeamReviewFlow(f: Fixture) {
  assert(cdp);
  const metaPath = path.join(f.rootTeams, f.logical, 'team.meta.json');
  const boardPath = (team: string) => path.join(f.rootTeams, team, 'kanban-state.json');
  const boardFlow = async (team: string) => {
    const board = await readJsonFile(boardPath(team));
    return { reviewFlow: board.reviewFlow, reviewFlowPrompt: board.reviewFlowPrompt };
  };
  const setFlow = (team: string, settings: unknown) => ipcOutcome(
    'window.electronAPI.reviewFlow.setTeamOverride(' + JSON.stringify(team) + ', ' + JSON.stringify(settings) + ')');
  const tasks = async () => JSON.stringify(await Promise.all([f.nativeA, f.nativeB].map((alias) =>
    readJsonFile(path.join(f.claudeRoot, 'tasks', alias, '1.json')))));
  const tasksBefore = await tasks();
  const indexBefore = await readFile(f.indexPath, 'utf8');

  // 1. Before this change each project had its own: project A chose human approval, B the default.
  const boardA = await readJsonFile(boardPath(f.nativeA))
    .catch(() => ({ teamName: f.nativeA, reviewers: [], tasks: {} }));
  await json(boardPath(f.nativeA), { ...boardA, reviewFlow: 'human_approval', reviewFlowPrompt: 'E2E project A' });
  assert(!('reviewFlowSettings' in await readJsonFile(metaPath)), 'The fixture team starts without a team review flow');
  type ProjectTeamFlow = { saved: boolean; settings: unknown; projects: { executionTeamName: string }[] };
  const teamFlowOf = async () => {
    const overview = await ipcOutcome('window.electronAPI.reviewFlow.getOverview()');
    assert(overview.ok, 'The review flow overview must load: ' + JSON.stringify(overview));
    return (overview.value?.projectTeams as Record<string, ProjectTeamFlow> | undefined)?.[f.logical];
  };
  const before = await teamFlowOf();
  assert(before && !before.saved, 'A team that never saved has no team setting: ' + JSON.stringify(before));
  assert.deepEqual(before.projects.map((project) => project.executionTeamName).sort(),
    [f.nativeA, f.nativeB].sort(), 'The overview names both project copies of the team');

  // The board popover of project A shows the team's one setting, and that its projects differ.
  await selectProject(f, 'project-a');
  await cdp.evaluate('(() => window.__agentTeamsDevStore.getState().openTeamTab(' +
    JSON.stringify(f.logical) + ', ' + JSON.stringify(f.projectA) + '))()');
  await waitFor(visibleTask(f.nativeA, 'PROJECT_A_TASK_ONLY'), 'project A open for the review flow');
  const popoverButton = '(() => Array.from(document.querySelectorAll(' +
    JSON.stringify('[data-team-name="' + f.nativeA + '"] [data-testid="kanban-approved-settings"]') + '))' +
    '.find((b) => b.getClientRects().length > 0))()';
  await waitFor('Boolean(' + popoverButton + ')', 'the review flow action of the board of project A');
  await cdp.evaluate('(() => { ' + popoverButton + '.click(); return true; })()');
  const unsynced = '[data-testid="kanban-review-flow-projects-unsynced"]';
  await waitFor('Boolean(document.querySelector(' + JSON.stringify(unsynced) + '))', 'the popover says the projects differ');
  const panelText = await cdp.evaluate(
    'document.querySelector("[data-testid=kanban-review-flow-panel]").innerText') as string;
  // Everything a project has is shown, its instructions included, so a save never replaces them unseen.
  for (const line of ['project-a: I give final approval', 'Instructions: "E2E project A"', 'project-b: the default']) {
    assert(panelText.includes(line), 'The popover must name what each project has (' + line + '): ' + panelText);
  }
  assert(!panelText.includes('ptc-'), 'The popover shows a project copy name: ' + panelText);
  await cdp.screenshot(path.join(f.screenshots, 'review-flow-projects-differ.png'));
  assert.deepEqual(await boardFlow(f.nativeA), { reviewFlow: 'human_approval', reviewFlowPrompt: 'E2E project A' },
    'Showing the team must not change a project board');
  assert(!('reviewFlowSettings' in await readJsonFile(metaPath)), 'Showing the team must not save a team setting');

  // 2. Taking over what project A has and one save make it the team's: it reaches project B and
  // nothing project A had is lost.
  const projectA = { reviewFlow: 'human_approval', reviewFlowPrompt: 'E2E project A' };
  // Save disabled until explicit choice: one click must not put the default on every project.
  const saveDisabled = 'document.querySelector("[data-testid=kanban-review-flow-save]").disabled';
  assert.equal(await cdp.evaluate(saveDisabled), true, 'Save must wait for an explicit choice');
  await cdp.evaluate('(() => { const item = Array.from(document.querySelectorAll(' +
    '"[data-testid=kanban-review-flow-panel] li")).find((li) => li.textContent.includes("project-a:"));' +
    ' item.querySelector("[data-testid=kanban-review-flow-use-project]").click(); return true; })()');
  await waitFor('!' + saveDisabled, 'Save available after the settings of project A were taken over');
  await cdp.evaluate('(() => { document.querySelector("[data-testid=kanban-review-flow-save]").click(); return true; })()');
  await waitForJson(metaPath, (meta) => JSON.stringify(meta.reviewFlowSettings) === JSON.stringify(projectA),
    'the settings of project A are saved for the team');
  for (const alias of [f.nativeA, f.nativeB]) {
    await waitForJson(boardPath(alias), (board) => board.reviewFlow === projectA.reviewFlow &&
      board.reviewFlowPrompt === projectA.reviewFlowPrompt, 'the board of ' + alias + ' carries them');
  }

  // 3. A setting of the team is saved once and written into the board of every project.
  const human = { reviewFlow: 'human_approval', reviewFlowPrompt: 'E2E team review flow' };
  const saved = await setFlow(f.logical, human);
  assert(saved.ok, 'The review flow of the team must be saved: ' + JSON.stringify(saved));
  assert.deepEqual((await readJsonFile(metaPath)).reviewFlowSettings, human);
  for (const alias of [f.nativeA, f.nativeB]) {
    assert.deepEqual(await boardFlow(alias), human, 'The board of ' + alias + ' carries the team setting');
  }
  const after = await teamFlowOf();
  assert(after?.saved, 'The overview shows the saved team setting: ' + JSON.stringify(after));
  assert.deepEqual(after.settings, human);

  // 4. A project copy has no setting of its own.
  const copyWrite = await setFlow(f.nativeB, null);
  assert(!copyWrite.ok && /project copy/.test(copyWrite.error ?? ''),
    'A review flow for a project copy must be refused: ' + JSON.stringify(copyWrite));
  assert.deepEqual(await boardFlow(f.nativeB), human, 'A refused copy write changed its board');

  // 5. The settings page lists the team once, by its name, and never a project copy.
  await cdp.evaluate('(() => window.__agentTeamsDevStore.getState().openSettingsTab("reviewFlow"))()');
  // Read the settings page itself: the team name is also on the team screen behind it.
  const settingsPage = 'document.querySelector("[data-testid=review-flow-settings-page]")';
  await waitFor('(' + settingsPage + '?.innerText ?? "").includes("History fixture edited")',
    'the settings page lists the per-project team with its setting');
  const settingsText = await cdp.evaluate(settingsPage + '.innerText') as string;
  assert(!settingsText.includes(f.nativeA) && !settingsText.includes(f.nativeB) &&
    !settingsText.includes('· project-'), 'The settings page lists a project copy');
  await cdp.screenshot(path.join(f.screenshots, 'review-flow-team-setting.png'));

  // Back to the default for the sections after this one.
  const reset = await setFlow(f.logical, null);
  assert(reset.ok, 'Resetting the team review flow failed: ' + JSON.stringify(reset));
  for (const alias of [f.nativeA, f.nativeB]) {
    assert.deepEqual(await boardFlow(alias), { reviewFlow: undefined, reviewFlowPrompt: undefined },
      'The board of ' + alias + ' follows the default again');
  }
  assert.equal(await tasks(), tasksBefore, 'The review flow mutated project tasks');
  assert.equal(await readFile(f.indexPath, 'utf8'), indexBefore, 'The durable context mapping changed');
}

interface StoredSchedule {
  id: string; teamName: string; executionMode?: string; taskFirst?: boolean; cronExpression: string;
  launchConfig: { cwd: string; prompt: string };
}
interface StoredRun {
  id: string; teamName: string; status: string; summary?: string; error?: string;
  linkedTaskId?: string; executionTeamName?: string;
}

/**
 * Schedules belong to the one logical team: created from the real team screen with the project
 * chosen in the dialog, stored once under the logical team, fired against the ready project copy
 * (the fixture runtime denies agents, so the launch is refused by the runtime and recorded), and
 * never creatable for a project copy.
 */
async function verifySchedules(f: Fixture) {
  assert(cdp);
  const schedulesDir = path.join(f.claudeRoot, 'agent-teams-schedules');
  const schedulesFile = path.join(schedulesDir, 'schedules.json');
  const readSchedules = async (): Promise<StoredSchedule[]> =>
    await readJsonFile<StoredSchedule[]>(schedulesFile).catch(() => []);
  assert.deepEqual(await readSchedules(), [], 'The fixture must start without schedules');

  // 1. The section is available on the per-project team screen (it used to say "unavailable").
  await selectProject(f, 'project-a');
  await cdp.evaluate('(() => window.__agentTeamsDevStore.getState().openTeamTab(' +
    JSON.stringify(f.logical) + ', ' + JSON.stringify(f.projectA) + '))()');
  await waitFor(visibleTask(f.nativeA, 'PROJECT_A_TASK_ONLY'), 'project A open for schedules');
  const section = '[data-team-name="' + f.nativeA + '"] [data-section-id="schedules"]';
  await clickSelector(section + ' > div > button', 'Schedules section header');
  const addSchedule = '(() => Array.from(document.querySelectorAll(' + JSON.stringify(section + ' button') + '))' +
    '.find((b) => b.textContent?.trim() === "Add Schedule"))()';
  await waitFor('Boolean(' + addSchedule + ')', 'Add Schedule button of a per-project team');
  assert.equal(await cdp.evaluate('document.querySelector(' + JSON.stringify(section) + ').innerText.includes("unavailable")'),
    false, 'Schedules must not be reported as unavailable for a per-project team');
  await cdp.screenshot(path.join(f.screenshots, 'schedules-section.png'));

  // 2. Create one through the real dialog; the project is the one shown, set explicitly.
  await cdp.evaluate('(() => { ' + 'const b = ' + addSchedule + '; b.click(); return true; })()');
  await waitFor('Boolean(document.querySelector("#dialog-prompt"))', 'schedule dialog');
  await setField('#dialog-prompt', 'SCHEDULED_PROJECT_A_PROMPT');
  const dialogText = await cdp.evaluate('document.querySelector("[role=dialog]").innerText') as string;
  assert(!dialogText.includes('ptc-'), 'The schedule dialog must name the team, not its copy: ' + dialogText.slice(0, 200));
  await cdp.screenshot(path.join(f.screenshots, 'schedule-dialog.png'));
  const create = '(() => Array.from(document.querySelectorAll("[role=dialog] button"))' +
    '.find((b) => b.textContent?.trim() === "Create Schedule"))()';
  await waitFor('(() => { const b = ' + create + '; return Boolean(b) && !b.disabled; })()', 'Create Schedule enabled', 60_000);
  await cdp.evaluate('(() => { ' + 'const b = ' + create + '; b.click(); return true; })()');
  // The team keeps a one-time launch prompt: scheduling asks to review it once, like for any team.
  await clickSelector('#schedule-saved-prompt-reviewed', 'saved prompt review checkbox');
  await waitFor('document.querySelector("#schedule-saved-prompt-reviewed")?.getAttribute("data-state") === "checked"',
    'saved prompt review confirmed');
  await cdp.evaluate('(() => { ' + 'const b = ' + create + '; b.click(); return true; })()');
  await waitFor('!document.querySelector("#dialog-prompt")', 'schedule dialog closed after create');

  const created = (await waitForJson<StoredSchedule[]>(
    schedulesFile, (list) => list.length === 1, 'the schedule is stored'
  ))[0];
  assert.equal(created.teamName, f.logical, 'The schedule must be stored under the logical team');
  assert.equal(created.launchConfig.cwd, f.projectA, 'The schedule must keep the project it was made for');
  assert.equal(created.launchConfig.prompt, 'SCHEDULED_PROJECT_A_PROMPT');
  await waitFor('document.querySelector(' + JSON.stringify(section) + ').innerText.includes("project-a")',
    'the project of the schedule is shown in the list');
  await cdp.screenshot(path.join(f.screenshots, 'schedules-created.png'));

  // 3. The same single list is shown from the other project, and says which project each is for.
  await selectProject(f, 'project-b');
  await cdp.evaluate('(() => window.__agentTeamsDevStore.getState().openTeamTab(' +
    JSON.stringify(f.logical) + ', ' + JSON.stringify(f.projectB) + '))()');
  await waitFor(visibleTask(f.nativeB, 'PROJECT_B_TASK_ONLY'), 'project B open for schedules');
  const sectionB = '[data-team-name="' + f.nativeB + '"] [data-section-id="schedules"]';
  const openedB = await cdp.evaluate('Boolean(document.querySelector(' + JSON.stringify(sectionB + ' [aria-label=\"Run now\"]') + '))');
  if (!openedB) await clickSelector(sectionB + ' > div > button', 'Schedules section header of project B');
  await waitFor('document.querySelector(' + JSON.stringify(sectionB) + ').innerText.includes("project-a")',
    'the schedule made for project A is listed under the same team in project B');

  // 4. A project copy is never a schedule target; nothing is stored for it.
  const forCopy = await ipcOutcome('window.electronAPI.schedules.create(' + JSON.stringify({
    teamName: f.nativeA, executionMode: 'agent', taskFirst: true, cronExpression: '0 9 * * 1-5',
    timezone: 'UTC', launchConfig: { cwd: f.projectA, prompt: 'copy', providerId: 'opencode' },
  }) + ')');
  assert(!forCopy.ok && /project copy|belong to the team/i.test(forCopy.error ?? ''),
    'A schedule for a project copy must be refused: ' + JSON.stringify(forCopy));
  assert.equal((await readSchedules()).length, 1, 'A refused schedule must not be stored');

  // The project of a schedule is fixed: moving it to another project is refused by the server too.
  const moved = await ipcOutcome('window.electronAPI.schedules.update(' + JSON.stringify(created.id) +
    ', ' + JSON.stringify({ launchConfig: { cwd: f.projectB } }) + ')');
  assert(!moved.ok && /can not be changed/i.test(moved.error ?? ''),
    'Moving a schedule to another project must be refused: ' + JSON.stringify(moved));
  assert.equal((await readSchedules())[0].launchConfig.cwd, f.projectA,
    'A refused move must leave the project of the schedule unchanged');
  const relative = await ipcOutcome('window.electronAPI.schedules.create(' + JSON.stringify({
    teamName: f.logical, executionMode: 'agent', taskFirst: true, cronExpression: '0 9 * * 1-5',
    timezone: 'UTC', launchConfig: { cwd: 'project-a', prompt: 'relative', providerId: 'opencode' },
  }) + ')');
  assert(!relative.ok && /absolute folder/i.test(relative.error ?? ''),
    'A relative project folder must be refused: ' + JSON.stringify(relative));

  // 5. Run now: the work goes to the copy of the chosen project; the run is recorded either way.
  const runsFile = path.join(schedulesDir, 'runs', created.id + '.json');
  const tasksOfCopy = path.join(f.claudeRoot, 'tasks', f.nativeA);
  await selectProject(f, 'project-a');
  await cdp.evaluate('(() => window.__agentTeamsDevStore.getState().openTeamTab(' +
    JSON.stringify(f.logical) + ', ' + JSON.stringify(f.projectA) + '))()');
  await waitFor(visibleTask(f.nativeA, 'PROJECT_A_TASK_ONLY'), 'project A open for the run');
  const runNow = section + ' button[aria-label="Run now"]';
  if (!await cdp.evaluate('Boolean(document.querySelector(' + JSON.stringify(runNow) + '))')) {
    await clickSelector(section + ' > div > button', 'Schedules section header of project A');
  }
  await clickSelector(runNow, 'Run now');
  const runs = await waitForJson<StoredRun[]>(
    runsFile,
    (list) => list.length > 0 && !['pending', 'warming_up', 'warm', 'running'].includes(list[0].status),
    'the scheduled run is recorded', SCHEDULED_RUN_SETTLE_MS
  );
  const recorded = runs[0];
  assert.equal(recorded.teamName, f.logical, 'The run belongs to the logical team');
  // The fixture runtime denies every agent, so the launch of the copy is refused by it: the work
  // is saved, the run is a recorded skip (never a failure that counts toward auto-pause).
  assert.equal(recorded.status, 'skipped', 'Unexpected run: ' + JSON.stringify(recorded));
  assert.match(recorded.summary ?? '',
    /^Task saved; (selected agent did not become ready|team launch failed)/,
    'Unexpected run reason: ' + JSON.stringify(recorded));
  assert(recorded.linkedTaskId, 'The run must link the task it saved: ' + JSON.stringify(recorded));
  assert.equal(recorded.executionTeamName, f.nativeA,
    'The run must say which project copy holds its task: ' + JSON.stringify(recorded));
  const taskFile = await readJsonFile<Record<string, unknown>>(
    path.join(tasksOfCopy, recorded.linkedTaskId + '.json')
  ).catch(() => null);
  assert(taskFile, 'The scheduled task must be on the board of the project copy');
  assert(JSON.stringify(taskFile).includes('SCHEDULED_PROJECT_A_PROMPT'),
    'The task on the copy must carry the scheduled instructions');
  assert.deepEqual(
    (await readdir(path.join(f.claudeRoot, 'tasks', f.nativeB))).sort(), ['1.json'],
    'The other project must not get the scheduled task'
  );
  assert.deepEqual(await readdir(path.join(f.claudeRoot, 'tasks', f.logical)), [],
    'The logical team must never get a board of its own');
  await cdp.screenshot(path.join(f.screenshots, 'schedule-run.png'));

  // 6. The global Schedules page opens the same dialog without any project: editing a schedule
  // made for project B must keep B, although the team was created in project A.
  const forB = await ipcOutcome('window.electronAPI.schedules.create(' + JSON.stringify({
    teamName: f.logical, executionMode: 'agent', taskFirst: true, reviewedSavedPrompt: true,
    label: 'SCHEDULE_FOR_B', cronExpression: '0 9 * * 1-5', timezone: 'UTC',
    launchConfig: { cwd: f.projectB, prompt: 'SCHEDULED_PROJECT_B_PROMPT', providerId: 'anthropic' },
  }) + ')');
  assert(forB.ok, 'A schedule for project B must be accepted: ' + JSON.stringify(forB));
  const gone = await ipcOutcome('window.electronAPI.schedules.create(' + JSON.stringify({
    teamName: f.logical, executionMode: 'agent', taskFirst: true, reviewedSavedPrompt: true,
    cronExpression: '0 9 * * 1-5', timezone: 'UTC',
    launchConfig: { cwd: path.join(f.root, 'no-such-project'), prompt: 'never', providerId: 'anthropic' },
  }) + ')');
  assert(!gone.ok && /folder/i.test(gone.error ?? ''),
    'A schedule for a folder that does not exist must be refused: ' + JSON.stringify(gone));
  const both = await waitForJson<StoredSchedule[]>(
    schedulesFile, (list) => list.length === 2, 'both schedules are stored'
  );
  const scheduleB = both.find((item) => item.launchConfig.cwd === f.projectB);
  assert(scheduleB, 'The schedule for project B is stored');

  await cdp.evaluate('(() => window.__agentTeamsDevStore.getState().openSchedulesTab())()');
  const rowOfB = '(() => Array.from(document.querySelectorAll("[data-testid=schedule-list-item]"))' +
    '.find((row) => row.querySelector("button[aria-label=SCHEDULE_FOR_B]")))()';
  await waitFor('Boolean(' + rowOfB + ')', 'the schedule of project B on the Schedules page');
  await cdp.evaluate('(() => { const row = ' + rowOfB + ';' +
    'row.querySelector("button[aria-label=\\"More actions\\"]").click(); return true; })()');
  const editItem = '(() => Array.from(document.querySelectorAll("button"))' +
    '.find((b) => b.textContent?.trim() === "Edit"))()';
  await waitFor('Boolean(' + editItem + ')', 'Edit in the schedule menu');
  await cdp.evaluate('(() => { const b = ' + editItem + '; b.click(); return true; })()');
  await setField('[role=dialog] input[placeholder="0 9 * * 1-5"]', '0 10 * * 1-5');
  await cdp.screenshot(path.join(f.screenshots, 'schedules-page-edit.png'));
  const save = '(() => Array.from(document.querySelectorAll("[role=dialog] button"))' +
    '.find((b) => b.textContent?.trim() === "Save Changes"))()';
  await waitFor('(() => { const b = ' + save + '; return Boolean(b) && !b.disabled; })()',
    'Save Changes enabled', 60_000);
  await cdp.evaluate('(() => { const b = ' + save + '; b.click(); return true; })()');
  await waitFor('!document.querySelector("#dialog-prompt")', 'schedule dialog closed after save');
  const edited = await waitForJson<StoredSchedule[]>(
    schedulesFile,
    (list) => list.some((item) => item.id === scheduleB.id && item.cronExpression === '0 10 * * 1-5'),
    'the edited time of the schedule of project B is saved'
  );
  assert.equal(edited.find((item) => item.id === scheduleB.id)?.launchConfig.cwd, f.projectB,
    'Editing the time on the Schedules page must keep the project of the schedule');
  return recorded;
}

/**
 * Hosted web and MCP use the HTTP control API of the app: create a per-project team there (the
 * history mode is required), launch it in a project it never ran in, retry after the denied run,
 * and check that the copy is made by the launch of the app (index, copy files, progress named
 * after the team) and that refusals change nothing.
 */
async function verifyHttpCreateAndLaunch(f: Fixture) {
  assert(cdp);
  const status = await cdp.evaluate('(async () => window.electronAPI.httpServer.start())()') as {
    running: boolean; port: number;
  };
  assert(status.running, 'The HTTP control API must start: ' + JSON.stringify(status));
  const base = 'http://127.0.0.1:' + status.port;
  const call = async (method: 'GET' | 'POST', url: string, body?: unknown) => {
    const response = await fetch(base + url, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
    return {
      status: response.status,
      body: await response.json().catch(() => null) as Record<string, unknown> | null,
    };
  };
  const team = 'http-' + f.logical.slice('history-'.length);
  const teamDir = path.join(f.rootTeams, team);
  // The contexts index keys a Windows project folder in lower case.
  const projectKey = (value: string) =>
    process.platform === 'win32' ? path.normalize(value).toLowerCase() : value;

  // 1. The history mode is required over HTTP; a per-project team is the same draft as in the app.
  const withoutMode = await call('POST', '/api/teams', { teamName: team, cwd: f.projectA, members: [] });
  assert.equal(withoutMode.status, 400, 'HTTP create without a mode: ' + JSON.stringify(withoutMode));
  assert.equal(withoutMode.body?.code, 'PROJECT_CONTEXT_MODE_REQUIRED');
  // Anthropic, like the launch settings section: the denying runtime accepts the launch and then
  // refuses it on every platform (an OpenCode lead meets the startup cleanup gate on Windows).
  const created = await call('POST', '/api/teams', {
    teamName: team, projectContextMode: 'per_project', displayName: 'HTTP per-project team', cwd: f.projectA,
    providerId: 'anthropic',
    members: [{ name: 'alice', role: 'Developer' }],
  });
  assert.equal(created.status, 201, 'HTTP create: ' + JSON.stringify(created));
  assert.equal(created.body?.projectContextMode, 'per_project');
  assert.equal((await readJsonFile(path.join(teamDir, 'team.meta.json'))).projectContextMode, 'per_project');
  await assert.rejects(readFile(path.join(teamDir, 'config.json')), { code: 'ENOENT' });
  // A review flow saved before the team ever ran: no board exists yet, the team keeps it.
  const teamFlow = { reviewFlow: 'lead_then_human', reviewFlowPrompt: 'E2E new copy' };
  const flowSaved = await ipcOutcome('window.electronAPI.reviewFlow.setTeamOverride(' +
    JSON.stringify(team) + ', ' + JSON.stringify(teamFlow) + ')');
  assert(flowSaved.ok, 'The review flow of a team that never ran must be saved: ' + JSON.stringify(flowSaved));

  // 2. Launch it in a project it never ran in: one copy, made from the definition, in that folder.
  const launched = await call('POST', '/api/teams/' + team + '/launch', { cwd: f.projectC });
  const index = await waitForJson<{ contexts: { projectPath: string; executionTeamName: string }[] }>(
    path.join(teamDir, 'project-contexts.json'),
    (value) => value.contexts?.length === 1,
    'the project copy of the HTTP launch is registered'
  );
  const copy = index.contexts[0];
  assert.equal(projectKey(copy.projectPath), projectKey(f.projectC),
    'The copy must belong to the project of the launch');
  assert.match(copy.executionTeamName, /^ptc-[a-f0-9]{24}$/);
  const copyMeta = await readJsonFile(path.join(f.rootTeams, copy.executionTeamName, 'team.meta.json'));
  assert.equal(copyMeta.projectContextMode, 'shared', 'A copy is an ordinary team');
  assert(!('reviewFlowSettings' in copyMeta), 'The review flow of the team must not enter the copy metadata');
  const copyBoard = await waitForJson(path.join(f.rootTeams, copy.executionTeamName, 'kanban-state.json'),
    (board) => board.reviewFlow === 'lead_then_human', 'the new project copy takes the review flow of its team');
  assert.equal(copyBoard.reviewFlowPrompt, 'E2E new copy');
  // Even before its first run is ready, the copy is reported as a project of the team (never its own entry).
  const flowOverview = await ipcOutcome('window.electronAPI.reviewFlow.getOverview()');
  const httpTeamFlow = (flowOverview.value?.projectTeams as Record<string, {
    projects: { executionTeamName: string }[];
  }> | undefined)?.[team];
  assert(httpTeamFlow?.projects.some((project) => project.executionTeamName === copy.executionTeamName),
    'The review flow overview must fold the new copy into its team: ' + JSON.stringify(httpTeamFlow));
  assert.equal(projectKey(String(copyMeta.cwd)), projectKey(f.projectC));
  await assert.rejects(readFile(path.join(teamDir, 'config.json')), { code: 'ENOENT' },
    'The team itself must never become a runnable team');
  // The fixture runtime denies every agent: the run is accepted, then fails.
  assert.equal(launched.status, 200, 'HTTP launch: ' + JSON.stringify(launched));
  const settle = async (runId: string) => {
    const deadline = Date.now() + 90_000;
    for (;;) {
      const progress = await call('GET', '/api/teams/provisioning/' + encodeURIComponent(runId));
      assert.equal(progress.status, 200, 'Provisioning status: ' + JSON.stringify(progress));
      assert.equal(progress.body?.teamName, team, 'The progress must name the team, not its copy');
      const state = progress.body?.state;
      if (['ready', 'failed', 'cancelled', 'disconnected'].includes(String(state))) return state;
      assert(Date.now() < deadline, 'The HTTP launch did not settle: ' + JSON.stringify(progress.body));
      await pause(500);
    }
  };
  let finalState = await settle(String(launched.body?.runId));
  if (finalState !== 'ready') {
    // A failed first run leaves the copy reserved; a retry in the same project reuses it.
    const retry = await call('POST', '/api/teams/' + team + '/launch', { cwd: f.projectC });
    assert.equal(retry.status, 200, 'Retry in the same project: ' + JSON.stringify(retry));
    finalState = await settle(String(retry.body?.runId));
    const retried = await readJsonFile<{ contexts: { executionTeamName: string }[] }>(
      path.join(teamDir, 'project-contexts.json')
    );
    assert.deepEqual(retried.contexts.map((row) => row.executionTeamName), [copy.executionTeamName],
      'The retry must reuse the copy of the project');
  }
  await cdp.screenshot(path.join(f.screenshots, 'http-launch.png'));

  // 3. The app and HTTP list the same rows. A copy is folded into its team once it was ready;
  // a copy whose first run never got ready stays visible (the list hides only proven copies).
  const listTeams = async () => await cdp!.evaluate(
    '(async () => (await window.electronAPI.teams.list()).map((t) => t.teamName))()'
  ) as string[];
  if (finalState === 'ready') {
    // Readiness of the copy is confirmed in the background after the run reports ready.
    await waitFor('(async () => !(await window.electronAPI.teams.list()).some((t) => t.teamName === ' +
      JSON.stringify(copy.executionTeamName) + '))()', 'the ready copy is folded into its team');
  }
  const listed = await listTeams();
  const httpList = await call('GET', '/api/teams');
  const httpNames = (httpList.body as unknown as { teamName: string }[]).map((t) => t.teamName);
  const ours = (names: string[]) =>
    names.filter((name) => name === team || name === copy.executionTeamName).sort();
  assert(listed.includes(team), 'The app must list the team created over HTTP');
  assert.deepEqual(ours(httpNames), ours(listed), 'HTTP and the app must list the same rows');

  // 4. Refusals change nothing: a copy by its own name, a folder that does not exist, and a
  // second project while the first copy is not reconciled (the failed run above).
  const byCopyName = await call('POST', '/api/teams/' + f.nativeA + '/launch', { cwd: f.projectA });
  assert.equal(byCopyName.status, 409, 'Copy by name: ' + JSON.stringify(byCopyName));
  assert.equal(byCopyName.body?.code, 'PROJECT_COPY_NOT_LAUNCHABLE');
  const fixtureIndex = await readFile(f.indexPath, 'utf8');
  const missing = await call('POST', '/api/teams/' + f.logical + '/launch', {
    cwd: path.join(f.root, 'no-such-project'),
  });
  assert.equal(missing.status, 400, 'Missing folder: ' + JSON.stringify(missing));
  assert.equal(await readFile(f.indexPath, 'utf8'), fixtureIndex,
    'A refused launch must not touch the contexts index');
  if (finalState !== 'ready') {
    const elsewhere = await call('POST', '/api/teams/' + team + '/launch', { cwd: f.projectA });
    assert.equal(elsewhere.status, 409, 'Second project: ' + JSON.stringify(elsewhere));
    assert.equal(elsewhere.body?.code, 'TEAM_PROJECT_CONTEXT_RUNNING');
    const after = await readJsonFile<{ contexts: unknown[] }>(path.join(teamDir, 'project-contexts.json'));
    assert.equal(after.contexts.length, 1, 'A refused launch must release its reservation');
  }
  const shared = await call('POST', '/api/teams', {
    teamName: team + '-shared', cwd: f.projectA, projectContextMode: 'shared', members: [],
  });
  assert.equal(shared.status, 201, 'Explicit shared create: ' + JSON.stringify(shared));
  assert.equal(shared.body?.projectContextMode, 'shared');
  return { team, launchStatus: launched.status, finalState, copy: copy.executionTeamName };
}

interface McpTool {
  name: string;
  execute(args: Record<string, unknown>): Promise<unknown>;
}

/**
 * The MCP board tools of an external client on a per-project team, through the real tools of the
 * MCP server (its source), the controller package and the HTTP control API of this app: the board
 * of the project named by projectPath is used and no other; without a project, in a project without
 * history or while a launch is pending there, the call is refused with a code and writes nothing;
 * a project copy named exactly and an ordinary team work as before. The app shows what was written
 * in the project it belongs to. Nothing here reaches the runtime.
 */
async function verifyMcpBoardTools(f: Fixture, http: { team: string; finalState: unknown }) {
  assert(cdp);
  const { registerTools } = await import(
    pathToFileURL(path.join(repoRoot, 'mcp-server', 'src', 'tools', 'index.ts')).href
  ) as { registerTools(server: { addTool(tool: McpTool): void }): void };
  const tools = new Map<string, McpTool>();
  registerTools({ addTool: (tool) => { tools.set(tool.name, tool); } });
  const call = async (name: string, args: Record<string, unknown>) => {
    const tool = tools.get(name);
    assert(tool, 'Missing MCP tool ' + name);
    const result = await tool.execute({ claudeDir: f.claudeRoot, ...args }) as {
      content: { text: string }[];
    };
    return result.content[0].text;
  };
  const refusal = async (name: string, args: Record<string, unknown>) => {
    const outcome = await call(name, args).then(() => null, (error: Error & { code?: string }) => error);
    assert(outcome, name + ' must be refused: ' + JSON.stringify(args));
    return outcome;
  };
  const taskFiles = async (team: string) =>
    (await readdir(path.join(f.claudeRoot, 'tasks', team)).catch(() => [] as string[])).sort();
  const inbox = (team: string, member: string) =>
    readFile(path.join(f.rootTeams, team, 'inboxes', member + '.json'), 'utf8').catch(() => '');
  const indexBefore = await readFile(f.indexPath, 'utf8');
  const logicalTasksBefore = await taskFiles(f.logical);
  const copyBTasksBefore = await taskFiles(f.nativeB);
  const logical = { teamName: f.logical };

  // 1. The board of the project named by projectPath, and only that one.
  await call('task_create', {
    ...logical, projectPath: f.projectA, subject: 'MCP_BOARD_PROJECT_A', createdBy: 'user',
  });
  const listA = await call('task_list', { ...logical, projectPath: f.projectA });
  const listB = await call('task_list', { ...logical, projectPath: f.projectB });
  assert(listA.includes('MCP_BOARD_PROJECT_A') && listA.includes('PROJECT_A_TASK_ONLY'),
    'task_list of project A: ' + listA.slice(0, 400));
  assert(listB.includes('PROJECT_B_TASK_ONLY') && !listB.includes('MCP_BOARD_PROJECT_A'),
    'A task written for project A is listed in project B: ' + listB.slice(0, 400));
  assert.deepEqual(await taskFiles(f.nativeB), copyBTasksBefore, 'Project B got a task file');
  await call('message_send', {
    ...logical, projectPath: f.projectB, from: 'lead', to: 'alice', text: 'MCP_BOARD_MESSAGE_PROJECT_B',
  });
  assert((await inbox(f.nativeB, 'alice')).includes('MCP_BOARD_MESSAGE_PROJECT_B'));
  assert(!(await inbox(f.nativeA, 'alice')).includes('MCP_BOARD_MESSAGE_PROJECT_B'),
    'A message for project B reached project A');

  // 2. Unchanged: a project copy by its exact name, and an ordinary team (a project is ignored).
  // A copy named with a project must be the copy of that project.
  assert((await call('task_list', { teamName: f.nativeA })).includes('MCP_BOARD_PROJECT_A'));
  assert((await call('task_list', { teamName: f.nativeA, projectPath: f.projectA }))
    .includes('MCP_BOARD_PROJECT_A'));
  const mismatch = await refusal('task_list', { teamName: f.nativeB, projectPath: f.projectA });
  assert.equal(mismatch.code, 'PROJECT_MISMATCH', String(mismatch));
  await call('task_create', {
    teamName: f.partnerA, projectPath: f.projectB, subject: 'MCP_BOARD_SHARED_TEAM', createdBy: 'user',
  });
  assert((await call('task_list', { teamName: f.partnerA })).includes('MCP_BOARD_SHARED_TEAM'));

  // 3. Refused, never guessed, and nothing written or reserved.
  const noProject = await refusal('task_create', { ...logical, subject: 'MCP_NO_PROJECT', createdBy: 'user' });
  assert.equal(noProject.code, 'PROJECT_REQUIRED', String(noProject));
  // An MCP client only sees the text: the code leads it.
  assert(noProject.message.startsWith('[PROJECT_REQUIRED] '), noProject.message);
  assert(noProject.message.includes(f.projectA) && noProject.message.includes(f.projectB),
    'The refusal must name the projects of the team: ' + noProject.message);
  const noHistory = await refusal('task_create', {
    ...logical, projectPath: f.projectC, subject: 'MCP_NO_HISTORY', createdBy: 'user',
  });
  assert.equal(noHistory.code, 'NO_PROJECT_HISTORY', String(noHistory));
  if (http.finalState !== 'ready') {
    // The HTTP section left its copy reserved after a failed launch: no launch runs there now,
    // so waiting would not help and the refusal says to launch again.
    const pending = await refusal('task_list', { teamName: http.team, projectPath: f.projectC });
    assert.equal(pending.code, 'PROJECT_LAUNCH_INCOMPLETE', String(pending));
  }
  assert.equal(await readFile(f.indexPath, 'utf8'), indexBefore, 'A board call changed the contexts index');
  assert.deepEqual(await taskFiles(f.logical), logicalTasksBefore, 'The per-project team got a task of its own');
  for (const own of ['config.json', path.join('inboxes', 'alice.json')]) {
    await assert.rejects(readFile(path.join(f.rootTeams, f.logical, own)), { code: 'ENOENT' },
      'The per-project team got a board file: ' + own);
  }

  // 4. The app shows the task in project A, never in project B.
  await waitFor('(async () => (await window.electronAPI.teams.getData(' + JSON.stringify(f.nativeA) +
    ')).tasks.some((t) => t.subject === "MCP_BOARD_PROJECT_A"))()', 'the MCP task in the project A board');
  const subjectsB = await cdp.evaluate('(async () => (await window.electronAPI.teams.getData(' +
    JSON.stringify(f.nativeB) + ')).tasks.map((t) => t.subject))()') as string[];
  assert(!subjectsB.includes('MCP_BOARD_PROJECT_A'), 'The app shows the project A task in project B');
  await selectProject(f, 'project-a');
  await cdp.evaluate('(() => window.__agentTeamsDevStore.getState().openTeamTab(' +
    JSON.stringify(f.logical) + ', ' + JSON.stringify(f.projectA) + '))()');
  await waitFor(visibleTask(f.nativeA, 'MCP_BOARD_PROJECT_A'), 'the MCP task on the project A board');
  await cdp.screenshot(path.join(f.screenshots, 'mcp-board-project-a.png'));
  return { refusals: [noProject.code, noHistory.code, mismatch.code] };
}

/**
 * Cross-team messages to and from a per-project team, through the real app:
 * the picker list, delivery to the copy of the sender's project only, the
 * refusal for a project without history, the copy as a sender, the routes the
 * MCP tools use (through the real controller package) and the badge label.
 */
async function verifyCrossTeam(f: Fixture) {
  assert(cdp);
  const inboxText = (team: string) =>
    readFile(path.join(f.rootTeams, team, 'inboxes', 'lead.json'), 'utf8').catch(() => '');
  const send = (fromTeam: string, toTeam: string, text: string) =>
    'window.electronAPI.crossTeam.send(' +
    JSON.stringify({ fromTeam, fromMember: 'lead', toTeam, text }) + ')';

  const targets = await cdp.evaluate(
    '(async () => (await window.electronAPI.crossTeam.listTargets()).map(t => t.teamName))()'
  ) as string[];
  assert(targets.includes(f.logical), 'Per-project team missing from cross-team targets: ' +
    JSON.stringify(targets));
  assert(!targets.includes(f.nativeA) && !targets.includes(f.nativeB),
    'Project copies leaked into cross-team targets');

  const beforeIndex = await readFile(f.indexPath, 'utf8');
  const sent = await cdp.evaluate(
    '(async () => await ' + send(f.partnerA, f.logical, 'CROSS_TEAM_TO_PROJECT_A') + ')()'
  ) as { toTeam?: string };
  assert.equal(sent.toTeam, f.nativeA, 'A message from project A must go to the project A copy');
  assert((await inboxText(f.nativeA)).includes('CROSS_TEAM_TO_PROJECT_A'));
  assert(!(await inboxText(f.nativeB)).includes('CROSS_TEAM_TO_PROJECT_A'),
    'A message for project A leaked into the project B history');
  assert.equal(await inboxText(f.logical), '', 'The per-project team got an inbox of its own');

  const refused = await ipcOutcome(send(f.partnerC, f.logical, 'CROSS_TEAM_NO_HISTORY'));
  assert(!refused.ok && /has no history in project/.test(refused.error ?? ''),
    'Expected an actionable refusal for a project without history: ' + JSON.stringify(refused));
  assert.equal(await readFile(f.indexPath, 'utf8'), beforeIndex,
    'A cross-team message created or changed a project context');

  const own = await ipcOutcome(send(f.nativeA, f.logical, 'CROSS_TEAM_TO_ITSELF'));
  assert(!own.ok && /same team/.test(own.error ?? ''), 'A copy reached its own team: ' +
    JSON.stringify(own));

  await cdp.evaluate('(async () => await ' +
    send(f.nativeB, f.partnerA, 'CROSS_TEAM_FROM_PROJECT_B') + ')()');
  const partnerInbox = JSON.parse(await inboxText(f.partnerA) || '[]') as
    { from?: string; text?: string }[];
  const fromCopy = partnerInbox.find((row) => row.text?.includes('CROSS_TEAM_FROM_PROJECT_B'));
  // The stored sender stays the copy: a reply to it must reach that copy, not another project.
  assert.equal(fromCopy?.from, f.nativeB + '.lead', 'Reply route lost');

  // The MCP tools run in the controller package, which asks this app over HTTP. The
  // app starts its control API on demand (a launch, the agent connection or the HTTP
  // switch); nothing launched yet, so switch it on and wait until it is published.
  await cdp.evaluate('(async () => { await window.electronAPI.httpServer.start(); return true; })()');
  await waitForJson<{ baseUrl?: string }>(path.join(f.claudeRoot, 'team-control-api.json'),
    (state) => typeof state.baseUrl === 'string' && state.baseUrl.length > 0,
    'published team control API');
  const { createController } = createRequire(import.meta.url)('agent-teams-controller') as {
    createController(options: { teamName: string; claudeDir: string }): {
      crossTeam: {
        listCrossTeamTargets(): Promise<{ teamName: string }[]>;
        sendCrossTeamMessage(flags: { toTeam: string; text: string }): Promise<{ toTeam?: string }>;
      };
    };
  };
  const fromA = createController({ teamName: f.partnerA, claudeDir: f.claudeRoot }).crossTeam;
  const fromC = createController({ teamName: f.partnerC, claudeDir: f.claudeRoot }).crossTeam;
  const mcpTargets = (await fromA.listCrossTeamTargets()).map((target) => target.teamName);
  assert(mcpTargets.includes(f.logical) && !mcpTargets.includes(f.nativeA) &&
    !mcpTargets.includes(f.nativeB), 'MCP targets: ' + JSON.stringify(mcpTargets));
  const mcpSent = await fromA.sendCrossTeamMessage({
    toTeam: f.logical, text: 'MCP_CROSS_TEAM_TO_PROJECT_A',
  });
  assert.equal(mcpSent.toTeam, f.nativeA, 'MCP routing from project A');
  assert((await inboxText(f.nativeA)).includes('MCP_CROSS_TEAM_TO_PROJECT_A'));
  assert(!(await inboxText(f.nativeB)).includes('MCP_CROSS_TEAM_TO_PROJECT_A'));
  await assert.rejects(fromC.sendCrossTeamMessage({ toTeam: f.logical, text: 'MCP_NO_HISTORY' }),
    (error: Error & { code?: string }) => error.code === 'NO_PROJECT_HISTORY');
  assert.equal(await readFile(f.indexPath, 'utf8'), beforeIndex);

  // The partner sees the copy as "<team> · project-b", never as its copy name.
  await selectProject(f, 'project-a');
  await cdp.evaluate('(() => window.__agentTeamsDevStore.getState().openTeamTab(' +
    JSON.stringify(f.partnerA) + ', ' + JSON.stringify(f.projectA) + '))()');
  // Messages open as a list of conversations; cross-team messages live in the team feed.
  await waitFor('(() => { const row = Array.from(document.querySelectorAll(' +
    '"button[aria-label^=\\"Group chat\\"]")).find(el => el.getClientRects().length > 0);' +
    ' if (!row) return false; row.click(); return true; })()', 'team feed conversation row');
  const badge = JSON.stringify('[data-cross-team-badge="' + f.nativeB + '"]');
  await waitFor('Array.from(document.querySelectorAll(' + badge + ')).some(el => ' +
    'el.getClientRects().length > 0 && el.textContent.endsWith(" · project-b") && ' +
    '!el.textContent.includes("ptc-"))', 'cross-team badge with the team and project label');
  await cdp.screenshot(path.join(f.screenshots, 'cross-team-badge.png'));
}

/**
 * Launch settings belong to the team, not to one project copy. Requests have the shape the launch
 * dialog sends (every key, unset ones explicitly undefined). What is chosen for a launch in one
 * project is what the team shows and uses in the others; a provider change drops what belonged to
 * the old provider; an explicit unset clears; trust (skipPermissions) and runtime arguments
 * (extraCliArgs) stay with the project; a schedule runs the settings of the team, not the older
 * ones of its project copy. The fixture runtime denies agents: a launch is accepted, then refused
 * there, and nothing is executed.
 *
 * No lead here uses the OpenCode or Codex provider: on Windows the app runs an OpenCode startup
 * cleanup through the runtime bridge at start-up, the denying fixture fails it, and the app then
 * refuses every OpenCode lead launch for the session (fail closed); Codex needs credentials.
 * Launch settings are provider-agnostic, so the launches here use the Anthropic provider, which
 * the denying runtime accepts and then refuses.
 */
async function verifyLaunchSettings(f: Fixture) {
  assert(cdp);
  const readAuditLength = async () => (await readFile(f.audit, 'utf8')).split('\n').filter(Boolean).length;
  const auditStart = await readAuditLength();
  const metaPath = (name: string) => path.join(f.rootTeams, name, 'team.meta.json');
  const metaOf = (name: string) => readJsonFile<Record<string, unknown>>(metaPath(name));
  const savedByDialog = async () => await cdp!.evaluate(
    'window.electronAPI.teams.getSavedRequest(' + JSON.stringify(f.logical) + ')'
  ) as Record<string, unknown> | null;
  // IPC keeps keys whose value is undefined, JSON does not: write the object literal by hand.
  const literal = (value: Record<string, unknown>) => '{' + Object.entries(value).map(([key, item]) =>
    JSON.stringify(key) + ':' + (item === undefined ? 'undefined' : JSON.stringify(item))).join(',') + '}';
  const dialogRequest = (cwd: string, chosen: Record<string, unknown>, omit: string[]) => {
    const request: Record<string, unknown> = {
      runtimeSelectionVersion: undefined, teamName: f.logical, cwd, prompt: undefined,
      providerId: undefined, providerBackendId: undefined, model: undefined, effort: undefined,
      fastMode: undefined, syncModelsWithLead: undefined, limitContext: undefined,
      skipPermissions: undefined, worktree: undefined, extraCliArgs: undefined, ...chosen,
    };
    for (const key of omit) delete request[key];
    return request;
  };
  // A launch that found the team already starting or running applied nothing: wait and repeat it,
  // so a step never counts as done (or as accepted) because of a race with the previous one.
  const launch = async (cwd: string, chosen: Record<string, unknown>, omit: string[] = []) => {
    const deadline = Date.now() + SCHEDULED_RUN_SETTLE_MS;
    for (;;) {
      const outcome = await ipcOutcome('window.electronAPI.teams.launchTeam(' +
        literal(dialogRequest(cwd, chosen, omit)) + ')');
      const response = outcome.value ?? {};
      const appliedNothing = outcome.ok && (
        response.launchStatus === 'already_running' || response.launchStatus === 'already_launching' ||
        response.alreadyRunning === true || response.alreadyLaunching === true);
      const transient = appliedNothing ||
        (!outcome.ok && /running|starting|launching|stop|reconcil/i.test(outcome.error ?? ''));
      if (!transient || Date.now() > deadline) {
        return appliedNothing ? { ok: false, error: 'applied nothing: ' + JSON.stringify(response) } : outcome;
      }
      await pause(1_000);
    }
  };
  const definitionWhere = (predicate: (meta: Record<string, unknown>) => boolean, label: string) =>
    waitForJson(metaPath(f.logical), predicate, label);

  // Older copies carry settings of their own from earlier launches; the definition has none yet.
  const before = await metaOf(f.logical);
  assert(!('model' in before) && !('effort' in before), 'The fixture definition starts without launch settings');
  for (const alias of [f.nativeA, f.nativeB]) {
    const { launchIdentity: _identity, ...rest } = await metaOf(alias);
    await json(metaPath(alias), {
      ...rest, providerId: 'anthropic', model: 'stale-model', effort: 'low',
      ...(alias === f.nativeB ? { extraCliArgs: '--own-to-project-b' } : {}),
    });
  }

  // 1. A launch in project A: the team keeps what was chosen, but not trust or runtime arguments.
  noteStage('launch-settings:first-a');
  const first = await launch(f.projectA, {
    providerId: 'anthropic', model: 'opus', effort: 'high', limitContext: true,
    skipPermissions: true, extraCliArgs: '--max-turns 5',
  });
  assert(first.ok, 'The launch in project A must be accepted: ' + JSON.stringify(first));
  const afterFirst = await definitionWhere((meta) => meta.model === 'opus',
    'launch settings saved into the team definition');
  assert.equal(afterFirst.effort, 'high');
  assert.equal(afterFirst.limitContext, true);
  assert.equal(afterFirst.providerId, 'anthropic');
  assert(!('skipPermissions' in afterFirst), 'Trust of one project must not enter the team definition');
  assert(!('extraCliArgs' in afterFirst), 'Runtime arguments of one project must not enter the team definition');
  assert.equal(afterFirst.projectContextMode, 'per_project', 'The definition keeps its history mode');
  assert.equal((await savedByDialog())?.model, 'opus',
    'The launch dialog reads the saved settings of the team, so it shows what project A chose');
  // What is project-owned went to the copy that was launched (a schedule of project A reads it there).
  const copyA = await waitForJson(metaPath(f.nativeA),
    (meta) => meta.extraCliArgs === '--max-turns 5' && meta.skipPermissions === true,
    'trust and runtime arguments are saved in the launched copy of project A');
  assert.equal(copyA.model, 'opus', 'and so are the team settings');

  // 2. A launch in project B that changes them: the team and the launched copy follow, the
  // runtime arguments of project B stay its own, and the copy of project A is now behind the team.
  noteStage('launch-settings:second-b');
  const second = await launch(f.projectB, {
    providerId: 'anthropic', model: 'sonnet', effort: 'medium', limitContext: true,
    extraCliArgs: '--own-to-project-b', skipPermissions: false,
  });
  assert(second.ok, 'The launch in project B must be accepted: ' + JSON.stringify(second));
  await definitionWhere((meta) => meta.model === 'sonnet' && meta.effort === 'medium',
    'the change made in project B is saved into the team');
  assert.equal((await savedByDialog())?.model, 'sonnet');
  const copyB = await waitForJson(metaPath(f.nativeB),
    (meta) => meta.model === 'sonnet' && meta.effort === 'medium',
    'the launched copy of project B has the settings it was launched with');
  assert.notEqual(copyB.skipPermissions, true, 'Trust of project A must not reach project B');
  assert.equal(copyB.extraCliArgs, '--own-to-project-b', 'Project B keeps its own runtime arguments');
  assert(!('extraCliArgs' in await metaOf(f.logical)), 'Runtime arguments still must not be in the team');
  assert.equal((await metaOf(f.nativeA)).model, 'opus', 'The copy of project A is behind the team');

  // 3. An explicit unset goes back to the default for the whole team; the rest is kept.
  noteStage('launch-settings:unset-b');
  const third = await launch(f.projectB, {
    providerId: 'anthropic', model: 'sonnet', effort: undefined, limitContext: true,
    extraCliArgs: '--own-to-project-b', skipPermissions: false,
  });
  assert(third.ok, 'The launch that unsets the effort must be accepted: ' + JSON.stringify(third));
  const unset = await definitionWhere((meta) => !('effort' in meta) && meta.model === 'sonnet',
    'the unset effort is cleared in the team');
  assert.equal(unset.limitContext, true);

  // 4. A schedule in project A runs the settings of the team, not the older ones of its copy. The
  // runtime records what it was launched with in the copy: with the stale model of the copy
  // ("opus") it would write that back; the model of the team is "sonnet".
  noteStage('launch-settings:schedule-a');
  const { launchIdentity: _staleIdentity, ...copyABehind } = await metaOf(f.nativeA);
  await json(metaPath(f.nativeA), copyABehind);
  const schedule = await ipcOutcome('window.electronAPI.schedules.create(' + JSON.stringify({
    teamName: f.logical, executionMode: 'agent', taskFirst: true, reviewedSavedPrompt: true,
    label: 'SCHEDULE_AFTER_B', cronExpression: '0 9 * * 1-5', timezone: 'UTC',
    launchConfig: { cwd: f.projectA, prompt: 'SCHEDULED_AFTER_B_PROMPT', providerId: 'anthropic' },
  }) + ')');
  assert(schedule.ok, 'The schedule for project A must be accepted: ' + JSON.stringify(schedule));
  const schedulesFile = path.join(f.claudeRoot, 'agent-teams-schedules', 'schedules.json');
  const isOurs = (item: StoredSchedule) => (item as { label?: string }).label === 'SCHEDULE_AFTER_B';
  const stored = (await waitForJson<StoredSchedule[]>(schedulesFile, (list) => list.some(isOurs),
    'the schedule is stored')).find(isOurs);
  assert(stored);
  const copyAMeta = await waitForScheduledLaunch(f, stored.id, metaPath(f.nativeA));
  assert.equal(copyAMeta.model, 'sonnet',
    'The scheduled launch must run the model of the team: ' + JSON.stringify(copyAMeta).slice(0, 300));
  assert(!('effort' in copyAMeta), 'and its unset effort, not the older one of the copy');
  assert.equal(copyAMeta.extraCliArgs, '--max-turns 5',
    'The schedule of project A runs with the runtime arguments that project A launched with');

  // 5. A provider change drops what belonged to the old provider even where the request does not
  // state it (model and effort are left out, limitContext is unset as the dialog sends it for
  // another provider). Another provider cannot be launched here without credentials, so the team
  // is seeded as if its last launch had been on one: the part under test is what a launch does to
  // the saved settings it finds.
  noteStage('launch-settings:provider-change-b');
  await json(metaPath(f.logical), {
    ...(await metaOf(f.logical)), providerId: 'codex', model: 'codex-model', effort: 'medium',
    limitContext: true,
  });
  const changed = await launch(f.projectB, { providerId: 'anthropic' }, ['model', 'effort']);
  assert(changed.ok, 'The launch that changes the provider must be accepted: ' + JSON.stringify(changed));
  const afterChange = await definitionWhere((meta) => meta.providerId === 'anthropic',
    'the provider change is saved into the team');
  for (const key of ['model', 'effort', 'limitContext']) {
    assert(!(key in afterChange), key + ' of the old provider must be dropped: ' + JSON.stringify(afterChange));
  }

  // Nothing but launches of the copies and read-only runtime queries reached the denying runtime.
  const audit = (await readFile(f.audit, 'utf8')).split('\n').filter(Boolean)
    .slice(auditStart).map((line) => JSON.parse(line) as string[]);
  const allowed = (args: string[]) => (args.includes('--print') && args.includes('stream-json')) ||
    (args[0] === 'runtime' && ['status', 'providers', 'opencode-command'].includes(args[1])) ||
    isAuthStatusQuery(args) || (args[0] === 'model' && args[1] === 'list');
  const unexpected = audit.filter((args) => !allowed(args));
  assert.equal(unexpected.length, 0, 'Unexpected runtime calls in the launch settings section: ' +
    JSON.stringify(unexpected.map((args) => args.slice(0, 2))));
}

/** Fire the schedule until a run reaches the copy of project A (it may meet a copy still stopping). */
async function waitForScheduledLaunch(f: Fixture, scheduleId: string, copyMeta: string) {
  const runsFile = path.join(f.claudeRoot, 'agent-teams-schedules', 'runs', scheduleId + '.json');
  const deadline = Date.now() + 3 * SCHEDULED_RUN_SETTLE_MS;
  let attempts = 0;
  while (Date.now() < deadline) {
    attempts += 1;
    await ipcOutcome('window.electronAPI.schedules.triggerNow(' + JSON.stringify(scheduleId) + ')');
    const runs = await waitForJson<StoredRun[]>(runsFile,
      (list) => list.length >= attempts && !['pending', 'warming_up', 'warm', 'running'].includes(list[0].status),
      'the scheduled run is recorded', SCHEDULED_RUN_SETTLE_MS);
    const meta = await readJsonFile<Record<string, unknown>>(copyMeta);
    if (runs[0].executionTeamName === f.nativeA && meta.launchIdentity) return meta;
    await pause(4_000);
  }
  throw new Error('The scheduled run never reached the copy of project A');
}


/** Real desktop budget settings, owned-alias accounting, card update and ordinary
 * Host Launch UI admission, retaining the existing denying-runtime audit. */
async function verifyBudgetEnforcement(f: Fixture) {
  assert(cdp);
  await selectProject(f, 'project-a');
  await cdp.evaluate('window.__agentTeamsDevStore.getState().openTeamsTab()');
  const card = 'Array.from(document.querySelectorAll("div[role=button][data-team-name]")).find(e => ' +
    'e.getAttribute("data-team-name") === ' + JSON.stringify(f.logical) +
    ' && e.getClientRects().length > 0)';
  await waitFor('Boolean(' + card + ')', 'logical team card for budget enforcement');
  const blockedLabel = 'Budget limit reached - launches blocked: 100 / 100';
  const blockedCard = 'Boolean((' + card + ')?.querySelector(' +
    JSON.stringify('[aria-label="' + blockedLabel + '"]') + '))';
  assert.equal(await cdp.evaluate(blockedCard), false, 'No budget card before configuring a limit');

  const teamId = 'team:' + f.logical;
  const save = async (settings: Record<string, unknown>) => cdp!.evaluate(
    '(async () => { const api = window.electronAPI.tokenUsage; const previous = await api.getBudgetSettings();' +
    'return api.updateBudgetSettings({teamIdentityVersion:1,expectedUpdatedAt:previous.updatedAt ?? null,' +
    'settings:' + JSON.stringify(settings) + '}); })()'
  );
  const budget = { monthlyTokenLimit: 100, thresholds: [80, 100], notificationsEnabled: false,
    onExceeded: 'block_launch' };
  const saved = await save({ teams: { [teamId]: budget } }) as { teams?: Record<string, unknown> };
  assert.deepEqual(saved.teams?.[teamId], budget, 'Real preload budget settings round-trip');
  const persisted = await readJsonFile<{ settings: { teams: Record<string, unknown> } }>(
    path.join(f.env.AGENT_TEAMS_ELECTRON_USER_DATA_DIR, 'data', 'token-usage', 'budget-settings.json'));
  assert.deepEqual(persisted.settings.teams[teamId], budget, 'Budget persisted in isolated profile');
  const status = await cdp.evaluate('window.electronAPI.tokenUsage.getBudgetStatus()') as {
    targets: { id: string; onExceeded?: string; metrics: { metric: string; value: number | null; limit: number }[] }[];
  };
  const target = status.targets.find(t => t.id === teamId);
  assert.equal(target?.onExceeded, 'block_launch');
  const tokens = target?.metrics.find(m => m.metric === 'tokens');
  assert.equal(tokens?.value, 100, 'Owned execution alias usage attributed to logical team');
  assert.equal(tokens?.limit, 100);
  await waitFor(blockedCard, 'live blocked budget indicator on the logical team card');
  await cdp.screenshot(path.join(f.screenshots, 'budget-blocked.png'));

  const readAudit = async () => (await readFile(f.audit, 'utf8')).trim().split('\n').filter(Boolean)
    .map((line) => JSON.parse(line) as string[]);
  const auditStart = (await readAudit()).length;
  const openLaunch = '(' + card + ')?.querySelector("button[aria-label=\\"Launch Team\\"]")';
  await waitFor('Boolean(' + openLaunch + ')', 'ordinary Launch action on the budgeted team');
  await cdp.evaluate('(() => { ' + openLaunch + '.click(); return true; })()');
  // The ordinary stopped-Team action performs its existing detached import. Observe
  // the resulting selection in the real dialog; never manufacture a Host handle.
  const dialog = 'document.querySelector("[role=dialog]")';
  const selectedHost = 'Array.from((' + dialog + ')?.querySelectorAll("span") ?? [])' +
    '.map((span) => span.textContent?.trim()).find((text) => text?.startsWith("host-team:"))';
  await waitFor('(() => { const title = (' + dialog + ')?.querySelector("h2")?.textContent ?? "";' +
    'if (/original runtime|Team Launch unavailable|import held/i.test(title))' +
    ' throw new Error("Ordinary Host Launch did not acquire its original stopped Team");' +
    'return Boolean(' + selectedHost + '); })()', 'captured Host selection in the ordinary Launch dialog');
  const selection = await cdp.evaluate(selectedHost);
  assert.equal(typeof selection, 'string', 'The ordinary dialog must expose its captured selection');
  assert.match(String(selection), /^host-team:.+$/, 'The ordinary dialog must retain a Host selection');
  assert.notEqual(selection, 'host-team:' + f.logical, 'A team name is not a captured handle');
  const hostCard = 'Array.from(document.querySelectorAll("div[role=button][data-team-name]"))' +
    '.find((row) => row.getClientRects().length > 0 && row.getAttribute("data-team-name") === ' +
    JSON.stringify(selection) + ')';
  const hostBlockedCard = 'Boolean((' + hostCard + ')?.querySelector(' +
    JSON.stringify('[aria-label="' + blockedLabel + '"]') + '))';
  await waitFor(hostBlockedCard, 'the same logical budget on the captured Host card');
  await waitFor('/TEAM_BUDGET_BLOCKED.*monthly budget reached/.test((' + dialog + ')?.innerText ?? "")',
    'the actual exhausted-budget refusal in ordinary Host Launch');
  assert.match(String(await cdp.evaluate('(' + dialog + ')?.innerText')),
    /TEAM_BUDGET_BLOCKED.*monthly budget reached/);
  const submit = 'Array.from((' + dialog + ')?.querySelectorAll("button") ?? [])' +
    '.find((button) => button.textContent?.trim() === "Launch Team")';
  assert.equal(await cdp.evaluate('Boolean((' + submit + ')?.disabled)'), true,
    'The exhausted budget must leave the ordinary Launch action disabled');
  const nativeEffects = (await readAudit()).slice(auditStart).filter((args) =>
    !isAuthStatusQuery(args) &&
    (args[0] !== 'runtime' || !['status', 'providers', 'opencode-command'].includes(args[1])));
  assert.equal(nativeEffects.length, 0, 'Budgeted Host Launch must not call the instrumented denying runtime');
  await cdp.screenshot(path.join(f.screenshots, 'budget-host-launch-blocked.png'));
  await cdp.evaluate('(() => { const close = Array.from((' + dialog + ')?.querySelectorAll("button") ?? [])' +
    '.find((button) => button.textContent?.trim() === "Close");' +
    'if (!close || close.disabled) throw new Error("Ordinary Launch close is unavailable");' +
    'close.click(); return true; })()');
  await waitFor('!document.querySelector("[role=dialog]")', 'budgeted Host Launch closed');

  await save({});
  await waitFor('Boolean(' + hostCard + ') && !(' + hostBlockedCard + ')',
    'card budget indicator removed after clearing the limit');
  const cleared = await cdp.evaluate('window.electronAPI.tokenUsage.getBudgetStatus()') as {
    targets: { id: string }[];
  };
  assert(!cleared.targets.some(t => t.id === teamId), 'Cleared budget is no longer active');
  // The existing strict pre-schedule audit below also verifies that neither
  // the denied launch nor clearing the budget invoked a provider runtime.
}

async function run() {
  const f = await fixture();
  let success = false;
  try {
    noteStage('startup');
    await start(f);
    // On hosted Windows and macOS, the real renderer can exceed 60 s.
    // macOS failure evidence showed the workspace splash still preparing at
    // 55 s. Keep the existing bounded readiness gate and all scenario assertions.
    const rendererStartupBudgetMs = process.platform === 'linux' ? 60_000 : 180_000;
    await waitFor(
      'window.electronAPI?.teams && window.__agentTeamsDevStore',
      'renderer bridge',
      rendererStartupBudgetMs
    );
    await waitFor(
      '(async () => Boolean((await window.electronAPI.startup.getStatus()).ready))()',
      'app startup',
      rendererStartupBudgetMs
    );
    const beforeIndex = await readFile(f.indexPath, 'utf8');
    noteStage('native-history');
    await verifyNative(f);
    assert.equal(await readFile(f.indexPath, 'utf8'), beforeIndex,
      'Read-only project navigation mutated durable context mapping');
    noteStage('attention-navigation');
    await verifyAttentionProjectNavigation(f);
    noteStage('ui-history');
    await verifyUi(f);
    noteStage('alias-redirect');
    await verifyAliasRedirect(f);
    noteStage('definition-edit');
    await verifyDefinitionEdit(f);
    noteStage('member-settings');
    await verifyMemberSettings(f);
    noteStage('review-flow');
    await verifyTeamReviewFlow(f);
    noteStage('cross-team');
    await verifyCrossTeam(f);
    const readAudit = async () => (await readFile(f.audit, 'utf8')).trim().split('\n').filter(Boolean)
      .map((line) => JSON.parse(line) as string[]);
    const auditBeforeSchedule = (await readAudit()).length;
    noteStage('schedules');
    const scheduledRun = await verifySchedules(f);
    // Even in CI, never launch an actual provider or substitute test credentials.
    // Only the scheduled launch of the stopped project copy may reach the denying runtime.
    const fullAudit = await readAudit();
    assert.equal(scheduledRun.status, 'skipped');
    const audit = fullAudit.slice(0, auditBeforeSchedule);
    const afterSchedule = fullAudit.slice(auditBeforeSchedule);
    const isLaunch = (args: string[]) => args.includes('--print') && args.includes('stream-json');
    const isReadOnly = (args: string[]) =>
      (args[0] === 'runtime' && ['status', 'providers', 'opencode-command'].includes(args[1])) ||
      isAuthStatusQuery(args) || (args[0] === 'model' && args[1] === 'list');
    const scheduledLaunchCount = afterSchedule.filter(isLaunch).length;
    const runtimeCommandHeads = afterSchedule.map((args) => args.slice(0, 2).map((token) =>
      /^(?:--?)?[a-zA-Z][a-zA-Z0-9-]{0,32}$/.test(token) ? token : '[redacted]'));
    const summary = scheduledRun.summary ?? '';
    const summaryClass = summary.startsWith('Task saved; selected agent did not become ready')
      ? 'agent-not-ready'
      : summary.startsWith('Task saved; team launch failed') ? 'team-launch-failed' : 'other';
    assert.equal(scheduledLaunchCount, 1,
      'The scheduled run must reach the runtime with exactly one launch of the project copy; ' +
      JSON.stringify({ status: scheduledRun.status, summaryClass, runtimeCommandHeads }));
    const unexpectedAfter = afterSchedule.filter((args) => !isLaunch(args) && !isReadOnly(args));
    assert.equal(unexpectedAfter.length, 0, 'Unexpected runtime calls after the scheduled run: ' +
      JSON.stringify(unexpectedAfter.map((args) => args.slice(0, 2).map((token) =>
        /^(?:--?)?[a-zA-Z][a-zA-Z0-9-]{0,32}$/.test(token) ? token : '[redacted]'))));
    // Startup probes may query runtime read-only capabilities; any provider or
    // team launch command is forbidden by the synthetic runtime fixture.
    const unexpected = audit.filter((args) => !isAuthStatusQuery(args) &&
      (args[0] !== 'runtime' || !['status', 'providers', 'opencode-command'].includes(args[1]))
    );
    // Preserve the strict deny policy. Report only command/subcommand tokens,
    // never full argv, user paths, provider settings or possible credentials.
    const commandHeads = unexpected.map((args) =>
      args.slice(0, 2).map((token) =>
        /^(?:--?)?[a-zA-Z][a-zA-Z0-9-]{0,32}$/.test(token) ? token : '[redacted]')
    );
    assert.equal(unexpected.length, 0,
      'Unexpected native model/provider lifecycle call: ' + JSON.stringify(commandHeads));
    // After the strict audit above: the launches of these sections reach the denying runtime on purpose.
    noteStage('launch-settings');
    await verifyLaunchSettings(f);
    // The runtime child writes its audit line a moment after a launch: wait until the audit of the
    // previous section stops growing, so a late line of it is not counted for the next section.
    const settledAuditLength = async (previousSection: string) => {
      let length = (await readAudit()).length;
      for (let stableSince = Date.now(), giveUpAt = Date.now() + 60_000; Date.now() - stableSince < 5_000;) {
        assert(Date.now() < giveUpAt, 'The runtime audit kept growing after ' + previousSection);
        await pause(500);
        const current = (await readAudit()).length;
        if (current !== length) [length, stableSince] = [current, Date.now()];
      }
      return length;
    };
    const auditBeforeHttp = await settledAuditLength('the launch settings section');
    noteStage('http-create-launch');
    const httpLaunch = await verifyHttpCreateAndLaunch(f);
    const afterHttp = (await readAudit()).slice(auditBeforeHttp);
    assert(afterHttp.filter(isLaunch).length <= 2,
      'The HTTP launch and its retry may reach the runtime only for their one project copy');
    assert.equal(afterHttp.filter((args) => !isLaunch(args) && !isReadOnly(args)).length, 0,
      'Unexpected runtime calls after the HTTP launch');
    const auditBeforeBoard = await settledAuditLength('the HTTP section');
    noteStage('mcp-board');
    const mcpBoard = await verifyMcpBoardTools(f, httpLaunch);
    // Board tools read and write files only: nothing of them may reach the runtime.
    const afterBoard = (await readAudit()).slice(auditBeforeBoard);
    assert.equal(afterBoard.filter((args) => !isReadOnly(args)).length, 0,
      'Unexpected runtime calls from the MCP board tools: ' + JSON.stringify(afterBoard.map((args) =>
        args.slice(0, 2).map((token) => /^(?:--?)?[a-zA-Z][a-zA-Z0-9-]{0,32}$/.test(token) ? token : '[redacted]'))));
    // Ordinary Launch performs a durable detached Host import. Keep it last so
    // the preceding source-history scenarios retain their original fixture identity.
    await settledAuditLength('the MCP board section');
    noteStage('budget-enforcement');
    await verifyBudgetEnforcement(f);
    success = true;
    console.log(JSON.stringify({
      ok: true, scope: 'real Electron / typed preload / main / native task + inbox / Attention Inbox project B-A direct navigation / A-B-A / renderer reload / edit the per-project team definition / member settings of a per-project team / one review flow of a per-project team, its project boards and a new copy / cross-team messages (IPC, controller over HTTP, badge) / schedules of a per-project team / launch settings kept by the team / HTTP create and launch of a per-project team / MCP board tools of a per-project team',
      team: f.logical, sandbox: f.root, screenshotDir: f.screenshots,
      providerExecution: false, scheduledRun: { status: scheduledRun.status, summary: scheduledRun.summary },
      httpLaunch, mcpBoard, budgetEnforcement: 'ordinary Host Launch UI and card; owned alias; monthly refusal; no denying-runtime effect; cleared limit',
    }, null, 2));
  } catch (error) {
    const diagnostics = failureDiagnostics();
    await cdp?.screenshot(path.join(f.screenshots, 'failure.png')).catch(() => undefined);
    await json(path.join(f.screenshots, 'failure.json'), {
      error: String(error), diagnostics, logs: logs.slice(-80),
      visibleBody: await cdp?.evaluate('document.body?.innerText').catch(() => null),
    });
    throw error;
  } finally {
    // macOS can keep DevTools open even after all E2E assertions passed.
    // Stop only our detached Electron process group before closing its CDP link.
    let teardownFinished = false;
    const cleanupWatchdog = setTimeout(() => {
      console.error('[project-history-e2e] lingering handles after teardown; exiting harness');
      process.exit(teardownFinished && success ? 0 : 1);
    }, 15_000);
    if (app?.pid) {
      try {
        if (process.platform === 'win32') {
          spawnSync('taskkill', ['/pid', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
        } else {
          process.kill(-app.pid, 'SIGTERM');
        }
      } catch { /* owned app already exited */ }
    }
    // An unresponsive DevTools close must never consume the CI job timeout.
    await Promise.race([
      cdp?.close().catch(() => undefined) ?? Promise.resolve(),
      pause(2_000),
    ]);
    app?.stdout?.destroy();
    app?.stderr?.destroy();
    app?.unref();
    if (success && !keep && process.env.PROJECT_TEAM_E2E_REMOVE_FIXTURE === '1') {
      await rm(f.root, { recursive: true, force: true });
    }
    teardownFinished = true;
    // Unref only after cleanup: failures cannot silently exit before reporting.
    cleanupWatchdog.unref();
  }
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
