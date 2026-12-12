import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import { captureV1InstalledFiles } from '../opencode-diagnostics/packaged-installation.mjs';
import { readPeerInstalledSelection } from '../opencode-native-desktop-environment.ts';
import {
  captureNativeHostInputs,
  invoke,
  invokeBounded,
  nativeSnapshot,
  poll,
  repo,
  withDeadline,
  type DesktopFixture,
} from './support.mts';
import { parseHostTeamSelectionKey } from '../../../src/features/agent-backend/contracts/teamSelection.ts';
import {
  nativeManagedRestartMarker,
  nativeManagedRestartRefusal,
} from '../gateway-provider/mockUpstream.ts';

import type { ElectronAPI } from '../../../src/shared/types/api.ts';
import type { OpenCodeRuntimeStatus } from '../../../src/shared/types/cliInstaller.ts';
import type { SendMessageResult } from '../../../src/shared/types/team.ts';
import type { MockUpstream, MockUpstreamCall } from '../gateway-provider/mockUpstream.ts';
import type { BackendLaunchSnapshot } from '../../../src/features/agent-backend/contracts/launch.ts';
import type { BackendRosterConfiguration } from '../../../src/features/agent-backend/contracts/roster.ts';
import type {
  BackendOperationResult,
  BackendRuntimeSnapshot,
} from '../../../src/features/agent-backend/contracts/operations.ts';
import type { GatewayMemberBindingDto } from '../../../src/features/gateway-provider/contracts/index.ts';

// This is a fixture qualification pin, not a product installation selector.
export const nativeOpenCodeQualificationVersion = '1.19.5';

export const nativeMaximumOutputTokens = 32_000;
export const nativeMaximumInputBytes = 256 * 1024;
import { expectHostOutput as expectOutput } from './hostOutputProof.mts';
export { expectHostOutput as expectOutput } from './hostOutputProof.mts';

type NativeInstallStep =
  | 'initial-status'
  | 'install-status'
  | 'installed'
  | 'restart-required'
  | 'stop-before-restart'
  | 'start-after-install'
  | 'post-restart-status'
  | 'select-installed'
  | 'selected-install-status'
  | 'ready-status'
  | 'host-inputs-before'
  | 'source-pins-read'
  | 'source-pins-schema'
  | 'source-pins-match'
  | 'selection-before'
  | 'selected-host-ready'
  | 'selected-native-ready'
  | 'native-profile-root'
  | 'native-root-original'
  | 'manifest-original'
  | 'manifest-read'
  | 'manifest-schema'
  | 'binary-original'
  | 'binary-owned'
  | 'binary-hash'
  | 'installed-file-pins'
  | 'captured-native-selection'
  | 'captured-host-inputs'
  | 'captured-selection-current'
  | 'selection-after'
  | 'selection-match'
  | 'installation-match'
  | 'host-inputs-after'
  | 'host-inputs-match'
  | 'version-match'
  | 'runtime-evidence';

/** Diagnostic values are data only; never invoke a supplied accessor or retain raw exceptions. */
function nativeInstallField(value: unknown, key: string): unknown {
  if (!value || typeof value !== 'object') return undefined;
  try {
    return Object.getOwnPropertyDescriptor(value, key)?.value;
  } catch {
    return undefined;
  }
}

const nativeInstallRefusals = [
  [
    'OpenCode is installed locally. Restart the app to make it available for teams.',
    'restart-required',
  ],
  ['Selected OpenCode account is unavailable', 'selected-account-unavailable'],
  ['Selected OpenCode runtime is unavailable', 'selected-runtime-unavailable'],
  ['Native runtime status request is not authorized', 'status-not-authorized'],
  ['Native runtime status context changed', 'status-context-changed'],
  ['Native runtime status could not be confirmed', 'status-unconfirmed'],
  ['Native runtime selection changed', 'selection-changed'],
  ['Provider management outcome unavailable', 'management-outcome-unavailable'],
  ['Another OpenCode selection is still in progress.', 'selection-in-progress'],
  ['OpenCode installation could not be confirmed.', 'installation-unconfirmed'],
  ['OpenCode selection could not be confirmed.', 'selection-unconfirmed'],
  ['OpenCode selection changed. Refresh before repeating this action.', 'selection-fence-changed'],
  ['The installed OpenCode selection changed during verification.', 'installed-selection-changed'],
  ['The original OpenCode selection could not be confirmed.', 'original-selection-unconfirmed'],
  [
    'OpenCode verification has not completed. Retry to check the original operation.',
    'original-verification-incomplete',
  ],
] as const;

function nativeInstallRefusal(value: unknown) {
  if (typeof value !== 'string' || value.length === 0) return null;
  return nativeInstallRefusals.find(([message]) => value === message)?.[1] ?? 'other';
}

