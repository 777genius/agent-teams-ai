import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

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
  repository = repo
) {
  const hostBefore = await captureNativeHostInputs(repository);
  const pins = JSON.parse(
    await readFile(path.join(desktop.dirs.evidence, 'source-pins.json'), 'utf8')
  ) as {
    schemaVersion: number;
    backendMode: string;
    host: unknown;
  };
  assert(
    pins?.schemaVersion === 2 && pins.backendMode === 'normal-host',
    'Normal Host source evidence is required'
  );
  assert.deepEqual(hostBefore, pins.host, 'Selected Host inputs changed after ordinary startup');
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
  const before = await readSelection();
  assert(
    before.connectionState === 'ready' &&
      before.host.installed &&
      before.host.displayName === 'Agent Teams Host' &&
      before.host.binaryPath === null &&
      typeof before.host.buildId === 'string' &&
      before.host.buildId.length > 0,
    'The ordinary selected Host must confirm readiness'
  );
  assert(
    before.runtime.installed &&
      before.runtime.state === 'ready' &&
      before.runtime.nativeGeneration === 'v1' &&
      typeof before.runtime.version === 'string' &&
      /^1\.\d+\.\d+$/.test(before.runtime.version) &&
      ['captured-host', 'app-managed'].includes(before.runtime.source) &&
      typeof before.runtime.sourceRevision === 'string' &&
      before.runtime.sourceRevision.length > 0,
    'A fresh selected Host OpenCode V1 runtime is required'
  );
  const runtimeRoot = path.join(
    await realpath(desktop.dirs['user-data']),
    'data',
    'runtimes',
    'opencode'
  );
  assert.equal(
    await realpath(runtimeRoot),
    runtimeRoot,
    'Native installation must remain inside its owned profile'
  );
  const readInstallation = async () => {
    const manifestPath = path.join(runtimeRoot, 'current.json');
    assert.equal(
      await realpath(manifestPath),
      manifestPath,
      'Native installer manifest must be original'
    );
    const raw = await readFile(manifestPath);
    const manifest = JSON.parse(raw.toString('utf8')) as {
      schemaVersion: number;
      version: string;
      platformPackage: string;
      binaryPath: string;
      integrity: string;
      installedAt: string;
    };
    assert(
      manifest?.schemaVersion === 1 &&
        manifest.version === before.runtime.version &&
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
    const binary = await realpath(manifest.binaryPath);
    assert(
      binary === manifest.binaryPath &&
        binary.startsWith(runtimeRoot + path.sep) &&
        (await stat(binary)).isFile(),
      'Selected native binary must belong to the real app-managed installation'
    );
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(binary)) hash.update(chunk);
    return {
      manifestSha256: createHash('sha256').update(raw).digest('hex'),
      binarySha256: hash.digest('hex'),
      platformPackage: manifest.platformPackage,
      integrity: manifest.integrity,
    };
  };
  const installed = await readInstallation();
  const after = await readSelection();
  assert.deepEqual(after, before, 'Selected Host/native source changed during pin observation');
  assert.deepEqual(
    await readInstallation(),
    installed,
    'Native installer bytes changed during pin observation'
  );
  assert.deepEqual(
    await captureNativeHostInputs(repository),
    hostBefore,
    'Host inputs changed during pin observation'
  );
  return {
    installed: true,
    state: 'ready',
    nativeGeneration: before.runtime.nativeGeneration,
    version: before.runtime.version,
    source: before.runtime.source,
    sourceRevision: before.runtime.sourceRevision,
    ...installed,
    host: { buildId: before.host.buildId, inputs: hostBefore },
  };
}

export async function installActualOpenCode(desktop: DesktopFixture, repository = repo) {
  let status = await invoke<OpenCodeRuntimeStatus>(desktop.page, 'openCodeRuntime', 'getStatus');
  if (!status.installed)
    status = await invoke<OpenCodeRuntimeStatus>(desktop.page, 'openCodeRuntime', 'install');
  assert(status.installed, 'Actual isolated OpenCode installation is required');
  if (status.state === 'failed') {
    assert.equal(
      status.error,
      'OpenCode is installed locally. Restart the app to make it available for teams.',
      'Only the ordinary installer restart transition can reopen this profile'
    );
    await desktop.stop();
    await desktop.start();
    status = await invoke<OpenCodeRuntimeStatus>(desktop.page, 'openCodeRuntime', 'getStatus');
  }
  assert(
    status.installed && status.state === 'ready',
    'Installed OpenCode must become ready after the ordinary restart'
  );
  const observed = await captureActualOpenCodeRuntime(desktop, repository);
  assert.equal(
    observed.version,
    status.version,
    'Installed native selection changed before qualification'
  );
  await desktop.evidence('opencode-runtime.json', observed);
  return observed;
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
