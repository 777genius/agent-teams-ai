// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { expect, it, onTestFailed, onTestFinished, vi } from 'vitest';

import { FileRuntimeSourceIndex } from '../../../packages/legacy-agent-host/dist/adapters/profile/FileRuntimeSourceIndex';
import { FileManagementCommandStore } from '../../../packages/legacy-agent-host/dist/adapters/providers/FileManagementCommandStore';
import { treeHash } from '../../../packages/legacy-agent-host/tests/fixtures/native-host';
import { DesktopBackendManagementTargets } from '../../../src/features/agent-backend/main/composition/DesktopBackendManagementTargets';
import { CapturedHostClient } from '../../../src/features/agent-backend/main/infrastructure/CapturedHostClient';
import * as capturedHostDiagnostics from '../../../src/features/agent-backend/main/infrastructure/createCapturedHostDiagnostics';
import { HostClientError } from '../../../src/features/agent-backend/main/infrastructure/selectedHostProfile';
import {
  RUNTIME_PROVIDER_MANAGEMENT_CANCEL_MODEL_TEST,
  RUNTIME_PROVIDER_MANAGEMENT_CLEAR_PROJECT_DEFAULT,
  RUNTIME_PROVIDER_MANAGEMENT_CONFIGURE_MODEL_LIMITS,
  RUNTIME_PROVIDER_MANAGEMENT_CONNECT,
  RUNTIME_PROVIDER_MANAGEMENT_CONNECT_API_KEY,
  RUNTIME_PROVIDER_MANAGEMENT_DIRECTORY,
  RUNTIME_PROVIDER_MANAGEMENT_FORGET,
  RUNTIME_PROVIDER_MANAGEMENT_MODELS,
  RUNTIME_PROVIDER_MANAGEMENT_OAUTH_CANCEL,
  RUNTIME_PROVIDER_MANAGEMENT_OAUTH_CODE,
  RUNTIME_PROVIDER_MANAGEMENT_SET_DEFAULT_MODEL,
  RUNTIME_PROVIDER_MANAGEMENT_SETUP_FORM,
  RUNTIME_PROVIDER_MANAGEMENT_TEST_MODEL,
  RUNTIME_PROVIDER_MANAGEMENT_VIEW,
} from '../../../src/features/runtime-provider-management/contracts';
import {
  createRuntimeProviderManagementFeature,
  registerRuntimeProviderManagementIpc,
  removeRuntimeProviderManagementIpc,
} from '../../../src/features/runtime-provider-management/main';
import { CapturedModelProbe } from '../../../src/features/runtime-provider-management/main/adapters/output/CapturedModelProbe';
import { FileManagedProviderPreferences } from '../../../src/features/runtime-provider-management/main/infrastructure/FileManagedProviderPreferences';
import {
  getDesktopProviderManagementPort,
  getDesktopProviderStatusPort,
  registerDesktopAgentBackend,
  removeDesktopAgentBackendHandlers,
  shutdownDesktopAgentBackend,
} from '../../../src/main/ipc/agentBackend';
import {
  CLI_INSTALLER_GET_PROVIDER_STATUS,
  CLI_INSTALLER_GET_STATUS,
  CLI_INSTALLER_VERIFY_PROVIDER_MODELS,
} from '../../../src/preload/constants/ipcChannels';
import { getTeamEffortSelectorPresentation } from '../../../src/renderer/utils/teamEffortOptions';
import { isTeamEffortLevelForProvider } from '../../../src/shared/utils/effortLevels';

import type { TeamHostProfile } from '../../../packages/legacy-agent-host/dist/composition/TeamHost';
import type { DesktopBackendDescriptor } from '../../../src/features/agent-backend/main';
import type * as Dto from '../../../src/features/runtime-provider-management/contracts';
import type {
  CliInstallationStatus,
  CliProviderStatus,
  IpcResult,
} from '../../../src/shared/types';
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron';

const supportedTestNode = (version: string): boolean => {
  const [major, minor, patch] = version.replace(/^v/u, '').split('.').map(Number);
  if (![major, minor, patch].every((value) => Number.isInteger(value))) return false;
  return major === 24 ? minor >= 21
    : major === 26 ? minor > 15 || (minor === 15 && patch! >= 1) : false;
};
const hash = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const digest = async (path: string) => hash(await readFile(path));
const sourcePaths = [
  'src/features/runtime-provider-management/core/domain/managedProviderPreferences.ts',
  'src/features/runtime-provider-management/main/infrastructure/FileManagedProviderPreferences.ts',
  'src/features/runtime-provider-management/main/adapters/output/capturedManagementPreferences.ts',
  'src/features/runtime-provider-management/main/adapters/output/CapturedModelProbe.ts',
  'packages/legacy-agent-host/tests/fixtures/native-host.ts',
  'src/features/runtime-provider-management/main/adapters/output/CapturedProviderOAuth.ts',
  'src/features/runtime-provider-management/main/adapters/output/submitOriginalOAuthCode.ts',
  'src/features/runtime-provider-management/contracts/accountSelection.ts',
  'src/features/agent-backend/main/composition/CapturedManagementAccounts.ts',
  'src/features/runtime-provider-management/main/infrastructure/runtimeProviderOAuthPresentation.ts',
  'src/features/runtime-provider-management/main/infrastructure/runtimeProviderModelTestBoundary.ts',
  'src/features/runtime-provider-management/main/infrastructure/FileProviderOAuthIntentStore.ts',
  'src/features/runtime-provider-management/main/adapters/output/CapturedRuntimeProviderManagementClient.ts',
  'src/features/runtime-provider-management/main/adapters/output/capturedManagementCatalog.ts',
  'src/features/runtime-provider-management/main/composition/createRuntimeProviderManagementFeature.ts',
  'src/features/runtime-provider-management/main/adapters/input/registerRuntimeProviderManagementIpc.ts',
  'src/features/agent-backend/main/composition/DesktopBackendFeature.ts',
  'src/features/agent-backend/main/infrastructure/CapturedProviderManagement.ts',
  'src/features/agent-backend/main/infrastructure/CapturedHostClient.ts',
  'src/features/agent-backend/main/infrastructure/loadDesktopBackendDescriptor.ts',
  'src/main/ipc/agentBackend.ts',
  'src/main/ipc/cliInstaller.ts',
  'src/main/services/infrastructure/CliInstallerService.ts',
  'src/main/index.ts',
  'src/features/runtime-provider-management/main/adapters/output/CapturedRuntimeProviderStatusClient.ts',
  'src/features/runtime-provider-management/core/application/RuntimeProviderStatusPort.ts',
  'src/shared/utils/providerStatusAuthority.ts',
  'src/renderer/store/slices/cliInstallerStatusReconciliation.ts',
  'src/renderer/utils/teamEffortOptions.ts',
  'src/shared/utils/effortLevels.ts',
  'test/features/runtime-provider-management/capturedManagement.safe-e2e.test.ts',
];