function nativeInstallErrorClass(value: unknown) {
  const code = nativeInstallField(value, 'code');
  if (
    typeof code === 'string' &&
    [
      'ERR_ASSERTION',
      'ENOENT',
      'EACCES',
      'EPERM',
      'ELOOP',
      'ENOTDIR',
      'EISDIR',
      'ETIMEDOUT',
    ].includes(code)
  )
    return code;
  const message = nativeInstallField(value, 'message');
  if (message === 'Timed out: openCodeRuntime.invalidateStatus') return 'refresh-deadline';
  // Electron may prefix the fixed producer refusal with its IPC channel context.
  if (typeof message === 'string' && message.length <= 1024)
    for (const [expected, classification] of nativeInstallRefusals)
      if (message === expected || message.endsWith(`: ${expected}`)) return classification;
  return 'other';
}

function nativeInstallStatus(value: unknown) {
  const installed = nativeInstallField(value, 'installed');
  const state = nativeInstallField(value, 'state');
  const version = nativeInstallField(value, 'version');
  const generation = nativeInstallField(value, 'nativeGeneration');
  const source = nativeInstallField(value, 'source');
  const revision = nativeInstallField(value, 'sourceRevision');
  return {
    installed: typeof installed === 'boolean' ? installed : null,
    state:
      typeof state === 'string' &&
      ['idle', 'checking', 'downloading', 'installing', 'ready', 'failed'].includes(state)
        ? state
        : 'other',
    version:
      typeof version === 'string' &&
      version.length <= 32 &&
      /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)
        ? version
        : null,
    nativeGeneration: generation === 'v1' || generation === 'v2' ? generation : null,
    source:
      typeof source === 'string' &&
      ['app-managed', 'override', 'path', 'missing', 'captured-host'].includes(source)
        ? source
        : 'other',
    sourceRevisionPresent: typeof revision === 'string' && revision.length > 0,
    refusal: nativeInstallRefusal(nativeInstallField(value, 'error')),
  };
}

function nativeInstallSelection(value: unknown) {
  const state = nativeInstallField(value, 'connectionState');
  const host = nativeInstallField(value, 'host');
  const build = nativeInstallField(host, 'buildId');
  return {
    connectionState:
      typeof state === 'string' &&
      ['unconfigured', 'ready', 'hold', 'shutting-down'].includes(state)
        ? state
        : 'other',
    hostInstalled: nativeInstallField(host, 'installed') === true,
    hostNameMatches: nativeInstallField(host, 'displayName') === 'Agent Teams Host',
    hostPathless: nativeInstallField(host, 'binaryPath') === null,
    hostBuildPresent: typeof build === 'string' && build.length > 0,
    runtime: nativeInstallStatus(nativeInstallField(value, 'runtime')),
  };
}

interface NativeInstallDiagnostic {
  step: NativeInstallStep;
  refreshElapsedMs: number | null;
  installationRead: 'first' | 'repeat' | null;
  lastStatus: {
    read: 'initial' | 'install' | 'post-restart' | 'selected-install';
    value: ReturnType<typeof nativeInstallStatus>;
  } | null;
  lastSelection: {
    read: 'before' | 'after';
    value: ReturnType<typeof nativeInstallSelection>;
  } | null;
  sourcePinsMatched: boolean;
  selectionMatched: boolean;
  installationMatched: boolean;
  hostInputsMatched: boolean;
}

export function assertQualifiedRequests(
  calls: readonly MockUpstreamCall[],
  expected: {
    outputTokens?: number;
    outputControl?: 'max_completion_tokens';
    authFingerprint?: string;
  } = {}
): void {
  assert(calls.length > 0, 'The actual runtime must reach the synthetic upstream');
  for (const call of calls) {
    assert.equal(call.path, '/v1/chat/completions');
    if (expected.authFingerprint !== undefined)
      assert.equal(
        call.authFingerprint,
        expected.authFingerprint,
        'Actual inference must use the expected upstream credential'
      );
    assert(
      call.requestedMaxOutputTokens !== null &&
        Number.isSafeInteger(call.requestedMaxOutputTokens) &&
        call.requestedMaxOutputTokens > 0 &&
        call.requestedMaxOutputTokens <= nativeMaximumOutputTokens,
      'Every actual inference request must remain within purchased output bounds'
    );
    if (expected.outputTokens !== undefined)
      assert.equal(
        call.requestedMaxOutputTokens,
        expected.outputTokens,
        'The owning runtime request limit must match the purchased profile without clamping'
      );
    assert.equal(
      call.outputTokenControls.length,
      1,
      'Every native inference request must send exactly one output-token limit field'
    );
    assert(
      ['max_tokens', 'max_completion_tokens', 'max_output_tokens'].includes(
        call.outputTokenControls[0] ?? ''
      ),
      'Every native inference request must use an approved output-token limit field'
    );
    if (expected.outputControl)
      assert.deepEqual(
        call.outputTokenControls,
        [expected.outputControl],
        'Managed native inference must retain one total-completion limit on the final upstream request'
      );
    assert(
      call.requestBytes <= nativeMaximumInputBytes,
      'Actual runtime input exceeds the purchased request profile'
    );
  }
}

