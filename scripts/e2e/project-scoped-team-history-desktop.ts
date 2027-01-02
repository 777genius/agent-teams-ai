#!/usr/bin/env -S pnpm exec tsx
/**
 * Real Electron -> original Host -> project-family smoke, using disposable data.
 * The normal pinned Claude SDK reaches only the owned loopback model fixture.
 * This qualifies project affinity; the separate native OpenCode lanes remain required.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { lstat, mkdir, mkdtemp, open, readdir, readFile, readlink, realpath, rm, writeFile } from 'node:fs/promises';
import { constants, createReadStream, writeSync, type BigIntStats } from 'node:fs';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// @ts-expect-error The existing shared CDP transport has no TypeScript declaration.
import { CdpClient, isCdpCommandTimeout } from './comment-notification/cdp.mjs';
// @ts-expect-error The existing closed failure collector has no TypeScript declaration.
import { readCreateCheckDiagnostics } from './opencode-diagnostics/real-runtime-diagnostics.mjs';
import { startGroupChatModelServer, type Json as ModelRequest } from './group-chat-model-server.ts';
import { DefaultProcessLedger, stopUnregisteredApp, type ProcessIdentity } from './anthropic-compatible-status/packaged-default-processes.ts';
// @ts-expect-error Existing shared JavaScript native identity controls have no declarations.
import { nativeIdentityCommand, captureWindowsNativeActor, readDefaultWindowsHostSelection } from './windows-product-native-identity.mjs';
import { createHistoryWorkSyncReplicaObservation, projectHistoryScheduleImportFailure, projectHistorySourceArchiveFailure,
  type HistoryWorkSyncReplicaObservation } from '../legacy-agent-host/desktop-backend-failures.ts';
import { createDesktopUiControls, desktopJsLiteral } from '../legacy-agent-host/desktop-ui-controls.ts';
import { projectScheduleRunStatus } from './project-history-schedule-status.ts';
import { projectHistoryImportOutput, readHistoryImportDiagnostic, type HistoryImportDiagnosticWindow } from '../legacy-agent-host/desktop-retained-open-diagnostics.ts';
import { parseHostTeamSelectionKey } from '../../src/features/agent-backend/contracts/teamSelection.ts';
import { parseHostTeamRunId } from '../../src/features/agent-backend/contracts/teamRunSelection.ts';
import type { BackendActivitySnapshot, BackendCommandReceipt, BackendLaunchSnapshot, BackendRosterConfiguration,
  BackendRuntimeSnapshot, BackendTeamSnapshot } from '../../src/features/agent-backend/contracts/index.ts';
import type { BackendProjectContextSnapshot } from '../../src/features/agent-backend/contracts/projectContext.ts';
import type { BackendReviewFlowView } from '../../src/features/agent-backend/contracts/reviewFlow.ts';
import type { BackendQueuedUserMessages } from '../../src/features/agent-backend/contracts/teamLifecycle.ts';
import type { ConnectionInfoV1 } from '../../src/features/external-agent-connection/contracts/index.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const keep = process.env.PROJECT_TEAM_E2E_KEEP === '1';
const logs: string[] = [];
const importOutput: string[] = [];
let importOutputBytes = 0, importOutputOverflow = false;
let app: ChildProcess | undefined;
let debuggerPort: number | null = null;
let originalBrowserWebSocket: string | null = null;
let lastReconnectMs = 0;
const nativeProcesses = new DefaultProcessLedger();
let model: Awaited<ReturnType<typeof startGroupChatModelServer>> | undefined;
let externalMcpClient: HistoryMcpClient | undefined;
let externalMcpConnection: Awaited<ReturnType<typeof connectHistoryMcp>> | undefined;
let neverCapturedMcpRefusal: string | undefined;
let cdp: {
  evaluate(expression: string, timeoutMs?: number): Promise<unknown>;
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  screenshot(file: string): Promise<void>;
  close(): Promise<void>;
} | undefined;
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const LAUNCH_ADMISSION_EVALUATE_MS = 120_000;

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
type DiagnosticOperation = (typeof diagnosticOperations)[number][1] | 'renderer-evaluate' | 'renderer-bridge';
let diagnosticStage: { label: DiagnosticStage; startedAtMs: number } = {
  label: 'startup', startedAtMs: Date.now(),
};
interface DiagnosticEvaluation {
  label: DiagnosticOperation; startedAtMs: number; finishedAtMs?: number;
  outcome: 'pending' | 'fulfilled' | 'rejected';
  connectionOrdinal: number; attemptNumber: number; fulfilledBefore: number; bridgeResult?: boolean;
}
interface RendererBridgeResult {
  teams: boolean; store: boolean; storeObserved: boolean; ready: boolean;
}
const rendererBridgeExpression =
  '(async () => { let teams, store; const ready = Boolean(await ' +
  '((teams = window.electronAPI?.teams) && (store = window.__agentTeamsDevStore))); ' +
  'return { teams: !!teams, store: !!store, storeObserved: !!teams, ready }; })()';
let lastEvaluation: DiagnosticEvaluation | null = null;
let lastCompletedRendererBridge: (RendererBridgeResult & {
  connectionOrdinal: number; attemptNumber: number; startedAtMs: number; finishedAtMs: number;
}) | null = null;
let observedConnectionCount = 0;

function readRendererBridgeResult(value: unknown): RendererBridgeResult | null {
  if (!value || typeof value !== 'object') return null;
  const result = value as Record<string, unknown>;
  if (Object.keys(result).length !== 4 ||
    typeof result.teams !== 'boolean' || typeof result.store !== 'boolean' ||
    typeof result.storeObserved !== 'boolean' || typeof result.ready !== 'boolean') return null;
  return { teams: result.teams, store: result.store, storeObserved: result.storeObserved, ready: result.ready };
}

function noteStage(label: DiagnosticStage): void {
  diagnosticStage = { label, startedAtMs: Date.now() };
  lastEvaluation = null;
  lastCompletedRendererBridge = null;
  if (label === 'schedules') {
    importOutput.length = 0; importOutputBytes = 0; importOutputOverflow = false;
  }
}

/** Record fixed labels only: never serialize renderer expressions or IPC arguments. */
function observeEvaluations(client: NonNullable<typeof cdp>): NonNullable<typeof cdp> {
  const connectionOrdinal = ++observedConnectionCount;
  let attempts = 0, fulfilled = 0;
  const evaluate = client.evaluate.bind(client);
  client.evaluate = async (...args: [expression: string, timeoutMs?: number]) => {
    const [expression] = args;
    // On hosted Windows a renderer IPC read can queue in Main behind a slow Launch admission;
    // the 30 s CDP default then expires while the renderer itself stays responsive.
    if (args[1] === undefined && globalThis.process?.platform === 'win32') args[1] = 90_000;
    const bridge = expression === rendererBridgeExpression;
    const operation: DiagnosticEvaluation = {
      label: bridge ? 'renderer-bridge' :
        diagnosticOperations.find(([prefix]) => expression.includes(prefix))?.[1]
          ?? 'renderer-evaluate',
      connectionOrdinal, attemptNumber: ++attempts, fulfilledBefore: fulfilled,
      startedAtMs: Date.now(), outcome: 'pending',
    };
    lastEvaluation = operation;
    let bridgeResult: RendererBridgeResult | null = null;
    try {
      const result = await evaluate(...args);
      operation.outcome = 'fulfilled';
      fulfilled += 1;
      bridgeResult = bridge ? readRendererBridgeResult(result) : null;
      if (bridgeResult) operation.bridgeResult = bridgeResult.ready;
      return result;
    } catch (error) {
      operation.outcome = 'rejected';
      lastEvaluation = operation;
      throw error;
    } finally {
      operation.finishedAtMs = Date.now();
      if (bridgeResult) lastCompletedRendererBridge = {
        ...bridgeResult, connectionOrdinal, attemptNumber: operation.attemptNumber,
        startedAtMs: operation.startedAtMs, finishedAtMs: operation.finishedAtMs,
      };
    }
  };
  return client;
}

