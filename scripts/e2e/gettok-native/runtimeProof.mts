import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { invoke, nativeSnapshot, poll, type DesktopFixture } from './support.mts';
import { nativeOutputWitness } from './runtimeOutputWitness.mts';
import { DEFAULT_OPENCODE_V1_INSTALL_VERSION } from '../../../src/features/opencode-runtime-installer/core/domain/installPolicy.ts';

import type { ElectronAPI } from '../../../src/shared/types/api.ts';
import type {
  SendMessageResult,
  TeamAgentRuntimeSnapshot,
} from '../../../src/shared/types/team.ts';
import type { MemberLogStreamResponse } from '../../../src/features/member-log-stream/contracts/index.ts';
import type { MockUpstreamCall } from '../gateway-provider/mockUpstream.ts';

export const nativeMaximumOutputTokens = 32_000;
// Working turns include native and Agent Teams MCP tool schemas. This finite
// ceiling matches the fresh synthetic purchase qualified for that full context.
export const nativeMaximumInputBytes = 131_072;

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

export async function installActualOpenCode(desktop: DesktopFixture): Promise<void> {
  const status = await desktop.page.evaluate(async () => {
    const runtime = (window as unknown as { electronAPI: ElectronAPI }).electronAPI.openCodeRuntime;
    const installed = await runtime.getStatus();
    return installed.installed ? installed : runtime.install();
  });
  assert(
    status.installed && status.binaryPath,
    'Actual isolated OpenCode installation is required'
  );
  assert.equal(
    DEFAULT_OPENCODE_V1_INSTALL_VERSION,
    '1.19.5',
    'Requalify the purchased request profile when the owning runtime pin changes'
  );
  assert.equal(
    status.version,
    DEFAULT_OPENCODE_V1_INSTALL_VERSION,
    'The joined profile requires the owning fresh-install OpenCode V1 pin'
  );
  await desktop.evidence('opencode-runtime.json', {
    ...status,
    binarySha256: createHash('sha256')
      .update(await readFile(status.binaryPath))
      .digest('hex'),
  });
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