export interface NativeUpstreamObservation {
  upstreamObservation: 'after-upstream-close';
  upstreamArrivalCount: number;
  actualUpstreamCalls: MockUpstream['calls'];
  actualRuntimeEvents: MockUpstream['events'];
  activeHeldRequestIds: MockUpstream['heldRequestIds'];
}

/** The exact closed-listener observation is also the one published with the pass. */
export function assertFinalNativeUpstreamObservation(
  observation: NativeUpstreamObservation,
  expected: {
    model: string;
    arrivalCount: number;
    ordinaryFingerprint: string;
    managedFingerprint: string;
    cancelledRequestIds: readonly string[];
  }
): void {
  assert.equal(observation.upstreamObservation, 'after-upstream-close');
  assert.equal(
    observation.upstreamArrivalCount,
    expected.arrivalCount,
    'No upstream arrival may occur after the settled refusal witness, including rejected requests'
  );
  assertQualifiedRequests(observation.actualUpstreamCalls);
  assert(observation.actualUpstreamCalls.every((call) => call.model === expected.model));
  assert(
    observation.actualUpstreamCalls.every(
      (call) =>
        call.authFingerprint === expected.ordinaryFingerprint ||
        call.authFingerprint === expected.managedFingerprint
    ),
    'Every final request must retain one of the two owned upstream credentials'
  );
  // Select fixture turns by their prompt/result identity before considering credentials.
  // Otherwise a managed turn using the ordinary key disappears from the managed subset.
  const ordinaryTurns = new Set(['STRICT_LAUNCH_NATIVE_ORDINARY', 'STRICT_LAUNCH_NATIVE_DETACHED']);
  const nativeRequestIds = new Set(observation.actualRuntimeEvents.map((event) => event.requestId));
  for (const call of observation.actualUpstreamCalls) {
    if (call.expectedResponse && ordinaryTurns.has(call.expectedResponse))
      assertQualifiedRequests([call], {
        outputTokens: 8_192,
        authFingerprint: expected.ordinaryFingerprint,
      });
    else if (
      call.expectedResponse?.startsWith('STRICT_LAUNCH_NATIVE_') ||
      nativeRequestIds.has(call.requestId)
    )
      assertQualifiedRequests([call], {
        outputTokens: nativeMaximumOutputTokens,
        outputControl: 'max_completion_tokens',
        authFingerprint: expected.managedFingerprint,
      });
  }
  assertQualifiedRequests(
    observation.actualUpstreamCalls.filter(
      (call) => call.authFingerprint === expected.managedFingerprint
    ),
    { outputControl: 'max_completion_tokens', authFingerprint: expected.managedFingerprint }
  );
  assert.equal(
    observation.activeHeldRequestIds.length,
    0,
    'No native request may remain held after cleanup'
  );
  assert.deepEqual(
    observation.actualRuntimeEvents
      .filter((event) => event.kind === 'hold_started')
      .map((event) => event.requestId)
      .sort(),
    [...expected.cancelledRequestIds].sort(),
    'Cleanup cannot hide a later held request outside the qualified cancellation witness'
  );
}

/** Every held request from this turn must settle through actual runtime cancellation. */
export function nativeCancellationWitness(
  upstream: Pick<MockUpstream, 'events' | 'heldRequestIds'>,
  holdEventStart: number,
  cancellationEventStart: number,
  originalRequestId: string
): { heldRequests: MockUpstream['events']; cancellations: MockUpstream['events'] } | false {
  const events = upstream.events;
  const heldRequests = events
    .slice(holdEventStart)
    .filter((event) => event.kind === 'hold_started');
  const ids = heldRequests.map((event) => event.requestId);
  assert.equal(new Set(ids).size, ids.length, 'Each actual held request has one original identity');
  assert(
    ids.includes(originalRequestId),
    'The original pending request must remain in the witness'
  );
  const cancellations = events
    .slice(cancellationEventStart)
    .filter((event) => event.kind === 'cancelled' && ids.includes(event.requestId));
  if (
    ids.some(
      (id) =>
        upstream.heldRequestIds.includes(id) ||
        !cancellations.some((event) => event.requestId === id)
    )
  )
    return false;
  assert.equal(cancellations.length, ids.length, 'Every held request is cancelled exactly once');
  return { heldRequests, cancellations };
}