function failureDiagnostics() {
  const now = Date.now();
  return {
    stage: diagnosticStage.label,
    stageElapsedMs: Math.max(0, now - diagnosticStage.startedAtMs),
    lastCompletedRendererBridge: lastCompletedRendererBridge ? { ...lastCompletedRendererBridge } : null,
    operation: lastEvaluation ? {
      label: lastEvaluation.label,
      outcome: lastEvaluation.outcome,
      connectionOrdinal: lastEvaluation.connectionOrdinal,
      attemptNumber: lastEvaluation.attemptNumber,
      fulfilledBefore: lastEvaluation.fulfilledBefore,
      bridgeResult: lastEvaluation.bridgeResult,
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
      name: 'team-lead', agentId: 'team-lead@' + name, agentType: 'team-lead',
      role: 'Lead', providerId: 'anthropic',
      model: 'claude-sonnet-4-6', joinedAt, cwd: projectA,
    },
    {
      name: 'alice', agentId: 'alice@' + name, agentType: 'developer',
      role: 'Developer', providerId: 'anthropic',
      model: 'claude-sonnet-4-6', joinedAt, cwd: projectA,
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
    projectContextMode: 'per_project', providerId: 'anthropic',
    prompt: 'Disposable project-affinity fixture. No external network or user project work.',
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
      leadAgentId: 'team-lead@' + alias, members: ownMembers, projectPath: cwd,
      projectPathHistory: [cwd],
      // Existing backup identity keeps periodic backup from initializing this archive fixture.
      _backupIdentityId: randomUUID(),
    });
    await json(path.join(teamDir, 'team.meta.json'), {
      version: 1, cwd, createdAt: joinedAt, projectContextMode: 'shared', providerId: 'anthropic',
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
      leadAgentId: 'team-lead@' + partner, members: ownMembers, projectPath: cwd,
      projectPathHistory: [cwd],
      // Existing backup identity keeps periodic backup from initializing this archive fixture.
      _backupIdentityId: randomUUID(),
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
    screenshots, contexts, host: undefined as HistoryHostFamily | undefined,
    archive: undefined as Map<string, string> | undefined,
    workSyncReplicas: undefined as (HistoryWorkSyncReplicaObservation | null)[] | undefined,
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

interface HistoryHostTeam { key: string; name: string; workContextId?: string; projectPath?: string }
interface HistoryHostFamily { logical: HistoryHostTeam; a: HistoryHostTeam; b: HistoryHostTeam }
interface NativeObservation {
  team: string; member: string; project: string; model: string;
  launch: BackendLaunchSnapshot; processes: ProcessIdentity[]; custodians: ProcessIdentity[]; input: string;
}
const nativeObservations: NativeObservation[] = [];
const modelProbeObservations: string[] = [];
let nativeSelection: {
  nativePath: string; nativeSha256: string; nodePath: string; storageRoot: string; host: ProcessIdentity; main: ProcessIdentity;
  windows?: { native: { path: string }; broker: { path: string };
    readConnectionReference(projectPath: string): Promise<unknown> };
  assertCurrent(): Promise<void>;
} | undefined;
let scheduledNativeProof: { nonce: string; marker: string; file: string; toolId: string;
  launchId: string; memberId: string; generation: string; inputId: string;
  actor?: ProcessIdentity; completed: boolean } | undefined;
const nativeConnections = new Map<string, unknown>();
let httpNativeSelection: Readonly<{ logical: HistoryHostTeam; projectPath: string }> | undefined;
let httpNativeChild: HistoryHostTeam | undefined;
const asRecord = (value: unknown): Record<string, unknown> => {
  assert(value && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
};
const hostKey = (value: string) => { parseHostTeamSelectionKey(value); return value; };
async function hostRead<T>(team: HistoryHostTeam, operation: string, payload: unknown = {}, commandId: string = randomUUID()): Promise<T> {
  assert(cdp);
  const handleId = parseHostTeamSelectionKey(team.key);
  const result = asRecord(await cdp.evaluate(`(async()=>{
    const {api}=await import('/api/index.ts');
    return api.agentBackend.invoke(${desktopJsLiteral({ handle: { handleId },
      operation, commandId, payload })});
  })()`));
  assert.equal(result.ok, true, 'Original Host read must succeed: ' + operation + ' ' +
    JSON.stringify({ code: result.code, outcome: result.outcome }));
  return result.value as T;
}
async function hostProductRead<T>(method: string, ...args: unknown[]): Promise<T> {
  assert(cdp);
  assert(['getData', 'getSavedRequest', 'getProjectContextView', 'getTeamAgentRuntime', 'processAlive'].includes(method));
  return await cdp.evaluate(`(async()=>{const {api}=await import('/api/index.ts');
    return api.teams[${desktopJsLiteral(method)}](...${desktopJsLiteral(args)});})()`) as T;
}
async function captureHistoryFamily(f: Fixture, logicalKey: string): Promise<HistoryHostFamily> {
  assert(cdp); hostKey(logicalKey);
  const logical = { key: logicalKey, name: f.logical };
  const parent = await hostRead<BackendTeamSnapshot>(logical, 'team.snapshot');
  assert.equal(parent.teamName, f.logical);
  assert.deepEqual(parent.tasks, [], 'The imported logical definition has no physical task board');
  const child = async (name: string, projectPath: string) => {
    const view = asRecord(await hostProductRead('getProjectContextView', logicalKey, projectPath));
    assert.equal(view.state, 'ready');
    const original = f.contexts.find(row => row.executionTeamName === name)!;
    assert.equal(view.workContextId, original.id, 'Import must preserve the original work-context ID');
    assert.equal(typeof view.executionTeamName, 'string');
    const team = { key: hostKey(String(view.executionTeamName)), name,
      workContextId: original.id, projectPath };
    const data = await hostRead<BackendTeamSnapshot>(team, 'team.snapshot');
    assert.equal(data.teamName, name, 'Opaque navigation must retain original alias provenance');
    assert(data.tasks.some(task => task.id === '1' && task.subject ===
      (name === f.nativeA ? 'PROJECT_A_TASK_ONLY' : 'PROJECT_B_TASK_ONLY')));
    const request = await hostProductRead<Record<string, unknown>>('getSavedRequest', team.key);
    assert.equal(await realpath(String(request.cwd)), await realpath(projectPath));
    return Object.freeze(team);
  };
  const a = await child(f.nativeA, f.projectA), b = await child(f.nativeB, f.projectB);
  assert.notEqual(a.key, b.key); assert.notEqual(logicalKey, a.key); assert.notEqual(logicalKey, b.key);
  return Object.freeze({ logical: Object.freeze(logical), a, b });
}
async function captureHttpProject(): Promise<HistoryHostTeam> {
  assert(httpNativeSelection);
  const { logical, projectPath } = httpNativeSelection;
  const context = await hostRead<BackendProjectContextSnapshot>(logical, 'team.project-context.read', { projectPath });
  assert.equal(context.kind, 'team-project-context');
  assert(context.view.mode === 'per_project' && context.view.state === 'ready');
  assert.equal(await realpath(context.view.projectPath), await realpath(projectPath));
  assert.deepEqual(context.histories, [{ executionTeamName: context.view.executionTeamName,
    projectPath: context.view.projectPath, workContextId: context.view.workContextId }], 'Exactly one original HTTP project copy');
  const key = hostKey(context.view.executionTeamName);
  const snapshot = await hostRead<BackendTeamSnapshot>({ key, name: '' }, 'team.snapshot');
  const child = Object.freeze({ key, name: snapshot.teamName, projectPath: context.view.projectPath,
    workContextId: context.view.workContextId });
  if (httpNativeChild) assert.deepEqual(child, httpNativeChild, 'An HTTP retry cannot rebind the original project copy');
  else httpNativeChild = child;
  return child;
}
async function fingerprint(file: string, observe?: (chunk: unknown) => void): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk);
    try { observe?.(chunk); } catch { /* Optional evidence cannot change the original stream or digest. */ }
  }
  return hash.digest('hex');
}
async function executable(row: ProcessIdentity): Promise<string | undefined> {
  if (row.executable) return realpath(row.executable);
  try {
    if (process.platform === 'linux') return await realpath(await readlink(`/proc/${row.pid}/exe`));
    return await realpath(execFileSync('ps', ['-ww', '-p', String(row.pid), '-o', 'comm='],
      { encoding: 'utf8', timeout: 10_000 }).trim());
  } catch { return undefined; }
}
async function captureNativeSelection(f: Fixture): Promise<void> {
  const root = await realpath(path.join(f.env.AGENT_TEAMS_ELECTRON_USER_DATA_DIR, 'agent-backend/host'));
  const witnesses = new Map<string, string>();
  const read = async (file: string, expected?: string) => {
    const resolved = await realpath(file), relative = path.relative(root, resolved), stat = await lstat(file);
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
    assert(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 8 * 1024 * 1024);
    const bytes = await readFile(file), hash = createHash('sha256').update(bytes).digest('hex');
    if (expected) assert.equal(hash, expected, 'Original Host witness changed');
    witnesses.set(resolved, hash);
    return JSON.parse(bytes.toString('utf8'));
  };
  const pointer = await read(path.join(root, 'current-selection.json'));
  const descriptor = await read(pointer.descriptor.path, pointer.descriptor.sha256);
  assert.equal(descriptor.owners.length, 1, 'One normal original Host owner required');
  const owner = descriptor.owners[0], env = owner.profile.env;
  const profile = await read(env.LEGACY_AGENT_HOST_PROFILE_PATH, env.LEGACY_AGENT_HOST_PROFILE_SHA256);
  const storageRoot = await realpath(profile.owner.storageRoot), storageIdentity = await lstat(storageRoot, { bigint: true });
  assert.equal(storageRoot, path.resolve(profile.owner.storageRoot));
  assert(storageIdentity.isDirectory() && path.relative(f.root, storageRoot) &&
    !path.relative(f.root, storageRoot).startsWith('..') && !path.isAbsolute(path.relative(f.root, storageRoot)));
  const templates = profile.runtime.providerTemplates.filter((row: { provider: string }) => row.provider === 'claude');
  assert.equal(templates.length, 1);
  const native = templates[0].executable, nativePath = await realpath(native.path);
  assert.equal(await fingerprint(nativePath), native.sha256);
  const manifest = JSON.parse(await readFile(path.join(path.dirname(nativePath), 'package.json'), 'utf8'));
  assert.equal(manifest.name, `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`);
  assert.equal(manifest.version, profile.management.find((row: { provider: string }) => row.provider === 'claude').sdkRevision);
  const node = await realpath(owner.profile.nodeExecutable);
  assert.equal(await fingerprint(node), owner.profile.nodeSha256);
  assert.notEqual(node, await realpath(process.execPath), 'Staged Host Node must be distinct from the dev launcher');
  const current = nativeProcesses.sample();
  const hosts: ProcessIdentity[] = [];
  for (const row of current) if (await executable(row) === node) hosts.push(row);
  assert.equal(hosts.length, 1, 'One actual pinned Host process in the original app tree');
  const host = hosts[0]!, main = current.find(row => row.pid === host.parent);
  assert(main && (await executable(main))?.toLowerCase().includes('electron'), 'Host belongs to original Electron Main');
  const windows = process.platform === 'win32'
    ? await readDefaultWindowsHostSelection(f.env.AGENT_TEAMS_ELECTRON_USER_DATA_DIR, model!.baseUrl) : undefined;
  nativeSelection = { nativePath, nativeSha256: native.sha256, nodePath: node, storageRoot, host, main, windows,
    async assertCurrent() {
      for (const [file, hash] of witnesses) assert.equal(await fingerprint(file), hash);
      assert.equal(await realpath(storageRoot), storageRoot);
      const currentStore = await lstat(storageRoot, { bigint: true });
      assert(currentStore.isDirectory() && currentStore.dev === storageIdentity.dev && currentStore.ino === storageIdentity.ino &&
        currentStore.uid === storageIdentity.uid && currentStore.mode === storageIdentity.mode && currentStore.birthtimeNs === storageIdentity.birthtimeNs);
      const census = nativeProcesses.sample();
      for (const original of [host, main]) {
        const now = census.find(row => row.pid === original.pid);
        assert(now && now.birth === original.birth && now.parent === original.parent,
          'Original Main/Host process changed');
      }
    } };
}
function scheduledIdentityCommand(proof: NonNullable<typeof scheduledNativeProof>): string {
  assert(nativeSelection);
  if (process.platform === 'win32') return nativeIdentityCommand(proof.file, proof.nonce, proof.marker);
  // The real SDK Bash tool invokes the same finite OS identity reader used by cleanup.
  const source = `const {processes}=await import(${JSON.stringify(new URL('./opencode-diagnostics/platform.mjs', import.meta.url).href)});
    const fs=await import('node:fs');const {execFileSync}=await import('node:child_process');
    const all=processes(),ancestors=[];let pid=process.pid;
    for(let i=0;i<16&&pid>0;i++){const row=all.find(p=>p.pid===pid);if(!row)throw Error('Original ancestor unavailable');
      const executable=fs.realpathSync(process.platform==='linux'?fs.readlinkSync('/proc/'+pid+'/exe'):
        execFileSync('ps',['-ww','-p',String(pid),'-o','comm='],{encoding:'utf8',timeout:10000}).trim());
      ancestors.push({...row,executable});if(pid===${nativeSelection.main.pid})break;pid=row.parent;}
    fs.writeFileSync(${JSON.stringify(proof.file)},JSON.stringify({nonce:${JSON.stringify(proof.nonce)},ancestors}));
    console.log(${JSON.stringify(proof.marker)});`;
  const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
  return quote(nativeSelection.nodePath) + ' --input-type=module -e ' + quote(source);
}
async function captureScheduledActor(proof: NonNullable<typeof scheduledNativeProof>): Promise<ProcessIdentity> {
  assert(nativeSelection);
  const stat = await lstat(proof.file);
  assert(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 32 * 1024);
  const evidence = JSON.parse(await readFile(proof.file, 'utf8'));
  assert.equal(evidence.nonce, proof.nonce);
  if (nativeSelection.windows) {
    const captured = await captureWindowsNativeActor(evidence, proof.nonce, nativeSelection.windows,
      { ...nativeSelection.main, creation: nativeSelection.main.birth }, async (pid: number) => {
        const current = nativeProcesses.sample().find(row => row.pid === pid);
        return current ? { ...current, creation: current.birth } : null;
      });
    return { ...captured.member, birth: captured.member.creation };
  }
  const lineage = evidence.ancestors as ProcessIdentity[];
  assert(Array.isArray(lineage) && lineage.length > 2 && lineage.length <= 16);
  assert.equal(new Set(lineage.map(row => row.pid)).size, lineage.length);
  for (let i = 0; i < lineage.length; i++) {
    assert(Number.isSafeInteger(lineage[i]!.pid) && lineage[i]!.pid > 0);
    if (i + 1 < lineage.length) assert.equal(lineage[i]!.parent, lineage[i + 1]!.pid);
  }
  const sdk = lineage.filter(row => row.executable === nativeSelection!.nativePath);
  assert.equal(sdk.length, 1, 'Actual tool ancestry contains exactly one pinned SDK');
  const host = lineage.findIndex(row => row.pid === nativeSelection!.host.pid && row.birth === nativeSelection!.host.birth);
  const main = lineage.findIndex(row => row.pid === nativeSelection!.main.pid && row.birth === nativeSelection!.main.birth);
  assert(host > lineage.indexOf(sdk[0]!) && main > host, 'Actual tool belongs to the original Host and Main');
  const current = nativeProcesses.sample();
  for (const original of lineage.slice(lineage.indexOf(sdk[0]!), main + 1)) {
    const now = current.find(row => row.pid === original.pid);
    assert(now && now.birth === original.birth && now.parent === original.parent &&
      await executable(now) === original.executable, 'Original POSIX actor changed during nonce proof');
  }
  return sdk[0]!;
}
async function observeNativeModel(f: Fixture, body: ModelRequest) {
  const texts = (value: unknown): string => typeof value === 'string' ? value :
    Array.isArray(value) ? value.map(texts).join('\n') : value && typeof value === 'object'
      ? String((value as Record<string, unknown>).text ?? '') : '';
  const system = texts(body.system) + '\n' +
    (Array.isArray(body.messages) ? body.messages.filter(row => asRecord(row).role === 'system')
      .map(row => texts(asRecord(row).content)).join('\n') : '');
  const matches = [...system.matchAll(/You are (team-lead|alice), (lead|member) of team ([^\s]+)\. Work in (.+?)\. Use the team MCP tools/g)];
  if (!matches.length) { modelProbeObservations.push(String(body.model)); return undefined; }
  assert.equal(matches.length, 1, 'One physical member identity per original native request');
  const [, member, role, teamName, project] = matches[0]!;
  assert.equal(role, member === 'team-lead' ? 'lead' : 'member');
  assert(f.host && nativeSelection, 'Native work cannot precede explicit family import');
  let selected = [f.host.a, f.host.b].find(row => row.name === teamName);
  if (!selected && httpNativeSelection) {
    const child = await captureHttpProject();
    if (child.name === teamName) selected = child;
  }
  assert(selected, 'Native request must belong to an original selected project copy');
  assert.equal(await realpath(project!), await realpath(selected.projectPath!));
  await nativeSelection.assertCurrent();
  const launch = await hostRead<BackendLaunchSnapshot>(selected, 'team.launch.read');
  assert.equal(launch.expected, 2);
  assert.equal(new Set(launch.members.map(row => row.memberId)).size, 2);
  const configuration = await hostRead<BackendRosterConfiguration>(selected, 'team.roster.read');
  const actorMember = configuration.members.find(row => row.name === member && row.role === role);
  assert(actorMember, 'The native prompt must name the original configured member');
  const attempt = launch.members.find(row => row.memberId === actorMember.memberId);
  assert(attempt?.generation && !attempt.noAllocation, 'The native request requires its actual allocated generation');
  const current = nativeProcesses.sample(), actors: ProcessIdentity[] = [];
  for (const row of current) if (await executable(row) === nativeSelection.nativePath) actors.push({ ...row });
  assert(actors.length > 0 && actors.length <= launch.expected,
    'The actual request must have native SDK custody, with no unrelated SDK actors');
  const custodians: ProcessIdentity[] = [];
  for (const actor of actors) {
    let ancestor = current.find(row => row.pid === actor.parent);
    const seen = new Set<number>(), lineage: ProcessIdentity[] = [];
    while (ancestor && ancestor.pid !== nativeSelection.main.pid) {
      assert(!seen.has(ancestor.pid)); seen.add(ancestor.pid); lineage.push(ancestor);
      ancestor = current.find(row => row.pid === ancestor!.parent);
    }
    assert(ancestor?.birth === nativeSelection.main.birth, 'SDK custody must reach the original Main');
    if (nativeSelection.windows) {
      const brokers = [];
      for (const row of lineage) if (await executable(row) === await realpath(nativeSelection.windows.broker.path)) brokers.push(row);
      assert.equal(brokers.length, 1, 'Each SDK actor retains the original pinned Main-owned broker');
      custodians.push({ ...brokers[0]! });
    } else assert(lineage.some(row => row.pid === nativeSelection!.host.pid && row.birth === nativeSelection!.host.birth),
      'Each SDK actor must descend from the original pinned Host');
  }
  const selectedModel = actorMember.role === 'lead' || configuration.savedSettings?.syncModelsWithLead
    ? configuration.savedSettings?.model : actorMember.settings.model;
  // Exact concrete models qualify native requests. The later API-only alias/clear cases
  // assert authored opus/sonnet settings separately, without inventing vendor alias expansion.
  if (!selectedModel || selectedModel === 'claude-sonnet-4-6') assert.equal(body.model, 'claude-sonnet-4-6');
  const input = JSON.stringify(body.messages);
  nativeObservations.push({ team: teamName!, member: member!, project: project!, model: String(body.model), launch,
    processes: actors, custodians, input });
  if (nativeSelection.windows) {
    const reference = await nativeSelection.windows.readConnectionReference(selected.projectPath!);
    if (nativeConnections.has(selected.key)) assert.deepEqual(reference, nativeConnections.get(selected.key));
    else nativeConnections.set(selected.key, reference);
  }
  if (diagnosticStage.label === 'schedules' && member === 'team-lead' && input.includes('SCHEDULED_PROJECT_A_PROMPT')) {
    assert.equal(selected.key, f.host.a.key);
    const runtime = await hostRead<BackendRuntimeSnapshot>(selected, 'runtime.read', {
      memberId: actorMember.memberId, expectedGeneration: attempt.generation });
    assert.equal(runtime.generation, attempt.generation); assert.equal(runtime.custody, 'owned');
    assert.equal(runtime.attached, true); assert.equal(runtime.inputs.length, 1);
    if (!scheduledNativeProof) {
      const nonce = randomUUID();
      scheduledNativeProof = { nonce, marker: 'HISTORY_NATIVE_' + nonce,
        file: path.join(f.projectA, 'native-identity-' + nonce + '.json'), toolId: 'toolu_' + nonce.replaceAll('-', ''),
        launchId: launch.launchId, memberId: actorMember.memberId, generation: attempt.generation,
        inputId: runtime.inputs[0]!.inputId, completed: false };
      const names = (Array.isArray(body.tools) ? body.tools : []).map(tool => String(asRecord(tool).name ?? asRecord(asRecord(tool).function).name));
      const bash = names.filter(name => /^(?:Bash|bash|shell|functions\.shell)$/.test(name));
      assert.equal(bash.length, 1, 'Original SDK must expose its native Bash tool');
      await nativeSelection.assertCurrent();
      return { id: scheduledNativeProof.toolId, name: bash[0]!, input: {
        command: scheduledIdentityCommand(scheduledNativeProof), description: 'Original scheduled input native identity' } };
    }
    const proof = scheduledNativeProof;
    assert.deepEqual([launch.launchId, actorMember.memberId, attempt.generation, runtime.inputs[0]!.inputId],
      [proof.launchId, proof.memberId, proof.generation, proof.inputId]);
    const results = (Array.isArray(body.messages) ? body.messages : []).flatMap(message => {
      const row = asRecord(message);
      return Array.isArray(row.content) ? row.content.filter(part => asRecord(part).type === 'tool_result' &&
        asRecord(part).tool_use_id === proof.toolId).map(asRecord) : [];
    });
    assert.equal(results.length, 1, 'The original scheduled input must return exactly one nonce tool result');
    assert.notEqual(results[0]!.is_error, true); assert(texts(results[0]!.content).includes(proof.marker));
    proof.actor = await captureScheduledActor(proof); proof.completed = true;
  }
  await nativeSelection.assertCurrent();
  // Real SDK consumes this finite response; it is not a task-completion assertion.
  return { id: `history_${randomUUID()}`, text: 'HISTORY_NATIVE_INPUT_OBSERVED. No external work performed.' };
}

async function observeUntil<T>(label: string, read: () => Promise<T | null>, timeoutMs = 45_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  do {
    const value = await read();
    if (value !== null) return value;
    await pause(75);
  } while (Date.now() < deadline);
  throw new Error('Timed out: ' + label);
}
function physicalUi() {
  assert(cdp);
  return createDesktopUiControls(cdp, {
    assertOwnedRenderer() { assert(app?.exitCode === null && app.signalCode === null, 'Original Electron still owns this renderer'); },
    step() { /* Input is delivered by the existing UI control; no synthetic app event is injected. */ },
  });
}
async function stopImportedTeam(f: Fixture): Promise<void> {
  assert(cdp && f.host);
  const pendingRuntimeRead = (error: unknown) =>
    /^Error: (?:Error: )?Host read crossed a mutation boundary(?:\n|$)/.test(String(error)) ||
    /^Error: HostTeamOperationError: Host runtime state unavailable \(not-dispatched\)(?:\n|$)/.test(String(error));
  // An accepted launch may still be starting. A refused read proves neither
  // presence nor release, so wait for the original runtime view before Stop.
  const live = await observeUntil('original Host runtime state settles before Stop', async () => {
    const running = [];
    for (const team of [f.host!.a, f.host!.b]) {
      try {
        if (await hostProductRead<boolean>('processAlive', team.key)) running.push(team);
      } catch (error) {
        if (pendingRuntimeRead(error)) return null;
        throw error;
      }
    }
    return running;
  }, SCHEDULED_RUN_SETTLE_MS);
  if (live.length) {
    const selected = live[0]!;
    const projectId = selected === f.host.a ? 'project-a' : 'project-b';
    const selector = '[data-team-name="' + selected.key + '"] button[aria-label="Stop"]';
    await selectProject(f, projectId);
    await cdp.evaluate('window.__agentTeamsDevStore.getState().openTeamTab(' +
      desktopJsLiteral(f.host.logical.key) + ',' + desktopJsLiteral(selected.projectPath) + ')');
    try {
      await physicalUi().scrollTo(selector, 'ordinary Stop for original project family');
    } catch (error) {
      // Name what the renderer showed instead of the live copy's Stop.
      console.error('TEST_PROJECT_HISTORY_STOP_SELECTION ' + JSON.stringify({
        stage: diagnosticStage.label, expected: projectId, expectedTeam: selected.key,
        selection: await cdp.evaluate('(() => { const s = window.__agentTeamsDevStore.getState();' +
          'return { selectedProjectId: s.selectedProjectId, activeProjectId: s.activeProjectId,' +
          'shown: [...new Set([...document.querySelectorAll("[data-team-name]")]' +
          '.map(e => e.getAttribute("data-team-name")))].slice(0, 8),' +
          'stopButtons: [...document.querySelectorAll("button[aria-label=Stop]")].length,' +
          'offline: document.body.innerText.includes("Team is offline") }; })()').catch(() => null),
      }));
      throw error;
    }
    await physicalUi().click(selector, 'ordinary Stop for original project family', 'Stop');
  }
  // The last unmet release condition, reported when the wait times out.
  let pendingRelease = 'unobserved';
  await observeUntil('original Host project copy stopped', async () => {
    for (const [role, team] of [['host-a', f.host!.a], ['host-b', f.host!.b]] as const) {
      try {
        if (await hostProductRead<boolean>('processAlive', team.key)) {
          pendingRelease = role + ':alive';
          return null;
        }
      } catch (error) {
        // Ordinary Stop can invalidate an overlapping read. Observe again within
        // this same deadline; a refused read never establishes process release.
        if (pendingRuntimeRead(error)) {
          pendingRelease = role + ':read-pending';
          return null;
        }
        throw error;
      }
    }
    const current = nativeProcesses.sample();
    const live = (rows: ProcessIdentity[]) => rows.filter(original =>
      current.some(row => row.pid === original.pid && row.birth === original.birth)).length;
    const processes = live(nativeObservations.flatMap(row => row.processes));
    const custodians = live(nativeObservations.flatMap(row => row.custodians));
    if (processes || custodians) {
      pendingRelease = `native:${processes}:custodians:${custodians}`;
      return null;
    }
    return true;
  }, SCHEDULED_RUN_SETTLE_MS).catch((error: unknown) => {
    console.error('TEST_PROJECT_HISTORY_STOP_RELEASE ' + JSON.stringify({ stage: diagnosticStage.label, pendingRelease }));
    throw error;
  });
}
async function verifyScheduledNativeEffect(f: Fixture, run: StoredRun): Promise<void> {
  assert(f.host && nativeSelection && model);
  const team = f.host.a;
  const created = await hostRead<BackendCommandReceipt>(team, 'command.lookup', {}, run.id);
  assert.equal(created.operation, 'task.create'); assert.equal(created.phase, 'completed');
  assert.equal(created.task?.id, run.linkedTaskId);
  const startId = `${run.id}:start:${run.linkedTaskId}`;
  const start = await hostRead<BackendCommandReceipt | null>(team, 'command.lookup', {}, startId);
  const launch = await hostRead<BackendLaunchSnapshot>(team, 'team.launch.read');
  assert.equal(launch.expected, 2);
  if (run.status === 'skipped') {
    assert.match(run.summary ?? '', /^Task saved; (selected agent did not become ready|team launch failed)/);
    assert.equal(start, null, 'A failed native launch cannot claim task delivery');
    assert(launch.members.some(member => member.status === 'failed' && !member.noAllocation),
      'Refusal requires an actual claimed native attempt, not registration');
    assert(nativeObservations.some(row => row.launch.launchId === launch.launchId),
      'The original native request must be observed even on the refusal branch');
  } else {
    assert.equal(run.status, 'dispatched', 'Only proven native dispatch is accepted');
    assert.equal(start?.operation, 'task.start'); assert.equal(start?.phase, 'completed');
    assert.equal(start?.commandId, startId); assert.equal(start?.task?.id, run.linkedTaskId);
    assert.equal(start?.notifiedOwner, true);
    assert.equal(launch.ready, 2); assert.equal(launch.status, 'ready');
    const roster = await hostRead<BackendRosterConfiguration>(team, 'team.roster.read');
    const lead = roster.members.find(member => member.role === 'lead');
    assert(lead && lead.name === 'team-lead');
    const selected = launch.members.find(member => member.memberId === lead.memberId)!;
    assert(selected?.generation && selected.nativeReady && selected.usable);
    let approvedRequestId: string | undefined;
    let observed: { pendingApprovals: number | null; inputs: string[] } = { pendingApprovals: null, inputs: [] };
    const runtime = await observeUntil('same-generation scheduled native input completed', async () => {
      // Manual project permissions remain enabled. Approve only the nonce-bound identity
      // command through the ordinary Sheet; never persist an Allow all setting.
      if (scheduledNativeProof && !approvedRequestId) {
        const pending = await cdp!.evaluate(`window.__agentTeamsDevStore.getState().pendingApprovals.map(
          ({requestId,teamName,source,toolName,toolInput}) => ({requestId,teamName,source,toolName,command:toolInput?.command}))`) as
          { requestId: string; teamName: string; source: string; toolName: string; command?: string }[];
        observed = { ...observed, pendingApprovals: pending.length };
        if (pending.length) {
          assert.equal(pending.length, 1, 'Only the scheduled identity command may await approval');
          const approval = pending[0]!;
          assert.equal(approval.teamName, team.key);
          assert.equal(approval.source, lead.name);
          assert.equal(approval.toolName, 'Bash');
          assert.equal(approval.command, scheduledIdentityCommand(scheduledNativeProof));
          await nativeSelection!.assertCurrent();
          await physicalUi().click('div.fixed button', 'Allow only the scheduled native identity command', 'Allow');
          approvedRequestId = approval.requestId;
        }
      }
      const value = await hostRead<BackendRuntimeSnapshot>(team, 'runtime.read', {
        memberId: lead.memberId, expectedGeneration: selected.generation });
      assert.equal(value.generation, selected.generation);
      assert.equal(value.custody, 'owned'); assert.equal(value.attached, true);
      assert(value.inputs.length <= 1, 'Task-first cold launch may deliver the task only once');
      observed = { ...observed, inputs: value.inputs.map(input => String(input.terminal ?? 'open')) };
      return value.inputs.length === 1 && value.inputs[0]!.terminal === 'succeeded' ? value : null;
      // The lead was still working the scheduled task after 45 s on hosted Windows; share the run settle budget.
    }, SCHEDULED_RUN_SETTLE_MS).catch((error: unknown) => {
      // Which step of the identity round trip was last observed: proof issued, approval, tool result, terminal.
      console.error('TEST_PROJECT_HISTORY_SCHEDULED_INPUT ' + JSON.stringify({
        proofIssued: scheduledNativeProof !== undefined, proofCompleted: scheduledNativeProof?.completed ?? false,
        approved: approvedRequestId !== undefined, ...observed }));
      throw error;
    });
    const activity = await hostRead<BackendActivitySnapshot>(team, 'runtime.activity.snapshot', {
      memberId: lead.memberId, expectedGeneration: selected.generation });
    assert(activity.latest.text.some(event => event.inputId === runtime.inputs[0]!.inputId &&
      event.data.kind === 'text' && event.data.text.includes('HISTORY_NATIVE_INPUT_OBSERVED')));
    assert(scheduledNativeProof?.completed && scheduledNativeProof.actor);
    assert.deepEqual([launch.launchId, lead.memberId, selected.generation, runtime.inputs[0]!.inputId],
      [scheduledNativeProof.launchId, scheduledNativeProof.memberId, scheduledNativeProof.generation, scheduledNativeProof.inputId]);
    assert(nativeObservations.some(row => row.processes.some(actor => actor.pid === scheduledNativeProof!.actor!.pid &&
      actor.birth === scheduledNativeProof!.actor!.birth)), 'Nonce must identify an original observed SDK actor');
    assert(nativeObservations.some(row => row.team === f.nativeA && row.member === lead.name &&
      row.launch.launchId === launch.launchId && row.input.includes(run.linkedTaskId!) &&
      row.input.includes('SCHEDULED_PROJECT_A_PROMPT')), 'Actual native input contains this exact task and instructions');
    for (const member of roster.members.filter(row => row.role !== 'lead')) {
      const selected = launch.members.find(row => row.memberId === member.memberId)!;
      const runtime = await hostRead<BackendRuntimeSnapshot>(team, 'runtime.read', {
        memberId: member.memberId, expectedGeneration: selected.generation });
      assert(selected.nativeReady && selected.usable && runtime.attached && runtime.custody === 'owned');
      assert.equal(runtime.generation, selected.generation);
      assert.deepEqual(runtime.inputs, [], 'The schedule cannot send another participant the task');
    }
  }
  assert.equal(new Set(nativeObservations.map(row => row.launch.launchId)).size, 1,
    'Exactly one original selected-copy Team launch must reach the native model boundary');
  assert(nativeObservations.every(row => row.team === f.nativeA && row.launch.launchId === launch.launchId));
  assert.equal(new Set(nativeObservations.flatMap(row => row.processes.map(actor => `${actor.pid}:${actor.birth}`))).size, 2,
    'The one selected-copy launch must retain two SDK actors in original custody; only the lead nonce proves member-to-PID attribution');
  assert.deepEqual(model.errors, []);
  await nativeSelection.assertCurrent();
  await stopImportedTeam(f);
  if (run.status === 'dispatched') {
    // Restore the pending task left by the former denying fixture through the normal user API.
    // This is scenario cleanup, never a claim that the model completed the task.
    assert(cdp);
    await observeUntil('post-Stop task cleanup target settles before dispatch', async () => {
      try {
        await cdp!.evaluate(`(async()=>{const {api}=await import('/api/index.ts');
          await api.teams.updateTaskStatus(${desktopJsLiteral(team.key)},${desktopJsLiteral(run.linkedTaskId)},'pending');})()`);
        return true;
      } catch (error) {
        const failure = String(error);
        // This exact renderer resolve stack precedes upload and mutation in execute().
        // Other errors, including uncertain mutation receipts, must never be retried.
        if (/^Error: (?:Error: )?Host read crossed a mutation boundary(?:\n|$)/.test(failure) &&
          /at async Object.resolve .*createHostTeamsApi/.test(failure) &&
          /at async execute .*createHostTeamMutations/.test(failure)) return null;
        throw error;
      }
    });
    const task = (await hostRead<BackendTeamSnapshot>(team, 'team.snapshot')).tasks.find(row => row.id === run.linkedTaskId);
    assert.equal(task?.status, 'pending'); assert.equal(task?.owner, 'team-lead');
    assert.equal(task?.prompt, 'SCHEDULED_PROJECT_A_PROMPT');
  }
}

async function captureSourceArchive(f: Fixture): Promise<void> {
  const files = new Map<string, string>();
  const observations = f.archive === undefined ? [null, null, null] as (HistoryWorkSyncReplicaObservation | null)[] : undefined;
  const replicas = [f.logical, f.nativeA, f.nativeB].map(name =>
    path.join(f.rootTeams, name, '.member-work-sync', 'sqlite-fallback-replica.json'));
  const visit = async (directory: string) => {
    for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        // Application recovery state lives beside the original Team files; it is not source history.
        if (entry.name === '.team-runtime-recovery') continue;
        await visit(file);
      } else {
        assert(entry.isFile(), 'Synthetic archive cannot contain links');
        const index = observations ? replicas.indexOf(file) : -1;
        const observation = index >= 0 ? createHistoryWorkSyncReplicaObservation() : undefined;
        files.set(file, await fingerprint(file, observation?.append));
        if (observation && observations) observations[index] = observation.finish();
      }
    }
  };
  for (const name of [f.logical, f.nativeA, f.nativeB, f.partnerA, f.partnerC]) {
    await visit(path.join(f.rootTeams, name)); await visit(path.join(f.claudeRoot, 'tasks', name));
  }
  f.archive = files;
  if (observations) f.workSyncReplicas = observations;
}
async function assertSourceArchive(f: Fixture): Promise<void> {
  assert(f.archive);
  const before = f.archive;
  await captureSourceArchive(f);
  assert.deepEqual(f.archive, before, 'Detached Host work must leave the complete original source family unchanged');
  f.archive = before;
}