it('actual IPC facade → captured Desktop owner → standalone Host → separate TEST native process, without Team bootstrap or fork', async (context) => {
  // Observe only the original calls: fixed stages, bounded counts/timings, no IPC data.
  const startedAt = performance.now();
  const elapsed = () => Math.max(0, Math.round(performance.now() - startedAt));
  const reportPhase = (name: string) => {
    try {
      console.log(
        'TEST management E2E phase:',
        JSON.stringify({ phase: name, elapsedMs: elapsed() })
      );
    } catch {
      /* Preserve the original operation. */
    }
  };
  const stages = new Map<string, string>([
    [CLI_INSTALLER_GET_STATUS, 'status'],
    [CLI_INSTALLER_GET_PROVIDER_STATUS, 'provider-status'],
    [CLI_INSTALLER_VERIFY_PROVIDER_MODELS, 'verify-models'],
    [RUNTIME_PROVIDER_MANAGEMENT_CANCEL_MODEL_TEST, 'cancel-model-test'],
    [RUNTIME_PROVIDER_MANAGEMENT_CLEAR_PROJECT_DEFAULT, 'clear-project-default'],
    [RUNTIME_PROVIDER_MANAGEMENT_CONFIGURE_MODEL_LIMITS, 'configure-model-limits'],
    [RUNTIME_PROVIDER_MANAGEMENT_CONNECT, 'connect'],
    [RUNTIME_PROVIDER_MANAGEMENT_CONNECT_API_KEY, 'connect-api-key'],
    [RUNTIME_PROVIDER_MANAGEMENT_DIRECTORY, 'directory'],
    [RUNTIME_PROVIDER_MANAGEMENT_FORGET, 'forget'],
    [RUNTIME_PROVIDER_MANAGEMENT_MODELS, 'models'],
    [RUNTIME_PROVIDER_MANAGEMENT_OAUTH_CANCEL, 'oauth-cancel'],
    [RUNTIME_PROVIDER_MANAGEMENT_OAUTH_CODE, 'oauth-code'],
    [RUNTIME_PROVIDER_MANAGEMENT_SET_DEFAULT_MODEL, 'set-default-model'],
    [RUNTIME_PROVIDER_MANAGEMENT_SETUP_FORM, 'setup-form'],
    [RUNTIME_PROVIDER_MANAGEMENT_TEST_MODEL, 'test-model'],
    [RUNTIME_PROVIDER_MANAGEMENT_VIEW, 'view'],
  ]);
  type Phase =
    | 'source-snapshot'
    | 'fixture'
    | 'modules'
    | 'connection'
    | 'scenario'
    | 'shutdown'
    | 'receipt'
    | 'complete';
  let phase: Phase = 'source-snapshot',
    failurePhase: Phase | undefined;
  let dispatched = 0,
    settled = 0,
    rejected = 0,
    pendingLimited = false;
  type Pending = { ordinal: number; stage: string; startedMs: number };
  const pending = new Map<number, Pending>();
  const recent: (Pending & { elapsedMs: number; outcome: 'fulfilled' | 'rejected' | 'threw' })[] =
    [];
  type LimitsBoundary = 'target-capture' | 'model-probe' | 'preferences-write';
  type LimitsOutcome = 'entered' | 'fulfilled' | 'rejected' | 'threw';
  const limitsEvents: {
    boundary: LimitsBoundary;
    call: number;
    outcome: LimitsOutcome;
    elapsedMs: number;
  }[] = [];
  let limitsIpcOrdinal: number | undefined,
    limitsOverflow = false;
  const timingPhases = [
    'preparation',
    'predecessor',
    'publication-preparation',
    'candidate-identity',
    'qualification',
    'final-publication',
    'candidate-verification',
    'publication-recheck',
  ] as const;
  type TimingPhase = (typeof timingPhases)[number];
  type TimingEdge = 'entered' | 'completed' | 'failed';
  type TimingRecord = [
    stream: number,
    ipc: number,
    span: number,
    phase: TimingPhase,
    edge: TimingEdge,
    elapsedMs: number,
  ];
  const timingRecords: TimingRecord[] = [];
  const timingTotals = new Map<TimingPhase, [number, number, number]>(
    timingPhases.map((value) => [value, [0, 0, 0]])
  );
  const timingPartials = new Map<number, number>();
  let timingStreams = 0,
    timingObserved = 0,
    timingPending = 0,
    timingTruncated = false,
    timingOverflow = false;
  const timingObservation = () => ({
    inclusive: true,
    ipcCorrelation: 'stderr-receipt-time',
    streams: timingStreams,
    observed: timingObserved,
    unmatchedStages: timingPending,
    partialStreams: [...timingPartials.values()].filter((value) => value > 0).length,
    truncated: timingTruncated,
    overflow: timingOverflow,
    fields: ['stream', 'ipc', 'span', 'phase', 'edge', 'elapsedMs'],
    records: timingRecords.map((row) => [...row]),
    totalFields: ['phase', 'count', 'totalMs', 'maxMs'],
    totals: [...timingTotals].map(([name, row]) => [name, ...row]),
  });
  // Keep the same bounded original stderr observation for the fixed initial catalog IPCs too.
  const timingIpcStages = new Map<number, string>([
    [1, 'status'],
    [2, 'status'],
    [3, 'directory'],
    [4, 'models'],
    [5, 'setup-form'],
    [17, 'view'],
    [18, 'clear-project-default'],
    [19, 'set-default-model'],
    [20, 'set-default-model'],
    [21, 'models'],
    [22, 'configure-model-limits'],
    [26, 'directory'],
  ]);
  let timeoutTiming: ReturnType<typeof timingObservation> | undefined;
  type SourceMethod = 'recover' | 'current' | 'refreshConfiguration' | 'lookup';
  type PreferenceMethod = SourceMethod | 'catalog' | 'probe.start' | 'probe.read' | 'probe.cancel';
  type PreferenceFailure = { ipc: number; method: PreferenceMethod; code: string; outcome: string };
  let lastPreferenceFailure: PreferenceFailure | null = null;
  let timeoutPreferenceFailure: PreferenceFailure | null | undefined;
  type SourceRequest = [
    ipc: number,
    method: PreferenceMethod,
    enteredMs: number,
    outcome: 'pending' | Exclude<LimitsOutcome, 'entered'>,
    durationMs: number | null,
  ];
  const sourceRequests: SourceRequest[] = [];
  let sourceRequestsOverflow = false;
  const observation = () => ({
    phase: failurePhase ?? phase,
    elapsedMs: elapsed(),
    dispatched,
    settled,
    rejected,
    pendingCount: dispatched - settled,
    pendingLimited,
    pending: [...pending.values()].map((row) => ({ ...row, elapsedMs: elapsed() - row.startedMs })),
    recent: [...recent],
    sourceRequests: {
      fields: ['ipc', 'method', 'enteredMs', 'outcome', 'durationMs'],
      overflow: sourceRequestsOverflow,
      records: sourceRequests.map((row) => [...row]),
    },
  });
  let timeoutObservation: ReturnType<typeof observation> | undefined;
  const observe = <T>(channel: string, call: () => T): T => {
    context.signal.throwIfAborted();
    const row = {
      ordinal: ++dispatched,
      stage: stages.get(channel) ?? 'unknown-ipc',
      startedMs: elapsed(),
    };
    if (pending.size < 4) pending.set(row.ordinal, row);
    else pendingLimited = true;
    const finish = (outcome: 'fulfilled' | 'rejected' | 'threw') => {
      try {
        settled++;
        if (outcome !== 'fulfilled') rejected++;
        pending.delete(row.ordinal);
        recent.push({ ...row, elapsedMs: elapsed() - row.startedMs, outcome });
        if (recent.length > 8) recent.shift();
      } catch {
        /* A diagnostic cannot replace the original settlement. */
      }
    };
    try {
      const original = call();
      void Promise.resolve(original).then(
        () => finish('fulfilled'),
        () => finish('rejected')
      );
      return original;
    } catch (error) {
      finish('threw');
      throw error;
    }
  };
  onTestFailed(() => {
    try {
      const line = JSON.stringify({
        kind: 'TEST_MANAGEMENT_IPC_FAILURE',
        diagnosticOnly: true,
        ...(timeoutObservation ?? observation()),
        ...(limitsIpcOrdinal === undefined
          ? {}
          : {
              limitsObservation: {
                ipcOrdinal: limitsIpcOrdinal,
                overflow: limitsOverflow,
                events: [...limitsEvents],
              },
            }),
      });
      if (Buffer.byteLength(line) <= 4096) console.log(line);
    } catch {
      /* Preserve the original timeout/assertion even if observation fails. */
    }
  });
  onTestFailed(() => {
    try {
      const line = JSON.stringify({
        kind: 'TEST_RUNTIME_SOURCE_TIMING',
        diagnosticOnly: true,
        ...(timeoutTiming ?? timingObservation()),
      });
      if (Buffer.byteLength(line) <= 4096) console.log(line);
    } catch {
      /* Timing cannot replace the original refusal or its existing diagnostic. */
    }
  });
  onTestFailed(() => {
    try {
      const line = JSON.stringify({
        kind: 'TEST_PREFERENCE_RPC_FAILURE',
        diagnosticOnly: true,
        failure:
          timeoutPreferenceFailure === undefined ? lastPreferenceFailure : timeoutPreferenceFailure,
      });
      if (Buffer.byteLength(line) <= 1024) console.log(line);
    } catch {
      /* Preserve the original refusal and its existing diagnostics. */
    }
  });
  const repo = resolve(import.meta.dirname, '../../..');
  reportPhase('source-capture');
  const hostTrees = {
    sourceSha256: await treeHash(join(repo, 'packages/legacy-agent-host/src'), '.ts'),
    distSha256: await treeHash(join(repo, 'packages/legacy-agent-host/dist'), '.js'),
  };
  const sourceHashes = Object.fromEntries(
    await Promise.all(sourcePaths.map(async (path) => [path, await digest(join(repo, path))]))
  );
  phase = 'fixture';
  const node = await realpath(process.env.AGENT_BACKEND_TEST_NODE ?? process.execPath);
  const nodeVersion = execFileSync(node, ['--version'], { env: {}, encoding: 'utf8' }).trim();
  // Any Node the repository declares runs this journey; the descriptor records the one in use.
  expect(supportedTestNode(nodeVersion)).toBe(true);
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-oauth-host-desktop-management-')));
  console.log(`TEST management E2E receipt: ${join(root, 'desktop-management-receipt.json')}`);
  for (const name of [
    'home',
    'tmp',
    'workspace',
    'config',
    'data',
    'cache',
    'bin',
    'store',
    'userData',
    'preferences',
    'preferences/global',
    'preferences/project',
  ])
    await mkdir(join(root, name), { mode: 0o700 });
  const fixtureSource = join(
    repo,
    'packages/legacy-agent-host/tests/fixtures/management-opencode-process.ts'
  );
  const fixturePath = join(root, 'bin/TEST-opencode.ts');
  await writeFile(fixturePath, `#!${node}\n` + (await readFile(fixtureSource, 'utf8')), {
    mode: 0o700,
  });
  const reservation = createServer();
  await new Promise<void>((done) => reservation.listen(0, '127.0.0.1', done));
  const address = reservation.address();
  if (!address || typeof address === 'string') throw new Error('No TEST port');
  await new Promise<void>((done) => reservation.close(() => done()));
  const hostEntry = await realpath(join(repo, 'packages/legacy-agent-host/dist/cli.js'));
  const owner = {
    ownerId: 'TEST-owner',
    revision: 'TEST-v1',
    profileId: 'TEST-host',
    protocolVersion: 1 as const,
    buildId: 'TEST-desktop-management',
    storageRoot: join(root, 'store'),
    nodeSha256: await digest(node),
    hostEntrySha256: await digest(hostEntry),
  };
  const environment = {
    HOME: join(root, 'home'),
    TMPDIR: join(root, 'tmp'),
    PATH: `${dirname(node)}:/usr/bin:/bin`,
    XDG_CONFIG_HOME: join(root, 'config'),
    XDG_DATA_HOME: join(root, 'data'),
    XDG_CACHE_HOME: join(root, 'cache'),
    TEST_MANAGEMENT_FIXTURE_ROOT: root,
    OPENCODE_CONFIG_CONTENT: JSON.stringify({ provider: {}, model: 'TEST-api/TEST-model' }),
  };
  const nativeProfile: TeamHostProfile = {
    schemaVersion: 1,
    principalId: 'TEST-human',
    owner,
    teams: [],
    management: [
      {
        provider: 'opencode',
        profileId: 'TEST-management',
        configRevision: 'TEST-config',
        accountBinding: 'TEST-account',
        cwd: join(root, 'workspace'),
        endpoint: `http://127.0.0.1:${address.port}`,
        timeoutMs: 10000,
        executable: { path: fixturePath, sha256: await digest(fixturePath) },
        environment,
      },
    ],
  };
  const nativeProfilePath = join(root, 'host-profile.json');
  const nativeBytes = JSON.stringify(nativeProfile);
  await writeFile(nativeProfilePath, nativeBytes, { mode: 0o600 });
  const ref = { ownerId: owner.ownerId, revision: owner.revision };
  const descriptor: DesktopBackendDescriptor = {
    schemaVersion: 1,
    defaultOwner: ref,
    handles: [],
    owners: [
      {
        ...ref,
        storageRoot: owner.storageRoot,
        profile: {
          profileId: owner.profileId,
          nodeExecutable: node,
          nodeVersion,
          nodeSha256: owner.nodeSha256,
          hostEntry,
          hostEntrySha256: owner.hostEntrySha256,
          expectedBuildId: owner.buildId,
          cwd: join(root, 'workspace'),
          env: {
            ...environment,
            LEGACY_DESKTOP_STARTUP_DIAGNOSTICS: '1',
            LEGACY_AGENT_HOST_PROFILE_PATH: nativeProfilePath,
            LEGACY_AGENT_HOST_PROFILE_SHA256: hash(nativeBytes),
          },
          startupTimeoutMs: 10000,
          requestTimeoutMs: 15000,
          writeTimeoutMs: 5000,
          shutdownTimeoutMs: 10000,
        },
      },
    ],
    management: [
      {
        runtimeId: 'opencode',
        owner: ref,
        contextId: 'local',
        projectPath: null,
        profileId: 'TEST-management',
        configRevision: 'TEST-config',
        preferences: { projectRoot: null, globalRoot: join(root, 'preferences/global') },
      },
      {
        runtimeId: 'opencode',
        owner: ref,
        contextId: 'local',
        projectPath: join(root, 'workspace'),
        profileId: 'TEST-management',
        configRevision: 'TEST-config',
        preferences: {
          projectRoot: join(root, 'preferences/project'),
          globalRoot: join(root, 'preferences/global'),
        },
      },
    ],
  };
  const descriptorPath = join(root, 'desktop-descriptor.json');
  const descriptorBytes = JSON.stringify(descriptor);
  await writeFile(descriptorPath, descriptorBytes, { mode: 0o600 });
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const ipc = {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(channel, handler);
    },
    removeHandler: (channel: string) => {
      handlers.delete(channel);
    },
  } as unknown as IpcMain;
  let contextId = 'local';
  const rendererUrl = 'file:///TEST/renderer/index.html';
  const frame = {
    url: rendererUrl,
    processId: 101,
    routingId: 202,
    frameToken: 'TEST-original-frame',
    isDestroyed: () => false,
  };
  const contents = { mainFrame: frame, getURL: () => rendererUrl, isDestroyed: () => false };
  const window = { webContents: contents, isDestroyed: () => false } as unknown as BrowserWindow;
  const sender = { sender: contents, senderFrame: frame } as unknown as IpcMainInvokeEvent;
  for (const [key, value] of Object.entries({
    ...environment,
    CLAUDE_ROOT: join(root, 'home'),
    CLAUDE_CONFIG_DIR: join(root, 'home'),
    CODEX_HOME: join(root, 'config'),
  }))
    vi.stubEnv(key, value);
  phase = 'modules';
  const { CliInstallerService } =
    await import('../../../src/main/services/infrastructure/CliInstallerService');
  const {
    initializeCliInstallerHandlers,
    registerCliInstallerHandlers,
    removeCliInstallerHandlers,
  } = await import('../../../src/main/ipc/cliInstaller');
  const oauthProgress: Dto.RuntimeProviderOAuthProgressDto[] = [];
  const openedUrls: string[] = [];
  let closing: Promise<void> | undefined;
  const connect = () => {
    context.signal.throwIfAborted();
    closing = undefined;
    phase = 'connection';
    registerDesktopAgentBackend({
      ipc,
      getMainWindow: () => window,
      getActiveContextId: () => contextId,
      captureActiveSelection: () => {
        const captured = contextId;
        return { contextId: captured, isCurrent: () => contextId === captured };
      },
      rendererIndexPath: '/TEST/renderer/index.html',
      userDataPath: join(root, 'userData'),
      env: {
        AGENT_TEAMS_BACKEND_DESCRIPTOR_PATH: descriptorPath,
        AGENT_TEAMS_BACKEND_DESCRIPTOR_SHA256: hash(descriptorBytes),
      },
    });
    const port = getDesktopProviderManagementPort({
      openExternal: async (url) => {
        openedUrls.push(url);
      },
      emitProgress: (event) => {
        oauthProgress.push(event);
      },
    });
    expect(port).toBeDefined();
    const feature = createRuntimeProviderManagementFeature({ port });
    registerRuntimeProviderManagementIpc(ipc, feature);
    initializeCliInstallerHandlers(
      new CliInstallerService(Date.now, getDesktopProviderStatusPort())
    );
    registerCliInstallerHandlers(ipc);
    phase = 'scenario';
    return feature;
  };
  const invoke = <T>(channel: string, payload: unknown) =>
    observe(channel, () => handlers.get(channel)!({}, payload) as Promise<T>);
  let passed = false;
  const failures: unknown[] = [];
  let nativePids: number[] = [];
  let shutdowns = 0;
  let collectHostCpu: (() => Promise<void>) | undefined;
  let restoreHostCpu: (() => void) | undefined;
  const close = () =>
    (closing ??= (async () => {
      phase = 'shutdown';
      await shutdownDesktopAgentBackend();
      shutdowns++;
      removeRuntimeProviderManagementIpc(ipc);
      removeCliInstallerHandlers(ipc);
      removeDesktopAgentBackendHandlers();
      phase = 'scenario';
    })());
  let cleanupPromise: Promise<void> | undefined;
  const cleanup = () => (cleanupPromise ??= cleanupOnce());
  context.onTestFinished(() => {
    if (context.signal.aborted) {
      failurePhase ??= phase;
      try {
        timeoutObservation ??= observation();
      } catch {
        /* Diagnostic failure cannot prevent original cleanup. */
      }
      try {
        timeoutTiming ??= timingObservation();
      } catch {
        /* Keep the original cutoff. */
      }
      timeoutPreferenceFailure = lastPreferenceFailure;
    }
    return cleanup();
  });
  const originalDiagnostics = capturedHostDiagnostics.createCapturedHostDiagnostics;
  const diagnosticsSpy = vi.spyOn(capturedHostDiagnostics, 'createCapturedHostDiagnostics');
  const installedDiagnostics = capturedHostDiagnostics.createCapturedHostDiagnostics;
  onTestFinished(() => {
    if (capturedHostDiagnostics.createCapturedHostDiagnostics === installedDiagnostics)
      diagnosticsSpy.mockRestore();
  });
  diagnosticsSpy.mockImplementation(function (
    this: unknown,
    ...args: Parameters<typeof originalDiagnostics>
  ) {
    const original = originalDiagnostics.apply(this, args),
      stream = ++timingStreams;
    if (stream > 8) {
      timingTruncated = true;
      return original;
    }
    const prefix = 'legacy-agent-host: runtime-source-timing/v1 ';
    const active = new Map<string, { ipc: number; entered: number }>();
    let partial = Buffer.alloc(0),
      discard = false,
      observed = 0;
    timingPartials.set(stream, 0);
    const retain = (line: Buffer) => {
      const text = line.toString('utf8');
      if (!text.startsWith(prefix)) return;
      if (++observed > 256) {
        timingTruncated = true;
        return;
      }
      const value: unknown = JSON.parse(text.slice(prefix.length));
      if (
        Array.isArray(value) &&
        value.length === 2 &&
        value[0] === 0 &&
        value[1] === 'truncated'
      ) {
        timingTruncated = true;
        return;
      }
      if (!Array.isArray(value) || value.length !== 4) {
        timingTruncated = true;
        return;
      }
      const [span, phase, edge, at] = value;
      if (
        typeof span !== 'number' ||
        !Number.isSafeInteger(span) ||
        span < 1 ||
        span > 32 ||
        typeof phase !== 'string' ||
        !timingPhases.includes(phase as TimingPhase) ||
        (edge !== 'entered' && edge !== 'completed' && edge !== 'failed') ||
        typeof at !== 'number' ||
        !Number.isSafeInteger(at) ||
        at < 0
      ) {
        timingTruncated = true;
        return;
      }
      timingObserved++;
      const key = String(span) + ':' + phase;
      let sample = active.get(key);
      if (edge === 'entered') {
        if (sample) {
          timingTruncated = true;
          return;
        }
        const row =
          pending.size === 1 && dispatched - settled === 1
            ? pending.values().next().value
            : undefined;
        sample = {
          ipc: row && timingIpcStages.get(row.ordinal) === row.stage ? row.ordinal : 0,
          entered: at,
        };
        active.set(key, sample);
        if (sample.ipc) timingPending++;
      } else {
        if (!sample || at < sample.entered) {
          timingTruncated = true;
          return;
        }
        active.delete(key);
        if (sample.ipc) {
          timingPending--;
          const totals = timingTotals.get(phase as TimingPhase)!,
            duration = at - sample.entered;
          if (!Number.isSafeInteger(totals[1] + duration)) timingTruncated = true;
          else {
            totals[0]++;
            totals[1] += duration;
            totals[2] = Math.max(totals[2], duration);
          }
        }
      }
      if (sample.ipc) {
        timingRecords.push([stream, sample.ipc, span, phase as TimingPhase, edge, at]);
        if (timingRecords.length > 24) {
          timingRecords.shift();
          timingOverflow = true;
        }
      }
    };
    return function (this: unknown, chunk: Buffer) {
      const result = original.call(this, chunk);
      try {
        let offset = 0;
        while (offset < chunk.length) {
          const newline = chunk.indexOf(10, offset),
            end = newline < 0 ? chunk.length : newline;
          if (!discard) {
            if (partial.length + end - offset > 512) {
              const head = Buffer.concat([
                partial,
                chunk.subarray(offset, Math.min(end, offset + prefix.length)),
              ]);
              if (head.subarray(0, prefix.length).toString('utf8') === prefix)
                timingTruncated = true;
              partial = Buffer.alloc(0);
              discard = true;
            } else partial = Buffer.concat([partial, chunk.subarray(offset, end)]);
          }
          if (newline < 0) break;
          if (!discard) {
            try {
              retain(partial);
            } catch {
              timingTruncated = true;
            }
          }
          partial = Buffer.alloc(0);
          discard = false;
          offset = newline + 1;
        }
        timingPartials.set(stream, partial.length);
      } catch {
        timingTruncated = true;
      }
      return result;
    };
  });
  // Explicit diagnostic run only; the original acceptance run never installs this observer.
  if (process.env.TEST_CAPTURED_MANAGEMENT_HOST_CPU === '1') {
    const emitCpu = (value: unknown) => {
      if (passed && !context.signal.aborted && failures.length === 0) return;
      try {
        const line = JSON.stringify({
          kind: 'TEST_MANAGEMENT_HOST_CPU',
          diagnosticOnly: true,
          scope: 'first-original-host-startup-through-cleanup',
          includesPostCutoffCleanup: true,
          observation: value,
        });
        if (Buffer.byteLength(line) <= 4096) console.log(line);
      } catch {
        /* CPU diagnostics cannot replace the original outcome. */
      }
    };
    collectHostCpu = async () => emitCpu({ status: 'unavailable', reason: 'setup-unavailable' });
    try {
      const [launch, cpu] = await Promise.all([
        import('../../../src/main/utils/linuxChildLaunch'),
        import('../../../packages/legacy-agent-host/tests/fixtures/native-opencode-team/passive-diagnostics'),
      ]);
      const filename = 'TEST-original-host.cpuprofile',
        intervalUs = 10000 as const;
      const profilePath = join(root, filename),
        fresh = !(await readdir(root)).includes(filename);
      let profiled = false,
        originalExited = false;
      let originalProfilePath: string | undefined;
      collectHostCpu = async () => {
        const profile = await cpu.readOriginalHostCpuProfile(
          originalProfilePath,
          originalExited,
          intervalUs
        );
        emitCpu({
          status: profile.status,
          ...(profile.status === 'unavailable' ? { reason: profile.reason } : {}),
          rawDiscarded: profile.rawDiscarded,
          originalChildClosed: originalExited,
          projection: cpu.projectOriginalHostCpuFailure(profile),
        });
      };
      if (fresh && !context.signal.aborted) {
        const original = launch.spawnWithLinuxChildLaunch;
        const profileSha = hash(nativeBytes),
          descriptorSha = hash(descriptorBytes),
          cwd = join(root, 'workspace');
        onTestFinished(() => restoreHostCpu?.());
        const observer = vi.spyOn(launch, 'spawnWithLinuxChildLaunch');
        const installed = launch.spawnWithLinuxChildLaunch;
        restoreHostCpu = () => {
          try {
            if (launch.spawnWithLinuxChildLaunch === installed) observer.mockRestore();
          } catch {
            /* Restore cannot replace original cleanup. */
          }
        };
        observer.mockImplementation(function (
          this: unknown,
          ...args: Parameters<typeof original>
        ): ReturnType<typeof original> {
          const [command, argv, options] = args;
          if (
            profiled ||
            command !== node ||
            argv.length !== 1 ||
            argv[0] !== hostEntry ||
            options?.cwd !== cwd ||
            options.env?.LEGACY_AGENT_HOST_PROFILE_PATH !== nativeProfilePath ||
            options.env?.LEGACY_AGENT_HOST_PROFILE_SHA256 !== profileSha ||
            options.env?.LEGACY_AGENT_HOST_SOURCE_AUTHORITY_KIND !== 'desktop' ||
            options.env?.LEGACY_AGENT_HOST_DESKTOP_DESCRIPTOR_PATH !== descriptorPath ||
            options.env?.LEGACY_AGENT_HOST_DESKTOP_DESCRIPTOR_SHA256 !== descriptorSha
          )
            return original.apply(this, args);
          profiled = true;
          const child = original.call(
            this,
            command,
            [
              '--cpu-prof',
              `--cpu-prof-dir=${root}`,
              `--cpu-prof-name=${filename}`,
              `--cpu-prof-interval=${intervalUs}`,
              ...argv,
            ],
            options
          );
          originalProfilePath = profilePath;
          try {
            child.once('close', () => {
              originalExited = true;
            });
          } catch {
            /* An unobserved original close leaves the profile unavailable. */
          }
          return child;
        });
      }
    } catch {
      restoreHostCpu?.();
    }
  }
  try {
    connect();
    const invokeStatus = <T>(channel: string, ...payload: unknown[]) =>
      observe(
        channel,
        () => handlers.get(channel)!({ ...sender }, ...payload) as Promise<IpcResult<T>>
      );
    reportPhase('native-status');
    const status = await invokeStatus<CliInstallationStatus>(CLI_INSTALLER_GET_STATUS);
    expect(status.success).toBe(true);
    if (!status.success || !status.data) throw new Error('TEST native status unavailable');
    expect(status.data).toMatchObject({
      installed: true,
      binaryPath: null,
      installedVersion: 'TEST-desktop-management',
      supportsSelfUpdate: false,
    });
    expect(status.data.providers.find((p) => p.providerId === 'opencode')).toMatchObject({
      authenticated: false,
      statusCheckOutcome: 'model_only',
      models: expect.arrayContaining(['TEST-api/TEST-model']),
    });
    const providerStatus = status.data.providers.find((p) => p.providerId === 'opencode');
    const effort = getTeamEffortSelectorPresentation({
      providerId: 'opencode',
      model: 'TEST-api/TEST-model',
      providerStatus,
    });
    expect(effort).toMatchObject({
      disabled: false,
      options: [
        { value: '', label: 'Default' },
        { value: 'low', label: 'Low' },
        { value: 'high', label: 'High' },
      ],
    });
    for (const option of effort.options.filter((option) => option.value))
      expect(isTeamEffortLevelForProvider(option.value, 'opencode')).toBe(true);
    expect(JSON.stringify(providerStatus)).not.toContain('TEST-private-variant-setting');
    expect(
      (await readFile(join(root, 'native-effects.ndjson'), 'utf8')).includes(
        'probe-session-created'
      )
    ).toBe(false);
    const deniedSender = await observe(CLI_INSTALLER_GET_STATUS, () =>
      handlers.get(CLI_INSTALLER_GET_STATUS)!({}, {})
    );
    expect(deniedSender).toMatchObject({ success: false });
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(
      '[IPC:AgentBackend]',
      'Captured backend sender refused',
      {
        windowAvailable: true,
        mainSender: false,
        inFlight: false,
        frameAvailable: false,
        mainFrame: false,
        frameIds: false,
        frameUrl: false,
        contentsUrl: true,
      }
    );
    vi.mocked(console.warn).mockClear();
    reportPhase('catalog-api-auth');
    const directory = await invoke<Dto.RuntimeProviderManagementDirectoryResponse>(
      RUNTIME_PROVIDER_MANAGEMENT_DIRECTORY,
      { runtimeId: 'opencode' }
    );
    expect(directory.error).toBeUndefined();
    expect(directory.directory?.entries.map((row) => row.providerId)).toContain('TEST-api');
    const modelResult = await invoke<Dto.RuntimeProviderManagementModelsResponse>(
      RUNTIME_PROVIDER_MANAGEMENT_MODELS,
      { runtimeId: 'opencode', providerId: 'TEST-api' }
    );
    expect(modelResult.models?.models[0]).toMatchObject({
      modelId: 'TEST-api/TEST-model',
      availability: 'untested',
    });
    const setup = await invoke<Dto.RuntimeProviderManagementSetupFormResponse>(
      RUNTIME_PROVIDER_MANAGEMENT_SETUP_FORM,
      { runtimeId: 'opencode', providerId: 'TEST-api' }
    );
    expect(setup.setupForm).toMatchObject({
      method: 'api',
      supported: true,
      secret: { required: true },
    });
    const connected = await invoke<Dto.RuntimeProviderManagementProviderResponse>(
      RUNTIME_PROVIDER_MANAGEMENT_CONNECT_API_KEY,
      { runtimeId: 'opencode', providerId: 'TEST-api', apiKey: 'TEST-api-key' }
    );
    expect(connected.error).toBeUndefined();
    expect(connected.provider?.state).toBe('connected');
    const authPath = join(root, 'data/opencode/auth.json');
    expect(JSON.parse(await readFile(authPath, 'utf8'))).toEqual({
      'TEST-api': { type: 'api', key: 'TEST-api-key' },
    });
    const forgotten = await invoke<Dto.RuntimeProviderManagementProviderResponse>(
      RUNTIME_PROVIDER_MANAGEMENT_FORGET,
      { runtimeId: 'opencode', providerId: 'TEST-api' }
    );
    expect(forgotten.provider?.state).toBe('not-connected');
    expect(JSON.parse(await readFile(authPath, 'utf8'))).toEqual({});
    const publicText = JSON.stringify([directory, modelResult, connected, forgotten]);
    for (const forbidden of [
      'TEST-api-key',
      'TEST-management',
      'TEST-account',
      'nodeExecutable',
      root,
    ])
      expect(publicText).not.toContain(forbidden);
    reportPhase('oauth-code-start');
    const oauthSetup = await invoke<Dto.RuntimeProviderManagementSetupFormResponse>(
      RUNTIME_PROVIDER_MANAGEMENT_SETUP_FORM,
      { runtimeId: 'opencode', providerId: 'TEST-oauth-code' }
    );
    expect(oauthSetup.setupForm).toMatchObject({
      method: 'oauth',
      supported: true,
      authOptions: [expect.objectContaining({ methodIndex: 0, id: 'oauth:0', supported: true })],
    });
    const codeInput = {
      runtimeId: 'opencode',
      providerId: 'TEST-oauth-code',
      method: 'oauth',
      authMethodIndex: 0,
      authOptionId: 'oauth:0',
      oauthOperationId: 'TEST-main-code-flow',
    };
    const codePending = invoke<Dto.RuntimeProviderManagementProviderResponse>(
      RUNTIME_PROVIDER_MANAGEMENT_CONNECT,
      codeInput
    );
    await vi.waitFor(
      () => {
        const progress = oauthProgress
          .filter((event) => event.operationId === codeInput.oauthOperationId)
          .at(-1);
        expect(progress?.phase).toBe('waiting-for-code');
        expect(progress?.instructions).toContain(
          'Finish sign-in in your browser and paste the returned code.'
        );
        expect(progress?.authorizationUrl).toBeUndefined();
      },
      { timeout: 10000 }
    );
    reportPhase('oauth-code-complete');
    expect(
      await invoke(RUNTIME_PROVIDER_MANAGEMENT_OAUTH_CODE, {
        operationId: codeInput.oauthOperationId,
        code: 'TEST-correct-code',
      })
    ).toEqual({ ok: true });
    expect((await codePending).provider?.state).toBe('connected');
    expect(JSON.parse(await readFile(authPath, 'utf8'))['TEST-oauth-code']?.type).toBe('oauth');
    expect(
      (
        await invoke<Dto.RuntimeProviderManagementProviderResponse>(
          RUNTIME_PROVIDER_MANAGEMENT_FORGET,
          { runtimeId: 'opencode', providerId: 'TEST-oauth-code' }
        )
      ).provider?.state
    ).toBe('not-connected');
    const originalCommands = new FileManagementCommandStore(owner.storageRoot, true);
    const sourceIndex = new FileRuntimeSourceIndex(owner.storageRoot, () => {}, true).read();
    const selectedSources = sourceIndex.records.filter(
      (record) =>
        record.grant.runtimeId === 'opencode' &&
        record.grant.projectPath === null &&
        sourceIndex.current.some(
          (pointer) =>
            pointer.sourceId === record.grant.targetId && pointer.revision === record.revision
        )
    );
    expect(selectedSources).toHaveLength(1);
    const selectedSource = selectedSources[0]!;
    expect(selectedSource.grant).toMatchObject({
      ownerId: owner.ownerId,
      ownerRevision: owner.revision,
      contextId: 'local',
      projectPath: null,
      runtimeId: 'opencode',
      profileId: 'TEST-management',
      configRevision: 'TEST-config',
    });
    const selectedIdentity = `runtime-source:${selectedSource.revision}`;
    const nativeEffects = async () =>
      (await readFile(join(root, 'native-effects.ndjson'), 'utf8'))
        .trim()
        .split('\n')
        .map(
          (line) =>
            JSON.parse(line) as {
              event: string;
              providerId?: string;
              pid: number;
            }
        );
    const autoInput = {
      ...codeInput,
      providerId: 'TEST-oauth-auto',
      oauthOperationId: 'TEST-main-auto-flow',
    };
    reportPhase('oauth-auto-start');
    const autoPending = invoke<Dto.RuntimeProviderManagementProviderResponse>(
      RUNTIME_PROVIDER_MANAGEMENT_CONNECT,
      autoInput
    );
    await vi.waitFor(
      async () => {
        const callback = (await nativeEffects()).filter(
          (event) => event.providerId === autoInput.providerId && event.event === 'callback-start'
        );
        expect(callback).toHaveLength(1);
        expect(originalCommands.read(autoInput.oauthOperationId)).toMatchObject({
          kind: 'oauth',
          commandId: autoInput.oauthOperationId,
          profileId: selectedIdentity,
          configRevision: selectedIdentity,
          providerId: autoInput.providerId,
          phase: 'completing',
          completionMethod: 'auto',
          completionCommandId: autoInput.oauthOperationId + ':auto',
          resourceHeld: true,
        });
        const progress = oauthProgress
          .filter((event) => event.operationId === autoInput.oauthOperationId)
          .at(-1);
        expect(progress).toMatchObject({
          phase: 'waiting-for-browser',
          completionMethod: 'auto',
          providerId: autoInput.providerId,
        });
        expect(progress?.instructions).toContain('Enter A7F0-835A in your browser.');
        expect(progress?.authorizationUrl).toBeUndefined();
        expect(openedUrls).toHaveLength(2);
      },
      { timeout: 10000 }
    );
    const originalAuto = originalCommands.read(autoInput.oauthOperationId);
    if (originalAuto?.kind !== 'oauth') throw new Error('Original auto OAuth receipt unavailable');
    const autoEffects = (await nativeEffects()).filter(
      (event) => event.providerId === autoInput.providerId
    );
    expect(autoEffects.map((event) => event.event)).toEqual(['authorize', 'callback-start']);
    const autoPid = autoEffects[0]!.pid;
    expect(Number.isSafeInteger(autoPid) && autoPid > 1).toBe(true);
    expect(autoEffects.every((event) => event.pid === autoPid)).toBe(true);
    reportPhase('oauth-auto-cancel');
    expect(
      await invoke(RUNTIME_PROVIDER_MANAGEMENT_OAUTH_CANCEL, {
        operationId: autoInput.oauthOperationId,
      })
    ).toEqual({ ok: true });
    expect((await autoPending).error).toBeDefined();
    expect(originalCommands.read(autoInput.oauthOperationId)).toMatchObject({
      commandId: originalAuto.commandId,
      profileId: originalAuto.profileId,
      configRevision: originalAuto.configRevision,
      fingerprint: originalAuto.fingerprint,
      completionCommandId: originalAuto.completionCommandId,
      phase: 'cancelled',
      resourceHeld: false,
    });
    expect(() => process.kill(autoPid, 0)).toThrowError(expect.objectContaining({ code: 'ESRCH' }));
    const cancelledEffects = await readFile(join(root, 'native-effects.ndjson'), 'utf8');
    await writeFile(join(root, 'release-auto'), 'TEST retired callback must never write');
    expect(await readFile(join(root, 'native-effects.ndjson'), 'utf8')).toBe(cancelledEffects);
    expect(JSON.parse(await readFile(authPath, 'utf8'))).toEqual({});
    expect(openedUrls).toHaveLength(2);
    expect(
      oauthProgress.filter((event) => event.operationId === autoInput.oauthOperationId).at(-1)
    ).toMatchObject({ phase: 'cancelled', instructions: null });
    const journalDirectory = join(root, 'userData/agent-backend/oauth-intents');
    for (const name of await readdir(journalDirectory)) {
      const journal = await readFile(join(journalDirectory, name), 'utf8');
      for (const forbidden of [
        'TEST-private',
        'TEST-correct-code',
        'A7F0-835A',
        'authorizationUrl',
        root,
      ])
        expect(journal).not.toContain(forbidden);
    }
    for (const operationId of [codeInput.oauthOperationId, autoInput.oauthOperationId]) {
      const journal = JSON.stringify(originalCommands.read(operationId));
      for (const forbidden of [
        'TEST-private',
        'TEST-correct-code',
        'A7F0-835A',
        'authorizationUrl',
        root,
      ])
        expect(journal).not.toContain(forbidden);
    }
    const safeProgress = JSON.stringify(oauthProgress);
    for (const forbidden of ['TEST-private', 'TEST-correct-code', 'authorizationUrl', root])
      expect(safeProgress).not.toContain(forbidden);
    reportPhase('model-probe-start');
    const tested = await invoke<Dto.RuntimeProviderManagementModelTestResponse>(
      RUNTIME_PROVIDER_MANAGEMENT_TEST_MODEL,
      {
        runtimeId: 'opencode',
        providerId: 'TEST-api',
        modelId: 'TEST-api/TEST-model',
        requestGroupId: 'TEST-probe-success',
      }
    );
    expect(tested.result).toMatchObject({ ok: true, availability: 'available' });
    expect(JSON.stringify(tested)).not.toContain('TEST-private-model-response');
    reportPhase('blocked-model-probe-start');
    const blocked = invoke<Dto.RuntimeProviderManagementModelTestResponse>(
      RUNTIME_PROVIDER_MANAGEMENT_TEST_MODEL,
      {
        runtimeId: 'opencode',
        providerId: 'TEST-api',
        modelId: 'TEST-api/TEST-blocked',
        requestGroupId: 'TEST-probe-blocked',
      }
    );
    await vi.waitFor(
      async () =>
        expect(
          (await readFile(join(root, 'native-effects.ndjson'), 'utf8')).includes(
            '"modelId":"TEST-blocked"'
          )
        ).toBe(true),
      { timeout: 10000 }
    );
    reportPhase('blocked-model-probe-cancel');
    expect(
      await invoke(RUNTIME_PROVIDER_MANAGEMENT_CANCEL_MODEL_TEST, {
        requestGroupId: 'TEST-probe-blocked',
      })
    ).toEqual({ ok: true });
    expect((await blocked).error).toBeDefined();
    await writeFile(join(root, 'release-probe'), 'TEST cancelled model request cannot publish');
    const afterCancel = await readFile(join(root, 'native-effects.ndjson'), 'utf8');
    expect(
      afterCancel.split('\n').filter((line) => line.includes('"event":"model-response"'))
    ).toHaveLength(1);
    const projectPreferencePath = join(
      root,
      'preferences/project/agent-teams-runtime-preferences.json'
    );
    const globalPreferencePath = join(root, 'preferences/global/global-runtime-preferences.json');
    const preservedLimits = {
      'TEST-api/TEST-model': { contextTokens: 2048, outputTokens: 256, updatedAt: null },
    };
    // Correlate only one original preference IPC; omit payloads and preserve the original Promise.
    const sourceMethods = new Map<string, SourceMethod>([
      ['runtime.source.recover', 'recover'],
      ['runtime.source.current', 'current'],
      ['runtime.source.refreshConfiguration', 'refreshConfiguration'],
      ['runtime.source.lookup', 'lookup'],
    ]);
    const preferenceMethods = new Map<string, PreferenceMethod>([
      ...sourceMethods,
      ['management.catalog', 'catalog'],
      ['management.probe.start', 'probe.start'],
      ['management.probe.read', 'probe.read'],
      ['management.probe.cancel', 'probe.cancel'],
    ]);
    const clientCodes = [
      'invalid-profile',
      'profile-mismatch',
      'protocol-error',
      'transport-closed',
      'request-timeout',
      'capacity-exceeded',
      'shutting-down',
      'remote-error',
      'remote-rejected',
    ] as const;
    const clientOutcomes = ['not-dispatched', 'unknown', 'rejected'] as const;
    const responseCodes = [
      'invalid',
      'conflict',
      'busy',
      'held',
      'invalid-profile',
      'unavailable',
      'profile-changed',
    ] as const;
    const preferenceStages = new Map([
      [17, 'view'],
      [18, 'clear-project-default'],
      [19, 'set-default-model'],
      [20, 'set-default-model'],
      [21, 'models'],
      [22, 'configure-model-limits'],
      [26, 'directory'],
    ]);
    const requestOwner = CapturedHostClient.prototype,
      originalRequest = requestOwner.request;
    function requestObserver(
      this: CapturedHostClient,
      ...args: Parameters<typeof originalRequest>
    ): ReturnType<typeof originalRequest> {
      let record: SourceRequest | undefined;
      let correlation: Pick<PreferenceFailure, 'ipc' | 'method'> | undefined;
      try {
        const method = preferenceMethods.get(args[0]),
          row = pending.values().next().value;
        if (
          pending.size === 1 &&
          dispatched - settled === 1 &&
          row &&
          preferenceStages.get(row.ordinal) === row.stage
        ) {
          const failureMethod = preferenceMethods.get(args[0]);
          if (failureMethod) correlation = { ipc: row.ordinal, method: failureMethod };
          if (method) {
            record = [row.ordinal, method, elapsed(), 'pending', null];
            sourceRequests.push(record);
            if (sourceRequests.length > 8) {
              sourceRequests.shift();
              sourceRequestsOverflow = true;
            }
          }
        }
      } catch {
        /* Diagnostic correlation cannot change the original request. */
      }
      const finish = (outcome: Exclude<LimitsOutcome, 'entered'>, value?: unknown) => {
        try {
          if (record) {
            record[3] = outcome;
            record[4] = Math.max(0, elapsed() - record[2]);
          }
          if (!correlation || !value || typeof value !== 'object' || Array.isArray(value)) return;
          const rawCode: unknown = Object.getOwnPropertyDescriptor(value, 'code')?.value;
          if (outcome !== 'fulfilled' && value instanceof HostClientError) {
            const rawOutcome: unknown = Object.getOwnPropertyDescriptor(value, 'outcome')?.value;
            const code = clientCodes.find((allowed) => allowed === rawCode);
            const requestOutcome = clientOutcomes.find((allowed) => allowed === rawOutcome);
            if (code && requestOutcome)
              lastPreferenceFailure = { ...correlation, code, outcome: requestOutcome };
          } else if (
            outcome === 'fulfilled' &&
            Object.getOwnPropertyDescriptor(value, 'ok')?.value === false
          ) {
            const code = responseCodes.find((allowed) => allowed === rawCode);
            if (code) lastPreferenceFailure = { ...correlation, code, outcome: 'unsuccessful' };
          }
        } catch {
          /* Settlement observation cannot replace the original result. */
        }
      };
      let original: ReturnType<typeof originalRequest>;
      try {
        original = originalRequest.apply(this, args);
      } catch (error) {
        finish('threw', error);
        throw error;
      }
      if (record || correlation) {
        try {
          void original
            .then(
              (value) => finish('fulfilled', value),
              (error) => finish('rejected', error)
            )
            .catch(() => undefined);
        } catch {
          /* Return the same original Promise if observation itself fails. */
        }
      }
      return original;
    }
    const restoreSourceRequests = () => {
      try {
        if (requestOwner.request === requestObserver) requestOwner.request = originalRequest;
      } catch {
        /* Never replace another observer or the original cleanup result. */
      }
    };
    onTestFinished(restoreSourceRequests);
    requestOwner.request = requestObserver;
    reportPhase('preferences-save');
    await writeFile(
      globalPreferencePath,
      JSON.stringify({
        schemaVersion: 1,
        defaultModelId: 'TEST-api/TEST-blocked',
        modelLimitOverrides: preservedLimits,
        custom: 'TEST-global-preserved',
      }),
      { mode: 0o644 }
    );
    await writeFile(
      projectPreferencePath,
      JSON.stringify({
        schemaVersion: 2,
        defaultModelId: 'TEST-api/TEST-model',
        modelLimitOverrides: {},
        custom: 'TEST-project-preserved',
      }),
      { mode: 0o644 }
    );
    expect(
      (
        await invoke<Dto.RuntimeProviderManagementViewResponse>(RUNTIME_PROVIDER_MANAGEMENT_VIEW, {
          runtimeId: 'opencode',
          projectPath: join(root, 'workspace'),
        })
      ).view
    ).toMatchObject({ defaultModel: 'TEST-api/TEST-model', defaultModelSource: 'project' });
    reportPhase('preferences-clear-project');
    expect(
      (
        await invoke<Dto.RuntimeProviderManagementViewResponse>(
          RUNTIME_PROVIDER_MANAGEMENT_CLEAR_PROJECT_DEFAULT,
          { runtimeId: 'opencode', projectPath: join(root, 'workspace') }
        )
      ).view
    ).toMatchObject({
      projectDefaultModel: null,
      defaultModel: 'TEST-api/TEST-blocked',
      defaultModelSource: 'all_projects',
    });
    reportPhase('preferences-global-default');
    const globalSaved = await invoke<Dto.RuntimeProviderManagementViewResponse>(
      RUNTIME_PROVIDER_MANAGEMENT_SET_DEFAULT_MODEL,
      {
        runtimeId: 'opencode',
        providerId: 'TEST-api',
        modelId: 'TEST-api/TEST-model',
        scope: 'all_projects',
        projectPath: join(root, 'workspace'),
      }
    );
    expect(globalSaved.error).toBeUndefined();
    expect(globalSaved.view).toMatchObject({
      projectPath: null,
      defaultModel: 'TEST-api/TEST-model',
      allProjectsDefaultModel: 'TEST-api/TEST-model',
    });
    reportPhase('preferences-project-default');
    const projectSaved = await invoke<Dto.RuntimeProviderManagementViewResponse>(
      RUNTIME_PROVIDER_MANAGEMENT_SET_DEFAULT_MODEL,
      {
        runtimeId: 'opencode',
        providerId: 'TEST-api',
        modelId: 'TEST-api/TEST-model',
        scope: 'project',
        projectPath: join(root, 'workspace'),
      }
    );
    expect(projectSaved.error).toBeUndefined();
    expect(projectSaved.view).toMatchObject({ defaultModelSource: 'project' });
    expect(JSON.parse(await readFile(globalPreferencePath, 'utf8'))).toMatchObject({
      modelLimitOverrides: preservedLimits,
      custom: 'TEST-global-preserved',
    });
    expect(JSON.parse(await readFile(projectPreferencePath, 'utf8'))).toMatchObject({
      custom: 'TEST-project-preserved',
    });
    reportPhase('preferences-models-read');
    const preferenceModels = await invoke<Dto.RuntimeProviderManagementModelsResponse>(
      RUNTIME_PROVIDER_MANAGEMENT_MODELS,
      { runtimeId: 'opencode', providerId: 'TEST-api', projectPath: join(root, 'workspace') }
    );
    expect(
      preferenceModels.models?.models.find((model) => model.modelId === 'TEST-api/TEST-model')
    ).toMatchObject({ default: true, managedContextTokens: 2048, managedOutputTokens: 256 });
    // Original CI completed configure in 12.459/12.612s: pending at 9.7s does not prove a hang.
    // Observe only natural owner boundaries of this one request; preserve its original budgets.
    const restoreLimitsObservers: (() => void)[] = [];
    const restoreLimits = () => {
      for (const restore of restoreLimitsObservers.splice(0)) {
        try {
          restore();
        } catch {
          /* Observation cleanup cannot replace the original result. */
        }
      }
    };
    onTestFinished(restoreLimits);
    const limitsOrdinal = dispatched + 1,
      limitsWorkspace = join(root, 'workspace');
    limitsIpcOrdinal = limitsOrdinal;
    let limitsCall = 0;
    const recordLimits = (boundary: LimitsBoundary, call: number, outcome: LimitsOutcome) => {
      try {
        if (limitsEvents.length < 12)
          limitsEvents.push({ boundary, call, outcome, elapsedMs: elapsed() });
        else limitsOverflow = true;
      } catch {
        /* Observation cannot change the original call or settlement. */
      }
    };
    const observeLimits = <T extends Promise<unknown>>(
      boundary: LimitsBoundary,
      call: () => T
    ): T => {
      const ordinal = ++limitsCall;
      recordLimits(boundary, ordinal, 'entered');
      let original: T;
      try {
        original = call();
      } catch (error) {
        recordLimits(boundary, ordinal, 'threw');
        throw error;
      }
      try {
        void original
          .then(
            () => recordLimits(boundary, ordinal, 'fulfilled'),
            () => recordLimits(boundary, ordinal, 'rejected')
          )
          .catch(() => undefined);
      } catch {
        /* Return the exact original Promise even if observation fails. */
      }
      return original;
    };
    const inLimitsWindow = () => pending.get(limitsOrdinal)?.stage === 'configure-model-limits';
    const matchesLimits = (read: () => boolean) => {
      try {
        return inLimitsWindow() && read();
      } catch {
        return false;
      }
    };
    const originalCapture =
      DesktopBackendManagementTargets.prototype.captureCurrentManagementTarget;
    let captureRecord:
      | { owner: DesktopBackendManagementTargets; row: Parameters<typeof originalCapture>[0] }
      | undefined;
    const captureObserver = vi
      .spyOn(DesktopBackendManagementTargets.prototype, 'captureCurrentManagementTarget')
      .mockImplementation(function (
        this: DesktopBackendManagementTargets,
        ...args: Parameters<typeof originalCapture>
      ) {
        const selected = args[0];
        if (
          matchesLimits(
            () =>
              selected?.runtimeId === 'opencode' &&
              selected.contextId === 'local' &&
              selected.projectPath === limitsWorkspace &&
              selected.profileId === 'TEST-management' &&
              selected.configRevision === 'TEST-config' &&
              selected.owner.ownerId === ref.ownerId &&
              selected.owner.revision === ref.revision &&
              (!captureRecord || (captureRecord.owner === this && captureRecord.row === selected))
          )
        ) {
          captureRecord = { owner: this, row: selected };
          return observeLimits('target-capture', () => originalCapture.apply(this, args));
        }
        return originalCapture.apply(this, args);
      });
    restoreLimitsObservers.push(() => captureObserver.mockRestore());
    const originalProbe = CapturedModelProbe.prototype.test;
    const probeObserver = vi
      .spyOn(CapturedModelProbe.prototype, 'test')
      .mockImplementation(function (
        this: CapturedModelProbe,
        ...args: Parameters<typeof originalProbe>
      ) {
        const [input, limits] = args;
        const call = () => originalProbe.apply(this, args);
        return matchesLimits(
          () =>
            input.runtimeId === 'opencode' &&
            input.providerId === 'TEST-api' &&
            input.modelId === 'TEST-api/TEST-model' &&
            input.projectPath === limitsWorkspace &&
            limits?.contextTokens === 3072 &&
            limits.outputTokens === 192
        )
          ? observeLimits('model-probe', call)
          : call();
      });
    restoreLimitsObservers.push(() => probeObserver.mockRestore());
    const originalSetLimits = FileManagedProviderPreferences.prototype.setLimits;
    const preferencesObserver = vi
      .spyOn(FileManagedProviderPreferences.prototype, 'setLimits')
      .mockImplementation(function (
        this: FileManagedProviderPreferences,
        ...args: Parameters<typeof originalSetLimits>
      ) {
        const call = () => originalSetLimits.apply(this, args);
        return matchesLimits(
          () => args[0] === 'TEST-api/TEST-model' && args[1] === 3072 && args[2] === 192
        )
          ? observeLimits('preferences-write', call)
          : call();
      });
    restoreLimitsObservers.push(() => preferencesObserver.mockRestore());
    reportPhase('model-limits-configure');
    const configured = await invoke<Dto.RuntimeProviderManagementModelLimitsResponse>(
      RUNTIME_PROVIDER_MANAGEMENT_CONFIGURE_MODEL_LIMITS,
      {
        runtimeId: 'opencode',
        providerId: 'TEST-api',
        modelId: 'TEST-api/TEST-model',
        projectPath: join(root, 'workspace'),
        contextTokens: 3072,
        outputTokens: 192,
      }
    );
    restoreLimits();
    expect(configured.result).toMatchObject({
      saved: true,
      verified: true,
      contextTokens: 3072,
      outputTokens: 192,
    });
    expect(JSON.parse(await readFile(projectPreferencePath, 'utf8'))).toMatchObject({
      defaultModelId: 'TEST-api/TEST-model',
      custom: 'TEST-project-preserved',
      modelLimitOverrides: { 'TEST-api/TEST-model': { contextTokens: 3072, outputTokens: 192 } },
    });
    const testedSavedLimits = await invoke<Dto.RuntimeProviderManagementModelTestResponse>(
      RUNTIME_PROVIDER_MANAGEMENT_TEST_MODEL,
      {
        runtimeId: 'opencode',
        providerId: 'TEST-api',
        modelId: 'TEST-api/TEST-model',
        projectPath: join(root, 'workspace'),
      }
    );
    expect(testedSavedLimits.result?.ok).toBe(true);
    const limitEffects = (await readFile(join(root, 'native-effects.ndjson'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(
      limitEffects.filter(
        (event) => event.event === 'model-request-start' && event.effectiveLimits?.context === 3072
      )
    ).toEqual([
      expect.objectContaining({ effectiveLimits: { context: 3072, output: 192 } }),
      expect.objectContaining({ effectiveLimits: { context: 3072, output: 192 } }),
    ]);
    reportPhase('shutdown-before-reconnect');
    await close();
    connect();
    // Original control is restored from the private Main journal after process restart.
    reportPhase('restore-after-reconnect');
    expect(
      await invoke(RUNTIME_PROVIDER_MANAGEMENT_OAUTH_CANCEL, {
        operationId: autoInput.oauthOperationId,
      })
    ).toEqual({ ok: true });
    expect(openedUrls).toHaveLength(2);
    expect(
      await invoke(RUNTIME_PROVIDER_MANAGEMENT_OAUTH_CODE, {
        operationId: autoInput.oauthOperationId,
        code: 'TEST-stale-code',
      })
    ).toEqual(expect.objectContaining({ ok: false }));
    const restored = await invoke<Dto.RuntimeProviderManagementDirectoryResponse>(
      RUNTIME_PROVIDER_MANAGEMENT_DIRECTORY,
      { runtimeId: 'opencode' }
    );
    restoreSourceRequests();
    expect(restored.error).toBeUndefined();
    const restoredProvider = restored.directory?.entries.find(
      (row) => row.providerId === 'TEST-api'
    );
    expect(
      restoredProvider?.state,
      JSON.stringify({
        directoryPresent: restored.directory !== undefined,
        entryCount: restored.directory?.entries.length ?? 0,
        originalProviderPresent: restoredProvider !== undefined,
        originalProviderState: restoredProvider?.state ?? null,
        errorCode: restored.error?.code ?? null,
      })
    ).toBe('not-connected');
    expect(JSON.parse(await readFile(authPath, 'utf8'))).toEqual({});
    expect(
      (
        await invoke<Dto.RuntimeProviderManagementViewResponse>(RUNTIME_PROVIDER_MANAGEMENT_VIEW, {
          runtimeId: 'opencode',
          projectPath: join(root, 'workspace'),
        })
      ).view
    ).toMatchObject({ defaultModelSource: 'project', defaultModel: 'TEST-api/TEST-model' });
    const restoredModels = await invoke<Dto.RuntimeProviderManagementModelsResponse>(
      RUNTIME_PROVIDER_MANAGEMENT_MODELS,
      { runtimeId: 'opencode', providerId: 'TEST-api', projectPath: join(root, 'workspace') }
    );
    expect(
      restoredModels.models?.models.find((model) => model.modelId === 'TEST-api/TEST-model')
    ).toMatchObject({
      managedContextTokens: 3072,
      managedOutputTokens: 192,
    });
    reportPhase('restored-native-verification');
    const verified = await invokeStatus<CliProviderStatus>(
      CLI_INSTALLER_VERIFY_PROVIDER_MODELS,
      'opencode'
    );
    expect(verified.success).toBe(true);
    if (!verified.success) throw new Error('TEST native verification unavailable');
    expect(verified.data?.modelAvailability).toContainEqual(
      expect.objectContaining({ modelId: 'TEST-api/TEST-model', status: 'available' })
    );
    expect(verified.data?.authenticated).toBe(false);
    expect(console.error).not.toHaveBeenCalled();
    contextId = 'foreign';
    const denied = await invoke<Dto.RuntimeProviderManagementDirectoryResponse>(
      RUNTIME_PROVIDER_MANAGEMENT_DIRECTORY,
      { runtimeId: 'opencode' }
    );
    expect(denied.directory).toBeUndefined();
    expect(denied.error?.code).toBe('runtime-unhealthy');
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      '[Feature:RuntimeProviderManagement:IPC]',
      'Failed to load runtime provider directory',
      'Original OpenCode account is unavailable'
    );
    vi.mocked(console.error).mockClear();
    const foreign = await invokeStatus<CliInstallationStatus>(CLI_INSTALLER_GET_STATUS);
    if (foreign.success && foreign.data) {
      expect(foreign.data.installed).toBe(false);
      expect(foreign.data.providers.flatMap((p) => p.models)).toEqual([]);
    }
    const providerForeign = await invokeStatus<CliProviderStatus>(
      CLI_INSTALLER_GET_PROVIDER_STATUS,
      'opencode'
    );
    if (providerForeign.success) expect(providerForeign.data?.models).toEqual([]);

    passed = true;
  } catch (error) {
    failurePhase ??= phase;
    failures.push(error);
  } finally {
    await cleanup();
  }
  async function cleanupOnce() {
    try {
      try {
        reportPhase('final-shutdown');
        await close();
      } finally {
        vi.unstubAllEnvs();
      }
      const events = (await readFile(join(root, 'native-effects.ndjson'), 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { event: string; pid: number });
      nativePids = [...new Set(events.map((event) => event.pid))];
      let nativePidsAbsent = false;
      try {
        for (const pid of nativePids)
          expect(() => process.kill(pid, 0)).toThrowError(
            expect.objectContaining({ code: 'ESRCH' })
          );
        nativePidsAbsent = true;
        expect(events.filter((event) => event.event === 'credential-written')).toHaveLength(2);
        expect(events.filter((event) => event.event === 'credential-forgotten')).toHaveLength(2);
        for (const path of sourcePaths)
          expect(await digest(join(repo, path))).toBe(sourceHashes[path]);
      } catch (error) {
        failures.push(error);
      }
      phase = 'receipt';
      await writeFile(
        join(root, 'desktop-management-receipt.json'),
        JSON.stringify(
          {
            status:
              passed && !context.signal.aborted && failures.length === 0 ? 'PASS' : 'INCOMPLETE',
            scope:
              'Main IPC facade / actual Host / TEST HTTP process only; no Electron controls, vendor OAuth, real account or model proof',
            nodeSha256: owner.nodeSha256,
            hostEntrySha256: owner.hostEntrySha256,
            fixtureSourceSha256: await digest(fixtureSource),
            sourceHashes,
            hostTrees,
            nativePids,
            nativePidsAbsent,
            shutdowns,
            events,
            ipcObservation: observation(),
          },
          null,
          2
        ),
        { mode: 0o600 }
      );
      phase = 'complete';
    } catch (error) {
      failures.push(error);
    } finally {
      if (collectHostCpu) {
        try {
          await collectHostCpu();
        } catch {
          /* Preserve the original cleanup outcome. */
        }
      }
      restoreHostCpu?.();
    }
  }
  if (failures.length === 1 && failures[0] instanceof Error) throw failures[0];
  if (failures.length > 0)
    throw new AggregateError(failures, 'TEST management scenario or qualification failed', {
      cause: failures[0],
    });
}, Number(process.env.AGENT_BACKEND_E2E_TIMEOUT_MS ?? 60_000));