/** Existing Main custody records this terminal phase only after the remote revoke ACK. */
export async function expectRecipientRetirement(
  desktop: DesktopFixture,
  binding: GatewayMemberBindingDto
): Promise<void> {
  const managed = binding.managed;
  assert(managed?.kind === 'gettok', 'Retirement evidence needs the exact managed receipt');
  await withDeadline('refresh recipient retirement', () =>
    desktop.page.evaluate(() =>
      (
        window as unknown as { electronAPI: ElectronAPI }
      ).electronAPI.gatewayProvider!.nativeGetTok!.refresh()
    )
  );
  const receipt = await poll('existing owner confirms exact recipient retirement', async () => {
    const state = JSON.parse(
      await readFile(
        path.join(desktop.dirs['user-data'], 'data', 'gateway-provider', 'connection.json'),
        'utf8'
      )
    ) as {
      recipients: Record<
        string,
        {
          bindingId: string;
          keyId?: string;
          accountId: string;
          grantId: string;
          gatewayUsageRef?: string;
          expectedRevision: number;
          phase: string;
        }
      >;
    };
    const current = state.recipients[managed.bindingId];
    if (!current) return false;
    assert.equal(current.bindingId, managed.bindingId);
    assert.equal(current.keyId, managed.keyId);
    assert.equal(current.accountId, managed.accountId);
    assert.equal(current.grantId, managed.grantId);
    assert.equal(current.gatewayUsageRef, binding.gatewayUsageRef);
    if (current.phase !== 'revoked') return false;
    assert.equal(current.expectedRevision, managed.revision);
    return {
      bindingId: current.bindingId,
      keyId: current.keyId,
      gatewayUsageRef: current.gatewayUsageRef,
      expectedRevision: current.expectedRevision,
      phase: current.phase,
    };
  });
  await desktop.evidence(`recipient-retirement-${managed.bindingId}.json`, receipt);
}