/** The fixture isolates HOME, so on macOS the app finds no keychain at all. Chromium's first
 * OS-encryption use then asks for one through an authorization dialog and parks the Main thread
 * on a headless runner forever (no renderer navigation, no DevTools answers). Give the isolated
 * HOME its own unlocked default keychain. Hosted CI only: never touch a developer's keychain list. */
async function prepareIsolatedKeychain(home: string): Promise<void> {
  if (process.platform !== 'darwin' || process.env.CI !== 'true') return;
  const keychains = path.join(home, 'Library', 'Keychains');
  await mkdir(keychains, { recursive: true });
  const keychain = path.join(keychains, 'login.keychain-db');
  const env = { ...process.env, HOME: home };
  // create-keychain leaves the new keychain unlocked; no auto-lock keeps it so for the whole run.
  for (const args of [
    ['create-keychain', '-p', 'e2e-keychain', keychain],
    ['set-keychain-settings', keychain],
    ['list-keychains', '-d', 'user', '-s', keychain],
    ['default-keychain', '-d', 'user', '-s', keychain],
  ]) execFileSync('security', args, { env, stdio: 'ignore' });
}

async function start(f: Fixture): Promise<void> {
  await prepareIsolatedKeychain(f.env.HOME!);
  // CI Chromium's SUID helper is not configured setuid/root. Disable the
  // sandbox ONLY for this disposable Electron smoke, never in production.
  assert(model, 'The owned model boundary must be ready before ordinary app startup');
  const isolated: NodeJS.ProcessEnv = { ...process.env, ...f.env };
  for (const key of Object.keys(isolated)) {
    if (/^(ANTHROPIC_|OPENAI_|CODEX_|OPENCODE_|AGENT_TEAMS_BACKEND|CLAUDE_CLI_PATH|CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH|CLAUDE_TERMINAL_DAEMON_BINARY)/.test(key))
      delete isolated[key];
  }
  app = spawn(process.execPath, ['scripts/dev-with-runtime.mjs', '--remoteDebuggingPort', '9222'], {
    cwd: repoRoot, detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...isolated,
      NODE_BINARY: await realpath(process.execPath),
      ANTHROPIC_BASE_URL: model.baseUrl,
      ANTHROPIC_API_KEY: 'synthetic-owned-key',
      ANTHROPIC_AUTH_TOKEN: '',
      ANTHROPIC_MODEL: 'claude-sonnet-4-6',
      ANTHROPIC_SMALL_FAST_MODEL: 'claude-sonnet-4-6',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      AGENT_TEAMS_MCP_HTTP: '1',
      AGENT_TEAMS_DISABLE_SOURCEMAPS: '1',
      LEGACY_DESKTOP_STARTUP_DIAGNOSTICS: '1',
      ELECTRON_DISABLE_SANDBOX: '1',
      pnpm_config_verify_deps_before_run: 'false',
    },
  });
  await nativeProcesses.register(app);
  nativeProcesses.start();
  app.on('error', (error) => logs.push('launcher error: ' + String(error)));
  for (const stream of [app.stdout, app.stderr]) {
    stream?.on('data', (chunk: Buffer) => {
      logs.push(chunk.toString());
      if (logs.length > 300) logs.shift();
      if (stream === app?.stderr && diagnosticStage.label === 'schedules' && !importOutputOverflow) {
        if (importOutputBytes + chunk.length > 2 * 1024 * 1024 || importOutput.length >= 4096)
          importOutputOverflow = true;
        else { importOutputBytes += chunk.length; importOutput.push(chunk.toString()); }
      }
    });
  }
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (app.exitCode !== null) throw new Error('Owned Electron exited: ' + app.exitCode);
    const match = logs.join('').match(/DevTools listening on (ws:\/\/127\.0\.0\.1:(\d+)\/devtools\/browser\/[\w-]+)/);
    if (match) {
      try {
        const targets = await fetch('http://127.0.0.1:' + match[2] + '/json/list')
          .then((r) => r.json()) as {
            type: string; url: string; webSocketDebuggerUrl: string;
          }[];
        const renderer = targets.find(
          (target) => target.type === 'page' && target.url.startsWith('http://localhost:')
        );
        if (renderer) {
          debuggerPort = Number(match[2]);
          originalBrowserWebSocket = match[1]!;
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

/** Only this fixed property read may remain pending after its own local CDP timer. */
async function observeRendererBridge(client: NonNullable<typeof cdp>, deadline: number): Promise<boolean> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return false;
  try {
    const result = readRendererBridgeResult(await client.evaluate(
      rendererBridgeExpression, Math.min(30_000, remaining)
    ));
    assert(result, 'Invalid renderer bridge observation');
    return result.ready;
  } catch (error) {
    if (isCdpCommandTimeout(error, client, 'Runtime.evaluate')) return false;
    throw error;
  }
}

async function waitFor(expression: string, label: string, timeoutMs = 45_000,
  observe?: (client: NonNullable<typeof cdp>, deadline: number) => Promise<boolean>) {
  assert(cdp);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const ready = observe ? await observe(cdp, deadline)
        : await cdp.evaluate('(async () => Boolean(await (' + expression + ')))()');
      if (ready && (!observe || Date.now() < deadline)) return;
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
    const remaining = deadline - Date.now();
    if (observe && remaining <= 0) break;
    await pause(observe ? Math.min(75, remaining) : 75);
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
  timeoutMs = 30_000,
  timeoutProjection?: (last: T | null, readObserved: boolean) => unknown
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: T | null = null, readObserved = false;
  while (Date.now() < deadline) {
    try {
      last = await readJsonFile<T>(file);
      readObserved = true;
      if (predicate(last)) return last;
    } catch {
      // The file is being replaced atomically; read again.
    }
    await pause(100);
  }
  if (timeoutProjection) {
    let projection: unknown = { readObserved, firstStatus: 'unknown' };
    try { projection = timeoutProjection(last, readObserved); } catch { /* Diagnostic only. */ }
    throw new Error('Timed out: ' + label + ' (last projection: ' + JSON.stringify(projection) + ')');
  }
  throw new Error('Timed out: ' + label + ' (last: ' + JSON.stringify(last)?.slice(0, 400) + ')');
}

async function ipcOutcome(
  expression: string,
  timeoutMs?: number
): Promise<{ ok: boolean; error?: string; value?: Record<string, unknown> }> {
  assert(cdp);
  return await cdp.evaluate('(async () => { try { const value = await (' + expression + ');' +
    ' return { ok: true, value: value && typeof value === "object" ? value : undefined }; }' +
    ' catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) }; } })()', timeoutMs) as {
    ok: boolean; error?: string; value?: Record<string, unknown>;
  };
}

/**
 * A scheduled run that cannot dispatch ends only after the dispatcher has waited for
 * the agent to become ready (45 checks, 2 s apart: 90 s and a little more, longer on slow CI
 * runners). Every wait for the final status of such a run must be longer than that.
 * A hosted Windows runner also spends minutes on the Stop and native launch before it.
 */
const SCHEDULED_RUN_SETTLE_MS = process.platform === 'win32' ? 360_000 : 180_000;

async function clickSelector(selector: string, label: string) {
  assert(cdp);
  await waitFor('(() => { const el = document.querySelector(' + JSON.stringify(selector) + ');' +
    'return Boolean(el) && !el.disabled; })()', label);
  const ui = physicalUi();
  await ui.scrollTo(selector, label); await ui.click(selector, label);
}
async function clickText(selector: string, text: string, label = text) {
  const ui = physicalUi();
  await ui.scrollTo(selector, label, text); await ui.click(selector, label, text);
}

async function setField(selector: string, value: string) {
  assert(cdp);
  await waitFor('Boolean(document.querySelector(' + JSON.stringify(selector) + '))',
    'field ' + selector);
  await clickSelector(selector, 'edit original field');
  const modifiers = process.platform === 'darwin' ? 4 : 2;
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers,
    windowsVirtualKeyCode: 65, commands: ['selectAll'] });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers,
    windowsVirtualKeyCode: 65 });
  await cdp.send('Input.insertText', { text: value });
  await waitFor('document.querySelector(' + desktopJsLiteral(selector) + ')?.value===' + desktopJsLiteral(value),
    'original field retained the input');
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
      memberName: 'team-lead', targetKind: 'lead', leadRuntime: { model: 'blocked-model', effort: 'low' },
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
    '.some((h) => h.textContent?.trim() === "Settings: team-lead"))()';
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
      memberName: 'team-lead', targetKind: 'lead', leadRuntime, settings: undefined, expectedFingerprint: 'stale',
    }) + ')');
    assert(probe.ok && probe.value?.outcome === 'target_conflict' && typeof probe.value.actualFingerprint === 'string',
      'A stale lead fingerprint must be a conflict with the actual one: ' + JSON.stringify(probe));
    return ipcOutcome('window.electronAPI.teams.updateMemberSettings(' + request(f.logical, {
      memberName: 'team-lead', targetKind: 'lead', leadRuntime, settings: undefined,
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
    JSON.stringify({ teamName: f.logical, memberName: 'team-lead' }) + ')');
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
    for (const memberName of ['team-lead', 'alice']) {
      const member = await ipcOutcome('window.electronAPI.teams.getMemberSettingsTarget(' +
        JSON.stringify({ teamName: f.logical, memberName }) + ')');
      assert(member.ok && member.value?.settings, 'Saved target required: ' + JSON.stringify(member));
      const currentSettings = member.value.settings as Record<string, unknown>;
      const probe = await ipcOutcome('window.electronAPI.teams.updateMemberSettings(' + request(f.logical, {
        memberName, expectedFingerprint: 'stale', ...(memberName === 'team-lead'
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
  hostTarget?: { handleId: string; ownerResourceRef: string; teamResourceRef: string };
}
interface StoredRun {
  id: string; teamName: string; status: string; summary?: string; error?: string;
  linkedTaskId?: string; executionTeamName?: string;
}

/**
 * Schedules belong to the one logical team: created from the real team screen with the project
 * chosen in the dialog, stored once under the logical team, fired against the ready project copy
 * through the real pinned SDK, and never creatable for a project copy. The old fork fixture
 * always denied launch; successful Host dispatch requires its stronger native input proof.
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
  let section = '[data-team-name="' + f.nativeA + '"] [data-section-id="schedules"]';
  await clickSelector(section + ' > div > button', 'Schedules section header');
  const addSchedule = '(() => Array.from(document.querySelectorAll(' + JSON.stringify(section + ' button') + '))' +
    '.find((b) => b.textContent?.trim() === "Add Schedule"))()';
  await waitFor('Boolean(' + addSchedule + ')', 'Add Schedule button of a per-project team');
  assert.equal(await cdp.evaluate('document.querySelector(' + JSON.stringify(section) + ').innerText.includes("unavailable")'),
    false, 'Schedules must not be reported as unavailable for a per-project team');
  await cdp.screenshot(path.join(f.screenshots, 'schedules-section.png'));

  // 2. Create one through the real dialog; the project is the one shown, set explicitly.
  await clickText(section + ' button', 'Add Schedule');
  await waitFor('Boolean(document.querySelector("#dialog-prompt"))', 'schedule dialog');
  await setField('#dialog-prompt', 'SCHEDULED_PROJECT_A_PROMPT');
  const dialogText = await cdp.evaluate('document.querySelector("[role=dialog]").innerText') as string;
  assert(!dialogText.includes('ptc-'), 'The schedule dialog must name the team, not its copy: ' + dialogText.slice(0, 200));
  await cdp.screenshot(path.join(f.screenshots, 'schedule-dialog.png'));
  const create = '(() => Array.from(document.querySelectorAll("[role=dialog] button"))' +
    '.find((b) => b.textContent?.trim() === "Create Schedule"))()';
  await waitFor('(() => { const b = ' + create + '; return Boolean(b) && !b.disabled; })()', 'Create Schedule enabled', 60_000);
  await clickText('[role=dialog] button', 'Create Schedule');
  // The first submit re-reads saved instructions asynchronously and may reset the preview.
  // Wait for that original refusal to settle before acknowledging; never submit a second mutation in flight.
  const uncheckedReview = '#schedule-saved-prompt-reviewed[data-state="unchecked"]';
  await waitFor('(() => { const b = ' + create + '; const el = document.querySelector(' +
    JSON.stringify(uncheckedReview) + '); return Boolean(b) && !b.disabled && Boolean(el) && !el.disabled; })()',
    'original saved prompt review settled without acknowledgement');
  assert.deepEqual(await readSchedules(), [], 'Unreviewed saved instructions must not create a schedule');
  const reviewUi = physicalUi();
  await reviewUi.scrollTo(uncheckedReview, 'saved prompt review checkbox');
  await reviewUi.click(uncheckedReview, 'saved prompt review checkbox');
  await waitFor('(() => { const b = ' + create + '; return Boolean(b) && !b.disabled && ' +
    'document.querySelector("#schedule-saved-prompt-reviewed")?.getAttribute("data-state") === "checked"; })()',
    'saved prompt review confirmed and Create Schedule enabled');
  await clickText('[role=dialog] button', 'Create Schedule');
  await waitFor('!document.querySelector("#dialog-prompt")', 'schedule dialog closed after create');

  const created = (await waitForJson<StoredSchedule[]>(
    schedulesFile, (list) => list.length === 1, 'the schedule is stored'
  ))[0];
  f.host = await captureHistoryFamily(f, created.teamName);
  assert.equal(created.hostTarget?.handleId, parseHostTeamSelectionKey(f.host.logical.key),
    'The schedule must retain the explicitly imported logical owner');
  assert(created.hostTarget?.ownerResourceRef && created.hostTarget.teamResourceRef);
  await captureNativeSelection(f);
  // The real provider now contributes usage. Keep the unchanged exact seeded 100/100
  // budget oracle before the first native turn, on this same explicitly imported family.
  noteStage('budget-enforcement');
  await verifyBudgetEnforcement(f);
  noteStage('mcp-board');
  await verifyMcpNeverCapturedMessage(f);
  noteStage('schedules');
  section = '[data-team-name="' + f.host.a.key + '"] [data-section-id="schedules"]';
  await cdp.evaluate('window.__agentTeamsDevStore.getState().openTeamTab(' +
    desktopJsLiteral(f.host.logical.key) + ', ' + desktopJsLiteral(f.projectA) + ')');
  await waitFor(visibleTask(f.host.a.key, 'PROJECT_A_TASK_ONLY'), 'same imported project A board');
  if (!await cdp.evaluate('Boolean(document.querySelector(' + desktopJsLiteral(section + ' [aria-label="Run now"]') + '))'))
    await clickSelector(section + ' > div > button', 'Schedules section of the imported family');
  assert.equal(created.launchConfig.cwd, f.projectA, 'The schedule must keep the project it was made for');
  assert.equal(created.launchConfig.prompt, 'SCHEDULED_PROJECT_A_PROMPT');
  await waitFor('document.querySelector(' + JSON.stringify(section) + ').innerText.includes("project-a")',
    'the project of the schedule is shown in the list');
  await cdp.screenshot(path.join(f.screenshots, 'schedules-created.png'));

  // 3. The same single list is shown from the other project, and says which project each is for.
  await selectProject(f, 'project-b');
  await cdp.evaluate('(() => window.__agentTeamsDevStore.getState().openTeamTab(' +
    JSON.stringify(f.host.logical.key) + ', ' + JSON.stringify(f.projectB) + '))()');
  await waitFor(visibleTask(f.host.b.key, 'PROJECT_B_TASK_ONLY'), 'project B open for schedules');
  const sectionB = '[data-team-name="' + f.host.b.key + '"] [data-section-id="schedules"]';
  const openedB = await cdp.evaluate('Boolean(document.querySelector(' + JSON.stringify(sectionB + ' [aria-label="Run now"]') + '))');
  if (!openedB) await clickSelector(sectionB + ' > div > button', 'Schedules section header of project B');
  await waitFor('document.querySelector(' + JSON.stringify(sectionB) + ').innerText.includes("project-a")',
    'the schedule made for project A is listed under the same team in project B');

  // 4. A project copy is never a schedule target; nothing is stored for it.
  const forCopy = await ipcOutcome('window.electronAPI.schedules.create(' + JSON.stringify({
    teamName: f.host.a.key, executionMode: 'agent', taskFirst: true, cronExpression: '0 9 * * 1-5',
    timezone: 'UTC', launchConfig: { cwd: f.projectA, prompt: 'copy', providerId: 'anthropic' },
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
    teamName: f.host.logical.key, executionMode: 'agent', taskFirst: true, cronExpression: '0 9 * * 1-5',
    timezone: 'UTC', launchConfig: { cwd: 'project-a', prompt: 'relative', providerId: 'anthropic' },
  }) + ')');
  assert(!relative.ok && /absolute folder/i.test(relative.error ?? ''),
    'A relative project folder must be refused: ' + JSON.stringify(relative));

  // 5. Run now: the work goes to the copy of the chosen project; the run is recorded either way.
  const runsFile = path.join(schedulesDir, 'runs', created.id + '.json');
  const otherBefore = await hostRead<BackendTeamSnapshot>(f.host.b, 'team.snapshot');
  await selectProject(f, 'project-a');
  await cdp.evaluate('(() => window.__agentTeamsDevStore.getState().openTeamTab(' +
    JSON.stringify(f.host.logical.key) + ', ' + JSON.stringify(f.projectA) + '))()');
  await waitFor(visibleTask(f.host.a.key, 'PROJECT_A_TASK_ONLY'), 'project A open for the run');
  const runNow = section + ' button[aria-label="Run now"]';
  if (!await cdp.evaluate('Boolean(document.querySelector(' + JSON.stringify(runNow) + '))')) {
    await clickSelector(section + ' > div > button', 'Schedules section header of project A');
  }
  await clickSelector(runNow, 'Run now');
  const runs = await waitForJson<StoredRun[]>(
    runsFile,
    (list) => list.length > 0 && !['pending', 'warming_up', 'warm', 'running'].includes(list[0].status),
    'the scheduled run is recorded', SCHEDULED_RUN_SETTLE_MS, projectScheduleRunStatus
  );
  const recorded = runs[0];
  assert.equal(recorded.teamName, f.host.logical.key, 'The run belongs to the original imported logical team');
  assert(recorded.linkedTaskId, 'The run must link the task it saved: ' + JSON.stringify(recorded));
  assert.equal(recorded.executionTeamName, f.host.a.key,
    'The run must say which project copy holds its task: ' + JSON.stringify(recorded));
  const taskFile = (await hostRead<BackendTeamSnapshot>(f.host.a, 'team.snapshot')).tasks
    .find(task => task.id === recorded.linkedTaskId);
  assert(taskFile, 'The scheduled task must be on the board of the project copy');
  assert(JSON.stringify(taskFile).includes('SCHEDULED_PROJECT_A_PROMPT'),
    'The task on the copy must carry the scheduled instructions');
  assert.deepEqual((await hostRead<BackendTeamSnapshot>(f.host.b, 'team.snapshot')).tasks,
    otherBefore.tasks, 'The other project must not get the scheduled task');
  assert.deepEqual((await hostRead<BackendTeamSnapshot>(f.host.logical, 'team.snapshot')).tasks, [],
    'The logical team must never get a board of its own');
  await verifyScheduledNativeEffect(f, recorded);
  await cdp.screenshot(path.join(f.screenshots, 'schedule-run.png'));

  // 6. The global Schedules page opens the same dialog without any project: editing a schedule
  // made for project B must keep B, although the team was created in project A.
  const forB = await ipcOutcome('window.electronAPI.schedules.create(' + JSON.stringify({
    teamName: f.host.logical.key, executionMode: 'agent', taskFirst: true, reviewedSavedPrompt: true,
    label: 'SCHEDULE_FOR_B', cronExpression: '0 9 * * 1-5', timezone: 'UTC',
    launchConfig: { cwd: f.projectB, prompt: 'SCHEDULED_PROJECT_B_PROMPT', providerId: 'anthropic' },
  }) + ')');
  assert(forB.ok, 'A schedule for project B must be accepted: ' + JSON.stringify(forB));
  const gone = await ipcOutcome('window.electronAPI.schedules.create(' + JSON.stringify({
    teamName: f.host.logical.key, executionMode: 'agent', taskFirst: true, reviewedSavedPrompt: true,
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
 * history mode is required), launch it in a project it never ran in, retain the original retry,
 * and check the same saved copy, review policy, logical progress and no-effect refusals through
 * the actual public Host product. Detached legacy files remain unchanged.
 */
async function verifyHttpCreateAndLaunch(f: Fixture) {
  assert(cdp && f.host);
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
  const canonicalName = 'http-' + f.logical.slice('history-'.length);
  const teamDir = path.join(f.rootTeams, canonicalName);
  const command = () => { const commandId = randomUUID(); return { commandId, idempotencyKey: commandId }; };
  // The contexts index keys a Windows project folder in lower case.
  const projectKey = (value: string) =>
    process.platform === 'win32' ? path.normalize(value).toLowerCase() : value;

  // 1. The history mode is required over HTTP; a per-project team is the same draft as in the app.
  const withoutMode = await call('POST', '/api/teams', { teamName: canonicalName, cwd: f.projectA, members: [], command: command() });
  assert.equal(withoutMode.status, 400, 'HTTP create without a mode: ' + JSON.stringify(withoutMode));
  assert.equal(withoutMode.body?.code, 'PROJECT_CONTEXT_MODE_REQUIRED');
  // The normal pinned SDK uses the same owned model boundary as the earlier project-affinity proof.
  const created = await call('POST', '/api/teams', {
    teamName: canonicalName, projectContextMode: 'per_project', displayName: 'HTTP per-project team', cwd: f.projectA,
    providerId: 'anthropic', command: command(),
    members: [{ name: 'alice', role: 'Developer' }],
  });
  assert.equal(created.status, 201, 'HTTP create: ' + JSON.stringify(created));
  assert.equal(created.body?.projectContextMode, 'per_project');
  assert.equal(typeof created.body?.teamName, 'string');
  const team = hostKey(String(asRecord(created.body).teamName)), logical = Object.freeze({ key: team, name: canonicalName });
  httpNativeSelection = Object.freeze({ logical, projectPath: f.projectC });
  const route = '/api/teams/' + encodeURIComponent(team);
  const detail = async (key = team) => {
    const result = await call('GET', '/api/teams/' + encodeURIComponent(key) + '?configuration=1');
    assert.equal(result.status, 200, 'Original HTTP configuration must remain readable');
    return asRecord(result.body);
  };
  assert.equal(asRecord((await detail()).config).projectContextMode, 'per_project');
  assert.equal(await hostRead(logical, 'team.launch.read'), null, 'The logical definition is never a native launch');
  await assert.rejects(readFile(path.join(teamDir, 'config.json')), { code: 'ENOENT' });
  // A review flow saved before the team ever ran: no board exists yet, the team keeps it.
  const teamFlow = { reviewFlow: 'lead_then_human', reviewFlowPrompt: 'E2E new copy' };
  const flowSaved = await ipcOutcome('(async()=>{const {api}=await import("/api/index.ts");return api.reviewFlow.setTeamOverride(' +
    JSON.stringify(team) + ', ' + JSON.stringify(teamFlow) + ');})()');
  assert(flowSaved.ok, 'The review flow of a team that never ran must be saved: ' + JSON.stringify(flowSaved));

  // 2. Launch it in a project it never ran in: one copy, made from the definition, in that folder.
  const original = await detail(), saved = asRecord(original.savedRequest);
  assert.match(String(saved.savedSettingsFingerprint), /^[a-f0-9]{64}$/);
  const request = Object.freeze({ cwd: f.projectC, command: Object.freeze(command()),
    savedSettingsFingerprint: saved.savedSettingsFingerprint });
  const launched = await call('POST', route + '/launch', request);
  assert.equal(launched.status, 200, 'HTTP launch: ' + JSON.stringify(launched));
  const runIds = [String(launched.body?.runId)];
  const replay = await call('POST', route + '/launch', request);
  assert.equal(replay.status, 200); assert.equal(replay.body?.runId, launched.body?.runId,
    'The exact original command/body must replay its one admitted run');
  const copy = await captureHttpProject();
  assert.equal(projectKey(copy.projectPath!), projectKey(f.projectC),
    'The copy must belong to the project of the launch');
  const copyMeta = await detail(copy.key);
  assert.equal(asRecord(copyMeta.config).projectContextMode, 'shared', 'A copy is an ordinary team');
  const copyPolicy = await hostRead<BackendReviewFlowView>(copy, 'team.review-flow.read');
  assert.deepEqual(copyPolicy.settings, teamFlow, 'The child board reads its inherited review policy');
  const childOverride = await ipcOutcome('(async()=>{const {api}=await import("/api/index.ts");return api.reviewFlow.setTeamOverride(' +
    JSON.stringify(copy.key) + ',{reviewFlow:"human_approval",reviewFlowPrompt:"must not persist"});})()');
  assert(!childOverride.ok && /read-only-project-history/.test(childOverride.error ?? ''),
    'A project copy cannot gain an independent review-policy override');
  assert.deepEqual(await hostRead(copy, 'team.review-flow.read'), copyPolicy, 'Rejected child override cannot change its policy');
  const copyBoard = (await hostRead<BackendTeamSnapshot>(copy, 'team.snapshot')).kanbanState;
  assert.equal(copyBoard.reviewFlow, 'lead_then_human', 'The new copy inherits its logical review flow');
  assert.equal(copyBoard.reviewFlowPrompt, 'E2E new copy');
  // Even before its first run is ready, the copy is reported as a project of the team (never its own entry).
  const flowOverview = await ipcOutcome('(async()=>{const {api}=await import("/api/index.ts");return api.reviewFlow.getOverview();})()');
  const httpTeamFlow = (flowOverview.value?.projectTeams as Record<string, {
    projects: { executionTeamName: string }[];
  }> | undefined)?.[team];
  assert(httpTeamFlow?.projects.some((project) => project.executionTeamName === copy.key),
    'The review flow overview must fold the new copy into its team: ' + JSON.stringify(httpTeamFlow));
  assert.equal(projectKey(String(asRecord(copyMeta.savedRequest).cwd)), projectKey(f.projectC));
  assert.equal(await hostRead(logical, 'team.launch.read'), null);
  assert.deepEqual((await hostRead<BackendTeamSnapshot>(logical, 'team.snapshot')).tasks, []);
  await assert.rejects(readFile(path.join(teamDir, 'config.json')), { code: 'ENOENT' },
    'The team itself must never become a runnable team');
  // Only an actual terminal failed run permits a separately authored retry intent.
  const settle = async (runId: string) => {
    const deadline = Date.now() + 90_000;
    for (;;) {
      const progress = await call('GET', '/api/teams/provisioning/' + encodeURIComponent(runId));
      assert.equal(progress.status, 200, 'Provisioning status: ' + JSON.stringify(progress));
      assert.equal(progress.body?.teamName, team, 'The progress must name the team, not its copy');
      assert.equal(progress.body?.runId, runId);
      const state = progress.body?.state;
      if (['ready', 'failed', 'cancelled', 'disconnected'].includes(String(state))) return state;
      assert(Date.now() < deadline, 'The HTTP launch did not settle: ' + JSON.stringify(progress.body));
      await pause(500);
    }
  };
  let finalState = await settle(String(launched.body?.runId));
  if (finalState !== 'ready') {
    assert.equal(finalState, 'failed', 'Cancellation or disconnection cannot authorize a new launch intent');
    const failed = await hostRead<BackendLaunchSnapshot>(copy, 'team.launch.read');
    assert.equal(failed.launchId, parseHostTeamRunId(runIds[0]!).launchId);
    assert(failed.members.some(member => member.status === 'failed'));
    const retry = await call('POST', route + '/launch', { ...request, command: command() });
    assert.equal(retry.status, 200, 'Retry in the same project: ' + JSON.stringify(retry));
    finalState = await settle(String(retry.body?.runId));
    runIds.push(String(retry.body?.runId));
    assert.deepEqual(await captureHttpProject(), copy, 'The retry must reuse the original project copy');
  }
  const execution = await hostRead<BackendLaunchSnapshot>(copy, 'team.launch.read');
  assert.equal(execution.launchId, parseHostTeamRunId(runIds.at(-1)!).launchId);
  if (finalState === 'ready') {
    assert.equal(execution.ready, 2); assert.equal(execution.expected, 2);
    for (const member of execution.members) {
      const runtime = await hostRead<BackendRuntimeSnapshot>(copy, 'runtime.read', {
        memberId: member.memberId, expectedGeneration: member.generation });
      assert.equal(runtime.generation, member.generation); assert.equal(runtime.custody, 'owned');
      assert(runtime.attached && member.nativeReady && member.usable);
    }
  } else assert.equal(finalState, 'failed');
  await cdp.screenshot(path.join(f.screenshots, 'http-launch.png'));

  // 3. The app and HTTP list the same rows. A copy is folded into its team once it was ready;
  // a copy whose first run never got ready stays visible (the list hides only proven copies).
  const listTeams = async () => await cdp!.evaluate(
    '(async () => {const {api}=await import("/api/index.ts");return (await api.teams.list()).map((t) => t.teamName);})()'
  ) as string[];
  if (finalState === 'ready') {
    // Readiness of the copy is confirmed in the background after the run reports ready.
    await waitFor('(async () => {const {api}=await import("/api/index.ts");return !(await api.teams.list()).some((t) => t.teamName === ' +
      JSON.stringify(copy.key) + ');})()', 'the ready copy is folded into its team');
  }
  const listed = await listTeams();
  const httpList = await call('GET', '/api/teams');
  const httpNames = (httpList.body as unknown as { teamName: string }[]).map((t) => t.teamName);
  const ours = (names: string[]) =>
    names.filter((name) => name === team || name === copy.key).sort();
  assert(listed.includes(team), 'The app must list the team created over HTTP');
  assert.deepEqual(ours(httpNames), ours(listed), 'HTTP and the app must list the same rows');

  // 4. Refusals change nothing. Native custody, not a terminal progress label, decides whether
  // another project is blocked: a failed but fully released launch is not an unresolved owner.
  const beforeRefusals = nativeObservations.length;
  const byCopyName = await call('POST', '/api/teams/' + encodeURIComponent(f.host.a.key) + '/launch', { cwd: f.projectA, command: command() });
  assert.equal(byCopyName.status, 409, 'Copy by name: ' + JSON.stringify(byCopyName));
  assert.equal(byCopyName.body?.code, 'PROJECT_COPY_NOT_LAUNCHABLE');
  const fixtureIndex = await readFile(f.indexPath, 'utf8');
  const oldSettings = asRecord((await detail(f.host.logical.key)).savedRequest);
  const missing = await call('POST', '/api/teams/' + encodeURIComponent(f.host.logical.key) + '/launch', {
    cwd: path.join(f.root, 'no-such-project'), command: command(), savedSettingsFingerprint: oldSettings.savedSettingsFingerprint,
  });
  assert.equal(missing.status, 400, 'Missing folder: ' + JSON.stringify(missing));
  assert.equal(await readFile(f.indexPath, 'utf8'), fixtureIndex,
    'A refused launch must not touch the contexts index');
  const currentLaunch = await hostRead<BackendLaunchSnapshot>(copy, 'team.launch.read');
  assert.equal(currentLaunch.launchId, execution.launchId);
  const originalMembers = (launch: BackendLaunchSnapshot) => launch.members.map(({ memberId, generation, attemptId }) =>
    ({ memberId, generation, attemptId }));
  assert.deepEqual(originalMembers(currentLaunch), originalMembers(execution));
  const currentRuntime = await Promise.all(currentLaunch.members.map(async member => {
    if (member.generation === null) { assert(member.noAllocation); return null; }
    const runtime = await hostRead<BackendRuntimeSnapshot>(copy, 'runtime.read', {
      memberId: member.memberId, expectedGeneration: member.generation });
    assert.equal(runtime.generation, member.generation); assert.notEqual(runtime.custody, 'unknown');
    return runtime;
  }));
  const recheckedLaunch = await hostRead<BackendLaunchSnapshot>(copy, 'team.launch.read');
  assert.equal(recheckedLaunch.launchId, execution.launchId);
  assert.deepEqual(originalMembers(recheckedLaunch),
    originalMembers(currentLaunch), 'The original HTTP attempt cannot change during its custody read');
  const blockedByOriginal = recheckedLaunch.members.some(member => ['pending-bootstrap', 'pending-human'].includes(member.status)) ||
    currentRuntime.some(runtime => runtime?.attached && runtime.custody === 'owned');
  if (blockedByOriginal) {
    const elsewhere = await call('POST', route + '/launch', { ...request, cwd: f.projectA, command: command() });
    assert.equal(elsewhere.status, 409, 'Second project: ' + JSON.stringify(elsewhere));
    assert.equal(elsewhere.body?.code, 'TEAM_PROJECT_CONTEXT_RUNNING');
    assert.deepEqual(await captureHttpProject(), copy, 'A refused launch cannot retain another project reservation');
  } else {
    assert.equal(finalState, 'failed', 'A ready original must still have its observed native custody');
    for (const [index, runtime] of currentRuntime.entries()) if (runtime) {
      assert.equal(runtime.custody, 'released'); assert.equal(runtime.attached, false);
      assert(['closed', 'unopened'].includes(runtime.phase));
      if (runtime.phase === 'unopened') assert(recheckedLaunch.members[index]!.noAllocation && !runtime.sealed);
      assert(runtime.inputs.every(input => input.phase === 'terminal' && input.terminal !== undefined));
      assert(runtime.interactions.every(interaction => interaction.phase === 'resolved'));
    }
  }
  assert.equal(nativeObservations.length, beforeRefusals, 'Refused HTTP launch cannot deliver model input');
  await assertSourceArchive(f);
  const shared = await call('POST', '/api/teams', {
    teamName: canonicalName + '-shared', cwd: f.projectA, projectContextMode: 'shared', members: [], command: command(),
  });
  assert.equal(shared.status, 201, 'Explicit shared create: ' + JSON.stringify(shared));
  assert.equal(shared.body?.projectContextMode, 'shared');
  hostKey(String(shared.body?.teamName));
  return { team, launchStatus: launched.status, finalState, copy: copy.name, copyKey: copy.key,
    nativeLaunchIds: runIds.map(runId => {
      const original = parseHostTeamRunId(runId);
      assert.equal(original.handleId, parseHostTeamSelectionKey(copy.key)); return original.launchId;
    }) };
}

interface HistoryMcpClient {
  connect(transport: unknown): Promise<void>;
  callTool(input: { name: string; arguments: Record<string, unknown> }, schema: undefined,
    options: { timeout: number }): Promise<{ isError?: boolean; content: { type: string; text?: string }[];
      structuredContent?: { code?: string; outcome?: string } }>;
  close(): Promise<void>;
}

/** Actual trusted Copy and native clipboard, followed by the standard MCP SDK transport. */
async function connectHistoryMcp() {
  assert(cdp && nativeSelection && app && debuggerPort !== null && originalBrowserWebSocket);
  await cdp.evaluate('window.__agentTeamsDevStore.getState().openSettingsTab("externalAgentConnection")');
  await waitFor('(async()=>{const info=await window.electronAPI.externalAgentConnection.getConnectionInfo();' +
    'return info.mcp.status==="ready"&&info.control.status==="ready";})()', 'actual authenticated MCP server');
  const info = await cdp.evaluate('window.electronAPI.externalAgentConnection.getConnectionInfo()') as ConnectionInfoV1;
  assert.equal(info.mcp.authentication, 'bearer'); assert(info.mcp.url);
  assert(!/"(?:token|registrationToken|headers)"|Bearer /.test(JSON.stringify(info)), 'Public discovery must not expose registration');
  // The manual tab includes the visible help text; match the complete original control.
  await clickText('[role=tab]', 'Set up manuallyUse a command or MCP address.', 'Set up manually');
  await clickText('[role=tab]', 'Other MCP client');
  // Reuse only this harness's original debugger; Copy must not enable external renderer access.
  await nativeSelection.assertCurrent();
  assert.equal(app.exitCode, null); assert.equal(app.signalCode, null);
  const versionResponse = await fetch('http://127.0.0.1:' + debuggerPort + '/json/version', { redirect: 'error' });
  assert(versionResponse.ok);
  const version = asRecord(await versionResponse.json());
  assert.equal(version.webSocketDebuggerUrl, originalBrowserWebSocket, 'The original browser debugger cannot be replaced');
  await nativeSelection.assertCurrent();
  assert.equal(app.exitCode, null); assert.equal(app.signalCode, null);
  const browser = await CdpClient.connect(originalBrowserWebSocket);
  let authorization = '';
  try {
    await browser.send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
    await cdp.send('Page.bringToFront');
    const previousClipboard = await cdp.evaluate('navigator.clipboard.readText()');
    try {
      await clickText('button', 'Copy setup');
      await waitFor('Array.from(document.querySelectorAll("[role=status]")).some(e=>e.getClientRects().length&&' +
        'e.textContent.includes("Copied. Complete the setup in your agent."))', 'real native Copy completed');
      let config: Record<string, unknown>;
      try { config = asRecord(JSON.parse(String(await cdp.evaluate('navigator.clipboard.readText()')))); }
      catch { throw new Error('Actual Copy did not produce its registration config'); }
      assert.equal(config.url, info.mcp.url); authorization = String(asRecord(config.headers).Authorization);
      assert(/^Bearer [\w-]{43}$/.test(authorization), 'Actual Copy must supply a private registration credential');
    } finally { await cdp.evaluate('navigator.clipboard.writeText(' + desktopJsLiteral(previousClipboard) + ')'); }
  } finally { try { await browser.send('Browser.resetPermissions'); } finally { await browser.close(); } }
  const sdk = createRequire(path.join(repoRoot, 'packages/legacy-agent-host/package.json'));
  const { Client } = sdk('@modelcontextprotocol/sdk/client/index.js') as { Client: new(info: {name:string;version:string}) => HistoryMcpClient };
  const { StreamableHTTPClientTransport } = sdk('@modelcontextprotocol/sdk/client/streamableHttp.js') as {
    StreamableHTTPClientTransport: new(url: URL, options: {requestInit:{headers:{Authorization:string}}}) => unknown };
  const client = externalMcpClient = new Client({ name: 'TEST-project-history', version: '1' });
  try { await client.connect(new StreamableHTTPClientTransport(new URL(info.mcp.url), { requestInit: { headers: { Authorization: authorization } } })); }
  catch { throw new Error('Actual copied registration could not connect to its original MCP server'); }
  const assertCurrent = async () => {
    const current = await cdp!.evaluate('window.electronAPI.externalAgentConnection.getConnectionInfo()') as ConnectionInfoV1;
    assert.deepEqual(current.context, info.context, 'No silent MCP context retarget');
    assert.equal(current.mcp.generation, info.mcp.generation, 'The original MCP server cannot be replaced');
    assert.equal(current.mcp.url, info.mcp.url); assert.equal(current.mcp.status, 'ready');
  };
  const call = async (name: string, args: Record<string, unknown>) => {
    await assertCurrent();
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 120_000 });
    await assertCurrent();
    const text = result.content.filter(row=>row.type==='text').map(row=>row.text ?? '').join('\n');
    if (result.isError) throw Object.assign(new Error(text), result.structuredContent);
    return text;
  };
  const discovery = JSON.parse(await call('app_get_connection_info', {})) as ConnectionInfoV1;
  assert.deepEqual(discovery.context, info.context); assert.equal(discovery.mcp.url, info.mcp.url);
  assert(!JSON.stringify(discovery).includes(authorization.slice(7)), 'MCP discovery must not disclose its credential');
  const refusal = async (name: string, args: Record<string, unknown>) => {
    const outcome = await call(name, args).then(() => null, (error: Error & { code?: string; outcome?: string }) => error);
    assert(outcome, name + ' must be refused: ' + JSON.stringify(args));
    return outcome;
  };
  return { call, refusal, assertCurrent };
}
/** Complete original outbox, including entries deliberately hidden by the user queue projection. */
async function readMcpOutbox(teamName: string) {
  assert(nativeSelection && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(teamName));
  await nativeSelection.assertCurrent();
  const parent = path.join(nativeSelection.storageRoot, 'teams', teamName, '.host-owner');
  assert.equal(await realpath(parent), parent);
  const parentBefore = await lstat(parent, { bigint: true }), directory = path.join(parent, 'outbox');
  assert(parentBefore.isDirectory());
  const identity = (stat: BigIntStats) => [stat.dev, stat.ino, stat.uid, stat.mode, stat.birthtimeNs];
  const stable = (stat: BigIntStats) => [...identity(stat), stat.nlink, stat.size, stat.mtimeNs, stat.ctimeNs];
  const checkParent = async () => { assert.equal(await realpath(parent), parent);
    assert.deepEqual(identity(await lstat(parent, { bigint: true })), identity(parentBefore)); await nativeSelection!.assertCurrent(); };
  const before = await lstat(directory, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null; throw error;
  });
  if (!before) { await checkParent(); return { present: false, ownerIdentity: identity(parentBefore), files: [] }; }
  assert(before.isDirectory() && !before.isSymbolicLink()); assert.equal(await realpath(directory), directory);
  const entries = (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  assert(entries.length <= 256 && entries.every(entry => entry.isFile() && !entry.isSymbolicLink()));
  const files = []; let bytes = 0;
  for (const entry of entries) {
    const file = path.join(directory, entry.name), stat = await lstat(file, { bigint: true });
    assert(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 1024n * 1024n); assert.equal(await realpath(file), file);
    bytes += Number(stat.size); assert(bytes <= 8 * 1024 * 1024);
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      assert.deepEqual(stable(await handle.stat({ bigint: true })), stable(stat));
      const data = await handle.readFile(); assert.equal(data.length, Number(stat.size));
      assert.deepEqual(stable(await handle.stat({ bigint: true })), stable(stat));
      assert.deepEqual(stable(await lstat(file, { bigint: true })), stable(stat));
      files.push({ name: entry.name, identity: identity(stat), digest: createHash('sha256').update(data).digest('hex') });
    } finally { await handle.close(); }
  }
  assert.deepEqual(stable(await lstat(directory, { bigint: true })), stable(before)); await checkParent();
  return { present: true, ownerIdentity: identity(parentBefore), identity: identity(before), files };
}
async function readMcpInboxes(team: HistoryHostTeam) {
  const snapshot = await hostRead<BackendTeamSnapshot>(team, 'team.snapshot');
  assert.equal(snapshot.teamName, team.name);
  const queues = await Promise.all(snapshot.members.map(async member => {
    const value = await hostRead<BackendQueuedUserMessages>(team, 'team.queue.read', { member: member.name });
    assert.equal(value.nextCursor ?? null, null); return { member: member.name, messages: value.messages };
  }));
  return { messages: snapshot.messages, queues, outbox: await readMcpOutbox(snapshot.teamName) };
}
/** Before the first original native turn; later launch-settings deliberately captures B. */
async function verifyMcpNeverCapturedMessage(f: Fixture) {
  assert(f.host && !externalMcpConnection);
  externalMcpConnection = await connectHistoryMcp();
  const original = await Promise.all([f.host.a, f.host.b].map(readMcpInboxes));
  const generations = async () => Promise.all([f.host!.a, f.host!.b].map(async team => {
    const launch = await hostRead<BackendLaunchSnapshot | null>(team, 'team.launch.read');
    assert(!launch || launch.members.every(member=>member.generation===null && member.noAllocation));
    return launch && { launchId: launch.launchId, members: launch.members.map(({memberId,generation,attemptId})=>({memberId,generation,attemptId})) };
  }));
  assert.equal((await hostRead<BackendTeamSnapshot>(f.host.b, 'team.snapshot')).runtimeNeverLaunched, true);
  const before = await generations(), nativeBefore = nativeObservations.length;
  const offline = await externalMcpConnection.refusal('message_send', { teamName: f.host.logical.key,
    projectPath: f.projectB, expectedBoard: f.host.b.key, commandId: randomUUID(),
    from: 'user', to: 'alice', text: 'MCP_BOARD_MESSAGE_PROJECT_B' });
  assert.equal(offline.code, 'invalid'); assert.equal(offline.outcome, 'rejected');
  assert.deepEqual(await Promise.all([f.host.a, f.host.b].map(readMcpInboxes)), original);
  assert.deepEqual(await generations(), before); assert.equal(nativeObservations.length, nativeBefore);
  neverCapturedMcpRefusal = offline.code; await assertSourceArchive(f);
}

/** Authenticated external board tools retain original project affinity and visible UI effects. */
async function verifyMcpBoardTools(f: Fixture, http: { team: string; finalState: unknown }) {
  assert(cdp && f.host && externalMcpConnection && externalMcpClient && neverCapturedMcpRefusal);
  await externalMcpConnection.assertCurrent();
  const { call, refusal } = externalMcpConnection;
  // Board compatibility uses the quiescent shared C owner.
  const nativeBeforeShared = nativeObservations.length;
  await selectProject(f, 'project-empty'); await cdp.evaluate('window.__agentTeamsDevStore.getState().openTeamsTab()');
  await clickSelector('div[role=button][data-team-name="' + f.partnerC + '"] button[aria-label="Launch team"]', 'original quiescent shared partner Launch');
  const selectedHost = 'Array.from(document.querySelector("[role=dialog]")?.querySelectorAll("span") ?? [])' +
    '.map(span=>span.textContent?.trim()).find(text=>text?.startsWith("host-team:"))';
  await waitFor('Boolean(' + selectedHost + ')', 'shared partner captured selection');
  const shared: HistoryHostTeam = { key: hostKey(String(await cdp.evaluate(selectedHost))), name: f.partnerC };
  assert.equal((await hostRead<BackendTeamSnapshot>(shared, 'team.snapshot')).teamName, f.partnerC);
  await clickText('[role=dialog] button', 'Close');
  assert.equal((await hostRead<BackendTeamSnapshot>(shared, 'team.snapshot')).runtimeNeverLaunched, true);
  assert.equal(nativeObservations.length, nativeBeforeShared, 'Shared imports cannot dispatch native input');
  await assertSourceArchive(f);
  const taskFiles = async (team: HistoryHostTeam) => (await hostRead<BackendTeamSnapshot>(team, 'team.snapshot')).tasks;
  const indexBefore = await readFile(f.indexPath, 'utf8');
  const logicalTasksBefore = await taskFiles(f.host.logical);
  const copyBTasksBefore = await taskFiles(f.host.b);
  const logical = { teamName: f.host.logical.key };
  const control = await cdp.evaluate('window.electronAPI.httpServer.getStatus()') as {running:boolean;port:number};
  assert(control.running);
  for (const team of [f.host.a, f.host.b]) {
    const response = await fetch('http://127.0.0.1:' + control.port + '/api/teams/' + encodeURIComponent(logical.teamName) +
      '/board-target?projectPath=' + encodeURIComponent(team.projectPath!), { signal: AbortSignal.timeout(120_000) });
    assert.equal(response.status, 200); assert.equal(asRecord(await response.json()).teamName, team.key);
  }

  // 1. The board of the project named by projectPath, and only that one.
  await call('task_create', {
    ...logical, projectPath: f.projectA, expectedBoard: f.host.a.key, commandId: randomUUID(),
    subject: 'MCP_BOARD_PROJECT_A', createdBy: 'user',
  });
  const listA = await call('task_list', { ...logical, projectPath: f.projectA });
  const listB = await call('task_list', { ...logical, projectPath: f.projectB });
  assert(listA.includes('MCP_BOARD_PROJECT_A') && listA.includes('PROJECT_A_TASK_ONLY'),
    'task_list of project A: ' + listA.slice(0, 400));
  assert(listB.includes('PROJECT_B_TASK_ONLY') && !listB.includes('MCP_BOARD_PROJECT_A'),
    'A task written for project A is listed in project B: ' + listB.slice(0, 400));
  assert.deepEqual(await taskFiles(f.host.b), copyBTasksBefore, 'Project B got a task');
  const inboxBefore = await Promise.all([f.host.a, f.host.b].map(readMcpInboxes));
  const message = { ...logical, projectPath: f.projectB, expectedBoard: f.host.b.key,
    commandId: randomUUID(), to: 'alice', text: 'MCP_BOARD_MESSAGE_PROJECT_B' };
  const spoofed = await refusal('message_send', { ...message, from: 'lead' });
  assert.equal(spoofed.code, 'MCP_ACTOR_MISMATCH'); assert.equal(spoofed.outcome, 'not-dispatched');
  assert.deepEqual(await Promise.all([f.host.a, f.host.b].map(readMcpInboxes)), inboxBefore,
    'Impersonation may not publish inbox or outbox effects');

  // 2. Unchanged: a project copy by its exact name, and an ordinary team (a project is ignored).
  // A copy named with a project must be the copy of that project.
  assert((await call('task_list', { teamName: f.host.a.key })).includes('MCP_BOARD_PROJECT_A'));
  assert((await call('task_list', { teamName: f.host.a.key, projectPath: f.projectA }))
    .includes('MCP_BOARD_PROJECT_A'));
  const mismatch = await refusal('task_list', { teamName: f.host.b.key, projectPath: f.projectA });
  assert.equal(mismatch.code, 'PROJECT_MISMATCH', String(mismatch));
  await call('task_create', {
    teamName: shared.key, projectPath: f.projectB, expectedBoard: shared.key, commandId: randomUUID(),
    subject: 'MCP_BOARD_SHARED_TEAM', createdBy: 'user',
  });
  assert((await call('task_list', { teamName: shared.key })).includes('MCP_BOARD_SHARED_TEAM'));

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
    // That original attempt never established a ready original cohort. Released native custody
    // does not manufacture the board-ready proof required by this separate read contract.
    const pending = await refusal('task_list', { teamName: http.team, projectPath: f.projectC });
    assert.equal(pending.code, 'PROJECT_LAUNCH_INCOMPLETE', String(pending));
  }
  assert.equal(await readFile(f.indexPath, 'utf8'), indexBefore, 'A board call changed the contexts index');
  assert.deepEqual(await taskFiles(f.host.logical), logicalTasksBefore, 'The per-project team got a task of its own');
  for (const own of ['config.json', path.join('inboxes', 'alice.json')]) {
    await assert.rejects(readFile(path.join(f.rootTeams, f.logical, own)), { code: 'ENOENT' },
      'The per-project team got a board file: ' + own);
  }

  // 4. The app shows the task in project A, never in project B.
  assert((await hostProductRead<{tasks:{subject:string}[]}>('getData', f.host.a.key)).tasks.some(t=>t.subject==='MCP_BOARD_PROJECT_A'));
  const subjectsB = (await hostProductRead<{tasks:{subject:string}[]}>('getData', f.host.b.key)).tasks.map(t=>t.subject);
  assert(!subjectsB.includes('MCP_BOARD_PROJECT_A'), 'The app shows the project A task in project B');
  await selectProject(f, 'project-a');
  await cdp.evaluate('(() => window.__agentTeamsDevStore.getState().openTeamTab(' +
    JSON.stringify(f.host.logical.key) + ', ' + JSON.stringify(f.projectA) + '))()');
  await waitFor(visibleTask(f.host.a.key, 'MCP_BOARD_PROJECT_A'), 'the MCP task on the project A board');
  await cdp.screenshot(path.join(f.screenshots, 'mcp-board-project-a.png'));
  await externalMcpClient.close(); externalMcpClient = undefined; externalMcpConnection = undefined;
  return { transport: 'real Copy / private native credential / authenticated HTTP',
    sharedSource: f.partnerC,
    messageScope: 'never-captured B refusal before any Schedule/launch-settings capture; later spoofed actor refusal; no inbox/outbox/native effects; positive native peer delivery is qualified separately',
    refusals: [noProject.code, noHistory.code, mismatch.code, spoofed.code, neverCapturedMcpRefusal] };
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
    readFile(path.join(f.rootTeams, team, 'inboxes', 'team-lead.json'), 'utf8').catch(() => '');
  const send = (fromTeam: string, toTeam: string, text: string) =>
    'window.electronAPI.crossTeam.send(' +
    JSON.stringify({ fromTeam, fromMember: 'team-lead', toTeam, text }) + ')';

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
  assert.equal(fromCopy?.from, f.nativeB + '.team-lead', 'Reply route lost');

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
 * ones of its project copy. This is the original typed API contract, including omitted versus
 * explicitly undefined fields; it is not a claim that a physical dialog submitted those cases.
 * Native schedule/Stop and budget controls are exercised separately through the original UI.
 */
async function verifyLaunchSettings(f: Fixture) {
  assert(cdp && f.host);
  const metaOf = (team: HistoryHostTeam) => hostProductRead<Record<string, unknown>>('getSavedRequest', team.key);
  const savedByDialog = () => metaOf(f.host!.logical);
  // IPC keeps keys whose value is undefined, JSON does not: write the object literal by hand.
  const literal = (value: Record<string, unknown>) => '{' + Object.entries(value).map(([key, item]) =>
    JSON.stringify(key) + ':' + (item === undefined ? 'undefined' : JSON.stringify(item))).join(',') + '}';
  const dialogRequest = (cwd: string, chosen: Record<string, unknown>, omit: string[]) => {
    const request: Record<string, unknown> = {
      runtimeSelectionVersion: undefined, teamName: f.host!.logical.key, cwd, prompt: undefined,
      providerId: undefined, providerBackendId: undefined, model: undefined, effort: undefined,
      fastMode: undefined, syncModelsWithLead: undefined, limitContext: undefined,
      skipPermissions: undefined, worktree: undefined, extraCliArgs: undefined, ...chosen,
    };
    for (const key of omit) delete request[key];
    return request;
  };
  // Each case is one original command against a fresh captured revision. Stop the previous
  // native generation first; never turn an uncertain result into a new launch intent.
  const launch = async (cwd: string, chosen: Record<string, unknown>, omit: string[] = []) => {
    await stopImportedTeam(f);
    await selectProject(f, cwd === f.projectA ? 'project-a' : 'project-b');
    await cdp!.evaluate('window.__agentTeamsDevStore.getState().openTeamTab(' +
      desktopJsLiteral(f.host!.logical.key) + ',' + desktopJsLiteral(cwd) + ')');
    const original = await savedByDialog(), commandId = randomUUID();
    assert.equal(typeof original.savedSettingsFingerprint, 'string');
    const request = { ...dialogRequest(cwd, chosen, omit),
      savedSettingsFingerprint: original.savedSettingsFingerprint,
      command: { commandId, idempotencyKey: commandId } };
    // The awaited Launch admission (Host preparation, custody and probes) outlasted the 30 s CDP
    // default on hosted Windows and macOS runners while the renderer itself stayed responsive.
    const result = await ipcOutcome('(async()=>{const {api}=await import("/api/index.ts");return api.teams.launchTeam(' +
      literal(request) + ');})()', LAUNCH_ADMISSION_EVALUATE_MS);
    if (result.ok) assert.equal(result.value?.launchStatus, 'started', 'The original API launch must be admitted');
    return result;
  };
  const definitionWhere = (predicate: (meta: Record<string, unknown>) => boolean, label: string) =>
    observeUntil(label, async () => { const value = await savedByDialog(); return predicate(value) ? value : null; });

  // Older copies carry settings of their own from earlier launches; the definition has none yet.
  const before = await savedByDialog();
  assert(!('model' in before) && !('effort' in before), 'The fixture definition starts without launch settings');
  assert.equal((await metaOf(f.host.b)).extraCliArgs, '--max-turns 6', 'The original imported B copy keeps its own arguments');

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
  const copyA = await observeUntil('trust and runtime arguments in the original project A copy', async () => {
    const meta = await metaOf(f.host!.a);
    return meta.extraCliArgs === '--max-turns 5' && meta.skipPermissions === true ? meta : null;
  });
  assert.equal(copyA.model, 'opus', 'and so are the team settings');

  // 2. A launch in project B that changes them: the team and the launched copy follow, the
  // runtime arguments of project B stay its own, and the copy of project A is now behind the team.
  noteStage('launch-settings:second-b');
  const second = await launch(f.projectB, {
    providerId: 'anthropic', model: 'sonnet', effort: 'medium', limitContext: true,
    extraCliArgs: '--max-turns 6', skipPermissions: false,
  });
  assert(second.ok, 'The launch in project B must be accepted: ' + JSON.stringify(second));
  await definitionWhere((meta) => meta.model === 'sonnet' && meta.effort === 'medium',
    'the change made in project B is saved into the team');
  assert.equal((await savedByDialog())?.model, 'sonnet');
  const copyB = await observeUntil('the original project B launch settings', async () => {
    const meta = await metaOf(f.host!.b); return meta.model === 'sonnet' && meta.effort === 'medium' ? meta : null;
  });
  assert.notEqual(copyB.skipPermissions, true, 'Trust of project A must not reach project B');
  assert.equal(copyB.extraCliArgs, '--max-turns 6', 'Project B keeps its own runtime arguments');
  assert(!('extraCliArgs' in await savedByDialog()), 'Runtime arguments still must not be in the team');
  assert.equal((await metaOf(f.host.a)).model, 'opus', 'The copy of project A is behind the team');

  // 3. An explicit unset goes back to the default for the whole team; the rest is kept.
  noteStage('launch-settings:unset-b');
  const third = await launch(f.projectB, {
    providerId: 'anthropic', model: 'sonnet', effort: undefined, limitContext: true,
    extraCliArgs: '--max-turns 6', skipPermissions: false,
  });
  assert(third.ok, 'The launch that unsets the effort must be accepted: ' + JSON.stringify(third));
  const unset = await definitionWhere((meta) => !('effort' in meta) && meta.model === 'sonnet',
    'the unset effort is cleared in the team');
  assert.equal(unset.limitContext, true);

  // 4. A schedule in project A runs the settings of the team, not the older ones of its copy. The
  // runtime records what it was launched with in the copy: with the stale model of the copy
  // ("opus") it would write that back; the model of the team is "sonnet".
  noteStage('launch-settings:schedule-a');
  await stopImportedTeam(f);
  const schedule = await ipcOutcome('window.electronAPI.schedules.create(' + JSON.stringify({
    teamName: f.host.logical.key, executionMode: 'agent', taskFirst: true, reviewedSavedPrompt: true,
    label: 'SCHEDULE_AFTER_B', cronExpression: '0 9 * * 1-5', timezone: 'UTC',
    launchConfig: { cwd: f.projectA, prompt: 'SCHEDULED_AFTER_B_PROMPT', providerId: 'anthropic' },
  }) + ')');
  assert(schedule.ok, 'The schedule for project A must be accepted: ' + JSON.stringify(schedule));
  const schedulesFile = path.join(f.claudeRoot, 'agent-teams-schedules', 'schedules.json');
  const isOurs = (item: StoredSchedule) => (item as { label?: string }).label === 'SCHEDULE_AFTER_B';
  const stored = (await waitForJson<StoredSchedule[]>(schedulesFile, (list) => list.some(isOurs),
    'the schedule is stored')).find(isOurs);
  assert(stored);
  const copyAMeta = await waitForScheduledLaunch(f, stored.id);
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
  await stopImportedTeam(f);
  const captured = await hostRead<BackendRosterConfiguration>(f.host.logical, 'team.roster.read');
  assert(captured.savedSettings);
  const savedSettings = { ...captured.savedSettings, providerId: 'codex', model: 'codex-model', effort: 'medium', limitContext: true };
  const commandId = randomUUID(), effectsBeforeSeed = nativeObservations.length;
  await cdp.evaluate(`(async()=>{const {api}=await import('/api/index.ts');
    await api.teams.replaceMembers(${desktopJsLiteral(f.host.logical.key)},${desktopJsLiteral({
      command: { commandId, idempotencyKey: commandId },
      configuration: { expectedRevision: captured.revision, savedSettings },
      members: captured.members.filter(member => member.role !== 'lead').map(member => ({ ...member.settings, name: member.name })),
    })});})()`);
  const seeded = await hostRead<BackendRosterConfiguration>(f.host.logical, 'team.roster.read');
  assert.deepEqual(seeded.savedSettings, savedSettings);
  const identities = (roster: BackendRosterConfiguration) => roster.members.map(({ memberId, name, role }) => ({ memberId, name, role }));
  assert.deepEqual(identities(seeded), identities(captured), 'The original roster identities must survive the save-only seed');
  assert.equal(nativeObservations.length, effectsBeforeSeed, 'Save-only settings cannot dispatch native input');
  assert.equal(await hostProductRead('processAlive', f.host.logical.key), false);
  const changed = await launch(f.projectB, { providerId: 'anthropic' }, ['model', 'effort']);
  assert(changed.ok, 'The launch that changes the provider must be accepted: ' + JSON.stringify(changed));
  const afterChange = await definitionWhere((meta) => meta.providerId === 'anthropic',
    'the provider change is saved into the team');
  for (const key of ['model', 'effort', 'limitContext']) {
    assert(!(key in afterChange), key + ' of the old provider must be dropped: ' + JSON.stringify(afterChange));
  }

  await stopImportedTeam(f);
  assert(nativeObservations.every(row => row.team === f.nativeA || row.team === f.nativeB));
  assert.deepEqual(model?.errors, []);
  await assertSourceArchive(f);
}

/** Trigger one original schedule after confirmed Stop and observe its original selected copy. */
async function waitForScheduledLaunch(f: Fixture, scheduleId: string) {
  assert(f.host);
  const runsFile = path.join(f.claudeRoot, 'agent-teams-schedules', 'runs', scheduleId + '.json');
  const result = await ipcOutcome('window.electronAPI.schedules.triggerNow(' + JSON.stringify(scheduleId) + ')');
  assert(result.ok, 'The original schedule trigger must be accepted');
  const runs = await waitForJson<StoredRun[]>(runsFile,
    (list) => list.length === 1 && !['pending', 'warming_up', 'warm', 'running'].includes(list[0].status),
    'the scheduled run is recorded', SCHEDULED_RUN_SETTLE_MS, projectScheduleRunStatus);
  const run = runs[0]!;
  assert.equal(run.teamName, f.host.logical.key); assert.equal(run.executionTeamName, f.host.a.key);
  assert(run.linkedTaskId);
  const launch = await hostRead<BackendLaunchSnapshot>(f.host.a, 'team.launch.read');
  // Task-start ACK precedes upstream input. Observe only this original allocated generation.
  await observeUntil('the later schedule reaches its original native project A generation', async () =>
    nativeObservations.some(row => row.launch.launchId === launch.launchId && row.team === f.nativeA) ? true : null);
  assert(nativeObservations.some(row => row.launch.launchId === launch.launchId && row.team === f.nativeA),
    'The later schedule must reach its actual original native project A generation');
  if (run.status === 'dispatched') {
    const start = await hostRead<BackendCommandReceipt>(f.host.a, 'command.lookup', {}, `${run.id}:start:${run.linkedTaskId}`);
    assert.equal(start.phase, 'completed'); assert.equal(start.operation, 'task.start');
    assert.equal(start.task?.id, run.linkedTaskId); assert.equal(start.notifiedOwner, true);
  } else {
    assert.equal(run.status, 'skipped');
    assert.match(run.summary ?? '', /^Task saved; (selected agent did not become ready|team launch failed)/);
    assert(launch.members.some(member => member.status === 'failed' && !member.noAllocation));
  }
  return hostProductRead<Record<string, unknown>>('getSavedRequest', f.host.a.key);
}


/** Same imported-family budget settings and ordinary Launch admission, before real usage
 * can change the original exact 100/100 accounting fixture. */
async function verifyBudgetEnforcement(f: Fixture) {
  assert(cdp && f.host && nativeSelection);
  await selectProject(f, 'project-a');
  await cdp.evaluate('window.__agentTeamsDevStore.getState().openTeamsTab()');
  const card = 'Array.from(document.querySelectorAll("div[role=button][data-team-name]")).find(e => ' +
    'e.getAttribute("data-team-name") === ' + JSON.stringify(f.host.logical.key) +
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

  const before = await Promise.all([f.host.a, f.host.b].map(team => hostRead<BackendLaunchSnapshot | null>(team, 'team.launch.read')));
  assert(before.every(launch => !launch || launch.members.every(member => member.generation === null && member.noAllocation)));
  assert.equal(nativeObservations.length, 0, 'The budget oracle precedes the first actual native input');
  const openLaunch = '(' + card + ')?.querySelector("button[aria-label=\\"Launch team\\"]")';
  await waitFor('Boolean(' + openLaunch + ')', 'ordinary Launch action on the budgeted team');
  await clickSelector('div[role=button][data-team-name="' + f.host.logical.key + '"] button[aria-label="Launch team"]',
    'ordinary Launch on the same imported family');
  // Observe the same original dialog selection; never manufacture a Host handle.
  const dialog = 'document.querySelector("[role=dialog]")';
  const selectedHost = 'Array.from((' + dialog + ')?.querySelectorAll("span") ?? [])' +
    '.map((span) => span.textContent?.trim()).find((text) => text?.startsWith("host-team:"))';
  await waitFor('(() => { const title = (' + dialog + ')?.querySelector("h2")?.textContent ?? "";' +
    'if (/original runtime|Team Launch unavailable|import held/i.test(title))' +
    ' throw new Error("Ordinary Host Launch did not acquire its original stopped Team");' +
    'return Boolean(' + selectedHost + '); })()', 'captured Host selection in the ordinary Launch dialog');
  const selection = await cdp.evaluate(selectedHost);
  assert.equal(typeof selection, 'string', 'The ordinary dialog must expose its captured selection');
  assert.equal(selection, f.host.logical.key, 'The budget dialog must retain the original imported family owner');
  assert.notEqual(selection, 'host-team:' + f.logical, 'A team name is not a captured handle');
  const hostCard = 'Array.from(document.querySelectorAll("div[role=button][data-team-name]"))' +
    '.find((row) => row.getClientRects().length > 0 && row.getAttribute("data-team-name") === ' +
    JSON.stringify(selection) + ')';
  const hostBlockedCard = 'Boolean((' + hostCard + ')?.querySelector(' +
    JSON.stringify('[aria-label="' + blockedLabel + '"]') + '))';
  await waitFor(hostBlockedCard, 'the same logical budget on the captured Host card');
  // The refusal follows configuration.read, probe.read and probe.start; each took 9-14 s on hosted Windows.
  await waitFor('/TEAM_BUDGET_BLOCKED.*monthly budget reached/.test((' + dialog + ')?.innerText ?? "")',
    'the actual exhausted-budget refusal in ordinary Host Launch', 120_000);
  assert.match(String(await cdp.evaluate('(' + dialog + ')?.innerText')),
    /TEAM_BUDGET_BLOCKED.*monthly budget reached/);
  const submit = 'Array.from((' + dialog + ')?.querySelectorAll("button") ?? [])' +
    '.find((button) => button.textContent?.trim() === "Launch team")';
  assert.equal(await cdp.evaluate('Boolean((' + submit + ')?.disabled)'), true,
    'The exhausted budget must leave the ordinary Launch action disabled');
  assert.equal(nativeObservations.length, 0, 'Budgeted Host Launch must not dispatch native model input');
  const after = await Promise.all([f.host.a, f.host.b].map(team => hostRead<BackendLaunchSnapshot | null>(team, 'team.launch.read')));
  const allocations = (rows: (BackendLaunchSnapshot | null)[]) => rows.map(row => row && ({ launchId: row.launchId,
    admission: row.admission, members: row.members.map(({ memberId, generation, attemptId, noAllocation }) =>
      ({ memberId, generation, attemptId, noAllocation })) }));
  assert.deepEqual(allocations(after), allocations(before), 'Exhausted budget cannot admit or allocate a native member generation');
  await nativeSelection.assertCurrent();
  await cdp.screenshot(path.join(f.screenshots, 'budget-host-launch-blocked.png'));
  await clickText('[role=dialog] button', 'Close', 'ordinary budget refusal close');
  await waitFor('!document.querySelector("[role=dialog]")', 'budgeted Host Launch closed');

  await save({});
  await waitFor('Boolean(' + hostCard + ') && !(' + hostBlockedCard + ')',
    'card budget indicator removed after clearing the limit');
  const cleared = await cdp.evaluate('window.electronAPI.tokenUsage.getBudgetStatus()') as {
    targets: { id: string }[];
  };
  assert(!cleared.targets.some(t => t.id === teamId), 'Cleared budget is no longer active');
  assert.equal(nativeObservations.length, 0, 'Clearing a budget cannot launch a provider');
  await assertSourceArchive(f);
}

async function run() {
  const f = await fixture();
  let success = false;
  let successReceipt: Record<string, unknown> | undefined;
  let cleanupError: unknown;
  let importFailureWindow: HistoryImportDiagnosticWindow | undefined;
  try {
    model = await startGroupChatModelServer(path.join(f.screenshots, 'native-model.ndjson'),
      body => observeNativeModel(f, body));
    noteStage('startup');
    await start(f);
    // On hosted Windows and macOS, the real renderer can exceed 60 s.
    // macOS failure evidence showed the workspace splash still preparing at
    // 55 s. Keep the existing bounded readiness gate and all scenario assertions.
    const rendererStartupBudgetMs = process.platform === 'linux' ? 60_000 : 180_000;
    await waitFor(
      'window.electronAPI?.teams && window.__agentTeamsDevStore',
      'renderer bridge',
      rendererStartupBudgetMs,
      observeRendererBridge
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
    // Preserve the prior saved-copy arguments before the explicit import. From this point on,
    // only public Host owners may author the imported product; its source archive stays byte-identical.
    for (const alias of [f.nativeA, f.nativeB]) {
      const file = path.join(f.rootTeams, alias, 'team.meta.json');
      await json(file, { ...await readJsonFile(file), providerId: 'anthropic', model: 'stale-model', effort: 'low',
        ...(alias === f.nativeB ? { extraCliArgs: '--max-turns 6' } : {}) });
    }
    await captureSourceArchive(f);
    assert.equal(nativeObservations.length, 0, 'Read-only history and saved edits cannot launch a native Team');
    assert.deepEqual(model.errors, []);
    noteStage('schedules');
    const scheduledRun = await verifySchedules(f);
    // verifyScheduledNativeEffect proves the single actual launch, its native participants,
    // original task receipt/input or exact refusal, and ordinary Stop before this next section.
    await assertSourceArchive(f);
    noteStage('launch-settings');
    await verifyLaunchSettings(f);
    const beforeHttp = nativeObservations.length;
    noteStage('http-create-launch');
    const httpLaunch = await verifyHttpCreateAndLaunch(f);
    const afterHttp = nativeObservations.slice(beforeHttp);
    assert(afterHttp.every(row => httpLaunch.nativeLaunchIds.includes(row.launch.launchId)),
      'Each native HTTP observation must belong to its exact admitted original intent');
    assert(afterHttp.every(row => row.team === httpLaunch.copy), 'No other copy may receive HTTP launch input');
    const beforeBoard = nativeObservations.length;
    noteStage('mcp-board');
    const mcpBoard = await verifyMcpBoardTools(f, httpLaunch);
    assert.equal(nativeObservations.length, beforeBoard, 'Saved MCP board operations must not dispatch native input');
    assert.deepEqual(model.errors, []);
    await assertSourceArchive(f);
    success = true;
    successReceipt = {
      ok: true, scope: 'real Electron / typed preload / main / native task + inbox / Attention Inbox project B-A direct navigation / A-B-A / renderer reload / edit the per-project team definition / member settings of a per-project team / one review flow of a per-project team, its project boards and a new copy / cross-team messages (IPC, controller over HTTP, badge) / schedules of a per-project team / launch settings kept by the team / HTTP create and launch of a per-project team / MCP board tools of a per-project team',
      team: f.logical, sandbox: f.root, screenshotDir: f.screenshots,
      providerExecution: 'original pinned Claude SDK with owned loopback model; project affinity only, not OpenCode qualification',
      scheduledRun: { status: scheduledRun.status, summary: scheduledRun.summary },
      nativeObservations: nativeObservations.map(({ input: _input, ...row }) => row),
      readinessModelRequests: modelProbeObservations.length,
      httpLaunch, mcpBoard, budgetEnforcement: 'same imported family before first native input; exact 100/100; ordinary UI monthly refusal; no native generation allocation; cleared limit',
    };
  } catch (error) {
    const diagnostics = failureDiagnostics();
    if (diagnostics.stage === 'schedules') importFailureWindow = {
      startedAtMs: diagnosticStage.startedAtMs,
      failedAtMs: diagnosticStage.startedAtMs + diagnostics.stageElapsedMs,
      platform: process.platform,
    };
    if (importFailureWindow) {
      try {
        const observation = projectHistoryImportOutput({ text: importOutput.join(''), overflow: importOutputOverflow }, importFailureWindow);
        console.error('TEST_PROJECT_HISTORY_IMPORT_STREAM ' + JSON.stringify({
          schemaVersion: 1, source: 'original-launcher-stderr', window: 'original-schedules-stage',
          clocks: 'producer-and-receipt-time', atomicWithFailedWait: false,
          mainPidBound: false, importIntentBound: false, establishesCustodyOrCause: false, ...observation,
        }));
      } catch { /* A fixed stream projection cannot replace the original failure or cleanup. */ }
    }
    console.error('TEST_PROJECT_HISTORY_FAILURE ' + JSON.stringify(diagnostics));
    await cdp?.screenshot(path.join(f.screenshots, 'failure.png')).catch(() => undefined);
    const failure = {
      error: String(error), diagnostics, logs: logs.slice(-80),
      // Read this failed profile's bounded logs before teardown removes evidence; collection never issues a Host request.
      // A held launch-settings Launch also retains the closed Main/Host hold rows (launchHolds).
      createChecks: diagnostics.stage === 'budget-enforcement' || String(diagnostics.stage).startsWith('launch-settings:')
        ? await readCreateCheckDiagnostics(f.env.AGENT_TEAMS_ELECTRON_USER_DATA_DIR,
          { includeWindowsCustody: diagnostics.stage !== 'budget-enforcement' })
        : undefined,
      visibleBody: await cdp?.evaluate('document.body?.innerText').catch(() => null),
    };
    await json(path.join(f.screenshots, 'failure.json'), failure);
    try { console.error('TEST_PROJECT_HISTORY_UI_FAILURE ' + JSON.stringify(projectHistoryScheduleImportFailure(failure.visibleBody))); }
    catch { /* Failure evidence cannot replace the original error. */ }
    try {
      console.error('TEST_PROJECT_HISTORY_SOURCE_FILES ' + JSON.stringify(projectHistorySourceArchiveFailure(
        f.archive, [f.logical, f.nativeA, f.nativeB].map(name => path.join(f.rootTeams, name))
      )));
    } catch { /* Retained file evidence cannot replace the original error. */ }
    try {
      const rows = ['logical', 'project-a', 'project-b'].map((role, index) =>
        ({ role, replica: f.workSyncReplicas?.[index] ?? null }));
      const text = JSON.stringify({ schemaVersion: 1, source: 'original-pre-import-fingerprint-stream',
        atomicWithFailedWait: false, establishesCustodyOrCause: false, absence: 'unknown',
        collections: ['statuses', 'reportIntents', 'outboxItems', 'metricEvents', 'filesToArchive'], rows });
      const line = 'TEST_PROJECT_HISTORY_WORK_SYNC_REPLICA ' + text;
      console.error(Buffer.byteLength(line, 'utf8') <= 2048 ? line :
        'TEST_PROJECT_HISTORY_WORK_SYNC_REPLICA {"schemaVersion":1,"observation":"overflow"}');
    } catch { /* Same-stream evidence cannot replace the original failure or cleanup. */ }
    throw error;
  } finally {
    // Existing teardown budget, with original PID/birth ownership for every observed native child.
    let teardownFinished = false;
    // Windows custody stops native children through the broker and needs longer than POSIX
    // signals; the message is written synchronously because process.exit drops a pending pipe write.
    const cleanupWatchdog = setTimeout(() => {
      writeSync(2, `[project-history-e2e] ${teardownFinished ? 'lingering handles after teardown' : 'teardown budget expired'}; exiting harness\n`);
      process.exit(teardownFinished && success ? 0 : 1);
    }, process.platform === 'win32' ? 120_000 : 15_000);
    try { await externalMcpClient?.close(); } catch (error) { cleanupError = error; success = false; }
    try {
      if (nativeProcesses.roots.length) await nativeProcesses.stop();
      else if (app) await stopUnregisteredApp(app);
    } catch (error) { cleanupError = error; success = false; }
    try { await model?.close(); } catch (error) { cleanupError ??= error; success = false; }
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
    if (importFailureWindow) {
      try {
        const observation = await readHistoryImportDiagnostic({ root: f.root, window: importFailureWindow });
        console.error('TEST_PROJECT_HISTORY_IMPORT_GUARD ' + JSON.stringify({
          schemaVersion: 1, source: 'original-post-cleanup-app-log', atomicWithFailedWait: false,
          establishesCustodyOrCause: false, ...observation,
        }));
      } catch { /* Diagnostic file IO or output cannot replace the original failure or cleanup. */ }
    }
    teardownFinished = true;
    // Unref only after cleanup: failures cannot silently exit before reporting.
    cleanupWatchdog.unref();
    if (cleanupError) console.error('[project-history-e2e] owned native cleanup failed');
  }
  if (cleanupError) throw cleanupError;
  if (success && successReceipt) console.log(JSON.stringify({ ...successReceipt, ownedNativeCleanup: 'complete' }, null, 2));
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
