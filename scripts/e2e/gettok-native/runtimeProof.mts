import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { invoke, invokeBounded, nativeSnapshot, poll, withDeadline, type DesktopFixture } from './support.mts';
import { isCanonicalOpenCodeV1Version } from '@agent-teams/legacy-agent-host/runtime-compatibility';
import { parseHostTeamSelectionKey } from '../../../src/features/agent-backend/contracts/teamSelection.ts';
import {
  nativeManagedRestartMarker,
  nativeManagedRestartRefusal,
} from '../gateway-provider/mockUpstream.ts';

import type { ElectronAPI } from '../../../src/shared/types/api.ts';
import type { MemberLogSummary, SendMessageResult } from '../../../src/shared/types/team.ts';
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
    assert.equal(status.ignoredOverride, undefined, 'The staged binary override must not be ignored');
    assert.equal(status.binaryPath, stagedOverride, 'The runtime status must identify the staged binary');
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

export async function expectOutput(
  desktop: DesktopFixture,
  team: string,
  member: string,
  token: string
): Promise<void> {
  await poll(`actual ${member} response fidelity`, async () => {
    const logs = await invoke<MemberLogSummary[]>(
      desktop.page,
      'teams',
      'getMemberLogs',
      team,
      member
    );
    return logs.some(
      (log) =>
        log.lastOutputPreview?.trim() === token ||
        log.recentPreviews?.some(
          (preview) => preview.kind === 'output' && preview.text.trim() === token
        )
    );
  });
  await desktop.evidence(`runtime-response-${member}-${token}.json`, {
    team,
    member,
    token,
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
    const result = await invokeBounded<BackendOperationResult>(desktop.page, 'agentBackend', 'invoke', {
      handle,
      commandId: randomUUID(),
      operation,
      payload,
    });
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
    await withDeadline('renderer native snapshot during custody proof', () => nativeSnapshot(desktop.page))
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