/** Observe existing public selection and owned installer bytes; neither file grants launch authority. */
export async function captureActualOpenCodeRuntime(
  desktop: Pick<DesktopFixture, 'page' | 'dirs'>,
  repository = repo,
  diagnostic?: NativeInstallDiagnostic
) {
  if (diagnostic) diagnostic.step = 'host-inputs-before';
  const hostBefore = await captureNativeHostInputs(repository);
  if (diagnostic) diagnostic.step = 'source-pins-read';
  const pins = JSON.parse(
    await readFile(path.join(desktop.dirs.evidence, 'source-pins.json'), 'utf8')
  ) as {
    schemaVersion: number;
    backendMode: string;
    host: unknown;
  };
  if (diagnostic) diagnostic.step = 'source-pins-schema';
  assert(
    pins?.schemaVersion === 2 && pins.backendMode === 'normal-host',
    'Normal Host source evidence is required'
  );
  if (diagnostic) diagnostic.step = 'source-pins-match';
  assert.deepEqual(hostBefore, pins.host, 'Selected Host inputs changed after ordinary startup');
  if (diagnostic) diagnostic.sourcePinsMatched = true;
  const readSelection = () =>
    desktop.page.evaluate(async () => {
      const api = (window as unknown as { electronAPI: ElectronAPI }).electronAPI;
      const connections = await api.agentBackend.getConnections();
      const host = await api.cliInstaller.getStatus({ providerStatusMode: 'defer' });
      const runtime = await api.openCodeRuntime.getStatus();
      return {
        connectionState: connections.state,
        host: {
          installed: host.installed,
          buildId: host.installedVersion,
          displayName: host.displayName,
          binaryPath: host.binaryPath,
        },
        runtime: {
          installed: runtime.installed,
          state: runtime.state,
          version: runtime.version,
          nativeGeneration: runtime.nativeGeneration,
          source: runtime.source,
          sourceRevision: runtime.sourceRevision,
        },
      };
    });
  if (diagnostic) diagnostic.step = 'selection-before';
  const before = await readSelection();
  if (diagnostic) {
    diagnostic.lastSelection = { read: 'before', value: nativeInstallSelection(before) };
    diagnostic.step = 'selected-host-ready';
  }
  assert(
    before.connectionState === 'ready' &&
      before.host.installed &&
      before.host.displayName === 'Agent Teams Host' &&
      before.host.binaryPath === null &&
      typeof before.host.buildId === 'string' &&
      before.host.buildId.length > 0,
    'The ordinary selected Host must confirm readiness'
  );
  if (diagnostic) diagnostic.step = 'selected-native-ready';
  assert(
    before.runtime.installed &&
      before.runtime.state === 'ready' &&
      before.runtime.nativeGeneration === 'v1' &&
      ['captured-host', 'app-managed'].includes(before.runtime.source) &&
      typeof before.runtime.sourceRevision === 'string' &&
      /^[a-f0-9]{64}$/.test(before.runtime.sourceRevision),
    'A fresh selected Host OpenCode V1 runtime is required'
  );
  if (diagnostic) diagnostic.step = 'native-profile-root';
  const runtimeRoot = path.join(
    await realpath(desktop.dirs['user-data']),
    'data',
    'runtimes',
    'opencode'
  );
  if (diagnostic) diagnostic.step = 'native-root-original';
  assert.equal(
    await realpath(runtimeRoot),
    runtimeRoot,
    'Native installation must remain inside its owned profile'
  );
  const readInstallation = async () => {
    const manifestPath = path.join(runtimeRoot, 'current.json');
    if (diagnostic) diagnostic.step = 'manifest-original';
    assert.equal(
      await realpath(manifestPath),
      manifestPath,
      'Native installer manifest must be original'
    );
    if (diagnostic) diagnostic.step = 'manifest-read';
    const raw = await readFile(manifestPath);
    const manifest = JSON.parse(raw.toString('utf8')) as {
      schemaVersion: number;
      version: string;
      platformPackage: string;
      binaryPath: string;
      integrity: string;
      installedAt: string;
    };
    if (diagnostic) diagnostic.step = 'manifest-schema';
    assert(
      manifest?.schemaVersion === 1 &&
        /^1\.\d+\.\d+$/.test(manifest.version) &&
        (before.runtime.version === undefined || manifest.version === before.runtime.version) &&
        typeof manifest.platformPackage === 'string' &&
        manifest.platformPackage.length > 0 &&
        typeof manifest.binaryPath === 'string' &&
        path.isAbsolute(manifest.binaryPath) &&
        typeof manifest.integrity === 'string' &&
        manifest.integrity.startsWith('sha512-') &&
        typeof manifest.installedAt === 'string' &&
        Number.isFinite(Date.parse(manifest.installedAt)),
      'The real installer manifest must match the selected native version'
    );
    if (diagnostic) diagnostic.step = 'binary-original';
    const binary = await realpath(manifest.binaryPath);
    if (diagnostic) diagnostic.step = 'binary-owned';
    assert(
      binary === manifest.binaryPath &&
        binary.startsWith(runtimeRoot + path.sep) &&
        (await stat(binary)).isFile(),
      'Selected native binary must belong to the real app-managed installation'
    );
    if (diagnostic) diagnostic.step = 'binary-hash';
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(binary)) hash.update(chunk);
    const manifestSha256 = createHash('sha256').update(raw).digest('hex');
    const binarySha256 = hash.digest('hex');
    if (diagnostic) diagnostic.step = 'installed-file-pins';
    const files = await captureV1InstalledFiles(
      { path: binary, sha256: binarySha256 },
      { path: manifestPath, sha256: manifestSha256 }
    );
    return {
      qualifiedVersion: manifest.version,
      manifestSha256,
      binarySha256,
      platformPackage: manifest.platformPackage,
      integrity: manifest.integrity,
      files,
    };
  };
  if (diagnostic) diagnostic.installationRead = 'first';
  const installed = await readInstallation();
  if (diagnostic) diagnostic.step = 'captured-native-selection';
  const { version: publicVersion, ...selectionStatus } = before.runtime;
  const selected = await readPeerInstalledSelection(
    desktop.dirs['user-data'],
    installed.files.native,
    {
      ...selectionStatus,
      ...(publicVersion === undefined ? {} : { version: publicVersion }),
    },
    installed.qualifiedVersion
  );
  if (diagnostic) diagnostic.step = 'captured-host-inputs';
  const profile = selected.owner.profile;
  const checkout = await realpath(repository);
  assert.deepEqual(
    { path: profile.nodeExecutable, sha256: profile.nodeSha256 },
    {
      path: path.join(
        checkout,
        'resources/legacy-agent-host/node',
        `v${hostBefore.node.version}`,
        hostBefore.node.platform,
        process.platform === 'win32' ? 'node.exe' : 'node'
      ),
      sha256: hostBefore.node.binarySha256,
    },
    'Selected original Host must use the staged Node'
  );
  assert.deepEqual(
    { path: profile.hostEntry, sha256: profile.hostEntrySha256 },
    {
      path: path.join(checkout, 'packages/legacy-agent-host/dist/cli.js'),
      sha256: hostBefore.host.entrySha256,
    },
    'Selected original Host must use the staged entry'
  );
  if (diagnostic) diagnostic.step = 'selection-after';
  const after = await readSelection();
  if (diagnostic) {
    diagnostic.lastSelection = { read: 'after', value: nativeInstallSelection(after) };
    diagnostic.step = 'selection-match';
  }
  assert.deepEqual(after, before, 'Selected Host/native source changed during pin observation');
  if (diagnostic) {
    diagnostic.selectionMatched = true;
    diagnostic.installationRead = 'repeat';
  }
  const repeated = await readInstallation();
  if (diagnostic) diagnostic.step = 'installation-match';
  assert.deepEqual(repeated, installed, 'Native installer bytes changed during pin observation');
  if (diagnostic) {
    diagnostic.installationMatched = true;
    diagnostic.step = 'host-inputs-after';
  }
  const hostAfter = await captureNativeHostInputs(repository);
  if (diagnostic) diagnostic.step = 'host-inputs-match';
  assert.deepEqual(hostAfter, hostBefore, 'Host inputs changed during pin observation');
  if (diagnostic) diagnostic.hostInputsMatched = true;
  if (diagnostic) diagnostic.step = 'captured-selection-current';
  await selected.assertCurrent();
  const { files: _files, ...installationEvidence } = installed;
  return {
    installed: true,
    state: 'ready',
    nativeGeneration: before.runtime.nativeGeneration,
    ...(publicVersion === undefined ? {} : { version: publicVersion }),
    source: before.runtime.source,
    sourceRevision: before.runtime.sourceRevision,
    ...installationEvidence,
    selectedHost: {
      ownerId: selected.owner.ownerId,
      ownerRevision: selected.owner.revision,
      descriptorSha256: selected.descriptorSha256,
      profileSha256: profile.env.LEGACY_AGENT_HOST_PROFILE_SHA256,
      sourceRevision: selected.sourceRevision,
      publication: selected.publication,
    },
    host: { buildId: before.host.buildId, inputs: hostBefore },
  };
}

