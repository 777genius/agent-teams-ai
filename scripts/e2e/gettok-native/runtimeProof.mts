import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import { captureV1InstalledFiles } from '../opencode-diagnostics/packaged-installation.mjs';
import { readPeerInstalledSelection } from '../opencode-native-desktop-environment.ts';
import {
  captureNativeHostInputs,
  invoke,
  nativeSnapshot,
  poll,
  repo,
  type DesktopFixture,
} from './support.mts';
import { nativeOutputWitness } from './runtimeOutputWitness.mts';

import type { ElectronAPI } from '../../../src/shared/types/api.ts';
import type { OpenCodeRuntimeStatus } from '../../../src/shared/types/cliInstaller.ts';
import type {
  SendMessageResult,
  TeamAgentRuntimeSnapshot,
} from '../../../src/shared/types/team.ts';
import type { MemberLogStreamResponse } from '../../../src/features/member-log-stream/contracts/index.ts';
import type { MockUpstreamCall } from '../gateway-provider/mockUpstream.ts';

export const nativeMaximumOutputTokens = 32_000;
// Working turns retain native and Agent Teams MCP tool schemas plus prior
// conversation after restart. Keep headroom for the complete joined scenario.
export const nativeMaximumInputBytes = 262_144;

type NativeInstallStep =
  | 'initial-status'
  | 'install-status'
  | 'installed'
  | 'restart-required'
  | 'stop-before-restart'
  | 'start-after-install'
  | 'post-restart-status'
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
  installationRead: 'first' | 'repeat' | null;
  lastStatus: {
    read: 'initial' | 'install' | 'post-restart';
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
  expected: { outputTokens?: number; outputControl?: 'max_completion_tokens' } = {}
): void {
  assert(calls.length > 0, 'The actual runtime must reach the synthetic upstream');
  for (const call of calls) {
    assert.equal(call.path, '/v1/chat/completions');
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
    if (expected.outputControl)
      assert.deepEqual(
        call.outputTokenControls,
        [expected.outputControl],
        'Native inference must retain one total-completion limit on the final upstream request'
      );
    assert(
      call.requestBytes <= nativeMaximumInputBytes,
      'Actual runtime input exceeds the purchased request profile'
    );
  }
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
        manifest.version === '1.19.4' &&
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
    }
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
    assert.equal(
      observed.version,
      status.version,
      'Installed native selection changed before qualification'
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
  text: string
): Promise<SendMessageResult> {
  const result = await invoke<SendMessageResult>(desktop.page, 'teams', 'sendMessage', team, {
    member,
    text,
    from: 'user',
  });
  assert(
    result.deliveredToInbox || result.deliveredViaStdin || result.runtimeDelivery?.accepted,
    `Actual runtime did not accept ${member}'s message`
  );
  return result;
}

/**
 * expectOutput waits for exact assistant text on the public OpenCode execution
 * log stream used by the UI. It anchors the selected member, run, lane, and
 * session before polling so another runtime cannot satisfy the observation.
 * The stream API admits native transcripts through committed session bindings.
 * A second runtime snapshot rejects a projection when that binding changes
 * during the read. Claude summaries, user messages, thinking, error messages,
 * and quoted tokens cannot establish a successful assistant response.
 */
export async function expectOutput(
  desktop: DesktopFixture,
  team: string,
  member: string,
  token: string
): Promise<void> {
  const runtime = await invoke<TeamAgentRuntimeSnapshot>(
    desktop.page,
    'teams',
    'getTeamAgentRuntime',
    team
  );
  const selected = runtime.members[member];
  // The public primary snapshot omits its lane ID; TeamDataService assigns the
  // lead the canonical primary lane, while secondary members publish their lane.
  const laneId = selected?.laneId || (member === 'team-lead' ? 'primary' : undefined);
  let witness = nativeOutputWitness({
    team,
    member,
    laneId,
    sessionId: selected?.runtimeSessionId,
    token,
    runtime,
  });
  const witnessName = `runtime-output-witness-${member}.json`;
  await desktop.evidence(witnessName, { stage: 'identity', ...witness });
  assert(
    runtime.teamName === team &&
      runtime.runId &&
      selected?.providerId === 'opencode' &&
      selected.runtimeSessionId &&
      laneId,
    'Exact OpenCode runtime identity is required for output evidence'
  );
  const sessionId = selected.runtimeSessionId;
  let previousWitness = '';
  try {
    await poll(`actual ${member} response fidelity`, async () => {
      const stream = await invoke<MemberLogStreamResponse>(
        desktop.page,
        'memberLogStream',
        'getMemberLogStream',
        team,
        member,
        { laneId, forceRefresh: true }
      );
      const current = await invoke<TeamAgentRuntimeSnapshot>(
        desktop.page,
        'teams',
        'getTeamAgentRuntime',
        team
      );
      witness = nativeOutputWitness({
        team,
        member,
        laneId,
        sessionId,
        token,
        runtime,
        current,
        stream,
      });
      const serialized = JSON.stringify(witness);
      if (serialized !== previousWitness) {
        await desktop.evidence(witnessName, { stage: 'stream', ...witness });
        previousWitness = serialized;
      }
      const currentMember = current.members[member];
      if (
        current.teamName !== team ||
        current.runId !== runtime.runId ||
        currentMember?.providerId !== 'opencode' ||
        currentMember.runtimeSessionId !== sessionId ||
        (currentMember.laneId || 'primary') !== laneId
      )
        return false;
      return stream.segments.some(
        (segment) =>
          segment.source.provider === 'opencode_runtime' &&
          segment.source.sessionId === sessionId &&
          segment.source.laneId === laneId &&
          segment.actor.memberName === member &&
          segment.actor.sessionId === sessionId &&
          segment.chunks.some(
            (chunk) =>
              chunk.chunkType === 'ai' &&
              chunk.responses.some((response) => {
                if (
                  response.type !== 'assistant' ||
                  response.role !== 'assistant' ||
                  response.isMeta ||
                  response.level === 'error' ||
                  response.sessionId !== sessionId
                )
                  return false;
                const text =
                  typeof response.content === 'string'
                    ? response.content
                    : response.content
                        .map((block) => (block.type === 'text' ? block.text : ''))
                        .join('');
                return text.trim() === token;
              })
          )
      );
    });
  } catch (error) {
    await desktop.evidence(witnessName, {
      stage: 'failed',
      ...witness,
      errorClass:
        error instanceof Error && ['Error', 'AssertionError', 'TypeError'].includes(error.name)
          ? error.name
          : 'other',
    });
    throw error;
  }
  await desktop.evidence(`runtime-response-${member}-${token}.json`, {
    team,
    member,
    token,
    runId: runtime.runId,
    laneId,
    sessionId,
    surface: 'member-log-stream',
    observed: true,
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
  const publicKeys = await invoke<{ id: string; envVarName: string }[]>(
    desktop.page,
    'apiKeys',
    'list'
  );
  assert(
    !publicKeys.some((item) => vault.some((secret) => secret.id === item.id)),
    'The generic renderer key editor must never expose managed vault records'
  );
  assertNoSecretFields(await nativeSnapshot(desktop.page));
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
