import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  invoke,
  invokeBounded,
  nativeSnapshot,
  poll,
  withDeadline,
  type DesktopFixture,
} from './support.mts';
import { isCanonicalOpenCodeV1Version } from '@agent-teams/legacy-agent-host/runtime-compatibility';
import { parseHostTeamSelectionKey } from '../../../src/features/agent-backend/contracts/teamSelection.ts';
import {
  nativeManagedRestartMarker,
  nativeManagedRestartRefusal,
} from '../gateway-provider/mockUpstream.ts';

import type { ElectronAPI } from '../../../src/shared/types/api.ts';
import type {
  SendMessageResult,
  TeamAgentRuntimeSnapshot,
} from '../../../src/shared/types/team.ts';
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
import { nativeOutputWitness } from './runtimeOutputWitness.mts';
import type { MemberLogStreamResponse } from '../../../src/features/member-log-stream/contracts/index.ts';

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

export async function installActualOpenCode(desktop: DesktopFixture): Promise<string> {
  const stagedOverride = desktop.env.CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH;
  assert(
    stagedOverride && path.isAbsolute(stagedOverride),
    `Stage OpenCode ${nativeOpenCodeQualificationVersion} and set CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH; qualification must never install an unpinned latest binary.`
  );
  await stat(stagedOverride);
  const status = await withDeadline(
    'staged pinned OpenCode status',
    () =>
      desktop.page.evaluate(async () => {
        const runtime = (window as unknown as { electronAPI: ElectronAPI }).electronAPI
          .openCodeRuntime;
        return runtime.getStatus();
      }),
    30_000
  );
  assert(
    status.installed && status.binaryPath,
    'Actual isolated OpenCode installation is required'
  );
  assert(
    status.version && isCanonicalOpenCodeV1Version(status.version),
    'The joined profile requires an actual supported stable OpenCode V1 version'
  );
  assert.equal(
    status.version,
    nativeOpenCodeQualificationVersion,
    'The joined qualification must use the pinned OpenCode V1 fixture'
  );
  {
    assert.equal(status.source, 'override', 'Desktop must select the exact staged OpenCode binary');
    assert.equal(
      status.ignoredOverride,
      undefined,
      'The staged binary override must not be ignored'
    );
    assert.equal(
      status.binaryPath,
      stagedOverride,
      'The runtime status must identify the staged binary'
    );
  }
  const measuredVersion = execFileSync(status.binaryPath, ['--version'], {
    cwd: desktop.dirs.sandbox,
    env: desktop.env,
    encoding: 'utf8',
    timeout: 30_000,
    maxBuffer: 4096,
  }).trim();
  assert.equal(
    measuredVersion,
    status.version,
    'The measured native binary must match the qualified installation status'
  );
  const binarySha256 = createHash('sha256')
    .update(await readFile(status.binaryPath))
    .digest('hex');
  // Keep the exact private path outside uploadable evidence: text redaction may
  // rewrite a synthetic-secret substring in a path used by failure diagnostics.
  await writeFile(
    path.join(desktop.root, 'opencode-runtime-private.json'),
    JSON.stringify({ binaryPath: status.binaryPath, binarySha256 }) + '\n',
    { mode: 0o600 }
  );
  await desktop.evidence('opencode-runtime.json', {
    ...status,
    measuredVersion,
    binarySha256,
  });
  return status.version!;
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
  await expectOutput(desktop, executionTeam, 'team-lead', 'NATIVE_MANAGED_RESTART_HELD');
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
  await sendTurn(desktop, executionTeam, memberName, `Output only this exact token: ${token}`);
  await expectOutput(desktop, executionTeam, memberName, token);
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