export async function installActualOpenCode(desktop: DesktopFixture, repository = repo) {
  const diagnostic: NativeInstallDiagnostic = {
    step: 'initial-status',
    refreshElapsedMs: null,
    installationRead: null,
    lastStatus: null,
    lastSelection: null,
    sourcePinsMatched: false,
    selectionMatched: false,
    installationMatched: false,
    hostInputsMatched: false,
  };
  try {
    let status = await invoke<OpenCodeRuntimeStatus>(desktop.page, 'openCodeRuntime', 'getStatus');
    diagnostic.lastStatus = { read: 'initial', value: nativeInstallStatus(status) };
    if (!status.installed) {
      diagnostic.step = 'install-status';
      status = await invoke<OpenCodeRuntimeStatus>(desktop.page, 'openCodeRuntime', 'install');
      diagnostic.lastStatus = { read: 'install', value: nativeInstallStatus(status) };
    }
    diagnostic.step = 'installed';
    assert(status.installed, 'Actual isolated OpenCode installation is required');
    if (status.state === 'failed') {
      diagnostic.step = 'restart-required';
      assert.equal(
        status.error,
        'OpenCode is installed locally. Restart the app to make it available for teams.',
        'Only the ordinary installer restart transition can reopen this profile'
      );
      diagnostic.step = 'stop-before-restart';
      await desktop.stop();
      diagnostic.step = 'start-after-install';
      await desktop.start();
      diagnostic.step = 'post-restart-status';
      status = await invoke<OpenCodeRuntimeStatus>(desktop.page, 'openCodeRuntime', 'getStatus');
      diagnostic.lastStatus = { read: 'post-restart', value: nativeInstallStatus(status) };
    }
    diagnostic.step = 'ready-status';
    assert(
      status.installed && status.state === 'ready',
      'Installed OpenCode must become ready after the ordinary restart'
    );
    const observed = await captureActualOpenCodeRuntime(desktop, repository, diagnostic);
    diagnostic.step = 'version-match';
    // A captured V1 status stays versionless; the installed manifest carries the qualified version.
    if (status.version !== undefined)
      assert.equal(
        observed.qualifiedVersion,
        status.version,
        'Installed native selection changed before qualification'
      );
    assert.equal(
      observed.qualifiedVersion,
      nativeOpenCodeQualificationVersion,
      'The joined qualification must use the pinned OpenCode V1 fixture'
    );
    diagnostic.step = 'runtime-evidence';
    await desktop.evidence('opencode-runtime.json', observed);
    return observed;
  } catch (error) {
    try {
      await desktop.evidence('opencode-install-failure.json', {
        schemaVersion: 1,
        passed: false,
        ...diagnostic,
        errorClass: nativeInstallErrorClass(error),
      });
    } catch {
      // Diagnostic persistence must not replace the original failed qualification.
    }
    throw error;
  }
}

export async function sendTurn(
  desktop: DesktopFixture,
  team: string,
  member: string,
  text: string,
  messageId = randomUUID(),
  actionMode?: 'do',
  admissionTimeoutMs: number | null = 120_000
): Promise<SendMessageResult> {
  const send = () =>
    invoke<SendMessageResult>(desktop.page, 'teams', 'sendMessage', team, {
      member,
      text,
      messageId,
      ...(actionMode ? { actionMode } : {}),
    });
  // The intentionally held cancellation turn uses the separate exact-request
  // and post-Stop settlement bounds, never an admission timeout as its witness.
  const result =
    admissionTimeoutMs === null
      ? await send()
      : await withDeadline('native message admission', send, admissionTimeoutMs);
  assert(
    result.deliveredToInbox || result.deliveredViaStdin || result.runtimeDelivery?.accepted,
    `Actual runtime did not accept ${member}'s message`
  );
  assert.equal(result.messageId, messageId, 'Host delivery retains its original message intent');
  return result;
}

/**
 * A project-scoped launch starts with manual approvals, so a native read waits for
 * the operator. Answer only this exact pending read through the existing Sheet.
 */
export async function allowNativeReadThroughSheet(
  desktop: DesktopFixture,
  member: string,
  filePath: string
): Promise<void> {
  const read = () =>
    desktop.page.evaluate<{
      head: { requestId: string; source: string; toolName: string; filePath: unknown };
      count: number;
    } | null>(`(() => {
      const pending = window.__agentTeamsDevStore.getState().pendingApprovals;
      const head = pending[0];
      return head ? { count: pending.length, head: { requestId: head.requestId,
        source: head.source, toolName: head.toolName, filePath: head.toolInput?.filePath } } : null;
    })()`);
  const pending = await poll('pending native read in the existing approval Sheet', read, 120_000);
  assert.deepEqual(
    { ...pending.head, requestId: undefined, count: pending.count },
    { source: member, toolName: 'read', filePath, requestId: undefined, count: 1 },
    'Only the exact native read may be approved'
  );
  const sheet = desktop.page
    .locator('div.fixed')
    .filter({ has: desktop.page.getByRole('button', { name: 'Allow all', exact: true }) });
  await sheet.getByRole('button', { name: 'Allow', exact: true }).click({ timeout: 30_000 });
  await poll(
    'approved native read leaves the Sheet',
    async () => (await read())?.head.requestId !== pending.head.requestId,
    60_000
  );
}

/** A refused native operation cannot replace an existing owner or stop its runtime. */
export function assertNativeRestartPreserved(
  before: {
    roster: BackendRosterConfiguration;
    launch: BackendLaunchSnapshot;
    bindings: GatewayMemberBindingDto[];
    runtime: BackendRuntimeSnapshot;
  },
  after: typeof before
): void {
  assert.deepEqual(after.roster, before.roster, 'Native hold must not change the saved roster');
  assert.deepEqual(
    after.bindings,
    before.bindings,
    'Native hold must retain every funding binding'
  );
  assert.equal(after.launch.launchId, before.launch.launchId);
  assert.equal(after.launch.rosterRevision, before.launch.rosterRevision);
  const allocations = (launch: BackendLaunchSnapshot) =>
    launch.members.map((member) => ({
      memberId: member.memberId,
      generation: member.generation,
      attemptId: member.attemptId,
      status: member.status,
      nativeReady: member.nativeReady,
      usable: member.usable,
    }));
  assert.deepEqual(allocations(after.launch), allocations(before.launch));
  assert.equal(after.runtime.memberId, before.runtime.memberId);
  assert.equal(after.runtime.generation, before.runtime.generation);
  assert.equal(after.runtime.phase, before.runtime.phase);
  assert.equal(after.runtime.custody, 'owned');
  assert(after.runtime.attached && after.runtime.nativeReady && !after.runtime.sealed);
}

export function assertManagedNativeRestartRequests(
  calls: readonly MockUpstreamCall[],
  managedFingerprint: string
): void {
  assert.equal(calls.length, 2, 'Only the existing lead call and result continuation may infer');
  assertQualifiedRequests(calls, {
    outputTokens: nativeMaximumOutputTokens,
    outputControl: 'max_completion_tokens',
    authFingerprint: managedFingerprint,
  });
  assert(calls.every((call) => call.inputTokens === 0 && call.outputTokens === 0));
}

/** Real lead DO -> native MCP -> exact owner refusal, followed by the same member working. */
export async function expectManagedNativeRestartHold(
  desktop: DesktopFixture,
  logicalTeam: string,
  executionTeam: string,
  memberName: string,
  upstream: MockUpstream,
  managedFingerprint: string
): Promise<void> {
  const handle = { handleId: parseHostTeamSelectionKey(executionTeam) };
  const read = async (
    operation: 'team.roster.read' | 'team.launch.read' | 'runtime.read',
    payload: object = {}
  ) => {
    const result = await invokeBounded<BackendOperationResult>(
      desktop.page,
      'agentBackend',
      'invoke',
      {
        handle,
        commandId: randomUUID(),
        operation,
        payload,
      }
    );
    assert(result.ok && result.value, 'The original Host owner must remain readable');
    return result.value;
  };
  const observe = async () => {
    const roster = await read('team.roster.read');
    const launch = await read('team.launch.read');
    assert('removedMembers' in roster && 'revision' in roster && 'members' in roster);
    assert('launchId' in launch && 'rosterRevision' in launch && 'members' in launch);
    const original = (roster as BackendRosterConfiguration).members.filter(
      (member) => member.name === memberName
    );
    assert.equal(original.length, 1, 'The authored member must have one original Host identity');
    const selected = (launch as BackendLaunchSnapshot).members.filter(
      (member) => member.memberId === original[0]!.memberId
    );
    assert.equal(selected.length, 1);
    assert(selected[0]!.generation && selected[0]!.nativeReady && selected[0]!.usable);
    const runtime = await read('runtime.read', {
      memberId: selected[0]!.memberId,
      expectedGeneration: selected[0]!.generation,
    });
    assert('inputs' in runtime && 'generation' in runtime);
    assert.equal(runtime.memberId, selected[0]!.memberId);
    assert.equal(runtime.generation, selected[0]!.generation);
    const bindings = await invokeBounded<GatewayMemberBindingDto[]>(
      desktop.page,
      'gatewayProvider',
      'listGatewayBindings',
      logicalTeam
    );
    bindings.sort((a, b) => a.memberName.localeCompare(b.memberName));
    assert(bindings.find((binding) => binding.memberName === memberName)?.managed);
    return {
      roster: roster as BackendRosterConfiguration,
      launch: launch as BackendLaunchSnapshot,
      runtime: runtime as BackendRuntimeSnapshot,
      bindings,
    };
  };
  const before = await observe();
  assertNativeRestartPreserved(before, before);
  const commandId = randomUUID();
  const input = {
    commandId,
    launchId: before.launch.launchId,
    memberId: before.runtime.memberId,
    rosterRevision: before.launch.rosterRevision,
    expectedGeneration: before.runtime.generation,
    action: 'restart',
  };
  const callsBefore = upstream.calls.length;
  const arrivalsBefore = upstream.arrivalCount;
  const eventsBefore = upstream.events.length;
  const sent = await sendTurn(
    desktop,
    executionTeam,
    'team-lead',
    `${nativeManagedRestartMarker} ${JSON.stringify(input)}`,
    randomUUID(),
    'do'
  );
  await expectOutput(
    desktop,
    executionTeam,
    'team-lead',
    'NATIVE_MANAGED_RESTART_HELD',
    sent.messageId
  );
  const events = upstream.events
    .slice(eventsBefore)
    .filter((event) => event.nativeCommandId === commandId);
  assert.equal(events.length, 2, 'One original tool call must have one actual owner result');
  assert.equal(events[0]!.kind, 'tool_call');
  assert.equal(events[1]!.kind, 'tool_result');
  assert(events[0]!.toolCallId && events[0]!.toolCallId === events[1]!.toolCallId);
  assert.deepEqual(events[1]!.refusal, nativeManagedRestartRefusal);
  const calls = upstream.calls.slice(callsBefore);
  assertManagedNativeRestartRequests(calls, managedFingerprint);
  const afterHold = await observe();
  assert.equal(
    upstream.arrivalCount - arrivalsBefore,
    2,
    'Native hold must not cause any additional upstream arrival, including rejected requests'
  );
  assertNativeRestartPreserved(before, afterHold);
  assert.deepEqual(
    afterHold.runtime.inputs,
    before.runtime.inputs,
    'Native hold cannot dispatch to the target'
  );
  const token = `STRICT_LAUNCH_NATIVE_AFTER_GUARD_${commandId}`;
  const continuedTurn = await sendTurn(
    desktop,
    executionTeam,
    memberName,
    `Output only this exact token: ${token}`
  );
  await expectOutput(desktop, executionTeam, memberName, token, continuedTurn.messageId);
  const continued = await observe();
  assertNativeRestartPreserved(before, continued);
  await desktop.evidence('native-managed-restart-hold.json', {
    input,
    messageId: sent.messageId,
    toolCallId: events[0]!.toolCallId,
    refusal: events[1]!.refusal,
    existingLeadInferenceRequests: calls.length,
    upstreamArrivalsDuringHold: 2,
    rosterUnchanged: true,
    fundingBindingsUnchanged: true,
    continuedGeneration: continued.runtime.generation,
    continuedResponse: token,
  });
}

export interface ConnectionIdentity {
  installationId: string;
  currentGrantId: string;
}

/** Read only persisted non-secret identity; auth and key plaintext never enters this harness. */
export async function assertSecureCustody(desktop: DesktopFixture): Promise<ConnectionIdentity> {
  const directory = path.join(desktop.dirs['user-data'], 'data', 'gateway-provider');
  const state = JSON.parse(
    await readFile(path.join(directory, 'connection.json'), 'utf8')
  ) as ConnectionIdentity;
  const identity = { installationId: state.installationId, currentGrantId: state.currentGrantId };
  assert(identity.installationId && identity.currentGrantId, 'Connected identity must be durable');
  const vaultFile = path.join(directory, 'gettok-secrets', 'api-keys.json');
  const vault = JSON.parse(await readFile(vaultFile, 'utf8')) as {
    id: string;
    envVarName: string;
    encryptionMethod: string;
    encryptedValue: string;
  }[];
  assert(
    vault.some((item) => item.envVarName.startsWith('GETTOK_AUTH_')),
    'Auth custody must be separate'
  );
  assert(
    vault.some((item) => item.envVarName.startsWith('GATEWAY_KEY_')),
    'Recipient custody must be real'
  );
  assert(
    vault.every(
      (item) => item.encryptionMethod === 'safeStorage' && item.encryptedValue.length > 0
    ),
    'Every native secret must use the actual OS-backed encryption method'
  );
  if (process.platform !== 'win32') assert.equal((await stat(vaultFile)).mode & 0o077, 0);
  const publicKeys = await invokeBounded<{ id: string; envVarName: string }[]>(
    desktop.page,
    'apiKeys',
    'list',
    undefined
  );
  assert(
    !publicKeys.some((item) => vault.some((secret) => secret.id === item.id)),
    'The generic renderer key editor must never expose managed vault records'
  );
  assertNoSecretFields(
    await withDeadline('renderer native snapshot during custody proof', () =>
      nativeSnapshot(desktop.page)
    )
  );
  await desktop.evidence('native-secure-custody.json', {
    identity,
    encryptedRecordCount: vault.length,
    method: 'safeStorage',
    genericEditorIsolation: true,
  });
  return identity;
}

export function assertNoSecretFields(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  for (const [name, child] of Object.entries(value)) {
    assert(
      !/^(accessToken|refreshToken|credential|codeVerifier|apiKey)$/i.test(name),
      `Secret field crossed a public boundary: ${name}`
    );
    assertNoSecretFields(child);
  }
}
