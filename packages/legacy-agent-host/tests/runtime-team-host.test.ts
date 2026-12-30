import { RuntimeTeamInitialization } from '../dist/composition/RuntimeTeamInitialization.js';
import { runtimeSourceOriginalsViewSchema } from '../dist/composition/runtimeSourceOriginalsSchema.js';
import { initialContextDigest } from '../dist/team-launch/context.js';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import fs from 'node:fs';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes as stripSourceTypes, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, parse as parsePath, sep } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

import { FileRuntimeStore } from '../dist/adapters/runtime/FileRuntimeStore.js';
import { FileTeamRuntimeBindings } from '../dist/adapters/team/FileTeamRuntimeBindings.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { createTeamHost, teamHostProfileSchema } from '../dist/composition/TeamHost.js';
import { RuntimeTeamCoordinator } from '../dist/composition/RuntimeTeamCoordinator.js';
import { hasRuntimeOpening } from '../dist/composition/createRuntimeLifecyclePorts.js';
import { RuntimeTeamCaptures } from '../dist/composition/RuntimeTeamCaptures.js';
import { RuntimeSourceIndex } from '../dist/composition/RuntimeSourceIndex.js';
import { PreparedRuntimeRecipeTemplates, PreparedRuntimeProfileIdentity } from '../dist/composition/PreparedRuntimeRecipeTemplates.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { RuntimeOwner } from '../dist/runtime/RuntimeOwner.js';
import { RuntimeOpenPreparation, RuntimeSessionPreparation } from '../dist/runtime/RuntimeOpenPreparation.js';
import { noteOriginalWrite } from '../dist/adapters/fs/verificationPass.js';
import { withPhysicalChecks } from '../dist/adapters/fs/ownerBoundaryCheck.js';
import { teamAuthorityCounters } from '../dist/diagnostics/teamAuthorityCounters.js';
import { RuntimeOwnerError } from '../dist/runtime/contracts.js';
import { TeamOwner } from '../dist/team/TeamOwner.js';
import { TeamLiveRosterMembership } from '../dist/team/liveRosterMembership.js';
import { projectRuntimeMember } from '../dist/composition/projectRuntimeMember.js';
import { normalizeBinding, runtimeDigest } from '../dist/runtime/identity.js';
import { ClaudeManagementCoordinator } from '../dist/composition/ClaudeManagementCoordinator.js';
import { ProviderManagementCoordinator } from '../dist/composition/ProviderManagementCoordinator.js';
import { teamModelProbeProfile, teamModelProbeMechanism } from '../dist/composition/teamLaunchModelProbe.js';
import { PreparedTeamModelIdentity } from '../dist/composition/prepareTeamModelIdentity.js';
import { captureOpenCodeManagementCoordinates } from '../dist/composition/captureOpenCodeManagementCoordinates.js';
import { PreparedModelReadinessSource } from '../dist/composition/PreparedModelReadinessSource.js';
import { ModelProbeOwner } from '../dist/management/ModelProbeOwner.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { modelReadinessMechanismDigest } from '../dist/team-launch/launchReadiness.js';
import { TeamLaunchOwner } from '../dist/team-launch/TeamLaunchOwner.js';
import { TeamLaunchError } from '../dist/team-launch/contracts.js';
import { captureInitialRuntimeModelAdmission } from '../dist/composition/initialRuntimeModelAdmission.js';
import { PreparedOpenCodeConfigurationSource } from '../dist/adapters/providers/OpenCodeConfigurationSource.js';
import { prepareOpenCodeProbeAccount } from '../dist/composition/openCodeProbeAccount.js';
import { captureOpenCodeV2EmbeddedCheckpoint, PreparedOpenCodeV2EmbeddedCheckpoint, readOpenCodeV2EmbeddedCheckpoint } from '../dist/adapters/providers/OpenCodeV2EmbeddedCheckpoint.js';
import { PreparedOpenCodeV2MemberBinding } from '../dist/adapters/providers/PreparedOpenCodeV2MemberBinding.js';
import { FileHostFingerprintIdentity, captureExistingHostFingerprintIdentityReader } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { PreparedManagementTargets } from '../dist/management/PreparedManagementTargets.js';
import { PreparedOpenCodeAccount } from '../dist/adapters/providers/PreparedOpenCodeAccount.js';
import { bindPreparedReadinessOrigin, preparedReadinessOrigin, protectRetainedReadinessOrigin } from '../dist/adapters/providers/PreparedOpenCodeReadinessOrigin.js';
import { AcceptedOpenCodeV2FileKey, DeferredOpenCodeV2FileKey, createOpenCodeV2FileMaterialization,
  originalOpenCodeV2FilePolicy, openCodeV2SelectedSourceReference } from '../dist/adapters/providers/OpenCodeV2SelectedFileKey.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { localModelReadinessPreparationSchema } from '../dist/management/commandRecords.js';
import { managementDigest } from '../dist/management/identity.js';
import { RetainedWindowsCustody, createWindowsOwnedLaunchPort, sameOwner, HostCustodyClient,
  HostWindowsLaunch, hostCustodyRequestSchema } from '../dist/owned-process/index.js';
import { DEFAULT_HOST_LIMITS } from '../dist/contracts.js';
import { leadOwners, recordLeadRuntime } from './fixtures/lead-owners.ts';
import type { HostCustodyCall, HostCustodyOwner, HostCustodyResult, HostCustodyRequestContext,
  PendingOwnedProcess, TreeReceipt } from '../dist/owned-process/index.js';

import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import type { HostedTeam, MemberEntry } from '../dist/composition/MemberEntry.js';
import type { OpenCodeMemberProfile } from '../dist/composition/runtimeProfile.js';
import type { OwnerState } from '../dist/team/ownerState.js';
import type { LocalModelReadinessOrigin, ReadinessSourceReference } from '../dist/management/commandRecords.js';
import type {
  MemberProvider,
  MemberProviderContext,
} from '../dist/adapters/providers/MemberProvider.js';
import type { CommandReceipt, DeliveryIntent } from '../dist/team/contracts.js';
import type { BackendCrossTeamReceipt } from '../dist/cross-team/contracts.js';
import type { CrossTeamCommandReceipt } from '../dist/cross-team/TeamCrossTeamCommands.js';
import type { TeamRosterConfiguration } from '../dist/team/rosterContracts.js';
import type { RuntimeBinding, RuntimeLaunchPreparationEvidence } from '../dist/runtime/contracts.js';
import type { RuntimeSessionPreparationRequest } from '../dist/runtime/RuntimeOpenPreparation.js';
import type { TeamLaunchRecord } from '../dist/team-launch/contracts.js';
import type { LiveRosterResponse, LiveRosterPrivateInput } from '../dist/team/liveRosterMembership.js';
import type {
  CloseReceipt,
  DriverFactory,
  Event,
  Input,
  Session,
} from '@agent-teams/provider-session-contracts';
import type { TestContext } from 'node:test';
import { checkDefaultFreshAuthority } from './default-fresh-authority-observer.ts';
import type { DefaultFreshAuthorityFault } from './default-fresh-authority-observer.ts';

function observeOriginalReadiness(t: TestContext, selectedDigest: () => string | undefined) {
  const records: Record<string, string | number | boolean | null>[] = [];
  const consumers = new Set<string>();
  const append = (record: Record<string, string | number | boolean | null>) => {
    try { if (records.length < 64) records.push(record); } catch { /* Observation only. */ }
  };
  const refusals = channel('agent-teams.legacy-host.first-refusal');
  const onRefusal = (event: unknown) => {
    try {
      if (!event || typeof event !== 'object' || !('consumerId' in event) ||
          typeof event.consumerId !== 'string' || !consumers.has(event.consumerId)) return;
      const phase = 'phase' in event && typeof event.phase === 'string' && /^[a-z-]{1,64}$/u.test(event.phase)
        ? event.phase : null;
      const reason = 'reason' in event && typeof event.reason === 'string' && /^[a-z-]{1,64}$/u.test(event.reason)
        ? event.reason : null;
      append({ kind: 'first-refusal', phase, reason,
        cutoff: 'cutoff' in event && typeof event.cutoff === 'number' ? event.cutoff : null,
        at: 'observedAt' in event && typeof event.observedAt === 'number' ? event.observedAt : null });
    } catch { /* A subscriber must never schedule a diagnostic throw. */ }
  };
  refusals.subscribe(onRefusal);
  const original = TeamLaunchOwner.prototype.readModelReadiness;
  const mock = t.mock.method(TeamLaunchOwner.prototype, 'readModelReadiness', function (
    this: TeamLaunchOwner, ...args: Parameters<typeof original>
  ) {
    let selected = false;
    try { selected = selectedDigest() === args[0].configurationDigest; } catch { /* Observation only. */ }
    try {
      const value = original.apply(this, args);
      if (selected) try {
        if (records.length < 64) {
          consumers.add(value.consumer.consumerId);
          append({ kind: 'readiness', at: Date.now(), claimed: value.attempt.claimed,
            noAllocation: value.attempt.noAllocation, startedAt: value.attempt.startedAtMs,
            deadline: value.attempt.deadlineMs, status: value.attempt.status,
            disposition: value.consumer.disposition, cutoff: value.consumer.cutoff ?? null });
        }
      } catch { /* Return the exact original value even if observation fails. */ }
      return value;
    } catch (error) {
      if (selected) try {
        const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' &&
          ['hold', 'held', 'invalid', 'conflict', 'forbidden', 'busy'].includes(error.code) ? error.code : null;
        append({ kind: 'readiness-throw', at: Date.now(), code });
      } catch { /* Preserve the exact original throw. */ }
      throw error;
    }
  });
  t.after(() => { mock.mock.restore(); refusals.unsubscribe(onRefusal); });
  return () => records.slice();
}

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
test('invalid Stop command identity cannot close or relabel the original Runtime', async t => {
  const f = await fixture(t);
  const opened = await f.rpc('runtime.open', { memberId: 'alice-id' }) as {
    ok: boolean; value: { generation: string } };
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const target = { memberId: 'alice-id', expectedGeneration: opened.value.generation };
  const runtime = new FileRuntimeStore(f.root);
  const binding = { ...f.runtimeBinding, generation: opened.value.generation };
  const before = runtime.fenced(binding, tx => tx.get());
  assert.equal(before?.phase, 'allocated');
  assert.deepEqual(await f.rpc('runtime.stop', target, { commandId: 'TEST-stop\0invalid' }),
    { ok: false, code: 'invalid', outcome: 'rejected' });
  const after = runtime.fenced(binding, tx => tx.get());
  assert.equal(after?.phase, 'allocated');
  assert.equal(after?.explicitStop, before?.explicitStop);
  assert.equal(f.session().closeCalls, 0);
  const stopped = await f.rpc('runtime.stop', target, { commandId: 'TEST-stop-valid' }) as { ok: boolean };
  assert.equal(stopped.ok, true, JSON.stringify(stopped));
  assert.equal(f.session().closeCalls, 1);
});
test('a lost selected file credential rejects unclaimed Team delivery without later replay', async t => {
  let lost = false;
  const f = await fixture(t, { selectedFileCredentialLost: () => lost });
  const opened = await f.rpc('runtime.open', { memberId: 'alice-id' }) as { ok: boolean };
  assert.equal(opened.ok, true);
  lost = true;
  const sent = await f.rpc('team.execute', { operation: 'message.send',
    payload: { to: 'alice', text: 'TEST selected key revoked' } }) as { ok: boolean };
  assert.equal(sent.ok, true);
  const store = new FileRuntimeStore(f.root);
  await eventually(() => store.fenced(f.runtimeBinding,
    tx => tx.get()?.inputs.some(input => input.phase === 'rejected') === true), 'unclaimed input rejected');
  assert.equal(f.session().submits.length, 0);
  lost = false;
  await f.rpc('runtime.read', { memberId: 'alice-id' });
  assert.equal(store.fenced(f.runtimeBinding, tx => tx.get()?.inputs[0]?.phase), 'rejected');
  assert.equal(f.session().submits.length, 0, 'restored credentials cannot replay rejected work');
});

test('human member native replies survive original and restored cold conversation reads without redispatch', async t => {
  const f = await fixture(t, { checkpointHistory: true, changeProfile(selected) {
    // Preserve the non-lead role that the mixed Desktop failure actually used.
    assert.equal(selected.teams[0]!.members[0]!.role, 'member');
    const member = selected.runtime!.members[0]!;
    if (member.provider !== 'claude') throw new Error('Expected original fixture');
    const { nativeTools: _tools, autoAllowedTools: _allowed, configNamespace: _namespace,
      nativeOptions: _options, ...common } = member;
    selected.runtime!.members[0] = { ...common, provider: 'codex', protocolRevision: '0.162.0',
      environment: { ...common.environment, CODEX_HOME: common.cwd },
      nativeOptions: { approvalPolicy: 'on-request', sandbox: 'read-only' },
      // The restored member's launch clock starts at Restore; the 1s fixture default expires on a loaded runner.
      limits: { ...common.limits, timeoutMs: 300_000 } };
  } });
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const proofResults: (boolean | null)[] = [], observedOwners: TeamOwner[] = [];
  const originalProof = TeamOwner.prototype.isRetainedHumanDirectDeliveries;
  if (typeof originalProof === 'function')
    t.mock.method(TeamOwner.prototype, 'isRetainedHumanDirectDeliveries', function(this: TeamOwner, ...args: Parameters<typeof originalProof>) {
      observedOwners.push(this);
      const result = originalProof.apply(this, args); proofResults.push(...result); return result;
    });
  const opened = await f.rpc('runtime.open', { memberId: 'alice-id' }) as {
    ok: boolean; value: { generation: string } };
  assert.equal(opened.ok, true);
  const emitReply = async (text: string, generation: string) => {
    const sent = await f.rpc('team.execute', { operation: 'message.send',
      payload: { to: 'alice', text: 'TEST user input ' + text } }) as { ok: boolean };
    assert.equal(sent.ok, true);
    await eventually(() => f.session().submits.length === 1, 'one original member input');
    const input = f.session().submits[0]!;
    f.session().emit({ kind: 'text', sessionRef: f.session().sessionRef,
      inputId: input.inputId, operationRef: input.operationRef, messageRef: 'TEST-reply-' + text,
      block: 0, text, phase: 'complete' });
    f.session().finish(0);
    await eventually(() => new FileRuntimeStore(f.root).fenced({ ...f.runtimeBinding, generation },
      tx => tx.get()?.inputs[0]?.terminal === 'succeeded'), 'original member terminal');
  };
  const replies = async () => {
    const result = await f.rpc('team.messages.page', {}) as { ok: boolean;
      value: { messages: { source?: string; from: string; to?: string; text: string; leadSessionId?: string }[] } };
    assert.equal(result.ok, true, JSON.stringify(result));
    const rows = result.value.messages.filter(row => row.source === 'runtime_delivery');
    assert.ok(rows.every(row => row.from === 'alice' && row.to === 'user' && row.leadSessionId === undefined));
    return rows.map(row => row.text);
  };
  await emitReply('TEST initial member reply', opened.value.generation);
  assert.deepEqual(await replies(), ['TEST initial member reply']);
  const ownerStore = new TeamOwnerStore(f.root, 'test-runtime-host');
  const originalInput = new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.get()!.inputs[0]!);
  const outboxPath = 'outbox/' + originalInput.intent.deliveryId + '.json';
  const originalOutbox = ownerStore.read<import('../dist/team/contracts.js').DeliveryIntent>(outboxPath)!;
  const commandPath = 'commands/' + runtimeDigest(originalOutbox.commandId) + '.json';
  const originalCommand = ownerStore.read<CommandReceipt>(commandPath)!;
  const { teamCommandFingerprint } = await import('../dist/team/teamCommandFingerprint.js');
  for (const kind of ['task', 'goal', 'work-sync', 'group', 'cross-team', 'foreign-operation', 'foreign-binding', 'agent'] as const) {
    const command = structuredClone(originalCommand), outbox = structuredClone(originalOutbox);
    if (kind === 'task') command.command = { operation: 'task.create', payload: { subject: 'TEST autonomous work' }, commandId: command.commandId };
    if (kind === 'goal') command.goal = {} as NonNullable<CommandReceipt['goal']>;
    if (kind === 'work-sync') command.workSyncNudge = true;
    if (kind === 'group') command.group = {} as NonNullable<CommandReceipt['group']>;
    if (kind === 'cross-team') command.crossTeam = {} as NonNullable<CommandReceipt['crossTeam']>;
    if (kind === 'foreign-operation') (outbox.runtimeReceipt as Record<string, unknown>).operationRef = 'TEST-foreign-operation';
    if (kind === 'foreign-binding') outbox.binding.generation = 'TEST-foreign-generation';
    if (kind === 'agent') {
      command.principalId = 'alice-session'; outbox.principalId = 'alice-session';
    }
    command.fingerprint = teamCommandFingerprint(command);
    ownerStore.fenced(() => { ownerStore.write(commandPath, command); ownerStore.write(outboxPath, outbox); });
    try {
      const result = await f.rpc('team.messages.page', {}) as { ok: boolean; code?: string;
        value?: { messages: { source?: string }[] } };
      assert.equal(proofResults.at(-1), false, kind + ' is refused by the original human-input proof');
      if (result.ok) assert.deepEqual(result.value!.messages.filter(row => row.source === 'runtime_delivery'), [],
        kind + ' input must not become a human DM reply');
      else assert.equal(result.code, 'hold', 'malformed retained source fails closed');
    }
    finally { ownerStore.fenced(() => { ownerStore.write(commandPath, originalCommand); ownerStore.write(outboxPath, originalOutbox); }); }
  }
  assert.deepEqual(await replies(), ['TEST initial member reply']);
  const savedState = ownerStore.fenced(() => ownerStore.read<OwnerState>('state.json')!);
  const observedOwner = observedOwners.at(-1);
  assert.ok(observedOwner);
  assert.ok(originalInput.operationRef);
  try {
    const restricted = structuredClone(savedState);
    const sender = restricted.grants.find(row => row.principalId === originalOutbox.principalId)!;
    sender.permissions = ['read'];
    sender.revision = (sender.revision ?? 1) + 1;
    ownerStore.fenced(() => ownerStore.write('state.json', restricted));
    assert.deepEqual(await replies(), ['TEST initial member reply'],
      'read-only human can still read original retained replies');
    assert.equal(observedOwner.isOriginalHumanDirectDelivery(originalInput.intent), false,
      'historical display proof must not restore live suggestion authority');
    sender.revoked = true;
    sender.revision++;
    ownerStore.fenced(() => ownerStore.write('state.json', restricted));
    assert.equal(observedOwner.isRetainedHumanDirectDelivery(originalInput.intent, originalInput.operationRef), true,
      'a revoked sender remains the original human author of admitted history');
    assert.equal((await f.rpc('team.messages.page', {}) as { ok: boolean }).ok, false,
      'retained provenance must never restore the revoked reader access');
  } finally {
    ownerStore.fenced(() => ownerStore.write('state.json', savedState));
  }
  const checkpoint = await f.rpc('runtime.checkpoint', { memberId: 'alice-id',
    checkpointId: 'TEST-member-conversation-checkpoint' }) as { ok: boolean; value: { reference: string; status: string } };
  assert.equal(checkpoint.ok, true); assert.equal(checkpoint.value.status, 'published');
  assert.equal((await f.rpc('runtime.stop', { memberId: 'alice-id' }) as { ok: boolean }).ok, true);
  await f.restart();
  assert.deepEqual(await replies(), ['TEST initial member reply']);
  const resumed = await f.rpc('runtime.restore', { memberId: 'alice-id',
    expectedGeneration: opened.value.generation, reference: checkpoint.value.reference },
    { commandId: 'TEST-member-conversation-resume' }) as { ok: boolean; value: { generation: string } };
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  await emitReply('TEST restored member reply', resumed.value.generation);
  assert.deepEqual(await replies(), ['TEST initial member reply', 'TEST restored member reply']);
  assert.equal((await f.rpc('runtime.stop', { memberId: 'alice-id',
    expectedGeneration: resumed.value.generation }) as { ok: boolean }).ok, true);
  await f.restart();
  const opens = f.opens(), store = new FileRuntimeStore(f.root);
  const bindings = [f.runtimeBinding, { ...f.runtimeBinding, generation: resumed.value.generation }];
  const original = bindings.map(binding => JSON.stringify({
    record: store.fenced(binding, tx => tx.get()), conversation: store.readConversation(binding),
  }));
  assert.deepEqual(await replies(), ['TEST initial member reply', 'TEST restored member reply']);
  assert.equal((await f.rpc('team.changes.read', {}) as { ok: boolean }).ok, true);
  assert.deepEqual(bindings.map(binding => JSON.stringify({
    record: store.fenced(binding, tx => tx.get()), conversation: store.readConversation(binding),
  })), original, 'cold reads cannot mutate Runtime authority or derived reply bytes');
  assert.equal(f.opens(), opens); assert.equal(f.session().submits.length, 1, 'cold reads never redispatch');
});
test('ordinary lead replies replace their original signed conversation row without inbox writes or product feed churn', async t => {
  const f = await fixture(t, { changeProfile(value) { value.teams[0]!.members[0]!.role = 'lead'; } });
  let conversationBodyReads = 0;
  const readConversation = FileRuntimeStore.prototype.readConversation;
  t.mock.method(FileRuntimeStore.prototype, 'readConversation', function (
    this: FileRuntimeStore, ...args: Parameters<typeof readConversation>
  ) {
    conversationBodyReads++;
    return readConversation.apply(this, args);
  });
  assert.equal((await f.rpc('team.launch.read', {}) as { value: unknown }).value, null,
    'cold active metadata does not synthesize an unopened Launch');
  assert.equal(new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.get()), undefined);
  assert.equal(f.opens(), 0);
  assert.equal((await f.rpc('runtime.open', { memberId: 'alice-id' }) as { ok: boolean }).ok, true);
  const command = { operation: 'message.send', payload: { to: 'alice', text: 'TEST original conversation input' } };
  const original = await f.rpc('team.execute', command, { commandId: 'TEST-original-conversation' });
  assert.equal((original as { ok: boolean }).ok, true);
  await eventually(() => f.session().submits.length === 1, 'original input reaches the controlled native boundary');
  const input = f.session().submits[0]!;
  const ownerStore = new TeamOwnerStore(f.root, 'test-runtime-host');
  await eventually(() => ownerStore.fenced(() =>
    ownerStore.read<DeliveryIntent>('outbox/' + input.inputId + '.json')?.phase === 'admitted'),
    'original Team ACK is published before the conversation-only feed baseline');
  const product = await f.rpc('team.changes.read', {}) as { value: { cursor: string; sequence: number } };
  const source = { sessionRef: f.session().sessionRef, inputId: input.inputId, operationRef: input.operationRef };
  f.session().emit({ ...source, kind: 'text', messageRef: 'TEST-original-reply', block: 0,
    phase: 'snapshot', text: 'TEST boot' });
  await eventually(() => new FileRuntimeStore(f.root).readActivity(f.runtimeBinding)?.events.some(
    row => row.data.kind === 'text' && row.data.text === 'TEST boot') === true, 'original text is durably observed');
  type MessagePage = { ok: boolean; value: { messages: { text: string; source?: string;
    messageId?: string; timestamp: string; leadSessionId?: string }[];
    conversation?: { revision: string; gaps: string[] } } };
  const partial = await f.rpc('team.messages.page', {}) as MessagePage;
  assert.equal(partial.ok, true);
  const reply = partial.value.messages.find(row => row.source === 'lead_session');
  assert.ok(reply, 'ordinary paired Runtime text must reach the original conversation page');
  assert.equal(reply.text, 'TEST boot');
  assert.match(reply.leadSessionId!, /^host-lead-[a-f0-9]{64}$/u);
  f.session().emit({ ...source, kind: 'text', messageRef: 'TEST-original-reply', block: 0,
    phase: 'complete', text: 'TEST boot ready' });
  await eventually(() => new FileRuntimeStore(f.root).readActivity(f.runtimeBinding)?.events.some(
    row => row.data.kind === 'text' && row.data.text === 'TEST boot ready') === true, 'complete original text is observed');
  const completed = await f.rpc('team.messages.page', {}) as MessagePage;
  const rows = completed.value.messages.filter(row => row.source === 'lead_session');
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], { ...reply, text: 'TEST boot ready' });
  assert.notEqual(completed.value.conversation?.revision, partial.value.conversation?.revision);
  assert.ok(conversationBodyReads > 0, 'the original message path reads its derived conversation');
  const bodiesBeforeMetadata = conversationBodyReads;
  const changed = await f.rpc('team.changes.read', { cursor: product.value.cursor }) as {
    value: { sequence: number; events: unknown[]; conversation: { revision: string } } };
  assert.equal(changed.value.sequence, product.value.sequence);
  assert.deepEqual(changed.value.events, [], 'derived replies are not product writes');
  assert.equal(changed.value.conversation.revision, completed.value.conversation?.revision);
  assert.equal(conversationBodyReads, bodiesBeforeMetadata,
    'conversation metadata reads its original Runtime marker without reading derived text');
  const snapshot = await f.rpc('team.snapshot', {}) as { value: { messages: { source?: string }[] } };
  assert.equal(snapshot.value.messages.some(row => row.source === 'lead_session'), false);
  for (const secret of [f.root, f.session().sessionRef, 'PRIVATE-config-session', input.operationRef])
    assert.equal(JSON.stringify(completed).includes(secret), false);
  assert.equal(f.session().submits.length, 1);
  f.session().finish(0);
  await eventually(() => new FileRuntimeStore(f.root).fenced(f.runtimeBinding,
    tx => tx.get()?.inputs[0]?.terminal === 'succeeded'), 'original native terminal remains authoritative');
  const path = join(f.root, 'runtime-events', runtimeDigest(f.runtimeBinding) + '.conversation.json');
  const bytes = readFileSync(path), opens = f.opens();
  const stopped = await f.rpc('runtime.stop', { memberId: 'alice-id' }) as { ok: boolean };
  assert.equal(stopped.ok, true, JSON.stringify(stopped));
  const bodiesBeforeStoppedMetadata = conversationBodyReads;
  const stoppedChanges = await f.rpc('team.changes.read', {}) as {
    ok: boolean; value: { conversation: { revision: string } } };
  assert.equal(stoppedChanges.ok, true);
  assert.equal(stoppedChanges.value.conversation.revision, completed.value.conversation?.revision,
    'explicit Stop does not change the original retained text revision');
  assert.equal(conversationBodyReads, bodiesBeforeStoppedMetadata,
    'stopped metadata cannot read derived text');
  await f.restart();
  const cold = await f.rpc('team.messages.page', {}) as MessagePage;
  assert.equal(cold.ok, true);
  assert.deepEqual(cold.value.messages.filter(row => row.source === 'lead_session'), rows);
  assert.deepEqual(cold.value.conversation, completed.value.conversation);
  const bodiesBeforeColdMetadata = conversationBodyReads;
  const coldChanges = await f.rpc('team.changes.read', {}) as {
    ok: boolean; value: { conversation: { revision: string } } };
  assert.equal(coldChanges.ok, true);
  assert.equal(coldChanges.value.conversation.revision, cold.value.conversation?.revision);
  assert.equal(conversationBodyReads, bodiesBeforeColdMetadata,
    'cold metadata cannot read derived text or reinterpret the original conversation revision');
  assert.deepEqual(await f.rpc('team.execute', command, { commandId: 'TEST-original-conversation' }), original);
  assert.deepEqual(readFileSync(path), bytes, 'cold page and original-ID replay perform no derived writes');
  assert.equal(f.opens(), opens); assert.equal(f.session().submits.length, 1, 'cold reads never replay native input');
  const member = { backendId: f.runtimeBinding.backendId, teamId: f.runtimeBinding.teamId,
    memberId: f.runtimeBinding.memberId };
  const originals = [join(f.root, 'runtime-sessions', runtimeDigest(member), runtimeDigest(f.runtimeBinding) + '.json'),
    join(f.root, 'runtime-events', runtimeDigest(f.runtimeBinding) + '.json'), path]
    .map(file => ({ file, bytes: readFileSync(file) }));
  try {
    for (const original of originals) rmSync(original.file);
    for (const operation of ['team.messages.page', 'team.changes.read'])
      assert.deepEqual(await f.rpc(operation, {}), { ok: false, code: 'hold', outcome: 'unknown' },
        'original proven-ready launch cannot reinterpret deleted authority as a never-opened empty conversation');
  } finally { for (const original of originals) writeFileSync(original.file, original.bytes); }
  assert.equal(f.opens(), opens);
});

test('never-opened lead and an original no-allocation Skip retain an empty conversation without creating Runtime state', async (t) => {
  const f = await fixture(t, {
    changeProfile(value) {
      value.teams[0]!.members[0]!.role = 'lead';
    },
  });
  const capturedState: { binding?: RuntimeBinding } = {};
  const empty = async () => {
    const page = (await f.rpc('team.messages.page', {})) as {
      ok: boolean;
      value: { messages: unknown[]; conversation: { gaps: string[] } };
    };
    assert.equal(page.ok, true, JSON.stringify(page));
    assert.deepEqual(page.value.messages, []);
    assert.deepEqual(page.value.conversation.gaps, []);
    assert.equal(
      new FileRuntimeStore(f.root).fenced(f.runtimeBinding, (tx) => tx.get()),
      undefined
    );
    if (capturedState.binding)
      assert.equal(
        new FileRuntimeStore(f.root).fenced(capturedState.binding, (tx) => tx.get()),
        undefined,
        'the actual selected capture and Skip create no Runtime session'
      );
    assert.equal(f.opens(), 0);
  };
  await empty();
  assert.deepEqual(await f.rpc('team.launch.read', {}), { ok: true, value: null });
  assert.deepEqual(await f.rpc('team.launch.configuration.read', {}), { ok: true, value: null });
  const roster = (await f.rpc('team.roster.read', {})) as {
    ok: boolean;
    value: TeamRosterConfiguration;
  };
  assert.equal(roster.ok, true, JSON.stringify(roster));
  const rosterCommandId = 'TEST-unallocated-conversation-roster';
  const saved = (await f.rpc(
    'team.roster.replace',
    {
      expectedRevision: roster.value.revision,
      members: [],
      savedSettings: { cwd: f.root },
    },
    { commandId: rosterCommandId }
  )) as { ok: boolean };
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const lock = join(f.root, 'teams/test-runtime-host/.host-owner/authority.lock');
  const releasedMembers = new Set<string>();
  const assertMemberReleased = RuntimeOwner.prototype.assertMemberReleased;
  t.mock.method(RuntimeOwner.prototype, 'assertMemberReleased', function (
    this: RuntimeOwner, binding: RuntimeBinding
  ) {
    if (binding.teamId === f.runtimeBinding.teamId) {
      assert.equal(fs.existsSync(lock), false,
        'initial capture checks every original Runtime outside the Team write fence');
      releasedMembers.add(binding.memberId);
    }
    return assertMemberReleased.call(this, binding);
  });
  const captured = (await f.rpc(
    'team.launch.capture',
    { rosterCommandId },
    { commandId: 'TEST-unallocated-conversation-capture' }
  )) as {
    ok: boolean;
    value: {
      launch: {
        launchId: string;
        rosterRevision: string;
        members: { memberId: string; binding: RuntimeBinding | null }[];
      };
    };
  };
  assert.equal(captured.ok, true, JSON.stringify(captured));
  assert.deepEqual([...releasedMembers].sort(), f.selected.teams[0]!.members
    .filter(member => member.delivery !== undefined).map(member => member.memberId).sort(),
  'saving an unallocated roster cannot discard the release proof for any original member');
  const lead = captured.value.launch.members.find((member) => member.memberId === 'alice-id');
  assert.ok(lead?.binding, 'Skip selects the actual never-started captured lead');
  capturedState.binding = lead.binding;
  assert.equal(capturedState.binding.runId, captured.value.launch.launchId);
  await empty();
  const launch = (await f.rpc('team.launch.read', {})) as {
    ok: boolean;
    value: { launchId: string; rosterRevision: string };
  };
  assert.equal(launch.ok, true, JSON.stringify(launch));
  assert.equal(launch.value.launchId, captured.value.launch.launchId);
  assert.equal(launch.value.rosterRevision, captured.value.launch.rosterRevision);
  const skip = {
    launchId: launch.value.launchId,
    rosterRevision: launch.value.rosterRevision,
    memberId: 'alice-id',
    expectedGeneration: capturedState.binding.generation,
    action: 'skip',
  };
  for (const operation of ['prepare', 'execute']) {
    const selected = (await f.rpc('team.member.action.' + operation, skip, {
      commandId: 'TEST-unallocated-conversation-skip',
    })) as { ok: boolean };
    assert.equal(selected.ok, true, JSON.stringify(selected));
  }
  await empty();
  const skipped = async () => {
    const current = await f.rpc('team.launch.read', {}) as {
      ok: boolean; value: { members: { memberId: string; attempt: { status: string } }[] };
    };
    assert.equal(current.ok, true, JSON.stringify(current));
    assert.equal(current.value.members.find(member => member.memberId === 'alice-id')?.attempt.status, 'skipped');
    const record = JSON.parse(readFileSync(join(f.root, 'teams/test-runtime-host/.host-owner/launches',
      runtimeDigest(captured.value.launch.launchId) + '.json'), 'utf8')) as TeamLaunchRecord;
    const action = record.memberActions?.find(row => row.input.commandId === 'TEST-unallocated-conversation-skip');
    assert.equal(action?.phase, 'selected');
    assert.equal(action?.noAllocation, true);
    assert.equal(record.definition.members.find(member => member.memberId === 'alice-id')?.skipped, true);
  };
  await skipped();
  await f.restart();
  await empty();
  await skipped();
});

test('first saved capture accepts only exact released initial deliveries before its real registration', async (t) => {
  const f = await fixture(t, {
    changeProfile(value) {
      value.teams[0]!.members = [{ ...value.teams[0]!.members[0]!, role: 'lead' }];
      value.teams[0]!.savedSettings = { cwd: value.owner.storageRoot };
    },
  });
  const roster = z.object({ ok: z.literal(true), value: z.object({ revision: z.string() }).passthrough() })
    .parse(await f.rpc('team.roster.read', {}));
  const rosterCommandId = 'TEST-exact-initial-release-roster';
  z.object({ ok: z.literal(true) }).passthrough().parse(await f.rpc('team.roster.replace', {
    expectedRevision: roster.value.revision, members: [], savedSettings: { cwd: f.root },
  }, { commandId: rosterCommandId }));
  const definition = f.selected.teams[0]!;
  const store = new TeamOwnerStore(f.root, definition.binding.teamName, { createNamespace: false });
  const statePath = join(store.directory, 'state.json');
  const released = new Map<string, RuntimeBinding>();
  const assertMemberReleased = RuntimeOwner.prototype.assertMemberReleased;
  t.mock.method(RuntimeOwner.prototype, 'assertMemberReleased', function (
    this: RuntimeOwner, binding: RuntimeBinding
  ) {
    const result = assertMemberReleased.call(this, binding);
    if (binding.teamId === f.runtimeBinding.teamId && binding.runId === f.runtimeBinding.runId)
      released.set(runtimeDigest(binding), structuredClone(binding));
    return result;
  });
  let checked = 0;
  let guardFailure: unknown;
  const assertRosterReleased = RuntimeTeamCaptures.prototype.assertRosterReleased;
  t.mock.method(RuntimeTeamCaptures.prototype, 'assertRosterReleased', function (
    this: RuntimeTeamCaptures, input: Parameters<typeof assertRosterReleased>[0]
  ) {
    try {
    const prepared = [...input.retainedLaunches.values()].find(row =>
      row.team.definition.binding.teamId === f.runtimeBinding.teamId &&
      row.team.launchId !== undefined && row.team.launchId !== f.runtimeBinding.runId);
    if (checked || input.teamId !== f.runtimeBinding.teamId || input.isCaptured || !prepared)
      return assertRosterReleased.call(this, input);
    const member = input.members.find(row => row.memberId === f.runtimeBinding.memberId);
    assert.ok(member?.delivery);
    const delivery = member.delivery;
    assert.deepEqual(normalizeBinding(delivery), f.runtimeBinding);
    assert.equal(store.read<OwnerState>('state.json')?.runtimeCaptures?.length ?? 0, 0,
      'this is the actual prepared first Launch before Team registration');
    const launchPath = join(store.directory, 'launches', runtimeDigest(prepared.team.launchId) + '.json');
    const stateBytes = readFileSync(statePath), launchBytes = readFileSync(launchPath);
    assertRosterReleased.call(this, input);
    checked++;
    for (const field of ['backendId', 'teamId', 'teamName', 'runId', 'generation', 'memberId'] as const) {
      const changed = { ...delivery, [field]: `TEST-foreign-${field}` };
      assert.throws(() => assertRosterReleased.call(this, {
        ...input,
        members: input.members.map(row => row === member ? { ...member, delivery: changed } : row),
      }), { code: 'hold' }, `a released original cannot authorize a different ${field}`);
    }
    assert.throws(() => assertRosterReleased.call(this, {
      ...input,
      members: input.members.map(row => row === member
        ? { ...member, memberId: 'TEST-foreign-member', delivery: { ...delivery, memberId: 'TEST-foreign-member' } }
        : row),
    }), { code: 'hold' }, 'a different member cannot borrow the original delivery release');
    assert.deepEqual(readFileSync(statePath), stateBytes);
    assert.deepEqual(readFileSync(launchPath), launchBytes);
    } catch (error) { guardFailure = error; throw error; }
  });
  const commandId = 'TEST-exact-initial-release-capture';
  const reply = await f.rpc('team.launch.capture', { rosterCommandId }, { commandId });
  if (guardFailure) throw guardFailure;
  assert.equal((reply as { ok: boolean }).ok, true, JSON.stringify(reply));
  const captured = z.object({ ok: z.literal(true), value: z.object({ launch: z.object({
    launchId: z.string(), rosterRevision: z.string(),
  }).passthrough() }).passthrough() }).parse(reply);
  assert.equal(checked, 1, 'the actual capture crossed the prepared-but-unregistered boundary');
  assert.deepEqual([...released.values()].sort((a, b) => a.memberId.localeCompare(b.memberId)),
    definition.members.filter(member => member.delivery !== undefined)
      .map(member => normalizeBinding(member.delivery!)).sort((a, b) => a.memberId.localeCompare(b.memberId)));
  assert.notEqual(captured.value.launch.launchId, f.runtimeBinding.runId);
  const registrations = store.read<OwnerState>('state.json')!.runtimeCaptures!;
  assert.equal(registrations.length, 1);
  assert.equal(registrations[0]!.commandId, commandId);
  assert.equal(registrations[0]!.launchId, captured.value.launch.launchId);
  for (const binding of released.values())
    assert.equal(new FileRuntimeStore(f.root).fenced(binding, tx => tx.get()), undefined);
  assert.equal(f.opens(), 0);
  assert.deepEqual(f.contexts, []);
});

test('first saved capture still refuses an actually attached original initial Runtime', async (t) => {
  const f = await fixture(t, {
    changeProfile(value) {
      value.teams[0]!.members = [{ ...value.teams[0]!.members[0]!, role: 'lead' }];
      value.teams[0]!.savedSettings = { cwd: value.owner.storageRoot };
    },
  });
  const roster = z.object({ ok: z.literal(true), value: z.object({ revision: z.string() }).passthrough() })
    .parse(await f.rpc('team.roster.read', {}));
  const rosterCommandId = 'TEST-attached-initial-release-roster';
  z.object({ ok: z.literal(true) }).passthrough().parse(await f.rpc('team.roster.replace', {
    expectedRevision: roster.value.revision, members: [], savedSettings: { cwd: f.root },
  }, { commandId: rosterCommandId }));
  const opened = await f.rpc('runtime.open', { memberId: f.runtimeBinding.memberId });
  assert.equal((opened as { ok: boolean }).ok, true, JSON.stringify(opened));
  z.object({ ok: z.literal(true), value: z.object({ phase: z.literal('allocated'), attached: z.literal(true) }).passthrough() })
    .parse(opened);
  const store = new TeamOwnerStore(f.root, f.selected.teams[0]!.binding.teamName, { createNamespace: false });
  const statePath = join(store.directory, 'state.json'), stateBytes = readFileSync(statePath);
  const launchNames = fs.readdirSync(join(store.directory, 'launches')).sort();
  const opens = f.opens();
  assert.equal(opens, 1);
  assert.deepEqual(await f.rpc('team.launch.capture', { rosterCommandId }, {
    commandId: 'TEST-attached-initial-release-capture',
  }), { ok: false, code: 'hold', outcome: 'unknown', reason: 'runtime-owner' });
  assert.deepEqual(readFileSync(statePath), stateBytes);
  assert.deepEqual(fs.readdirSync(join(store.directory, 'launches')).sort(), launchNames);
  z.object({ ok: z.literal(true), value: z.object({ phase: z.literal('allocated'), attached: z.literal(true) }).passthrough() })
    .parse(await f.rpc('runtime.read', { memberId: f.runtimeBinding.memberId }));
  assert.equal(f.opens(), opens);
});

test('ordinary long replies preserve 30 KiB snapshots and 300 KiB Unicode through signed fragments and cold reads', async t => {
  const f = await fixture(t, { changeProfile(value) { value.teams[0]!.members[0]!.role = 'lead'; } });
  assert.equal((await f.rpc('runtime.open', { memberId: 'alice-id' }) as { ok: boolean }).ok, true);
  await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'alice', text: 'TEST long original input' } });
  await eventually(() => f.session().submits.length === 1, 'the original controlled input is consumed');
  const input = f.session().submits[0]!, store = new FileRuntimeStore(f.root);
  const source = { sessionRef: f.session().sessionRef, inputId: input.inputId, operationRef: input.operationRef };
  const emit = async (text: string, phase: 'snapshot' | 'complete') => {
    const before = store.fenced(f.runtimeBinding, tx => tx.get()!.activitySequence!);
    f.session().emit({ ...source, kind: 'text', messageRef: 'TEST-long-original-reply', block: 0, text, phase });
    await eventually(() => store.readActivity(f.runtimeBinding)?.events.some(row =>
      row.sequence > before && row.inputId === input.inputId && row.data.kind === 'gap' && row.data.reason === 'oversized') === true,
    'original diagnostic ring retains its unchanged oversized event');
  };
  type Reply = { messageId: string; text: string; timestamp: string; source?: string; leadSessionId?: string };
  type Page = { revision: string; messages: Reply[]; nextCursor: string | null;
    conversation: { revision: string; gaps: string[] };
    messageParts?: { index: number; part: number; total: number }[] };
  const read = async () => {
    let cursor: string | undefined, first: Reply | undefined, revision: string | undefined, total = 1, pages = 0;
    const parts = new Map<number, string>(), visited = new Set<string>();
    do {
      const result = await f.rpc('team.messages.page', { limit: 1, ...(cursor ? { cursor } : {}) }) as { ok: boolean; value: Page };
      assert.equal(result.ok, true, JSON.stringify(result));
      const page = result.value; pages++;
      assert.ok(Buffer.byteLength(JSON.stringify(page)) <= 384 * 1024);
      assert.deepEqual(page.conversation.gaps, [], 'activity-only size gaps cannot taint fully retained conversation');
      if (revision) assert.equal(page.revision, revision); else revision = page.revision;
      for (const [index, row] of page.messages.entries()) {
        if (row.source !== 'lead_session') continue;
        if (!first) first = row;
        assert.equal(row.messageId, first.messageId); assert.equal(row.timestamp, first.timestamp);
        assert.equal(row.source, first.source); assert.equal(row.leadSessionId, first.leadSessionId);
        const part = page.messageParts?.[index]; total = part?.total ?? 1;
        assert.equal(parts.has(part?.part ?? 0), false);
        parts.set(part?.part ?? 0, row.text);
      }
      cursor = page.nextCursor ?? undefined;
      if (cursor) { assert.equal(visited.has(cursor), false); visited.add(cursor); }
      assert.ok(pages < 128, 'original finite continuation budget');
    } while (cursor);
    assert.ok(first, 'ordinary long paired text must reach the original signed page');
    assert.equal(parts.size, total);
    return { ...first, text: [...parts].sort(([a], [b]) => a - b).map(([, text]) => text).join(''), pages };
  };
  const partialText = '漢"\\\n'.repeat(5 * 1024);
  assert.equal(Buffer.byteLength(partialText), 30 * 1024);
  await emit(partialText, 'snapshot');
  const partial = await read(); assert.equal(partial.text, partialText);
  await emit(partialText + ' complete', 'complete');
  const complete = await read();
  assert.equal(complete.text, partialText + ' complete');
  assert.equal(complete.messageId, partial.messageId); assert.equal(complete.timestamp, partial.timestamp);
  const largeText = '漢"\\\n'.repeat(50 * 1024);
  assert.equal(Buffer.byteLength(largeText), 300 * 1024);
  await emit(largeText, 'complete');
  const large = await read();
  assert.equal(large.text, largeText); assert.ok(large.pages > 1);
  assert.equal(large.messageId, partial.messageId); assert.equal(large.timestamp, partial.timestamp);
  assert.ok(Buffer.byteLength(JSON.stringify(store.readActivity(f.runtimeBinding), null, 2)) <= 1024 * 1024);
  f.session().finish(0);
  await eventually(() => store.fenced(f.runtimeBinding, tx => tx.get()?.inputs[0]?.terminal === 'succeeded'), 'original terminal settled');
  const path = join(f.root, 'runtime-events', runtimeDigest(f.runtimeBinding) + '.conversation.json');
  const bytes = readFileSync(path), opens = f.opens();
  await f.restart();
  assert.deepEqual(await read(), large);
  assert.deepEqual(readFileSync(path), bytes);
  assert.equal(f.opens(), opens); assert.equal(f.session().submits.length, 1);
});
test('task recovery never returns a prior receipt for a changed command with unavailable attachments', async t => {
  const f = await fixture(t);
  const original = { operation: 'task.create', payload: { subject: 'TEST exact retained command' } };
  const created = await f.rpc('team.execute', original, { commandId: 'TEST-retained-create' }) as { ok: boolean; value: CommandReceipt };
  assert.equal(created.ok, true); assert.equal(created.value.phase, 'completed');
  assert.deepEqual(await f.rpc('team.execute', original, { commandId: 'TEST-retained-create' }), created);
  const taskId = created.value.effects.taskId;
  const comment = { operation: 'task.comment', payload: { taskId, text: 'TEST original comment' } };
  const commented = await f.rpc('team.execute', comment, { commandId: 'TEST-retained-comment' }) as { ok: boolean; value: CommandReceipt };
  assert.equal(commented.ok, true); assert.equal(commented.value.phase, 'completed');
  const before = await f.rpc('team.task.get', { taskId });
  const attachment = { artifactId: 'TEST-unavailable-artifact', mimeType: 'text/plain', byteLength: 1, digest: 'd'.repeat(64) };
  for (const commandId of ['TEST-retained-create', 'TEST-retained-comment']) {
    const changed = await f.rpc('team.execute', { operation: 'task.comment',
      payload: { taskId, text: 'TEST changed request must never borrow success', attachments: [attachment] } }, { commandId });
    assert.deepEqual(changed, { ok: false, code: 'conflict', outcome: 'rejected' });
    assert.deepEqual(await f.rpc('team.task.get', { taskId }), before);
  }
  assert.deepEqual(await f.rpc('team.execute', original, { commandId: 'TEST-retained-create' }), created);
  assert.deepEqual(await f.rpc('team.execute', comment, { commandId: 'TEST-retained-comment' }), commented);
  assert.equal(f.opens(), 0); assert.equal(f.contexts.length, 0, 'recovery cannot allocate a provider');
  const tasks = await f.rpc('team.tasks.list', {}) as { ok: boolean; value: unknown[] };
  assert.equal(tasks.ok, true); assert.equal(tasks.value.length, 1);
});

test('mixed Host boots V2 Session SPI profile without invoking V1 management registration', async (t) => {
  const settleLaunch = observeLaunchPreparations(t);
  const f = await fixture(t, {
    changeProfile(selected) {
      const original = selected.runtime!.members[0]!;
      const root = selected.owner.storageRoot;
      const v2Root = join(root, 'TEST-v2');
      // Stage1 requires a roster delivery and principal grant even for an
      // unstarted V2 member in a mixed team. Preserve the V1/Claude member.
      const team = selected.teams[0]!;
      const bob = team.members.find(member => member.memberId === 'bob-id')!;
      bob.delivery = { ...team.binding, runId: team.scope.runId,
        memberId: 'bob-id', generation: '1' };
      team.grants.push({ principalId: 'TEST-v2-principal', memberName: 'bob',
        permissions: ['read', 'task.write', 'message.write'] });
      selected.runtime!.members.push({
        provider: 'opencode',
        nativeGeneration: 'v2',
        protocolRevision: '2.0.21',
        teamId: original.teamId,
        memberId: 'bob-id',
        principalId: 'TEST-v2-principal',
        sessionId: 'TEST-v2-host-session',
        nativeSessionId: 'ses_TESTv2owned',
        generation: 1,
        configRevision: 'TEST-v2-captured',
        cwd: root,
        model: 'TEST-v2-native-model',
        accountBinding: 'TEST-v2-account',
        executable: { path: join(v2Root, 'TEST-native'), sha256: 'd'.repeat(64) },
        environment: {
          HOME: join(v2Root, 'home'),
          XDG_CONFIG_HOME: join(v2Root, 'config'),
          XDG_DATA_HOME: join(v2Root, 'data'),
          XDG_CACHE_HOME: join(v2Root, 'cache'),
        },
        endpoint: 'http://127.0.0.1:19181',
        nativeOptions: { providerId: 'TEST-v2-provider', agent: 'build' },
        limits: { ...original.limits, inputBytes: 8192 },
      });
    },
  });
  const launch = await f.rpc('team.launch.read', {}) as { ok: boolean };
  assert.equal(launch.ok, true);
  assert.equal(f.opens(), 0, 'V2 bootstrap cannot allocate a V1 client or native provider');
  const opened = await f.rpc('runtime.open', { memberId: 'alice-id' }) as { ok: boolean };
  assert.equal(opened.ok, true, 'unrelated Claude runtime remains operable');
  assert.equal(f.opens(), 1, 'only the explicitly opened Claude TEST provider is allocated');
  const unprepared = await f.rpc('runtime.open', { memberId: 'bob-id', expectedGeneration: '1' }) as { ok: boolean };
  assert.equal(unprepared.ok, false, 'old external V2 capture cannot invent a retained allocation proof');
  assert.equal(f.opens(), 1, 'missing original preparation refuses before the OpenCode provider factory');

  const originalCommand = 'TEST-original-native-open';
  let readinessConfiguration: string | undefined;
  const readiness = observeOriginalReadiness(t, () => readinessConfiguration);
  // Match ordinary Desktop member limits in buildHostProfile, distinct from management probes.
  const memberTimeoutMs = 300_000;
  const initial = await fixture(t, { independentProviders: true, async changeProfile(selected) {
    const member = structuredClone(f.selected.runtime!.members[1]!);
    assert.equal(member.provider, 'opencode'); if (member.provider !== 'opencode') assert.fail();
    const root = selected.owner.storageRoot, team = selected.teams[0]!;
    const platform = process.platform, arch = process.arch;
    if ((platform !== 'linux' && platform !== 'darwin' && platform !== 'win32') ||
        (arch !== 'x64' && arch !== 'arm64')) assert.fail();
    member.cwd = root; member.protocolRevision = '2.1.4';
    // Protected source preparation uses this member's positive-case budget, distinct from probe defaults.
    member.limits = { ...member.limits, timeoutMs: memberTimeoutMs };
    member.environment = { HOME: join(root, 'home'), XDG_CONFIG_HOME: join(root, 'config'),
      XDG_DATA_HOME: join(root, 'data'), XDG_CACHE_HOME: join(root, 'cache') };
    for (const directory of Object.values(member.environment)) mkdirSync(directory);
    member.embedded = { directory: join(root, 'engine'), manifestSha256: 'e'.repeat(64),
      version: '2.1.4', platform, arch, externalDirectory: 'deny' };
    writeFileSync(join(root, 'opencode.json'), JSON.stringify({ provider: { 'TEST-v2-provider': {
      npm: '@ai-sdk/openai-compatible', options: { apiKey: 'TEST-key', baseURL: 'http://127.0.0.1:9/v1' },
      models: { 'TEST-v2-native-model': { name: 'TEST exact original model' } },
    } } }), { mode: 0o600 });
    member.embedded.configurationSource = await fixtureOpenCodeConfigurationSource(selected, member);
    team.members.find(row => row.memberId === member.memberId)!.delivery = {
      ...team.binding, runId: team.scope.runId, memberId: member.memberId, generation: '1' };
    team.grants.push({ principalId: member.principalId, memberName: 'bob',
      permissions: ['read', 'task.write', 'message.write'] });
    selected.runtime!.members.push(member);
    selected.runtime!.initialModelAdmissions = [await captureInitialRuntimeModelAdmission(selected, {
      method: 'runtime.open', teamId: member.teamId, commandId: originalCommand,
      payload: { memberId: member.memberId },
    })];
    readinessConfiguration = runtimeDigest(runtimeMemberProfileSchema.parse(member));
  } });
  const target = { memberId: 'bob-id' }, command = { commandId: originalCommand };
  await prepareInitialLaunch(initial);
  const first = await initial.rpc('team.launch.read', {}) as { value: { launchId: string; rosterRevision: string } };
  // Structurally valid, explicitly untrusted Main input must reach the original owner/selection check.
  const foreignMain = localModelReadinessPreparationSchema.parse({ remainingMs: 1000, origin: {
    schemaVersion: 1, kind: 'team', ownerDigest: 'f'.repeat(64), contextId: initial.binding.handleId,
    commandId: originalCommand, selectionDigest: 'f'.repeat(64),
    workspaces: [{ path: initial.root, project: { selectedPath: null, invalid: true,
      selectorFailure: 'project-required', providers: [],
      sources: ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc']
        .map(name => ({ root: initial.root, path: join(initial.root, name), present: false, digest: 'f'.repeat(64) })) },
      global: { notConsulted: 'project-precedence' } }], approval: { notConsulted: 'no-private-target' },
  } });
  for (const [method, payload, envelope] of [
    ['runtime.open', target, { commandId: 'TEST-another-open' }],
    ['runtime.open', { ...target, expectedGeneration: 'foreign' }, command],
    ['runtime.open', { ...target, model: 'TEST-foreign-model' }, command],
    ['runtime.open', { ...target, cwd: '/TEST/foreign-workspace' }, command],
    ['team.launch.start', { launchId: first.value.launchId, rosterRevision: first.value.rosterRevision }, command],
    ['runtime.open', { ...target, expectedGeneration: '1' }, { ...command, localModelReadinessOrigin: foreignMain }],
  ] as const) {
    assert.equal((await initial.rpc(method, payload, envelope) as { ok: boolean }).ok, false,
      'a different action or supplied Main origin cannot borrow the initial private source');
    assert.equal(initial.opens(), 0);
  }
  const configPath = join(initial.root, 'opencode.json'), originalConfig = readFileSync(configPath, 'utf8');
  writeFileSync(configPath, originalConfig.replace('TEST-key', 'TEST-changed-key'));
  assert.equal((await initial.rpc('runtime.open', target, command) as { ok: boolean }).ok, false,
    'changed original native configuration cannot allocate');
  assert.equal(initial.opens(), 0);
  writeFileSync(configPath, originalConfig);
  const admitted = await initial.rpc('runtime.open', target, command) as { ok: boolean };
  assert.equal(admitted.ok, true, JSON.stringify(admitted));
  assert.equal(initial.opens(), 1, 'only the original captured Open invokes its controlled native provider: ' +
    JSON.stringify({ response: admitted, readiness: readiness() }));
  const launchStore = new TeamOwnerStore(initial.root, initial.selected.teams[0]!.binding.teamName);
  const launchPath = 'launches/' + runtimeDigest(first.value.launchId) + '.json';
  const retained = launchStore.read<TeamLaunchRecord>(launchPath)!;
  const consumer = retained.readiness!.consumers.find(row => row.memberId === target.memberId)!;
  assert.equal(consumer.disposition, 'consumed'); assert.equal(consumer.initialProfile?.commandId, originalCommand);
  assert.equal(consumer.cutoff, undefined); assert.equal(consumer.groupCommandId, undefined);
  assert.deepEqual(retained.readiness!.groups, [], 'ordinary initial provenance is not a fabricated successful probe');
  const attempt = retained.members.find(row => row.memberId === target.memberId)!.attempts[0]!;
  assert.equal(attempt.deadlineMs - attempt.startedAtMs, memberTimeoutMs, 'the sole clock is the original business claim');
  assert.equal((await initial.rpc('runtime.open', target, command) as { ok: boolean }).ok, true);
  assert.equal(initial.opens(), 1, 'same original Open does not allocate twice');
  const firstMessage = await initial.rpc('team.execute', {
    operation: 'message.send', payload: { to: 'bob', text: 'TEST initial native input' },
  }, { commandId: 'TEST-initial-message' }) as { ok: boolean; value: CommandReceipt };
  assert.equal(firstMessage.ok, true); assert.equal(firstMessage.value.phase, 'completed');
  await eventually(() => initial.session().submits.length === 1,
    'the original OpenCode input must dispatch under the Runtime fence');
  assert.equal(initial.session().submits[0]!.inputId, firstMessage.value.effects.deliveryId);
  assert.equal(initial.session().submits[0]!.content, 'TEST initial native input');
  initial.session().finish(0);
  await eventually(() => new FileRuntimeStore(initial.root).fenced(initial.contexts[0]!.endpoint.binding,
    tx => tx.get()?.inputs[0]?.phase === 'terminal'), 'the original OpenCode input must settle');
  const account = initial.contexts[0]!.preparedOpenCodeAccount;
  assert.ok(account?.credential, 'the actual factory supplies its same original credential');
  const originalMemberBinding = initial.contexts[0]!.preparedOpenCodeBinding;
  assert.ok(originalMemberBinding);
  const originalSelection = originalMemberBinding.checkpointMarker();
  assert.ok(originalSelection, 'fresh allocation carries a protected selection from the actual factory');
  assert.deepEqual(originalSelection.fingerprintKdf, account.fingerprintKdf);
  const originalHeader = readFileSync(join(initial.root, '.host-fingerprint-identity.json'), 'utf8');
  const credential = account.credential, scopeDigest = account.nativeCredentialScopeDigest;
  assert.ok(scopeDigest, 'the original present credential has its native scope digest');
  const nativeCheckpoint = controlledOpenCodeCheckpoint();
  initial.session().checkpoint = () => captureOpenCodeV2EmbeddedCheckpoint({
    result: { ok: true, value: nativeCheckpoint }, credential,
    binding: originalMemberBinding,
    nativeSessionId: nativeCheckpoint.nativeSessionId, scopeDigest,
  });
  const checkpoint = await initial.rpc('runtime.checkpoint', { ...target, checkpointId: 'TEST-initial-checkpoint' }) as {
    ok: boolean; value: { status: string; reference: string } };
  assert.equal(checkpoint.ok, true); assert.equal(checkpoint.value.status, 'published');
  const originalPayload = new FileRuntimeStore(initial.root).readCheckpointPayload(checkpoint.value.reference);
  const originalOpaque = JSON.stringify(originalPayload);
  assert.deepEqual(readOpenCodeV2EmbeddedCheckpoint(originalPayload.opaque).selectionBinding, originalSelection);
  assert.equal((await initial.rpc('runtime.stop', target, { commandId: 'TEST-initial-explicit-stop' }) as { ok: boolean }).ok, true);
  const originalBinding = initial.contexts[0]!.endpoint.binding;
  assert.equal(new FileRuntimeStore(initial.root).fenced(originalBinding, tx => tx.get()?.custody), 'released');
  const stoppedLaunch = launchStore.read<TeamLaunchRecord>(launchPath)!;
  const stoppedAttempt = stoppedLaunch.members.find(row => row.memberId === target.memberId)!.attempts.at(-1)!;
  assert.equal(stoppedAttempt.reason, 'explicit-stop', 'Stop publishes its final Launch receipt before returning');
  assert.equal(stoppedAttempt.status, 'failed');
  assert.equal(stoppedAttempt.usable, false);
  const originalLaunch = JSON.stringify(stoppedLaunch);
  await initial.restart();
  assert.equal(initial.opens(), 1, 'cold reconstruction performs no initial admission or native work');
  assert.equal(JSON.stringify(launchStore.read<TeamLaunchRecord>(launchPath)), originalLaunch);
  type RestorePhase = 'prepare' | 'prepare-throw' | 'prepared' | 'prepare-reject' |
    'profile-start' | 'profile-ready' | 'profile-reject' |
    'account-start' | 'account-ready' | 'account-reject' |
    'binding-start' | 'binding-ready' | 'binding-reject' |
    'settled' | 'settlement-reject' | 'current' | 'current-throw' |
    'open' | 'opened' | 'open-throw' | 'open-reject';
  const restoreEvents: Record<string, string | number | boolean | null>[] = [];
  const observedPhases = new Set<RestorePhase>();
  const preparedDeadlines = new WeakMap<RuntimeSessionPreparation, number | null>();
  const modelProofDeadlines = new WeakMap<PreparedTeamModelIdentity, number | null>();
  let restorePreparation: { binding: RuntimeBinding; config: RuntimeSessionPreparationRequest['config'];
    deadline: number | null } | undefined;
  let modelProfile: { profileId: string; configRevision: string; deadline: number | null } | undefined;
  const observeRestore = (phase: RestorePhase, deadline: number | null, error?: unknown, confirmed?: boolean) => {
    try {
      // Deduplicate repeat guards; a successful three-stage path uses all twelve slots.
      if (restoreEvents.length >= 12 || observedPhases.has(phase)) return;
      const code = error instanceof RuntimeOwnerError || error instanceof TeamLaunchError ? error.code : null;
      const reason = error instanceof TeamLaunchError && /^[a-z-]{1,64}$/u.test(error.reason) ? error.reason : null;
      const stack = error instanceof Error ? error.stack?.slice(0, 8192).replaceAll('\\', '/') : undefined;
      const sites = stack ? [...stack.matchAll(/\/legacy-agent-host\/(dist\/[\w/.-]{1,160}\.js:\d{1,7}:\d{1,7})/gu)]
        .slice(0, 3).map(match => match[1]).join('|') || null : null;
      restoreEvents.push({ phase, at: Date.now(), deadline, code, reason, sites, confirmed: confirmed ?? null });
      observedPhases.add(phase);
    } catch { /* Observation must preserve the original result or throw. */ }
  };
  const prepareRestore = RuntimeOwner.prototype.prepareSession;
  t.mock.method(RuntimeOwner.prototype, 'prepareSession', function (
    this: RuntimeOwner, ...args: Parameters<typeof prepareRestore>
  ) {
    const input = args[0];
    let selected = false, deadline: number | null = null;
    try {
      selected = input.kind === 'restore' && input.reference === checkpoint.value.reference &&
        input.binding.memberId === target.memberId && input.binding.backendId === originalBinding.backendId &&
        input.binding.teamId === originalBinding.teamId && input.binding.runId === originalBinding.runId &&
        isDeepStrictEqual(input.sourceBinding, normalizeBinding(originalBinding));
      if (selected && typeof args[2]?.deadlineMs === 'number') deadline = args[2].deadlineMs;
    } catch { /* Selection is observation only. */ }
    if (!selected) return prepareRestore.apply(this, args);
    try { restorePreparation = { binding: structuredClone(input.binding), config: structuredClone(input.config), deadline }; }
    catch { /* Observation only. */ }
    observeRestore('prepare', deadline);
    try {
      const flight = prepareRestore.apply(this, args);
      void flight.result.then(prepared => {
        try { preparedDeadlines.set(prepared, deadline); } catch { /* Observation only. */ }
        observeRestore('prepared', deadline);
      }, error => observeRestore('prepare-reject', deadline, error));
      void flight.settlement.then(settlement => {
        try { observeRestore('settled', deadline, undefined, settlement.confirmed); }
        catch { /* Reading diagnostic settlement fields cannot reject an observer. */ }
      },
        error => observeRestore('settlement-reject', deadline, error));
      return flight;
    } catch (error) {
      observeRestore('prepare-throw', deadline, error);
      throw error;
    }
  });
  const matchesRestoreProfile = (profile: Parameters<typeof PreparedOpenCodeV2MemberBinding.prepare>[0]['profile']) =>
    restorePreparation && profile.provider === 'opencode' && profile.nativeGeneration === 'v2' &&
    profile.teamId === restorePreparation.binding.teamId && profile.memberId === restorePreparation.binding.memberId &&
    profile.sessionId === restorePreparation.config.sessionId && profile.generation === restorePreparation.config.generation &&
    profile.configRevision === restorePreparation.config.configRevision;
  const prepareModelIdentity = PreparedTeamModelIdentity.prepare;
  t.mock.method(PreparedTeamModelIdentity, 'prepare', function (
    this: typeof PreparedTeamModelIdentity, ...args: Parameters<typeof prepareModelIdentity>
  ) {
    let selected = false, deadline: number | null = null;
    try {
      const input = args[0];
      selected = Boolean(restorePreparation && this === PreparedTeamModelIdentity &&
        input.purpose === 'team-model-profile-v2' && input.profiles.length === 1 && matchesRestoreProfile(input.profiles[0]!) &&
        input.identity.value.ownerId === initial.selected.owner.ownerId && input.identity.value.profileId === initial.selected.owner.profileId);
      if (selected) deadline = restorePreparation!.deadline;
    } catch { /* Observation only. */ }
    if (!selected) return prepareModelIdentity.apply(this, args);
    observeRestore('profile-start', deadline);
    try {
      const result = prepareModelIdentity.apply(this, args);
      void result.then(proof => {
        try { modelProofDeadlines.set(proof, deadline); } catch { /* Observation only. */ }
      }, error => observeRestore('profile-reject', deadline, error));
      return result;
    } catch (error) { observeRestore('profile-reject', deadline, error); throw error; }
  });
  const modelIdentityToken = PreparedTeamModelIdentity.prototype.token;
  t.mock.method(PreparedTeamModelIdentity.prototype, 'token', function (
    this: PreparedTeamModelIdentity, ...args: Parameters<typeof modelIdentityToken>
  ) {
    const deadline = modelProofDeadlines.get(this);
    if (deadline === undefined || args[0] !== 'team-probe-') return modelIdentityToken.apply(this, args);
    try {
      const value = modelIdentityToken.apply(this, args);
      // The actual producer assigns this returned token to both management profile coordinates.
      try { modelProfile = { profileId: value, configRevision: value, deadline }; }
      catch { /* Observation only. */ }
      observeRestore('profile-ready', deadline);
      return value;
    } catch (error) { observeRestore('profile-reject', deadline, error); throw error; }
  });
  const prepareAccount = PreparedOpenCodeAccount.fresh;
  t.mock.method(PreparedOpenCodeAccount, 'fresh', function (
    this: typeof PreparedOpenCodeAccount, ...args: Parameters<typeof prepareAccount>
  ) {
    let selected = false, deadline: number | null = null;
    try {
      selected = Boolean(modelProfile && args[0].profileId === modelProfile.profileId &&
        args[0].configRevision === modelProfile.configRevision && args[2].target.profileId === modelProfile.profileId &&
        args[2].target.configRevision === modelProfile.configRevision);
      if (selected) deadline = modelProfile!.deadline;
    } catch { /* Observation only. */ }
    if (!selected) return prepareAccount.apply(this, args);
    observeRestore('account-start', deadline);
    try {
      const result = prepareAccount.apply(this, args);
      void result.then(() => observeRestore('account-ready', deadline),
        error => observeRestore('account-reject', deadline, error));
      return result;
    } catch (error) { observeRestore('account-reject', deadline, error); throw error; }
  });
  const prepareMemberBinding = PreparedOpenCodeV2MemberBinding.prepare;
  t.mock.method(PreparedOpenCodeV2MemberBinding, 'prepare', function (
    this: typeof PreparedOpenCodeV2MemberBinding, ...args: Parameters<typeof prepareMemberBinding>
  ) {
    let selected = false, deadline: number | null = null;
    try {
      const input = args[0];
      selected = Boolean(restorePreparation && matchesRestoreProfile(input.profile) &&
        isDeepStrictEqual(input.binding, restorePreparation.binding) && input.request.checkpointRef === checkpoint.value.reference &&
        input.request.sessionId === restorePreparation.config.sessionId && input.request.generation === restorePreparation.config.generation &&
        input.request.configRevision === restorePreparation.config.configRevision);
      if (selected) deadline = restorePreparation!.deadline;
    } catch { /* Observation only. */ }
    if (!selected) return prepareMemberBinding.apply(this, args);
    observeRestore('binding-start', deadline);
    try {
      const result = prepareMemberBinding.apply(this, args);
      void result.then(() => observeRestore('binding-ready', deadline),
        error => observeRestore('binding-reject', deadline, error));
      return result;
    } catch (error) { observeRestore('binding-reject', deadline, error); throw error; }
  });
  const assertPrepared = RuntimeSessionPreparation.prototype.assertCurrent;
  t.mock.method(RuntimeSessionPreparation.prototype, 'assertCurrent', function (
    this: RuntimeSessionPreparation, ...args: Parameters<typeof assertPrepared>
  ) {
    const deadline = preparedDeadlines.get(this);
    if (deadline === undefined) return assertPrepared.apply(this, args);
    try {
      const result = assertPrepared.apply(this, args);
      observeRestore('current', deadline);
      return result;
    } catch (error) {
      observeRestore('current-throw', deadline, error);
      throw error;
    }
  });
  const openRestore = RuntimeSessionPreparation.prototype.open;
  t.mock.method(RuntimeSessionPreparation.prototype, 'open', function (
    this: RuntimeSessionPreparation, ...args: Parameters<typeof openRestore>
  ) {
    const deadline = preparedDeadlines.get(this);
    if (deadline === undefined) return openRestore.apply(this, args);
    observeRestore('open', deadline);
    try {
      const result = openRestore.apply(this, args);
      void result.then(() => observeRestore('opened', deadline),
        error => observeRestore('open-reject', deadline, error));
      return result;
    } catch (error) {
      observeRestore('open-throw', deadline, error);
      throw error;
    }
  });
  const resumed = await initial.rpc('runtime.restore', { ...target, expectedGeneration: originalBinding.generation,
    reference: checkpoint.value.reference }, { commandId: 'TEST-original-checkpoint-restore' }) as { ok: boolean; value: { generation: string } };
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  await settleLaunch();
  const restoreAttempt = launchStore.read<TeamLaunchRecord>(launchPath)?.members
    .find(row => row.memberId === target.memberId)?.attempts.at(-1);
  assert.equal(initial.opens(), 2, 'the existing validated checkpoint continuation needs no fresh model preparation: ' +
    JSON.stringify({ observedAt: Date.now(), readiness: readiness(), restoreEvents, attempt: restoreAttempt && {
      status: restoreAttempt.status, reason: restoreAttempt.reason,
      claimed: restoreAttempt.claimed, noAllocation: restoreAttempt.noAllocation,
      startedAt: restoreAttempt.startedAtMs, deadline: restoreAttempt.deadlineMs,
    } }));
  const restoredContext = initial.contexts[1]!;
  assert.notEqual(restoredContext.request.generation, initial.contexts[0]!.request.generation);
  assert.deepEqual(restoredContext.preparedOpenCodeAccount?.fingerprintKdf, account.fingerprintKdf);
  assert.deepEqual(restoredContext.preparedOpenCodeBinding?.checkpointMarker(), originalSelection);
  assert.equal(readFileSync(join(initial.root, '.host-fingerprint-identity.json'), 'utf8'), originalHeader);
  assert.equal(JSON.stringify(new FileRuntimeStore(initial.root).readCheckpointPayload(checkpoint.value.reference)), originalOpaque);
  assert.equal([...new FileManagementCommandStore(initial.root).list()].length, 0,
    'neither ordinary initial allocation nor checkpoint continuation creates a model probe');
  assert.equal((await initial.rpc('runtime.stop', { ...target, expectedGeneration: resumed.value.generation }) as { ok: boolean }).ok, true);
  const restoredLaunch = JSON.stringify(launchStore.read<TeamLaunchRecord>(launchPath));
  await initial.restart();
  assert.equal(initial.opens(), 2, 'a selected cold entry retains source provenance without minting initial admission');
  assert.equal(JSON.stringify(launchStore.read<TeamLaunchRecord>(launchPath)), restoredLaunch);
});

const defaultFreshAuthorityCases: readonly (DefaultFreshAuthorityFault | undefined)[] = [
  undefined, 'admin permission', 'grant revision', 'lifecycle', 'member removal',
  ...(process.platform === 'win32' ? [] : ['namespace'] as const),
];
for (const fault of defaultFreshAuthorityCases)
test('default fresh OpenCode launch retains every provider and allocation observation under one Team fence' +
  (fault === undefined ? '' : ' after ' + fault), async t => {
  const settleLaunch = observeLaunchPreparations(t);
  const commandId = 'TEST-default-fresh-authority';
  let checked = false, failure: unknown;
  const originalOpen = RuntimeSessionPreparation.prototype.open;
  const openings: ReturnType<RuntimeSessionPreparation['open']>[] = [];
  const observeOpen = t.mock.method(RuntimeSessionPreparation.prototype, 'open', function (
    this: RuntimeSessionPreparation, ...args: Parameters<RuntimeSessionPreparation['open']>
  ) {
    const pending = originalOpen.apply(this, args);
    openings.push(pending);
    void pending.catch(() => {}); // Observe rejection without replacing the original Promise.
    return pending;
  });
  t.after(() => observeOpen.mock.restore());
  const f = await fixture(t, { independentProviders: true, async changeProfile(selected) {
    const original = selected.runtime!.members[0]!, root = selected.owner.storageRoot;
    const team = selected.teams[0]!;
    team.members = team.members.slice(0, 1); team.members[0]!.role = 'lead';
    const platform = process.platform, arch = process.arch;
    if ((platform !== 'linux' && platform !== 'darwin' && platform !== 'win32') ||
        (arch !== 'x64' && arch !== 'arm64')) assert.fail();
    const environment = { HOME: join(root, 'home'), XDG_CONFIG_HOME: join(root, 'config'),
      XDG_DATA_HOME: join(root, 'data'), XDG_CACHE_HOME: join(root, 'cache') };
    for (const directory of Object.values(environment)) mkdirSync(directory);
    writeFileSync(join(root, 'opencode.json'), JSON.stringify({ provider: { 'TEST-provider': {
      npm: '@ai-sdk/openai-compatible', options: { apiKey: 'TEST-key', baseURL: 'http://127.0.0.1:9/v1' },
      models: { 'TEST-model': { name: 'TEST original model' } },
    } } }), { mode: 0o600 });
    const member: OpenCodeMemberProfile = {
      provider: 'opencode' as const, nativeGeneration: 'v2' as const, protocolRevision: '2.1.4' as const,
      teamId: original.teamId, memberId: original.memberId, principalId: original.principalId,
      sessionId: original.sessionId, generation: original.generation, configRevision: original.configRevision,
      cwd: root, model: 'TEST-model', accountBinding: 'TEST-account', executable: original.executable,
      environment, endpoint: 'http://127.0.0.1:19181', nativeOptions: { providerId: 'TEST-provider', agent: 'build' },
      limits: { ...original.limits, timeoutMs: 30000 },
      embedded: { directory: join(root, 'engine'), manifestSha256: 'e'.repeat(64), version: '2.1.4' as const,
        platform, arch, externalDirectory: 'deny' as const },
    };
    member.embedded!.configurationSource = await fixtureOpenCodeConfigurationSource(selected, member);
    selected.runtime!.members = [member];
    selected.runtime!.initialModelAdmissions = [await captureInitialRuntimeModelAdmission(selected, {
      method: 'team.launch.start', teamId: member.teamId, commandId, payload: {},
    })];
  }, onProvider(context) {
    try { checkDefaultFreshAuthority(t, context, f.root, f.selected.teams[0]!.binding.teamName, f.selected.principalId, fault); checked = true; }
    catch (error) { failure = error; throw error; }
  } });
  await prepareInitialLaunch(f);
  const launch = await f.rpc('team.launch.read', {}) as { value: { launchId: string; rosterRevision: string } };
  assert.equal((await f.rpc('team.launch.start', {
    launchId: launch.value.launchId, rosterRevision: launch.value.rosterRevision,
  }, { commandId }) as { ok: boolean }).ok, true);
  await settleLaunch();
  assert.equal(openings.length, 1, 'the accepted original launch reaches one Runtime opening');
  let openingFailure: unknown;
  try { await openings[0]; } catch (error) { openingFailure = error; }
  if (failure) throw failure;
  if (fault === undefined) {
    if (openingFailure) throw openingFailure;
  } else {
    assert.ok(openingFailure instanceof RuntimeOwnerError && openingFailure.code === 'hold',
      'the same original opening cannot heal its observed allocation-authority loss');
    const record = new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.get());
    assert.equal(record?.sealed, true); assert.equal(record?.phase, 'closed');
    assert.equal(record?.custody, 'released'); assert.equal(f.sessions[0]!.closeCalls, 1);
  }
  assert.equal(checked, true, 'the actual default fresh provider boundary is reached');
  assert.equal(f.opens(), 1, 'only the controlled original provider is opened');
  assert.equal(openings.length, 1, 'refusal never admits a replacement Runtime opening');
});


test('the actual Runtime factory preserves its bound OpenCode account after Save and rejects original profile loss',
  { timeout: 30000 }, async t => {
    const f = await openCodeInitialFixture(t, { key: 'TEST-original-key', onOpen(context) {
      const account = context.preparedOpenCodeAccount;
      assert.ok(account?.configuration, 'the real factory passes its preclaim account to the controlled native boundary');
      assert.equal(context.canAllocate(), true);
      account.assertCurrent();
      account.configuration.bindRunningSession();
    } });
    const opened = await f.rpc('runtime.open', f.target, f.command) as { ok: boolean };
    assert.equal(opened.ok, true, JSON.stringify(opened)); assert.equal(f.opens(), 1);
    const context = f.contexts[0]!, account = context.preparedOpenCodeAccount;
    assert.ok(account); assert.equal(account.isCurrent(), true);
    const path = join(f.root, 'opencode.json'), original = readFileSync(path, 'utf8');
    writeFileSync(path, original.replace('TEST-original-key', 'TEST-next-key'));
    assert.equal(account.isCurrent(), false, 'a new capture observes the changed source');
    assert.equal(account.runtimeCurrent(), true, 'the bound child retains its same private configuration');
    assert.equal(context.isCurrent(), true, 'the actual outer factory must use the bound-session guard');
    assert.equal(context.canAllocate(), true, 'the same attached Runtime remains authorized');
    assert.equal(f.opens(), 1, 'Save cannot allocate or replace the controlled native child');
    const revision = context.profile.configRevision;
    context.profile.configRevision = 'TEST-replaced-original';
    try {
      assert.equal(context.isCurrent(), false);
      assert.equal(context.canAllocate(), false, 'bound configuration cannot bypass original entry authority');
    } finally {
      context.profile.configRevision = revision;
      writeFileSync(path, original);
    }
    assert.equal(context.isCurrent(), false, 'observed original authority loss cannot heal');
  });


test('a synchronous OpenCode observation proves authority around its nested reads and cannot be healed',
  { timeout: 30000 }, async t => {
    const f = await openCodeInitialFixture(t, { key: 'TEST-original-key' });
    const opened = await f.rpc('runtime.open', f.target, f.command) as { ok: boolean };
    assert.equal(opened.ok, true, JSON.stringify(opened));
    const context = f.contexts[0]!, observe = context.observePreparedOpenCode, account = context.preparedOpenCodeAccount;
    assert.ok(observe && account);
    assert.equal(observe(() => account.runtimeCurrent()), true, 'nested source checks run inside the observation');
    const revision = context.profile.configRevision;
    try {
      assert.throws(() => observe(() => {
        context.profile.configRevision = 'TEST-replaced-original';
        return account.runtimeCurrent();
      }), 'authority lost inside the observation is proved by the check after it');
    } finally { context.profile.configRevision = revision; }
    assert.equal(context.isCurrent(), false, 'observed original authority loss cannot heal');
    assert.throws(() => observe(() => true), 'a lost member cannot start another observation');
  });

test('a synchronous OpenCode observation keeps physical profile proof reads at its boundaries',
  { timeout: 30000 }, async t => {
    const f = await openCodeInitialFixture(t, { key: 'TEST-original-key' });
    const opened = await f.rpc('runtime.open', f.target, f.command) as { ok: boolean };
    assert.equal(opened.ok, true, JSON.stringify(opened));
    const context = f.contexts[0]!, observe = context.observePreparedOpenCode, account = context.preparedOpenCodeAccount;
    assert.ok(observe && account);
    const reads = t.mock.method(PreparedRuntimeProfileIdentity, 'readMemberPairs');
    const inspect = (count: number) => {
      const before = reads.mock.callCount();
      assert.equal(observe(() => {
        for (let index = 0; index < count; index++) {
          if (!account.runtimeCurrent()) return false;
        }
        return true;
      }), true);
      return reads.mock.callCount() - before;
    };
    const single = inspect(1), repeated = inspect(3);
    assert.ok(single > 0, 'the actual material proofs are still checked for every observation');
    assert.equal(repeated, single, 'nested private source reads do not repeat the profile observation');
    assert.equal(inspect(1), single, 'a later observation must perform its own full profile checks');
    assert.equal(context.isCurrent(), true);
    assert.equal(f.opens(), 1, 'observation never allocates a replacement provider');
    const headerPath = join(f.root, '.host-fingerprint-identity.json'), header = readFileSync(headerPath);
    fs.renameSync(headerPath, headerPath + '.TEST-retained');
    try {
      assert.throws(() => observe(() => true), 'a later observation must read physical state again');
    } finally { fs.renameSync(headerPath + '.TEST-retained', headerPath); }
    assert.deepEqual(readFileSync(headerPath), header);
    assert.equal(context.isCurrent(), false, 'restored bytes cannot revive an observed lost Header');
  });

test('one OpenCode preparation check takes the Team authority lock three times, never before its member lock',
  { timeout: 30000 }, async t => {
    // Each Team fence of one synchronous check stays a physical boundary of its own (namespace
    // identities, verification frame); only the lock acquisition and its full census are shared.
    // The Team part of the check holds the lock outside any member lock, the readiness read is one
    // Team fence of its own and the Runtime part holds the lock inside its member fence. A member
    // lock is never requested under a Team lock taken outside it.
    let fences = 0,
      measured: Record<'step' | 'member' | 'nestedStep' | 'nestedMember', ReturnType<typeof count>> | undefined;
    let memberDepth = 0, memberFences = 0;
    const teamLocks: number[] = [], inversions: string[] = [];
    const memberFenced = FileRuntimeStore.prototype.fenced;
    t.mock.method(FileRuntimeStore.prototype, 'fenced', function <T>(
      this: FileRuntimeStore, ...args: Parameters<typeof memberFenced>
    ): T {
      if (teamLocks.some(depth => depth === memberDepth)) inversions.push('member lock under a Team lock');
      memberDepth++;
      memberFences++;
      try { return memberFenced.apply(this, args) as T; } finally { memberDepth--; }
    });
    const hold = TeamOwnerStore.prototype.holdAuthority;
    t.mock.method(TeamOwnerStore.prototype, 'holdAuthority', function <T>(this: TeamOwnerStore, run: () => T): T {
      teamLocks.push(memberDepth);
      try { return hold.call(this, run) as T; } finally { teamLocks.pop(); }
    });
    const count = (check: () => void) => {
      const before = { fences, ...teamAuthorityCounters() };
      check();
      const after = teamAuthorityCounters();
      return { fences: fences - before.fences, locks: after.locks - before.locks, scans: after.scans - before.scans };
    };
    const fenced = TeamOwnerStore.prototype.fenced;
    t.mock.method(TeamOwnerStore.prototype, 'fenced', function <T>(this: TeamOwnerStore, action: () => T): T {
      fences++;
      teamLocks.push(memberDepth);
      try { return fenced.call(this, action) as T; } finally { teamLocks.pop(); }
    });
    const prepare = PreparedOpenCodeV2MemberBinding.prepare;
    t.mock.method(PreparedOpenCodeV2MemberBinding, 'prepare', function (
      this: typeof PreparedOpenCodeV2MemberBinding, ...args: Parameters<typeof prepare>
    ) {
      const { assertPreparationCurrent, assertCurrent } = args[0];
      assert.ok(assertPreparationCurrent && assertCurrent);
      // A physical step (entry, own write, closing check) keeps its full shape; a nested port's
      // call between those boundaries compares only in-process state (ownerBoundaryCheck.ts).
      measured ??= { step: count(() => withPhysicalChecks(assertPreparationCurrent)),
        member: count(() => withPhysicalChecks(assertCurrent)),
        nestedStep: count(assertPreparationCurrent), nestedMember: count(assertCurrent) };
      return prepare.apply(this, args);
    });
    const f = await openCodeInitialFixture(t, { key: 'TEST-original-key' });
    const opened = await f.rpc('runtime.open', f.target, f.command) as { ok: boolean };
    assert.equal(opened.ok, true, JSON.stringify(opened));
    assert.ok(measured, 'the preparation step was measured');
    t.diagnostic('authority check: ' + JSON.stringify(measured));
    assert.ok(memberFences > 0, 'the Runtime member fence was observed');
    assert.deepEqual(inversions, [], 'member -> Team lock order');
    assert.ok(measured.step.fences >= 10, 'a preparation step still opens each of its Team fences');
    assert.equal(measured.step.locks, 3, 'Team part, readiness read and member-fenced Runtime part');
    assert.equal(measured.step.scans, 6, 'one census and one locked owner rescan per acquisition');
    assert.ok(measured.member.fences >= 2, 'a member check opens its profile and authority fences');
    assert.equal(measured.member.locks, 1, 'the member check shares one lock');
    assert.equal(measured.member.scans, 2);
    assert.deepEqual(measured.nestedStep, { fences: 0, locks: 0, scans: 0 }, 'a nested step call stays in memory');
    assert.deepEqual(measured.nestedMember, { fences: 0, locks: 0, scans: 0 }, 'a nested member call stays in memory');
  });

for (const fault of ['base proof', 'effective proof', 'base profile', 'pair reader', 'original reader',
  'Header loss', 'journal loss', 'seal'] as const) {
  test('a synchronous OpenCode observation refuses its captured original after ' + fault,
    { timeout: 30000 }, async t => {
      const executions = t.mock.method(RuntimeTeamCoordinator.prototype, 'execute');
      const f = await openCodeInitialFixture(t, { key: 'TEST-original-key' });
      const opened = await f.rpc('runtime.open', f.target, f.command) as { ok: boolean };
      assert.equal(opened.ok, true, JSON.stringify(opened));
      const context = f.contexts[0]!, observe = context.observePreparedOpenCode, account = context.preparedOpenCodeAccount;
      assert.ok(observe && account);
      const coordinator = executions.mock.calls.at(-1)?.this;
      assert.ok(coordinator instanceof RuntimeTeamCoordinator);
      // Inspect the actual entry owned by the NDJSON composition; no alternate preparation is issued.
      const entries = (coordinator as unknown as { entries: ReadonlyMap<string, MemberEntry> }).entries;
      const entry = [...entries.values()].find(value => value.profile === context.profile);
      assert.ok(entry);
      const original = { base: entry.baseProfileIdentity, effective: entry.profileIdentity,
        pairs: entry.readProfilePairs, read: entry.readProfileOriginal, revision: entry.baseProfile.configRevision };
      assert.notEqual(original.base, original.effective);
      const launch = await f.rpc('team.launch.read', {}) as { ok: boolean; value: { launchId: string } };
      assert.equal(launch.ok, true);
      const displaced = fault === 'Header loss'
        ? join(f.root, '.host-fingerprint-identity.json')
        : fault === 'journal loss'
          ? join(new TeamOwnerStore(f.root, f.selected.teams[0]!.binding.teamName).directory,
            'launches', runtimeDigest(launch.value.launchId) + '.json')
          : undefined;
      const saved = displaced && readFileSync(displaced);
      let renamed = false;
      try {
        assert.throws(() => observe(() => {
          if (fault === 'base proof') entry.baseProfileIdentity = original.effective;
          else if (fault === 'effective proof') entry.profileIdentity = original.base;
          else if (fault === 'base profile') entry.baseProfile.configRevision = 'TEST-replaced-base';
          else if (fault === 'pair reader') entry.readProfilePairs = () => original.pairs();
          else if (fault === 'original reader') entry.readProfileOriginal = () => original.read();
          else if (fault === 'seal') coordinator.seal();
          else {
            assert.ok(displaced);
            fs.renameSync(displaced, displaced + '.TEST-retained');
            renamed = true;
          }
          // A pure projection must also close its original journal observation before returning.
          return fault === 'journal loss' ? true : account.runtimeCurrent();
        }), 'neither a nested read nor its outer result may borrow a replaced original');
      } finally {
        entry.baseProfileIdentity = original.base;
        entry.profileIdentity = original.effective;
        entry.baseProfile.configRevision = original.revision;
        entry.readProfilePairs = original.pairs;
        entry.readProfileOriginal = original.read;
        if (renamed && displaced) fs.renameSync(displaced + '.TEST-retained', displaced);
      }
      if (displaced) assert.deepEqual(readFileSync(displaced), saved, 'retain original fixture bytes');
      assert.equal(context.isCurrent(), false, 'restoring old values cannot heal observed custody loss');
      assert.equal(context.canAllocate(), false);
      assert.throws(() => observe(() => true), 'a failed observation cannot publish a later result');
      assert.equal(f.opens(), 1);
    });
}

test('an OpenCode observation refuses a read that continues asynchronously', { timeout: 30000 }, async t => {
  const f = await openCodeInitialFixture(t, { key: 'TEST-original-key' });
  const opened = await f.rpc('runtime.open', f.target, f.command) as { ok: boolean };
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const context = f.contexts[0]!, observe = context.observePreparedOpenCode;
  assert.ok(observe);
  assert.throws(() => observe(() => Promise.resolve(true)), 'only a synchronous read may skip nested checks');
  assert.equal(context.isCurrent(), false, 'an asynchronous observation poisons the member');
});


for (const catchInner of [false, true]) {
  test('nested asynchronous OpenCode observations cannot be discarded or caught; catch=' + catchInner,
    { timeout: 30000 }, async t => {
      const f = await openCodeInitialFixture(t, { key: 'TEST-original-key' });
      const opened = await f.rpc('runtime.open', f.target, f.command) as { ok: boolean };
      assert.equal(opened.ok, true, JSON.stringify(opened));
      const context = f.contexts[0]!, observe = context.observePreparedOpenCode;
      assert.ok(observe);
      assert.equal(observe(() => observe(() => true)), true);
      assert.throws(() => observe(() => {
        if (catchInner) assert.throws(() => observe(() => Promise.resolve(true)));
        else void observe(() => Promise.resolve(true));
        return true;
      }), 'the enclosing observation must not succeed after a nested asynchronous read');
      assert.equal(context.isCurrent(), false, 'the original member remains poisoned');
      assert.throws(() => observe(() => true));
    });
}


for (const fileVersion of [1, 2] as const)
  test('actual Runtime selected-file checkpoint v' + fileVersion + ' requires its protected member selection before opening custody',
  // Open and Restore each retain their own 30s operation budget; allow the remaining
  // fixture, checkpoint, Stop, cold restart and cleanup work within the full lifecycle.
  { timeout: 120000 }, async t => {
    type RestorePhase = 'fixture-start' | 'fixture-returned' | 'initial-open-start' | 'initial-open-returned' |
      'checkpoint-start' | 'checkpoint-returned' | 'stop-start' | 'stop-returned' |
      'cold-restart-start' | 'cold-restart-returned' | 'restore-start' | 'restore-returned' |
      'with-file-key-entered' | 'with-file-key-returned' | 'body-completed';
    const startedAtMs = Date.now(), phases: { phase: RestorePhase; atMs: number }[] = [];
    const markPhase = (phase: RestorePhase) => {
      try {
        if (phases.length < 15 && !phases.some(row => row.phase === phase))
          phases.push({ phase, atMs: Date.now() });
      } catch { /* Observation cannot replace the original result. */ }
    };
    let phasesEmitted = false;
    const emitPhases = () => {
      if (phasesEmitted) return;
      phasesEmitted = true;
      try {
        console.error('TEST_SELECTED_FILE_RESTORE_PHASES ' + JSON.stringify({ fileVersion, startedAtMs, phases }));
      } catch { /* Reporting cannot replace the original failure or cleanup. */ }
    };
    t.signal.addEventListener('abort', emitPhases, { once: true });
    t.after(() => { t.signal.removeEventListener('abort', emitPhases); emitPhases(); });
    let originalFile: AcceptedOpenCodeV2FileKey | undefined;
    let completedAccounts = 0;
    markPhase('fixture-start');
    const f = await openCodeInitialFixture(t, { key: '{file:./TEST-selected-key}', fileContent: 'TEST-native-file-key',
      async onOpen(context) {
        const account = context.preparedOpenCodeAccount;
        assert.ok(account?.configuration?.selectedFile);
        let source = account.configuration.selectedFile;
        if (!context.request.checkpointRef) {
          if (fileVersion === 1) {
            // Independently author the historical transport recipe; the production restore must join it nominally.
            const identity = (path: string) => { const stat = lstatSync(path); return { dev: stat.dev, ino: stat.ino }; };
            const data = context.profile.environment.XDG_DATA_HOME!, home = context.profile.environment.HOME!;
            assert.equal(fs.existsSync(join(data, 'opencode')), false);
            const authDigest = managementDigest({ accountBinding: context.profile.accountBinding, providerId: 'TEST-provider',
              namespace: [[data, identity(data)], [home, identity(home)]], directories: [], value: null });
            assert.notEqual(authDigest, source.descriptor.authDigest);
            source = DeferredOpenCodeV2FileKey.capture({ ...source.descriptor, authDigest,
              origin: { ...source.descriptor.origin, value: source.descriptor.rawKey },
              environment: context.profile.environment, isCurrent: source.isCurrent });
          }
          assert.equal(account.hasAccount(), false, 'the fresh selected-file material is first observed at this controlled native boundary');
          const policy = originalOpenCodeV2FilePolicy(source, 'fresh');
          assert.ok(policy);
          const nonce = 'd'.repeat(64), integrationId = 'TEST-controlled-native-file-child';
          const issuer = { nonce, integrationId, pid: process.pid,
            reference: openCodeV2SelectedSourceReference(source.descriptor, nonce, integrationId, 'fresh') };
          const request = { method: 'POST' as const, deadline: Date.now() + 30000 }, password = Buffer.alloc(32, 7).toString('base64url');
          const material = createOpenCodeV2FileMaterialization(source.descriptor, () => {
            assert.equal(context.canAllocate(), true);
          }, policy);
          const key = material.materializedKey(material.readFileString(join(context.profile.cwd, 'TEST-selected-key')));
          await material.prepareIssue(key, issuer, request, password);
          originalFile = AcceptedOpenCodeV2FileKey.accept(source, material.issue(key, issuer), issuer,
            () => context.canAllocate(), { policy, password, request });
          assert.equal(originalFile.originalPolicy().kind, 'protected');
        } else {
          assert.ok(originalFile);
          assert.equal(completedAccounts, 1, 'known retained material must complete the account before the native boundary');
          assert.equal(account.hasAccount(), true);
          assert.equal(account.nativeCredentialScopeDigest, originalFile.scopeDigest);
          assert.ok(context.preparedOpenCodeCheckpoint?.fileKeyOriginal instanceof AcceptedOpenCodeV2FileKey);
          assert.equal(context.preparedOpenCodeCheckpoint.fileKeyOriginal.encoded, originalFile.encoded);
          assert.ok(context.preparedOpenCodeCheckpoint.selectedFile);
          assert.equal(DeferredOpenCodeV2FileKey.isLegacyRestore(context.preparedOpenCodeCheckpoint.selectedFile), fileVersion === 1);
        }
        account.configuration.bindRunningSession();
      },
    });
    markPhase('fixture-returned');
    markPhase('initial-open-start');
    const opened = await f.rpc('runtime.open', f.target, f.command) as { ok: boolean };
    markPhase('initial-open-returned');
    assert.equal(opened.ok, true, JSON.stringify(opened)); assert.equal(f.opens(), 1);
    assert.ok(originalFile);
    const originalContext = f.contexts[0]!, account = originalContext.preparedOpenCodeAccount;
    assert.ok(account?.configuration?.selectedFile);
    const originalMemberBinding = originalContext.preparedOpenCodeBinding;
    assert.ok(originalMemberBinding);
    const originalSelection = originalMemberBinding.checkpointMarker();
    assert.ok(originalSelection);
    const nativeCheckpoint = controlledOpenCodeCheckpoint(), originalProof = originalFile;
    const source = account.configuration.selectedFile;
    f.session().checkpoint = () => fileVersion === 1
      ? { ok: true, value: { kind: 'opencode-v2-file-checkpoint', version: 1,
          checkpoint: nativeCheckpoint, nativeFileKeyWitness: originalProof.encoded } }
      : captureOpenCodeV2EmbeddedCheckpoint({
          result: { ok: true, value: nativeCheckpoint }, source,
          binding: originalMemberBinding,
          proof: originalProof, nativeSessionId: nativeCheckpoint.nativeSessionId, scopeDigest: originalProof.scopeDigest,
        });
    markPhase('checkpoint-start');
    const checkpoint = await f.rpc('runtime.checkpoint', { ...f.target, checkpointId: 'TEST-file-original' }) as {
      ok: boolean; value: { status: string; reference: string } };
    markPhase('checkpoint-returned');
    assert.equal(checkpoint.ok, true); assert.equal(checkpoint.value.status, 'published');
    const retained = new FileRuntimeStore(f.root);
    const originalOpaque = JSON.stringify(retained.readCheckpointPayload(checkpoint.value.reference));
    markPhase('stop-start');
    assert.equal((await f.rpc('runtime.stop', f.target) as { ok: boolean }).ok, true);
    markPhase('stop-returned');
    markPhase('cold-restart-start');
    await f.restart();
    markPhase('cold-restart-returned');
    const originalWithFileKey = PreparedOpenCodeAccount.prototype.withFileKey;
    const sourceRecords = new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.siblings());
    const assertBeforeClaim = () => {
      const records = new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.siblings());
      assert.ok(records.length > 0);
      assert.equal(records.every(row => row.phase === 'closed' && row.custody === 'released'), true,
        'account preparation must finish while only the original released session exists');
      assert.equal(f.opens(), 1);
    };
    t.mock.method(PreparedOpenCodeAccount.prototype, 'withFileKey', async function (
      this: PreparedOpenCodeAccount, ...args: Parameters<PreparedOpenCodeAccount['withFileKey']>
    ) {
      markPhase('with-file-key-entered');
      assertBeforeClaim();
      assert.ok(args[3] instanceof PreparedOpenCodeV2EmbeddedCheckpoint);
      assert.equal(args[1], args[3].fileKeyOriginal, 'only this exact checkpoint proof can finish its account');
      const configuration = this.configuration;
      const prepared = await originalWithFileKey.apply(this, args);
      markPhase('with-file-key-returned');
      assert.equal(prepared.configuration, configuration, 'completion preserves the same captured configuration');
      assertBeforeClaim(); completedAccounts++;
      return prepared;
    });
    markPhase('restore-start');
    // The restore preparation keeps the member -> Team lock order of runtime.open: a Runtime member
    // lock is never requested under a Team lock taken outside it.
    let tracking = true, memberDepth = 0;
    const teamLocks: number[] = [], inversions: string[] = [];
    const memberFenced = FileRuntimeStore.prototype.fenced;
    t.mock.method(FileRuntimeStore.prototype, 'fenced', function <T>(
      this: FileRuntimeStore, ...args: Parameters<typeof memberFenced>
    ): T {
      if (tracking && teamLocks.some(depth => depth === memberDepth)) inversions.push('member lock under a Team lock');
      memberDepth++;
      try { return memberFenced.apply(this, args) as T; } finally { memberDepth--; }
    });
    for (const name of ['holdAuthority', 'fenced'] as const) {
      const original = TeamOwnerStore.prototype[name];
      t.mock.method(TeamOwnerStore.prototype, name, function <T>(this: TeamOwnerStore, run: () => T): T {
        teamLocks.push(memberDepth);
        try { return original.call(this, run) as T; } finally { teamLocks.pop(); }
      });
    }
    const locksBefore = teamAuthorityCounters().locks;
    const resumed = await f.rpc('runtime.restore', { ...f.target,
      expectedGeneration: originalContext.endpoint.binding.generation, reference: checkpoint.value.reference,
    }, { commandId: 'TEST-file-original-restore' }) as { ok: boolean };
    markPhase('restore-returned');
    tracking = false;
    assert.deepEqual(inversions, [], 'member -> Team lock order during restore');
    // Each nested owner check of the V2 account, credential and configuration reads used to take
    // its own Team authority lock: 2,189 for this V2 restore on Linux and 2,309 on macOS (about
    // 34 ms each on Windows CI). One observation per synchronous account read brings it to 1,686
    // and 1,806 (V1 about 1,556). The budget leaves platform headroom and stays below the old count.
    const restoreLocks = teamAuthorityCounters().locks - locksBefore;
    assert.ok(restoreLocks <= 2000, `${restoreLocks} Team authority locks for one restore`);
    assert.equal(completedAccounts, 1, 'the protected file leaf remains valid in either historical transport');
    if (fileVersion === 1) {
      const launch = new TeamOwnerStore(f.root, f.selected.teams[0]!.binding.teamName, { createNamespace: false })
        .read<TeamLaunchRecord>('launches/' + runtimeDigest(f.binding.scope.runId) + '.json');
      assert.ok(launch);
      const member = launch.members.find(row => row.memberId === f.target.memberId)!;
      const attempt = member.attempts.find(row => row.attemptId === member.currentAttemptId)!;
      const selected = launch.definition.members.find(row => row.memberId === f.target.memberId)!;
      assert.ok(selected.binding);
      assert.deepEqual(resumed, { ok: true, value: { memberId: f.target.memberId,
        generation: selected.binding.generation, phase: 'unopened', sealed: false, custody: 'released',
        nativeReady: false, attached: false, inputs: [], interactions: [] } },
      'the acknowledged projection cannot turn a protected file leaf into member-selection authority');
      assert.equal(attempt.status, 'failed'); assert.equal(attempt.reason, 'preparation-unavailable');
      assert.equal(attempt.claimed, false); assert.equal(attempt.noAllocation, true);
      assertBeforeClaim();
      assert.deepEqual(new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.siblings()), sourceRecords,
        'refusal preserves the original released Runtime record without publishing a new generation');
      assert.equal(f.contexts.length, 1, 'no second native factory is reached');
    } else {
      assert.equal(resumed.ok, true, JSON.stringify(resumed));
      assert.equal(f.opens(), 2);
      assert.equal(f.contexts[1]!.isCurrent(), true);
      const restoredContext = f.contexts[1]!, restoredBinding = restoredContext.preparedOpenCodeBinding;
      assert.ok(restoredBinding);
      assert.notEqual(restoredContext.request.generation, originalContext.request.generation);
      assert.deepEqual(restoredContext.preparedOpenCodeAccount?.fingerprintKdf, account.fingerprintKdf);
      assert.deepEqual(restoredBinding.checkpointMarker(), originalSelection);
    }
    assert.equal(JSON.stringify(retained.readCheckpointPayload(checkpoint.value.reference)), originalOpaque);
    markPhase('body-completed');
  });



/**
 * A retained launch loads its record before, inside and after the body of each Team fence it opens,
 * and every load checks its retained captures before and after reading the record
 * (TeamLaunchOwner.load). Inside one OpenCode preparation step (assertPreparationCurrent) the loads
 * of one fence body share one physical check (originalCheckRegion.ts); nothing else shares.
 */
const CHECKS_PER_STEP_FENCE = 1;
/** A step joined to its launch attempt reads readiness, then the attempt's activity and launch. */
const CHECKS_PER_PREPARATION_STEP = 3;
/** Each closing check before claim (a physical scope) checks every load. */
const CHECKS_PER_UNSHARED_LOAD = 2;

/** Open, checkpoint and Stop the actual inline-key OpenCode member, then restart the Host: its launch
 * is retained, so the cold restore prepares against the retained launch record. */
async function retainedOpenCodeRestore(t: TestContext) {
  const f = await openCodeInitialFixture(t, {
    key: 'TEST-retained-step-inline-key',
    onOpen(context) {
      assert.ok(context.preparedOpenCodeAccount?.configuration);
      context.preparedOpenCodeAccount.configuration.bindRunningSession();
    },
  });
  const opened = await f.rpc('runtime.open', f.target, f.command) as { ok: boolean };
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const context = f.contexts[0]!, account = context.preparedOpenCodeAccount, binding = context.preparedOpenCodeBinding;
  const scopeDigest = account?.nativeCredentialScopeDigest, credential = account?.credential;
  assert.ok(binding); assert.ok(scopeDigest); assert.ok(credential);
  const native = controlledOpenCodeCheckpoint();
  f.session().checkpoint = () => captureOpenCodeV2EmbeddedCheckpoint({ result: { ok: true, value: native },
    binding, credential, nativeSessionId: native.nativeSessionId, scopeDigest });
  const checkpoint = await f.rpc('runtime.checkpoint', { ...f.target, checkpointId: 'TEST-retained-step' }) as {
    ok: boolean; value: { status: string; reference: string } };
  assert.equal(checkpoint.ok, true); assert.equal(checkpoint.value.status, 'published');
  assert.equal((await f.rpc('runtime.stop', f.target) as { ok: boolean }).ok, true);
  const launch = await f.rpc('team.launch.read', {}) as { ok: boolean; value: { launchId: string } };
  assert.equal(launch.ok, true);
  await f.restart();
  const sourceRecords = () => new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.siblings());
  return { f, retained: launch.value.launchId, sourceRecords,
    restore: () => f.rpc('runtime.restore', { ...f.target, expectedGeneration: f.runtimeBinding.generation,
      reference: checkpoint.value.reference }, { commandId: 'TEST-retained-step-restore' }) as Promise<{ ok: boolean }> };
}

type RetainedFence = { loads: number; checks: number; step: boolean; commit: boolean; readiness: boolean;
  /** Record writes, and those a later guarded load of the same fence followed. */ writes: number; writeEpochs: number;
  pendingWrite: boolean; /** Opened inside a physical scope (withPhysicalOriginalChecks). */ physical: boolean };
/**
 * Count the guarded record loads and physical capture checks of one retained launch per outermost
 * Team fence (its launch authority), noting whether a preparation step or the Runtime claim commit
 * opened that fence. Steps are counted by their single pending Runtime check, `attempt` when joined
 * to the launch; a step run inside the claim commit is a closing check, not a preparation step.
 */
function observeRetainedChecks(t: TestContext, retained: string,
  afterCheck?: (fence: RetainedFence | undefined, index: number) => void, lost?: () => boolean) {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = Infinity;
  t.after(() => { Error.stackTraceLimit = limit; });
  // Only the step of prepareRuntimeOpenCodeMember, however a source names it: V8 writes a call
  // through an options object as `Object.assertPreparationCurrent [as assertOperationOriginal]`.
  const inStep = (stack: string) =>
    /\bat (?:\S+\.)?(?:assertPreparationCurrent|assertPreparationStep)(?: \[as [^\]\n]+\])? \([^)\n]*\/composition\/prepareRuntimeOpenCodeMember\.js:/u
      .test(stack);
  const inCommit = (stack: string) => /\bat RuntimeOpenPreparation\.commit \(/u.test(stack);
  const fences: RetainedFence[] = [], steps: { attempt: boolean }[] = [];
  const refusals: { fence: RetainedFence | undefined; index: number; step: boolean }[] = [];
  let fence: RetainedFence | undefined, checking = 0;
  const withLaunchAuthority = TeamOwner.prototype.withLaunchAuthority;
  t.mock.method(TeamOwner.prototype, 'withLaunchAuthority', function (
    this: TeamOwner, ...args: Parameters<TeamOwner['withLaunchAuthority']>
  ) {
    if (fence) return withLaunchAuthority.apply(this, args);
    const stack = new Error().stack ?? '';
    const opened: RetainedFence = fence = { loads: 0, checks: 0, step: inStep(stack), commit: inCommit(stack),
      readiness: /\bat TeamLaunchOwner\.readModelReadiness \(/u.test(stack), writes: 0, writeEpochs: 0,
      pendingWrite: false, physical: /\bat withPhysicalOriginalChecks \(/u.test(stack) };
    try {
      return withLaunchAuthority.apply(this, args);
    } finally {
      fence = undefined;
      // A fence that loads the record without any physical check stays observed.
      if (opened.loads || opened.checks) fences.push(opened);
    }
  });
  const path = 'launches/' + runtimeDigest(retained) + '.json';
  const launchPrototype = TeamLaunchOwner.prototype as unknown as { load(...args: unknown[]): unknown };
  const load = launchPrototype.load;
  t.mock.method(launchPrototype, 'load', function (
    this: { originalGuard?: unknown; path?: unknown }, ...args: unknown[]
  ) {
    // Every guarded load calls the capture guard before and after reading the record.
    if (fence && this.originalGuard !== undefined && this.path === path) {
      fence.loads++;
      if (fence.pendingWrite) {
        fence.writeEpochs++;
        fence.pendingWrite = false;
      }
    }
    return load.apply(this, args);
  });
  const write = (launchPrototype as unknown as { write(...args: unknown[]): unknown }).write;
  t.mock.method(launchPrototype as unknown as { write(...args: unknown[]): unknown }, 'write', function (
    this: { path?: unknown }, ...args: unknown[]
  ) {
    if (fence && this.path === path) {
      fence.writes++;
      fence.pendingWrite = true;
    }
    return write.apply(this, args);
  });
  const assertOriginals = RuntimeTeamCaptures.prototype.assertOriginals;
  t.mock.method(RuntimeTeamCaptures.prototype, 'assertOriginals', function (
    this: RuntimeTeamCaptures, ...args: Parameters<RuntimeTeamCaptures['assertOriginals']>
  ) {
    if (args[1] !== retained) return assertOriginals.apply(this, args);
    if (fence) fence.checks++;
    try {
      // A lost capture is found by the physical check; a shared verdict never reaches it.
      if (lost?.()) throw new TeamLaunchError('hold', 'original-lost');
      checking++;
      try {
        assertOriginals.apply(this, args);
      } finally {
        checking--;
      }
    } catch (error) {
      refusals.push({ fence: fence && { ...fence }, index: fences.length, step: inStep(new Error().stack ?? '') });
      throw error;
    }
    afterCheck?.(fence, fences.length);
  });
  const prototype = RuntimeOpenPreparation.prototype as unknown as { assertPending(...args: unknown[]): unknown };
  const assertPending = prototype.assertPending;
  t.mock.method(prototype, 'assertPending', function (this: unknown, ...args: unknown[]) {
    const stack = new Error().stack ?? '';
    if (inStep(stack) && !inCommit(stack)) steps.push({ attempt: args[1] !== undefined });
    return assertPending.apply(this, args);
  });
  return { fences, steps, refusals, current: () => fence, checking: () => checking > 0 };
}

test('a retained OpenCode restore checks captures once per step fence and fully before claim',
  // One Open, Checkpoint, Stop, cold restart and one restore under its own 30s operation budget.
  { timeout: 120000 }, async t => {
    const r = await retainedOpenCodeRestore(t);
    const observed = observeRetainedChecks(t, r.retained);
    // A prepared source that retained the step rechecks it in the closing check of the claim commit,
    // where a provider may recheck its preclaim context: that check must still check every load.
    // This pins only the union of the two physical scopes around it, the claim's
    // (createRuntimeLifecyclePorts.ts) and the prepared closing check's
    // (prepareRuntimeOpenCodeMember.ts); the allow-list test pins each of them.
    // Once claimed, the step itself holds (checked last: a refusal loses the preparation).
    let retainedStep: (() => void) | undefined, rechecked = 0;
    const prepareBinding = PreparedOpenCodeV2MemberBinding.prepare;
    t.mock.method(PreparedOpenCodeV2MemberBinding, 'prepare', function (
      this: typeof PreparedOpenCodeV2MemberBinding, ...args: Parameters<typeof prepareBinding>
    ) {
      retainedStep = args[0].assertPreparationCurrent;
      return prepareBinding.apply(this, args);
    });
    const accountCurrent = PreparedOpenCodeAccount.prototype.assertCurrent;
    t.mock.method(PreparedOpenCodeAccount.prototype, 'assertCurrent', function (this: PreparedOpenCodeAccount) {
      const stack = new Error().stack ?? '';
      if (retainedStep && rechecked === 0 && /\bat RuntimeOpenPreparation\.commit \(/u.test(stack) &&
          !/\bat RuntimeOwner\.allocate \(/u.test(stack)) {
        rechecked++;
        retainedStep();
      }
      return accountCurrent.call(this);
    });
    const resumed = await r.restore();
    assert.equal(resumed.ok, true, JSON.stringify(resumed));
    assert.equal(r.f.opens(), 2);
    assert.equal(rechecked, 1, 'the claim commit rechecked the retained step');
    const { fences, steps } = observed;
    const stepFences = fences.filter(row => row.step && !row.commit), closing = fences.filter(row => row.commit);
    const joined = steps.filter(row => row.attempt).length;
    const unshared = fences.filter(row => !row.step && !row.commit);
    t.diagnostic('retained restore: ' + JSON.stringify({ steps: steps.length, joined, stepFences: stepFences.length,
      closing: closing.map(row => `${row.checks}/${row.loads}`), other: fences.length - stepFences.length - closing.length,
      others: unshared.map(row => `${row.checks}/${row.loads}/${row.writeEpochs}${row.physical ? 'p' : ''}`) }));
    // Loads are seen through a private member; a renamed one must not empty the checks below.
    assert.ok(stepFences.every(row => row.loads > 0) && closing.every(row => row.loads > 0),
      'the guarded loads of the retained launch are observed');
    assert.ok(fences.every(row => row.loads === 0 || row.checks > 0),
      'every Team fence that loads the retained record checks its captures physically at least once');
    // Only the entry step checks physically before the claim; the nested step calls of the
    // preparation compare in-process state, the closing checks below check everything again.
    assert.equal(steps.length, 1, 'only the entry step of the preparation checks physically');
    assert.equal(joined, 0, 'the entry step runs before the readiness original is captured');
    assert.deepEqual([...new Set(stepFences.map(row => row.checks))], [CHECKS_PER_STEP_FENCE],
      'every Team fence body of a step checks the retained captures physically exactly once');
    // A step before the readiness original is captured has no readiness read: one fence fewer.
    assert.equal(stepFences.reduce((sum, row) => sum + row.checks, 0),
      CHECKS_PER_PREPARATION_STEP * joined + (CHECKS_PER_PREPARATION_STEP - 1) * (steps.length - joined),
      'one preparation step checks the retained captures once per Team fence it opens');
    assert.ok(closing.some(row => row.step), 'the retained step ran inside the claim commit');
    assert.ok(closing.every(row => row.checks === CHECKS_PER_UNSHARED_LOAD * row.loads),
      'each closing check before claim checks the captures at every load, unshared');
    // Every other fence of the retained launch is one original check region
    // (TeamLaunchComposition.ts): its loads share one physical check, and any launch
    // record write moves the verification epoch, so the next load checks physically again.
    assert.ok(unshared.every(row => row.checks === (row.physical ? CHECKS_PER_UNSHARED_LOAD * row.loads
      : 1 + row.writeEpochs)),
    'every other Team fence checks once per body and once again after each record write; a physical scope at every load');
    assert.ok(unshared.some(row => row.writeEpochs > 0), 'a retained launch fence writes its record');
    assert.throws(() => retainedStep!(), (error: unknown) => (error as { code?: unknown }).code === 'hold',
      'a retained step run after the claim holds');
  });

test('a retained capture lost inside a preparation step is refused by that step before claim',
  { timeout: 120000 }, async t => {
    const r = await retainedOpenCodeRestore(t);
    const before = r.sourceRecords();
    // Lose the retained captures right after the physical check that opens the first Team fence of
    // the physical entry step: the rest of that fence body shares it, the next fence checks again.
    let lost = false, lostAt: number | undefined;
    const observed = observeRetainedChecks(t, r.retained, (fence, index) => {
      if (!lost && fence?.step && !fence.commit && fence.checks === 1) {
        lost = true;
        lostAt = index;
      }
    }, () => lost);
    const resumed = await r.restore() as { ok: boolean; value?: { phase: string; nativeReady: boolean } };
    assert.equal(lost, true);
    // The acknowledged restore projects the refused preparation as an unopened member.
    assert.equal(resumed.ok, true, JSON.stringify(resumed));
    assert.equal(resumed.value?.phase, 'unopened'); assert.equal(resumed.value?.nativeReady, false);
    const [refusal] = observed.refusals;
    assert.ok(refusal, 'a physical check refuses the lost captures');
    assert.equal(refusal.index, lostAt! + 1, 'the next Team fence of the launch checks physically');
    assert.equal(refusal.step, true, 'the same preparation step refuses');
    assert.equal(refusal.fence?.readiness, false, 'before any later step reads readiness again');
    assert.equal(r.f.opens(), 1, 'no native factory is reached');
    assert.deepEqual(r.sourceRecords(), before, 'no Runtime intent or generation is published');
  });

test('a retained capture lost after the entry step is refused by the closing check before claim',
  { timeout: 120000 }, async t => {
    const r = await retainedOpenCodeRestore(t);
    const before = r.sourceRecords();
    // Lose the captures once the physical entry step is over: the nested steps of the preparation
    // do not observe it (they compare in-process state), the physical closing check must.
    let entered = false, lost = false;
    const observed = observeRetainedChecks(t, r.retained, (fence) => {
      if (fence?.step && !fence.commit) entered = true;
      else if (entered && !lost) lost = true;
    }, () => lost);
    const resumed = await r.restore() as { ok: boolean; value?: { phase: string; nativeReady: boolean } };
    assert.equal(lost, true);
    assert.equal(resumed.ok, true, JSON.stringify(resumed));
    assert.equal(resumed.value?.phase, 'unopened'); assert.equal(resumed.value?.nativeReady, false);
    assert.ok(observed.refusals.length > 0, 'a physical check refuses the lost captures');
    assert.equal(observed.refusals.some(row => row.step && !row.fence?.commit), false,
      'no nested step observes the loss');
    assert.equal(r.f.opens(), 1, 'no native factory is reached');
    assert.deepEqual(r.sourceRecords(), before, 'no Runtime intent or generation is published');
  });

test('an effect between two capture checks of one step fence forces the next check physically',
  { timeout: 120000 }, async t => {
    const r = await retainedOpenCodeRestore(t);
    const observed = observeRetainedChecks(t, r.retained);
    // One in-process authority write between the two checks of the first record load of each step
    // fence; the physical check reads that record too, so a write there would only test publication.
    const path = 'launches/' + runtimeDigest(r.retained) + '.json', written = new WeakSet<RetainedFence>();
    const read = TeamOwnerStore.prototype.read;
    t.mock.method(TeamOwnerStore.prototype, 'read', function (
      this: TeamOwnerStore, ...args: Parameters<TeamOwnerStore['read']>
    ) {
      const fence = observed.current();
      if (args[0] === path && fence?.step && fence.checks === 1 && !observed.checking() && !written.has(fence)) {
        written.add(fence);
        noteOriginalWrite();
      }
      return read.apply(this, args);
    } as TeamOwnerStore['read']);
    const resumed = await r.restore();
    assert.equal(resumed.ok, true, JSON.stringify(resumed));
    const stepFences = observed.fences.filter(row => row.step);
    // Each write is an in-process authority write: the next nested step checks physically again.
    assert.ok(stepFences.length >= 4, 'a write makes the following step physical');
    assert.ok(stepFences.every(row => written.has(row)));
    assert.deepEqual([...new Set(stepFences.map(row => row.checks))], [CHECKS_PER_STEP_FENCE + 1],
      'the check after the write checks physically; only the loads after it share again');
  });

test('a cold protected absent-key consumer reaches the actual Runtime factory without new readiness admission',
  { timeout: 30000 }, async t => {
    const f = await retainedAbsentKeyRuntimeFixture(t);
    const before = JSON.stringify([...f.probeStore.list()]);
    const opened = await f.rpc('runtime.open', f.target, f.command) as { ok: boolean };
    assert.equal(opened.ok, true, JSON.stringify(opened));
    assert.equal(f.opens(), 1); assert.equal(f.seedRuns(), 1);
    assert.equal(JSON.stringify([...f.probeStore.list()]), before, 'cold verification cannot replace or renew the historical probe');
    const account = f.contexts[0]!.preparedOpenCodeAccount;
    assert.ok(account?.credential); assert.equal(account.credential.present, false);
    assert.equal(account.nativeCredentialScopeDigest, undefined);
    assert.equal(f.contexts[0]!.assertReadinessCredential, undefined,
      'actual absence is checked against the protected prepared account before omitting a native callback');
    const consumer = f.readLaunch().readiness!.consumers[0]!;
    assert.equal(consumer.consumerId, f.consumerId);
    assert.equal(consumer.groupCommandId, f.reference.commandId);
    assert.equal(consumer.cutoff, f.cutoff); assert.equal(consumer.disposition, 'consumed');
    assert.equal(consumer.initialProfile, undefined);
  });

test('a cold markerless absent-key consumer remains readable but cannot reach the actual Runtime factory',
  { timeout: 30000 }, async t => {
    const f = await retainedAbsentKeyRuntimeFixture(t, false);
    const before = JSON.stringify([...f.probeStore.list()]);
    const launch = f.readLaunch();
    const opened = await f.rpc('runtime.open', f.target, f.command) as { ok: boolean; code?: string };
    assert.equal(opened.ok, false, JSON.stringify(opened));
    assert.equal(opened.code, 'hold');
    assert.equal(f.opens(), 0); assert.equal(f.seedRuns(), 1);
    assert.equal(JSON.stringify([...f.probeStore.list()]), before, 'refusal cannot replace or renew the historical probe');
    assert.deepEqual(new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.siblings()), []);
    assert.equal(f.contexts.length, 0);
    const consumer = f.readLaunch().readiness!.consumers[0]!;
    assert.equal(consumer.consumerId, f.consumerId);
    assert.equal(consumer.groupCommandId, f.reference.commandId);
    assert.equal(consumer.cutoff, f.cutoff);
    assert.notEqual(consumer.disposition, 'consumed');
    assert.deepEqual(f.readLaunch().readiness!.groups, launch.readiness!.groups);
    assert.equal(consumer.initialProfile, undefined);
  });

for (const change of ['source', 'stop'] as const)
  test('cold retained readiness refuses ' + change + ' while its original verification is pending',
    { timeout: 30000 }, async t => {
      const f = await retainedAbsentKeyRuntimeFixture(t);
      const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
      const originalPrepare = PreparedModelReadinessSource.prepare;
      t.mock.method(PreparedModelReadinessSource, 'prepare', async function (
        ...args: Parameters<typeof originalPrepare>
      ) {
        try {
          const prepared = await originalPrepare(...args);
          entered.resolve(); await release.promise;
          return prepared;
        } catch (error) { entered.reject(error); throw error; }
      });
      const before = JSON.stringify([...f.probeStore.list()]);
      const pending = f.rpc('runtime.open', f.target, f.command);
      const drained = Promise.allSettled([pending]);
      try {
        await Promise.race([entered.promise, pending.then(() => assert.fail('the original source verification must reach the barrier'))]);
        assert.equal(f.opens(), 0);
        assert.deepEqual(new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.siblings()), []);
        if (change === 'source') writeFileSync(join(f.root, 'opencode.json'), '{}');
        else {
          const stopped = await f.rpc('runtime.stop', f.target) as { ok: boolean };
          assert.equal(stopped.ok, false, 'no absent Runtime session is reported as successfully stopped');
          assert.equal(f.readLaunch().readiness!.consumers[0]!.disposition, 'retired');
        }
        release.resolve();
        assert.equal((await pending as { ok: boolean }).ok, false);
        assert.equal(f.opens(), 0); assert.equal(f.seedRuns(), 1);
        assert.deepEqual(new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.siblings()), []);
        assert.equal([...f.probeStore.list()].length, 1);
        if (change === 'source') assert.equal(JSON.stringify([...f.probeStore.list()]), before);
        else assert.equal((await f.rpc('runtime.open', f.target, f.command) as { ok: boolean }).ok, false,
          'a retired original consumer cannot be revived by replay');
      } finally { release.resolve(); await drained; }
    });

for (const change of ['source', 'stop'] as const)
  test('cold protected readiness refuses ' + change + ' while its original verification is pending',
    { timeout: 30000 }, async t => {
      const f = await openCodeInitialFixture(t);
      await f.restart();
      const store = new TeamOwnerStore(f.root, f.selected.teams[0]!.binding.teamName, { createNamespace: false });
      const readLaunch = () => {
        const launch = store.read<TeamLaunchRecord>('launches/' + runtimeDigest(f.binding.scope.runId) + '.json');
        assert.ok(launch); return launch;
      };
      const readConsumer = () => {
        const consumer = readLaunch().readiness?.consumers.find(row => row.actionId === f.command.commandId);
        assert.ok(consumer?.initialProfile);
        return consumer;
      };
      const rows = () => new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.siblings());
      const expected = { ok: true, value: { memberId: f.target.memberId, generation: f.runtimeBinding.generation,
        phase: change === 'stop' ? 'closed' : 'unopened', sealed: change === 'stop', custody: 'released',
        nativeReady: false, attached: false, inputs: [], interactions: [] } };
      const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
      const originalPrepare = PreparedOpenCodeAccount.fresh;
      t.mock.method(PreparedOpenCodeAccount, 'fresh', async function (
        this: typeof PreparedOpenCodeAccount, ...args: Parameters<typeof originalPrepare>
      ) {
        try {
          const prepared = await originalPrepare.apply(this, args);
          entered.resolve(); await release.promise;
          return prepared;
        } catch (error) { entered.reject(error); throw error; }
      });
      const before = JSON.stringify(f.selected.runtime!.initialModelAdmissions);
      const pending = f.rpc('runtime.open', f.target, f.command);
      const drained = Promise.allSettled([pending]);
      try {
        await Promise.race([entered.promise, pending.then(() => assert.fail('the original source verification must reach the barrier'))]);
        assert.equal(f.opens(), 0);
        assert.deepEqual(rows(), []);
        const consumer = readConsumer();
        assert.equal(consumer.disposition, 'pending');
        const member = readLaunch().members.find(row => row.memberId === f.target.memberId)!;
        const originalAttempt = member.attempts.find(row => row.attemptId === consumer.sourceAttemptId)!;
        assert.ok(originalAttempt);
        let stoppedRows: ReturnType<typeof rows> | undefined;
        if (change === 'source') writeFileSync(join(f.root, 'opencode.json'), '{}');
        else {
          assert.deepEqual(await f.rpc('runtime.stop', f.target), expected,
            'Stop retires actual pending preparation and publishes its sealed no-allocation tombstone');
          assert.equal(readConsumer().disposition, 'retired');
          stoppedRows = rows(); assert.equal(stoppedRows.length, 1);
          const stopped = stoppedRows[0]!;
          assert.deepEqual(stopped.binding, f.runtimeBinding);
          assert.equal(stopped.phase, 'closed'); assert.equal(stopped.custody, 'released');
          assert.equal(stopped.sealed, true); assert.equal(stopped.nativeReady, false);
          assert.equal(stopped.config, null); assert.equal(stopped.openFingerprint, null);
          assert.deepEqual(stopped.inputs, []); assert.deepEqual(stopped.interactions, []);
        }
        release.resolve();
        assert.deepEqual(await pending, expected, 'the acknowledged state never claims native readiness');
        assert.equal(f.opens(), 0); assert.equal(f.contexts.length, 0);
        assert.deepEqual(rows(), stoppedRows ?? []);
        assert.deepEqual(readConsumer(), { ...consumer, disposition: change === 'stop' ? 'retired' : 'pending' });
        const failed = readLaunch().members.find(row => row.memberId === f.target.memberId)!
          .attempts.find(row => row.attemptId === originalAttempt.attemptId)!;
        assert.equal(failed.status, 'failed'); assert.equal(failed.reason, 'preparation-unavailable');
        assert.equal(failed.claimed, false); assert.equal(failed.noAllocation, true);
        assert.equal(failed.startedAtMs, originalAttempt.startedAtMs); assert.equal(failed.deadlineMs, originalAttempt.deadlineMs);
        assert.equal(JSON.stringify(f.selected.runtime!.initialModelAdmissions), before);
        if (change === 'stop') {
          assert.deepEqual(await f.rpc('runtime.open', f.target, f.command), expected,
            'replay observes the sealed original without reviving a retired consumer');
          assert.deepEqual(rows(), stoppedRows); assert.equal(f.opens(), 0); assert.equal(f.contexts.length, 0);
          assert.deepEqual(readConsumer(), { ...consumer, disposition: 'retired' });
        }
      } finally { release.resolve(); await drained; }
    });

test('selected source Open retains command identity and actual settlement while metadata and Stop stay truthful',
  { timeout: 30000 }, async t => {
    const barriers = Array.from({ length: 2 }, () => ({
      entered: Promise.withResolvers<void>(), result: Promise.withResolvers<void>(),
      returned: Promise.withResolvers<void>(), settlement: Promise.withResolvers<void>(), calls: 0,
    }));
    let barrier: typeof barriers[number] | undefined;
    const completions: Promise<unknown>[] = [];
    const prepare = RuntimeSourceIndex.prototype.prepareRecipeSelection;
    const eager = t.mock.method(RuntimeSourceIndex.prototype, 'initialize', () =>
      assert.fail('an initial member prepares its selected source, never a global source scan'));
    t.mock.method(RuntimeSourceIndex.prototype, 'prepareRecipeSelection', function (
      this: RuntimeSourceIndex, ...args: Parameters<typeof prepare>
    ) {
      const original = prepare.apply(this, args), selected = barrier;
      if (!selected) return original;
      selected.calls++;
      // Forward the actual issued proof and actual settlement independently; no nominal is fabricated.
      const result = original.result.then(async value => {
        selected.entered.resolve(); await selected.result.promise;
        selected.returned.resolve(); return value;
      }, error => { selected.entered.reject(error); throw error; });
      const settlement = original.settlement.then(async value => {
        await selected.settlement.promise; return value;
      });
      completions.push(Promise.allSettled([result, settlement]));
      return { result, settlement };
    });
    t.after(async () => {
      for (const selected of barriers) { selected.result.resolve(); selected.settlement.resolve(); }
      await Promise.allSettled(completions);
    });
    for (const [index, revoked] of [false, true].entries()) {
      const f = await fixture(t, { async changeProfile(selected) {
        const identity = fixtureFingerprintIdentity(selected, true);
        selected.management = [await teamModelProbeProfile(
          selected.runtime!.members[0]!, identity, identity.assertCurrent)];
      } });
      const selected = barriers[index]!; barrier = selected;
      const target = { memberId: 'alice-id' }, command = { commandId: 'TEST-selected-source-open' };
      const commands = new FileManagementCommandStore(f.root), before = commands.list();
      const runtime = new FileRuntimeStore(f.root);
      const rows = () => runtime.fenced(f.runtimeBinding, tx => tx.siblings());
      const statePath = join(f.root, 'teams/test-runtime-host/.host-owner/state.json');
      const originalState = readFileSync(statePath, 'utf8');
      let authorityChanged = false;
      assert.deepEqual(await f.rpc('team.launch.read', {}), { ok: true, value: null });
      assert.equal((await f.rpc('runtime.read', target) as { ok: boolean }).ok, true);
      assert.equal(selected.calls, 0); assert.deepEqual(rows(), []); assert.equal(f.opens(), 0);
      let answered = false;
      const pending = f.rpc('runtime.open', target, command).then(value => { answered = true; return value; });
      completions.push(pending);
      let duplicate: Promise<unknown> | undefined;
      try {
        await Promise.race([selected.entered.promise, pending.then(value =>
          assert.fail('the actual selected source must reach its result barrier: ' + JSON.stringify(value)))]);
        duplicate = f.rpc('runtime.open', target, command); completions.push(duplicate);
        const changed = await f.rpc('runtime.open', { ...target, expectedGeneration: 'TEST-foreign' }, command) as {
          ok: boolean; code: string };
        assert.equal(changed.ok, false); assert.equal(changed.code, 'conflict');
        const held = { ok: false, code: 'hold', outcome: 'unknown' };
        assert.deepEqual(await f.rpc('runtime.stop', target), held,
          'selected proof preparation alone cannot fabricate successful physical cleanup');
        assert.deepEqual(await f.rpc('runtime.interrupt', { ...target, inputId: 'TEST-unclaimed-input' }), held);
        assert.equal((await f.rpc('runtime.read', target) as { ok: boolean }).ok, true);
        assert.equal(answered, false); assert.equal(selected.calls, 1);
        assert.equal(f.opens(), 0); assert.deepEqual<unknown>(f.contexts, []); assert.deepEqual(rows(), []);
        assert.deepEqual(commands.list(), before, 'selected preparation consumes no management command');
        selected.result.resolve(); await selected.returned.promise;
        await f.rpc('runtime.read', target);
        assert.equal(answered, false, 'a public result is not the original callback settlement');
        assert.equal(f.opens(), 0); assert.deepEqual(rows(), []);
        if (revoked) {
          const state = JSON.parse(originalState) as OwnerState;
          const grant = state.grants.find(grant => grant.principalId === f.selected.principalId)!;
          grant.permissions = grant.permissions.filter(permission => permission !== 'admin');
          writeFileSync(statePath, JSON.stringify(state)); authorityChanged = true;
        }
        selected.settlement.resolve(); barrier = undefined;
        const result = await pending as { ok: boolean; code?: string };
        assert.deepEqual(await duplicate, result, 'an exact duplicate joins the same original Open');
        if (revoked) {
          assert.deepEqual(result, held,
            'the original continuation remains lost after observing revoked control');
          assert.equal(f.opens(), 0); assert.deepEqual<unknown>(f.contexts, []); assert.deepEqual(rows(), []);
          assert.deepEqual(commands.list(), before);
          assert.deepEqual(await f.rpc('runtime.open', target, { commandId: 'TEST-new-open-without-control' }),
            { ok: false, code: 'forbidden', outcome: 'rejected' });
          writeFileSync(statePath, originalState); authorityChanged = false;
          assert.equal((await f.rpc('runtime.read', target) as { ok: boolean }).ok, true);
          assert.equal(f.opens(), 0, 'restoring authority cannot resurrect the already refused Open');
          assert.deepEqual(rows(), []);
          const retry = await f.rpc('runtime.open', target, command) as { ok: boolean };
          assert.equal(retry.ok, true, JSON.stringify(retry));
        } else assert.equal(result.ok, true, JSON.stringify(result));
        assert.equal(f.opens(), 1, 'only the one explicit accepted original reaches the provider');
        assert.equal(f.contexts[0]!.profile.memberId, target.memberId);
        const repeated = await f.rpc('runtime.open', target, command) as { ok: boolean };
        assert.equal(repeated.ok, true, JSON.stringify(repeated)); assert.equal(f.opens(), 1);
        const stopped = await f.rpc('runtime.stop', target) as {
          ok: boolean; value: { phase: string; custody: string } };
        assert.equal(stopped.ok, true); assert.equal(stopped.value.phase, 'closed');
        assert.equal(stopped.value.custody, 'released');
      } finally {
        if (authorityChanged) writeFileSync(statePath, originalState);
        selected.result.resolve(); selected.settlement.resolve(); barrier = undefined;
        await Promise.allSettled([pending, ...(duplicate ? [duplicate] : [])]);
      }
    }
    assert.equal(eager.mock.callCount(), 0);
  });

test('unselected templates do not gate original Open or Stop and selected capture waits for its real template proof',
  { timeout: 30000 }, async t => {
    const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    const completions: Promise<PreparedRuntimeRecipeTemplates>[] = [];
    const prepare = PreparedRuntimeRecipeTemplates.prepareSelected;
    const eagerTemplates = t.mock.method(PreparedRuntimeRecipeTemplates, 'prepare', () =>
      assert.fail('Host startup must not prepare every template'));
    const eagerSources = t.mock.method(RuntimeSourceIndex.prototype, 'initialize', () =>
      assert.fail('a fresh template-only profile has no global Runtime Sources preparation'));
    t.mock.method(PreparedRuntimeRecipeTemplates, 'prepareSelected', (options: Parameters<typeof prepare>[0]) => {
      assert.deepEqual(options.providers, ['claude']);
      const pending = (async () => {
        entered.resolve(); await release.promise;
        return await prepare(options);
      })();
      completions.push(pending); void pending.catch(() => {});
      return pending;
    });
    t.after(async () => { release.resolve(); await Promise.allSettled(completions); });
    const f = await fixture(t, { independentProviders: true, changeProfile(selected) {
      selected.teams[0]!.members[0]!.role = 'lead';
      const member = selected.runtime!.members[0]!;
      if (member.provider !== 'claude') assert.fail('TEST original Claude member');
      const { nativeTools: _tools, autoAllowedTools: _allowed, configNamespace: _namespace,
        nativeOptions: _options, ...common } = member;
      selected.runtime!.providerTemplates = [member];
      selected.runtime!.members[0] = { ...common, provider: 'codex', protocolRevision: '0.162.0',
        environment: { ...common.environment, CODEX_HOME: common.cwd },
        nativeOptions: { approvalPolicy: 'on-request', sandbox: 'read-only' } };
    } });
    assert.equal(f.selected.management, undefined);
    const target = { memberId: 'alice-id' };
    assert.deepEqual(await f.rpc('team.launch.read', {}), { ok: true, value: null });
    assert.equal((await f.rpc('runtime.read', target) as { ok: boolean }).ok, true);
    assert.equal(completions.length, 0); assert.equal(f.opens(), 0);
    const opened = await f.rpc('runtime.open', target, { commandId: 'TEST-open-with-unselected-template' }) as { ok: boolean };
    assert.equal(opened.ok, true, JSON.stringify(opened)); assert.equal(f.opens(), 1);
    assert.equal(f.contexts[0]!.profile.provider, 'codex');
    const stopped = await f.rpc('runtime.stop', target) as { ok: boolean; value: { phase: string; custody: string } };
    assert.equal(stopped.ok, true); assert.equal(stopped.value.phase, 'closed');
    assert.equal(stopped.value.custody, 'released'); assert.equal(completions.length, 0);
    const roster = await f.rpc('team.roster.read', {}) as { ok: boolean; value: TeamRosterConfiguration };
    assert.equal(roster.ok, true);
    const rosterCommandId = 'TEST-selected-template-roster';
    const saved = await f.rpc('team.roster.replace', { expectedRevision: roster.value.revision,
      members: [], savedSettings: { cwd: f.root, providerId: 'anthropic', model: 'TEST-template-model' } },
    { commandId: rosterCommandId }) as { ok: boolean };
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const staleControl = { ok: false, code: 'forbidden', outcome: 'rejected' };
    assert.deepEqual(await f.rpc('runtime.stop', target), staleControl,
      'Save retires the old control binding before any selected template preparation');
    const commands = new FileManagementCommandStore(f.root), before = commands.list();
    const runtime = new FileRuntimeStore(f.root), rows = () => runtime.fenced(f.runtimeBinding, tx => tx.siblings());
    const originalRows = rows(), originalLaunch = await f.rpc('team.launch.read', {});
    const command = { commandId: 'TEST-selected-template-capture' };
    let answered = false;
    const pending = f.rpc('team.launch.capture', { rosterCommandId }, command).then(value => { answered = true; return value; });
    const drained: Promise<unknown>[] = [pending];
    try {
      await Promise.race([entered.promise, pending.then(value =>
        assert.fail('the selected capture must reach actual template preparation: ' + JSON.stringify(value)))]);
      const duplicate = f.rpc('team.launch.capture', { rosterCommandId }, command); drained.push(duplicate);
      const changed = await f.rpc('team.launch.capture', { rosterCommandId: 'TEST-foreign-roster' }, command) as {
        ok: boolean; code: string };
      assert.equal(changed.ok, false); assert.equal(changed.code, 'conflict');
      assert.deepEqual(await f.rpc('team.launch.read', {}), originalLaunch);
      assert.deepEqual(await f.rpc('runtime.stop', target), staleControl,
        'pending template preparation cannot restore the old control binding or claim another cleanup');
      assert.equal(answered, false); assert.equal(completions.length, 1);
      assert.equal(f.opens(), 1); assert.deepEqual(rows(), originalRows);
      assert.deepEqual(commands.list(), before);
      release.resolve();
      const captured = await pending as { ok: boolean; value: { launch: { launchId: string; members: { memberId: string; binding: RuntimeBinding | null }[] } } };
      assert.equal(captured.ok, true, JSON.stringify(captured)); assert.deepEqual(await duplicate, captured);
      assert.equal(PreparedRuntimeRecipeTemplates.is(await completions[0]!), true,
        'the real selected callback issues the original nominal proof');
      assert.equal(f.opens(), 1, 'a completed capture does not queue either an original or refused Open');
      const capturedBinding = captured.value.launch.members.find(member => member.memberId === target.memberId)?.binding;
      assert.ok(capturedBinding); assert.notEqual(capturedBinding.runId, f.runtimeBinding.runId);
      assert.equal(runtime.fenced(capturedBinding, tx => tx.get()), undefined);
      const selectedOpen = await f.rpc('runtime.open', target, { commandId: 'TEST-open-after-selected-template' }) as { ok: boolean };
      assert.equal(selectedOpen.ok, true, JSON.stringify(selectedOpen)); assert.equal(f.opens(), 2);
      assert.equal(f.contexts[1]!.profile.provider, 'claude');
      assert.equal(f.contexts[1]!.profile.model, 'TEST-template-model');
      const selectedStop = await f.rpc('runtime.stop', target) as { ok: boolean; value: { phase: string; custody: string } };
      assert.equal(selectedStop.ok, true); assert.equal(selectedStop.value.phase, 'closed');
      assert.equal(selectedStop.value.custody, 'released');
      assert.equal(completions.length, 1);
      assert.equal(eagerTemplates.mock.callCount(), 0); assert.equal(eagerSources.mock.callCount(), 0);
    } finally { release.resolve(); await Promise.allSettled(drained); }
  });

test('two captured teams may share an original run ID without sharing launch ownership', async (t) => {
  const f = await fixture(t, {
    changeProfile(profile) {
      const first = profile.teams[0]!,
        second = structuredClone(first);
      second.binding.teamId = 'TEST-second-team';
      second.binding.teamName = 'test-second-team';
      second.scope.teamId = second.binding.teamId;
      for (const member of second.members)
        if (member.delivery) Object.assign(member.delivery, second.binding);
      profile.teams.push(second);
      const native = structuredClone(profile.runtime!.members[0]!);
      native.teamId = second.binding.teamId;
      native.sessionId = 'TEST-second-session';
      profile.runtime!.members.push(native);
    },
  });
  const binding = { ...f.binding, scope: f.selected.teams[1]!.scope };
  const second = await f.rpc('team.launch.read', {}, { binding });
  assert.equal((second as { ok: boolean }).ok, true, JSON.stringify(second));
  assert.equal(
    ((await f.rpc('runtime.open', { memberId: 'alice-id' }, { binding })) as { ok: boolean }).ok,
    true
  );
  assert.equal(f.opens(), 1);
  assert.equal(f.contexts[0]!.profile.teamId, 'TEST-second-team');
});

test('cold unavailable Team history retains original resources while an independent Team still captures and runs', async (t) => {
  const settleLaunch = observeLaunchPreparations(t);
  const f = await fixture(t, { changeProfile(selected) {
    const first = selected.teams[0]!;
    first.members = first.members.slice(0, 1);
    first.members[0]!.role = 'lead';
    const second = structuredClone(first);
    second.binding = { ...second.binding, teamId: 'TEST-available-team', teamName: 'test-available-team' };
    second.scope = { ...second.scope, teamId: second.binding.teamId };
    for (const member of second.members)
      if (member.delivery) Object.assign(member.delivery, second.binding);
    selected.teams.push(second);
    selected.runtime!.members.push({ ...structuredClone(selected.runtime!.members[0]!),
      teamId: second.binding.teamId, sessionId: 'TEST-available-session' });
  } });
  type Captured = { ok: boolean; value: { launch: {
    launchId: string; rosterRevision: string; members: { binding: RuntimeBinding }[];
  } } };
  const originalRuntime = structuredClone(f.selected.runtime!);
  const prepare = async (binding: typeof f.binding, name: string): Promise<Captured> => {
    const roster = await f.rpc('team.roster.read', {}, { binding }) as { value: TeamRosterConfiguration };
    const saved = await f.rpc('team.roster.replace', {
      expectedRevision: roster.value.revision, members: [],
      savedSettings: { cwd: f.root, providerId: 'anthropic', model: 'TEST-model-' + name,
        prompt: 'TEST retained prompt ' + name },
    }, { binding, commandId: 'TEST-roster-' + name }) as { ok: boolean };
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const captured = await f.rpc('team.launch.capture', { rosterCommandId: 'TEST-roster-' + name },
      { binding, commandId: 'TEST-capture-' + name }) as Captured;
    assert.equal(captured.ok, true, JSON.stringify(captured));
    return captured;
  };
  const start = async (binding: typeof f.binding, captured: Captured, name: string, opens: number) => {
    const opened = await f.rpc('team.launch.start', {
      launchId: captured.value.launch.launchId, rosterRevision: captured.value.launch.rosterRevision,
    }, { binding, commandId: 'TEST-start-' + name }) as { ok: boolean };
    assert.equal(opened.ok, true, JSON.stringify(opened));
    await settleLaunch();
    await eventually(() => f.opens() === opens && f.session().submits.length === 1,
      'one original controlled prompt dispatches for ' + name);
    assert.equal(f.session().submits[0]!.content, 'TEST retained prompt ' + name);
    const original = f.contexts[opens - 1]!.endpoint.binding;
    f.session().finish(0);
    await eventually(() => new FileRuntimeStore(f.root).fenced(original,
      tx => tx.get()?.inputs[0]?.phase === 'terminal'), 'original input settles for ' + name);
    return original;
  };
  const a = await prepare(f.binding, 'A');
  const originalBinding = await start(f.binding, a, 'A', 1);
  f.session().checkpoint = () => ({ ok: true, value: { text: 'TEST controlled original opaque' } });
  const checkpoint = await f.rpc('runtime.checkpoint', { memberId: 'alice-id',
    expectedGeneration: originalBinding.generation, checkpointId: 'TEST-retained-checkpoint' }) as {
    ok: boolean; value: { status: string; reference: string };
  };
  assert.equal(checkpoint.ok, true, JSON.stringify(checkpoint));
  assert.equal(checkpoint.value.status, 'published');
  const stop = await f.rpc('runtime.stop', { memberId: 'alice-id',
    expectedGeneration: originalBinding.generation }) as { ok: boolean };
  assert.equal(stop.ok, true, JSON.stringify(stop));
  const runtime = new FileRuntimeStore(f.root);
  assert.equal(runtime.fenced(originalBinding, tx => tx.get()?.custody), 'released');
  const originalOpaque = JSON.stringify(runtime.readCheckpointPayload(checkpoint.value.reference));
  const ownerStore = new TeamOwnerStore(f.root, f.selected.teams[0]!.binding.teamName);
  const launchPath = join(ownerStore.directory, 'launches', runtimeDigest(a.value.launch.launchId) + '.json');
  const source = JSON.parse(readFileSync(launchPath, 'utf8')).definition.capture;
  const artifactPath = join(ownerStore.directory, 'launches/mcp-recipes',
    runtimeDigest([source.commandId, source.members[0].memberId]) + '.json');
  const artifactBytes = readFileSync(artifactPath, 'utf8');
  const runtimePath = join(f.root, 'runtime-sessions', runtimeDigest({
    backendId: originalBinding.backendId, teamId: originalBinding.teamId, memberId: originalBinding.memberId,
  }), runtimeDigest(normalizeBinding(originalBinding)) + '.json');
  f.selected.runtime!.members = f.selected.runtime!.members.filter(row => row.teamId !== originalBinding.teamId);
  await f.restart();
  const retainedLaunch = readFileSync(launchPath, 'utf8');
  const retainedRuntime = readFileSync(runtimePath, 'utf8');
  assert.equal(f.opens(), 1, 'unavailable original A cannot allocate under B or a replacement seed');
  assert.equal((await f.rpc('team.snapshot', {}) as { ok: boolean }).ok, true);
  assert.equal((await f.rpc('team.tasks.list', {}) as { ok: boolean }).ok, true);
  const rosterA = await f.rpc('team.roster.read', {}) as { ok: boolean; value: TeamRosterConfiguration };
  assert.equal(rosterA.ok, true, 'ordinary saved configuration remains readable');
  for (const [method, payload] of [
    ['runtime.open', { memberId: 'alice-id' }],
    ['team.launch.capture', { rosterCommandId: 'TEST-roster-A' }],
    ['team.launch.start', { launchId: a.value.launch.launchId, rosterRevision: a.value.launch.rosterRevision }],
    ['team.activity.stats.read', { memberName: 'alice' }],
    ['team.roster.replace', { expectedRevision: rosterA.value.revision,
      members: [{ name: 'bob', workflow: 'TEST refused unavailable history mutation' }] }],
  ] as const) {
    assert.deepEqual(await f.rpc(method, payload), { ok: false, code: 'hold', outcome: 'unknown',
      ...(method.startsWith('team.launch.') ? { reason: 'runtime-owner' } : {}) },
      'unavailable history cannot become a fresh executable target: ' + method);
  }
  const bindingB = { ...f.binding, scope: f.selected.teams[1]!.scope };
  const b = await prepare(bindingB, 'B');
  const bindingBRun = await start(bindingB, b, 'B', 2);
  assert.equal(f.contexts[1]!.profile.teamId, bindingB.scope.teamId);
  assert.equal((await f.rpc('runtime.stop', { memberId: 'alice-id',
    expectedGeneration: bindingBRun.generation }, { binding: bindingB }) as { ok: boolean }).ok, true);
  assert.equal(readFileSync(launchPath, 'utf8'), retainedLaunch);
  assert.equal(readFileSync(runtimePath, 'utf8'), retainedRuntime);
  assert.equal(readFileSync(artifactPath, 'utf8'), artifactBytes);
  assert.equal(JSON.stringify(runtime.readCheckpointPayload(checkpoint.value.reference)), originalOpaque);
  assert.equal((await f.dispose()).cleanup, 'completed', 'genuine settled originals allow shutdown');

  // TEST fault removes a previously real, claimed Runtime record only after its owner finished cleanup.
  await f.restart('completed', () => rmSync(runtimePath));
  assert.equal(f.opens(), 2);
  assert.equal((await f.dispose()).cleanup, 'failed', 'missing claimed custody makes Host cleanup fail');
  assert.equal(runtime.fenced(originalBinding, tx => tx.get()), undefined,
    'cleanup must not create an empty Runtime record to replace missing evidence');
  assert.equal(readFileSync(launchPath, 'utf8'), retainedLaunch);
  await f.restart('failed', () => {
    writeFileSync(runtimePath, retainedRuntime);
    f.selected.runtime = structuredClone(originalRuntime);
  });
  assert.equal(f.opens(), 2, 'restoring exact private bytes does not replay the old launch');
  const original = await f.rpc('team.launch.read', { launchId: a.value.launch.launchId }) as {
    ok: boolean; value: { launchId: string };
  };
  assert.equal(original.ok, true, JSON.stringify(original));
  assert.equal(original.value.launchId, a.value.launch.launchId);
  assert.equal(JSON.stringify(runtime.readCheckpointPayload(checkpoint.value.reference)), originalOpaque);

  // Unavailable A must not mask a damaged original MCP artifact from structural preflight.
  await assert.rejects(f.restart('completed', () => {
    f.selected.runtime!.members = f.selected.runtime!.members.filter(row => row.teamId !== originalBinding.teamId);
    writeFileSync(artifactPath, artifactBytes + 'TEST-corrupt');
  }), 'corrupt retained MCP artifact remains a full restore refusal');
  assert.equal(f.opens(), 2);
});

test('a superseded unstarted capture cannot inject its prompt into a newer launch with the same product revision', async (t) => {
  const f = await fixture(t, {
    changeProfile(profile) {
      profile.teams[0]!.members = profile.teams[0]!.members.slice(0, 1);
      profile.teams[0]!.members[0]!.role = 'lead';
      profile.teams[0]!.members[0]!.settings = { cwd: '/TEST/WRONG-lead-cwd' };
    },
  });
  const roster = (await f.rpc('team.roster.read', {})) as { value: TeamRosterConfiguration };
  await f.rpc(
    'team.roster.replace',
    {
      expectedRevision: roster.value.revision,
      members: [],
      savedSettings: { cwd: f.root, prompt: 'TEST prompt must stay on its original launch' },
    },
    { commandId: 'TEST-same-source' }
  );
  const source = { rosterCommandId: 'TEST-same-source' };
  const first = (await f.rpc('team.launch.capture', source, { commandId: 'TEST-capture-A' })) as {
    ok: boolean;
    value: {
      launch: { launchId: string; rosterRevision: string };
      members: { selected: { workspace: string } }[];
    };
  };
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(
    first.value.members[0]!.selected.workspace,
    f.root,
    'global lead cwd overrides stale member cwd'
  );
  const second = await f.rpc('team.launch.capture', source, { commandId: 'TEST-capture-B' });
  assert.equal((second as { ok: boolean }).ok, true, JSON.stringify(second));
  assert.deepEqual(
    await f.rpc(
      'team.launch.start',
      { launchId: first.value.launch.launchId, rosterRevision: first.value.launch.rosterRevision },
      { commandId: 'TEST-stale-start' }
    ),
    { ok: false, code: 'hold', outcome: 'unknown', reason: 'team-owner' }
  );
  const snapshot = (await f.rpc('team.snapshot', {})) as { value: { messages: unknown[] } };
  assert.equal(snapshot.value.messages.length, 0);
  assert.equal(f.opens(), 0);
});

test('saved configuration captures fresh native identities, preserves historical launches and replays after cold restart', async (t) => {
  const settleLaunch = observeLaunchPreparations(t);
  const f = await fixture(t, {
    changeProfile(profile) {
      profile.teams[0]!.members = profile.teams[0]!.members.slice(0, 1);
      profile.teams[0]!.members[0]!.role = 'lead';
    },
  });
  await prepareInitialLaunch(f);
  const original = (await f.rpc('team.launch.read', {})) as {
    value: { launchId: string; rosterRevision: string };
  };
  const before = (await f.rpc('team.roster.read', {})) as { value: TeamRosterConfiguration };
  const source = {
    expectedRevision: before.value.revision,
    members: [],
    savedSettings: {
      cwd: f.root,
      providerId: 'anthropic',
      model: 'TEST-captured-model',
      effort: 'medium',
      fastMode: 'off',
      skipPermissions: false,
      limitContext: true,
      prompt: 'TEST launch prompt',
    },
  };
  assert.equal(
    (
      (await f.rpc('team.roster.replace', source, { commandId: 'TEST-source-roster' })) as {
        ok: boolean;
      }
    ).ok,
    true
  );
  const input = { rosterCommandId: 'TEST-source-roster' };
  assert.deepEqual(await f.rpc('team.launch.capture', input, {
    commandId: 'TEST-explicit-initial-preparation',
  }), { ok: false, code: 'conflict', outcome: 'rejected', reason: 'capture-command' });
  const capture = (await f.rpc('team.launch.capture', input, {
    commandId: 'TEST-capture-original',
  })) as {
    ok: boolean;
    value: {
      launch: { launchId: string; rosterRevision: string; members: { binding: RuntimeBinding }[] };
      members: { selected: { model: string; effort: string; workspace: string } }[];
    };
  };
  assert.equal(capture.ok, true, JSON.stringify(capture));
  assert.notEqual(capture.value.launch.launchId, original.value.launchId);
  assert.equal(capture.value.members[0]!.selected.model, 'TEST-captured-model');
  assert.equal(capture.value.members[0]!.selected.effort, 'medium');
  assert.equal(capture.value.members[0]!.selected.workspace, f.root);
  assert.equal(f.opens(), 0, 'capturing configuration cannot allocate native resources');
  assert.deepEqual(await f.rpc('team.launch.capture', { initial: true }, {
    commandId: 'TEST-capture-original',
  }), { ok: false, code: 'conflict', outcome: 'rejected', reason: 'capture-command' });
  assert.deepEqual(await f.rpc('team.launch.capture', { initial: true }), {
    ok: false, code: 'hold', outcome: 'unknown', reason: 'initial-launch-original',
  }, 'initial preparation cannot switch from the current saved capture to the old descriptor');
  assert.equal(
    ((await f.rpc('team.roster.read', {})) as { value: TeamRosterConfiguration }).value.revision,
    (
      (await f.rpc('team.roster.lookup', {}, { commandId: 'TEST-source-roster' })) as {
        value: { revision: string };
      }
    ).value.revision
  );
  assert.equal(
    (
      (await f.rpc('team.launch.capture', input, {
        commandId: 'TEST-capture-original',
      })) as typeof capture
    ).value.launch.launchId,
    capture.value.launch.launchId
  );
  const start = {
    launchId: capture.value.launch.launchId,
    rosterRevision: capture.value.launch.rosterRevision,
  };
  assert.equal(
    (
      (await f.rpc('team.launch.start', start, { commandId: 'TEST-start-original' })) as {
        ok: boolean;
      }
    ).ok,
    true
  );
  await settleLaunch();
  await eventually(
    () => f.opens() === 1 && f.contexts[0]!.isCurrent(),
    'new captured provider must open'
  );
  const context = f.contexts[0]!;
  await eventually(
    () => f.session().submits.length === 1,
    'saved launch prompt must dispatch through Team/Runtime'
  );
  assert.equal(f.session().submits[0]!.content, 'TEST launch prompt');
  assert.equal(
    (
      (await f.rpc('team.launch.start', start, { commandId: 'TEST-start-original' })) as {
        ok: boolean;
      }
    ).ok,
    true
  );
  assert.equal(
    f.session().submits.length,
    1,
    'original start replay cannot duplicate the launch prompt'
  );
  const firstInput = f.session().submits[0]!;
  f.session().emit({
    kind: 'usage',
    sessionRef: f.session().sessionRef,
    inputId: firstInput.inputId,
    operationRef: firstInput.operationRef,
    inputTokens: 17,
    outputTokens: 9,
  });
  f.session().finish(0);
  await eventually(
    () =>
      new FileRuntimeStore(f.root).fenced(
        context.endpoint.binding,
        (tx) => tx.get()?.inputs[0]?.phase === 'terminal'
      ),
    'launch prompt result must persist'
  );
  assert.equal(context.profile.model, 'TEST-captured-model');
  assert.notEqual(context.profile.sessionId, f.selected.runtime!.members[0]!.sessionId);
  assert.notEqual(context.profile.principalId, 'alice-session');
  assert.notEqual(context.endpoint.binding.generation, '1');
  assert.equal(context.profile.accountBinding, f.selected.runtime!.members[0]!.accountBinding);
  assert.equal(context.profile.provider, 'claude');
  if (context.profile.provider === 'claude') {
    assert.equal(context.profile.nativeOptions!.effort, 'medium');
    assert.equal(context.profile.nativeOptions!.permissionMode, 'default');
    assert.equal(context.profile.nativeOptions!.fastMode, false);
  }
  const readStats = async () => {
    const result = (await f.rpc('team.activity.stats.read', { memberName: 'alice' })) as {
      ok: boolean;
      value: { stats: { generations: number; inputTokens: number | null; outputTokens: number | null } };
    };
    assert.equal(result.ok, true, JSON.stringify(result));
    return {
      generations: result.value.stats.generations,
      inputTokens: result.value.stats.inputTokens,
      outputTokens: result.value.stats.outputTokens,
    };
  };
  const originalStats = { generations: 1, inputTokens: 17, outputTokens: 9 };
  assert.deepEqual(await readStats(), originalStats, 'unused configured recipe is not activity');
  // A second capture while this exact native session is live must hold without switching selection.
  const denied = await f.rpc('team.launch.capture', input, { commandId: 'TEST-second-capture' });
  assert.deepEqual(denied, { ok: false, code: 'hold', outcome: 'unknown', reason: 'runtime-owner' });
  assert.equal(
    ((await f.rpc('team.launch.read', {})) as { value: { launchId: string } }).value.launchId,
    start.launchId
  );
  await f.rpc('runtime.stop', {
    memberId: 'alice-id',
    expectedGeneration: context.endpoint.binding.generation,
  });
  const next = (await f.rpc('team.launch.capture', input, {
    commandId: 'TEST-second-capture',
  })) as typeof capture;
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.notEqual(next.value.launch.launchId, start.launchId);
  assert.equal(context.isCurrent(), false, 'new grants cannot revive the original member context');
  assert.deepEqual(
    await readStats(), originalStats,
    'original closed activity remains readable after a new capture replaces delivery'
  );
  assert.equal(
    (
      (await f.rpc('team.launch.read', { launchId: start.launchId })) as {
        value: { launchId: string };
      }
    ).value.launchId,
    start.launchId
  );
  await f.restart();
  assert.equal(f.opens(), 1, 'cold reconstruction does not allocate a provider');
  assert.deepEqual(await readStats(), originalStats, 'cold reconstruction retains original activity');
  const replay = (await f.rpc('team.launch.capture', input, {
    commandId: 'TEST-second-capture',
  })) as typeof capture;
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.equal(replay.value.launch.launchId, next.value.launch.launchId);
  assert.equal(
    (
      (await f.rpc('team.launch.read', { launchId: start.launchId })) as {
        value: { launchId: string };
      }
    ).value.launchId,
    start.launchId
  );
  assert.equal(
    (
      (await f.rpc(
        'team.launch.capture',
        { rosterCommandId: 'TEST-other-roster' },
        { commandId: 'TEST-second-capture' }
      )) as { code: string }
    ).code,
    'conflict'
  );
  assert.equal(f.opens(), 1);
  const statePath = join(f.root, 'teams', 'test-runtime-host', '.host-owner', 'state.json');
  const state = JSON.parse(readFileSync(statePath, 'utf8')) as {
    grants: { principalId: string; revoked?: boolean }[];
  };
  state.grants.find(grant => grant.principalId === 'human')!.revoked = true;
  writeFileSync(statePath, JSON.stringify(state));
  for (const operation of ['team.activity.stats.read', 'team.activity.logs.read'])
    assert.deepEqual(await f.rpc(operation, { memberName: 'alice' }), {
      ok: false, code: 'forbidden', outcome: 'rejected',
    }, 'retained saved-capture history still requires the current human read grant');
  assert.equal(f.opens(), 1, 'cold historical reads and refusal cannot allocate a provider');
});

for (const cleanup of ['confirmed', 'unknown'] as const)
test(`Stop during an unfinished turn relaunches only after confirmed cleanup: ${cleanup}`, async (t) => {
  const settleLaunch = observeLaunchPreparations(t);
  const f = await fixture(t, {
    changeProfile(profile) {
      profile.teams[0]!.members = profile.teams[0]!.members.slice(0, 1);
      profile.teams[0]!.members[0]!.role = 'lead';
    },
  });
  await prepareInitialLaunch(f);
  // Saving settings is part of Relaunch; it must also accept the stopped member.
  const save = async (rosterCommandId: string, model: string) => {
    const roster = (await f.rpc('team.roster.read', {})) as { value: TeamRosterConfiguration };
    const saved = await f.rpc('team.roster.replace', {
      expectedRevision: roster.value.revision,
      members: [],
      savedSettings: { cwd: f.root, providerId: 'anthropic', model,
        effort: 'medium', limitContext: true, prompt: 'TEST launch prompt' },
    }, { commandId: rosterCommandId }) as { ok: boolean };
    assert.equal(saved.ok, true, JSON.stringify(saved));
  };
  const capture = (commandId: string, rosterCommandId: string) =>
    f.rpc('team.launch.capture', { rosterCommandId }, { commandId }) as Promise<{
      ok: boolean; value: { launch: { launchId: string; rosterRevision: string } } }>;
  const launch = async (commandId: string, rosterCommandId: string) => {
    const captured = await capture(commandId, rosterCommandId);
    assert.equal(captured.ok, true, JSON.stringify(captured));
    const started = (await f.rpc('team.launch.start', {
      launchId: captured.value.launch.launchId, rosterRevision: captured.value.launch.rosterRevision,
    }, { commandId: commandId + '-start' })) as { ok: boolean };
    assert.equal(started.ok, true, JSON.stringify(started));
    await settleLaunch();
  };
  await save('TEST-source-roster', 'TEST-captured-model');
  await launch('TEST-capture-original', 'TEST-source-roster');
  await eventually(() => f.opens() === 1 && f.session().submits.length === 1,
    'the launch prompt dispatches to the original session');
  const original = f.contexts[0]!.endpoint.binding;
  f.session().cleanup = cleanup;
  // The turn is still running when the user stops the team: its result never arrives.
  await f.rpc('runtime.stop', { memberId: 'alice-id', expectedGeneration: original.generation });
  const stopped = new FileRuntimeStore(f.root).fenced(original, (tx) => tx.get())!;
  assert.equal(stopped.inputs[0]?.phase, 'unknown', 'the interrupted turn keeps its honest outcome');
  if (cleanup === 'unknown') {
    assert.equal(stopped.custody, 'unknown');
    assert.deepEqual(await capture('TEST-capture-relaunch', 'TEST-source-roster'),
      { ok: false, code: 'hold', outcome: 'unknown', reason: 'runtime-owner' },
      'a process that may still write keeps its member held');
    assert.equal(f.opens(), 1);
    return;
  }
  assert.equal(stopped.phase, 'closed');
  assert.equal(stopped.custody, 'released');
  await save('TEST-relaunch-roster', 'TEST-relaunch-model');
  await launch('TEST-capture-relaunch', 'TEST-relaunch-roster');
  await eventually(() => f.opens() === 2 && f.contexts.at(-1)!.isCurrent(),
    'the relaunched member opens a new session');
  assert.notEqual(f.contexts.at(-1)!.endpoint.binding.runId, original.runId);
  assert.equal(new FileRuntimeStore(f.root).fenced(original, (tx) => tx.get())?.inputs[0]?.phase,
    'unknown', 'relaunch never rewrites or replays the original uncertain turn');
});

test('capture rejects stale product sources, missing recipes and protected args before native allocation', async (t) => {
  const f = await fixture(t, {
    changeProfile(profile) {
      profile.teams[0]!.members[0]!.role = 'lead';
    },
  });
  const before = (await f.rpc('team.roster.read', {})) as { value: TeamRosterConfiguration };
  const source = {
    expectedRevision: before.value.revision,
    members: [{ name: 'bob' }],
    savedSettings: { cwd: f.root },
  };
  await f.rpc('team.roster.replace', source, { commandId: 'TEST-missing-recipe-source' });
  assert.deepEqual(
    await f.rpc(
      'team.launch.capture',
      { rosterCommandId: 'TEST-missing-recipe-source' },
      { commandId: 'TEST-no-recipe' }
    ),
    { ok: false, code: 'invalid', outcome: 'rejected', reason: 'runtime-recipe-unconfigured' }
  );
  const current = (await f.rpc('team.roster.read', {})) as { value: TeamRosterConfiguration };
  await f.rpc(
    'team.roster.replace',
    {
      expectedRevision: current.value.revision,
      members: [],
      savedSettings: { cwd: f.root, extraCliArgs: '--mcp-config=/TEST/foreign' },
    },
    { commandId: 'TEST-next-source' }
  );
  assert.deepEqual(
    await f.rpc(
      'team.launch.capture',
      { rosterCommandId: 'TEST-missing-recipe-source' },
      { commandId: 'TEST-stale-source' }
    ),
    { ok: false, code: 'conflict', outcome: 'rejected', reason: 'capture-source-revision' }
  );
  assert.deepEqual(
    await f.rpc(
      'team.launch.capture',
      { rosterCommandId: 'TEST-next-source' },
      { commandId: 'TEST-unsupported' }
    ),
    {
      ok: false,
      code: 'invalid',
      outcome: 'rejected',
      reason: 'runtime-extra-args-invalid',
    }
  );
  assert.deepEqual(await f.rpc('team.launch.read', {}), { ok: true, value: null });
  assert.equal(f.opens(), 0);
});

test('NDJSON saved roster edits preserve product APIs across stale runtime capture/restart without allocation', async (t) => {
  const f = await fixture(t, {
    changeProfile: (profile) => {
      profile.teams[0]!.members[0]!.role = 'lead';
    },
  });
  const initial = (await f.rpc('team.roster.read', {})) as {
    ok: boolean;
    value: TeamRosterConfiguration;
  };
  assert.equal(initial.ok, true);
  const payload = {
    expectedRevision: initial.value.revision,
    members: [
      { name: 'bob', workflow: 'TEST roster instructions', providerId: 'codex', fastMode: 'off' },
      { name: 'new-worker' },
    ],
  };
  const receipt = await f.rpc('team.roster.replace', payload, { commandId: 'TEST-roster-publish' });
  assert.equal((receipt as { ok: boolean }).ok, true);
  assert.deepEqual(
    await f.rpc('team.roster.lookup', {}, { commandId: 'TEST-roster-publish' }),
    receipt
  );
  assert.deepEqual(
    await f.rpc('team.roster.replace', payload, { commandId: 'TEST-roster-publish' }),
    receipt
  );
  const saved = (await f.rpc('team.roster.read', {})) as { value: TeamRosterConfiguration };
  assert.deepEqual(
    saved.value.members.map((member) => member.name),
    ['alice', 'bob', 'new-worker']
  );
  assert.equal(saved.value.members[1]!.settings.fastMode, 'off');
  const snapshot = (await f.rpc('team.snapshot', {})) as { value: { members: { name: string }[] } };
  assert.deepEqual(
    snapshot.value.members.map((member) => member.name),
    ['alice', 'bob', 'new-worker']
  );
  assert.equal(
    ((await f.rpc('runtime.open', { memberId: 'alice-id' })) as { ok: boolean }).ok,
    false,
    'old native capture cannot launch changed product settings'
  );
  assert.equal(f.opens(), 0);
  assert.deepEqual(
    await f.rpc('team.launch.read', {}),
    { ok: true, value: null },
    'warm current selection never exposes detached old targets'
  );
  assert.deepEqual(await f.rpc('team.launch.configuration.read', {}), { ok: true, value: null });
  await f.restart();
  assert.deepEqual(await f.rpc('team.roster.read', {}), saved);
  assert.deepEqual(await f.rpc('team.launch.configuration.read', {}), { ok: true, value: null });
  const task = await f.rpc(
    'team.execute',
    { operation: 'task.create', payload: { subject: 'Saved team remains editable', owner: 'bob' } },
    { commandId: 'TEST-roster-task' }
  );
  assert.equal((task as { ok: boolean }).ok, true);
  const next = (await f.rpc('team.roster.read', {})) as { value: TeamRosterConfiguration };
  assert.equal(
    (
      (await f.rpc(
        'team.roster.replace',
        { expectedRevision: next.value.revision, members: [{ name: 'bob' }] },
        { commandId: 'TEST-roster-after-restart' }
      )) as { ok: boolean }
    ).ok,
    true
  );
  assert.equal(f.opens(), 0);
});


test('first saved-only Host roster capture excludes only its own opening and retains exact replay', async (t) => {
  const f = await fixture(t, {
    changeProfile(selected) {
      const team = selected.teams[0]!, template = selected.runtime!.members[0]!;
      team.members[0]!.role = 'lead';
      for (const member of team.members) delete member.delivery;
      team.savedSettings = { cwd: template.cwd, providerId: 'anthropic' };
      selected.runtime!.members = [];
      selected.runtime!.providerTemplates = [template];
    },
  });
  const before = (await f.rpc('team.roster.read', {})) as { value: TeamRosterConfiguration };
  assert.equal(before.value.savedSettings?.allowExperimentalLocalModels, undefined);
  const payload = {
    expectedRevision: before.value.revision,
    members: before.value.members.filter(member => member.role !== 'lead')
      .map(member => ({ name: member.name, ...member.settings })),
    savedSettings: { ...before.value.savedSettings!, allowExperimentalLocalModels: false },
  };
  const proof = t.mock.method(RuntimeTeamCoordinator.prototype, 'assertRosterEditable');
  const commandId = 'TEST-first-saved-roster';
  const receipt = await f.rpc('team.roster.replace', payload, {
    commandId, liveRoster: { phase: 'capture', remainingMs: 100_000 },
  }) as LiveRosterResponse;
  assert.ok(receipt.ok && 'value' in receipt, JSON.stringify(receipt));
  const calls = proof.mock.calls.filter(call => call.arguments[0] === f.binding.scope.teamId);
  assert.equal(calls.length, 2, 'both original Runtime guards execute');
  assert.ok(calls[0]!.arguments[2] instanceof Promise);
  assert.equal(calls[1]!.arguments[2], calls[0]!.arguments[2], 'the inner guard retains the exact original opening');
  proof.mock.restore();
  const after = await f.rpc('team.roster.read', {}) as { value: TeamRosterConfiguration };
  assert.equal(after.value.savedSettings?.allowExperimentalLocalModels, false);
  assert.notEqual(after.value.revision, before.value.revision);
  assert.equal(f.opens(), 0);
  assert.equal(f.contexts.length, 0, 'saving the original roster allocates no native provider');
  assert.deepEqual(await f.rpc('team.roster.replace', payload, {
    commandId, liveRoster: { phase: 'capture', remainingMs: 100_000 },
  }), receipt);
  assert.deepEqual(await f.rpc('team.roster.lookup', { expected: payload }, {
    commandId, liveRoster: { phase: 'read' },
  }), receipt);
  await f.restart();
  assert.deepEqual(await f.rpc('team.roster.read', {}), { ok: true, value: after.value });
  assert.deepEqual(await f.rpc('team.roster.lookup', { expected: payload }, {
    commandId, liveRoster: { phase: 'read' },
  }), receipt);
  assert.equal(f.opens(), 0);
});

test('NDJSON roster replacement refuses live allocation, then saves only after confirmed stop', async (t) => {
  const f = await fixture(t, {
    changeProfile: (profile) => {
      profile.teams[0]!.members[0]!.role = 'lead';
    },
  });
  const initial = (await f.rpc('team.roster.read', {})) as { value: TeamRosterConfiguration };
  assert.equal(
    ((await f.rpc('runtime.open', { memberId: 'alice-id' })) as { ok: boolean }).ok,
    true
  );
  const payload = {
    expectedRevision: initial.value.revision,
    members: [{ name: 'bob', model: 'TEST-new-model' }],
  };
  assert.deepEqual(await f.rpc('team.roster.replace', payload, { commandId: 'TEST-live-edit' }), {
    ok: false,
    code: 'hold',
    outcome: 'unknown',
  });
  assert.deepEqual(await f.rpc('team.roster.read', {}), { ok: true, value: initial.value });
  assert.deepEqual(await f.rpc('team.roster.lookup', {}, { commandId: 'TEST-live-edit' }), {
    ok: true,
    value: null,
  });
  const sent = (await f.rpc(
    'team.execute',
    {
      operation: 'message.send',
      payload: { to: 'alice', text: 'TEST complete before settings edit' },
    },
    { commandId: 'TEST-roster-prior-message' }
  )) as { value: CommandReceipt };
  await eventually(
    () => f.session().submits.length === 1,
    'original input reaches the controlled provider'
  );
  const input = f.session().submits[0]!;
  f.session().emit({
    kind: 'result',
    sessionRef: f.session().sessionRef,
    inputId: input.inputId,
    operationRef: input.operationRef,
    outcome: 'succeeded',
  });
  const runtimeStore = new FileRuntimeStore(f.root);
  await eventually(
    () => runtimeStore.fenced(f.runtimeBinding, (tx) => tx.get()?.inputs[0]?.phase === 'terminal'),
    'Runtime owns the terminal fact'
  );
  const cached = JSON.parse(
    readFileSync(
      join(
        f.root,
        'teams',
        f.selected.teams[0]!.binding.teamName,
        '.host-owner',
        'outbox',
        sent.value.effects.deliveryId + '.json'
      ),
      'utf8'
    )
  ) as { phase: string; runtimeReceipt: { phase: string } };
  assert.equal(cached.phase, 'admitted');
  assert.equal(
    cached.runtimeReceipt.phase,
    'admitted',
    'immutable admission is not a live input status cache'
  );
  await f.rpc('runtime.stop', { memberId: 'alice-id' });
  assert.equal(
    (
      (await f.rpc('team.roster.replace', payload, { commandId: 'TEST-live-edit' })) as {
        ok: boolean;
      }
    ).ok,
    true
  );
  assert.equal(f.opens(), 1);
  await f.restart();
  assert.equal(
    ((await f.rpc('team.roster.read', {})) as { value: TeamRosterConfiguration }).value.members[1]!
      .settings.model,
    'TEST-new-model'
  );
  assert.equal(f.opens(), 1);

  const live = await fixture(t, {
    independentProviders: true,
    changeProfile(selected) {
      const team = selected.teams[0]!, original = selected.runtime!.members[0]!;
      original.limits = { ...original.limits, timeoutMs: 30000 };
      original.capturedMcpServers = {}; // Original empty allowlist is captured before the live owner.
      team.members[0]!.role = 'lead';
      team.savedSettings = { cwd: original.cwd, providerId: 'anthropic' };
      team.members[1]!.delivery = { ...team.members[0]!.delivery!, memberId: 'bob-id' };
      team.grants.push({ principalId: 'TEST-bob-session', memberName: 'bob',
        permissions: ['read', 'task.write', 'message.write'] });
      selected.runtime!.members.push({ ...structuredClone(original), memberId: 'bob-id',
        principalId: 'TEST-bob-session', sessionId: 'TEST-bob-session' });
      selected.runtime!.providerTemplates = [structuredClone(original)];
    },
  });
  const ready = await live.rpc('runtime.read', { memberId: 'alice-id' }) as { ok: boolean };
  assert.equal(ready.ok, true, JSON.stringify(ready));
  assert.equal(live.opens(), 0, 'the original source initializer allocates no Runtime');
  for (const memberId of ['alice-id', 'bob-id']) {
    const opened = await live.rpc('runtime.open', { memberId }) as { ok: boolean; value: { nativeReady: boolean; attached: boolean } };
    assert.equal(opened.ok, true, JSON.stringify(opened));
    assert.equal(opened.value.nativeReady, true); assert.equal(opened.value.attached, true);
  }
  const originalPeers = live.contexts.map(context => ({ binding: normalizeBinding(context.endpoint.binding),
    config: structuredClone(context.request), profile: structuredClone(context.profile) }));
  const roster = async () => (await live.rpc('team.roster.read', {}) as { value: TeamRosterConfiguration }).value;
  const first = await roster(), initialOpens = live.opens();
  const member = { name: 'charlie', model: 'TEST-live-model', role: 'TEST reviewer', workflow: 'TEST live workflow' };
  const replacement = (value: TeamRosterConfiguration, include: boolean) => ({ expectedRevision: value.revision,
    members: [...value.members.filter(row => row.role !== 'lead' && row.name !== member.name)
      .map(row => ({ name: row.name, ...row.settings })), ...(include ? [member] : [])] });
  const command = async (commandId: string, payload: unknown, liveRoster: LiveRosterPrivateInput) =>
    await live.rpc(liveRoster.phase === 'read' ? 'team.roster.lookup' : 'team.roster.replace',
      liveRoster.phase === 'read' ? { expected: payload } : payload, { commandId, liveRoster }) as LiveRosterResponse;
  const addPayload = replacement(first, true), addId = 'TEST-live-add';
  const captured = await command(addId, addPayload, { phase: 'capture', remainingMs: 100_000 });
  assert.ok(captured.ok && 'liveRosterCapture' in captured);
  assert.equal(live.opens(), initialOpens, 'actual target capture precedes every new provider allocation');
  assert.deepEqual(await roster(), first);
  const originalStore = new TeamOwnerStore(live.root, live.selected.teams[0]!.binding.teamName);
  const originalLaunchPath = join(originalStore.directory, 'launches',
    runtimeDigest(captured.liveRosterCapture.launchId) + '.json');
  const capturedBytes = readFileSync(originalLaunchPath, 'utf8');
  const capturedRecord = JSON.parse(capturedBytes) as TeamLaunchRecord;
  const capturedMember = capturedRecord.liveMembership!.find(value => value.intent.commandId === addId)!.selected!;
  assert.ok(capturedMember.configurationIdentity && capturedMember.baseConfigurationIdentity);
  assert.deepEqual(capturedMember.configurationIdentity, capturedMember.baseConfigurationIdentity);
  assert.deepEqual(captured.liveRosterCapture.target.configurationIdentity, capturedMember.configurationIdentity);
  const capturedBinding = normalizeBinding(capturedMember.binding!);
  const originalBindings = new FileTeamRuntimeBindings(originalStore);
  assert.deepEqual(originalBindings.current(capturedBinding), {
    binding: capturedBinding, skipped: false, workAllowed: false, generation: capturedMember.runtimeGeneration,
    configurationDigest: capturedMember.configurationDigest, baseConfigurationDigest: capturedMember.baseConfigurationDigest,
    configurationIdentity: capturedMember.configurationIdentity, baseConfigurationIdentity: capturedMember.baseConfigurationIdentity,
  });
  for (const key of ['backendId', 'teamId', 'generation'] as const)
    assert.throws(() => originalBindings.current({ ...capturedBinding, [key]: 'TEST-foreign' }), { code: 'hold' });
  assert.throws(() => originalBindings.current(capturedBinding, 'cp1-' + 'a'.repeat(64)), { code: 'hold' });
  assert.equal(readFileSync(originalLaunchPath, 'utf8'), capturedBytes);
  assert.equal(live.opens(), initialOpens, 'captured metadata reads confer no factory authority');
  const pending = await command(addId, addPayload, { phase: 'capture', remainingMs: 100_000 });
  assert.deepEqual(pending, captured, 'same capture replay returns the exact original continuation view');
  assert.deepEqual(await command(addId, addPayload, { phase: 'continue', captureDigest: 'f'.repeat(64), remainingMs: 100_000 }), pending);
  assert.equal(readFileSync(originalLaunchPath, 'utf8'), capturedBytes);
  assert.deepEqual(await roster(), first);
  assert.equal(live.opens(), initialOpens, 'neither replay nor a foreign capture admits native work');
  const accepted = await command(addId, addPayload, { phase: 'continue',
    captureDigest: captured.liveRosterCapture.captureDigest, remainingMs: 100_000 });
  if (!(accepted.ok && 'value' in accepted)) {
    const directory = join(live.root, 'teams', live.selected.teams[0]!.binding.teamName, '.host-owner');
    const originalState = JSON.parse(readFileSync(join(directory, 'state.json'), 'utf8'));
    const originalLaunch = JSON.parse(readFileSync(join(directory, 'launches',
      runtimeDigest(captured.liveRosterCapture.launchId) + '.json'), 'utf8'));
    const decision = originalState.rosterCommands.find((value: { commandId: string }) => value.commandId === addId)?.liveMembership;
    const selection = originalLaunch.liveMembership?.find((value: { intent: { commandId: string } }) => value.intent.commandId === addId);
    const target = originalLaunch.members.find((value: { memberId: string }) => value.memberId === captured.liveRosterCapture.target.memberId);
    const attempt = target?.attempts.at(-1);
    t.diagnostic(JSON.stringify({ liveAdd: { response: accepted, opens: live.opens(), providers: live.contexts.length,
      ownerPhase: decision?.phase, publication: !!decision?.publication, compensation: !!decision?.compensation,
      rejection: decision?.rejection, launchPhase: selection?.phase, targetAttempt: attempt && {
        status: attempt.status, reason: attempt.reason, claimed: attempt.claimed, nativeReady: attempt.nativeReady,
        contextApplied: attempt.contextApplied, usable: attempt.usable } } }));
  }
  assert.ok(accepted.ok && 'value' in accepted, JSON.stringify(accepted));
  assert.equal(originalBindings.current(capturedBinding)!.workAllowed, true);
  assert.equal(live.opens(), initialOpens + 1);
  assert.deepEqual(await command(addId, addPayload, { phase: 'continue',
    captureDigest: captured.liveRosterCapture.captureDigest, remainingMs: 100_000 }), accepted);
  const added = await roster(), target = added.members.find(row => row.name === member.name)!;
  assert.equal(target.memberId, captured.liveRosterCapture.target.memberId);
  const firstTarget = live.contexts.at(-1)!, oldBinding = normalizeBinding(firstTarget.endpoint.binding);
  const firstDriver = live.session();
  assert.equal(firstTarget.profile.model, member.model);
  const sentLiveTarget = await live.rpc('team.execute', { operation: 'message.send', payload: { to: member.name, text: 'TEST live target input' } }) as { ok: boolean };
  assert.equal(sentLiveTarget.ok, true, JSON.stringify(sentLiveTarget));
  await eventually(() => firstDriver.submits.length === 1, 'only the new target consumes its original input');
  const liveInput = firstDriver.submits[0]!;
  firstDriver.emit({ kind: 'text', sessionRef: firstDriver.sessionRef,
    inputId: liveInput.inputId, operationRef: liveInput.operationRef, messageRef: 'TEST-live-member-reply',
    block: 0, phase: 'complete', text: 'TEST live member reply' });
  firstDriver.finish(0);
  const store = new FileRuntimeStore(live.root);
  await eventually(() => store.fenced(oldBinding, tx => tx.get()?.inputs[0]?.phase === 'terminal'), 'target input is terminal before Remove');
  await eventually(() => originalStore.fenced(() =>
    originalStore.read<DeliveryIntent>('outbox/' + liveInput.inputId + '.json')?.phase === 'admitted'),
    'the original human direct input is acknowledged before reading its retained reply');
  const livePage = await live.rpc('team.messages.page', {}) as {
    ok: boolean; value: { messages: { from: string; text: string; source?: string }[] } };
  assert.equal(livePage.ok, true, JSON.stringify(livePage));
  assert.equal(livePage.value.messages.filter(row => row.from === member.name &&
    row.text === 'TEST live member reply' && row.source === 'runtime_delivery').length, 1,
  'actual Add target observation publishes its retained reply through the original conversation page');
  assert.equal(live.opens(), initialOpens + 1, 'reading the live conversation allocates no replacement');
  const removed = await command('TEST-live-remove', replacement(added, false), { phase: 'capture', remainingMs: 100_000 });
  assert.ok(removed.ok && 'value' in removed);
  const afterRemove = await roster();
  assert.equal(afterRemove.members.some(row => row.memberId === target.memberId), false);
  assert.equal(afterRemove.removedMembers.find(row => row.name === member.name)?.memberId, target.memberId);
  assert.equal(firstDriver.closeCalls, 1);
  assert.equal(store.fenced(oldBinding, tx => tx.get()?.custody), 'released');
  assert.equal(live.opens(), initialOpens + 1, 'Remove allocates no replacement');
  const configuration = await live.rpc('team.launch.configuration.read', {}) as {
    value: { members: { memberId: string; selected: unknown }[] } };
  assert.equal(configuration.value.members.find(row => row.memberId === target.memberId)?.selected, null);
  assert.equal(configuration.value.members.length, 3, 'historical row is retained without a runnable selection');
  for (const peer of originalPeers)
    assert.ok(configuration.value.members.find(row => row.memberId === peer.binding.memberId)?.selected,
      'an allocated original peer retains its current selectable configuration');
  const restorePayload = replacement(afterRemove, true), restoreId = 'TEST-live-restore';
  const restoreCapture = await command(restoreId, restorePayload, { phase: 'capture', remainingMs: 100_000 });
  assert.ok(restoreCapture.ok && 'liveRosterCapture' in restoreCapture);
  const restored = await command(restoreId, restorePayload, { phase: 'continue',
    captureDigest: restoreCapture.liveRosterCapture.captureDigest, remainingMs: 100_000 });
  assert.ok(restored.ok && 'value' in restored);
  assert.equal(live.opens(), initialOpens + 2);
  const restoredTarget = live.contexts.at(-1)!, newBinding = normalizeBinding(restoredTarget.endpoint.binding);
  assert.equal(newBinding.memberId, oldBinding.memberId);
  assert.notEqual(newBinding.generation, oldBinding.generation);
  assert.notEqual(restoredTarget.profile.principalId, firstTarget.profile.principalId);
  assert.notEqual(restoredTarget.profile.sessionId, firstTarget.profile.sessionId);
  assert.ok(restoredTarget.profile.generation > firstTarget.profile.generation);
  assert.deepEqual(await live.rpc('runtime.stop', { memberId: target.memberId, expectedGeneration: oldBinding.generation }),
    { ok: false, code: 'forbidden', outcome: 'rejected' });
  assert.equal(live.session().closeCalls, 0, 'stale target authority cannot close the restored generation');
  assert.equal(firstDriver.closeCalls, 1, 'retained historical control cannot close the released provider again');
  for (const [index, peer] of originalPeers.entries()) {
    assert.deepEqual(live.contexts[index]!.request, peer.config);
    assert.deepEqual(live.contexts[index]!.profile, peer.profile);
    assert.equal(store.fenced(peer.binding, tx => tx.get()?.phase), 'allocated');
    assert.equal(live.sessions[index]!.closeCalls, 0, 'live membership leaves every original peer attached');
  }
  const finalRoster = await roster();
  await live.restart();
  assert.deepEqual(await command(addId, addPayload, { phase: 'read' }), accepted);
  assert.deepEqual(await command(restoreId, restorePayload, { phase: 'read' }), restored);
  assert.deepEqual(await command(restoreId, restorePayload, { phase: 'continue',
    captureDigest: restoreCapture.liveRosterCapture.captureDigest, remainingMs: 100_000 }), restored);
  assert.deepEqual(await roster(), finalRoster);
  assert.equal(live.opens(), initialOpens + 2, 'cold retained outcomes cannot repeat native attachment');
});

/** A live Anthropic lead (alice) with one edited member (bob); `failing` models never become ready. */
async function liveMemberEditFixture(t: TestContext, failing: Record<string, CloseReceipt['cleanup']> = {},
  history = false, onCleanup?: () => void | Promise<void>,
  beforeOpen?: (context: MemberProviderContext) => void | Promise<void>) {
  const live: Awaited<ReturnType<typeof fixture>> = await fixture(t, {
    independentProviders: true,
    ...(history ? { checkpointHistory: true } : {}),
    ...(onCleanup ? { onCleanup } : {}),
    async onOpen(context) {
      await beforeOpen?.(context);
      const cleanup = failing[context.profile.model];
      if (!cleanup) return;
      const session = live.sessions[live.contexts.indexOf(context)]!;
      session.cleanup = cleanup;
      session.checkReadiness = async () => ({ ok: false, code: 'unavailable' });
    },
    changeProfile(selected) {
      const team = selected.teams[0]!, original = selected.runtime!.members[0]!;
      original.limits = { ...original.limits, timeoutMs: 30000 };
      original.capturedMcpServers = {};
      team.members[0]!.role = 'lead';
      team.savedSettings = { cwd: original.cwd, providerId: 'anthropic' };
      team.members[1]!.delivery = { ...team.members[0]!.delivery!, memberId: 'bob-id' };
      team.grants.push({ principalId: 'TEST-bob-session', memberName: 'bob',
        permissions: ['read', 'task.write', 'message.write'] });
      selected.runtime!.members.push({ ...structuredClone(original), memberId: 'bob-id',
        principalId: 'TEST-bob-session', sessionId: 'TEST-bob-session' });
      selected.runtime!.providerTemplates = [structuredClone(original)];
    },
  });
  for (const memberId of ['alice-id', 'bob-id'])
    assert.equal((await live.rpc('runtime.open', { memberId }) as { ok: boolean }).ok, true);
  const roster = async () => (await live.rpc('team.roster.read', {}) as { value: TeamRosterConfiguration }).value;
  const bob = async () => (await roster()).members.find(row => row.memberId === 'bob-id')!;
  const edit = (value: TeamRosterConfiguration, settings: { model?: string; role?: string;
    providerId?: 'codex'; isolation?: 'worktree' }, relaunch = true) => ({
    expectedRevision: value.revision,
    members: value.members.filter(row => row.role !== 'lead')
      .map(row => ({ name: row.name, ...row.settings, ...(row.name === 'bob' ? settings : {}) })),
    ...(relaunch ? { memberSettingsRelaunch: {
      memberName: 'bob', targetKind: 'member' as const,
      expectedFingerprint: value.members.find(row => row.name === 'bob')!.settingsFingerprint!,
      expectedTeamSettingsFingerprint: value.revision,
      baseline: value.members.map(row => ({ memberName: row.name, expectedFingerprint: row.settingsFingerprint! })),
      model: settings.model ?? value.members.find(row => row.name === 'bob')!.settings.model ?? null, effort: null,
    } } : {}),
  });
  const command = async (commandId: string, payload: unknown, liveRoster: LiveRosterPrivateInput) =>
    await live.rpc(['read', 'settle'].includes(liveRoster.phase) ? 'team.roster.lookup' : 'team.roster.replace',
      ['read', 'settle'].includes(liveRoster.phase) ? { expected: payload } : payload,
      { commandId, liveRoster }) as LiveRosterResponse;
  const capture = async (commandId: string, payload: unknown) => {
    const captured = await command(commandId, payload, { phase: 'capture', remainingMs: 100_000 });
    assert.ok(captured.ok && 'liveRosterCapture' in captured, JSON.stringify(captured));
    return captured.liveRosterCapture;
  };
  const resume = (commandId: string, payload: unknown, captureDigest: string) =>
    command(commandId, payload, { phase: 'continue', captureDigest, remainingMs: 100_000 });
  const launch = async () => (await live.rpc('team.launch.read', {}) as { value: { launchId: string;
    rosterRevision: string; members: { memberId: string; binding: RuntimeBinding | null;
      attempt: { attemptId: string; status: string; noAllocation: boolean } }[] } }).value;
  const restartBob = async (commandId: string) => {
    const current = await launch(), target = current.members.find(row => row.memberId === 'bob-id')!;
    const action = { launchId: current.launchId, rosterRevision: current.rosterRevision, memberId: 'bob-id',
      expectedGeneration: target.binding!.generation, action: 'restart' };
    for (const operation of ['prepare', 'execute']) {
      const result = await live.rpc('team.member.action.' + operation, action, { commandId }) as { ok: boolean };
      assert.equal(result.ok, true, operation + ': ' + JSON.stringify(result));
    }
  };
  return { live, roster, bob, edit, command, capture, resume, launch, restartBob };
}

test('live settings edit restarts only the edited member and refuses stale intent before any effect', async t => {
  const f = await liveMemberEditFixture(t), { live } = f;
  const stale = await f.roster(), opens = live.opens();
  // Authored text without a relaunch intent saves in place, exactly as an ordinary role edit.
  const authored = await f.command('TEST-role-only', f.edit(stale, { role: 'Reviewer' }, false),
    { phase: 'capture', remainingMs: 100_000 });
  assert.ok(authored.ok && 'value' in authored, JSON.stringify(authored));
  assert.equal(live.opens(), opens); assert.equal(live.sessions[1]!.closeCalls, 0);
  const first = await f.roster();
  const refused = [
    f.edit(stale, { model: 'TEST-stale' }),
    // A current revision cannot carry fingerprints read before the other edit.
    { ...f.edit(first, { model: 'TEST-stale' }),
      memberSettingsRelaunch: f.edit(stale, { model: 'TEST-stale' }).memberSettingsRelaunch },
  ];
  for (const [index, payload] of refused.entries())
    assert.deepEqual(await f.command('TEST-stale-' + index, payload, { phase: 'capture', remainingMs: 100_000 }),
      { ok: false, code: 'conflict', outcome: 'rejected' });
  assert.deepEqual(await f.roster(), first); assert.equal(live.sessions[1]!.closeCalls, 0);

  const payload = f.edit(first, { model: 'TEST-new-model' }), id = 'TEST-live-update';
  const captured = await f.capture(id, payload);
  assert.equal(live.sessions[1]!.closeCalls, 0, 'capture leaves the current generation running');
  const accepted = await f.resume(id, payload, captured.captureDigest);
  assert.ok(accepted.ok && 'value' in accepted, JSON.stringify(accepted));
  assert.deepEqual(await f.resume(id, payload, captured.captureDigest), accepted, 'replay repeats no restart');
  assert.equal(live.opens(), opens + 1);
  assert.equal(live.contexts.at(-1)!.profile.model, 'TEST-new-model');
  assert.equal(live.sessions[1]!.closeCalls, 1); assert.equal(live.sessions[0]!.closeCalls, 0);
  const saved = await f.bob();
  assert.equal(saved.settings.model, 'TEST-new-model'); assert.equal(saved.settings.role, 'Reviewer');
  assert.equal((await f.launch()).members.find(row => row.memberId === 'bob-id')!.attempt.status, 'ready');
  const receipt = await live.rpc('team.roster.lookup', { expected: payload }, { commandId: id }) as {
    ok: boolean; value: { settingsFingerprint?: string } };
  assert.equal(receipt.value.settingsFingerprint, saved.settingsFingerprint,
    'the editor can confirm its save from the original receipt');

  // A second edit starts from the updated generation, and a captured one survives a Host replacement.
  const next = f.edit(await f.roster(), { model: 'TEST-second-model' });
  const second = await f.capture('TEST-second-update', next);
  await live.restart();
  const settled = await f.command('TEST-second-update', next, { phase: 'settle', captureDigest: second.captureDigest });
  assert.equal(!settled.ok && settled.outcome, 'rejected', JSON.stringify(settled));
  assert.equal((await f.bob()).settings.model, 'TEST-new-model', 'an uncontinued edit keeps the old settings');
  assert.equal(live.opens(), opens + 1);
});

test('members stay editable and restartable after the lead changed model, and new ones inherit it', async t => {
  const owners = leadOwners(t, 'alice-id'), f = await liveMemberEditFixture(t), { live } = f;
  await live.rpc('runtime.read', { memberId: 'alice-id' });
  const record = (id: string, model: string) => recordLeadRuntime(owners.lead().team, owners.lead().binding, id, { model });
  const apply = async (id: string, payload: unknown) => {
    const captured = await f.capture(id, payload), result = await f.resume(id, payload, captured.captureDigest);
    assert.ok(result.ok && 'value' in result, JSON.stringify(result));
  };
  const bobReady = async () => assert.equal(
    (await f.launch()).members.find(row => row.memberId === 'bob-id')!.attempt.status, 'ready');
  record('TEST-lead-record', 'TEST-lead-next');
  const named = await f.roster();
  const text = await f.command('TEST-prompt', { ...f.edit(named, {}, false),
    savedSettings: { ...named.savedSettings!, prompt: 'TEST later prompt' } }, { phase: 'capture', remainingMs: 100_000 });
  assert.ok(text.ok && 'value' in text, JSON.stringify(text));
  await apply('TEST-bob-edit', f.edit(await f.roster(), { model: 'TEST-bob-next' }));
  await bobReady();
  assert.equal(live.contexts.at(-1)!.profile.model, 'TEST-bob-next');
  // The edited member keeps its own publication's settings across a later lead change.
  record('TEST-lead-record-2', 'TEST-lead-last');
  await f.restartBob('TEST-bob-restart');
  await bobReady();
  const roster = await f.roster();
  await apply('TEST-add', { expectedRevision: roster.revision, members: [...roster.members.filter(row => row.role !== 'lead')
    .map(row => ({ name: row.name, ...row.settings })), { name: 'carol', role: 'Reviewer' }] });
  assert.equal(live.contexts.at(-1)!.profile.model, 'TEST-lead-last');
  assert.equal(live.sessions[0]!.closeCalls, 0);
  await live.restart();
  await f.restartBob('TEST-bob-cold-restart');
  await bobReady();
  assert.equal(live.contexts.at(-1)!.profile.model, 'TEST-bob-next');
});

interface InboxNotice { from: string; text: string }
for (const mode of ['settings edit', 'Restart'] as const)
  test(`messages still queued behind a busy turn follow the member through a live ${mode} exactly once`, async t => {
    const f = await liveMemberEditFixture(t), { live } = f, old = live.sessions[1]!;
    const store = new TeamOwnerStore(live.root, live.selected.teams[0]!.binding.teamName);
    const outbox = (id: string) => store.fenced(() =>
      store.list<DeliveryIntent>('outbox').find(row => row.commandId === id))!;
    const send = async (id: string, request: object = { operation: 'message.send', payload: { to: 'bob', text: id } }) =>
      assert.equal((await live.rpc('team.execute', request, { commandId: id }) as { ok: boolean }).ok, true, id);
    await send('TEST-busy');
    await eventually(() => old.submits.length === 1, 'the first message occupies the old session');
    for (const id of ['TEST-queued-1', 'TEST-discarded', 'TEST-queued-2']) {
      await send(id);
      await eventually(() => outbox(id).phase === 'admitted', id + ' is queued in Runtime');
    }
    const discarded = await live.rpc('team.queue.discard',
      { member: 'bob', messageIds: [outbox('TEST-discarded').messageId] }) as { ok: boolean };
    assert.equal(discarded.ok, true, JSON.stringify(discarded));
    // A task assignment notifies through the same queue.
    await send('TEST-queued-3', { operation: 'task.create', payload: { subject: 'TEST-queued-3', owner: 'bob' } });
    await eventually(() => outbox('TEST-queued-3').phase === 'admitted', 'the assignment is queued in Runtime');
    if (mode === 'Restart') await f.restartBob('TEST-transfer-restart');
    else {
      const payload = f.edit(await f.roster(), { model: 'TEST-new-model' });
      const captured = await f.capture('TEST-transfer-edit', payload);
      // Any other member's work passes over bob's paused queue between the two phases.
      await send('TEST-between', { operation: 'message.send', payload: { to: 'alice', text: 'TEST-between' } });
      await eventually(() => live.sessions[0]!.submits.length === 1, 'alice keeps working');
      const saved = await f.resume('TEST-transfer-edit', payload, captured.captureDigest);
      assert.ok(saved.ok && 'value' in saved, JSON.stringify(saved));
    }
    await eventually(() => live.sessions[2]?.submits.length === 1, 'the new session receives the first queued message');
    const next = live.sessions[2]!;
    next.finish(0);
    await eventually(() => next.submits.length === 2, 'the second queued message follows');
    next.finish(1);
    await eventually(() => next.submits.length === 3, 'the assignment follows');
    next.finish(2);
    await send('TEST-after');
    await eventually(() => next.submits.length === 4, 'later work continues');
    assert.deepEqual(next.submits.map(row => /TEST-(queued-\d|discarded|busy|after)/.exec(row.content)?.[0]),
      ['TEST-queued-1', 'TEST-queued-2', 'TEST-queued-3', 'TEST-after']);
    assert.equal(old.submits.length, 1);
    const moved = outbox('TEST-queued-1'), generation = (await f.launch()).members
      .find(row => row.memberId === 'bob-id')!.binding!.generation;
    assert.equal(moved.binding.generation, generation);
    const receipt = await live.rpc('team.lookup', {}, { commandId: 'TEST-queued-1' }) as {
      value: { transferredBinding?: RuntimeBinding } };
    assert.equal(receipt.value.transferredBinding?.generation, generation, 'delivery status follows the message');
    assert.equal(outbox('TEST-busy').transferredFrom, undefined, 'uncertain work is not repeated');
    const page = await live.rpc('team.messages.page', {}) as { value: { messages: InboxNotice[] } };
    const notices = page.value.messages.filter(row => row.from === 'system');
    assert.equal(notices.length, 1, 'the user is told once');
    assert.match(notices[0]!.text, /^bob restarted before confirming[^]*TEST-busy$/);
    assert.equal(outbox('TEST-discarded').phase, 'not_admitted');
  });

for (const change of ['no change', 'a live model edit', 'a live add'] as const)
  test(`a member with ${change} restores from its checkpoint after Stop and a Host restart`, async t => {
    const f = await liveMemberEditFixture(t, {}, true), { live } = f;
    await live.rpc('runtime.read', { memberId: 'alice-id' });
    const apply = async (id: string, payload: unknown) => {
      const captured = await f.capture(id, payload), result = await f.resume(id, payload, captured.captureDigest);
      assert.ok(result.ok && 'value' in result, JSON.stringify(result));
    };
    let targetId = 'bob-id';
    if (change === 'a live model edit') await apply('TEST-bob-edit', f.edit(await f.roster(), { model: 'TEST-bob-next' }));
    if (change === 'a live add') {
      const roster = await f.roster(), known = new Set((await f.launch()).members.map(row => row.memberId));
      await apply('TEST-add', { expectedRevision: roster.revision, members: [...roster.members.filter(row => row.role !== 'lead')
        .map(row => ({ name: row.name, ...row.settings })), { name: 'carol', role: 'Reviewer' }] });
      targetId = (await f.launch()).members.find(row => !known.has(row.memberId))!.memberId;
    }
    const target = (await f.launch()).members.find(row => row.memberId === targetId)!;
    assert.equal(target.attempt.status, 'ready');
    const generation = target.binding!.generation;
    const checkpoint = await live.rpc('runtime.checkpoint', { memberId: targetId, expectedGeneration: generation,
      checkpointId: 'TEST-changed-checkpoint' }) as { ok: boolean; value: { reference: string } };
    assert.equal(checkpoint.ok, true, JSON.stringify(checkpoint));
    assert.equal((await live.rpc('runtime.stop', { memberId: targetId, expectedGeneration: generation }) as { ok: boolean }).ok, true);
    await live.restart();
    const restored = await live.rpc('runtime.restore', { memberId: targetId, expectedGeneration: generation,
      reference: checkpoint.value.reference }, { commandId: 'TEST-changed-restore' }) as { ok: boolean };
    assert.equal(restored.ok, true, JSON.stringify(restored));
  });

for (const mode of ['same-host', 'restore-twice', 'restore-host-restart-twice', 'restart-action'] as const)
for (const edit of [false, true])
  test(`a stopped member restores again (${mode}, live edit: ${edit})`, async t => {
  const f = await liveMemberEditFixture(t, {}, true), { live } = f;
  await live.rpc('runtime.read', { memberId: 'alice-id' });
  if (edit) { const payload = f.edit(await f.roster(), { model: 'TEST-bob-next' });
    const c = await f.capture('TEST-bob-edit', payload), r = await f.resume('TEST-bob-edit', payload, c.captureDigest);
    assert.ok(r.ok && 'value' in r, JSON.stringify(r)); }
  if (mode === 'restart-action') await f.restartBob('TEST-again-restart');
  const cycle = async (n: number, hostRestart: boolean) => {
    const generation = (await f.launch()).members.find(row => row.memberId === 'bob-id')!.binding!.generation;
    const cp = await live.rpc('runtime.checkpoint', { memberId: 'bob-id', expectedGeneration: generation,
      checkpointId: 'TEST-again-cp-' + n }) as { ok: boolean; value: { reference: string } };
    assert.equal(cp.ok, true, 'cp' + n + JSON.stringify(cp));
    const st = await live.rpc('runtime.stop', { memberId: 'bob-id', expectedGeneration: generation }) as { ok: boolean };
    assert.equal(st.ok, true, 'stop' + n + JSON.stringify(st));
    if (hostRestart) await live.restart();
    const r = await live.rpc('runtime.restore', { memberId: 'bob-id', expectedGeneration: generation,
      reference: cp.value.reference }, { commandId: 'TEST-again-restore-' + n }) as { ok: boolean };
    assert.equal(r.ok, true, 'restore' + n + JSON.stringify(r));
  };
  await cycle(1, mode === 'restore-host-restart-twice');
  if (mode.includes('twice')) await cycle(2, mode === 'restore-host-restart-twice');
});

test('a refused live edit leaves the paused queue with the running session', async t => {
  const f = await liveMemberEditFixture(t), { live } = f, bob = live.sessions[1]!;
  const send = async (id: string, to: string) => assert.equal((await live.rpc('team.execute',
    { operation: 'message.send', payload: { to, text: id } }, { commandId: id }) as { ok: boolean }).ok, true, id);
  await send('TEST-busy', 'bob');
  await eventually(() => bob.submits.length === 1, 'the first message occupies the session');
  await send('TEST-queued', 'bob');
  const inputs = () => new FileRuntimeStore(live.root).fenced({ ...live.runtimeBinding, memberId: 'bob-id' }, tx => tx.get())!.inputs;
  await eventually(() => inputs().length === 2, 'the second one is queued in Runtime');
  const payload = f.edit(await f.roster(), { model: 'TEST-new-model' });
  const captured = await f.capture('TEST-refused-edit', payload);
  await send('TEST-other', 'alice');
  await eventually(() => live.sessions[0]!.submits.length === 1, 'alice keeps working');
  bob.finish(0);
  await eventually(() => inputs()[0]!.phase === 'terminal', 'the running turn ends while bob is paused');
  assert.equal(inputs()[1]!.phase, 'admitted', 'a pause is not a refusal');
  assert.equal(bob.submits.length, 1, 'nothing starts while bob is paused');
  await f.command('TEST-refused-edit', payload, { phase: 'settle', captureDigest: captured.captureDigest });
  await send('TEST-after', 'alice');
  await eventually(() => bob.submits.length === 2, 'the queue continues in the same session');
  assert.match(bob.submits[1]!.content, /TEST-queued/);
});

test('a message to a member whose process is gone reaches its restarted session', async t => {
  const f = await liveMemberEditFixture(t), { live } = f;
  live.sessions[1]!.die();
  await eventually(() => {
    const record = new FileRuntimeStore(live.root).fenced({ ...live.runtimeBinding, memberId: 'bob-id' }, tx => tx.get());
    return record?.diagnostic === 'observe-ended';
  }, 'Runtime sees the process end');
  assert.equal((await live.rpc('team.execute', { operation: 'message.send', payload: { to: 'bob', text: 'TEST-late' } },
    { commandId: 'TEST-late' }) as { ok: boolean }).ok, true);
  const store = new TeamOwnerStore(live.root, live.selected.teams[0]!.binding.teamName);
  await eventually(() => store.fenced(() => store.list<DeliveryIntent>('outbox'))[0]?.phase === 'admitted',
    'the message is settled as not sent');
  await f.restartBob('TEST-restart-dead');
  await eventually(() => live.sessions[2]?.submits.length === 1, 'the new session receives it');
  assert.match(live.sessions[2]!.submits[0]!.content, /TEST-late/);
  assert.equal(live.sessions[1]!.submits.length, 0);
});

test('a live settings edit refused before publication keeps old settings and leaves Restart available', async t => {
  const f = await liveMemberEditFixture(t), before = await f.bob();
  const payload = f.edit(await f.roster(), { model: 'TEST-new-model' }), id = 'TEST-refused-update';
  const captured = await f.capture(id, payload);
  const publish = t.mock.method(TeamLiveRosterMembership.prototype, 'publishTarget', () => {
    throw new Error('TEST publication refused');
  });
  const refused = await f.resume(id, payload, captured.captureDigest);
  publish.mock.restore();
  assert.equal(!refused.ok && refused.outcome, 'rejected', JSON.stringify(refused));
  assert.deepEqual(await f.bob(), before);
  assert.equal(f.live.sessions[1]!.closeCalls, 1); assert.equal(f.live.sessions[0]!.closeCalls, 0);
  await f.restartBob('TEST-restart-after-refusal');
  await eventually(() => f.live.opens() === 3, 'Restart opens the original settings again');
  assert.equal(f.live.contexts.at(-1)!.profile.model, f.live.contexts[1]!.profile.model);
});

test('a failed start after a live settings edit keeps the new settings, a failed attempt and Restart', async t => {
  const failing: Record<string, CloseReceipt['cleanup']> = { 'TEST-broken-model': 'confirmed' };
  const f = await liveMemberEditFixture(t, failing);
  const payload = f.edit(await f.roster(), { model: 'TEST-broken-model' }), id = 'TEST-failed-update';
  const captured = await f.capture(id, payload);
  const saved = await f.resume(id, payload, captured.captureDigest);
  assert.ok(saved.ok && 'value' in saved, JSON.stringify(saved));
  assert.equal((await f.bob()).settings.model, 'TEST-broken-model');
  assert.equal((await f.launch()).members.find(row => row.memberId === 'bob-id')!.attempt.status, 'failed');
  assert.equal(f.live.sessions[0]!.closeCalls, 0);
  // A later edit moves the Team revision; Restart still follows this member's own lineage.
  const later = await f.command('TEST-later-role', f.edit(await f.roster(), { role: 'Reviewer' }, false),
    { phase: 'capture', remainingMs: 100_000 });
  assert.ok(later.ok && 'value' in later, JSON.stringify(later));
  const opens = f.live.opens();
  delete failing['TEST-broken-model'];
  await f.restartBob('TEST-restart-after-failure');
  await eventually(() => f.live.opens() === opens + 1, 'Restart replaces the failed attempt');
  const again = f.edit(await f.roster(), { model: 'TEST-working-model' });
  const next = await f.capture('TEST-fixed-update', again);
  const fixed = await f.resume('TEST-fixed-update', again, next.captureDigest);
  assert.ok(fixed.ok && 'value' in fixed, JSON.stringify(fixed));
  assert.equal(f.live.contexts.at(-1)!.profile.model, 'TEST-working-model');
});

test('a live settings edit that never reached its native claim is retried from the saved settings', async t => {
  const f = await liveMemberEditFixture(t), opens = f.live.opens();
  const payload = f.edit(await f.roster(), { model: 'TEST-new-model' }), id = 'TEST-unclaimed-update';
  const captured = await f.capture(id, payload);
  const start = t.mock.method(TeamLaunchOwner.prototype, 'startMember', () => {
    throw new Error('TEST start refused before its claim');
  });
  const saved = await f.resume(id, payload, captured.captureDigest);
  start.mock.restore();
  assert.ok(saved.ok && 'value' in saved, JSON.stringify(saved));
  assert.equal(f.live.opens(), opens);
  const current = await f.launch(), attempt = current.members.find(row => row.memberId === 'bob-id')!.attempt;
  assert.equal(attempt.status, 'failed'); assert.equal(attempt.noAllocation, true);
  const retried = await f.live.rpc('team.launch.retry', { launchId: current.launchId,
    rosterRevision: current.rosterRevision, attemptId: 'TEST-retry-attempt', memberIds: ['bob-id'],
    expectedAttemptId: attempt.attemptId }, { commandId: 'TEST-retry' }) as { ok: boolean };
  assert.equal(retried.ok, true, JSON.stringify(retried));
  await eventually(() => f.live.opens() === opens + 1, 'Retry opens the saved settings');
  assert.equal(f.live.contexts.at(-1)!.profile.model, 'TEST-new-model');
});

test('a live settings edit whose failed target never confirms closure stays held', async t => {
  const f = await liveMemberEditFixture(t, { 'TEST-broken-model': 'unknown' });
  const payload = f.edit(await f.roster(), { model: 'TEST-broken-model' }), id = 'TEST-unconfirmed-update';
  const captured = await f.capture(id, payload);
  const result = await f.resume(id, payload, captured.captureDigest);
  assert.ok(result.ok && 'liveRosterPending' in result, JSON.stringify(result));
  assert.equal(result.liveRosterPending.phase, 'held');
  assert.equal(f.live.sessions[0]!.closeCalls, 0);
});

test('a live settings edit refused while preparing keeps the member running and the team editable', async t => {
  const f = await liveMemberEditFixture(t), before = await f.bob(), opens = f.live.opens();
  // Neither a worktree outside a repository nor a provider without a recipe starts any effect.
  for (const [name, settings] of Object.entries({ worktree: { isolation: 'worktree' as const },
    provider: { providerId: 'codex' as const, model: 'TEST-codex' } })) {
    const refused = await f.command('TEST-early-' + name, f.edit(await f.roster(), settings),
      { phase: 'capture', remainingMs: 100_000 });
    assert.equal(!refused.ok && refused.outcome, 'rejected', name + ': ' + JSON.stringify(refused));
    assert.deepEqual(await f.bob(), before);
  }
  assert.equal(f.live.sessions[1]!.closeCalls, 0); assert.equal(f.live.opens(), opens);
  const role = await f.command('TEST-role-after-refusal', f.edit(await f.roster(), { role: 'Reviewer' }, false),
    { phase: 'capture', remainingMs: 100_000 });
  assert.ok(role.ok && 'value' in role, JSON.stringify(role));
  const payload = f.edit(await f.roster(), { model: 'TEST-new-model' });
  const captured = await f.capture('TEST-after-refusal', payload);
  const saved = await f.resume('TEST-after-refusal', payload, captured.captureDigest);
  assert.ok(saved.ok && 'value' in saved, JSON.stringify(saved));
  assert.equal(f.live.contexts.at(-1)!.profile.model, 'TEST-new-model');
});

test('a full launch history refuses a live settings edit before the Team journal', async t => {
  const f = await liveMemberEditFixture(t);
  const store = new TeamOwnerStore(f.live.root, f.live.selected.teams[0]!.binding.teamName);
  const receipts = () => store.fenced(() => store.read<OwnerState>('state.json')!.rosterCommands?.length ?? 0);
  // Refused preparations stay in the launch history, so they fill its finite budget.
  for (let index = 0; index < 64; index++) {
    const refused = await f.command('TEST-fill-' + index, f.edit(await f.roster(), { providerId: 'codex' }),
      { phase: 'capture', remainingMs: 100_000 });
    assert.equal(!refused.ok && refused.outcome, 'rejected', JSON.stringify(refused));
  }
  assert.equal(receipts(), 64);
  const full = await f.command('TEST-full', f.edit(await f.roster(), { model: 'TEST-new-model' }),
    { phase: 'capture', remainingMs: 100_000 });
  assert.deepEqual(full, { ok: false, code: 'stop-required', outcome: 'rejected' });
  assert.equal(receipts(), 64, 'the refused edit leaves no Team receipt');
  assert.equal(f.live.sessions[1]!.closeCalls, 0);
  const role = await f.command('TEST-role-after-full', f.edit(await f.roster(), { role: 'Reviewer' }, false),
    { phase: 'capture', remainingMs: 100_000 });
  assert.ok(role.ok && 'value' in role, JSON.stringify(role));
});

test('a live Add to a running OpenCode-led team is refused as not applied before any Team write', async t => {
  const f = await liveMemberEditFixture(t), { live } = f, before = await f.roster();
  const store = new TeamOwnerStore(live.root, live.selected.teams[0]!.binding.teamName);
  const receipts = () => store.fenced(() => store.read<OwnerState>('state.json')!.rosterCommands?.length ?? 0);
  live.contexts[0]!.profile.provider = 'opencode' as never; // the lead of the running team
  const opens = live.opens(), written = receipts();
  const add = await f.command('TEST-add-opencode-led', { expectedRevision: before.revision,
    members: [...before.members.filter(row => row.role !== 'lead').map(row => ({ name: row.name, ...row.settings })),
      { name: 'carol', role: 'Reviewer' }] }, { phase: 'capture', remainingMs: 100_000 });
  assert.deepEqual(add, { ok: false, code: 'stop-required', outcome: 'rejected' });
  assert.equal(receipts(), written, 'the refusal leaves no Team receipt');
  assert.equal(live.opens(), opens);
  assert.deepEqual(await f.roster(), before, 'the Team stays editable and unchanged');
});

test('a running team admits exactly the live add and remove, and says whether a stop or time is needed otherwise', async t => {
  const spy = t.mock.method(RuntimeTeamCoordinator.prototype, 'executeLiveRoster');
  const f = await liveMemberEditFixture(t), { live } = f, before = await f.roster();
  const warm = await f.command('TEST-admission-warm', f.edit(before, { role: 'Reviewer' }, false), { phase: 'capture', remainingMs: 100_000 });
  assert.ok(warm.ok, JSON.stringify(warm));
  const coordinator = spy.mock.calls.at(-1)!.this as RuntimeTeamCoordinator;
  const teamId = live.selected.teams[0]!.binding.teamId, current = await f.roster();
  const peers = current.members.filter(row => row.role !== 'lead').map(row => ({ name: row.name, ...row.settings }));
  const admission = (members: unknown[], commandId = 'TEST-admission') => coordinator.operations.liveRosterAdmission(teamId, commandId,
    { expectedRevision: current.revision, members }, 100_000);
  assert.equal(admission([...peers, { name: 'carol', role: 'Reviewer' }]), 'admit', 'one add');
  assert.equal(admission(peers.filter(row => row.name !== 'bob')), 'admit', 'one remove');
  assert.equal(admission([{ name: 'carol', role: 'Reviewer' }]), 'stop-required', 'a replacement');
  assert.equal(admission([...peers, { name: 'carol' }, { name: 'dave' }]), 'stop-required', 'two adds');
  assert.equal(admission([{ ...peers[0]!, role: 'Other' }, { name: 'carol' }]), 'stop-required', 'an add with a role change');
  live.contexts[0]!.profile.provider = 'opencode' as never; // the lead of the running team
  assert.equal(admission([...peers, { name: 'carol' }]), 'stop-required', 'an OpenCode lead');
  live.contexts[0]!.profile.provider = 'anthropic' as never;
  assert.equal(admission([...peers, { name: 'carol' }]), 'admit');
  const lead = t.mock.method((coordinator as unknown as { runtime: { readCapturedSession(...args: never[]): unknown } }).runtime,
    'readCapturedSession', () => ({ attached: false }));
  assert.equal(admission([...peers, { name: 'carol' }]), 'stop-required', 'no live lead');
  lead.mock.restore();
  const store = new TeamOwnerStore(live.root, live.selected.teams[0]!.binding.teamName);
  store.write('outbox/TEST-pending-delivery.json', { phase: 'pending' });
  assert.equal(admission([...peers, { name: 'carol' }]), 'hold', 'a pending delivery passes with time');
  rmSync(join(new TeamOwnerStore(live.root, live.selected.teams[0]!.binding.teamName).directory, 'outbox/TEST-pending-delivery.json'));
  assert.equal(admission([...peers, { name: 'carol' }]), 'admit');
  // Whatever state the first change ends in (captured or held), its journal row blocks a second one until it settles.
  await f.command('TEST-admission-pending', { expectedRevision: current.revision, members: [...peers, { name: 'dave' }] },
    { phase: 'capture', remainingMs: 100_000 });
  assert.equal(admission([...peers, { name: 'carol' }], 'TEST-admission-other'), 'hold', 'another change in flight passes with time');
  coordinator.seal();
  assert.equal(admission([...peers, { name: 'carol' }], 'TEST-admission-sealed'), 'hold', 'a closing Host is a wait');
});

for (const phase of ['published', 'held', 'preparing'] as const)
  test(`a live settings edit interrupted while ${phase} is settled by the next Host`, async t => {
    const f = await liveMemberEditFixture(t), id = 'TEST-interrupted', before = (await f.bob()).settings.model;
    const payload = f.edit(await f.roster(), { model: 'TEST-new-model' });
    const captured = await f.capture(id, payload);
    const refuse = (method: 'complete' | 'hold' | 'publishTarget' | 'rejectReleased') =>
      t.mock.method(TeamLiveRosterMembership.prototype, method, () => { throw new Error('TEST Host interrupted'); });
    const refused = phase === 'preparing' ? [refuse('publishTarget'), refuse('rejectReleased'), refuse('hold')]
      : [refuse('complete'), ...(phase === 'published' ? [refuse('hold')] : [])];
    await f.resume(id, payload, captured.captureDigest);
    refused.forEach(row => { row.mock.restore(); });
    const store = new TeamOwnerStore(f.live.root, f.live.selected.teams[0]!.binding.teamName);
    const durable = () => store.fenced(() => store.read<OwnerState>('state.json')!)
      .rosterCommands!.find(row => row.commandId === id)!.liveMembership!.phase;
    assert.equal(durable(), phase);
    await f.live.restart();
    const opens = f.live.opens();
    const role = await f.command('TEST-role-after-interruption', f.edit(await f.roster(), { role: 'Reviewer' }, false),
      { phase: 'capture', remainingMs: 100_000 });
    assert.ok(role.ok && 'value' in role, JSON.stringify(role));
    assert.equal(durable(), phase === 'preparing' ? 'rejected' : 'completed');
    assert.equal((await f.bob()).settings.model, phase === 'preparing' ? before : 'TEST-new-model');
    const read = await f.command(id, payload, { phase: 'read' });
    assert.equal(read.ok, phase !== 'preparing', JSON.stringify(read));
    assert.equal(f.live.opens(), opens, 'settlement opens nothing');
    await f.restartBob('TEST-restart-after-interruption');
    await eventually(() => f.live.opens() === opens + 1, 'Restart remains available');
    assert.equal(f.live.contexts.at(-1)!.profile.model,
      phase === 'preparing' ? f.live.contexts[1]!.profile.model : 'TEST-new-model');
  });

test('a live settings edit interrupted inside a durable artifact write stays held', async t => {
  const f = await liveMemberEditFixture(t), id = 'TEST-artifact-interrupted';
  const payload = f.edit(await f.roster(), { model: 'TEST-new-model' });
  const original = TeamOwnerStore.prototype.write;
  let failed = 0;
  const write = t.mock.method(TeamOwnerStore.prototype, 'write', function(this: TeamOwnerStore,
    ...args: Parameters<typeof original>) {
    if (args[0].startsWith('launches/mcp-recipes/')) { failed++; throw new Error('TEST artifact write interrupted'); }
    return original.apply(this, args);
  });
  const result = await f.command(id, payload, { phase: 'capture', remainingMs: 100_000 });
  write.mock.restore();
  assert.equal(failed, 1);
  assert.ok(result.ok && 'liveRosterPending' in result, JSON.stringify(result));
  assert.equal(result.liveRosterPending.phase, 'held');
  assert.equal(f.live.sessions[1]!.closeCalls, 0);
});

/** A change that ended without its target ever opening must not block the next Launch of the team. */
for (const [kind, stop] of [['refused', 'stop'], ['settled', 'restart'], ['add', 'stop'], ['next Host', 'restart'],
  ['refused Restart', 'stop'], ['refused Restart', 'restart'],
  ['unclaimed', 'stop'], ['unclaimed', 'restart'], ['unclaimed then retried', 'restart'], ['unreleased', 'restart']] as const)
  test(`Launch after a live change that ended as ${kind} (${stop})`, async t => {
    const f = await liveMemberEditFixture(t), { live } = f, id = 'TEST-ended', before = await f.roster();
    const payload = kind !== 'add' ? f.edit(before, { model: 'TEST-new-model' }) : { expectedRevision: before.revision,
      members: [...before.members.filter(row => row.role !== 'lead').map(row => ({ name: row.name, ...row.settings })),
        { name: 'carol', role: 'Reviewer' }] };
    const captured = kind === 'refused Restart' ? undefined : await f.capture(id, payload);
    if (!captured) {
      const current = await f.launch(), target = current.members.find(row => row.memberId === 'bob-id')!;
      const action = { launchId: current.launchId, rosterRevision: current.rosterRevision, memberId: 'bob-id',
        expectedGeneration: target.binding!.generation, action: 'restart' };
      const prepared = await live.rpc('team.member.action.prepare', action, { commandId: id }) as { ok: boolean };
      assert.equal(prepared.ok, true, JSON.stringify(prepared));
      // Restart refuses a session it cannot account for before it closes or selects anything.
      const read = RuntimeOwner.prototype.readSession;
      const unknown = t.mock.method(RuntimeOwner.prototype, 'readSession', function(this: RuntimeOwner,
        binding: RuntimeBinding) {
        const observed = read.call(this, binding);
        return binding.memberId === 'bob-id' && observed.record
          ? { ...observed, record: { ...observed.record, custody: 'unknown' as const } } : observed;
      });
      const refused = await live.rpc('team.member.action.execute', action, { commandId: id }) as { ok: boolean };
      unknown.mock.restore();
      assert.equal(refused.ok, false, JSON.stringify(refused));
      assert.equal(live.sessions[1]!.closeCalls, 0); assert.equal(live.opens(), 2);
    } else if (kind === 'refused' || kind === 'next Host') {
      const methods = kind === 'refused' ? ['publishTarget'] as const : ['publishTarget', 'rejectReleased', 'hold'] as const;
      const mocks = methods.map(method => t.mock.method(TeamLiveRosterMembership.prototype, method,
        () => { throw new Error('TEST refused'); }));
      await f.resume(id, payload, captured.captureDigest);
      mocks.forEach(row => { row.mock.restore(); });
    } else if (kind.startsWith('unclaimed')) {
      const start = t.mock.method(TeamLaunchOwner.prototype, 'startMember', () => { throw new Error('TEST refused'); });
      await f.resume(id, payload, captured.captureDigest);
      start.mock.restore();
      if (kind !== 'unclaimed') {
        const current = await f.launch(), attempt = current.members.find(row => row.memberId === 'bob-id')!.attempt;
        await live.rpc('team.launch.retry', { launchId: current.launchId, rosterRevision: current.rosterRevision,
          attemptId: 'TEST-retry-attempt', memberIds: ['bob-id'], expectedAttemptId: attempt.attemptId },
        { commandId: 'TEST-retry' });
        await eventually(() => live.opens() === 3, 'Retry opens the saved settings');
      }
    } else await f.command(id, payload, { phase: 'settle', captureDigest: captured.captureDigest });
    if (stop === 'restart') await live.restart();
    else for (const memberId of ['alice-id', 'bob-id']) await live.rpc('runtime.stop', { memberId });
    if (kind === 'unreleased') {
      // Absence is accepted for the rejected target; a record that does exist still needs its release.
      const binding = captured!.runtimeBinding!, store = new FileRuntimeStore(live.root);
      const old = store.fenced(live.runtimeBinding, tx => tx.get())!;
      delete old.conversation; delete old.explicitStop; delete old.checkpoints;
      store.fenced(binding, tx => tx.put({ ...old, binding, phase: 'held', custody: 'unknown',
        sealed: true, nativeReady: false }));
    }
    const now = await f.roster(), rosterCommandId = 'TEST-relaunch-roster';
    const saved = await f.command(rosterCommandId, { expectedRevision: now.revision, savedSettings: now.savedSettings,
      members: now.members.filter(row => row.role !== 'lead').map(row => ({ name: row.name, ...row.settings })) },
    { phase: 'capture', remainingMs: 100_000 });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const relaunch = await live.rpc('team.launch.capture', { rosterCommandId }, { commandId: 'TEST-relaunch' }) as { ok: boolean };
    assert.equal(relaunch.ok, kind !== 'unreleased', JSON.stringify(relaunch));
  });

function checkLiveRosterProbeAuthority(t: TestContext, live: Awaited<ReturnType<typeof fixture>>,
  coordinator: RuntimeTeamCoordinator, isCurrent: () => boolean): void {
  // Observe the actual first flight retained by the NDJSON composition, not a fabricated receipt.
  const retained = coordinator as unknown as { capturedTeams: Map<string, HostedTeam>;
    entries: Map<string, MemberEntry>; options: { teams: ReadonlyMap<string, HostedTeam> } };
  const teamId = live.binding.scope.teamId, team = retained.options.teams.get(teamId)!;
  const capturedTeam = retained.capturedTeams.get(teamId)!;
  const leadId = capturedTeam.definition.members.find(member => member.role === 'lead')!.memberId;
  const lead = [...retained.entries.values()].find(entry => entry.binding.memberId === leadId &&
    entry.binding.runId === capturedTeam.launchId)!;
  assert.ok(lead); assert.equal(lead.team.owner, team.owner); assert.equal(capturedTeam.owner, team.owner);
  const owner = team.owner, principal = live.selected.principalId;
  const store = new TeamOwnerStore(live.root, team.definition.binding.teamName);
  const lock = join(store.directory, 'authority.lock'), directory = join(live.root, 'teams', team.definition.binding.teamName);
  const state = store.fenced(() => store.read<OwnerState>('state.json')!);
  const write = (next: OwnerState) => store.fenced(() => store.write('state.json', next));
  const empty = () => ({ publications: 0, namespaceReads: 0, fullCensuses: 0, tokens: [] as string[], checks: [] as string[] });
  let segment = empty(), observing = false, afterOriginal: (() => void) | undefined;
  let segments: ReturnType<typeof empty>[] = [], originalCutoff = 0;
  const link = fs.linkSync, directories = fs.readdirSync, read = TeamOwnerStore.prototype.read,
    writeOriginal = TeamOwnerStore.prototype.write;
  const nativeReadiness = live.sessions.map(session => t.mock.method(session, 'checkReadiness'));
  const namespaceStore = TeamOwnerStore.prototype as unknown as {
    validateNamespace(...args: unknown[]): unknown;
  };
  const validateNamespace = namespaceStore.validateNamespace;
  const original = TeamLiveRosterMembership.prototype.withOriginal;
  const execution = TeamOwner.prototype.assertExecutionAllowed, launchRead = TeamOwner.prototype.withLaunchAuthority;
  const runtimeRead = RuntimeOwner.prototype.readCapturedSession;
  const mocks = [
    ...nativeReadiness,
    t.mock.method(TeamOwnerStore.prototype, 'write', function(this: TeamOwnerStore, ...args: Parameters<typeof writeOriginal>) {
      assert.equal(observing, false, 'the captured currentness guard cannot write Team state');
      return writeOriginal.apply(this, args);
    }),
    t.mock.method(fs, 'linkSync', (...args: Parameters<typeof fs.linkSync>) => {
      if (observing && args[1] === lock) segment.publications++;
      return link(...args);
    }),
    t.mock.method(namespaceStore, 'validateNamespace', function(this: TeamOwnerStore, ...args: unknown[]) {
      if (observing && this.directory === store.directory) segment.namespaceReads++;
      return validateNamespace.apply(this, args);
    }),
    t.mock.method(fs, 'readdirSync', (...args: Parameters<typeof fs.readdirSync>) => {
      if (observing && args[0] === directory) segment.fullCensuses++;
      return directories(...args);
    }),
    t.mock.method(TeamOwnerStore.prototype, 'read', function<T>(this: TeamOwnerStore, name: string,
      decode?: (text: string) => T): T | undefined {
      if (observing && this.directory === store.directory && name === 'state.json') {
        const [pid, , token] = fs.readFileSync(lock, 'utf8').split('\n');
        assert.equal(pid, String(process.pid)); assert.match(token!, /^[a-f0-9-]{36}$/);
        segment.tokens.push(token!);
      }
      return (read<T>).call(this, name, decode);
    }),
    t.mock.method(TeamLiveRosterMembership.prototype, 'withOriginal', function<T>(this: TeamLiveRosterMembership,
      source: Parameters<typeof original>[0], callback: (row: Parameters<Parameters<typeof original>[1]>[0]) => T): T {
      if (observing) {
        assert.equal(source.principalId, principal); originalCutoff = source.cutoff;
        segment.checks.push('original:' + source.principalId);
      }
      const result = original.call(this, source, callback) as T;
      if (observing) afterOriginal?.();
      return result;
    }),
    t.mock.method(TeamOwner.prototype, 'assertExecutionAllowed', function(this: TeamOwner, actor: string) {
      if (observing) { assert.equal(this, owner); segment.checks.push('execution:' + actor); }
      return execution.call(this, actor);
    }),
    t.mock.method(TeamOwner.prototype, 'withLaunchAuthority', function<T>(this: TeamOwner, actor: string,
      action: 'read' | 'control', callback: (revision: number) => T): T {
      if (observing) {
        assert.equal(this, owner); assert.equal(action, 'read');
        segment.checks.push('read:' + actor);
      }
      return launchRead.call(this, actor, action, callback) as T;
    }),
    t.mock.method(RuntimeOwner.prototype, 'readCapturedSession', function(this: RuntimeOwner,
      binding: Parameters<typeof runtimeRead>[0]) {
      if (!observing) return runtimeRead.call(this, binding);
      assert.equal(fs.existsSync(lock), false, 'the original Runtime custody read stays outside the released Team lock');
      assert.equal(binding.memberId, lead.binding.memberId);
      segments.push(segment); segment = empty(); observing = false;
      try { return runtimeRead.call(this, binding); } finally { observing = true; }
    }),
  ];
  syncBuiltinESMExports();
  // A closing check of the live Add operation is physical; a nested call inside it reuses its verdict.
  const measure = (closing = true) => {
    segment = empty(); segments = []; observing = true;
    const nativeCalls = nativeReadiness.map(mock => mock.mock.calls.length);
    try { return { current: closing ? withPhysicalChecks(isCurrent) : isCurrent(), segments, tail: segment }; }
    finally {
      observing = false;
      assert.equal(fs.existsSync(lock), false, 'no Team lock survives the original synchronous check');
      assert.deepEqual(nativeReadiness.map(mock => mock.mock.calls.length), nativeCalls,
        'the original metadata guard cannot repeat a native readiness check');
    }
  };
  const changedSource = capturedTeam.capture;
  assert.ok(changedSource !== undefined, 'the actual captured run retains its original source');
  const leadTeam = lead.team;
  const teams = [...new Set([team, capturedTeam, lead.team])];
  try {
    const first = measure();
    assert.equal(first.current, true); assert.equal(first.segments.length, 1,
      'the actual captured guard owns the single original Team/lead Runtime prefix');
    t.diagnostic(JSON.stringify({ liveRosterAuthority: first.segments.map(row => ({
      publications: row.publications, namespaceReads: row.namespaceReads, fullCensuses: row.fullCensuses, stateReads: row.tokens.length })) }));
    for (const row of first.segments) {
      assert.equal(row.publications, 1, 'each actual original-plus-execution check shares one physical Team publication');
      assert.equal(row.namespaceReads, 4, 'all four original namespace observations remain');
      assert.ok(row.fullCensuses >= 1 && row.fullCensuses <= row.namespaceReads,
        'the original fresh fence retains a full preflight');
      assert.equal(row.tokens.length, 6, 'all five original state reads plus the outer read grant remain fresh');
      assert.equal(new Set(row.tokens).size, 1);
      assert.deepEqual(row.checks, ['read:' + principal, 'original:' + principal, 'execution:' + principal]);
    }
    // After Runtime custody, retain the receipt projection and the live lead's original profile read.
    // These are two fresh read fences, not product writes or native readiness work.
    const assertOriginalReads = (tail: ReturnType<typeof empty>) => {
      assert.equal(tail.publications, 2); assert.equal(tail.namespaceReads, 4);
      assert.equal(tail.fullCensuses, 2); assert.equal(tail.tokens.length, 4);
      assert.equal(new Set(tail.tokens.slice(0, 3)).size, 1);
      assert.notEqual(tail.tokens[0], tail.tokens[3], 'the lead read uses a fresh original lock');
      assert.deepEqual(tail.checks, ['read:' + principal]);
    };
    assertOriginalReads(first.tail);
    const nested = measure(false); assert.equal(nested.current, true);
    assert.equal(nested.segments.length, 0, 'a nested probe check inside the operation reads nothing physically');
    assert.deepEqual(nested.tail, empty());
    const later = measure(); assert.equal(later.current, true);
    assert.equal(later.segments.length, 1);
    assertOriginalReads(later.tail);
    assert.notEqual(first.tail.tokens[0], later.tail.tokens[0], 'the original receipt is reread on each check');
    assert.notEqual(first.tail.tokens[3], later.tail.tokens[3], 'the original lead profile is reread on each check');
    assert.ok(later.segments.every(row => row.publications === 1 && row.namespaceReads === 4 && row.tokens.length === 6 &&
      row.fullCensuses >= 1 && row.fullCensuses <= row.namespaceReads));
    assert.notEqual(first.segments[0]!.tokens[0], later.segments[0]!.tokens[0], 'no token is reused by a later check');
    lead.team = { ...leadTeam };
    const replacedTeam = measure(); assert.equal(replacedTeam.current, false);
    assert.equal(replacedTeam.tail.publications, 0); lead.team = leadTeam;
    // A coherent replacement keeps the same persisted policy; only immutable owner identity can reject it early.
    const replacementOwner = Object.create(owner) as TeamOwner;
    for (const target of teams) target.owner = replacementOwner;
    const foreign = measure(); assert.equal(foreign.current, false);
    assert.equal(foreign.tail.publications, 0); assert.equal(foreign.segments.length, 0);
    for (const target of teams) target.owner = owner;
    capturedTeam.capture = { TEST: 'different-original-source' };
    const stale = measure(); assert.equal(stale.current, false); assert.equal(stale.tail.publications, 0);
    capturedTeam.capture = changedSource;
    const runtime = new FileRuntimeStore(live.root);
    const originalLead = runtime.fenced(lead.binding, tx => tx.get());
    assert.ok(originalLead); assert.equal(originalLead.phase, 'allocated');
    assert.equal(originalLead.custody, 'owned'); assert.equal(originalLead.sealed, false);
    const unknownLead = structuredClone(originalLead), sealedLead = structuredClone(originalLead);
    unknownLead.custody = 'unknown'; unknownLead.nativeReady = false; sealedLead.sealed = true;
    try {
      for (const lost of [unknownLead, sealedLead]) {
        runtime.fenced(lead.binding, tx => tx.put(lost));
        const refused = measure(); assert.equal(refused.current, false);
        assert.equal(refused.segments.length, 1,
          'lost lead custody is checked by the actual Runtime read after the original Team fence');
        assert.deepEqual(refused.tail, empty(), 'source continuation does not run after lead loss');
        runtime.fenced(lead.binding, tx => tx.put(originalLead));
        assert.equal(measure().current, true, 'a fresh check reads restored original lead custody');
      }
    } finally { runtime.fenced(lead.binding, tx => tx.put(originalLead)); }
    const changes: [string, (next: OwnerState) => void][] = [
      ['read-only', next => { next.grants.find(grant => grant.principalId === principal)!.permissions = ['read']; }],
      ['admin-only', next => { next.grants.find(grant => grant.principalId === principal)!.permissions = ['admin']; }],
      ['revoked', next => { next.grants.find(grant => grant.principalId === principal)!.revoked = true; }],
      ['revision', next => { const grant = next.grants.find(value => value.principalId === principal)!;
        grant.revision = (grant.revision ?? 1) + 1; }],
      ['lifecycle', next => { next.lifecycle = { cleanupCommandId: 'TEST-pending', cleanupPending: true }; }],
    ];
    for (const [name, change] of changes) {
      const next = structuredClone(state); change(next); write(next);
      if (name === 'read-only' || name === 'lifecycle')
        assert.equal(owner.withLaunchAuthority(principal, 'read', () => true), true, 'legitimate read alone cannot authorize live execution');
      if (name === 'admin-only')
        assert.equal(owner.withLaunchAuthority(principal, 'control', () => true), true, 'control alone cannot replace the original read grant');
      if (name === 'revoked')
        assert.equal(owner.withLaunchAuthority(lead.profile.principalId, 'read', () => true), true,
          'the lead read grant cannot substitute for the original operator');
      const refused = measure(); assert.equal(refused.current, false, name);
      assert.equal(refused.segments.length, 0, name + ' refuses before Runtime custody');
      write(state); assert.equal(measure().current, true, name + ' does not poison a later fresh check');
    }
    if (process.platform !== 'win32') {
      const path = join(directory, 'TEST-foreign-link');
      afterOriginal = () => { afterOriginal = undefined; fs.symlinkSync(live.root, path, 'dir'); };
      try {
        const refused = measure(); assert.equal(refused.current, false);
        assert.equal(refused.segments.length, 0, 'the execution fence rechecks namespace after original authority');
      } finally { afterOriginal = undefined; fs.rmSync(path, { force: true }); }
    }
    const now = t.mock.method(Date, 'now', () => originalCutoff);
    try {
      const expired = measure(); assert.equal(expired.current, false);
      assert.equal(expired.segments.length, 0, 'the unchanged original cutoff precedes Runtime custody');
    } finally { now.mock.restore(); }
    assert.equal(measure().current, true);
  } finally {
    afterOriginal = undefined; observing = false;
    lead.team = leadTeam;
    for (const target of teams) target.owner = owner;
    capturedTeam.capture = changedSource; write(state);
    for (const mock of mocks) mock.mock.restore();
    syncBuiltinESMExports();
  }
}

test('captured-run OpenCode live Add reaches its original model probe and preserves failed-probe refusal', async t => {
  let preparations = 0, runs = 0, closes = 0, authorityChecks = false, authorityFailure: unknown;
  const invocations = t.mock.method(RuntimeTeamCoordinator.prototype, 'executeLiveRoster');
  const originalPrepare = ProviderManagementCoordinator.prototype.prepareTeamProbeAdmission;
  const prepare: ProviderManagementCoordinator['prepareTeamProbeAdmission'] = async function (
    this: ProviderManagementCoordinator, selected, input, assertOriginal, processOrigin, purpose, origin,
    launcherSource, parentDeadlineMs
  ) {
    assert.equal(selected.provider, 'opencode');
    assert.equal(processOrigin, undefined, 'this controlled recipe has no Windows process authority');
    const admitted = await originalPrepare.call(
      this, selected, input, assertOriginal, processOrigin, purpose, origin, launcherSource, parentDeadlineMs
    );
    const prepareProbe: typeof admitted.prepare = (input, isCurrent, purpose, origin) => {
      const native = admitted.prepare(input, isCurrent, purpose, origin);
      preparations++;
      assert.equal(isCurrent(), true);
      assert.equal(input.profileId, selected.profileId);
      assert.equal(input.configRevision, selected.configRevision);
      assert.equal(input.providerId, 'test-provider');
      assert.equal(input.modelId, 'TEST-live-model');
      assert.equal(purpose, 'native-local-readiness-v1');
      assert.equal(origin?.workspaces[0]?.path, selected.cwd);
      return { timeoutMs: 30000,
        run: async () => {
          runs++; assert.equal(isCurrent(), true);
          const coordinator = invocations.mock.calls.at(-1)?.this;
          assert.ok(coordinator instanceof RuntimeTeamCoordinator);
          try { checkLiveRosterProbeAuthority(t, live, coordinator, isCurrent); authorityChecks = true; }
          catch (error) { authorityFailure = error; throw error; }
          return false;
        },
        close: async originalDeadline => { closes++; return native.close(originalDeadline); } };
    };
    return { ...admitted, prepare: bindPreparedReadinessOrigin(prepareProbe, preparedReadinessOrigin(admitted.prepare)) };
  };
  t.mock.method(ProviderManagementCoordinator.prototype, 'prepareTeamProbeAdmission', prepare);
  const live = await fixture(t, { independentProviders: true, async changeProfile(selected) {
    const root = selected.owner.storageRoot, team = selected.teams[0]!, lead = selected.runtime!.members[0]!;
    lead.limits = { ...lead.limits, timeoutMs: 30000 };
    lead.capturedMcpServers = {};
    team.members[0]!.role = 'lead';
    team.savedSettings = { cwd: root, providerId: 'anthropic', model: 'TEST-lead-model', syncModelsWithLead: false };
    team.members[1]!.delivery = { ...team.members[0]!.delivery!, memberId: 'bob-id' };
    team.grants.push({ principalId: 'TEST-bob-session', memberName: 'bob', permissions: ['read', 'task.write', 'message.write'] });
    selected.runtime!.members.push({ ...structuredClone(lead), memberId: 'bob-id', principalId: 'TEST-bob-session', sessionId: 'TEST-bob-session' });
    const environment = { HOME: join(root, 'home'), XDG_CONFIG_HOME: join(root, 'config'),
      XDG_DATA_HOME: join(root, 'data'), XDG_CACHE_HOME: join(root, 'cache') };
    for (const directory of Object.values(environment)) mkdirSync(directory);
    writeFileSync(join(root, 'opencode.json'), JSON.stringify({ provider: { 'test-provider': {
      npm: '@ai-sdk/openai-compatible', options: { baseURL: 'http://127.0.0.1:9/v1' },
      models: { 'TEST-live-model': { name: 'TEST live model' } },
    } } }));
    const openCode = {
      provider: 'opencode' as const, protocolRevision: '1.19.4' as const,
      teamId: team.binding.teamId, memberId: 'TEST-template', principalId: 'TEST-template', sessionId: 'TEST-template',
      generation: 1, configRevision: 'TEST-opencode-template', cwd: root, model: 'TEST-live-model',
      accountBinding: 'TEST-private-account', executable: { path: join(root, 'TEST-never-executed'), sha256: 'd'.repeat(64) },
      environment, endpoint: 'http://127.0.0.1:19001', nativeOptions: { providerId: 'test-provider', agent: 'build' },
      capturedMcpServers: {}, limits: { ...lead.limits },
    };
    selected.runtime!.providerTemplates = [structuredClone(lead), openCode];
    const identity = fixtureFingerprintIdentity(selected, true);
    selected.management = [await teamModelProbeProfile(openCode, identity, identity.assertCurrent)];
  } });
  const initialized = await live.rpc('runtime.read', { memberId: 'alice-id' }) as { ok: boolean };
  assert.equal(initialized.ok, true, JSON.stringify(initialized));
  assert.equal(live.opens(), 0, 'readiness preparation cannot allocate a Runtime');
  const roster = async () => (await live.rpc('team.roster.read', {}) as { value: TeamRosterConfiguration }).value;
  const beforeCapture = await roster();
  assert.equal((await live.rpc('team.roster.replace', {
    expectedRevision: beforeCapture.revision, savedSettings: beforeCapture.savedSettings,
    members: [{ name: 'bob', model: 'TEST-peer-model' }],
  }, { commandId: 'TEST-live-opencode-roster' }) as { ok: boolean }).ok, true);
  const captured = await live.rpc('team.launch.capture', { rosterCommandId: 'TEST-live-opencode-roster' },
    { commandId: 'TEST-live-opencode-capture' }) as { ok: boolean; value: { launch: { launchId: string } } };
  assert.equal(captured.ok, true, JSON.stringify(captured));
  assert.notEqual(captured.value.launch.launchId, live.binding.scope.runId, 'the saved Team scope is not the captured native run');
  for (const memberId of ['alice-id', 'bob-id']) {
    const opened = await live.rpc('runtime.open', { memberId }) as { ok: boolean; value: { nativeReady: boolean; attached: boolean } };
    assert.equal(opened.ok, true, JSON.stringify(opened));
    assert.equal(opened.value.nativeReady, true); assert.equal(opened.value.attached, true);
  }
  const originals = live.contexts.map(context => ({ profile: structuredClone(context.profile),
    request: structuredClone(context.request), binding: normalizeBinding(context.endpoint.binding) }));
  const originalRoster = await roster(), commandId = 'TEST-live-opencode-add';
  const payload = { expectedRevision: originalRoster.revision,
    members: [...originalRoster.members.filter(row => row.role !== 'lead').map(row => ({ name: row.name, ...row.settings })),
      { name: 'carol', providerId: 'opencode', model: 'test-provider/TEST-live-model' }] };
  const deadline = Date.now() + 100_000;
  const target = await live.rpc('team.roster.replace', payload,
    { commandId, liveRoster: { phase: 'capture', remainingMs: deadline - Date.now() } }) as LiveRosterResponse;
  assert.ok(target.ok && 'liveRosterCapture' in target);
  const view = target.liveRosterCapture;
  assert.equal(view.launchId, captured.value.launch.launchId);
  assert.equal(view.target.workspace, live.root);
  assert.equal(preparations, 0); assert.equal(live.opens(), 2);
  const capturedLaunchFile = join(new TeamOwnerStore(live.root, live.selected.teams[0]!.binding.teamName).directory,
    'launches', runtimeDigest(view.launchId) + '.json');
  const capturedLaunchBytes = readFileSync(capturedLaunchFile, 'utf8');
  const pending = await live.rpc('team.roster.replace', payload, { commandId,
    liveRoster: { phase: 'continue', captureDigest: 'f'.repeat(64), remainingMs: deadline - Date.now() } });
  assert.deepEqual(pending, target, 'a foreign digest only returns the same original capture');
  assert.equal(readFileSync(capturedLaunchFile, 'utf8'), capturedLaunchBytes);
  assert.deepEqual(await roster(), originalRoster);
  assert.equal(preparations, 0, 'a foreign capture cannot invoke the model boundary');
  assert.equal(live.opens(), 2, 'a foreign capture cannot allocate the new native member');
  const reference = (path: string): ReadinessSourceReference => {
    const directories: unknown[] = [];
    let directory = parsePath(path).root;
    const missing = (value: string) => ({ root: live.root, path, present: false,
      digest: managementDigest({ path, root: live.root, directories, missing: value }) });
    for (const part of ['', ...dirname(path).slice(directory.length).split(sep).filter(Boolean)]) {
      if (part) directory = join(directory, part);
      let stat;
      try { stat = lstatSync(directory); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return missing(directory); throw error; }
      assert.ok(stat.isDirectory() && !stat.isSymbolicLink());
      directories.push([directory, stat.dev, stat.ino, stat.mode, stat.uid]);
    }
    let stat;
    try { stat = lstatSync(path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return missing(path); throw error; }
    assert.ok(stat.isFile() && !stat.isSymbolicLink());
    return { root: live.root, path, present: true, digest: managementDigest({ path, root: live.root, directories,
      file: [stat.dev, stat.ino, stat.mode, stat.uid, stat.size, stat.mtimeMs, stat.ctimeMs, stat.nlink],
      bytes: createHash('sha256').update(readFileSync(path)).digest('hex') }) };
  };
  const legacyOrigin: LocalModelReadinessOrigin = { schemaVersion: 1, kind: 'team',
    ownerDigest: managementDigest(live.binding.owner), contextId: 'TEST-context', commandId,
    selectionDigest: managementDigest({ handleId: live.binding.handleId, scope: live.binding.scope, payload, liveRosterCapture: view }),
    workspaces: [{ path: live.root, project: { selectedPath: join(live.root, 'opencode.json'), invalid: false,
      providers: [{ providerId: 'test-provider', baseUrl: 'http://127.0.0.1:9/v1', preset: 'custom', hasConfiguredApiKey: false }],
      sources: ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc'].map(name => reference(join(live.root, name))) },
      global: { notConsulted: 'project-precedence' } }], approval: { notConsulted: 'no-private-target' } };
  const origin = await protectRetainedReadinessOrigin(legacyOrigin, () => {
    assert.equal(live.contexts.every(context => context.isCurrent()), true);
  });
  const remainingMs = deadline - Date.now();
  const envelope = { commandId, liveRoster: { phase: 'continue', captureDigest: view.captureDigest, remainingMs },
    localModelReadinessOrigin: { origin, remainingMs } };
  const rejected = await live.rpc('team.roster.replace', payload, envelope);
  if (authorityFailure) throw authorityFailure;
  assert.equal(authorityChecks, true, 'the actual retained probe guard must exercise its original Team fences');
  assert.equal(preparations, 1, 'the original captured run must reach the closed model-probe boundary');
  assert.equal(runs, 1); assert.equal(closes, 1);
  const probes = [...new FileManagementCommandStore(live.root).list()];
  assert.deepEqual(rejected, { ok: false, code: 'hold', outcome: 'rejected', uncontinuedCapture: view }, JSON.stringify(probes));
  assert.equal(probes.length, 1);
  const probe = probes[0]!;
  assert.equal(probe.kind, 'model.probe');
  if (probe.kind !== 'model.probe') assert.fail();
  assert.equal(probe.phase, 'held'); assert.equal(probe.ok, false); assert.equal(probe.resourceHeld, false);
  assert.equal(probe.readiness, undefined, 'the failing boundary supplies no qualifying model evidence');
  assert.deepEqual(probe.localModelReadinessOrigin, origin);
  assert.equal(probe.readinessScope?.sourceRevision, view.captureDigest);
  assert.deepEqual(await roster(), originalRoster);
  assert.equal(live.opens(), 2, 'a failed model probe must not allocate the target Runtime');
  for (const [index, original] of originals.entries()) {
    assert.deepEqual(live.contexts[index]!.profile, original.profile);
    assert.deepEqual(live.contexts[index]!.request, original.request);
    assert.equal(new FileRuntimeStore(live.root).fenced(original.binding, tx => tx.get()?.phase), 'allocated');
    assert.equal(live.sessions[index]!.closeCalls, 0);
  }
  assert.deepEqual(await live.rpc('team.roster.replace', payload, envelope), rejected);
  assert.equal(preparations, 1); assert.equal(runs, 1); assert.equal(closes, 1);
});

test('configured OpenCode Launch adopts its selected profile before its local model preparation', async t => {
  let preparations = 0, runs = 0;
  const originalPrepare = ProviderManagementCoordinator.prototype.prepareTeamProbeAdmission;
  const prepare: ProviderManagementCoordinator['prepareTeamProbeAdmission'] = async function (
    this: ProviderManagementCoordinator, selected, input, assertOriginal, processOrigin, purpose, origin,
    launcherSource, parentDeadlineMs
  ) {
    assert.equal(selected.provider, 'opencode');
    const admitted = await originalPrepare.call(
      this, selected, input, assertOriginal, processOrigin, purpose, origin, launcherSource, parentDeadlineMs
    );
    const prepareProbe: typeof admitted.prepare = (input, isCurrent, purpose, origin) => {
      const native = admitted.prepare(input, isCurrent, purpose, origin);
      preparations++;
      assert.equal(isCurrent(), true);
      assert.equal(input.providerId, 'test-local');
      assert.equal(input.modelId, 'TEST-model');
      assert.equal(purpose, 'native-local-readiness-v1');
      assert.equal(origin?.workspaces[0]?.path, selected.cwd);
      return { timeoutMs: 30000,
        run: async () => { runs++; assert.equal(isCurrent(), true); return false; },
        close: async originalDeadline => native.close(originalDeadline) };
    };
    return { ...admitted, prepare: bindPreparedReadinessOrigin(prepareProbe, preparedReadinessOrigin(admitted.prepare)) };
  };
  t.mock.method(ProviderManagementCoordinator.prototype, 'prepareTeamProbeAdmission', prepare);
  const f = await openCodeInitialFixture(t, { initial: false, providerId: 'test-local' });
  await prepareInitialLaunch(f);
  const launch = await f.rpc('team.launch.read', {}) as { value: { launchId: string; rosterRevision: string } };
  const commandId = 'TEST-configured-local-launch';
  const payload = { launchId: launch.value.launchId, rosterRevision: launch.value.rosterRevision,
    configuration: { members: [{ memberId: 'alice-id', model: 'test-local/TEST-model', permissions: 'bypass' }] } };
  const reference = (path: string): ReadinessSourceReference => {
    const directories: unknown[] = [];
    let directory = parsePath(path).root;
    const missing = (value: string) => ({ root: f.root, path, present: false,
      digest: managementDigest({ path, root: f.root, directories, missing: value }) });
    for (const part of ['', ...dirname(path).slice(directory.length).split(sep).filter(Boolean)]) {
      if (part) directory = join(directory, part);
      let stat;
      try { stat = lstatSync(directory); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return missing(directory); throw error; }
      assert.ok(stat.isDirectory() && !stat.isSymbolicLink());
      directories.push([directory, stat.dev, stat.ino, stat.mode, stat.uid]);
    }
    let stat;
    try { stat = lstatSync(path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return missing(path); throw error; }
    assert.ok(stat.isFile() && !stat.isSymbolicLink());
    return { root: f.root, path, present: true, digest: managementDigest({ path, root: f.root, directories,
      file: [stat.dev, stat.ino, stat.mode, stat.uid, stat.size, stat.mtimeMs, stat.ctimeMs, stat.nlink],
      bytes: createHash('sha256').update(readFileSync(path)).digest('hex') }) };
  };
  const legacyOrigin: LocalModelReadinessOrigin = { schemaVersion: 1, kind: 'team',
    ownerDigest: managementDigest(f.binding.owner), contextId: 'TEST-context', commandId,
    selectionDigest: managementDigest({ handleId: f.binding.handleId, scope: f.binding.scope, payload }),
    workspaces: [{ path: f.root, project: { selectedPath: join(f.root, 'opencode.json'), invalid: false,
      providers: [{ providerId: 'test-local', baseUrl: 'http://127.0.0.1:9/v1', preset: 'custom', hasConfiguredApiKey: false }],
      sources: ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc'].map(name => reference(join(f.root, name))) },
      global: { notConsulted: 'project-precedence' } }], approval: { notConsulted: 'no-private-target' } };
  const origin = await protectRetainedReadinessOrigin(legacyOrigin, () => {});
  const started = await f.rpc('team.launch.start', payload,
    { commandId, localModelReadinessOrigin: { origin, remainingMs: 60_000 } }) as Record<string, unknown>;
  // The adopted configured profile must reach the one original model preparation, not a reasonless hold.
  assert.equal(preparations, 1, JSON.stringify(started));
  assert.equal(runs, 1);
  assert.deepEqual(started, { ok: false, code: 'hold', outcome: 'unknown', reason: 'unexpected' },
    'the controlled failed probe keeps the original unknown refusal');
  assert.equal(f.opens(), 0, 'a failed model preparation cannot allocate the configured Runtime');
});

for (const outcome of ['confirmed', 'readiness-held', 'native-unknown'] as const)
  test(`live OpenCode Remove starts physical Stop before joining original readiness cleanup: ${outcome}`, async (t) => {
    const live = await openCodeInitialFixture(t, { key: 'TEST-key', liveRemove: true });
    assert.equal(
      ((await live.rpc('runtime.open', { memberId: 'alice-id' })) as { ok: boolean }).ok,
      true
    );
    const admitted = (await live.rpc('runtime.open', live.target, live.command)) as { ok: boolean };
    assert.equal(admitted.ok, true, JSON.stringify(admitted));
    assert.equal(live.opens(), 2);
    const target = live.contexts[1]!,
      driver = live.sessions[1]!,
      peer = live.sessions[0]!;
    const binding = normalizeBinding(target.endpoint.binding),
      runtime = new FileRuntimeStore(live.root);
    assert.equal(target.profile.provider, 'opencode');
    assert.equal(
      runtime.fenced(binding, (tx) => tx.get()?.phase),
      'allocated'
    );
    if (outcome === 'native-unknown') driver.cleanup = 'unknown';
    const before = (await live.rpc('team.roster.read', {})) as { value: TeamRosterConfiguration };
    const payload = { expectedRevision: before.value.revision, members: [] };
    const envelope = {
      commandId: 'TEST-live-stop-order-remove',
      liveRoster: { phase: 'capture' as const, remainingMs: 100_000 },
    };
    const entered = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>();
    const originalCancel = ModelProbeOwner.prototype.cancelTeamPreparations;
    const teamDigest = runtimeDigest(live.selected.teams[0]!.binding);
    const destination = runtimeDigest({ launchId: binding.runId, memberId: binding.memberId });
    let cancellations = 0,
      settled = false;
    const cancellation = t.mock.method(
      ModelProbeOwner.prototype,
      'cancelTeamPreparations',
      async function (this: ModelProbeOwner, ...args: Parameters<typeof originalCancel>) {
        if (args[0] !== teamDigest || args[2] !== destination)
          return originalCancel.apply(this, args);
        assert.equal(args[1], undefined);
        cancellations++;
        // Delay only the existing cleanup boundary after its real original receipt traversal.
        await originalCancel.apply(this, args);
        entered.resolve();
        await release.promise;
        if (outcome === 'readiness-held')
          throw new Error('TEST original readiness cleanup remains held');
      }
    );
    t.after(() => cancellation.mock.restore());
    const pending = live.rpc('team.roster.replace', payload, envelope).then((value) => {
      settled = true;
      return value as LiveRosterResponse;
    });
    let result: LiveRosterResponse;
    try {
      await Promise.race([
        entered.promise,
        pending.then(() => assert.fail('Remove must reach original readiness cleanup')),
      ]);
      await eventually(
        () => driver.closeCalls === 1,
        'pending readiness cleanup cannot postpone original physical Stop'
      );
      assert.equal(
        settled,
        false,
        'physical Stop alone cannot publish completed membership cleanup'
      );
      assert.equal(cancellations, 1);
      assert.equal(peer.closeCalls, 0, 'the original peer remains attached');
      assert.equal(live.opens(), 2, 'Stop and readiness cleanup allocate no successor');
      assert.deepEqual(await live.rpc('team.roster.read', {}), before);
      await eventually(
        () =>
          runtime.fenced(binding, (tx) => tx.get()?.custody) ===
          (outcome === 'native-unknown' ? 'unknown' : 'released'),
        'the actual physical closure result is retained'
      );
    } finally {
      release.resolve();
      result = await pending;
    }
    if (outcome === 'confirmed') {
      assert.ok(result.ok && 'value' in result, JSON.stringify(result));
      const after = (await live.rpc('team.roster.read', {})) as { value: TeamRosterConfiguration };
      assert.equal(
        after.value.members.some((row) => row.memberId === binding.memberId),
        false
      );
      assert.equal(
        after.value.removedMembers.find((row) => row.memberId === binding.memberId)?.name,
        'bob'
      );
    } else {
      assert.ok(result.ok && 'liveRosterPending' in result, JSON.stringify(result));
      assert.equal(result.liveRosterPending.phase, 'held');
      assert.deepEqual(await live.rpc('team.roster.read', {}), before);
    }
    assert.deepEqual(await live.rpc('team.roster.replace', payload, envelope), result);
    assert.equal(driver.closeCalls, 1, 'retained Remove never repeats physical Stop');
    assert.equal(cancellations, 1, 'retained Remove never admits another readiness cleanup');
    assert.equal(peer.closeCalls, 0);
    assert.equal(live.opens(), 2);
    cancellation.mock.restore();
  });

for (const outcome of ['confirmed', 'readiness-held', 'native-unknown'] as const)
  test(`live Remove starts current Stop while historical OpenCode readiness cleanup is pending: ${outcome}`, async (t) => {
    const live = await openCodeInitialFixture(t, {
      key: 'TEST-key',
      liveRemove: true,
      liveRestore: true,
    });
    assert.equal(
      ((await live.rpc('runtime.open', { memberId: 'alice-id' })) as { ok: boolean }).ok,
      true
    );
    assert.equal(
      ((await live.rpc('runtime.open', live.target, live.command)) as { ok: boolean }).ok,
      true
    );
    const historical = live.contexts[1]!,
      historicalDriver = live.sessions[1]!,
      peer = live.sessions[0]!;
    const oldBinding = normalizeBinding(historical.endpoint.binding),
      runtime = new FileRuntimeStore(live.root);
    assert.equal(historical.profile.provider, 'opencode');
    const roster = async () =>
      ((await live.rpc('team.roster.read', {})) as { value: TeamRosterConfiguration }).value;
    const initial = await roster();
    const removed = (await live.rpc(
      'team.roster.replace',
      {
        expectedRevision: initial.revision,
        members: [],
      },
      {
        commandId: 'TEST-multi-stop-first-remove',
        liveRoster: { phase: 'capture', remainingMs: 100_000 },
      }
    )) as LiveRosterResponse;
    assert.ok(removed.ok && 'value' in removed, JSON.stringify(removed));
    assert.equal(historicalDriver.closeCalls, 1);
    assert.equal(
      runtime.fenced(oldBinding, (tx) => tx.get()?.custody),
      'released'
    );
    const afterRemove = await roster(),
      retired = afterRemove.removedMembers.find((row) => row.memberId === oldBinding.memberId);
    assert.ok(retired);
    const restorePayload = {
      expectedRevision: afterRemove.revision,
      members: [{ name: retired.name, ...retired.settings }],
    };
    const restoreId = 'TEST-multi-stop-restore';
    const captured = (await live.rpc('team.roster.replace', restorePayload, {
      commandId: restoreId,
      liveRoster: { phase: 'capture', remainingMs: 100_000 },
    })) as LiveRosterResponse;
    assert.ok(captured.ok && 'liveRosterCapture' in captured, JSON.stringify(captured));
    assert.equal(live.opens(), 2, 'actual Restore capture allocates no native successor');
    const restored = (await live.rpc('team.roster.replace', restorePayload, {
      commandId: restoreId,
      liveRoster: {
        phase: 'continue',
        captureDigest: captured.liveRosterCapture.captureDigest,
        remainingMs: 100_000,
      },
    })) as LiveRosterResponse;
    assert.ok(restored.ok && 'value' in restored, JSON.stringify(restored));
    assert.equal(live.opens(), 3);
    const current = live.contexts[2]!,
      driver = live.sessions[2]!;
    const binding = normalizeBinding(current.endpoint.binding);
    assert.equal(
      current.profile.provider,
      'claude',
      'unchanged retired settings inherit the original saved Team provider'
    );
    assert.equal(binding.memberId, oldBinding.memberId);
    assert.notEqual(runtimeDigest(binding), runtimeDigest(oldBinding));
    assert.notEqual(
      driver,
      historicalDriver,
      'the two actual Runtime originals have distinct physical drivers'
    );
    assert.equal(
      runtime.fenced(binding, (tx) => tx.get()?.phase),
      'allocated'
    );
    if (outcome === 'native-unknown') driver.cleanup = 'unknown';
    const before = await roster(),
      payload = { expectedRevision: before.revision, members: [] };
    const envelope = {
      commandId: 'TEST-multi-stop-second-remove',
      liveRoster: { phase: 'capture' as const, remainingMs: 100_000 },
    };
    const entered = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>();
    const originalCancel = ModelProbeOwner.prototype.cancelTeamPreparations;
    const teamDigest = runtimeDigest(live.selected.teams[0]!.binding);
    const destination = runtimeDigest({
      launchId: oldBinding.runId,
      memberId: oldBinding.memberId,
    });
    let cancellations = 0,
      settled = false;
    const cancellation = t.mock.method(
      ModelProbeOwner.prototype,
      'cancelTeamPreparations',
      async function (this: ModelProbeOwner, ...args: Parameters<typeof originalCancel>) {
        if (args[0] !== teamDigest || args[2] !== destination)
          return originalCancel.apply(this, args);
        assert.equal(args[1], undefined);
        cancellations++;
        await originalCancel.apply(this, args);
        entered.resolve();
        await release.promise;
        if (outcome === 'readiness-held')
          throw new Error('TEST historical readiness cleanup remains held');
      }
    );
    t.after(() => cancellation.mock.restore());
    const pending = live.rpc('team.roster.replace', payload, envelope).then((value) => {
      settled = true;
      return value as LiveRosterResponse;
    });
    let result: LiveRosterResponse;
    try {
      await Promise.race([
        entered.promise,
        pending.then(() => assert.fail('Remove must retain the historical cleanup target')),
      ]);
      await eventually(
        () => driver.closeCalls === 1,
        'historical readiness debt cannot postpone current physical Stop'
      );
      assert.equal(settled, false, 'all original cleanup outcomes precede roster publication');
      assert.equal(cancellations, 1);
      assert.equal(historicalDriver.closeCalls, 1, 'historical released Stop is not repeated');
      assert.equal(peer.closeCalls, 0);
      assert.equal(live.opens(), 3);
      assert.deepEqual(await roster(), before);
      await eventually(
        () =>
          runtime.fenced(binding, (tx) => tx.get()?.custody) ===
          (outcome === 'native-unknown' ? 'unknown' : 'released'),
        'current physical custody outcome is retained'
      );
    } finally {
      release.resolve();
      result = await pending;
    }
    if (outcome === 'confirmed') {
      assert.ok(result.ok && 'value' in result, JSON.stringify(result));
      assert.equal(
        (await roster()).members.some((row) => row.memberId === binding.memberId),
        false
      );
    } else {
      assert.ok(result.ok && 'liveRosterPending' in result, JSON.stringify(result));
      assert.equal(result.liveRosterPending.phase, 'held');
      assert.deepEqual(await roster(), before);
    }
    assert.deepEqual(await live.rpc('team.roster.replace', payload, envelope), result);
    assert.equal(cancellations, 1, 'retained Remove cannot repeat historical readiness cleanup');
    assert.equal(historicalDriver.closeCalls, 1);
    assert.equal(driver.closeCalls, 1);
    assert.equal(peer.closeCalls, 0);
    assert.equal(live.opens(), 3);
    cancellation.mock.restore();
  });

test('NDJSON unknown native cleanup keeps the saved roster and its original grants bound', async (t) => {
  const f = await fixture(t, {
    unknownCleanup: true,
    changeProfile: (profile) => {
      profile.teams[0]!.members[0]!.role = 'lead';
      for (const kind of ['missing', 'revoked'] as const) {
        const original = profile.teams[0]!;
        const binding = { ...original.binding,
          teamId: 'TEST-product-' + kind, teamName: 'test-product-' + kind };
        profile.teams.push({
          binding,
          scope: { ...original.scope, teamId: binding.teamId, runId: 'TEST-product-run-' + kind },
          members: [{ memberId: 'product-lead', name: 'product-lead', role: 'lead' }],
          grants: kind === 'missing' ? [] : [{ principalId: profile.principalId,
            memberName: 'user', permissions: ['read'], revoked: true }],
        });
      }
    },
  });
  const assertProductReadRefused = async () => {
    for (const team of f.selected.teams.slice(1))
      assert.deepEqual(await f.rpc('team.snapshot', {}, {
        binding: { ...f.binding, scope: team.scope },
      }), { ok: false, code: 'forbidden', outcome: 'rejected' },
      'composition presence does not grant actor read');
  };
  await assertProductReadRefused();
  const initial = (await f.rpc('team.roster.read', {})) as { value: TeamRosterConfiguration };
  await f.rpc('runtime.open', { memberId: 'alice-id' });
  await f.rpc('runtime.stop', { memberId: 'alice-id' });
  const payload = {
    expectedRevision: initial.value.revision,
    members: [{ name: 'bob', workflow: 'TEST new settings' }],
  };
  assert.deepEqual(
    await f.rpc('team.roster.replace', payload, { commandId: 'TEST-unknown-custody' }),
    { ok: false, code: 'hold', outcome: 'unknown' }
  );
  assert.deepEqual(await f.rpc('team.roster.read', {}), { ok: true, value: initial.value });
  assert.deepEqual(await f.rpc('team.roster.lookup', {}, { commandId: 'TEST-unknown-custody' }), {
    ok: true,
    value: null,
  });
  assert.equal(f.opens(), 1);
  let original = '';
  delete f.selected.runtime;
  await f.restart('failed', () => {
    original = JSON.stringify(new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.get()));
  });
  assert.equal(f.opens(), 1, 'no-current-runtime composition still retains old unknown custody');
  assert.equal((await f.rpc('team.snapshot', {}) as { ok: boolean }).ok, true);
  assert.deepEqual(await f.rpc('runtime.open', { memberId: 'alice-id' }),
    { ok: false, code: 'hold', outcome: 'unknown' });
  await assertProductReadRefused();
  assert.equal((await f.dispose()).cleanup, 'failed');
  assert.equal(JSON.stringify(new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.get())), original);

  // TEST corruption is introduced only after the original owner completed its cleanup attempt.
  const privateState = join(f.root, 'teams', f.selected.teams[1]!.binding.teamName, '.host-owner', 'state.json');
  const before = readFileSync(privateState, 'utf8');
  await assert.rejects(f.restart('failed', () => {
    writeFileSync(privateState, JSON.stringify({ ...JSON.parse(before), runtimeCaptures: [{}] }));
  }), { code: 'hold' }, 'malformed original history cannot become an empty inaccessible Team');
  assert.equal(f.opens(), 1);
  assert.equal(JSON.stringify(new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.get())), original);

  const retained = await fixture(t, { independentProviders: true, changeProfile(selected) {
    const team = selected.teams[0]!, base = selected.runtime!.members[0]!;
    team.members[0]!.role = 'lead';
    team.savedSettings = { cwd: base.cwd, providerId: 'anthropic' };
    team.members[1]!.delivery = { ...team.members[0]!.delivery!, memberId: 'bob-id' };
    team.grants.push({ principalId: 'TEST-retained-bob', memberName: 'bob', permissions: ['read', 'task.write', 'message.write'] });
    selected.runtime!.members.push({ ...structuredClone(base), memberId: 'bob-id', principalId: 'TEST-retained-bob', sessionId: 'TEST-retained-bob' });
  } });
  for (const memberId of ['alice-id', 'bob-id'])
    assert.equal((await retained.rpc('runtime.open', { memberId }) as { ok: boolean }).ok, true);
  const beforeRemove = await retained.rpc('team.roster.read', {}) as { value: TeamRosterConfiguration };
  const targetDriver = retained.sessions[1]!, targetBinding = normalizeBinding(retained.contexts[1]!.endpoint.binding);
  targetDriver.cleanup = 'unknown';
  assert.equal((await retained.rpc('runtime.stop', { memberId: 'alice-id' }) as { ok: boolean }).ok, true);
  const removePayload = { expectedRevision: beforeRemove.value.revision, members: [] };
  const unknown = await retained.rpc('team.roster.replace', removePayload, { commandId: 'TEST-retained-remove',
    liveRoster: { phase: 'capture', remainingMs: 100_000 } }) as LiveRosterResponse;
  assert.ok(unknown.ok && 'liveRosterPending' in unknown);
  assert.equal(unknown.liveRosterPending.phase, 'held');
  assert.equal(targetDriver.closeCalls, 1, 'an inactive lead cannot bypass the retained target cleanup');
  assert.equal(new FileRuntimeStore(retained.root).fenced(targetBinding, tx => tx.get()?.custody), 'unknown');
  assert.deepEqual(await retained.rpc('team.roster.read', {}), beforeRemove);
  assert.deepEqual(await retained.rpc('team.roster.lookup', { expected: removePayload }, {
    commandId: 'TEST-retained-remove', liveRoster: { phase: 'read' } }), unknown);
  assert.deepEqual(await retained.rpc('team.roster.replace', removePayload, {
    commandId: 'TEST-retained-remove', liveRoster: { phase: 'capture', remainingMs: 100_000 } }), unknown);
  assert.equal(targetDriver.closeCalls, 1, 'retained failure is not a second Stop admission');
  assert.equal(retained.opens(), 2);
  await retained.restart('failed');
  assert.deepEqual(await retained.rpc('team.roster.lookup', { expected: removePayload }, {
    commandId: 'TEST-retained-remove', liveRoster: { phase: 'read' } }), unknown);
  assert.deepEqual(await retained.rpc('team.roster.read', {}), beforeRemove);
  assert.equal(retained.opens(), 2, 'cold failed cleanup cannot create another provider');
});
function assertSameLaunch(actual: unknown, expected: unknown, message?: string): void {
  const next = actual as { ok: boolean; value: { observedAtMs: number } };
  const previous = expected as typeof next;
  assert.equal(typeof next.value.observedAtMs, 'number');
  assert.ok(next.value.observedAtMs >= previous.value.observedAtMs);
  // The Host made a fresh observation; every identity/state field must remain exact.
  assert.deepEqual(
    { ...next, value: { ...next.value, observedAtMs: previous.value.observedAtMs } },
    previous,
    message
  );
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}
/**
 * Waits on real file and child-process work, so the bound is wall time rather than event-loop
 * turns: on a loaded runner a fixed turn count expires before the same I/O has completed.
 * `hrtime` is not faked by the Date-only mock timers some tests enable.
 */
const EVENTUALLY_TIMEOUT_NS = 60_000_000_000n;
async function eventually(check: () => boolean, message: string): Promise<void> {
  const started = process.hrtime.bigint();
  while (!check()) {
    if (process.hrtime.bigint() - started > EVENTUALLY_TIMEOUT_NS) assert.fail(message);
    await tick();
  }
}

/** Controlled native boundary only: Team, Runtime, HTTP MCP and NDJSON are real. */
class ControlledSession implements Session {
  readonly sessionRef = 'PRIVATE-native-session';
  readonly submits: Input[] = [];
  closeCalls = 0;
  cleanup: CloseReceipt['cleanup'] = 'confirmed';
  private readonly events: Event[] = [];
  private waiter: (() => void) | undefined;
  private ended = false;
  private readonly progress: () => void;
  constructor(progress: () => void) {
    this.progress = progress;
  }
  submit: Session['submit'] = async (input) => {
    this.submits.push(input);
    return {
      ok: true,
      value: {
        inputId: input.inputId,
        operationRef: input.operationRef,
        delivery: 'client-consumed',
        providerAcceptance: 'unknown',
      },
    };
  };
  observe = async function* (this: ControlledSession): AsyncIterable<Event> {
    while (!this.ended || this.events.length) {
      const event = this.events.shift();
      if (event) {
        yield event;
        // Like the real provider wrapper, notify only after Runtime persisted the event.
        this.progress();
      } else
        await new Promise<void>((resolve) => {
          this.waiter = resolve;
        });
    }
  };
  respondToInteraction: Session['respondToInteraction'] = async () => ({
    ok: true,
    value: undefined,
  });
  interrupt: Session['interrupt'] = async () => ({
    ok: true,
    value: { requested: true, terminal: 'unconfirmed' },
  });
  checkReadiness: Session['checkReadiness'] = async () => ({ ok: true, value: undefined });
  checkpoint: Session['checkpoint'] = () => ({ ok: false, code: 'unsupported' });
  close: Session['close'] = async () => {
    this.closeCalls++;
    this.ended = true;
    this.waiter?.();
    return { logicallyClosed: true, cleanup: this.cleanup };
  };
  /** The native process goes away on its own. */
  die(): void {
    this.ended = true;
    this.waiter?.();
  }
  emit(event: Event): void {
    this.events.push(event);
    this.waiter?.();
    this.waiter = undefined;
  }
  finish(index: number): void {
    const input = this.submits[index];
    assert.ok(input);
    this.emit({
      kind: 'result',
      sessionRef: this.sessionRef,
      inputId: input.inputId,
      operationRef: input.operationRef,
      outcome: 'succeeded',
    });
  }
}

function fixtureFingerprintIdentity(selected: TeamHostProfile, freshNamespace = false) {
  const file = new FileHostFingerprintIdentity(selected.owner.storageRoot, {
    ownerId: selected.owner.ownerId, profileId: selected.owner.profileId,
  }, () => {});
  const captured = file.readExisting() ?? (freshNamespace ? file.createInitial(() => {}) : undefined);
  assert.ok(captured, 'the actual TEST namespace has its original Host identity');
  return captured;
}

function controlledOpenCodeCheckpoint() {
  // Pinned codec metadata only. The surrounding credential/file wrapper is issued by the actual adapter helper.
  return { version: 1 as const, engine: 'opencode-v2' as const, nativeSessionId: 'ses_TESTowned',
    compatibility: '772f246ae4fb87d63d3da2d9b48448fcdc9166455519b56b5c21ea02b8ae2477' };
}

async function fixtureOpenCodeConfigurationSource(selected: TeamHostProfile, member: OpenCodeMemberProfile) {
  const identity = fixtureFingerprintIdentity(selected, true);
  const prepared = await PreparedOpenCodeConfigurationSource.fresh(member, identity.value.fingerprintKdf,
    () => { identity.assertCurrent(); return true; }, () => identity.assertCurrent());
  return prepared.reference;
}

async function openCodeInitialFixture(t: TestContext, options: {
  freshRoot?: string;
  key?: string; fileContent?: string; initial?: boolean; onOpen?(context: MemberProviderContext): void | Promise<void>;
  liveRemove?: boolean;
  liveRestore?: boolean;
  /** Local readiness origins accept only lowercase native provider IDs. */
  providerId?: string;
} = {}) {
  const commandId = 'TEST-runtime-preparation-original';
  const providerId = options.providerId ?? 'TEST-provider';
  const f = await fixture(t, { independentProviders: true,
    ...(options.freshRoot ? { freshRoot: options.freshRoot } : {}),
    ...(options.onOpen ? { onOpen: options.onOpen } : {}), async changeProfile(selected) {
      const original = selected.runtime!.members[0]!, root = selected.owner.storageRoot;
      const platform = process.platform, arch = process.arch;
      if ((platform !== 'linux' && platform !== 'darwin' && platform !== 'win32') ||
          (arch !== 'x64' && arch !== 'arm64')) assert.fail();
      const environment = { HOME: join(root, 'home'), XDG_CONFIG_HOME: join(root, 'config'),
        XDG_DATA_HOME: join(root, 'data'), XDG_CACHE_HOME: join(root, 'cache'),
        ...(process.platform === 'win32' ? { USERPROFILE: join(root, 'home') } : {}) };
      for (const directory of new Set(Object.values(environment))) mkdirSync(directory);
      writeFileSync(join(root, 'opencode.json'), JSON.stringify({ provider: { [providerId]: {
        npm: '@ai-sdk/openai-compatible', options: { baseURL: 'http://127.0.0.1:9/v1',
          ...(options.key === undefined ? {} : { apiKey: options.key }) },
        models: { 'TEST-model': { name: 'TEST original model' } },
      } } }), { mode: 0o600 });
      if (options.fileContent !== undefined)
        writeFileSync(join(root, 'TEST-selected-key'), options.fileContent, { mode: 0o600 });
      const member: OpenCodeMemberProfile = {
        provider: 'opencode', nativeGeneration: 'v2', protocolRevision: '2.1.4',
        teamId: original.teamId, memberId: original.memberId, principalId: original.principalId,
        sessionId: original.sessionId, generation: original.generation, configRevision: original.configRevision,
        cwd: root, model: 'TEST-model', accountBinding: 'TEST-account', executable: original.executable,
        environment, endpoint: 'http://127.0.0.1:19181', nativeOptions: { providerId, agent: 'build' },
        limits: { ...original.limits, timeoutMs: 30000 },
        embedded: { directory: join(root, 'engine'), manifestSha256: 'e'.repeat(64), version: '2.1.4',
          platform, arch, externalDirectory: 'deny' },
      };
      member.embedded!.configurationSource = await fixtureOpenCodeConfigurationSource(selected, member);
      if (options.liveRemove) {
        original.limits = { ...original.limits, timeoutMs: 30000 };
        const team = selected.teams[0]!;
        team.members[0]!.role = 'lead';
        team.savedSettings = { cwd: root, providerId: 'anthropic' };
        member.memberId = 'bob-id';
        member.principalId = 'TEST-stop-order-bob';
        member.sessionId = 'TEST-stop-order-bob';
        member.capturedMcpServers = {};
        team.members[1]!.delivery = { ...team.members[0]!.delivery!, memberId: member.memberId };
        team.grants.push({ principalId: member.principalId, memberName: 'bob',
          permissions: ['read', 'task.write', 'message.write'] });
        selected.runtime!.members = [original, member];
        if (options.liveRestore) {
          original.capturedMcpServers = {};
          selected.runtime!.providerTemplates = [structuredClone(original), structuredClone(member)];
        }
      } else selected.runtime!.members = [member];
      if (options.initial !== false)
        selected.runtime!.initialModelAdmissions = [await captureInitialRuntimeModelAdmission(selected, {
          method: 'runtime.open', teamId: member.teamId, commandId, payload: { memberId: member.memberId },
        })];
    },
  });
  return { ...f, command: { commandId }, target: { memberId: options.liveRemove ? 'bob-id' : 'alice-id' } };
}


// The actual test runs one child at a time and never rewrites a launch/readiness journal.
const retainedOpenCodeCrashSchema = z
  .object({
    version: z.literal(1),
    profile: teamHostProfileSchema,
    commandId: z.literal('TEST-c10-original-restore'),
    reference: z.string().regex(/^cp1-[a-f0-9]{64}$/u),
    launchId: z.string().min(1),
    launchSha256: z.string().regex(/^[a-f0-9]{64}$/u),
    checkpointSha256: z.string().regex(/^[a-f0-9]{64}$/u),
    leaseSha256: z.string().regex(/^[a-f0-9]{64}$/u),
    header: z
      .object({
        sha256: z.string().regex(/^[a-f0-9]{64}$/u),
        dev: z.string(),
        ino: z.string(),
      })
      .strict(),
  })
  .strict();

const retainedOpenCodeDigest = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');

function retainedOpenCodeOriginal(profile: TeamHostProfile, reference: string, launchId: string) {
  const definition = profile.teams[0]!;
  const source = definition.members.find((member) => member.memberId === 'alice-id');
  assert.ok(source?.delivery);
  const sourceBinding = normalizeBinding(source.delivery);
  const store = new TeamOwnerStore(profile.owner.storageRoot, definition.binding.teamName, {
    createNamespace: false,
  });
  const launchPath = 'launches/' + runtimeDigest(launchId) + '.json';
  const read = () =>
    store.fenced(() => {
      // This actual reader validates the complete launch record and both digest companions.
      const selected = new FileTeamRuntimeBindings(store).profileOriginal(sourceBinding);
      const selection = selected.selection;
      assert.ok(selection?.restore);
      assert.equal(selection.restore.reference, reference);
      assert.deepEqual(normalizeBinding(selection.restore.sourceBinding), sourceBinding);
      const record = store.read<TeamLaunchRecord>(launchPath);
      assert.ok(record);
      const member = record.members.find((row) => row.memberId === sourceBinding.memberId);
      assert.ok(member);
      const attempt = member.attempts.find((row) => row.attemptId === member.currentAttemptId);
      assert.ok(attempt);
      const consumers = record.readiness?.consumers.filter(
        (row) =>
          row.memberId === sourceBinding.memberId &&
          row.sourceAttemptId === attempt.attemptId &&
          runtimeDigest(row.binding) === runtimeDigest(selection.binding) &&
          row.disposition !== 'retired'
      );
      assert.equal(consumers?.length, 1);
      const consumer = consumers?.[0];
      assert.ok(consumer?.continuation);
      assert.equal(consumer.continuation.reference, reference);
      return { record, attempt, consumer, selection };
    });
  return {
    store,
    sourceBinding,
    read,
    launchPath: join(store.directory, launchPath),
    checkpointPath: join(profile.owner.storageRoot, 'runtime-checkpoints', reference + '.json'),
    headerPath: join(profile.owner.storageRoot, '.host-fingerprint-identity.json'),
    leasePath: join(profile.owner.storageRoot, '.legacy-agent-host-writer.lock'),
  };
}

/** Real process death after the original Team claim; no Host dispose/seal or journal restoration. */
async function crashRetainedOpenCodeProducer(t: TestContext, root: string): Promise<never> {
  const f = await openCodeInitialFixture(t, {
    freshRoot: root,
    key: 'TEST-c10-inline-key',
    onOpen(context) {
      assert.ok(context.preparedOpenCodeAccount?.configuration);
      assert.ok(context.preparedOpenCodeAccount.credential);
      assert.equal(context.canAllocate(), true);
      context.preparedOpenCodeAccount.configuration.bindRunningSession();
    },
  });
  const opened = z
    .object({ ok: z.literal(true) })
    .passthrough()
    .parse(await f.rpc('runtime.open', f.target, f.command));
  assert.equal(opened.ok, true);
  assert.equal(f.opens(), 1);
  const context = f.contexts[0]!;
  const account = context.preparedOpenCodeAccount;
  assert.ok(account?.credential);
  assert.equal(account.credential.present, true);
  const scopeDigest = account.nativeCredentialScopeDigest;
  assert.ok(scopeDigest);
  const credential = account.credential,
    native = controlledOpenCodeCheckpoint();
  const memberBinding = context.preparedOpenCodeBinding;
  assert.ok(memberBinding);
  f.session().checkpoint = () =>
    captureOpenCodeV2EmbeddedCheckpoint({
      result: { ok: true, value: native },
      binding: memberBinding,
      credential,
      nativeSessionId: native.nativeSessionId,
      scopeDigest,
    });
  const checkpoint = z
    .object({
      ok: z.literal(true),
      value: z
        .object({
          status: z.literal('published'),
          reference: z.string().regex(/^cp1-[a-f0-9]{64}$/u),
        })
        .passthrough(),
    })
    .passthrough()
    .parse(await f.rpc('runtime.checkpoint', { ...f.target, checkpointId: 'TEST-c10-original' }));
  z.object({ ok: z.literal(true) })
    .passthrough()
    .parse(await f.rpc('runtime.stop', f.target));
  assert.equal(f.session().closeCalls, 1);
  const launch = z
    .object({ ok: z.literal(true), value: z.object({ launchId: z.string() }).passthrough() })
    .passthrough()
    .parse(await f.rpc('team.launch.read', {}));
  const original = retainedOpenCodeOriginal(
    f.selected,
    checkpoint.value.reference,
    launch.value.launchId
  );
  const captured = new WeakMap<
    RuntimeSessionPreparation,
    {
      input: Extract<RuntimeSessionPreparationRequest, { kind: 'restore' }>;
      launch: RuntimeLaunchPreparationEvidence;
    }
  >();
  const prepareSession = RuntimeOwner.prototype.prepareSession;
  t.mock.method(
    RuntimeOwner.prototype,
    'prepareSession',
    function (this: RuntimeOwner, ...args: Parameters<typeof prepareSession>) {
      const flight = prepareSession.apply(this, args),
        input = args[0],
        evidence = args[2];
      if (input.kind === 'restore') {
        assert.equal(input.reference, checkpoint.value.reference);
        assert.ok(evidence);
        void flight.result.then(
          (prepared) => captured.set(prepared, { input: structuredClone(input), launch: evidence }),
          () => {}
        );
      }
      return flight;
    }
  );
  t.mock.method(
    RuntimeSessionPreparation.prototype,
    'open',
    function (this: RuntimeSessionPreparation, request?: RuntimeSessionPreparationRequest) {
      const value = captured.get(this);
      assert.ok(value, 'only the real selected restore handle reaches the crash boundary');
      assert.deepEqual(request, value.input, 'the actual consumer must pass the exact selected request');
      this.assertMatches(value.input);
      value.launch.assertClaimed();
      const selected = original.read();
      assert.equal(selected.attempt.claimed, true);
      assert.equal(selected.attempt.noAllocation, false);
      assert.equal(selected.attempt.status, 'pending-bootstrap');
      assert.equal(selected.attempt.reason, 'opening');
      assert.ok(selected.attempt.startedAtMs > 0);
      assert.ok(Date.now() < selected.attempt.deadlineMs);
      assert.equal(selected.consumer.disposition, 'pending');
      assert.equal(selected.selection.restore?.commandId, 'TEST-c10-original-restore');
      assert.deepEqual(value.input.binding, normalizeBinding(selected.selection.binding));
      new FileRuntimeStore(root).fenced(value.input.binding, (tx) => {
        assert.equal(tx.get(), undefined, 'Team claimed before the first target Runtime intent');
        const rows = tx.siblings();
        assert.equal(rows.length, 1);
        assert.deepEqual(rows[0]!.binding, original.sourceBinding);
        assert.equal(rows[0]!.phase, 'closed');
        assert.equal(rows[0]!.custody, 'released');
      });
      assert.equal(f.opens(), 1, 'the restored native factory has never been invoked');
      const header = lstatSync(original.headerPath, { bigint: true });
      const lease = readFileSync(original.leasePath);
      assert.equal(lease.toString('utf8').split('\n')[0], String(process.pid));
      const snapshot = retainedOpenCodeCrashSchema.parse({
        version: 1,
        profile: f.selected,
        commandId: 'TEST-c10-original-restore',
        reference: checkpoint.value.reference,
        launchId: launch.value.launchId,
        launchSha256: retainedOpenCodeDigest(readFileSync(original.launchPath)),
        checkpointSha256: retainedOpenCodeDigest(readFileSync(original.checkpointPath)),
        leaseSha256: retainedOpenCodeDigest(lease),
        header: {
          sha256: retainedOpenCodeDigest(readFileSync(original.headerPath)),
          dev: String(header.dev),
          ino: String(header.ino),
        },
      });
      writeFileSync(join(root, 'TEST-c10-crash.json'), JSON.stringify(snapshot), { mode: 0o600 });
      // Synchronous process termination leaves the real PID/token lease and all owner journals intact.
      // The parent verifies that neither cleanup nor the Runtime allocation happened before exit.
      process.exit(86);
    }
  );
  await f.rpc(
    'runtime.restore',
    {
      ...f.target,
      expectedGeneration: f.runtimeBinding.generation,
      reference: checkpoint.value.reference,
    },
    { commandId: 'TEST-c10-original-restore' }
  );
  return assert.fail('the real selected restore did not reach its post-claim crash boundary');
}

for (const deny of [false, true]) {
  const name = 'C10 actual OpenCode producer keeps a crashed original claim: revoke=' + deny;
  // Compose the separate 30s Open and original 30s Restore; cold recovery keeps that cutoff.
  // The remaining 60s bounds fixture, process, checkpoint, restart and cleanup work together.
  test(name, { timeout: 120000 }, async (t) => {
    const childRoot = process.env.AGENT_TEAMS_TEST_C10_CRASH_ROOT;
    if (childRoot !== undefined) {
      assert.equal(realpathSync(childRoot), childRoot);
      assert.equal(dirname(childRoot), realpathSync(tmpdir()));
      assert.ok(parsePath(childRoot).base.startsWith('TEST-c10-opencode-crash-'));
      return crashRetainedOpenCodeProducer(t, childRoot);
    }
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-c10-opencode-crash-')));
    const environment: NodeJS.ProcessEnv = {
      ...process.env,
      AGENT_TEAMS_TEST_C10_CRASH_ROOT: root,
    };
    delete environment.NODE_PATH;
    delete environment.NODE_TEST_CONTEXT;
    const child = spawn(
      process.execPath,
      [
        '--test',
        '--test-isolation=none',
        '--test-name-pattern=^' + name + '$',
        fileURLToPath(import.meta.url),
      ],
      {
        env: environment,
        stdio: ['ignore', 'pipe', 'pipe'],
        signal: t.signal,
      }
    );
    let diagnostics = '';
    const collect = (chunk: Buffer) => {
      diagnostics = (diagnostics + chunk.toString()).slice(-16384);
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code, signal) => resolve({ code, signal }));
      }
    );
    let cold: Awaited<ReturnType<typeof fixture>> | undefined;
    let pending: Promise<unknown> | undefined;
    const release = Promise.withResolvers<void>();
    try {
      assert.deepEqual(await exited, { code: 86, signal: null }, diagnostics);
      const snapshot = retainedOpenCodeCrashSchema.parse(
        JSON.parse(readFileSync(join(root, 'TEST-c10-crash.json'), 'utf8'))
      );
      assert.equal(snapshot.profile.owner.storageRoot, root);
      const original = retainedOpenCodeOriginal(
        snapshot.profile,
        snapshot.reference,
        snapshot.launchId
      );
      const before = original.read(),
        originalAttempt = structuredClone(before.attempt);
      const targetBinding = normalizeBinding(before.selection.binding);
      const launchBytes = readFileSync(original.launchPath),
        checkpointBytes = readFileSync(original.checkpointPath);
      const leaseBytes = readFileSync(original.leasePath),
        headerBytes = readFileSync(original.headerPath);
      assert.equal(retainedOpenCodeDigest(launchBytes), snapshot.launchSha256);
      assert.equal(retainedOpenCodeDigest(checkpointBytes), snapshot.checkpointSha256);
      assert.equal(retainedOpenCodeDigest(leaseBytes), snapshot.leaseSha256);
      assert.equal(leaseBytes.toString('utf8').split('\n')[0], String(child.pid));
      assert.equal(originalAttempt.claimed, true);
      assert.equal(originalAttempt.noAllocation, false);
      assert.equal(before.consumer.disposition, 'pending');
      assert.ok(
        Date.now() < originalAttempt.deadlineMs,
        'the old cutoff remains the only operation budget'
      );
      const assertOriginalFiles = () => {
        assert.deepEqual(readFileSync(original.launchPath), launchBytes);
        assert.deepEqual(readFileSync(original.checkpointPath), checkpointBytes);
        assert.deepEqual(readFileSync(original.headerPath), headerBytes);
        const header = lstatSync(original.headerPath, { bigint: true });
        assert.equal(retainedOpenCodeDigest(headerBytes), snapshot.header.sha256);
        assert.equal(String(header.dev), snapshot.header.dev);
        assert.equal(String(header.ino), snapshot.header.ino);
      };
      assertOriginalFiles();
      const runtime = new FileRuntimeStore(root);
      assert.equal(
        runtime.fenced(targetBinding, (tx) => tx.get()),
        undefined
      );
      const commands = new FileManagementCommandStore(root, true);
      const originalCommands = [...commands.list()];
      let authority: { owner: TeamOwner; connection: ReturnType<TeamOwner['connect']> } | undefined;
      const connect = TeamOwner.prototype.connect;
      t.mock.method(
        TeamOwner.prototype,
        'connect',
        function (this: TeamOwner, ...args: Parameters<typeof connect>) {
          const value = connect.apply(this, args);
          if (args[0] === snapshot.profile.principalId)
            authority = { owner: this, connection: value };
          return value;
        }
      );
      const newHeader = t.mock.method(FileHostFingerprintIdentity.prototype, 'createInitial', () =>
        assert.fail('a real cold restore cannot mint a replacement Header')
      );
      let evidence: RuntimeLaunchPreparationEvidence | undefined;
      const prepareSession = RuntimeOwner.prototype.prepareSession;
      const preparation = t.mock.method(
        RuntimeOwner.prototype,
        'prepareSession',
        function (this: RuntimeOwner, ...args: Parameters<typeof prepareSession>) {
          assert.equal(args[0].kind, 'restore');
          assert.deepEqual(args[0].binding, targetBinding);
          assert.ok(args[2]);
          assert.equal(evidence, undefined, 'one real owner preparation for the replayed original');
          evidence = args[2];
          assert.equal(
            evidence.assertAttempt(originalAttempt, original.read().attempt),
            'retained'
          );
          assert.throws(() => evidence!.assertClaimed(), /Team launch hold/);
          return prepareSession.apply(this, args);
        }
      );
      const entered = Promise.withResolvers<() => void>();
      const fresh = PreparedOpenCodeAccount.fresh;
      const accountPreparation = t.mock.method(
        PreparedOpenCodeAccount,
        'fresh',
        async function (this: typeof PreparedOpenCodeAccount, ...args: Parameters<typeof fresh>) {
          const value = await fresh.apply(this, args);
          assert.ok(evidence, 'this is the actual OpenCode producer inside the Runtime flight');
          assert.equal(
            evidence.assertAttempt(originalAttempt, original.read().attempt),
            'retained'
          );
          assertOriginalFiles();
          entered.resolve(args[4]);
          await release.promise;
          return value;
        }
      );
      cold = await fixture(t, {
        coldProfile: snapshot.profile,
        independentProviders: true,
        onOpen(context) {
          assert.ok(context.preparedOpenCodeAccount?.configuration);
          assert.ok(context.preparedOpenCodeAccount.credential);
          assert.ok(
            context.preparedOpenCodeCheckpoint instanceof PreparedOpenCodeV2EmbeddedCheckpoint
          );
          assert.equal(
            context.preparedOpenCodeCheckpoint.nativeSessionId,
            controlledOpenCodeCheckpoint().nativeSessionId
          );
          assert.equal(context.canAllocate(), true);
          assert.ok(evidence);
          const claimed = original.read().attempt;
          assert.equal(evidence.assertAttempt(originalAttempt, claimed), 'claimed');
          evidence.assertClaimed();
          assert.notEqual(claimed.hostIncarnation, originalAttempt.hostIncarnation);
          assert.equal(claimed.startedAtMs, originalAttempt.startedAtMs);
          assert.equal(claimed.deadlineMs, originalAttempt.deadlineMs);
          const opening = runtime.fenced(targetBinding, (tx) => tx.get());
          assert.equal(opening?.phase, 'opening');
          assert.equal(opening?.hostIncarnation, claimed.hostIncarnation);
          context.preparedOpenCodeAccount.configuration.bindRunningSession();
        },
      });
      assert.equal(readFileSync(original.leasePath, 'utf8').split('\n')[0], String(process.pid));
      assert.notDeepEqual(
        readFileSync(original.leasePath),
        leaseBytes,
        'the actual Host acquired the abandoned child PID/token lease through ordinary recovery'
      );
      assertOriginalFiles();
      assert.equal(cold.opens(), 0);
      pending = cold.rpc(
        'runtime.restore',
        {
          memberId: targetBinding.memberId,
          expectedGeneration: original.sourceBinding.generation,
          reference: snapshot.reference,
        },
        { commandId: snapshot.commandId }
      );
      const assertOperationOriginal = await Promise.race([
        entered.promise,
        pending.then(() => assert.fail('restore must enter actual OpenCode account preparation')),
      ]);
      assert.ok(evidence);
      assert.equal(evidence.assertAttempt(originalAttempt, original.read().attempt), 'retained');
      assertOriginalFiles();
      assert.equal(
        runtime.fenced(targetBinding, (tx) => tx.get()),
        undefined
      );
      assert.equal(cold.opens(), 0);
      if (deny) {
        assert.ok(authority);
        const principal = snapshot.profile.runtime!.members[0]!.principalId;
        authority.connection.revoke(principal);
        assert.equal(
          authority.owner.authorizeRuntimeAccess(principal, targetBinding, 'control'),
          false
        );
        assert.throws(
          assertOperationOriginal,
          'the same actual producer guard observes real revocation'
        );
      }
      release.resolve();
      const result = await pending;
      if (deny) {
        assert.equal(cold.opens(), 0);
        assert.equal(
          runtime.fenced(targetBinding, (tx) => tx.get()),
          undefined
        );
        assertOriginalFiles();
      } else {
        z.object({ ok: z.literal(true) })
          .passthrough()
          .parse(result);
        assert.equal(cold.opens(), 1);
        const adopted = original.read();
        assert.equal(adopted.attempt.startedAtMs, originalAttempt.startedAtMs);
        assert.equal(adopted.attempt.deadlineMs, originalAttempt.deadlineMs);
        assert.notEqual(adopted.attempt.hostIncarnation, originalAttempt.hostIncarnation);
        assert.equal(adopted.consumer.consumerId, before.consumer.consumerId);
        assert.equal(adopted.consumer.disposition, 'consumed');
        assert.deepEqual(readFileSync(original.checkpointPath), checkpointBytes);
        assert.deepEqual(readFileSync(original.headerPath), headerBytes);
      }
      assert.equal(preparation.mock.callCount(), 1);
      assert.equal(accountPreparation.mock.callCount(), 1);
      assert.equal(newHeader.mock.callCount(), 0);
      assert.deepEqual(
        [...commands.list()],
        originalCommands,
        'no replacement readiness command is admitted'
      );
      preparation.mock.restore();
      accountPreparation.mock.restore();
      if (!deny)
        z.object({ ok: z.literal(true) })
          .passthrough()
          .parse(
            await cold.rpc('runtime.stop', {
              memberId: targetBinding.memberId,
              expectedGeneration: targetBinding.generation,
            })
          );
    } finally {
      release.resolve();
      try {
        if (pending) await Promise.allSettled([pending]);
        if (cold) await cold.dispose();
      } finally {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
        await Promise.allSettled([exited]);
        rmSync(root, { recursive: true, force: true });
      }
    }
  });
}

/** First-publish an original cold consumer; only the explicit refusal control retains weak material. */
async function retainedAbsentKeyRuntimeFixture(t: TestContext, protectedOriginal = true) {
  const observed: { owner?: TeamOwner } = {};
  const originalAuthority = TeamOwner.prototype.withLaunchAuthority;
  const authority = t.mock.method(TeamOwner.prototype, 'withLaunchAuthority', function<T>(
    this: TeamOwner, actor: string, action: 'read' | 'control', callback: (revision: number) => T
  ): T { observed.owner = this; return originalAuthority.call(this, actor, action, callback) as T; });
  let f: Awaited<ReturnType<typeof openCodeInitialFixture>>;
  try {
    f = await openCodeInitialFixture(t, { initial: false, onOpen(context) {
      const account = context.preparedOpenCodeAccount;
      assert.ok(account?.configuration); assert.ok(account.credential);
      assert.equal(account.credential.present, false); assert.equal(context.canAllocate(), true);
      account.configuration.bindRunningSession();
    } });
    assert.deepEqual(await f.rpc('team.launch.read', {}), { ok: true, value: null },
      'current metadata reads cannot publish a new historical Launch');
  } finally { authority.mock.restore(); }
  const owner = observed.owner;
  assert.ok(owner);
  const member = runtimeMemberProfileSchema.parse(f.selected.runtime!.members[0]!);
  assert.equal(f.selected.runtime!.initialModelAdmissions, undefined);
  assert.equal(member.provider, 'opencode');
  const identity = protectedOriginal ? fixtureFingerprintIdentity(f.selected) : undefined;
  const profileIdentity = identity && await PreparedRuntimeProfileIdentity.prepare({
    profile: member, identity, assertCurrent: () => identity.assertCurrent(),
    assertPreparationCurrent: () => t.signal.throwIfAborted(),
  });
  const configurationDigest = profileIdentity ? profileIdentity.digest(member) : runtimeDigest(member);
  const profilePairs = { baseConfigurationDigest: configurationDigest, configurationDigest,
    ...(profileIdentity ? { baseConfigurationIdentity: profileIdentity.identity,
      configurationIdentity: profileIdentity.identity } : {}) };
  const team = f.selected.teams[0]!;
  const { memberInitialInstructions } = await import('../dist/composition/TeamLaunchComposition.js');
  const members: TeamLaunchRecord['definition']['members'] = team.members.map(row => {
    const configured = row.memberId === member.memberId;
    return {
      memberId: row.memberId,
      binding: row.delivery ? normalizeBinding(row.delivery) : null,
      configurationDigest: configured ? configurationDigest : null,
      ...(configured ? { baseConfigurationDigest: configurationDigest, runtimeGeneration: member.generation,
        ...(profileIdentity ? { configurationIdentity: profileIdentity.identity,
          baseConfigurationIdentity: profileIdentity.identity } : {}) } : {}),
      contextDigest: configured ? initialContextDigest(memberInitialInstructions(
        row.name, row.role, team.binding.teamName, member.cwd
      )) : null,
      configRevision: configured ? member.configRevision : null,
      skipped: row.launchPolicy === 'skip',
      timeoutMs: configured ? member.limits.timeoutMs : 30000,
    };
  });
  const definition: TeamLaunchRecord['definition'] = {
    launchId: team.scope.runId,
    rosterRevision: runtimeDigest({ scope: team.scope, members }),
    rosterScope: team.scope,
    members,
  };
  const summary = definition;
  const mechanism = teamModelProbeMechanism(member);
  if (mechanism.provider !== 'opencode' || member.provider !== 'opencode') assert.fail('TEST OpenCode source required');
  // Exact pre-protected teamModelProbeProfile recipe from published567; no new production API returns this digest.
  const legacyProfile = () => {
    const key = 'team-probe-' + runtimeDigest(mechanism.timeoutMs > 30000
      ? { profile: member, startupPolicy: 'opencode-v2-probe-budget-v1' } : member);
    return { ...mechanism, profileId: key, configRevision: key };
  };
  const profile = identity
    ? await teamModelProbeProfile(member, identity, () => identity.assertCurrent())
    : legacyProfile();
  if (profile.provider !== 'opencode') assert.fail('TEST OpenCode probe required');
  const key = profile.profileId;
  const coordinates = captureOpenCodeManagementCoordinates(profile);
  const preparedTarget = identity && await new PreparedManagementTargets(() => identity).prepare(profile,
    () => captureOpenCodeManagementCoordinates(profile), () => identity.assertCurrent(),
    () => t.signal.throwIfAborted());
  const target = preparedTarget ? preparedTarget.target : {
    profileId: key, configRevision: key, resourceId: coordinates.resourceId,
    selectionDigest: managementDigest({ profile, directories: coordinates.directories }),
  };
  const data = profile.environment.XDG_DATA_HOME!, home = profile.environment.HOME!;
  assert.equal(fs.existsSync(join(data, 'opencode')), false);
  let accountDigest: string;
  if (preparedTarget) {
    const account = await prepareOpenCodeProbeAccount({ profile,
      input: { providerId: 'TEST-provider', modelId: member.model }, target: preparedTarget,
      isCurrent: () => !t.signal.aborted, assertOperationOriginal: () => {
        identity!.assertCurrent(); t.signal.throwIfAborted();
      } });
    assert.ok(account.digest); assert.ok(account.credential);
    assert.equal(account.credential.present, false);
    accountDigest = account.digest;
  } else {
    const inode = (path: string) => { const stat = lstatSync(path); return { dev: stat.dev, ino: stat.ino }; };
    const authDigest = managementDigest({ accountBinding: profile.accountBinding, providerId: 'TEST-provider',
      namespace: [[data, inode(data)], [home, inode(home)]], directories: [], value: null });
    accountDigest = managementDigest({ binding: profile.accountBinding, key: authDigest, configuredKey: null });
  }
  const commandId = 'TEST-historical-absent-key-probe', context = runtimeDigest({ binding: f.runtimeBinding, commandId });
  const input = { commandId, profileId: key, configRevision: key, providerId: 'TEST-provider',
    modelId: member.model, context };
  const probeStore = new FileManagementCommandStore(f.root), settled = Promise.withResolvers<void>();
  const originalWrite = probeStore.write;
  const watch = t.mock.method(probeStore, 'write', function (
    this: FileManagementCommandStore, ...args: Parameters<typeof originalWrite>
  ) {
    const result = originalWrite.apply(this, args), row = args[0];
    if (row.kind === 'model.probe' && row.commandId === commandId && row.phase !== 'running') settled.resolve();
    return result;
  });
  let seedRuns = 0;
  const probes = new ModelProbeOwner({ store: probeStore, fence: new ManagementResourceFence(probeStore.list()),
    assertWriter: () => t.signal.throwIfAborted(),
    select(profileId, configRevision) {
      assert.equal(profileId, key); assert.equal(configRevision, key); return target;
    },
    prepare: () => ({ timeoutMs: 30000, run: async () => { seedRuns++; return true; }, close: async () => true }),
  });
  try {
    probes.startPrepared(input, () => !t.signal.aborted, undefined, {
      schemaVersion: 1, kind: 'native', teamBindingDigest: runtimeDigest(f.selected.teams[0]!.binding),
      actionDigest: runtimeDigest({ commandId, context }), selectionDigest: runtimeDigest(f.target),
      sourceRevision: summary.launchId, rosterRevision: summary.rosterRevision,
      mechanismDigest: preparedTarget?.mechanismDigest ?? modelReadinessMechanismDigest(profile), workspace: member.cwd,
      cutoff: Date.now() + 30000,
      destinationKeys: [runtimeDigest({ launchId: summary.launchId, memberId: member.memberId })], accountDigest,
    });
    await settled.promise;
  } finally { watch.mock.restore(); await probes.close(); }
  const saved = probeStore.read(commandId);
  assert.ok(saved?.kind === 'model.probe'); assert.equal(saved.phase, 'completed'); assert.equal(saved.ok, true);
  assert.deepEqual(saved.selectionFingerprintKdf, identity?.value.fingerprintKdf);
  assert.equal(saved.preparationContext, undefined);
  // Use a live readonly owner to construct the canonical reference from the actual retained record.
  const reader = new ModelProbeOwner({ store: probeStore, fence: new ManagementResourceFence(probeStore.list()),
    assertWriter: () => t.signal.throwIfAborted(), select: () => target,
    prepare: () => assert.fail('historical reference inspection cannot launch another probe') });
  const reference = reader.captureReadinessReference(commandId, context, () => ({ target, originCurrent: true, accountDigest }));
  await reader.close();
  const launchStore = new TeamOwnerStore(f.root, f.selected.teams[0]!.binding.teamName);
  const launchPath = 'launches/' + runtimeDigest(summary.launchId) + '.json';
  const readLaunch = () => {
    const value = launchStore.fenced(() => launchStore.read<TeamLaunchRecord>(launchPath));
    assert.ok(value); return value;
  };
  assert.equal(launchStore.fenced(() => launchStore.read(launchPath)), undefined);
  const actorDigest = runtimeDigest(owner.withLaunchAuthority(f.selected.principalId, 'control',
    revision => ({ principalId: f.selected.principalId, revision })));
  let original: TeamLaunchRecord | undefined;
  const runtimeStore = new FileRuntimeStore(f.root), historicalBinding = normalizeBinding(f.runtimeBinding);
  const bindingDigest = runtimeDigest(historicalBinding);
  const runtimePaths = [
    join(f.root, 'runtime-sessions', runtimeDigest({ backendId: historicalBinding.backendId,
      teamId: historicalBinding.teamId, memberId: historicalBinding.memberId }), bindingDigest + '.json'),
    join(f.root, 'runtime-events', bindingDigest + '.json'),
    join(f.root, 'runtime-events', bindingDigest + '.conversation.json'),
  ];
  runtimeStore.fenced(historicalBinding, tx => {
    assert.deepEqual(tx.siblings(), []);
    assert.equal(runtimeStore.readActivity(historicalBinding), undefined);
    assert.equal(runtimeStore.readConversation(historicalBinding), undefined);
    for (const path of runtimePaths) assert.throws(() => lstatSync(path), { code: 'ENOENT' });
  });
  const probePath = join(f.root, 'management-commands', managementDigest(commandId) + '.json');
  const probeBytes = readFileSync(probePath);
  // First-publish the genuine historical owner format after cleanup and before cold reconstruction.
  await f.restart('completed', () => {
    assert.equal(f.opens(), 0);
    assert.equal(f.sessions.length, 0);
    runtimeStore.fenced(historicalBinding, tx => {
      assert.deepEqual(tx.siblings(), []);
      assert.equal(runtimeStore.readActivity(historicalBinding), undefined);
      assert.equal(runtimeStore.readConversation(historicalBinding), undefined);
      for (const path of runtimePaths) assert.throws(() => lstatSync(path), { code: 'ENOENT' });
    });
    assert.equal(launchStore.fenced(() => launchStore.read(launchPath)), undefined);
    assert.deepEqual(readFileSync(probePath), probeBytes);
    const launch = new TeamLaunchOwner({
      definition,
      hostIncarnation: 'TEST-historical-published-owner',
      store: launchStore,
      authorized: (action, callback) => owner.withLaunchAuthority(f.selected.principalId, action, callback),
      runtime: { read: () => ({ attached: false, nativeReady: false }),
        open: async () => assert.fail('authoring the historical fixture cannot allocate Runtime') },
    });
    const base = readLaunch();
    assert.equal(base.readiness, undefined);
    assert.deepEqual(base.definition, definition);
    const selected = base.definition.members.find(row => row.memberId === member.memberId);
    assert.ok(selected);
    assert.deepEqual(selected.binding, f.runtimeBinding);
    assert.equal(selected.configRevision, member.configRevision);
    assert.equal(selected.configurationDigest, configurationDigest);
    assert.equal(selected.baseConfigurationDigest, configurationDigest);
    assert.deepEqual(selected.configurationIdentity, profileIdentity?.identity);
    assert.deepEqual(selected.baseConfigurationIdentity, profileIdentity?.identity);
    assert.equal(selected.skipped, false);
    launch.attachModelReadiness({ reference, consumer: {
      memberId: member.memberId, actionId: f.command.commandId, actorDigest, inputDigest: runtimeDigest(f.target),
      binding: f.runtimeBinding, ...profilePairs,
      configRevision: member.configRevision, cutoff: reference.expiresAt, groupCommandId: reference.commandId,
    } });
    original = readLaunch();
    const consumer = original.readiness!.consumers[0]!;
    assert.equal(consumer.disposition, 'pending'); assert.equal(consumer.initialProfile, undefined);
  });
  assert.ok(original);
  const consumer = original.readiness!.consumers[0]!;
  const ready = await f.rpc('runtime.read', f.target) as { ok: boolean };
  assert.equal(ready.ok, true, JSON.stringify(ready));
  assert.deepEqual(runtimeStore.fenced(historicalBinding, tx => tx.siblings()), []);
  assert.deepEqual(readFileSync(probePath), probeBytes);
  assert.equal(f.opens(), 0); assert.deepEqual(readLaunch(), original);
  return { ...f, reference, probeStore, readLaunch, consumerId: consumer.consumerId,
    cutoff: consumer.cutoff, seedRuns: () => seedRuns };
}

function profile(root: string): TeamHostProfile {
  const binding = { backendId: 'TEST-backend', teamId: 'TEST-team', teamName: 'test-runtime-host' };
  return {
    schemaVersion: 1,
    owner: {
      ownerId: binding.backendId,
      revision: 'revision-1',
      storageRoot: root,
      profileId: 'TEST-profile',
      protocolVersion: 1,
      buildId: 'TEST-runtime-team-host',
      nodeSha256: 'a'.repeat(64),
      hostEntrySha256: 'b'.repeat(64),
    },
    principalId: 'human',
    teams: [
      {
        binding,
        scope: {
          projectId: 'TEST-project',
          workspaceId: 'TEST-workspace',
          teamId: binding.teamId,
          runId: 'TEST-run',
          memberId: 'human',
          generation: '1',
        },
        members: [
          {
            memberId: 'alice-id',
            name: 'alice',
            role: 'member',
            delivery: { ...binding, runId: 'TEST-run', memberId: 'alice-id', generation: '1' },
          },
          { memberId: 'bob-id', name: 'bob', role: 'member' },
        ],
        grants: [
          {
            principalId: 'human',
            memberName: 'user',
            permissions: ['read', 'task.write', 'message.write', 'admin'],
          },
          {
            principalId: 'alice-session',
            memberName: 'alice',
            permissions: ['read', 'task.write', 'message.write'],
          },
        ],
      },
    ],
    runtime: {
      members: [
        {
          teamId: binding.teamId,
          memberId: 'alice-id',
          principalId: 'alice-session',
          provider: 'claude',
          sessionId: 'PRIVATE-config-session',
          generation: 1,
          configRevision: 'PRIVATE-config-revision',
          cwd: root,
          model: 'PRIVATE-model',
          accountBinding: 'PRIVATE-account',
          environment: { HOME: root, PATH: '/TEST/no-native-execution', CLAUDE_CONFIG_DIR: root, TEST_TOKEN: 'PRIVATE-environment-token' },
          executable: { path: join(root, 'TEST-nonexistent-no-execution'), sha256: 'c'.repeat(64) },
          nativeTools: [],
          autoAllowedTools: [],
          limits: {
            queuedInputs: 8,
            inputBytes: 65536,
            outputBytes: 65536,
            outputEvents: 256,
            pendingInteractions: 8,
            timeoutMs: 1000,
          },
        },
      ],
    },
  };
}

interface ActivityPage {
  memberId: string;
  cursor: string;
  retainedFrom: number;
  events: { sequence: number; data: Record<string, unknown>; inputId?: string }[];
  hasMore: boolean;
  gap?: { reason: string };
  state?: unknown;
  latest?: { text: unknown[]; tools: unknown[]; usage: unknown[]; interactions: unknown[] };
}

async function fixture(
  t: TestContext,
  options: {
    freshRoot?: string;
    coldProfile?: TeamHostProfile;
    changeProfile?(selected: TeamHostProfile): void | Promise<void>;
    open?: Promise<Awaited<ReturnType<DriverFactory['open']>>>;
    unknownCleanup?: boolean;
    selectedFileCredentialLost?(): boolean;
    independentProviders?: boolean;
    checkpointHistory?: boolean;
    requireCheckpointSource?: boolean;
    onCheckpointSource?(context: MemberProviderContext): void;
    onProvider?(context: MemberProviderContext): void;
    onOpen?(context: MemberProviderContext): void | Promise<void>;
    onCleanup?(): void | Promise<void>;
    disposeTimeoutMs?: number;
  } = {}
) {
  assert.ok(!(options.freshRoot && options.coldProfile));
  if (options.coldProfile) assert.equal(options.changeProfile, undefined);
  const root = options.coldProfile
    ? realpathSync(options.coldProfile.owner.storageRoot)
    : options.freshRoot
      ? realpathSync(options.freshRoot)
      : realpathSync(mkdtempSync(join(tmpdir(), 'TEST-runtime-team-host-')));
  const selected = options.coldProfile
    ? structuredClone(teamHostProfileSchema.parse(options.coldProfile))
    : profile(root);
  assert.equal(selected.owner.storageRoot, root);
  await options.changeProfile?.(selected);
  if (options.checkpointHistory) {
    writeFileSync(join(root, 'TEST-input-profile.json'), JSON.stringify(selected));
    t.diagnostic(`TEST restore state: ${root}`);
  }
  let input = new PassThrough();
  let output = new PassThrough();
  type Frame = { id: number; result?: unknown; error?: unknown };
  const frames: Frame[] = [];
  const pendingAnswers = new Map<number, Set<(frame: Frame) => void>>();
  let tail = '';
  const receive = (chunk: Buffer) => {
    tail += chunk.toString();
    let newline: number;
    while ((newline = tail.indexOf('\n')) >= 0) {
      const frame: Frame = JSON.parse(tail.slice(0, newline));
      frames.push(frame);
      for (const receiveAnswer of pendingAnswers.get(frame.id) ?? []) receiveAnswer(frame);
      tail = tail.slice(newline + 1);
    }
  };
  output.on('data', receive);
  const contexts: MemberProviderContext[] = [];
  const sessions: ControlledSession[] = [];
  let session: ControlledSession | undefined;
  let sealed = false;
  let ready = false;
  let cleanupCalls = 0;
  let opens = 0;
  const restored: unknown[] = [];
  const checkpointSources: NonNullable<ReturnType<NonNullable<MemberProviderContext['readCheckpointSource']>>>[] = [];
  let handoffs = 0;
  const composition = {
    createProvider(context: MemberProviderContext): MemberProvider {
      contexts.push(context);
      options.onProvider?.(context);
      session = new ControlledSession(context.onProgress);
      sessions.push(session);
      const capturedSession = session;
      const independent = options.independentProviders ? { ready: false, sealed: false } : undefined;
      if (options.checkpointHistory)
        session.checkpoint = () => ({
          ok: true,
          value: { history: capturedSession.submits.map((input) => input.content) },
        });
      if (options.unknownCleanup) session.cleanup = 'unknown';
      return {
        factory: {
          open: async () => {
            opens++;
            if (options.onOpen) await options.onOpen(context);
            if (context.request.checkpointRef) {
              restored.push(
                await context.readCheckpoint(context.request.checkpointRef, context.request)
              );
              if (options.requireCheckpointSource) {
                // Controlled legacy-candidate boundary only; no synthetic proof is supplied.
                options.onCheckpointSource?.(context);
                const proof = context.readCheckpointSource?.(
                  context.request.checkpointRef, context.request
                );
                assert.ok(proof, 'the actual composition must supply original source evidence');
                checkpointSources.push(proof);
              }
            }
            const opened = await (options.open ?? {
              driver: independent ? capturedSession : session!,
              capabilities: [...context.request.requiredCapabilities],
            });
            handoffs++;
            const source: Session = opened.driver;
            return {
              ...opened,
              driver: {
                sessionRef: source.sessionRef,
                submit: (input) => source.submit(input),
                observe: () => source.observe(),
                respondToInteraction: (ref, reply) => source.respondToInteraction(ref, reply),
                interrupt: (ref) => source.interrupt(ref),
                checkpoint: () => source.checkpoint(),
                close: async () => {
                  ready = false;
                  if (independent) independent.ready = false;
                  return source.close();
                },
                checkReadiness: async () => {
                  const proof = await source.checkReadiness();
                  ready = proof.ok;
                  if (independent) independent.ready = proof.ok;
                  return proof;
                },
              },
            };
          },
        },
        isReady: () => (independent ? independent.ready && !independent.sealed : ready && !sealed) && context.isCurrent(),
        ...(options.selectedFileCredentialLost ? { selectedFileCredentialLost: options.selectedFileCredentialLost } : {}),
        initialContextEvidence: () =>
          (independent ? independent.ready && !independent.sealed : ready && !sealed) && context.isCurrent()
            ? {
                kind: 'native-configuration',
                contextDigest: initialContextDigest(context.instructions),
                generation: context.endpoint.binding.generation,
                configRevision: context.request.configRevision,
              }
            : undefined,
        seal: () => {
          sealed = true;
          if (independent) independent.sealed = true;
        },
        cleanup: async () => {
          cleanupCalls++;
          await options.onCleanup?.();
          return !options.unknownCleanup;
        },
      };
    },
  };
  // Lifecycle cases await real disk-backed cleanup; transport watchdog latency is tested separately.
  const disposeTimeoutMs = options.disposeTimeoutMs ?? 30000;
  let host = createTeamHost(
    selected,
    { input, output, limits: { disposeTimeoutMs } },
    composition
  );
  t.after(async () => {
    await host.dispose();
    if (!options.checkpointHistory) rmSync(root, { recursive: true, force: true });
  });
  const binding = {
    schemaVersion: 1,
    handleId: 'TEST-handle',
    owner: selected.owner,
    scope: selected.teams[0]!.scope,
  };
  let sequence = 0;
  function send(method: string, params: unknown): number {
    const id = ++sequence;
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    return id;
  }
  async function answer(id: number): Promise<unknown> {
    const frame = frames.find(candidate => candidate.id === id) ?? await new Promise<Frame>((resolve, reject) => {
      const waiters = pendingAnswers.get(id) ?? new Set<(frame: Frame) => void>();
      const cleanup = () => {
        clearTimeout(timer);
        t.signal.removeEventListener('abort', aborted);
        waiters.delete(receiveAnswer);
        if (!waiters.size) pendingAnswers.delete(id);
      };
      const receiveAnswer = (value: Frame) => { cleanup(); resolve(value); };
      const failed = (error: unknown) => { cleanup(); reject(error); };
      const aborted = () => failed(t.signal.reason);
      // This transport-only TEST watchdog replaces tick counting; native/operation deadlines stay unchanged.
      const timer = setTimeout(() => failed(new Error(`RPC ${id} must answer`)), 30000);
      timer.unref();
      waiters.add(receiveAnswer); pendingAnswers.set(id, waiters);
      t.signal.addEventListener('abort', aborted, { once: true });
      if (t.signal.aborted) aborted();
    });
    assert.equal(frame.error, undefined);
    return frame.result;
  }
  const rpc = async (method: string, payload: unknown, overrides = {}) =>
    answer(
      send(method, {
        commandId: `rpc-${sequence + 1}`,
        binding,
        payload,
        ...overrides,
      })
    );
  await answer(send('host.handshake', { protocolVersion: 1 }));
  const runtimeBinding: RuntimeBinding = {
    backendId: selected.owner.ownerId,
    teamId: binding.scope.teamId,
    runId: binding.scope.runId,
    memberId: 'alice-id',
    generation: '1',
  };
  return {
    root,
    restored,
    checkpointSources,
    handoffs: () => handoffs,
    async restart(expectedCleanup: 'completed' | 'failed' = 'completed', afterClose?: () => void) {
      const closed = await host.dispose();
      assert.equal(closed.cleanup, expectedCleanup, 'explicit cold restart retains the original cleanup outcome');
      afterClose?.();
      input = new PassThrough();
      output = new PassThrough();
      frames.length = 0;
      tail = '';
      sealed = false;
      ready = false;
      output.on('data', receive);
      host = createTeamHost(
        selected,
        { input, output, limits: { disposeTimeoutMs } },
        composition
      );
      await answer(send('host.handshake', { protocolVersion: 1 }));
    },
    selected,
    binding,
    host,
    dispose: () => host.dispose(),
    contexts,
    sessions,
    frames,
    send,
    answer,
    rpc,
    runtimeBinding,
    session: () => {
      assert.ok(session);
      return session;
    },
    sealed: () => sealed,
    opens: () => opens,
    cleanupCalls: () => cleanupCalls,
  };
}

/** Observe the actual owner's unchanged preparation completion and native deadline. */
function observeLaunchPreparations(t: TestContext) {
  const original = TeamLaunchOwner.prototype.startMember;
  const pending = new Set<Promise<void>>();
  t.mock.method(TeamLaunchOwner.prototype, 'startMember', function (
    this: TeamLaunchOwner, ...args: Parameters<typeof original>
  ) {
    const result = original.apply(this, args);
    if (result) { pending.add(result); void result.catch(() => {}); }
    return result;
  });
  return async () => { await Promise.all(pending); };
}

/** Select the original initial inventory through production; metadata-only fixtures stay untouched. */
async function prepareInitialLaunch(f: Awaited<ReturnType<typeof fixture>>) {
  const opens = f.opens();
  const result = await f.rpc('team.launch.capture', { initial: true }, {
    commandId: 'TEST-explicit-initial-preparation',
  }) as { ok: boolean; value?: { launch: { launchId: string; rosterRevision: string } } };
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(result.value);
  assert.equal(result.value.launch.launchId, f.binding.scope.runId,
    'selected preparation keeps the actual initial scope');
  assert.equal(f.opens(), opens, 'selected preparation does not allocate a native provider');
  return result.value;
}

async function tool(context: MemberProviderContext, name: string, args: Record<string, unknown>) {
  const response = await fetch(context.endpoint.url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${context.endpoint.bearerToken}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 'TEST-tool',
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  const body = (await response.json()) as {
    result: { isError?: boolean; content: { text: string }[] };
  };
  assert.equal(typeof body.result.content[0]?.text, 'string');
  const value: unknown = JSON.parse(body.result.content[0]!.text);
  return { status: response.status, result: { isError: body.result.isError, value } };
}

test('stopped fresh capture admits its exact probe profile and cold replay retains the original check', async (t) => {
  const settleLaunch = observeLaunchPreparations(t);
  const prepared: string[] = [];
  let runs = 0;
  t.mock.method(ClaudeManagementCoordinator.prototype, 'prepareProbe', (input: { profileId: string }) => {
    prepared.push(input.profileId);
    return { timeoutMs: 10000, run: async () => { runs++; return true; }, close: async () => true };
  });
  const f = await fixture(t, {
    changeProfile(profile) {
      profile.teams[0]!.members = profile.teams[0]!.members.slice(0, 1);
      profile.teams[0]!.members[0]!.role = 'lead';
    },
  });
  const roster = (await f.rpc('team.roster.read', {})) as { value: TeamRosterConfiguration };
  assert.equal((await f.rpc('team.roster.replace', {
    expectedRevision: roster.value.revision,
    members: [],
    savedSettings: { cwd: f.root, providerId: 'anthropic', model: 'TEST-fresh-model', effort: 'medium', limitContext: true },
  }, { commandId: 'TEST-probe-source' }) as { ok: boolean }).ok, true);
  const captured = (await f.rpc('team.launch.capture', { rosterCommandId: 'TEST-probe-source' }, {
    commandId: 'TEST-probe-capture',
  })) as { ok: boolean; value: { launch: { launchId: string; rosterRevision: string } } };
  assert.equal(captured.ok, true);
  assert.equal((await f.rpc('team.launch.start', {
    launchId: captured.value.launch.launchId, rosterRevision: captured.value.launch.rosterRevision,
  }, {
    commandId: 'TEST-probe-launch',
  }) as { ok: boolean }).ok, true);
  await settleLaunch();
  if (f.opens() !== 1 || !f.contexts[0]?.isCurrent()) {
    t.diagnostic(JSON.stringify({ stoppedProbeLaunch: await f.rpc('team.launch.read', {}),
      opens: f.opens(), contexts: f.contexts.length }));
  }
  await eventually(() => f.opens() === 1 && f.contexts[0]!.isCurrent(), 'fresh captured runtime opens');
  const identity = fixtureFingerprintIdentity(f.selected);
  const expected = await teamModelProbeProfile(f.contexts[0]!.profile, identity, identity.assertCurrent);
  if (expected.provider !== 'claude') assert.fail('TEST-Claude-probe-profile');
  assert.notEqual(expected.profileId,
    (await teamModelProbeProfile(f.selected.runtime!.members[0]!, identity, identity.assertCurrent)).profileId);
  const stopped = await f.rpc('runtime.stop', { memberId: 'alice-id' }) as { value: { custody: string; phase: string } };
  assert.equal(stopped.value.custody, 'released');
  assert.equal(stopped.value.phase, 'closed');
  const selection = {
    launchId: captured.value.launch.launchId,
    rosterRevision: captured.value.launch.rosterRevision,
    memberId: 'alice-id', model: 'TEST-fresh-model', effort: 'medium', context: 'model-default',
  };
  // Cold identity replay is independent of filesystem latency; expiry is tested below.
  const probeNow = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now: probeNow });
  const original = { commandId: 'TEST-stopped-original-probe' };
  assert.equal((await f.rpc('team.launch.probe.start', selection, original) as { ok: boolean }).ok, true);
  let completed = await f.rpc('team.launch.probe.read', selection, original);
  const deadline = performance.now() + 5000;
  while ((completed as { value?: { phase: string } }).value?.phase !== 'completed' && performance.now() < deadline) {
    await tick();
    completed = await f.rpc('team.launch.probe.read', selection, original);
  }
  assert.equal((completed as { value?: { phase: string } }).value?.phase, 'completed', JSON.stringify(completed));
  assert.deepEqual(prepared, [expected.profileId]);
  assert.equal(runs, 1);
  assert.equal((completed as { value: { ok: boolean } }).value.ok, true);
  const originalReceipt = completed as { ok: true; value: { ok: boolean; expiresAt: number } };
  assert.equal(originalReceipt.value.expiresAt, probeNow + 10000, 'the original probe lease stays unchanged');
  await f.restart();
  assert.deepEqual(await f.rpc('team.launch.probe.start', selection, original), completed);
  assert.deepEqual(await f.rpc('team.launch.probe.read', selection, original), completed);
  assert.equal(runs, 1, 'cold replay cannot repeat a successful probe');
  assert.equal(f.opens(), 1, 'probe and cold restore cannot open member sessions');
  t.mock.timers.setTime(originalReceipt.value.expiresAt);
  assert.deepEqual(await f.rpc('team.launch.probe.read', selection, original), {
    ...originalReceipt, value: { ...originalReceipt.value, ok: false },
  }, 'cold replay expires at its original cutoff without changing the retained receipt');
  assert.equal(runs, 1, 'expiry cannot redispatch the original probe');
  assert.equal((await f.rpc('team.launch.probe.start', selection, { commandId: 'TEST-new-explicit-probe' }) as { ok: boolean }).ok, true);
  await eventually(() => runs === 2, 'new explicit check admitted after cold restore');
  assert.deepEqual(prepared, [expected.profileId, expected.profileId]);
  const admission = new ClaudeManagementCoordinator([], () => {}, new PreparedManagementTargets(() => identity));
  admission.admitProbeProfile(expected);
  admission.admitProbeProfile(expected);
  assert.throws(() => admission.admitProbeProfile({ ...expected, accountBinding: 'TEST-other-account' }), { code: 'conflict' });
  admission.seal();
  assert.throws(() => admission.admitProbeProfile(expected), { code: 'held' });
});

/** One captured lead whose Team model probe runs until `finish`, then closes through `close`. */
async function waitingProbeFixture(t: TestContext, close: () => Promise<boolean> = async () => true) {
  const settleLaunch = observeLaunchPreparations(t);
  let release: ((ok: boolean) => void) | undefined;
  t.mock.method(ClaudeManagementCoordinator.prototype, 'prepareProbe', () => ({
    timeoutMs: 10000,
    run: () => new Promise<boolean>((resolve) => { release = resolve; }),
    close,
  }));
  const f = await fixture(t, {
    changeProfile(profile) {
      profile.teams[0]!.members = profile.teams[0]!.members.slice(0, 1);
      profile.teams[0]!.members[0]!.role = 'lead';
    },
  });
  const roster = (await f.rpc('team.roster.read', {})) as { value: TeamRosterConfiguration };
  assert.equal((await f.rpc('team.roster.replace', {
    expectedRevision: roster.value.revision,
    members: [],
    savedSettings: { cwd: f.root, providerId: 'anthropic', model: 'TEST-fresh-model', effort: 'medium', limitContext: true },
  }, { commandId: 'TEST-status-source' }) as { ok: boolean }).ok, true);
  const captured = (await f.rpc('team.launch.capture', { rosterCommandId: 'TEST-status-source' }, {
    commandId: 'TEST-status-capture',
  })) as { ok: boolean; value: { launch: { launchId: string; rosterRevision: string } } };
  assert.equal(captured.ok, true);
  assert.equal((await f.rpc('team.launch.start', {
    launchId: captured.value.launch.launchId, rosterRevision: captured.value.launch.rosterRevision,
  }, { commandId: 'TEST-status-launch' }) as { ok: boolean }).ok, true);
  await settleLaunch();
  await eventually(() => f.opens() === 1 && f.contexts[0]!.isCurrent(), 'fresh captured runtime opens');
  assert.equal((await f.rpc('runtime.stop', { memberId: 'alice-id' }) as { value: { custody: string } }).value.custody, 'released');
  const selection = {
    launchId: captured.value.launch.launchId,
    rosterRevision: captured.value.launch.rosterRevision,
    memberId: 'alice-id', model: 'TEST-fresh-model', effort: 'medium', context: 'model-default',
  };
  const original = { commandId: 'TEST-status-original' };
  const status = (overrides: Record<string, unknown> = {}, command = original) =>
    f.rpc('team.launch.probe.status', { ...selection, ...overrides }, command);
  const running = { ok: true, value: { commandId: original.commandId, running: true } };
  const waiting = { ok: true, value: { commandId: original.commandId, running: false } };
  const finish = (ok: boolean) => {
    assert.ok(release, 'the original probe runs');
    release(ok);
  };
  return { f, selection, original, status, running, waiting, finish };
}

test('a waiting probe status reports only the running original and never an outcome', async (t) => {
  const { f, selection, original, status, running, waiting, finish } = await waitingProbeFixture(t);
  assert.deepEqual(await status(), waiting, 'an absent original is never running');
  const probeNow = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now: probeNow });
  assert.equal((await f.rpc('team.launch.probe.start', selection, original) as { ok: boolean }).ok, true);
  // The waiting read captures only the cleanup locator; it never prepares a profile or provider target,
  // and its own opening never competes with runtime control of the same Team.
  const captures: string[] = [];
  const competing: boolean[] = [];
  const capture = RuntimeTeamCoordinator.prototype.captureLaunchModelProbe;
  t.mock.method(RuntimeTeamCoordinator.prototype, 'captureLaunchModelProbe', function (
    this: RuntimeTeamCoordinator, ...args: Parameters<typeof capture>
  ) {
    captures.push(args[2]);
    const pending = capture.apply(this, args);
    const opening = (this as unknown as { opening: ReadonlySet<Promise<unknown>> }).opening;
    assert.ok(opening.has(pending));
    competing.push(hasRuntimeOpening(opening, args[0]));
    return pending;
  });
  const prepareTarget = t.mock.method(ProviderManagementCoordinator.prototype, 'prepareProfileTarget');
  assert.deepEqual(await status(), running);
  assert.deepEqual(captures, ['status']);
  assert.deepEqual(competing, [false]);
  assert.equal(prepareTarget.mock.callCount(), 0);
  assert.deepEqual(await status({ model: 'TEST-other-model' }), { ok: false, code: 'conflict', outcome: 'rejected' },
    'another selection cannot observe this original');
  assert.deepEqual(await status({}, { commandId: 'TEST-status-other' }),
    { ok: true, value: { commandId: 'TEST-status-other', running: false } });
  // Past its own lease the original needs the full read, without changing the running check.
  t.mock.timers.setTime(probeNow + 10000);
  assert.deepEqual(await status(), waiting);
  t.mock.timers.setTime(probeNow + 1);
  assert.deepEqual(await status(), running);
  finish(true);
  // The owner finishing its original ends the wait; only the full read then projects the outcome.
  let settled: unknown;
  for (let count = 0; count < 200 && (settled = await status(), isDeepStrictEqual(settled, running)); count++)
    await tick();
  assert.deepEqual(settled, waiting);
  const completed = await f.rpc('team.launch.probe.read', selection, original) as {
    ok: boolean; value: { phase: string; ok: boolean };
  };
  assert.equal(completed.value.phase, 'completed', JSON.stringify(completed));
  assert.equal(completed.value.ok, true);
  assert.deepEqual(await status(), waiting, 'a finished original stays a full-read outcome');
  // The waiting read keeps the full read's operator read authority.
  const store = new TeamOwnerStore(f.root, f.selected.teams[0]!.binding.teamName);
  store.fenced(() => {
    const state = store.read<OwnerState>('state.json')!;
    const row = state.grants.find((value) => value.principalId === f.selected.principalId)!;
    row.revoked = true;
    row.revision = (row.revision ?? 1) + 1;
    store.write('state.json', state);
  });
  assert.deepEqual(await status(), { ok: false, code: 'forbidden', outcome: 'rejected' });
});

test('a waiting probe status never undoes uncertainty its owner observed', async (t) => {
  const closing = Promise.withResolvers<void>(), closed = Promise.withResolvers<boolean>();
  const { f, selection, original, status, running, waiting, finish } = await waitingProbeFixture(t, () => {
    closing.resolve();
    return closed.promise;
  });
  assert.equal((await f.rpc('team.launch.probe.start', selection, original) as { ok: boolean }).ok, true);
  assert.deepEqual(await status(), running);
  const commands = new FileManagementCommandStore(f.root);
  const row = commands.read(original.commandId);
  assert.ok(row?.kind === 'model.probe' && row.phase === 'running');
  commands.write({ ...row, expiresAt: row.expiresAt + 1 });
  // A replaced durable original is not the row this owner runs; only the full read may judge it.
  assert.deepEqual(await status(), waiting);
  const refused = await f.rpc('team.launch.probe.read', selection, original) as { ok: boolean };
  assert.equal(refused.ok, false, JSON.stringify(refused));
  // The owner ends its run on the replaced row, keeps the loss and waits for its physical cleanup.
  finish(true);
  await closing.promise;
  // A later identical row cannot undo that uncertainty while the original is still closing.
  commands.write(row);
  assert.deepEqual(await status(), waiting);
  closed.resolve(true);
  let settled: { ok: boolean; value?: { phase: string; ok: boolean } } | undefined;
  for (let count = 0; count < 200; count++) {
    settled = await f.rpc('team.launch.probe.read', selection, original) as typeof settled;
    if (settled!.ok && settled!.value?.phase !== 'running') break;
    await tick();
  }
  assert.equal(settled!.value?.phase, 'held', JSON.stringify(settled));
  assert.equal(settled!.value?.ok, false);
  assert.deepEqual(await status(), waiting);
});

test('Team model preflight requires current control authority and exact launch selection before any provider allocation', async (t) => {
  const empty = await fixture(t);
  await prepareInitialLaunch(empty);
  const selected = (await empty.rpc('team.launch.read', {})) as {
    value: { launchId: string; rosterRevision: string };
  };
  assert.deepEqual(
    await empty.rpc('team.launch.probe.read', {
      launchId: selected.value.launchId,
      rosterRevision: selected.value.rosterRevision,
      memberId: 'alice-id',
      model: 'TEST-model',
    }),
    { ok: true, value: null }
  );
  assert.equal(empty.opens(), 0);
  for (const denied of ['control', 'selection', 'member'] as const) {
    const f = await fixture(t);
    await prepareInitialLaunch(f);
    if (denied !== 'selection') {
      const store = new TeamOwnerStore(f.root, f.selected.teams[0]!.binding.teamName);
      store.fenced(() => {
        const state = store.read<OwnerState>('state.json')!;
        const principalId = denied === 'control' ? f.selected.principalId
          : f.selected.runtime!.members[0]!.principalId;
        const grant = state.grants.find(row => row.principalId === principalId)!;
        if (denied === 'control') grant.permissions = ['read'];
        else grant.revoked = true;
        grant.revision = (grant.revision ?? 1) + 1;
        store.write('state.json', state);
      });
    }
    const snapshot = (await f.rpc('team.launch.read', {})) as {
      ok: boolean;
      value: { launchId: string; rosterRevision: string };
    };
    assert.equal(snapshot.ok, true);
    assert.deepEqual(
      await f.rpc('team.launch.probe.start', {
        launchId: snapshot.value.launchId,
        rosterRevision: denied === 'selection' ? 'TEST-stale' : snapshot.value.rosterRevision,
        memberId: 'alice-id',
        model: 'TEST-model',
      }),
      { ok: false, code: denied === 'selection' ? 'conflict' : 'forbidden', outcome: 'rejected' }
    );
    assert.equal(f.opens(), 0);
  }
});

test(
  'NDJSON human messages auto-admit once and terminal events pump the next input without dispatch RPC',
  { timeout: 30000 },
  async (t) => {
    const f = await fixture(t);
    const message = {
      operation: 'message.send',
      payload: { to: 'alice', text: 'first human message' },
    };
    const first = (await f.rpc('team.execute', message, { commandId: 'human-first' })) as {
      ok: boolean;
      value: CommandReceipt;
    };
    assert.equal(first.ok, true);
    assert.equal(first.value.phase, 'completed');
    assert.equal(f.opens(), 0, 'message admission does not allocate a provider implicitly');
    assert.deepEqual(await f.rpc('team.execute', message, { commandId: 'human-first' }), first);
    assert.equal(
      ((await f.rpc('runtime.open', { memberId: 'alice-id' })) as { ok: boolean }).ok,
      true
    );
    await eventually(
      () => f.session().submits.length === 1,
      'open must kick pending human delivery'
    );
    await f.rpc('team.execute', {
      operation: 'message.send',
      payload: { to: 'alice', text: 'second human message' },
    });
    await tick();
    assert.equal(f.session().submits.length, 1, 'second prompt must await the first terminal');
    f.session().finish(0);
    await eventually(
      () => f.session().submits.length === 2,
      'persisted result must kick the next input'
    );
    assert.deepEqual(
      f.session().submits.map((input) => input.content),
      ['first human message', 'second human message']
    );
    assert.equal(f.session().submits[0]?.inputId, first.value.effects.deliveryId);
    assert.notEqual(f.session().submits[0]?.operationRef, f.session().submits[1]?.operationRef);
    f.session().finish(1);
    await tick();
    const state = (await f.rpc('runtime.read', { memberId: 'alice-id' })) as {
      value: { inputs: { phase: string }[] };
    };
    assert.deepEqual(
      state.value.inputs.map((row) => row.phase),
      ['terminal', 'terminal']
    );
    assert.equal(f.opens(), 1);
    assert.equal(f.session().submits.length, 2);
  }
);

test(
  'member HTTP MCP and Desktop transport share canonical Tasks and enforce member/scope authority',
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t);
    await f.rpc('runtime.open', { memberId: 'alice-id' });
    const context = f.contexts[0]!;
    const created = await tool(context, 'task_create', {
      commandId: 'alice-task',
      subject: 'MCP canonical Task',
      owner: 'alice',
    });
    assert.equal(created.status, 200);
    const receipt = created.result.value as CommandReceipt;
    assert.equal(receipt.phase, 'completed');
    assert.equal(receipt.principalId, 'alice-session');
    const started = await tool(context, 'task_start', {
      commandId: 'alice-start',
      taskId: receipt.effects.taskId,
    });
    assert.equal((started.result.value as CommandReceipt).phase, 'completed');
    const task = (await f.rpc('team.task.get', { taskId: receipt.effects.taskId })) as {
      value: { owner: string; status: string };
    };
    assert.equal(task.value.owner, 'alice');
    assert.equal(task.value.status, 'in_progress');
    const taskPath = join(f.root, 'tasks', 'test-runtime-host', `${receipt.effects.taskId}.json`);
    const before = readFileSync(taskPath, 'utf8');
    const forged = await tool(context, 'task_start', {
      commandId: 'forged-member',
      taskId: receipt.effects.taskId,
      memberId: 'bob-id',
    });
    assert.deepEqual(forged.result.value, { error: { code: 'invalid' } });
    assert.equal(readFileSync(taskPath, 'utf8'), before);
    assert.deepEqual(await f.rpc('runtime.open', { memberId: 'bob-id' }), {
      ok: false,
      code: 'invalid',
      outcome: 'rejected',
    });
    assert.deepEqual(
      await f.rpc(
        'runtime.read',
        { memberId: 'alice-id' },
        {
          binding: { ...f.binding, scope: { ...f.binding.scope, runId: 'forged-run' } },
        }
      ),
      { ok: false, code: 'forbidden', outcome: 'rejected' }
    );
    const other = (await f.rpc('team.execute', {
      operation: 'task.create',
      payload: { subject: 'Bob task', owner: 'bob' },
    })) as { value: CommandReceipt };
    const wrong = await tool(context, 'task_start', {
      commandId: 'wrong-assignee',
      taskId: other.value.effects.taskId,
    });
    assert.equal(wrong.result.isError, true);
    assert.equal((wrong.result.value as CommandReceipt).phase, 'rejected');
    assert.equal(f.opens(), 1);
  }
);

test('an original interaction preview survives Header loss without preparing a new member', { timeout: 30000 }, async t => {
  const { HostInteractionControls } = await import('../dist/composition/HostInteractionControls.js');
  const { readMemberProfileOriginal } = await import('../dist/composition/createMemberEntry.js');
  const { Hash } = await import('node:crypto');
  const update = Hash.prototype.update;
  let ordinaryHashes = 0, rawProfileHashes = 0;
  const hashes = t.mock.method(Hash.prototype, 'update', function (
    this: import('node:crypto').Hash, ...args: Parameters<typeof update>
  ) {
    ordinaryHashes++;
    const data: unknown = args[0];
    const input = typeof data === 'string' ? data : Buffer.isBuffer(data) ? data.toString('utf8') : '';
    if (input.includes('PRIVATE-environment-token')) rawProfileHashes++;
    return Reflect.apply(update, this, args);
  });
  const capture = HostInteractionControls.prototype.capture;
  let capturedEntry: MemberEntry | undefined;
  t.mock.method(HostInteractionControls.prototype, 'capture', function (this: InstanceType<typeof HostInteractionControls>, entry: MemberEntry) {
    capturedEntry = entry;
    return capture.call(this, entry);
  });
  const f = await fixture(t);
  const path = join(f.root, 'TEST-preview.txt');
  writeFileSync(path, 'TEST original workspace content\n');
  assert.equal((await f.rpc('runtime.open', { memberId: 'alice-id' }) as { ok: boolean }).ok, true);
  assert.ok(capturedEntry);
  assert.equal(capturedEntry.selection, undefined, 'the original initial entry retains its unmodified input selection');
  const publishedSelection = readMemberProfileOriginal(capturedEntry).selection;
  assert.ok(publishedSelection, 'the actual opened launch has a published original selection');
  assert.deepEqual(publishedSelection.binding, f.runtimeBinding);
  await f.rpc('team.execute', {
    operation: 'message.send', payload: { to: 'alice', text: 'TEST preview request' },
  });
  await eventually(() => f.session().submits.length === 1, 'the original preview input must dispatch');
  const input = f.session().submits[0]!;
  f.session().emit({
    kind: 'interaction', sessionRef: f.session().sessionRef,
    inputId: input.inputId, operationRef: input.operationRef, interactionRef: 'TEST-preview-original',
    request: { kind: 'permission', tool: 'Edit', input: { file_path: path } },
  });
  await tick();
  const request = { memberId: 'alice-id', expectedGeneration: '1', inputId: input.inputId,
    interactionRef: 'TEST-preview-original', offset: 0 };
  const before = await f.rpc('runtime.interaction.preview.read', request) as {
    ok: boolean; value: { file: { base64: string } | null; exists: boolean };
  };
  assert.equal(before.ok, true);
  assert.equal(before.value.exists, true);
  assert.equal(Buffer.from(before.value.file!.base64, 'base64').toString(), 'TEST original workspace content\n');
  const header = join(f.root, '.host-fingerprint-identity.json');
  rmSync(header);
  assert.deepEqual(await f.rpc('runtime.interaction.preview.read', request), before);
  const environment = capturedEntry.profile.environment;
  capturedEntry.profile.environment = { ...environment, TEST_TOKEN: 'PRIVATE-environment-token-changed' };
  try {
    assert.deepEqual(await f.rpc('runtime.interaction.preview.read', request),
      { ok: false, code: 'hold', outcome: 'unknown' },
      'the original private snapshot still rejects profile changes without a Header or raw-profile hash');
  } finally { capturedEntry.profile.environment = environment; }
  assert.deepEqual(await f.rpc('runtime.interaction.preview.read', request), before);
  capturedEntry.selection = { ...structuredClone(publishedSelection), workAllowed: !publishedSelection.workAllowed };
  try {
    assert.deepEqual(await f.rpc('runtime.interaction.preview.read', request),
      { ok: false, code: 'hold', outcome: 'unknown' },
      'metadata compatibility cannot authorize mutation of the originally captured entry selection');
  } finally { delete capturedEntry.selection; }
  assert.deepEqual(await f.rpc('runtime.interaction.preview.read', request), before);
  const statePath = join(f.root, 'teams/test-runtime-host/.host-owner/state.json');
  const originalState = readFileSync(statePath, 'utf8'), state = JSON.parse(originalState) as OwnerState;
  state.grants.find(grant => grant.principalId === f.selected.principalId)!.permissions = ['read'];
  try {
    writeFileSync(statePath, JSON.stringify(state));
    assert.deepEqual(await f.rpc('runtime.interaction.preview.read', request),
      { ok: false, code: 'forbidden', outcome: 'rejected' },
      'the original workspace still requires current control authority after Header loss');
  } finally { writeFileSync(statePath, originalState); }
  assert.deepEqual(await f.rpc('runtime.interaction.preview.read', request), before);
  assert.deepEqual(await f.rpc('runtime.interaction.preview.read', {
    ...request, interactionRef: 'TEST-foreign-request',
  }), { ok: false, code: 'hold', outcome: 'unknown' });
  assert.equal(f.opens(), 1);
  assert.throws(() => lstatSync(header), { code: 'ENOENT' }, 'original reads never recreate the Header');
  const stopped = await f.rpc('runtime.stop', { memberId: 'alice-id' }) as {
    ok: boolean; value: { phase: string; custody: string };
  };
  assert.equal(stopped.ok, true);
  assert.equal(stopped.value.phase, 'closed');
  assert.equal(stopped.value.custody, 'released');
  assert.throws(() => lstatSync(header), { code: 'ENOENT' });
  assert.ok(ordinaryHashes > 0, 'the observer saw actual public metadata and file-content hashes');
  assert.equal(rawProfileHashes, 0,
    'fresh workspace capture and Header-free preview must not hash raw profile material');
  hashes.mock.restore();
});

test(
  'runtime projections redact private provider identities; missing human control and revoked member grants refuse allocation',
  { timeout: 30000 },
  async (t) => {
    const f = await fixture(t);
    await f.rpc('runtime.open', { memberId: 'alice-id' });
    await f.rpc('team.execute', {
      operation: 'message.send',
      payload: { to: 'alice', text: 'interaction prompt' },
    });
    await eventually(() => f.session().submits.length === 1, 'human prompt must dispatch');
    const input = f.session().submits[0]!;
    f.session().emit({
      kind: 'interaction',
      sessionRef: f.session().sessionRef,
      inputId: input.inputId,
      operationRef: input.operationRef,
      interactionRef: 'safe-interaction',
      request: { kind: 'permission', tool: 'TEST-tool', input: {} },
    });
    await tick();
    const view = (await f.rpc('runtime.read', { memberId: 'alice-id' })) as {
      value: { interactions: unknown[] };
    };
    assert.equal(view.value.interactions.length, 1);
    const serialized = JSON.stringify(f.frames);
    for (const secret of [
      'PRIVATE-native-session',
      'PRIVATE-config-session',
      'PRIVATE-config-revision',
      'PRIVATE-account',
      'PRIVATE-environment-token',
      'PRIVATE-model',
      f.contexts[0]!.endpoint.bearerToken,
      f.contexts[0]!.endpoint.url,
      input.operationRef,
      f.root,
    ])
      assert.equal(serialized.includes(secret), false, `public frames must omit ${secret}`);
    for (const denied of ['human-control', 'revoked-member'] as const) {
      const restricted = await fixture(t, {
        changeProfile(selected) {
          if (denied === 'human-control') selected.teams[0]!.grants[0]!.permissions = ['read'];
          else selected.teams[0]!.grants[1]!.revoked = true;
        },
      });
      const opened = (await restricted.rpc('runtime.open', { memberId: 'alice-id' })) as {
        ok: boolean;
      };
      assert.equal(opened.ok, false, denied);
      assert.equal(restricted.opens(), 0, 'authority failure must precede provider creation');
    }
  }
);

test(
  'dispose seals a pending provider open before late allocation and retains unknown custody as cleanup debt',
  { timeout: 180000 },
  async (t) => {
    const opening = deferred<Awaited<ReturnType<DriverFactory['open']>>>();
    const entered = deferred<void>();
    const f = await fixture(t, { open: opening.promise, unknownCleanup: true, disposeTimeoutMs: 180000,
      onOpen: () => entered.resolve() });
    const request = f.send('runtime.open', {
      commandId: 'pending-open',
      binding: f.binding,
      payload: { memberId: 'alice-id' },
    });
    await Promise.race([entered.promise, f.answer(request).then(result =>
      assert.fail(`provider factory must remain pending: ${JSON.stringify(result)}`))]);
    assert.equal(f.opens(), 1);
    const closing = f.host.dispose();
    assert.equal(f.sealed(), true, 'seal must occur synchronously, before late allocation');
    assert.equal(f.contexts[0]!.isCurrent(), false);
    opening.resolve({ driver: f.session(), capabilities: ['session.conversation'] });
    assert.deepEqual(await closing, { reason: 'disposed', cleanup: 'failed' });
    assert.equal(f.session().submits.length, 0);
    assert.ok(f.session().closeCalls >= 1, 'late native allocation must enter owned cleanup');
    assert.equal(f.cleanupCalls(), 1);
    const record = new FileRuntimeStore(f.root).fenced(f.runtimeBinding, (tx) => tx.get());
    assert.equal(record?.sealed, true);
    assert.notEqual(record?.phase, 'closed', 'cleanup debt must never become definitive closed');
    assert.equal(record?.custody, 'unknown', 'unknown close must survive host disposal');
    assert.equal(f.opens(), 1);
  }
);

for (const outcome of ['late-driver', 'unknown-driver', 'factory-rejection'] as const) {
  test(`pending open cleanup precedes readiness: ${outcome}`, { timeout: 180000 }, async (t) => {
    const entered = deferred<void>();
    const opening = deferred<Awaited<ReturnType<DriverFactory['open']>>>();
    let sealedAtCleanup = false;
    const f = await fixture(t, {
      open: opening.promise.then((value) => {
        if (outcome === 'factory-rejection') throw new Error('TEST native transport closed during open');
        return value;
      }),
      unknownCleanup: outcome === 'unknown-driver',
      disposeTimeoutMs: 180000,
      onProvider: () => entered.resolve(),
      onCleanup() {
        const record = new FileRuntimeStore(f.root).fenced(f.runtimeBinding, (tx) => tx.get());
        sealedAtCleanup = record?.sealed === true;
        opening.resolve({ driver: f.session(), capabilities: ['session.conversation'] });
      },
    });
    f.send('runtime.open', {
      commandId: 'cleanup-gated-open', binding: f.binding, payload: { memberId: 'alice-id' },
    });
    await entered.promise;
    await tick();
    assert.equal(f.opens(), 1, 'actual controlled provider factory entered');
    const closing = f.host.dispose();
    try {
      await tick();
      assert.equal(f.cleanupCalls(), 1, 'captured child cleanup cannot wait for factory readiness');
      assert.equal(sealedAtCleanup, true, 'durable Runtime seal precedes physical cleanup');
      assert.equal(f.contexts[0]!.isCurrent(), false);
      const result = await closing;
      const record = new FileRuntimeStore(f.root).fenced(f.runtimeBinding, (tx) => tx.get());
      assert.equal(record?.sealed, true);
      assert.equal(record?.nativeReady, false);
      assert.equal(f.opens(), 1);
      assert.equal(f.cleanupCalls(), 1, 'reuse original pending-open cleanup result');
      assert.equal(f.session().submits.length, 0);
      if (outcome === 'late-driver') {
        assert.equal(result.cleanup, 'completed');
        assert.equal(record?.phase, 'closed');
        assert.equal(record?.custody, 'released');
        assert.equal(f.session().closeCalls, 1);
      } else {
        assert.equal(result.cleanup, 'failed');
        assert.equal(record?.phase, 'held');
        assert.equal(record?.custody, 'unknown', 'physical cleanup alone cannot manufacture SPI release');
        assert.equal(record?.diagnostic, outcome === 'factory-rejection' ? 'open-unknown' : 'close-unknown');
        assert.equal(f.session().closeCalls, outcome === 'factory-rejection' ? 0 : 1);
      }
    } finally {
      // Unblock only a failing pre-fix test; the successful path releases solely from cleanup.
      opening.resolve({ driver: f.session(), capabilities: ['session.conversation'] });
      await closing;
    }
  });
}

test('a Host closed during a pending open leaves it for the next Host start to release', { timeout: 180000 }, async (t) => {
  const entered = deferred<void>();
  const opening = deferred<Awaited<ReturnType<DriverFactory['open']>>>();
  const f = await fixture(t, {
    open: opening.promise.then(() => {
      throw new Error('TEST native transport closed during open');
    }),
    disposeTimeoutMs: 180000,
    onProvider: () => entered.resolve(),
    onCleanup: () => opening.resolve({ driver: f.session(), capabilities: ['session.conversation'] }),
  });
  f.send('runtime.open', { commandId: 'quit-open', binding: f.binding, payload: { memberId: 'alice-id' } });
  await entered.promise;
  await tick();
  const store = new FileRuntimeStore(f.root);
  await f.restart('failed', () => {
    const held = store.fenced(f.runtimeBinding, (tx) => tx.get());
    assert.equal(held?.phase, 'held', 'the closing Host cannot release its own open');
    assert.ok(held?.cleanupConfirmed);
  });
  assert.equal((await f.rpc('team.snapshot', {}) as { ok: boolean }).ok, true);
  const released = store.fenced(f.runtimeBinding, (tx) => tx.get());
  assert.equal(released?.phase, 'closed');
  assert.equal(released?.custody, 'released');
  assert.ok(released?.cleanupConfirmed);
});

test('after Host quit during a launch open the next Host reports a stopped member, not unknown custody', { timeout: 180000 }, async (t) => {
  const settleLaunch = observeLaunchPreparations(t);
  const entered = deferred<void>();
  const opening = deferred<Awaited<ReturnType<DriverFactory['open']>>>();
  const f = await fixture(t, {
    open: opening.promise.then(() => {
      throw new Error('TEST native transport closed during open');
    }),
    disposeTimeoutMs: 180000,
    onProvider: () => entered.resolve(),
    onCleanup: () => opening.resolve({ driver: f.session(), capabilities: ['session.conversation'] }),
  });
  const launch = await prepareInitialLaunch(f);
  const started = await f.rpc('team.launch.start', {
    launchId: launch.launch.launchId, rosterRevision: launch.launch.rosterRevision,
  }, { commandId: 'TEST-quit-launch' }) as { ok: boolean };
  assert.equal(started.ok, true);
  await entered.promise;
  await f.restart('failed');
  await settleLaunch();
  const read = await f.rpc('team.launch.read', { launchId: launch.launch.launchId }) as {
    ok: boolean; value: { members: { memberId: string; attempt: { status: string; reason?: string } }[] };
  };
  assert.equal(read.ok, true);
  const alice = read.value.members.find((member) => member.memberId === 'alice-id')!.attempt;
  assert.deepEqual([alice.status, alice.reason], ['failed', 'stopped'], 'no unknown custody remains');
});

for (const transition of ['stop', 'reconcile'] as const) {
  test(`pending provider cleanup survives ${transition} before dispose`, { timeout: 180000 }, async (t) => {
    const entered = deferred<void>();
    const opening = deferred<Awaited<ReturnType<DriverFactory['open']>>>();
    let sealedAtCleanup = false;
    const f = await fixture(t, {
      open: opening.promise,
      disposeTimeoutMs: 180000,
      onProvider: () => entered.resolve(),
      onCleanup() {
        sealedAtCleanup = new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.get()?.sealed) === true;
        opening.resolve({ driver: f.session(), capabilities: ['session.conversation'] });
      },
    });
    f.send('runtime.open', {
      commandId: 'transitioned-cleanup-gated-open', binding: f.binding, payload: { memberId: 'alice-id' },
    });
    await entered.promise;
    await tick();
    assert.equal(f.opens(), 1);
    const changed = await f.rpc(`runtime.${transition}`, { memberId: 'alice-id' }) as {
      ok: boolean; value: { phase: string; custody: string };
    };
    assert.equal(changed.ok, true);
    assert.equal(changed.value.phase, 'held');
    assert.equal(changed.value.custody, 'unknown');
    assert.equal(f.cleanupCalls(), 0, 'the factory remains pending after the business control');
    assert.equal(
      new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.get()?.sealed),
      transition === 'stop', 'reconcile changes custody without sealing the pending open'
    );
    const closing = f.host.dispose();
    try {
      await tick();
      assert.equal(f.cleanupCalls(), 1, 'driver-less cleanup cannot depend on mutable Runtime phase');
      assert.equal(sealedAtCleanup, true);
      assert.equal((await closing).cleanup, 'completed');
      const record = new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.get());
      assert.equal(record?.sealed, true);
      assert.equal(record?.nativeReady, false);
      assert.equal(record?.phase, 'closed');
      assert.equal(record?.custody, 'released');
      assert.equal(f.session().closeCalls, 1);
      assert.equal(f.session().submits.length, 0);
      assert.equal(f.opens(), 1);
      assert.equal(f.cleanupCalls(), 1);
    } finally {
      // Release only a failing pre-fix test; success is released solely by owned cleanup.
      opening.resolve({ driver: f.session(), capabilities: ['session.conversation'] });
      await closing;
    }
  });
}

test('allocated driver checkpoint and close precede captured process cleanup', { timeout: 180000 }, async (t) => {
  const order: string[] = [];
  const f = await fixture(t, { disposeTimeoutMs: 180000, onCleanup: () => { order.push('cleanup'); } });
  await f.rpc('runtime.open', { memberId: 'alice-id' });
  f.session().checkpoint = () => { order.push('checkpoint'); return { ok: false, code: 'unsupported' }; };
  const close = f.session().close;
  f.session().close = async () => { order.push('close'); return close(); };
  assert.equal((await f.host.dispose()).cleanup, 'completed');
  assert.deepEqual(order, ['checkpoint', 'close', 'cleanup']);
});

test(
  'expired MCP proof holds the next admitted input; disposing a never-opened profile performs no allocation',
  { timeout: 10000 },
  async (t) => {
    // Keep the pre-expiry phase independent of filesystem and parallel-suite latency.
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const untouched = await fixture(t);
    assert.deepEqual(await untouched.host.dispose(), { reason: 'disposed', cleanup: 'completed' });
    assert.equal(untouched.opens(), 0);
    assert.equal(untouched.contexts.length, 0);
    assert.equal(untouched.cleanupCalls(), 0);

    const f = await fixture(t, {
      changeProfile(selected) {
        selected.runtime!.members[0]!.mcpLifetimeMs = 1000;
      },
    });
    const opened = (await f.rpc('runtime.open', { memberId: 'alice-id' })) as {
      value: { nativeReady: boolean };
    };
    assert.equal(opened.value.nativeReady, true);
    await f.rpc('team.execute', {
      operation: 'message.send',
      payload: { to: 'alice', text: 'before expiry' },
    });
    await eventually(
      () => f.session().submits.length === 1,
      'valid proof must allow the first prompt'
    );
    f.session().finish(0);
    await tick();
    t.mock.timers.tick(1100);
    assert.equal(f.contexts[0]!.isCurrent(), false, 'the actual endpoint lifetime must expire');
    const sent = (await f.rpc('team.execute', {
      operation: 'message.send',
      payload: { to: 'alice', text: 'after expiry' },
    })) as { ok: boolean };
    assert.equal(sent.ok, true, 'expired native dependency must not erase the business message');
    await f.rpc('runtime.dispatch', { memberId: 'alice-id' });
    const view = (await f.rpc('runtime.read', { memberId: 'alice-id' })) as {
      value: { nativeReady: boolean; inputs: { phase: string }[] };
    };
    assert.equal(view.value.nativeReady, false);
    assert.deepEqual(
      view.value.inputs.map((row) => row.phase),
      ['terminal', 'admitted']
    );
    assert.equal(f.session().submits.length, 1, 'stale MCP readiness must not reach SPI.submit');
    assert.equal(f.opens(), 1, 'dependency expiry must not create a replacement session');
  }
);

test(
  'Codex Host cost reports retained usage once without native dispatch or private snapshot leakage',
  { timeout: 10000 },
  async (t) => {
    const settleLaunch = observeLaunchPreparations(t);
    const f = await fixture(t, {
      checkpointHistory: true,
      changeProfile(selected) {
        selected.teams[0]!.members[0]!.role = 'lead';
        const member = selected.runtime!.members[0]!;
        if (member.provider !== 'claude') throw new Error('Expected Claude fixture');
        const {
          nativeTools: _tools,
          autoAllowedTools: _allowed,
          configNamespace: _namespace,
          nativeOptions: _options,
          ...common
        } = member;
        selected.runtime!.members[0] = {
          ...common,
          provider: 'codex',
          protocolRevision: '0.162.0',
          environment: { ...common.environment, CODEX_HOME: common.cwd },
          nativeOptions: { approvalPolicy: 'on-request', sandbox: 'read-only' },
        };
      },
    });
    const opened = (await f.rpc('runtime.open', { memberId: 'alice-id' })) as {
      ok: boolean;
      value: { generation: string; nativeReady: boolean; sessionCommands: { name: string; description: string }[] };
    };
    assert.equal(opened.ok, true);
    assert.equal(opened.value.nativeReady, true);
    assert.deepEqual(opened.value.sessionCommands.map(command => command.name), ['cost']);
    const cost = { operation: 'message.send', payload: { to: 'alice', text: '/cost',
      messageId: 'TEST-cost-unknown', nativeCommand: true as const } };
    const unknown = await f.rpc('team.execute', cost, { commandId: 'TEST-cost-unknown' }) as {
      ok: boolean; value: CommandReceipt;
    };
    assert.equal(unknown.ok, true);
    assert.equal(unknown.value.phase, 'completed');
    assert.equal(unknown.value.hostCommand, undefined, 'private prepared facts never cross RPC');
    const inboxPath = join(f.root, 'teams/test-runtime-host/inboxes/user.json');
    const replies = () => JSON.parse(readFileSync(inboxPath, 'utf8')) as {
      messageId: string; text: string; from: string; summary: string;
    }[];
    assert.match(replies()[0]!.text, /Input tokens reported: not reported/u);
    assert.match(replies()[0]!.text, /Output tokens reported: not reported/u);
    assert.match(replies()[0]!.text, /not a full session total/u);
    assert.match(replies()[0]!.text, /Price: not reported by Codex/u);
    assert.equal(f.session().submits.length, 0);
    for (const payload of [
      { ...cost.payload, text: '/cost arguments-are-not-a-native-prompt' },
      { ...cost.payload, to: 'bob' },
    ]) {
      const denied = await f.rpc('team.execute', { operation: 'message.send', payload });
      assert.deepEqual(denied, { ok: false, code: 'invalid', outcome: 'rejected' });
    }
    assert.deepEqual(f.contexts[0]!.request.requiredCapabilities, ['text', 'tools']);
    assert.equal(f.contexts[0]!.profile.provider, 'codex');
    await f.rpc('team.execute', {
      operation: 'message.send',
      payload: { to: 'alice', text: 'TEST Codex message' },
    });
    await eventually(
      () => f.session().submits.length === 1,
      'captured Codex selection must receive exactly one input'
    );
    const original = f.session().submits[0]!;
    const source = { sessionRef: f.session().sessionRef,
      inputId: original.inputId, operationRef: original.operationRef };
    f.session().emit({ ...source, kind: 'usage', inputTokens: 11, outputTokens: 5 });
    f.session().emit({ ...source, kind: 'text', messageRef: 'TEST-original-message', block: 0,
      text: 'TEST original ordinary reply', phase: 'complete' });
    f.session().emit({ ...source, kind: 'usage', inputTokens: 17, outputTokens: 9 });
    f.session().finish(0);
    await eventually(() => new FileRuntimeStore(f.root).fenced(f.runtimeBinding,
      tx => tx.get()?.inputs[0]?.phase === 'terminal'), 'reported original usage must persist');
    const reportedCommand = { ...cost, payload: { ...cost.payload, messageId: 'TEST-cost-reported' } };
    const reported = await f.rpc('team.execute', reportedCommand, { commandId: 'TEST-cost-reported' }) as {
      ok: boolean; value: CommandReceipt;
    };
    assert.equal(reported.ok, true);
    const bytes = readFileSync(inboxPath, 'utf8');
    assert.equal(replies().length, 2);
    assert.equal(replies()[1]!.from, 'alice');
    assert.equal(replies()[1]!.summary, '/cost');
    assert.match(replies()[1]!.text, /Input tokens reported: not reported/u);
    assert.match(replies()[1]!.text, /Output tokens reported: not reported/u);
    assert.match(replies()[1]!.text, /not a full session total/u);
    assert.doesNotMatch(replies()[1]!.text, /\$|API duration/u);
    assert.deepEqual(await f.rpc('team.execute', reportedCommand, { commandId: 'TEST-cost-reported' }), reported);
    assert.deepEqual(await f.rpc('team.lookup', {}, { commandId: 'TEST-cost-reported' }), reported);
    assert.equal(readFileSync(inboxPath, 'utf8'), bytes, 'original lookup and replay cannot publish again');
    const conversation = await f.rpc('team.messages.page', {}) as {
      ok: boolean; value: { messages: { messageId?: string }[] };
    };
    assert.equal(conversation.ok, true);
    for (const reply of replies())
      assert.equal(conversation.value.messages.filter(row => row.messageId === reply.messageId).length, 1,
        'original Host-local command output appears exactly once on the composed conversation page');
    const ownerStore = new TeamOwnerStore(f.root, 'test-runtime-host');
    const outbox = ownerStore.fenced(() => ownerStore.list<{ commandId: string }>('outbox'));
    assert.equal(outbox.length, 1, 'only the ordinary message has a Runtime delivery');
    assert.ok(outbox.every(entry => !entry.commandId.startsWith('TEST-cost-')));
    const state = await f.rpc('runtime.read', { memberId: 'alice-id' }) as { value: { inputs: unknown[] } };
    assert.equal(state.value.inputs.length, 1);
    assert.equal(f.session().submits.length, 1);
    const checkpoint = await f.rpc('runtime.checkpoint', {
      memberId: 'alice-id', checkpointId: 'TEST-cost-checkpoint',
    }) as { ok: boolean; value: { status: string; reference: string } };
    assert.equal(checkpoint.ok, true); assert.equal(checkpoint.value.status, 'published');
    const stopped = (await f.rpc('runtime.stop', { memberId: 'alice-id' })) as {
      value: { phase: string; custody: string; sessionCommands?: unknown };
    };
    assert.equal(stopped.value.phase, 'closed');
    assert.equal(stopped.value.custody, 'released');
    assert.equal(stopped.value.sessionCommands, undefined);
    assert.deepEqual(await f.rpc('team.execute', { ...cost,
      payload: { ...cost.payload, messageId: 'TEST-cost-stale' } }, { commandId: 'TEST-cost-stale' }),
      { ok: false, code: 'invalid', outcome: 'rejected' });
    const warmFrames = JSON.stringify(f.frames);
    await f.restart();
    assert.deepEqual(await f.rpc('team.lookup', {}, { commandId: 'TEST-cost-reported' }), reported);
    assert.equal(readFileSync(inboxPath, 'utf8'), bytes, 'cold lookup keeps original output bytes');
    assert.equal(f.opens(), 1);
    const resumed = await f.rpc('runtime.restore', {
      memberId: 'alice-id', reference: checkpoint.value.reference,
      expectedGeneration: opened.value.generation,
    }, { commandId: 'TEST-cost-resume' }) as { ok: boolean; value: { generation: string; nativeReady: boolean } };
    assert.equal(resumed.ok, true, JSON.stringify(resumed)); assert.equal(resumed.value.nativeReady, true);
    await f.rpc('team.execute', {
      operation: 'message.send', payload: { to: 'alice', text: 'TEST Codex after Resume' },
    });
    await eventually(() => f.session().submits.length === 1, 'one new input reaches resumed Codex');
    const continued = f.session().submits[0]!;
    f.session().emit({ kind: 'usage', sessionRef: f.session().sessionRef,
      inputId: continued.inputId, operationRef: continued.operationRef, inputTokens: 7, outputTokens: 3 });
    f.session().emit({ kind: 'text', sessionRef: f.session().sessionRef, inputId: continued.inputId,
      operationRef: continued.operationRef, messageRef: 'TEST-resumed-message', block: 0,
      text: 'TEST resumed ordinary reply', phase: 'complete' });
    f.session().finish(0);
    await eventually(() => new FileRuntimeStore(f.root).fenced(
      { ...f.runtimeBinding, generation: resumed.value.generation },
      tx => tx.get()?.inputs[0]?.phase === 'terminal'), 'resumed usage persists');
    const resumedCost = { ...cost, payload: { ...cost.payload, messageId: 'TEST-cost-resumed' } };
    assert.equal((await f.rpc('team.execute', resumedCost,
      { commandId: 'TEST-cost-resumed' }) as { ok: boolean }).ok, true);
    assert.match(replies().at(-1)!.text, /Input tokens reported: not reported/u);
    assert.match(replies().at(-1)!.text, /Output tokens reported: not reported/u);
    assert.match(replies().at(-1)!.text, /not a full session total/u);
    assert.deepEqual(replies().slice(0, 2), JSON.parse(bytes), 'old cost outputs keep their captured units');
    assert.deepEqual(await f.rpc('team.lookup', {}, { commandId: 'TEST-cost-reported' }), reported);
    assert.equal(f.session().submits.length, 1, '/cost adds no resumed native input');
    const resumedPage = await f.rpc('team.messages.page', {}) as {
      ok: boolean; value: { messages: { text: string; source?: string; leadSessionId?: string }[] };
    };
    assert.equal(resumedPage.ok, true, JSON.stringify(resumedPage));
    const ordinary = resumedPage.value.messages.filter(row => row.source === 'lead_session');
    assert.deepEqual(ordinary.map(row => row.text), ['TEST original ordinary reply', 'TEST resumed ordinary reply']);
    assert.equal(new Set(ordinary.map(row => row.leadSessionId)).size, 1, 'qualified Resume retains its original opaque session group');
    const member = { backendId: f.runtimeBinding.backendId, teamId: f.runtimeBinding.teamId,
      memberId: f.runtimeBinding.memberId };
    const retainedFiles = [join(f.root, 'runtime-sessions', runtimeDigest(member), runtimeDigest(f.runtimeBinding) + '.json'),
      join(f.root, 'runtime-events', runtimeDigest(f.runtimeBinding) + '.json'),
      join(f.root, 'runtime-events', runtimeDigest(f.runtimeBinding) + '.conversation.json')]
      .map(file => ({ file, bytes: readFileSync(file) }));
    try {
      for (const original of retainedFiles) rmSync(original.file);
      for (const operation of ['team.messages.page', 'team.changes.read'])
        assert.deepEqual(await f.rpc(operation, {}), { ok: false, code: 'hold', outcome: 'unknown' },
          'validated restore source must retain original authority even when every observation file was removed');
    } finally { for (const original of retainedFiles) writeFileSync(original.file, original.bytes); }
    await f.rpc('runtime.stop', { memberId: 'alice-id', expectedGeneration: resumed.value.generation });
    await f.restart();
    const launch = await f.rpc('team.launch.read', {}) as { value: { launchId: string; rosterRevision: string } };
    const restart = { launchId: launch.value.launchId, rosterRevision: launch.value.rosterRevision,
      memberId: 'alice-id', expectedGeneration: resumed.value.generation, action: 'restart' };
    // This case qualifies accounting across generations, independent of physical KDF latency.
    // The paired Host case below exercises this same original one-second cutoff.
    const restartNow = Date.now();
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: restartNow });
    try {
      for (const operation of ['prepare', 'execute']) {
        const changed = await f.rpc('team.member.action.' + operation, restart,
          { commandId: 'TEST-cost-fresh-restart' }) as { ok: boolean };
        assert.equal(changed.ok, true, JSON.stringify(changed));
      }
      await settleLaunch();
      assert.equal(f.opens(), 3, 'explicit fresh Restart opens one new session');
      const freshLaunch = await f.rpc('team.launch.read', {}) as {
        value: { members: { memberId: string; attempt: { startedAtMs: number; deadlineMs: number } }[] } };
      const attempt = freshLaunch.value.members.find(member => member.memberId === 'alice-id')!.attempt;
      assert.equal(attempt.startedAtMs, restartNow);
      assert.equal(attempt.deadlineMs, restartNow + 1000, 'fresh Restart keeps the original native budget');
      t.mock.timers.tick(1000); // Settle the original timer after the actual preparation/open completed.
    } finally {
      t.mock.timers.reset();
    }
    assert.equal((await f.rpc('team.execute', { ...cost,
      payload: { ...cost.payload, messageId: 'TEST-cost-fresh' } },
      { commandId: 'TEST-cost-fresh' }) as { ok: boolean }).ok, true);
    assert.match(replies().at(-1)!.text, /Input tokens reported: not reported/u,
      'fresh native session cost cannot borrow prior Resume-segment tokens');
    assert.equal(f.session().submits.length, 0, 'new-session cost is Host-only');
    const historical = await f.rpc('team.activity.stats.read', { memberName: 'alice' }) as {
      ok: boolean; value: { stats: { generations: number; inputTokens: number | null; outputTokens: number | null; gaps: string[] } };
    };
    assert.equal(historical.ok, true, JSON.stringify(historical));
    assert.equal(historical.value.stats.generations, 3, 'Stats retains opened empty Restart and both Resume generations');
    assert.equal(historical.value.stats.inputTokens, null); assert.equal(historical.value.stats.outputTokens, null);
    assert.ok(historical.value.stats.gaps.some(reason => reason.includes('only the last request')));
    const publicBytes = warmFrames + JSON.stringify(f.frames);
    for (const secret of [
      'PRIVATE-environment-token',
      'PRIVATE-account',
      'PRIVATE-config-session',
      f.root,
    ])
      assert.equal(publicBytes.includes(secret), false);
  }
);

test('Codex fresh Restart refuses native allocation at its exact original deadline', { timeout: 10000 }, async t => {
  const f = await fixture(t, { changeProfile(selected) {
    selected.teams[0]!.members[0]!.role = 'lead';
    const member = selected.runtime!.members[0]!;
    if (member.provider !== 'claude') throw new Error('Expected Claude fixture');
    const { nativeTools: _tools, autoAllowedTools: _allowed, configNamespace: _namespace,
      nativeOptions: _options, ...common } = member;
    selected.runtime!.members[0] = { ...common, provider: 'codex', protocolRevision: '0.162.0',
      environment: { ...common.environment, CODEX_HOME: common.cwd },
      nativeOptions: { approvalPolicy: 'on-request', sandbox: 'read-only' } };
  } });
  const opened = await f.rpc('runtime.open', { memberId: 'alice-id' }) as {
    ok: boolean; value: { generation: string } };
  assert.equal(opened.ok, true);
  assert.equal((await f.rpc('runtime.stop', { memberId: 'alice-id' }) as { ok: boolean }).ok, true);
  await f.restart();
  const launch = await f.rpc('team.launch.read', {}) as { value: { launchId: string; rosterRevision: string } };
  const restart = { launchId: launch.value.launchId, rosterRevision: launch.value.rosterRevision,
    memberId: 'alice-id', expectedGeneration: opened.value.generation, action: 'restart' };
  const restartNow = Date.now();
  const ownerCapture: { owner?: TeamLaunchOwner } = {};
  let refreshes = 0, refusal: unknown;
  let clockProof: { validAt: number; refusedAt: number; deadlineRefreshes: number } | undefined;
  const startMember = TeamLaunchOwner.prototype.startMember;
  t.mock.method(TeamLaunchOwner.prototype, 'startMember', function (
    this: TeamLaunchOwner, ...args: Parameters<typeof startMember>
  ) { ownerCapture.owner = this; return startMember.apply(this, args); });
  const refresh = TeamLaunchOwner.prototype.refresh;
  t.mock.method(TeamLaunchOwner.prototype, 'refresh', function (this: TeamLaunchOwner) {
    refreshes++; return refresh.call(this);
  });
  const openSession = RuntimeSessionPreparation.prototype.open;
  t.mock.method(RuntimeSessionPreparation.prototype, 'open', function (
    this: RuntimeSessionPreparation, ...args: Parameters<typeof openSession>
  ) {
    t.mock.timers.tick(999);
    this.assertCurrent(); // The actual prepared original still passes every authority guard.
    const validAt = Date.now(), beforeTimer = refreshes;
    t.mock.timers.tick(1);
    clockProof = { validAt, refusedAt: Date.now(), deadlineRefreshes: refreshes - beforeTimer };
    try { return openSession.apply(this, args); }
    catch (error) { refusal = error; throw error; }
  });
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: restartNow });
  try {
    for (const operation of ['prepare', 'execute']) {
      const result = await f.rpc('team.member.action.' + operation, restart,
        { commandId: 'TEST-cost-expired-restart' }) as { ok: boolean };
      assert.equal(result.ok, true, JSON.stringify(result));
    }
    const owner = ownerCapture.owner;
    assert.ok(owner);
    await owner.settlePreparations();
    assert.deepEqual(clockProof, { validAt: restartNow + 999, refusedAt: restartNow + 1000,
      deadlineRefreshes: 1 }, 'the original timer fires at its unchanged cutoff');
    assert.ok(refusal && typeof refusal === 'object' && 'reason' in refusal);
    assert.equal(refusal.reason, 'opening-original-lost', 'the original Date guard refuses the prepared open');
    const attempt = owner.read().members.find(member => member.memberId === 'alice-id')!.attempt;
    assert.equal(attempt.startedAtMs, restartNow);
    assert.equal(attempt.deadlineMs, restartNow + 1000);
    assert.equal(attempt.status, 'failed'); assert.equal(attempt.noAllocation, true);
    assert.equal(attempt.nativeReady, false);
    assert.equal(f.opens(), 1, 'the expired fresh generation never reaches native allocation');
  } finally {
    t.mock.timers.reset();
  }
});

test('composed original stderr survives failed startup before Runtime installs a native session', async t => {
  const opening = deferred<void>();
  const entered = deferred<void>();
  let observations = 0;
  const f = await fixture(t, {
    open: opening.promise.then(() => { throw new Error('TEST original startup failed'); }),
    onOpen: () => entered.resolve(),
    onProvider(context) {
      const binding = normalizeBinding(context.endpoint.binding), store = new FileRuntimeStore(context.profile.cwd);
      const before = store.fenced(binding, tx => tx.get())!;
      assert.equal(before.phase, 'opening'); assert.equal(before.sessionRef, undefined);
      assert.deepEqual(before.inputs, []);
      const conversation = store.readConversation(binding), observe = context.observeProcessOutput;
      assert.ok(observe, 'the actual provider composition must supply the retained callback');
      observe({ kind: 'process-output', stream: 'stderr', text: 'TEST original startup diagnostic' });
      const after = store.fenced(binding, tx => tx.get())!;
      assert.equal(after.phase, before.phase); assert.equal(after.custody, before.custody);
      assert.equal(after.nativeReady, before.nativeReady); assert.equal(after.sessionRef, undefined);
      assert.deepEqual(after.inputs, before.inputs); assert.deepEqual(after.interactions, before.interactions);
      assert.deepEqual(store.readConversation(binding), conversation);
      observations++;
    },
  });
  const pending = f.rpc('runtime.open', { memberId: 'alice-id' });
  try {
    await Promise.race([entered.promise, pending.then(result =>
      assert.fail(`the original provider open must remain pending: ${JSON.stringify(result)}`))]);
    assert.equal(f.opens(), 1);
    assert.equal(observations, 1);
    opening.resolve(); await pending;
    const store = new FileRuntimeStore(f.root), record = store.fenced(f.runtimeBinding, tx => tx.get())!;
    assert.equal(record.phase, 'held'); assert.equal(record.diagnostic, 'open-unknown');
    assert.equal(record.custody, 'unknown'); assert.equal(record.nativeReady, false);
    assert.equal(record.sessionRef, undefined); assert.deepEqual(record.inputs, []);
    const diagnostics = store.readActivity(f.runtimeBinding)!.events.filter(row => row.data.kind === 'process-output');
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0]!.data.text, 'TEST original startup diagnostic');
    assert.equal(diagnostics[0]!.inputId, undefined); assert.equal(diagnostics[0]!.operationRef, undefined);
    assert.equal(store.readConversation(f.runtimeBinding), undefined);
    assert.equal(f.handoffs(), 0); assert.equal(f.session().submits.length, 0);
  } finally { opening.resolve(); await pending; }
});

test('composed original stderr accepts closing diagnostics without settling Runtime state or inputs', async t => {
  const f = await fixture(t);
  assert.equal((await f.rpc('runtime.open', { memberId: 'alice-id' }) as { ok: boolean }).ok, true);
  const context = f.contexts[0]!, observe = context.observeProcessOutput, store = new FileRuntimeStore(f.root);
  assert.ok(observe);
  const conversation = store.readConversation(f.runtimeBinding), close = f.session().close;
  let observations = 0;
  f.session().close = async () => {
    const before = store.fenced(f.runtimeBinding, tx => tx.get())!;
    assert.equal(before.phase, 'closing'); assert.equal(before.sealed, true);
    assert.equal(before.custody, 'owned'); assert.equal(before.nativeReady, false);
    assert.equal(context.isCurrent(), true, 'the original source grant remains valid while closing');
    observe({ kind: 'process-output', stream: 'stderr', text: 'TEST original closing diagnostic' });
    const after = store.fenced(f.runtimeBinding, tx => tx.get())!;
    assert.equal(after.phase, before.phase); assert.equal(after.custody, before.custody);
    assert.equal(after.sealed, before.sealed); assert.equal(after.nativeReady, before.nativeReady);
    assert.deepEqual(after.inputs, before.inputs); assert.deepEqual(after.interactions, before.interactions);
    assert.deepEqual(store.readConversation(f.runtimeBinding), conversation);
    observations++;
    return close();
  };
  const stopped = await f.rpc('runtime.stop', { memberId: 'alice-id' }) as {
    ok: boolean; value: { phase: string; custody: string };
  };
  assert.equal(stopped.ok, true); assert.equal(stopped.value.phase, 'closed');
  assert.equal(stopped.value.custody, 'released'); assert.equal(observations, 1);
  const activity = store.readActivity(f.runtimeBinding)!;
  const diagnostics = activity.events.filter(row => row.data.kind === 'process-output');
  assert.equal(diagnostics.length, 1); assert.equal(diagnostics[0]!.data.text, 'TEST original closing diagnostic');
  assert.equal(diagnostics[0]!.inputId, undefined); assert.equal(diagnostics[0]!.operationRef, undefined);
  observe({ kind: 'process-output', stream: 'stderr', text: 'TEST after original release' });
  assert.deepEqual(store.readActivity(f.runtimeBinding), activity);
  assert.deepEqual(store.readConversation(f.runtimeBinding), conversation);
  assert.equal(f.session().submits.length, 0); assert.equal(f.session().closeCalls, 1);
});

test('composed original stderr rejects changed member authority, revocation and a sealed Host', async t => {
  const f = await fixture(t);
  assert.equal((await f.rpc('runtime.open', { memberId: 'alice-id' }) as { ok: boolean }).ok, true);
  const context = f.contexts[0]!, observe = context.observeProcessOutput, store = new FileRuntimeStore(f.root);
  assert.ok(observe);
  observe({ kind: 'process-output', stream: 'stderr', text: 'TEST original current diagnostic' });
  const activity = store.readActivity(f.runtimeBinding), record = store.fenced(f.runtimeBinding, tx => tx.get());
  const conversation = store.readConversation(f.runtimeBinding), memberId = context.profile.memberId;
  try {
    context.profile.memberId = 'bob-id';
    assert.doesNotThrow(() => observe({ kind: 'process-output', stream: 'stderr', text: 'TEST wrong member' }));
  } finally { context.profile.memberId = memberId; }
  const path = join(f.root, 'teams/test-runtime-host/.host-owner/state.json'), original = readFileSync(path, 'utf8');
  const state = JSON.parse(original) as { grants: { principalId: string; revoked?: boolean }[] };
  state.grants.find(grant => grant.principalId === context.profile.principalId)!.revoked = true;
  try {
    writeFileSync(path, JSON.stringify(state));
    assert.doesNotThrow(() => observe({ kind: 'process-output', stream: 'stderr', text: 'TEST revoked source' }));
  } finally { writeFileSync(path, original); }
  assert.deepEqual(store.readActivity(f.runtimeBinding), activity);
  assert.deepEqual(store.fenced(f.runtimeBinding, tx => tx.get()), record);
  assert.deepEqual(store.readConversation(f.runtimeBinding), conversation);
  assert.equal(context.isCurrent(), true, 'restoring the exact original grant restores the same authority');
  assert.equal((await f.dispose()).cleanup, 'completed');
  const closed = store.readActivity(f.runtimeBinding);
  observe({ kind: 'process-output', stream: 'stderr', text: 'TEST sealed Host diagnostic' });
  assert.deepEqual(store.readActivity(f.runtimeBinding), closed);
  assert.equal(f.session().submits.length, 0); assert.equal(f.opens(), 1);
});

test(
  'activity RPC pages normalized native observations with opaque cursor, bounded snapshots and explicit gaps',
  // Persisting and paging this bounded native event fixture validates correctness, not latency.
  { timeout: 60_000 },
  async (t) => {
    const f = await fixture(t);
    const before = (await f.rpc('runtime.activity.snapshot', { memberId: 'alice-id' })) as {
      ok: boolean;
      value: ActivityPage;
    };
    assert.equal(before.ok, true);
    assert.equal(before.value.state, null);
    assert.deepEqual(before.value.events, []);
    await f.rpc('runtime.open', { memberId: 'alice-id' });
    await f.rpc('team.execute', {
      operation: 'message.send',
      payload: { to: 'alice', text: 'Produce UI observations' },
    });
    await eventually(() => f.session().submits.length === 1, 'activity source input must dispatch');
    const input = f.session().submits[0]!;
    const source = {
      sessionRef: f.session().sessionRef,
      inputId: input.inputId,
      operationRef: input.operationRef,
    };
    for (let index = 0; index < 16; index++)
      f.session().emit({
        ...source,
        kind: 'text',
        messageRef: `message-${index}`,
        block: 0,
        text: `${index}:` + 'x'.repeat(23 * 1024),
        phase: 'complete',
      });
    f.session().emit({
      ...source,
      kind: 'tool',
      messageRef: 'tool-message',
      toolRef: 'tool-1',
      name: 'TEST-tool',
      input: { path: 'test.txt' },
    });
    f.session().emit({
      ...source,
      kind: 'tool-result',
      toolRef: 'tool-1',
      content: 'Tool output',
      isError: false,
    });
    f.session().emit({ ...source, kind: 'usage', inputTokens: 17, outputTokens: 9 });
    f.session().emit({
      ...source,
      kind: 'interaction',
      interactionRef: 'permission-ui',
      request: { kind: 'permission', tool: 'TEST-tool', input: { command: 'TEST-only' } },
    });
    f.session().finish(0);
    await tick();
    const snapshot = (await f.rpc('runtime.activity.snapshot', { memberId: 'alice-id' })) as {
      ok: boolean;
      value: ActivityPage;
    };
    assert.equal(snapshot.ok, true);
    assert.ok(Buffer.byteLength(JSON.stringify(snapshot)) < 256 * 1024);
    assert.equal(
      snapshot.value.gap?.reason,
      'retention',
      'bounded latest text must expose omitted history'
    );
    assert.ok(snapshot.value.latest!.text.length > 0 && snapshot.value.latest!.text.length < 16);
    assert.equal(snapshot.value.latest!.tools.length, 2);
    assert.equal(snapshot.value.latest!.usage.length, 1);
    assert.equal(snapshot.value.latest!.interactions.length, 1);
    assert.deepEqual(snapshot.value.events, []);
    let cursor = before.value.cursor;
    const observations: ActivityPage['events'] = [];
    let pages = 0;
    for (;;) {
      const response = (await f.rpc('runtime.activity.feed', { memberId: 'alice-id', cursor })) as {
        ok: boolean;
        value: ActivityPage;
      };
      assert.equal(response.ok, true);
      const page = response.value;
      assert.ok(Buffer.byteLength(JSON.stringify(response)) < 128 * 1024);
      assert.ok(page.events.length <= 64);
      observations.push(...page.events);
      cursor = page.cursor;
      pages++;
      if (!page.hasMore) break;
      assert.ok(pages < 10, 'opaque cursor must advance through finite history');
    }
    assert.ok(pages > 1, 'large normalized text must use hasMore pages');
    assert.equal(new Set(observations.map((event) => event.sequence)).size, observations.length);
    for (const kind of ['text', 'tool', 'tool-result', 'usage', 'interaction', 'result'])
      assert.ok(
        observations.some((event) => event.data.kind === kind),
        kind
      );
    assert.ok(
      observations
        .filter((event) => event.data.kind === 'text')
        .every((event) => event.inputId === input.inputId)
    );
    const caughtUp = (await f.rpc('runtime.activity.feed', { memberId: 'alice-id', cursor })) as {
      value: ActivityPage;
    };
    assert.deepEqual(caughtUp.value.events, []);
    assert.equal(caughtUp.value.hasMore, false);
    const changed = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as { resource: string };
    changed.resource = 'f'.repeat(64);
    const wrong = (await f.rpc('runtime.activity.feed', {
      memberId: 'alice-id',
      cursor: Buffer.from(JSON.stringify(changed)).toString('base64url'),
    })) as { value: ActivityPage };
    assert.equal(wrong.value.gap?.reason, 'cursor');
    const serialized = JSON.stringify([snapshot, observations]);
    for (const secret of [
      'PRIVATE-native-session',
      'PRIVATE-config-session',
      'PRIVATE-account',
      'PRIVATE-environment-token',
      input.operationRef,
      f.contexts[0]!.endpoint.bearerToken,
      f.root,
    ])
      assert.equal(serialized.includes(secret), false);
    assert.equal(serialized.includes('operationRef'), false);
    assert.equal(serialized.includes('binding'), false);
  }
);

test(
  'activity snapshot/feed recheck current human read grants and reject authority overrides',
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t);
    const snapshot = (await f.rpc('runtime.activity.snapshot', { memberId: 'alice-id' })) as {
      value: ActivityPage;
    };
    assert.deepEqual(
      await f.rpc('runtime.activity.feed', { memberId: 'alice-id', cursor: 'not-json' }),
      { ok: false, code: 'invalid', outcome: 'rejected' }
    );
    assert.deepEqual(await f.rpc('runtime.activity.snapshot', { memberId: 'bob-id' }), {
      ok: false,
      code: 'invalid',
      outcome: 'rejected',
    });
    assert.deepEqual(
      await f.rpc('runtime.activity.snapshot', { memberId: 'alice-id', binding: f.runtimeBinding }),
      { ok: false, code: 'invalid', outcome: 'rejected' }
    );
    // TEST-owned persisted authority changes after the first successful read.
    const path = join(f.root, 'teams', 'test-runtime-host', '.host-owner', 'state.json');
    const state = JSON.parse(readFileSync(path, 'utf8')) as {
      grants: { principalId: string; revoked?: boolean }[];
    };
    state.grants.find((grant) => grant.principalId === 'human')!.revoked = true;
    writeFileSync(path, JSON.stringify(state));
    for (const [operation, payload] of [
      ['runtime.activity.snapshot', { memberId: 'alice-id' }],
      ['runtime.activity.feed', { memberId: 'alice-id', cursor: snapshot.value.cursor }],
      ['team.activity.stats.read', { memberName: 'alice' }],
      ['team.activity.logs.read', { memberName: 'alice' }],
      ['team.launch.configuration.read', {}],
    ] as const)
      assert.deepEqual(await f.rpc(operation, payload), {
        ok: false,
        code: 'forbidden',
        outcome: 'rejected',
      });
    assert.equal(f.opens(), 0, 'activity reads must never allocate native providers');
  }
);

test('production aggregate launch RPC preserves configured and missing roster members and idempotent scoped progress', async (t) => {
  const settleLaunch = observeLaunchPreparations(t);
  const f = await fixture(t);
  assert.deepEqual(await f.rpc('team.launch.read', {}), { ok: true, value: null });
  for (const payload of [{ initial: false }, { initial: true, rosterCommandId: 'TEST-foreign' }])
    assert.deepEqual(await f.rpc('team.launch.capture', payload), {
      ok: false, code: 'invalid', outcome: 'rejected',
    });
  const captured = await prepareInitialLaunch(f);
  const replay = await prepareInitialLaunch(f);
  assert.deepEqual(replay.launch.launchId, captured.launch.launchId);
  assert.deepEqual(replay.launch.rosterRevision, captured.launch.rosterRevision);
  assert.deepEqual(await f.rpc('team.launch.capture', { initial: true }, {
    commandId: 'TEST-another-initial-preparation',
  }), { ok: false, code: 'conflict', outcome: 'rejected', reason: 'capture-command' });
  type Summary = {
    launchId: string;
    rosterRevision: string;
    expected: number;
    ready: number;
    status: string;
    members: {
      memberId: string;
      attempt: { attemptId: string; status: string; contextApplied: boolean };
    }[];
  };
  const before = (await f.rpc('team.launch.read', {})) as { ok: true; value: Summary };
  assert.equal(before.ok, true);
  assert.equal(before.value.expected, 2);
  assert.equal(f.opens(), 0);
  const payload = { launchId: before.value.launchId, rosterRevision: before.value.rosterRevision };
  const accepted = (await f.rpc('team.launch.start', payload, { commandId: 'stable-launch' })) as {
    ok: boolean;
  };
  assert.equal(accepted.ok, true);
  await settleLaunch();
  await eventually(() => f.opens() === 1, 'only configured member opens');
  let summary: Summary = before.value;
  for (let count = 0; count < 20; count++) {
    summary = ((await f.rpc('team.launch.read', {})) as { value: Summary }).value;
    if (summary.ready === 1) break;
    await tick();
  }
  assert.equal(summary.ready, 1);
  assert.equal(summary.expected, 2);
  assert.equal(summary.status, 'partial');
  assert.equal(
    summary.members.find((member) => member.memberId === 'alice-id')?.attempt.contextApplied,
    true
  );
  assert.equal(
    summary.members.find((member) => member.memberId === 'bob-id')?.attempt.status,
    'failed'
  );
  const aliceAttempt = summary.members.find((member) => member.memberId === 'alice-id')!.attempt
    .attemptId;
  assert.equal(
    ((await f.rpc('team.launch.start', payload, { commandId: 'stable-launch' })) as { ok: boolean })
      .ok,
    true
  );
  assert.equal(f.opens(), 1);
  const retry = (await f.rpc(
    'team.launch.retry',
    { ...payload, attemptId: 'retry-missing', memberIds: ['bob-id'] },
    { commandId: 'retry-missing-command' }
  )) as { ok: boolean; value: Summary };
  assert.equal(retry.ok, true);
  assert.equal(
    retry.value.members.find((member) => member.memberId === 'alice-id')?.attempt.attemptId,
    aliceAttempt
  );
  assert.equal(f.opens(), 1);
});

test('initial capture commits its exact command with the first Launch publication and cold replay only reads it', async (t) => {
  const profilePreparation = t.mock.method(PreparedRuntimeProfileIdentity, 'prepare');
  const derivedPreparation = t.mock.method(PreparedRuntimeProfileIdentity, 'prepareDerived');
  const f = await fixture(t);
  const directory = join(f.root, 'teams/test-runtime-host/.host-owner');
  const launchName = `launches/${runtimeDigest(f.binding.scope.runId)}.json`;
  const launchPath = join(directory, launchName);
  const writes: TeamLaunchRecord[] = [];
  const write = TeamOwnerStore.prototype.write;
  t.mock.method(TeamOwnerStore.prototype, 'write', function (
    this: TeamOwnerStore, name: string, value: unknown
  ) {
    if (this.directory === directory && name === launchName)
      writes.push(structuredClone(value) as TeamLaunchRecord);
    return write.call(this, name, value);
  });
  assert.deepEqual(await f.rpc('team.launch.read', {}), { ok: true, value: null });
  assert.deepEqual(await f.rpc('team.launch.configuration.read', {}), { ok: true, value: null });
  assert.equal(writes.length, 0);
  assert.equal(profilePreparation.mock.callCount(), 0);
  assert.equal(derivedPreparation.mock.callCount(), 0);
  assert.throws(() => lstatSync(join(f.root, '.host-fingerprint-identity.json')), { code: 'ENOENT' });
  assert.throws(() => lstatSync(launchPath), { code: 'ENOENT' });
  const captured = await prepareInitialLaunch(f);
  assert.ok(writes.length > 0, 'the actual owner publishes its selected initial definition');
  const first = writes[0]!;
  assert.equal(first.definition.initialCaptureCommandId, 'TEST-explicit-initial-preparation');
  assert.equal(first.fingerprint, runtimeDigest(first.definition));
  assert.equal(first.startCommandId, undefined);
  assert.equal(first.members.some(row => row.attempts.some(attempt => attempt.claimed)), false);
  assert.equal(new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.get()), undefined);
  const originalPreparationCount = profilePreparation.mock.callCount();
  const originalDerivedCount = derivedPreparation.mock.callCount();
  assert.ok(originalPreparationCount > 0, 'the first selected source is genuinely prepared');
  await f.restart();
  const coldBytes = readFileSync(launchPath);
  const replay = await prepareInitialLaunch(f);
  assert.equal(replay.launch.launchId, captured.launch.launchId);
  assert.equal(replay.launch.rosterRevision, captured.launch.rosterRevision);
  assert.equal(profilePreparation.mock.callCount(), originalPreparationCount);
  assert.equal(derivedPreparation.mock.callCount(), originalDerivedCount);
  assert.deepEqual(readFileSync(launchPath), coldBytes, 'exact replay writes no marker, claim or clock');
  assert.equal(f.opens(), 0);
  assert.equal(new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.get()), undefined);
});

test('initial capture rejects original grant epoch loss during selected preparation before Launch publication', async (t) => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const prepare = PreparedRuntimeProfileIdentity.prepare;
  t.mock.method(PreparedRuntimeProfileIdentity, 'prepare', async function (
    ...args: Parameters<typeof prepare>
  ) {
    entered.resolve();
    await release.promise;
    return prepare(...args);
  });
  t.after(() => release.resolve());
  const f = await fixture(t);
  const pending = f.rpc('team.launch.capture', { initial: true }, {
    commandId: 'TEST-initial-original-grant',
  });
  await Promise.race([entered.promise, pending.then(reply =>
    assert.fail('initial capture must reach the original pending preparation: ' + JSON.stringify(reply)))]);
  const store = new TeamOwnerStore(f.root, f.selected.teams[0]!.binding.teamName);
  store.fenced(() => {
    const state = store.read<OwnerState>('state.json')!;
    const grant = state.grants.find(row => row.principalId === f.selected.principalId)!;
    grant.revision = (grant.revision ?? 1) + 1;
    store.write('state.json', state);
  });
  release.resolve();
  assert.deepEqual(await pending, {
    ok: false, code: 'forbidden', outcome: 'rejected', reason: 'launch-authority',
  });
  assert.equal(store.fenced(() => store.read(`launches/${runtimeDigest(f.binding.scope.runId)}.json`)), undefined);
  assert.equal(new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.get()), undefined);
  assert.equal(f.opens(), 0);
});

test('actual Host RPC preserves the displayed retry attempt precondition and original replay', async (t) => {
  const settleLaunch = observeLaunchPreparations(t);
  const f = await fixture(t);
  await prepareInitialLaunch(f);
  type Summary = { launchId: string; rosterRevision: string;
    members: { memberId: string; attempt: { attemptId: string; status: string; noAllocation?: boolean } }[] };
  const before = await f.rpc('team.launch.read', {}) as { ok: boolean; value: Summary };
  assert.equal(before.ok, true);
  const scope = { launchId: before.value.launchId, rosterRevision: before.value.rosterRevision };
  const started = await f.rpc('team.launch.start', scope,
    { commandId: 'TEST-bound-retry-start' }) as { ok: boolean; value?: Summary };
  assert.equal(started.ok, true);
  let failed = started.value?.members.find(row => row.memberId === 'bob-id');
  assert.ok(failed, 'the original start response includes the failed member');
  const originalAttemptId = failed.attempt.attemptId;
  assert.ok(originalAttemptId, 'the original start response captures the failed member attempt');
  await settleLaunch();
  await eventually(() => f.opens() === 1, 'configured control member opens once');
  for (let count = 0; count < 40 && failed.attempt.status !== 'failed'; count++) {
    await tick();
    const current = await f.rpc('team.launch.read', {}) as { ok: boolean; value: Summary };
    assert.equal(current.ok, true);
    failed = current.value.members.find(row => row.memberId === 'bob-id')!;
  }
  assert.equal(failed.attempt.status, 'failed');
  assert.equal(failed.attempt.noAllocation, true, 'this regression covers the displayed no-allocation retry');
  assert.equal(failed.attempt.attemptId, originalAttemptId, 'the failed row belongs to the captured original start');
  const input = { ...scope, memberIds: ['bob-id'], attemptId: 'TEST-bound-retry',
    expectedAttemptId: originalAttemptId };
  const command = { commandId: 'TEST-bound-retry-command' };
  const accepted = await f.rpc('team.launch.retry', input, command) as { ok: boolean; value?: Summary };
  assert.equal(accepted.ok, true, 'the renderer-bound retry must reach the existing launch owner');
  assert.equal(accepted.value?.members.find(row => row.memberId === 'bob-id')?.attempt.attemptId,
    input.attemptId);
  const replay = await f.rpc('team.launch.retry', input, command) as { ok: boolean; value?: Summary };
  assert.equal(replay.ok, true, 'original replay precedes the fresh-attempt precondition');
  assert.equal(replay.value?.members.find(row => row.memberId === 'bob-id')?.attempt.attemptId,
    input.attemptId);
  assert.deepEqual(await f.rpc('team.launch.retry', { ...input,
    expectedAttemptId: 'TEST-changed-original-precondition' }, command),
  { ok: false, code: 'conflict', outcome: 'rejected', reason: 'retry-identity' });
  assert.deepEqual(await f.rpc('team.launch.retry', { ...input, attemptId: 'TEST-stale-retry' },
    { commandId: 'TEST-stale-retry-command' }),
  { ok: false, code: 'conflict', outcome: 'rejected', reason: 'retry-attempt' });
  assert.deepEqual(await f.rpc('team.launch.retry', { ...input, memberIds: ['alice-id', 'bob-id'] },
    { commandId: 'TEST-multiple-bound-retry' }),
  { ok: false, code: 'invalid', outcome: 'rejected' });
  assert.equal(f.opens(), 1, 'replay and rejected preconditions allocate no provider');
});

test('launch options are durably selected before provider creation and replay survives Host restart without new allocation', async (t) => {
  const settleLaunch = observeLaunchPreparations(t);
  let persistedBeforeFactory = false;
  let configured: { profile: Parameters<typeof PreparedRuntimeProfileIdentity.prepareForOriginal>[0]['profile'];
    identity: PreparedRuntimeProfileIdentity } | undefined;
  const prepareForOriginal = PreparedRuntimeProfileIdentity.prepareForOriginal;
  t.mock.method(PreparedRuntimeProfileIdentity, 'prepareForOriginal', async function (
    ...args: Parameters<typeof prepareForOriginal>
  ) {
    const identity = await prepareForOriginal(...args);
    if (args[0].profile.memberId === 'alice-id' && args[0].profile.model === 'TEST-selected')
      configured = { profile: structuredClone(args[0].profile), identity };
    return identity;
  });
  const f = await fixture(t, {
    changeProfile(selected) {
      const member = selected.runtime!.members[0]!;
      if (member.provider === 'claude') member.autoAllowedTools = ['Bash'];
    },
    onProvider(context) {
      const path = join(
        context.profile.cwd,
        'teams/test-runtime-host/.host-owner/launches',
        runtimeDigest('TEST-run') + '.json'
      );
      const record = JSON.parse(readFileSync(path, 'utf8'));
      assert.equal(record.preparation.commandId, 'TEST-configured-start');
      assert.equal(record.preparation.members[0].configuration.model, 'TEST-selected');
      assert.ok(configured, 'the real selected preparation precedes provider allocation');
      assert.deepEqual(context.profile, configured.profile);
      assert.equal(
        record.definition.members[0].configurationDigest,
        configured.identity.digest(context.profile)
      );
      assert.deepEqual(record.definition.members[0].configurationIdentity, configured.identity.identity);
      persistedBeforeFactory = true;
    },
  });
  await prepareInitialLaunch(f);
  const initial = (await f.rpc('team.launch.read', {})) as {
    value: { launchId: string; rosterRevision: string };
  };
  // An ordinary queued message may exist before configuration; no native opening
  // has been claimed, so its original delivery must survive selected settings.
  await f.rpc('team.execute', {
    operation: 'message.send',
    payload: { to: 'alice', text: 'TEST-queued-before-start' },
  });
  const payload = {
    launchId: initial.value.launchId,
    rosterRevision: initial.value.rosterRevision,
    configuration: {
      members: [
        {
          memberId: 'alice-id',
          model: 'TEST-selected',
          effort: 'high',
          fastMode: false,
          permissions: 'manual',
          context: 'one-million',
        },
      ],
    },
  };
  const result = (await f.rpc('team.launch.start', payload, {
    commandId: 'TEST-configured-start',
  })) as { ok: boolean; value: { rosterRevision: string } };
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.notEqual(result.value.rosterRevision, initial.value.rosterRevision);
  await settleLaunch();
  await eventually(
    () => f.opens() === 1 && f.session().submits.length === 1,
    'selected provider receives original queued delivery'
  );
  assert.equal(persistedBeforeFactory, true);
  const captured = f.contexts[0]!.profile;
  assert.equal(captured.model, 'TEST-selected');
  assert.equal(captured.provider, 'claude');
  if (captured.provider === 'claude') {
    assert.deepEqual(captured.autoAllowedTools, []);
    assert.deepEqual(captured.nativeOptions, {
      permissionMode: 'default',
      allowDangerouslySkipPermissions: false,
      effort: 'high',
      fastMode: false,
      context: 'one-million',
    });
  }
  assert.equal(f.session().submits[0]!.content, 'TEST-queued-before-start');
  f.session().finish(0);
  assert.equal(
    (
      (await f.rpc('team.launch.start', payload, { commandId: 'TEST-configured-start' })) as {
        ok: boolean;
      }
    ).ok,
    true
  );
  assert.equal(f.opens(), 1);
  const changed = structuredClone(payload);
  assert.deepEqual(
    await f.rpc(
      'team.launch.start',
      {
        launchId: payload.launchId,
        rosterRevision: result.value.rosterRevision,
      },
      { commandId: 'TEST-configured-start' }
    ),
    {
      ok: false,
      code: 'conflict',
      outcome: 'rejected',
      reason: 'launch-configuration',
    },
    'dropping configuration fields cannot change the original intent'
  );
  changed.configuration.members[0]!.model = 'TEST-different';
  assert.deepEqual(
    await f.rpc('team.launch.start', changed, { commandId: 'TEST-configured-start' }),
    {
      ok: false,
      code: 'conflict',
      outcome: 'rejected',
      reason: 'launch-configuration',
    }
  );
  await f.restart();
  assert.equal(
    (
      (await f.rpc('team.launch.start', payload, { commandId: 'TEST-configured-start' })) as {
        ok: boolean;
      }
    ).ok,
    true
  );
  assert.equal(f.opens(), 1, 'replay cannot reopen the already closed runtime');
  assert.equal(
    f.selected.runtime!.members[0]!.model,
    'PRIVATE-model',
    'captured base profile remains immutable'
  );
  const saved = (await f.rpc('team.launch.configuration.read', {})) as {
    ok: boolean;
    value: { members: { memberId: string; selected: Record<string, unknown> }[] };
  };
  assert.equal(saved.ok, true);
  assert.deepEqual(saved.value.members[0]!.selected, {
    provider: 'claude',
    workspace: f.root,
    model: 'TEST-selected',
    capabilities: ['model', 'effort', 'fastMode', 'permissions', 'context'],
    effort: 'high',
    fastMode: false,
    context: 'one-million',
    permissions: 'manual',
  });
  assert.equal(f.opens(), 1, 'configuration read never allocates');
  assert.equal(JSON.stringify(saved).includes('PRIVATE-model'), false);

  const path = join(
    f.root,
    'teams/test-runtime-host/.host-owner/launches',
    runtimeDigest('TEST-run') + '.json'
  );
  const record = JSON.parse(readFileSync(path, 'utf8'));
  record.preparation.members[0].configuration.model = 'TEST-corrupt';
  writeFileSync(path, JSON.stringify(record));
  await assert.rejects(f.restart(), 'corrupt prepared options cannot be accepted during recovery');
  assert.equal(f.opens(), 1);
});

test('launch options refuse allocated state and compile every selected provider before any publication or allocation', async (t) => {
  const allocated = await fixture(t);
  await allocated.rpc('runtime.open', { memberId: 'alice-id' });
  const prior = (await allocated.rpc('team.launch.read', {})) as {
    value: { launchId: string; rosterRevision: string };
  };
  const launchPath = join(allocated.root, 'teams/test-runtime-host/.host-owner/launches',
    runtimeDigest(prior.value.launchId) + '.json');
  const originalDefinition = (JSON.parse(readFileSync(launchPath, 'utf8')) as TeamLaunchRecord).definition;
  assert.equal(originalDefinition.initialCaptureCommandId, undefined);
  assert.deepEqual(await allocated.rpc('team.launch.capture', { initial: true }, {
    commandId: 'TEST-cannot-adopt-opened-initial-launch',
  }), { ok: false, code: 'conflict', outcome: 'rejected', reason: 'capture-command' });
  assert.deepEqual((JSON.parse(readFileSync(launchPath, 'utf8')) as TeamLaunchRecord).definition,
    originalDefinition, 'capture cannot retrofit an intent onto the already allocated original');
  assert.deepEqual(
    await allocated.rpc('team.launch.start', {
      launchId: prior.value.launchId,
      rosterRevision: prior.value.rosterRevision,
      configuration: { members: [{ memberId: 'alice-id', model: 'TEST-forbidden-live-change' }] },
    }),
    { ok: false, code: 'conflict', outcome: 'rejected', reason: 'launch-already-allocated' }
  );
  assert.equal(allocated.opens(), 1);
  assert.equal(allocated.contexts[0]!.profile.model, 'PRIVATE-model');
  const f = await fixture(t, {
    changeProfile(selected) {
      const alice = selected.runtime!.members[0]!;
      const {
        nativeTools: _tools,
        autoAllowedTools: _allowed,
        ...common
      } = alice as Extract<typeof alice, { provider: 'claude' }>;
      selected.teams[0]!.members[1]!.delivery = {
        ...selected.teams[0]!.members[0]!.delivery!,
        memberId: 'bob-id',
      };
      selected.teams[0]!.grants.push({
        principalId: 'bob-session',
        memberName: 'bob',
        permissions: ['read', 'task.write', 'message.write'],
      });
      selected.runtime!.members.push({
        ...common,
        provider: 'codex',
        memberId: 'bob-id',
        principalId: 'bob-session',
        sessionId: 'TEST-bob-session',
        protocolRevision: '0.162.0',
        environment: { HOME: alice.cwd, CODEX_HOME: alice.cwd },
        nativeOptions: { approvalPolicy: 'never', sandbox: 'danger-full-access' },
      });
    },
  });
  await prepareInitialLaunch(f);
  const original = (await f.rpc('team.launch.read', {})) as {
    value: { launchId: string; rosterRevision: string };
  };
  assert.deepEqual(
    await f.rpc('team.launch.start', {
      launchId: original.value.launchId,
      rosterRevision: original.value.rosterRevision,
      configuration: {
        members: [
          { memberId: 'alice-id', model: 'TEST-must-not-publish' },
          { memberId: 'bob-id', context: 'one-million' },
        ],
      },
    }),
    { ok: false, code: 'invalid', outcome: 'rejected', reason: 'launch-option-unsupported' }
  );
  assertSameLaunch(await f.rpc('team.launch.read', {}), original);
  assert.equal(f.opens(), 0, 'late incompatible provider cannot allocate the earlier member');
  assert.equal(f.contexts.length, 0);
  const accepted = (await f.rpc(
    'team.launch.start',
    {
      launchId: original.value.launchId,
      rosterRevision: original.value.rosterRevision,
      configuration: {
        members: [
          { memberId: 'alice-id', model: 'TEST-Claude-selected' },
          { memberId: 'bob-id', model: 'TEST-Codex-selected', permissions: 'manual' },
        ],
      },
    },
    { commandId: 'TEST-valid-mixed-options' }
  )) as { ok: boolean };
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  await eventually(() => f.opens() === 2, 'both admitted provider configurations open');
  const codex = f.contexts.find((context) => context.profile.provider === 'codex')!.profile;
  assert.equal(codex.model, 'TEST-Codex-selected');
  assert.equal(codex.provider, 'codex');
  if (codex.provider === 'codex') {
    assert.equal(codex.nativeOptions.approvalPolicy, 'on-request');
    assert.equal(codex.nativeOptions.sandbox, 'workspace-write');
  }
});

test('selected checkpoint resumes through a new Host/generation, retains Team delivery ownership and fences stale controls', async (t) => {
  const settleLaunch = observeLaunchPreparations(t);
  let sourceChecks = 0;
  const f = await fixture(t, {
    changeProfile(selected) {
      // Match the ordinary Claude member allowance for this checkpoint lifecycle.
      selected.runtime!.members[0]!.limits.timeoutMs = 300000;
    },
    checkpointHistory: true,
    requireCheckpointSource: true,
    onCheckpointSource(context) {
      sourceChecks++;
      const reference = context.request.checkpointRef!;
      const read = context.readCheckpointSource;
      assert.ok(read);
      const source = () => read(reference, context.request);
      const launchPath = join(f.root, 'teams/test-runtime-host/.host-owner/launches',
        runtimeDigest('TEST-run') + '.json');
      const original = readFileSync(launchPath, 'utf8');
      const journal = JSON.parse(original) as TeamLaunchRecord;
      const member = journal.members.find(item => item.memberId === 'alice-id')!;
      const target = member.attempts.findIndex(item =>
        item.attemptId === 'restore-' + runtimeDigest('TEST-resume-original'));
      assert.ok(target >= 2, 'genuine original claim, selected Skip, then Restore');
      const skip = journal.memberActions!.find(item => item.input.commandId === 'TEST-source-skip')!;
      assert.equal(skip.phase, 'selected');
      assert.equal(skip.input.action, 'skip');
      assert.equal(member.attempts[target - 1]!.attemptId,
        'action-' + runtimeDigest(skip.input.commandId));
      const originalAttempt = member.attempts.find(item => item.attemptId === skip.sourceAttemptId)!;
      assert.equal(originalAttempt.claimed, true);
      assert.equal(originalAttempt.noAllocation, false);
      const sourcePath = join(f.root, 'runtime-sessions',
        runtimeDigest({ backendId: f.runtimeBinding.backendId, teamId: f.runtimeBinding.teamId,
          memberId: f.runtimeBinding.memberId }), runtimeDigest(normalizeBinding(f.runtimeBinding)) + '.json');
      const sourceBefore = readFileSync(sourcePath, 'utf8');
      const payloadBefore = readFileSync(join(f.root, 'runtime-checkpoints', reference + '.json'));
      const proof = source();
      assert.ok(proof);
      assert.equal(proof.reference, reference);
      assert.deepEqual(proof.request, context.request);
      assert.deepEqual(proof.originalExecutable, f.selected.runtime!.members[0]!.executable);
      assert.deepEqual(proof.selectedExecutable, proof.originalExecutable);
      assert.equal(f.handoffs(), 1, 'no restored provider handoff before source qualification');
      const refusal = (mutate: (copy: TeamLaunchRecord) => void, reason: string) => {
        const copy = structuredClone(journal);
        mutate(copy);
        try {
          writeFileSync(launchPath, JSON.stringify(copy));
          assert.throws(source, reason);
        } finally {
          writeFileSync(launchPath, original);
        }
        assert.equal(readFileSync(launchPath, 'utf8'), original);
        assert.equal(f.handoffs(), 1);
      };
      refusal(copy => {
        copy.members[0]!.attempts.find(item => item.attemptId === originalAttempt.attemptId)!.claimed = false;
      }, 'an unclaimed historical predecessor cannot borrow a same-Host claim');
      refusal(copy => {
        copy.members[0]!.attempts.find(item => item.attemptId === originalAttempt.attemptId)!.hostIncarnation =
          'TEST-unrelated-original-host';
      }, 'a valid shape with a foreign original Host is not the source Runtime');
      refusal(copy => {
        copy.members[0]!.attempts.find(item => item.attemptId === originalAttempt.attemptId)!.startedAtMs = -1;
      }, 'historical fields are validated even though the current attempt is well formed');
      refusal(copy => {
        const action = copy.memberActions!.find(item => item.input.commandId === skip.input.commandId)!;
        action.sourceAttemptId = member.attempts[target]!.attemptId;
        action.fingerprint = runtimeDigest({
          input: action.input, actor: action.actor, noAllocation: action.noAllocation,
          sourceAttemptId: action.sourceAttemptId, source: action.source, selected: action.selected,
        });
      }, 'even a valid action fingerprint cannot link Skip forward to this target');
      refusal(copy => {
        copy.restorations![0]!.member.restore!.sourceBinding.memberId = 'bob-id';
      }, 'a foreign member cannot supply source lineage');
      refusal(copy => {
        copy.definition.members.find(item => item.memberId === 'alice-id')!.baseConfigurationDigest =
          runtimeDigest({ ...f.selected.runtime!.members[0]!, executable: {
            path: '/TEST/different-original-executable', sha256: 'd'.repeat(64),
          } });
        copy.fingerprint = runtimeDigest(copy.definition);
      }, 'a changed original base executable digest cannot be substituted');
      try {
        rmSync(launchPath);
        assert.throws(source, 'missing launch history never becomes original proof');
      } finally {
        writeFileSync(launchPath, original);
      }
      assert.throws(() => read('cp1-' + 'f'.repeat(64), context.request));
      assert.throws(() => read(reference, { ...context.request, sessionId: 'TEST-foreign-request' }));
      const executable = context.profile.executable;
      try {
        context.profile.executable = { ...executable, sha256: 'e'.repeat(64) };
        assert.throws(source, 'changed selected executable is rejected before handoff');
      } finally {
        context.profile.executable = executable;
      }
      const statePath = join(f.root, 'teams/test-runtime-host/.host-owner/state.json');
      const stateBefore = readFileSync(statePath, 'utf8');
      const state = JSON.parse(stateBefore) as { grants: { principalId: string; revoked?: boolean }[] };
      state.grants.find(item => item.principalId === context.profile.principalId)!.revoked = true;
      try {
        writeFileSync(statePath, JSON.stringify(state));
        assert.throws(source, 'retained source evidence does not replace current authority');
      } finally {
        writeFileSync(statePath, stateBefore);
      }
      assert.deepEqual(source(), proof, 'exact original bytes restore the same source projection');
      assert.equal(readFileSync(sourcePath, 'utf8'), sourceBefore);
      assert.deepEqual(readFileSync(join(f.root, 'runtime-checkpoints', reference + '.json')), payloadBefore);
      assert.equal(readFileSync(launchPath, 'utf8'), original);
      assert.equal(f.session().submits.length, 0);
      assert.equal(f.handoffs(), 1);
    },
  });
  const stats = async () => {
    const result = await f.rpc('team.activity.stats.read', { memberName: 'alice' }) as {
      ok: boolean; value: { stats: { generations: number; inputTokens: number; outputTokens: number;
        costUsd: number | null; gaps: string[]; computedAt: string } };
    };
    assert.equal(result.ok, true, JSON.stringify(result));
    const { computedAt: _computedAt, ...snapshot } = result.value.stats; return snapshot;
  };
  await prepareInitialLaunch(f);
  const initial = (await f.rpc('team.launch.read', {})) as {
    value: { launchId: string; rosterRevision: string };
  };
  const configuration = {
    members: [
      {
        memberId: 'alice-id',
        model: 'TEST-selected-model',
        effort: 'medium',
        fastMode: false,
        permissions: 'manual',
      },
    ],
  };
  assert.equal(
    (
      (await f.rpc(
        'team.launch.start',
        {
          launchId: initial.value.launchId,
          rosterRevision: initial.value.rosterRevision,
          configuration,
        },
        { commandId: 'TEST-configured-launch' }
      )) as { ok: boolean }
    ).ok,
    true
  );
  await settleLaunch();
  const opened = (await f.rpc('runtime.open', { memberId: 'alice-id' })) as {
    ok: boolean;
    value: { generation: string };
  };
  assert.equal(opened.ok, true);
  const messageA = { operation: 'message.send', payload: { to: 'alice', text: 'TEST_HISTORY_A' } };
  const receiptA = await f.rpc('team.execute', messageA, { commandId: 'TEST-original-A' });
  await eventually(() => f.session().submits.length === 1, 'first input dispatched');
  f.session().emit({ kind: 'usage', sessionRef: f.session().sessionRef,
    inputId: f.session().submits[0]!.inputId, operationRef: f.session().submits[0]!.operationRef,
    inputTokens: 17, outputTokens: 9, cumulativeCostUsd: 0.02 });
  f.session().finish(0);
  await eventually(
    () =>
      new FileRuntimeStore(f.root).fenced(
        f.runtimeBinding,
        (tx) => tx.get()?.inputs[0]?.phase === 'terminal'
      ),
    'first input persisted'
  );
  const firstStats = await stats();
  assert.equal(firstStats.generations, 1); assert.equal(firstStats.inputTokens, 17);
  assert.equal(firstStats.outputTokens, 9); assert.equal(firstStats.costUsd, 0.02);
  const captured = (await f.rpc('runtime.checkpoint', {
    memberId: 'alice-id',
    checkpointId: 'TEST-selected',
  })) as { ok: boolean; value: { status: string; reference: string } };
  assert.equal(captured.value.status, 'published');
  await f.rpc('runtime.stop', { memberId: 'alice-id' });
  const skipScope = await f.rpc('team.launch.read', {}) as {
    value: { launchId: string; rosterRevision: string };
  };
  const skip = { launchId: skipScope.value.launchId, rosterRevision: skipScope.value.rosterRevision,
    memberId: 'alice-id', expectedGeneration: opened.value.generation, action: 'skip' };
  for (const operation of ['prepare', 'execute']) {
    const selected = await f.rpc('team.member.action.' + operation, skip,
      { commandId: 'TEST-source-skip' }) as { ok: boolean };
    assert.equal(selected.ok, true, JSON.stringify(selected));
  }
  const skipLaunchPath = join(f.root, 'teams/test-runtime-host/.host-owner/launches',
    runtimeDigest('TEST-run') + '.json');
  const selectedSkipBytes = readFileSync(skipLaunchPath, 'utf8');
  for (const fault of ['missing-action', 'unselected-action', 'invalid-transform']) {
    const altered = JSON.parse(selectedSkipBytes) as TeamLaunchRecord;
    const action = altered.memberActions!.find(item => item.input.commandId === 'TEST-source-skip')!;
    if (fault === 'missing-action') delete altered.memberActions;
    else if (fault === 'unselected-action') action.phase = 'prepared';
    else {
      action.source.skipped = true;
      action.fingerprint = runtimeDigest({
        input: action.input, actor: action.actor, noAllocation: action.noAllocation,
        sourceAttemptId: action.sourceAttemptId, source: action.source, selected: action.selected,
      });
    }
    try {
      writeFileSync(skipLaunchPath, JSON.stringify(altered));
      const denied = await f.rpc('team.launch.read', {}) as { ok: boolean; code?: string };
      assert.equal(denied.ok, false, fault);
      assert.equal(denied.code, 'hold', fault);
    } finally {
      writeFileSync(skipLaunchPath, selectedSkipBytes);
    }
    assert.equal(readFileSync(skipLaunchPath, 'utf8'), selectedSkipBytes);
    assert.equal(f.opens(), 1, 'invalid Skip history cannot allocate a replacement provider');
  }
  assert.equal(f.opens(), 1, 'Skip retains the original binding without another provider');
  const skippedLaunchPath = join(f.root, 'teams/test-runtime-host/.host-owner/launches',
    runtimeDigest('TEST-run') + '.json');
  const skippedLaunchBytes = readFileSync(skippedLaunchPath, 'utf8');
  const unexplainedSkip = JSON.parse(skippedLaunchBytes) as TeamLaunchRecord;
  assert.equal(unexplainedSkip.memberActions?.length, 1);
  assert.equal(unexplainedSkip.memberActions![0]!.input.commandId, 'TEST-source-skip');
  assert.equal(unexplainedSkip.memberActions![0]!.phase, 'selected');
  const skippedSourcePath = join(f.root, 'runtime-sessions',
    runtimeDigest({ backendId: f.runtimeBinding.backendId, teamId: f.runtimeBinding.teamId,
      memberId: f.runtimeBinding.memberId }), runtimeDigest(normalizeBinding(f.runtimeBinding)) + '.json');
  const skippedSourceBytes = readFileSync(skippedSourcePath, 'utf8');
  const skippedPayloadPath = join(f.root, 'runtime-checkpoints', captured.value.reference + '.json');
  const skippedPayloadBytes = readFileSync(skippedPayloadPath);
  delete unexplainedSkip.memberActions;
  try {
    writeFileSync(skippedLaunchPath, JSON.stringify(unexplainedSkip));
    const refused = await f.rpc('team.launch.read', {}) as { ok: boolean; code?: string };
    assert.equal(refused.ok, false, 'a skipped prepared member needs its original selected Skip receipt');
    assert.equal(refused.code, 'hold');
  } finally {
    writeFileSync(skippedLaunchPath, skippedLaunchBytes);
  }
  assert.equal(readFileSync(skippedLaunchPath, 'utf8'), skippedLaunchBytes);
  assert.equal(readFileSync(skippedSourcePath, 'utf8'), skippedSourceBytes);
  assert.deepEqual(readFileSync(skippedPayloadPath), skippedPayloadBytes);
  assert.equal(f.opens(), 1);
  assert.equal(f.session().submits.length, 1);
  assert.equal(f.handoffs(), 1);
  await f.restart();
  const before = (await f.rpc('team.launch.read', {})) as {
    ok: boolean;
    value: { launchId: string; rosterRevision: string };
  };
  const missing = await f.rpc(
    'runtime.restore',
    {
      memberId: 'alice-id',
      reference: 'cp1-' + 'f'.repeat(64),
      expectedGeneration: opened.value.generation,
    },
    { commandId: 'TEST-missing-resume' }
  );
  assert.deepEqual(missing, { ok: false, code: 'hold', outcome: 'unknown' });
  assert.equal(f.opens(), 1, 'missing selected payload cannot allocate a replacement');
  assertSameLaunch(
    await f.rpc('team.launch.read', {}),
    before,
    'failed source validation cannot change the active selection'
  );
  const restore = {
    memberId: 'alice-id',
    reference: captured.value.reference,
    expectedGeneration: opened.value.generation,
  };
  const concurrent = (await Promise.all([
    f.rpc('runtime.restore', restore, { commandId: 'TEST-resume-original' }),
    f.rpc('runtime.restore', restore, { commandId: 'TEST-resume-original' }),
  ])) as { ok: boolean; value: { generation: string; nativeReady: boolean } }[];
  assert.deepEqual(
    concurrent[1],
    concurrent[0],
    'concurrent retry retains the same original restore'
  );
  const result = concurrent[0]!;
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.value.nativeReady, true);
  assert.equal(sourceChecks, 1);
  assert.equal(f.checkpointSources.length, 1);
  assert.equal(f.handoffs(), 2, 'one original and one qualified restored handoff');
  assert.deepEqual(
    await f.rpc('team.execute', messageA, { commandId: 'TEST-original-A' }),
    receiptA,
    'old human receipt keeps its original delivery instead of retargeting it'
  );
  assert.equal(f.session().submits.length, 0);
  const beforeSecondTurn = await stats();
  assert.equal(beforeSecondTurn.generations, 2);
  assert.equal(beforeSecondTurn.inputTokens, 17, 'Resume retains first-generation input usage');
  assert.equal(beforeSecondTurn.outputTokens, 9);
  assert.deepEqual(
    await f.rpc(
      'team.launch.start',
      { launchId: before.value.launchId, rosterRevision: before.value.rosterRevision },
      { commandId: 'TEST-stale-launch' }
    ),
    { ok: false, code: 'conflict', outcome: 'rejected', reason: 'launch-scope' }
  );
  assert.notEqual(result.value.generation, opened.value.generation);
  assert.deepEqual(f.restored, [{ history: ['TEST_HISTORY_A'] }]);
  assert.equal(f.contexts.at(-1)?.request.generation, 2);
  const restoredContext = f.contexts.at(-1)!, restoredBinding = normalizeBinding(restoredContext.endpoint.binding);
  const diagnosticStore = new FileRuntimeStore(f.root), beforeDiagnostic = diagnosticStore.fenced(restoredBinding, tx => tx.get())!;
  assert.equal(beforeDiagnostic.config?.checkpointRef, captured.value.reference);
  assert.ok(restoredContext.observeProcessOutput);
  const restoredConversation = diagnosticStore.readConversation(restoredBinding);
  restoredContext.observeProcessOutput({ kind: 'process-output', stream: 'stderr', text: 'TEST exact restored process diagnostic' });
  const restoredDiagnostic = diagnosticStore.readActivity(restoredBinding)!.events.find(row => row.data.kind === 'process-output')!;
  assert.equal(restoredDiagnostic.data.text, 'TEST exact restored process diagnostic');
  assert.equal(restoredDiagnostic.inputId, undefined); assert.equal(restoredDiagnostic.operationRef, undefined);
  const afterDiagnostic = diagnosticStore.fenced(restoredBinding, tx => tx.get())!;
  assert.deepEqual(afterDiagnostic.inputs, beforeDiagnostic.inputs);
  assert.equal(afterDiagnostic.phase, beforeDiagnostic.phase); assert.equal(afterDiagnostic.nativeReady, beforeDiagnostic.nativeReady);
  assert.equal(afterDiagnostic.custody, beforeDiagnostic.custody);
  assert.deepEqual(diagnosticStore.readConversation(restoredBinding), restoredConversation);
  const restoredProfile = f.contexts.at(-1)!.profile;
  assert.equal(restoredProfile.model, 'TEST-selected-model');
  assert.equal(restoredProfile.provider, 'claude');
  if (restoredProfile.provider === 'claude') {
    assert.equal(restoredProfile.nativeOptions?.effort, 'medium');
    assert.equal(restoredProfile.nativeOptions?.fastMode, false);
    assert.equal(restoredProfile.nativeOptions?.permissionMode, 'default');
  }
  assert.equal(f.contexts.at(-1)?.request.checkpointRef, captured.value.reference);
  for (const payload of [
    { memberId: 'alice-id' },
    { memberId: 'alice-id', expectedGeneration: opened.value.generation },
  ])
    assert.deepEqual(await f.rpc('runtime.stop', payload), {
      ok: false,
      code: 'conflict',
      outcome: 'rejected',
    });
  await f.rpc('team.execute', {
    operation: 'message.send',
    payload: { to: 'alice', text: 'TEST_HISTORY_B' },
  });
  await eventually(
    () => f.session().submits.length === 1,
    'new Team delivery reaches restored generation'
  );
  assert.equal(f.session().submits[0]?.content, 'TEST_HISTORY_B');
  f.session().emit({ kind: 'usage', sessionRef: f.session().sessionRef,
    inputId: f.session().submits[0]!.inputId, operationRef: f.session().submits[0]!.operationRef,
    inputTokens: 7, outputTokens: 3, cumulativeCostUsd: 0.03 });
  f.session().finish(0);
  await eventually(() => new FileRuntimeStore(f.root).fenced(
    { ...f.runtimeBinding, generation: result.value.generation },
    tx => tx.get()?.inputs[0]?.phase === 'terminal'), 'second original input usage persisted');
  const afterSecondTurn = await stats();
  assert.equal(afterSecondTurn.inputTokens, 24);
  assert.equal(afterSecondTurn.outputTokens, 12);
  assert.equal(afterSecondTurn.costUsd, null, 'unqualified resumed cumulative USD cannot be added twice');
  assert.ok(afterSecondTurn.gaps.some(gap => gap.includes('Cumulative cost across resumed generations')));
  await f.rpc('runtime.restore', restore, { commandId: 'TEST-resume-original' });
  assert.equal(f.opens(), 2, 'same original restore cannot allocate twice');
  assert.deepEqual(
    await f.rpc(
      'runtime.restore',
      { ...restore, reference: 'cp1-' + 'f'.repeat(64) },
      { commandId: 'TEST-resume-original' }
    ),
    { ok: false, code: 'conflict', outcome: 'rejected' }
  );
  await f.rpc('runtime.stop', {
    memberId: 'alice-id',
    expectedGeneration: result.value.generation,
  });
  await f.restart();
  const recovered = (await f.rpc('runtime.restore', restore, {
    commandId: 'TEST-resume-original',
  })) as { ok: boolean; value: { phase: string; attached: boolean } };
  assert.equal(recovered.ok, true, JSON.stringify(recovered));
  assert.equal(recovered.value.phase, 'closed');
  assert.equal(recovered.value.attached, false);
  assert.deepEqual(await stats(), afterSecondTurn, 'cold read retains both original usage journals');
  assert.equal(
    f.opens(),
    2,
    'completed original intent cannot adopt/reallocate its retired native session'
  );
  const journalPath = join(
    f.root,
    'teams/test-runtime-host/.host-owner/launches',
    runtimeDigest('TEST-run') + '.json'
  );
  const journal = JSON.parse(readFileSync(journalPath, 'utf8'));
  const originalJournal = JSON.stringify(journal);
  journal.restorations[0].member.restore.sourceBinding.teamId = 'FOREIGN-team';
  writeFileSync(journalPath, JSON.stringify(journal));
  assert.equal((await f.rpc('team.activity.stats.read', { memberName: 'alice' }) as { ok: boolean }).ok, false,
    'foreign historical binding cannot authorize activity');
  writeFileSync(journalPath, originalJournal);
  journal.restorations[0].member.restore.sourceBinding.teamId = f.runtimeBinding.teamId;
  journal.restorations[0].fingerprint = '0'.repeat(64);
  writeFileSync(journalPath, JSON.stringify(journal));
  await assert.rejects(
    f.restart(),
    'corrupt historical selection cannot authorize retired bindings'
  );
  assert.equal(f.opens(), 2, 'corrupt restore recovery performs no native allocation');
  writeFileSync(journalPath, originalJournal);

  // A separate controlled original, with no configuration override, demonstrates that
  // a newly captured seed journal cannot qualify the retained opaque checkpoint.
  const missingHistory = await fixture(t, { checkpointHistory: true, requireCheckpointSource: true });
  await prepareInitialLaunch(missingHistory);
  const scope = await missingHistory.rpc('team.launch.read', {}) as {
    value: { launchId: string; rosterRevision: string };
  };
  assert.equal((await missingHistory.rpc('team.launch.start', {
    launchId: scope.value.launchId, rosterRevision: scope.value.rosterRevision,
  }, { commandId: 'TEST-missing-history-launch' }) as { ok: boolean }).ok, true);
  await settleLaunch();
  assert.equal((await missingHistory.rpc('runtime.open', { memberId: 'alice-id' }) as { ok: boolean }).ok, true);
  await missingHistory.rpc('team.execute', {
    operation: 'message.send', payload: { to: 'alice', text: 'TEST_ORIGINAL_MISSING_HISTORY' },
  }, { commandId: 'TEST-missing-history-input' });
  await eventually(() => missingHistory.session().submits.length === 1, 'original controlled input');
  missingHistory.session().finish(0);
  const originalRuntime = new FileRuntimeStore(missingHistory.root);
  await eventually(() => originalRuntime.fenced(missingHistory.runtimeBinding,
    tx => tx.get()?.inputs[0]?.phase === 'terminal'), 'original controlled terminal');
  const originalCheckpoint = await missingHistory.rpc('runtime.checkpoint', {
    memberId: 'alice-id', checkpointId: 'TEST-missing-history-checkpoint',
  }) as { ok: boolean; value: { status: string; reference: string } };
  assert.equal(originalCheckpoint.ok, true);
  assert.equal(originalCheckpoint.value.status, 'published');
  await missingHistory.rpc('runtime.stop', { memberId: 'alice-id' });
  const missingLaunchPath = join(missingHistory.root, 'teams/test-runtime-host/.host-owner/launches',
    runtimeDigest('TEST-run') + '.json');
  let originalLaunch = '';
  let sourceBytes = '';
  const sourcePath = join(missingHistory.root, 'runtime-sessions',
    runtimeDigest({ backendId: missingHistory.runtimeBinding.backendId, teamId: missingHistory.runtimeBinding.teamId,
      memberId: missingHistory.runtimeBinding.memberId }),
    runtimeDigest(normalizeBinding(missingHistory.runtimeBinding)) + '.json');
  const payloadPath = join(missingHistory.root, 'runtime-checkpoints', originalCheckpoint.value.reference + '.json');
  const payloadBytes = readFileSync(payloadPath);
  await missingHistory.restart('completed', () => {
    originalLaunch = readFileSync(missingLaunchPath, 'utf8');
    sourceBytes = readFileSync(sourcePath, 'utf8');
    rmSync(missingLaunchPath); // Only after the original owner's real close.
  });
  assert.equal(fs.existsSync(missingLaunchPath), false, 'metadata-only restart does not manufacture a Launch');
  await prepareInitialLaunch(missingHistory);
  const recreated = JSON.parse(readFileSync(missingLaunchPath, 'utf8')) as TeamLaunchRecord;
  const oldClaim = (JSON.parse(originalLaunch) as TeamLaunchRecord).members[0]!.attempts[0]!;
  const newSeed = recreated.members[0]!.attempts[0]!;
  assert.equal(oldClaim.claimed, true);
  assert.equal(newSeed.claimed, false);
  assert.notEqual(newSeed.hostIncarnation, oldClaim.hostIncarnation);
  const missingRestore = { memberId: 'alice-id', reference: originalCheckpoint.value.reference,
    expectedGeneration: missingHistory.runtimeBinding.generation };
  const denied = await missingHistory.rpc('runtime.restore', missingRestore,
    { commandId: 'TEST-missing-history-restore' }) as {
      ok: boolean; value: { generation: string; phase: string; nativeReady: boolean };
    };
  assert.equal(denied.ok, true, 'the original requested Runtime result remains observable');
  assert.equal(denied.value.phase, 'held');
  assert.equal(denied.value.nativeReady, false);
  assert.equal(missingHistory.restored.length, 1, 'original payload was read before the source proof refused');
  assert.equal(missingHistory.checkpointSources.length, 0);
  assert.equal(missingHistory.handoffs(), 1, 'unclaimed replacement history cannot release a restored driver');
  assert.equal(missingHistory.session().submits.length, 0);
  const beforeSecondColdOpens = missingHistory.opens();
  await missingHistory.restart('failed');
  const stillHeld = await missingHistory.rpc('runtime.restore', missingRestore,
    { commandId: 'TEST-missing-history-restore' }) as typeof denied;
  assert.equal(stillHeld.ok, true);
  assert.equal(stillHeld.value.phase, 'held');
  assert.equal(stillHeld.value.nativeReady, false);
  assert.equal(missingHistory.opens(), beforeSecondColdOpens, 'second cold startup cannot retry the failed allocation');
  assert.equal(missingHistory.checkpointSources.length, 0);
  assert.equal(missingHistory.handoffs(), 1);
  assert.equal(readFileSync(sourcePath, 'utf8'), sourceBytes);
  assert.deepEqual(readFileSync(payloadPath), payloadBytes);
  assert.equal((await missingHistory.dispose()).cleanup, 'failed', 'unknown target remains genuine cleanup debt');
  writeFileSync(missingLaunchPath, originalLaunch); // Restore the TEST fault without erasing the unknown Runtime.
  assert.equal(readFileSync(missingLaunchPath, 'utf8'), originalLaunch);
});

test('Runtime projection privately observes only evaluated readiness operands and preserves the original view and errors', t => {
  const diagnostic = channel('agent-teams.legacy-host.runtime-projection'), observations: unknown[] = [];
  const receive = (value: unknown) => { observations.push(value); };
  diagnostic.subscribe(receive); t.after(() => diagnostic.unsubscribe(receive));
  const binding = normalizeBinding({ backendId: 'PRIVATE-backend', teamId: 'PRIVATE-team', runId: 'PRIVATE-run', memberId: 'alice', generation: '1' });
  const failure = new Error('PRIVATE-original-error');
  const sample = (bits: boolean[], absent: 'record' | 'provider' | undefined = undefined, throwing?: string, qualified = true) => {
    const calls: string[] = [];
    const call = (name: string) => { calls.push(name); if (throwing === name) throw failure; };
    const record: NonNullable<Parameters<typeof projectRuntimeMember>[0]['record']> = {
      schemaVersion: 1, binding, profileId: 'PRIVATE-profile', config: null, openFingerprint: null,
      hostIncarnation: 'PRIVATE-host', phase: 'allocated', sealed: false, custody: 'owned', inputs: [], interactions: [],
      get nativeReady() { call('record'); return bits[1]!; },
    };
    const entry = {
      profile: { memberId: 'alice', provider: 'opencode' },
      get binding() { call('binding'); return bits[0] ? binding : { ...binding, generation: '2' }; },
      get provider() {
        call('provider');
        return absent === 'provider' ? undefined : { isReady() { call('isReady'); return bits[2]!; } };
      },
    } as unknown as MemberEntry;
    if (qualified) Object.defineProperty(entry, 'profileIdentity', { get() {
      assert.fail('projection uses the qualified-entry discriminator without deriving or reading a private proof');
    } });
    else Object.defineProperty(entry, 'assertOriginal', { value: () => call('original') });
    const read = () => projectRuntimeMember({ entry, record: absent === 'record' ? undefined : record, binding,
      runtime: { readSession(original) { call('read'); assert.equal(original, binding); return { record, attached: false }; } },
      isCurrent() { call('current'); return bits[3]!; } });
    return { calls, read };
  };
  const cases: { bits: boolean[]; absent?: 'record' | 'provider'; operands: (boolean | null)[]; calls: string[] }[] = [
    { bits: [false, true, true, true], operands: [false, null, null, null], calls: ['read', 'binding'] },
    { bits: [true, false, true, true], operands: [true, false, null, null], calls: ['read', 'binding', 'record'] },
    { bits: [true, true, true, true], absent: 'record', operands: [true, false, null, null], calls: ['read', 'binding'] },
    { bits: [true, true, true, true], absent: 'provider', operands: [true, true, false, null], calls: ['read', 'binding', 'record', 'provider'] },
    { bits: [true, true, false, true], operands: [true, true, false, null], calls: ['read', 'binding', 'record', 'provider', 'isReady'] },
    { bits: [true, true, true, false], operands: [true, true, true, false], calls: ['read', 'binding', 'record', 'provider', 'isReady', 'current'] },
    { bits: [true, true, true, true], operands: [true, true, true, true], calls: ['read', 'binding', 'record', 'provider', 'isReady', 'current'] },
  ];
  for (const row of cases) {
    observations.length = 0;
    const selected = sample(row.bits, row.absent), view = selected.read(), ready = row.operands.every(value => value === true);
    assert.deepEqual(selected.calls, row.calls);
    assert.deepEqual(view, { memberId: 'alice', generation: '1', phase: row.absent === 'record' ? 'unopened' : 'allocated',
      sealed: false, custody: row.absent === 'record' ? 'released' : 'owned', nativeReady: ready, attached: false, inputs: [], interactions: [] });
    assert.deepEqual(observations, [{ viewDigest: runtimeDigest(view), bindingMatches: row.operands[0],
      recordReady: row.operands[1], providerReady: row.operands[2], ownerCurrent: row.operands[3], nativeReady: ready }]);
    assert.equal(JSON.stringify(observations).includes('PRIVATE-'), false);
  }
  observations.length = 0;
  const metadata = sample([true, true, true, true], undefined, 'provider', false), cold = metadata.read();
  assert.deepEqual(metadata.calls, ['original', 'read', 'binding', 'record', 'original'],
    'an original metadata observation never reads a provider or claims qualified owner readiness');
  assert.deepEqual(cold, { memberId: 'alice', generation: '1', phase: 'allocated', sealed: false,
    custody: 'owned', nativeReady: false, attached: false, inputs: [], interactions: [] });
  assert.deepEqual(observations, [{ viewDigest: runtimeDigest(cold), bindingMatches: true,
    recordReady: true, providerReady: false, ownerCurrent: null, nativeReady: false }]);
  const order = ['read', 'binding', 'record', 'provider', 'isReady', 'current'];
  for (const [index, throwing] of order.entries()) {
    observations.length = 0;
    const selected = sample([true, true, true, true], undefined, throwing);
    assert.throws(selected.read, error => error === failure);
    assert.deepEqual(selected.calls, order.slice(0, index + 1)); assert.deepEqual(observations, []);
  }
  const source = readFileSync(new URL('../../../tools/owned-process-broker/nativeEmulatedSourceProfile.ts', import.meta.url), 'utf8');
  const begin = source.indexOf('const runtimeProjectionRows = new Map();');
  const end = source.indexOf('await import(${JSON.stringify(pathToFileURL(cli).href)});', begin);
  assert.ok(begin > 0 && end > begin);
  let receiveProjection: (value: unknown) => void = () => { throw new Error('TEST receiver missing'); };
  let finishProjection: () => void = () => { throw new Error('TEST exit observer missing'); };
  const writes: string[] = [];
  runInNewContext(source.slice(begin, end), { assert, Buffer, projectionLedger: 'TEST-private-ledger',
    channel(name: string) { assert.equal(name, 'agent-teams.legacy-host.runtime-projection');
      return { subscribe(callback: typeof receiveProjection) { receiveProjection = callback; } }; },
    process: { once(name: string, callback: typeof finishProjection) { assert.equal(name, 'exit'); finishProjection = callback; } },
    writeFileSync(path: string, raw: string, options: unknown) {
      assert.equal(path, 'TEST-private-ledger'); assert.equal(JSON.stringify(options), '{"mode":384,"flag":"wx"}'); writes.push(raw);
    } });
  const forwardProjection = (value: unknown) => {
    assert.ok(value && typeof value === 'object');
    assert.equal(Object.getPrototypeOf(value), Object.prototype);
    // Re-home only the actual publisher's own descriptors for the VM realm, without rebuilding its payload.
    receiveProjection(Object.defineProperties(Object.create(null) as Record<string, unknown>, Object.getOwnPropertyDescriptors(value)));
  };
  diagnostic.subscribe(forwardProjection);
  try {
    const pending = [
      [true, false, true, true], [true, true, false, true], [true, true, true, false],
      [true, true, false, true], [true, true, false, true],
    ].map(bits => sample(bits).read());
    for (const view of pending) assert.deepEqual(view, pending[0]);
    const pendingDigest = runtimeDigest(pending[0]!);
    const ready = sample([true, true, true, true]).read(), readyDigest = runtimeDigest(ready);
    assert.notEqual(readyDigest, pendingDigest, 'final nativeReady remains part of the public digest');
    assert.equal(writes.length, 0, 'private transitions do not write before the original exit observation');
    finishProjection();
    assert.equal(writes.length, 1); assert.ok(Buffer.byteLength(writes[0]!) <= 512);
    assert.deepEqual(JSON.parse(writes[0]!), { status: 'observed', rows: [
      [pendingDigest, true, true, false, null, false], [readyDigest, true, true, true, true, true],
    ] }, 'the same public nonready view retains its latest valid private tuple, including a regressed gate');
  } finally { diagnostic.unsubscribe(forwardProjection); }

  const plain = sample([true, true, true, true]).read();
  t.mock.method(diagnostic, 'publish', () => { throw failure; });
  assert.deepEqual(sample([true, true, true, true]).read(), plain, 'diagnostic failure cannot replace the public result');
});

test('the original passive Runtime projection receiver writes only bounded exit facts and keeps ambiguous evidence unknown', () => {
  const source = readFileSync(new URL('../../../tools/owned-process-broker/nativeEmulatedSourceProfile.ts', import.meta.url), 'utf8');
  const begin = source.indexOf('const runtimeProjectionRows = new Map();');
  const end = source.indexOf('await import(${JSON.stringify(pathToFileURL(cli).href)});', begin);
  assert.ok(begin > 0 && end > begin);
  const create = () => {
    let receive: (value: unknown) => void = () => { throw new Error('receiver missing'); };
    let exit: () => void = () => { throw new Error('exit missing'); };
    const writes: string[] = [];
    runInNewContext(source.slice(begin, end), { assert, Buffer, projectionLedger: 'TEST-private-ledger',
      channel(name: string) { assert.equal(name, 'agent-teams.legacy-host.runtime-projection'); return { subscribe(fn: typeof receive) { receive = fn; } }; },
      process: { once(name: string, fn: typeof exit) { assert.equal(name, 'exit'); exit = fn; } },
      writeFileSync(path: string, raw: string, options: unknown) {
        assert.equal(path, 'TEST-private-ledger'); assert.equal(JSON.stringify(options), '{"mode":384,"flag":"wx"}'); writes.push(raw);
      } });
    return { receive: (value: unknown) => receive(value), exit: () => exit(), writes };
  };
  const row = { viewDigest: 'a'.repeat(64), bindingMatches: true, recordReady: false,
    providerReady: null, ownerCurrent: null, nativeReady: false };
  Object.setPrototypeOf(row, null);
  const copy = (overrides: Record<string, unknown> = {}) => Object.assign(Object.create(null) as Record<string, unknown>, row, overrides);
  const good = create(); good.receive(row); good.receive(copy());
  assert.deepEqual(good.writes, [], 'no polling or pre-exit write'); good.exit();
  assert.equal(good.writes.length, 1); assert.ok(Buffer.byteLength(good.writes[0]!) <= 512);
  assert.deepEqual(JSON.parse(good.writes[0]!), { status: 'observed', rows: [[row.viewDigest, true, false, null, null, false]] });
  const empty = create(); empty.exit();
  assert.deepEqual(JSON.parse(empty.writes[0]!), { status: 'observed', rows: [] }, 'missing digest never becomes a joined observation');
  let getterCalls = 0;
  const accessor = Object.defineProperty(copy(), 'recordReady', { get() { getterCalls++; throw new Error('PRIVATE-secret'); } });
  const bad = [null, [], copy({ extra: 'PRIVATE-secret' }), copy({ viewDigest: 'a'.repeat(513) }),
    copy({ bindingMatches: false }), copy({ providerReady: true }), copy({ nativeReady: true }), accessor,
    new Proxy(Object.create(null) as Record<string, unknown>, { ownKeys() { throw new Error('PRIVATE-proxy'); } })];
  for (const value of bad) {
    const rejected = create(); rejected.receive(row); rejected.receive(value); rejected.receive(row); rejected.exit();
    assert.deepEqual(JSON.parse(rejected.writes[0]!), { status: 'unknown', reason: 'invalid' });
    assert.equal(rejected.writes[0]!.includes('PRIVATE-'), false);
  }
  assert.equal(getterCalls, 0);
  const latest = create(); latest.receive(row);
  latest.receive(copy({ recordReady: true, providerReady: false }));
  latest.receive(copy({ recordReady: true, providerReady: true, ownerCurrent: false })); latest.exit();
  assert.deepEqual(JSON.parse(latest.writes[0]!), { status: 'observed',
    rows: [[row.viewDigest, true, true, true, false, false]] });
  const ready = copy({ recordReady: true, providerReady: true, ownerCurrent: true, nativeReady: true });
  const conflict = create(); conflict.receive(row); conflict.receive(ready); conflict.receive(row); conflict.exit();
  assert.deepEqual(JSON.parse(conflict.writes[0]!), { status: 'unknown', reason: 'conflict' });
  const reversed = create(); reversed.receive(ready); reversed.receive(row); reversed.receive(ready); reversed.exit();
  assert.deepEqual(JSON.parse(reversed.writes[0]!), { status: 'unknown', reason: 'conflict' });
  const bounded = create(); for (const digit of 'abcd') bounded.receive(copy({ viewDigest: digit.repeat(64) })); bounded.exit();
  assert.equal(JSON.parse(bounded.writes[0]!).rows.length, 4); assert.ok(Buffer.byteLength(bounded.writes[0]!) <= 512);
  const overflow = create(); for (const digit of 'abcde') overflow.receive(copy({ viewDigest: digit.repeat(64) })); overflow.exit();
  assert.deepEqual(JSON.parse(overflow.writes[0]!), { status: 'unknown', reason: 'capacity' });

  const scenario = readFileSync(new URL('../../../tools/owned-process-broker/nativeEmulatedSourceDiagnostics.ts', import.meta.url), 'utf8');
  const readerBegin = '  // TEST_RUNTIME_PROJECTION_READER_BEGIN';
  const readerEnd = '  // TEST_RUNTIME_PROJECTION_READER_END';
  assert.equal(scenario.split(readerBegin).length, 2); assert.equal(scenario.split(readerEnd).length, 2);
  const start = scenario.indexOf(readerBegin) + readerBegin.length, stop = scenario.indexOf(readerEnd);
  assert.ok(start >= 0 && stop > start);
  let reader = scenario.slice(start, stop);
  reader = 'const options = { get failure() { return failure; }, get lastRuntimeViewDigest() { return lastRuntimeViewDigest; } };\n' + reader;
  // Erase only these two uniquely checked type annotations; execute the original reader body.
  for (const [before, after] of [['new Set<string>()', 'new Set()'], ['(tuple: unknown)', '(tuple)']] as const) {
    assert.equal(reader.split(before).length, 2); reader = reader.replace(before, after);
  }
  for (const kind of ['observed', 'two-epochs', 'no-epoch', 'unknown-exit', 'missing-exit',
    'wrong-digest', 'missing-ledger', 'empty-ledger', 'conflicting-ledger', 'overflow-ledger',
    'invalid-ledger', 'private-reason', 'legacy-unknown', 'large-ledger'] as const) {
    const evidence: Record<string, unknown> = {};
    let stats = 0, reads = 0;
    const epochs = Array.from({ length: kind === 'no-epoch' ? 0 : kind === 'two-epochs' ? 2 : 1 },
      () => kind === 'missing-exit' ? {} : { projectionHostExit: kind === 'unknown-exit' ? 'unknown' : 'confirmed' });
    const raw = kind === 'empty-ledger' ? empty.writes[0]! : kind === 'conflicting-ledger' ? conflict.writes[0]!
      : kind === 'overflow-ledger' ? overflow.writes[0]! : kind === 'invalid-ledger' ? '{"status":"unknown","reason":"invalid"}'
      : kind === 'private-reason' ? '{"status":"unknown","reason":"PRIVATE-secret"}'
      : kind === 'legacy-unknown' ? '{"status":"unknown"}' : kind === 'large-ledger' ? 'x'.repeat(513) : good.writes[0]!;
    runInNewContext(reader, { assert, Buffer, failure: new Error('TEST original readiness failure'),
      fixture: { runtimeProjectionLedger: 'TEST-private-ledger' }, evidence, epochs,
      lastRuntimeViewDigest: kind === 'wrong-digest' ? 'b'.repeat(64) : row.viewDigest,
      lstatSync(path: string) {
        assert.equal(path, 'TEST-private-ledger'); stats++;
        if (kind === 'missing-ledger') throw new Error('TEST missing original exit ledger');
        return { isFile: () => true, isSymbolicLink: () => false, size: Buffer.byteLength(raw) };
      },
      readFileSync(path: string, encoding: string) {
        assert.equal(path, 'TEST-private-ledger'); assert.equal(encoding, 'utf8'); reads++; return raw;
      },
      object(value: unknown) { assert.ok(value && typeof value === 'object' && !Array.isArray(value)); return value; },
      text(value: unknown) { assert.equal(typeof value, 'string'); return value; },
    });
    const blocked = ['no-epoch', 'two-epochs', 'unknown-exit', 'missing-exit'].includes(kind);
    assert.equal(stats, blocked ? 0 : 1, kind + ': original epoch and confirmed exit are required before any ledger read');
    assert.equal(reads, blocked || kind === 'missing-ledger' || kind === 'large-ledger' ? 0 : 1);
    const reason = kind === 'no-epoch' || kind === 'two-epochs' ? 'epoch-count'
      : kind === 'unknown-exit' || kind === 'missing-exit' ? 'host-exit'
      : kind === 'missing-ledger' || kind === 'large-ledger' ? 'ledger-stat'
      : kind === 'conflicting-ledger' ? 'receiver-conflict' : kind === 'overflow-ledger' ? 'receiver-capacity'
      : kind === 'invalid-ledger' ? 'receiver-invalid' : kind === 'private-reason' || kind === 'legacy-unknown' ? 'ledger-format' : 'view-match';
    assert.deepEqual(JSON.parse(JSON.stringify(evidence.runtimeProjection)), kind === 'observed'
      ? { status: 'observed', atomicWithFailure: false, ...row }
      : { status: 'unknown', reason }, kind);
    assert.doesNotMatch(JSON.stringify(evidence), /TEST-private|PRIVATE-|sessionRef|operationRef/);
    assert.ok(Buffer.byteLength(JSON.stringify(evidence)) <= 512);
  }
});


async function reservationCleanupFixture(
  t: TestContext,
  alter?: (call: HostCustodyCall, result: HostCustodyResult) => HostCustodyResult
) {
  const source = readFileSync(
    new URL('../../../tools/owned-process-broker/nativeCapturedScenario.ts', import.meta.url),
    'utf8'
  ).replace(/\r\n/g, '\n');
  const part = (begin: string, end: string, originalSource = source) => {
    assert.equal(originalSource.split(begin).length, 2);
    assert.equal(originalSource.split(end).length, 2);
    const start = originalSource.indexOf(begin),
      stop = originalSource.indexOf(end, start);
    assert.ok(stop > start);
    return originalSource.slice(start, stop);
  };
  let program =
    part('const custodyTiming =', 'export interface Job {') +
    part('    const observed: HostCustodyOwner =', '    const client = new CapturedHostClient') +
    'const holder = {\n' +
    part('      async close() {', '    };\n  };\n  return open;') +
    '\n}; ({ observed, close: holder.close });';
  program = stripSourceTypes(program, { mode: 'transform' });
  const owner = {
    teamIncarnation: 'TEST-reservation-team',
    runId: 'TEST-reservation-run',
    laneId: 'TEST-reservation-lane',
    processGeneration: '00000000-0000-4000-8000-000000000001',
  };
  const capability = 'TEST-original-reservation',
    hash = 'a'.repeat(64),
    originalResults: { call: HostCustodyCall; result: HostCustodyResult }[] = [];
  let connections = 0,
    nativePrepares = 0,
    shutdowns = 0,
    witnessCaptures = 0;
  const pending: PendingOwnedProcess[] = [],
    logs: string[] = [],
    jobs: Record<string, unknown>[] = [];
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-reservation-launcher-')));
  const originalLauncherSource = { fixture: 'TEST-original-reservation', owner: { ...owner } };
  const originalSource = structuredClone(originalLauncherSource);
  const assertOriginal = () => assert.deepEqual(originalLauncherSource, originalSource);
  const identity = new FileHostFingerprintIdentity(
    root,
    { ownerId: 'TEST-reservation-owner', profileId: 'TEST-profile' },
    assertOriginal
  ).createInitial(assertOriginal);
  const reader = captureExistingHostFingerprintIdentityReader(
    root,
    { ownerId: identity.value.ownerId, profileId: identity.value.profileId },
    assertOriginal
  );
  const signal = new AbortController();
  const transportState: { value?: HostCustodyClient } = {};
  const native = new RetainedWindowsCustody({
    profileId: 'TEST-profile',
    originalLauncherSource,
    fingerprintOwner: identity.value,
    assertOriginal,
    readFingerprintIdentity: () =>
      reader.readExisting() ?? assert.fail('TEST original Header missing'),
    selectBroker(reference) {
      assert.equal(reference, hash);
      return { path: 'must-never-spawn.exe', sha256: hash, arch: 'x64', protocol: 1 };
    },
    async verifyLaunch() {
      assert.fail('no native launch verification before a staged prepare');
    },
    createPort() {
      const port = createWindowsOwnedLaunchPort('must-never-spawn.exe', 'job-membership', {
        available() {
          assert.fail('no native availability query');
        },
        connect() {
          connections++;
          return assert.fail('no native connection');
        },
      });
      return {
        allocate(value) {
          const result = port.allocate(value);
          pending.push(result);
          return result;
        },
        prepare(value, spec) {
          nativePrepares++;
          return port.prepare(value, spec);
        },
      };
    },
  });
  t.after(async () => {
    transportState.value?.sealInput();
    try {
      assert.equal(await native.close(), true);
      assert.equal(connections, 0);
    } finally {
      signal.abort();
      transportState.value?.seal();
      rmSync(root, { recursive: true, force: true });
    }
  });
  const physical = {
    mainEpoch: native.mainEpoch,
    close: () => native.close(),
    attach(context: Parameters<HostCustodyOwner['attach']>[0]) {
      const port = native.attach(context);
      return {
        ...port,
        async handle(call: HostCustodyCall, requestContext?: HostCustodyRequestContext) {
          const result = await port.handle(call, requestContext);
          originalResults.push({ call, result });
          return alter ? alter(call, result) : result;
        },
      };
    },
  };
  const counts = { service: 0 },
    client = {
      shutdown: async () => {
        shutdowns++;
        return { childExit: 'confirmed' };
      },
    };
  const context = {
    assert,
    Buffer,
    AggregateError,
    performance,
    structuredClone,
    sameOwner,
    physical,
    client,
    jobs,
    counts,
    phaseClock: performance.now(),
    firstCloseEntryMs: null,
    projectionHostExit: null,
    available: true,
    closed: false,
    failure: undefined as unknown,
    readFailure: (): unknown => context.failure,
    provider: 'codex',
    actor: 'TEST-no-actor',
    events: {},
    track() {
      assert.fail('no observer child');
    },
    entries: () => [],
    sourceRef: (value: unknown) => value,
    console: { log: (value: string) => logs.push(value) },
    capturedQueryableWitness() {
      witnessCaptures++;
      return assert.fail('no physical witness before prepare');
    },
  };
  const evaluated = runInNewContext('"use strict";\n' + program, context) as {
    observed: HostCustodyOwner;
    close(): Promise<void>;
  };
  const binding = {
    schemaVersion: 2 as const,
    mainEpoch: native.mainEpoch,
    hostIncarnation: 'TEST-host',
  };
  const port = evaluated.observed.attach({
    profileId: 'TEST-profile',
    signal: signal.signal,
    originalLauncherSource,
    binding,
    hostExited: new Promise<void>(() => {}),
  });
  const clientTransport = new HostCustodyClient({
    hostIncarnation: binding.hostIncarnation,
    limits: DEFAULT_HOST_LIMITS,
    timeoutMs: 1000,
    send(frame) {
      const request = hostCustodyRequestSchema.parse(frame);
      const now = performance.now(),
        carried = Number(BigInt(request.params.expiresAtNs) - process.hrtime.bigint()) / 1_000_000;
      const deadline = now + Math.min(request.params.remainingMs, carried);
      void Promise.resolve()
        .then(() =>
          port.handle(request.params.call, {
            deadline,
            assertCurrent() {
              assertOriginal();
              assert.equal(signal.signal.aborted, false);
              assert.ok(performance.now() < deadline);
            },
          })
        )
        .then(
          (value) => {
            const reply = {
              jsonrpc: '2.0',
              id: request.id,
              result: { binding, reply: { status: 'completed', value } },
            };
            clientTransport.receive(reply, Buffer.byteLength(JSON.stringify(reply)));
          },
          () => {
            const reply = {
              jsonrpc: '2.0',
              id: request.id,
              result: { binding, reply: { status: 'unknown' } },
            };
            clientTransport.receive(reply, Buffer.byteLength(JSON.stringify(reply)));
          }
        );
      return true;
    },
  });
  transportState.value = clientTransport;
  assert.equal(clientTransport.bind(binding), true);
  const bridge = new HostWindowsLaunch(() => clientTransport);
  const preparation = bridge.prepareLauncher({
    identity,
    assertOriginal,
    assertPreparing: assertOriginal,
  });
  const launcher = await preparation.result;
  assert.deepEqual(await preparation.settlement, { confirmed: true });
  launcher.assertProcessOrigin();
  assert.equal(pending.length, 0);
  assert.equal(jobs.length, 0);
  assert.deepEqual(
    { connections, nativePrepares, witnessCaptures },
    { connections: 0, nativePrepares: 0, witnessCaptures: 0 }
  );
  const send = async (call: HostCustodyCall) => {
    const result = await port.handle(call);
    if (!alter) assert.equal(result, originalResults.at(-1)!.result);
    return result;
  };
  await send({
    operation: 'allocate',
    capability,
    owner: { ...owner },
    brokerRef: hash,
    executableSha256: hash,
    launchSha256: hash,
    launchBytes: 1,
    budgetMs: 20000,
    launcher: launcher.launcher,
  });
  const originalStop = () => {
    const result = originalResults.findLast((row) => row.result.operation === 'stop')?.result;
    assert.ok(
      result?.operation === 'stop' &&
        result.state === 'confirmed' &&
        result.receipt &&
        result.receiptRef
    );
    return { receipt: result.receipt, receiptRef: result.receiptRef };
  };
  return {
    owner,
    capability,
    mainEpoch: native.mainEpoch,
    jobs,
    logs,
    client,
    counts,
    send,
    close: evaluated.close,
    get stop() {
      return originalStop();
    },
    get pending() {
      assert.equal(pending.length, 1);
      return pending[0]!;
    },
    failScenario(error: unknown) {
      context.failure = error;
    },
    get totals() {
      return { connections, nativePrepares, shutdowns, witnessCaptures };
    },
    async finish(options: { omitDrain?: boolean; omitRelease?: boolean } = {}) {
      await send({
        operation: 'stop',
        capability,
        attemptRef: 'TEST-original-stop',
        budgetMs: 1000,
      });
      if (!options.omitDrain) await send({ operation: 'drain', capability, budgetMs: 1000 });
      if (!options.omitRelease)
        await send({ operation: 'release', capability, receiptRef: originalStop().receiptRef });
    },
    project() {
      const projectionSource = readFileSync(
        new URL('../../../tools/owned-process-broker/nativeEmulatedSourceScenario.ts', import.meta.url),
        'utf8'
      ).replace(/\r\n/g, '\n');
      const evidence: Record<string, unknown> = {},
        projection = part('    evidence.epochs = epochs.map(', '    evidence.cleanup =', projectionSource);
      runInNewContext(projection, {
        evidence,
        epochs: [
          {
            physical,
            pending: { admitted: 0, revoked: 0 },
            counts,
            firstCloseEntryMs: context.firstCloseEntryMs,
            jobs,
          },
        ],
      });
      return JSON.parse(JSON.stringify(evidence.epochs)) as { jobs: Record<string, unknown>[] }[];
    },
  };
}
function reservationCleanupEvidence(f: { owner: TreeReceipt['owner']; capability: string; mainEpoch: string;
  stop: { receipt: TreeReceipt; receiptRef: string } }) {
  return { kind: 'confirmed-no-local-dispatch', mainEpoch: f.mainEpoch, capability: f.capability, allocatedOwner: { ...f.owner },
    stop: { state: 'confirmed', attemptRef: 'TEST-original-stop', receiptRef: f.stop.receiptRef, receipt: f.stop.receipt },
    drain: { state: 'complete', afterStopReceiptRef: f.stop.receiptRef }, release: { state: 'released', receiptRef: f.stop.receiptRef },
    observedCalls: { allocate: { calls: 1, settled: 1, returned: 1 }, prepare: { calls: 0, settled: 0, returned: 0 },
      resume: { calls: 0, settled: 0, returned: 0 } }, witnessCaptured: false };
}
test('source Scenario distinguishes a genuinely released never-prepared reservation from physical HANDLE proof', async t => {
  const f = await reservationCleanupFixture(t); await f.finish();
  assert.deepEqual(f.totals, { connections: 0, nativePrepares: 0, shutdowns: 0, witnessCaptures: 0 });
  assert.equal(f.stop.receipt.coverage, 'no-local-dispatch'); assert.equal(f.stop.receipt.rootExited, false);
  await assert.rejects(f.pending.release({ ...f.stop.receipt }, 'job-membership'), /Receipt authority/);
  await assert.rejects(f.pending.release(f.stop.receipt, 'no-local-dispatch'), /required coverage/);
  let failure: unknown; try { await f.close(); } catch (error) { failure = error; }
  if (failure instanceof AggregateError) assert.match(String(failure.errors[0]?.message), /Every original physical Job retains confirmed Stop\/drain\/release/);
  assert.equal(failure, undefined, 'genuine no-local-dispatch cleanup has no physical root HANDLE to await');
  const expected = reservationCleanupEvidence(f), row = f.project()[0]!.jobs[0]!;
  assert.deepEqual(row.cleanupEvidence, expected); assert.ok(Buffer.byteLength(JSON.stringify(row.cleanupEvidence)) <= 4096);
  assert.equal(row.root, null); assert.equal(row.resumed, false); assert.equal(row.originalHandleAbsent, false);
  assert.equal(row.stopped, true); assert.equal(row.drained, true); assert.equal(row.released, true);
  assert.deepEqual(JSON.parse(f.logs.at(-1)!).cleanupEvidence, expected);
  await f.close(); assert.equal(f.totals.shutdowns, 1);
  const refusal = async (value: Awaited<ReturnType<typeof reservationCleanupFixture>>) => {
    await assert.rejects(value.close(), error => error instanceof AggregateError &&
      error.errors.some(item => item?.code === 'ERR_ASSERTION'));
    assert.equal(value.jobs[0]!.handleAbsent, false); assert.equal(value.project()[0]!.jobs[0]!.cleanupEvidence, undefined);
  };
  for (const mode of ['receipt', 'reference', 'owner', 'attempt', 'foreign-reference', 'coverage', 'unknown-stop', 'incomplete-drain', 'unknown-release', 'receipt-getter'] as const) {
    const value = await reservationCleanupFixture(t, (_call, result) => {
      if (result.operation === 'drain' && mode === 'incomplete-drain') return { ...result, state: 'incomplete' };
      if (result.operation === 'release' && mode === 'unknown-release') return { ...result, state: 'unknown' };
      if (result.operation !== 'stop' || !result.receipt) return result;
      if (mode === 'receipt-getter') return Object.defineProperty({ ...result }, 'receipt', { get() { throw new Error('TEST observation getter'); } });
      if (mode === 'receipt') return { operation: 'stop', state: 'confirmed', receiptRef: result.receiptRef };
      if (mode === 'reference') return { operation: 'stop', state: 'confirmed', receipt: result.receipt };
      if (mode === 'unknown-stop') return { operation: 'stop', state: 'unknown' };
      if (mode === 'foreign-reference') return { ...result, receiptRef: 'TEST-foreign-ref' };
      const receipt = { ...result.receipt, owner: { ...result.receipt.owner } };
      if (mode === 'owner') receipt.owner.runId = 'TEST-foreign-run';
      if (mode === 'attempt') receipt.attemptId = 'TEST-foreign-attempt';
      if (mode === 'coverage') receipt.coverage = 'job-membership';
      return { ...result, receipt };
    });
    await value.finish(); await refusal(value);
  }
  for (const mode of ['missing-drain', 'missing-release', 'drain-before-stop', 'close-only', 'prepare', 'resume']) {
    const value = await reservationCleanupFixture(t);
    if (mode === 'prepare' || mode === 'resume') await assert.rejects(value.send({ operation: mode, capability: value.capability }), /Original native custody unavailable/);
    if (mode === 'drain-before-stop') await value.send({ operation: 'drain', capability: value.capability, budgetMs: 1000 });
    if (mode !== 'close-only') await value.finish({ omitDrain: mode === 'missing-drain' || mode === 'drain-before-stop', omitRelease: mode === 'missing-release' });
    await refusal(value); assert.equal(value.totals.nativePrepares, 0);
  }
  const foreign = await reservationCleanupFixture(t); await foreign.finish({ omitRelease: true });
  await assert.rejects(foreign.send({ operation: 'release', capability: 'TEST-foreign-capability', receiptRef: foreign.stop.receiptRef }), /Original native custody unavailable/);
  await refusal(foreign);
  const handleError = new Error('TEST original handle rejection');
  const failed = await reservationCleanupFixture(t, (call, result) => { if (call.operation === 'stop') throw handleError; return result; });
  await assert.rejects(failed.send({ operation: 'stop', capability: failed.capability, attemptRef: 'TEST-original-stop', budgetMs: 1000 }), error => error === handleError);
  await refusal(failed);
  const captured = await reservationCleanupFixture(t, (call, result) => {
    if (call.operation === 'allocate') call.owner.runId = 'TEST-mutated-after-native-allocation'; return result;
  });
  await captured.finish(); await captured.close();
  assert.deepEqual(captured.project()[0]!.jobs[0]!.cleanupEvidence, reservationCleanupEvidence(captured));
  for (const mode of ['physical', 'failed-unresumed', 'missing-root', 'missing-witness', 'unresumed', 'nonzero-witness', 'rejected-witness']) {
    const value = await reservationCleanupFixture(t); await value.finish(); let waits = 0;
    const original = new Error('TEST original HANDLE wait failure'), job = value.jobs[0]!;
    Object.assign(job, { root: { pid: 4100, birth: '0000000000000001' }, resumed: true, entryStart: 0, entryEnd: 0,
      witness: { async wait() { waits++; if (mode === 'rejected-witness') throw original; return mode === 'nonzero-witness' ? 1 : 0; } } });
    if (mode === 'missing-root') delete job.root; if (mode === 'missing-witness') delete job.witness;
    if (mode === 'unresumed' || mode === 'failed-unresumed') job.resumed = false;
    if (mode === 'failed-unresumed') value.failScenario(new Error('TEST original resume refusal'));
    if (mode === 'physical' || mode === 'failed-unresumed') { await value.close(); assert.equal(job.handleAbsent, true); assert.equal(waits, 1); }
    else {
      await assert.rejects(value.close(), error => error instanceof AggregateError &&
        (mode === 'rejected-witness' ? error.errors.includes(original) : error.errors.some(item => item?.code === 'ERR_ASSERTION')));
      assert.equal(job.handleAbsent, false); assert.equal(waits, ['nonzero-witness', 'rejected-witness'].includes(mode) ? 1 : 0);
    }
    assert.equal(value.project()[0]!.jobs[0]!.cleanupEvidence, undefined);
  }
  const shutdown = await reservationCleanupFixture(t); await shutdown.finish(); const original = new Error('TEST original shutdown failure');
  shutdown.client.shutdown = () => Promise.reject(original);
  await assert.rejects(shutdown.close(), error => error instanceof AggregateError && error.errors.includes(original));
});

test('full original Process verifier accepts only authority-bound no-dispatch evidence without losing any jobs', async t => {
  const f = await reservationCleanupFixture(t); await f.finish();
  const evidence = reservationCleanupEvidence(f), sourceHead = 'a'.repeat(40);
  const physical = (capability: string) => ({ capability, root: { pid: 4100, birth: '0000000000000001' },
    resumed: true, stopped: true, drained: true, released: true, originalHandleAbsent: true,
    entryStart: 0, entryEnd: 0, threadEphemeral: [] });
  const reservation = { ...physical(f.capability), root: null, resumed: false, originalHandleAbsent: false,
    entryStart: null, entryEnd: null, cleanupEvidence: evidence };
  const makeProof = (provider: string) => {
    const source = { revision: 'TEST-B' }, cold = { currentB: true, retainedA: true, lookup: true,
      physicalReplayAllocations: 0, originalInputsReplayed: false, sourcePublishPendingAdmission: { admitted: 1, revoked: 1 },
      sdkPeerCheckpointRestored: provider === 'claude', originalNativeSessionRetained: true, source: { revision: 'TEST-A' } };
    return { kind: 'TEST_WINDOWS_EMULATED_SOURCE_PARITY', provider, sourceHead, platform: 'win32-x64', nodeVersion: 'v24.21.0',
      status: 'PASS', cleanup: true, realProviderExecuted: false, desktopQualified: false, releaseQualified: false,
      sourceScenarios: [{ provider, status: 'PASS', stage: 'complete', cleanup: true, realProviderExecuted: false,
        desktopQualified: false, releaseQualified: false, foreignScopeGrantRefusedBeforeAllocation: true,
        selections: { A: { revision: 'TEST-A' }, B: source }, management: { metadataRead: true, modelProbeCompleted: true,
          modelProbeInputs: 1, modelProbeReplayAllocated: false, metadataHostRetained: provider === 'opencode' },
        teams: [{ source: { revision: 'TEST-A' } }, { source }], cold,
        standalone: { supported: false, phase: 'completed', ephemeral: true, replayAllocated: false, source },
        epochs: [{ mainEpoch: f.mainEpoch, serviceOperations: 0, jobs: [physical('TEST-physical-A'), physical('TEST-physical-B')] as Record<string, unknown>[] },
          { mainEpoch: 'TEST-cold-Main', serviceOperations: 0, jobs: [physical('TEST-cold')] as Record<string, unknown>[] }] }] };
  };
  // Finite fixtures for every independent lane required by the merged whole-workflow verifier.
  // Only source Job evidence is varied below; no native target or provider is launched here.
  const emulatedProvider = (provider: string) => {
    const rootCount = provider === 'codex' ? 2 : 1;
    const roots = Array.from({ length: rootCount }, (_, index) => ({
      capability: `TEST-${provider}-capability-${index}`, providerGeneration: `TEST-provider-generation-${index}`,
      root: { pid: 5100 + index, birth: `TEST-birth-${index}` }, nativeInputs: index === 0 ? 1 : 0,
      counts: { allocate: 1, prepare: 1, resume: 1, stop: 1, release: 1 },
      order: ['allocate', 'prepare', 'resume', 'stop', 'release'],
    }));
    const previous = roots[0]!, successor = roots[1];
    const before = { bindingGeneration: 'TEST-binding-before', configGeneration: 1 };
    const after = { bindingGeneration: 'TEST-binding-after', configGeneration: 2 };
    const commandId = 'TEST-healthy-restart';
    const receipt = { commandId, sourceGeneration: before.bindingGeneration, current: true };
    return { provider, status: 'PASS', stage: 'complete', errors: [], nativeReady: true, inputCompleted: true,
      neighborSurvivedPrimary: true, providerSurvivedScopedStops: true, cleanup: true, registeredServices: 2, scopedStops: 2,
      roots, operationOrder: roots.flatMap(root => root.order.map(operation => ({ capability: root.capability, operation }))),
      counts: { allocate: rootCount, prepare: rootCount, resume: rootCount, release: rootCount, stop: rootCount,
        serviceCapture: 2, serviceStop: 2, serviceSettle: 2 },
      physical: { hostExited: true, mainCloseConfirmed: true, handleWaits: Array(rootCount + 2).fill(0) },
      ...(successor ? { healthyRestart: { status: 'PASS', stage: 'complete', commandId, before, after,
        sourceClosedBeforeAllocate: true, oldReleaseBeforeAllocate: true, oldRowsAbsent: true,
        retirementSourceOrder: 'closeRuntimeMember→retireOriginal→installSelected→startSelected',
        profileGenerationSource: 'executeMemberAction assigns the selected profile generation to config.generation',
        prepared: { ...receipt, stage: 'prepared', selectedGeneration: null },
        executed: { ...receipt, stage: 'selected', selectedGeneration: after.bindingGeneration,
          source: { availability: 'observed', generation: before.bindingGeneration, phase: 'closed', custody: 'released', attached: false },
          selected: { availability: 'observed', generation: after.bindingGeneration, phase: 'allocated', custody: 'owned', attached: true } },
        sourcePins: ['nativeEmulatedProviderGate.ts', 'transitionRuntimeMember.ts', 'executeMemberAction.ts', 'RetainedWindowsServices.ts']
          .map(path => ({ path: '/TEST/' + path, sha256: 'b'.repeat(64) })),
        staleCapture: { capability: successor.capability, capture: { providerCapability: previous.capability,
          providerGeneration: previous.providerGeneration, root: previous.root,
          registrar: { generation: before.bindingGeneration }, target: { pid: 6101 } },
          rejection: 'Original service custody unavailable', oldRootAbsent: true, newRootAlive: true, countsUnchanged: true },
        oldRows: [6101, 6102].map(pid => ({ pid, observation: 'absent', canTerminate: false })),
        successorInputs: 0, handleWaits: [0, 0, 0, 0],
      } } : {}),
    };
  };
  const emulatedOwnerLoss = (scenario: string, index: number) => {
    const afterEffect = index === 1, count = afterEffect ? 1 : 0, handles = afterEffect ? 3 : 1;
    const mainEpoch = `TEST-owner-loss-Main-${index}`, capability = `TEST-owner-loss-capability-${index}`;
    const providerGeneration = 'TEST-original-provider-generation', root = { pid: 7100, birth: 'TEST-original-root-birth' };
    const hosts = ['A', 'B'].map(epoch => ({ epoch, mainEpoch, hostIncarnation: `TEST-host-${epoch}`,
      helloHostIncarnation: `TEST-host-${epoch}`, profileDigest: 'c'.repeat(64), exited: true,
      shutdown: { childExit: 'confirmed', providerCustody: 'unresolved' } }));
    const input = { phase: 'consumed', intent: { inputId: 'TEST-delivery', deliveryId: 'TEST-delivery' },
      fingerprint: 'TEST-input-fingerprint', operationRef: 'TEST-original-operation' };
    const original = { binding: { generation: 'TEST-original-binding' }, profileId: 'TEST-original-profile',
      hostIncarnation: 'TEST-runtime-owner-A', openFingerprint: 'TEST-original-open',
      phase: afterEffect ? 'allocated' : 'opening', custody: afterEffect ? 'owned' : 'unknown', ...(afterEffect ? { input } : {}) };
    const retained = { ...original, phase: 'held', custody: 'unknown', nativeReady: false, inputs: count, interactions: 0,
      ...(afterEffect ? { input: { ...input, phase: 'unknown' } } : {}) };
    const registeredServices = afterEffect ? [7201, 7202].map(pid => ({ pid, processRef: `TEST-process-${pid}` })) : [];
    const commandReceipt = { phase: 'completed', effects: { deliveryId: input.intent.deliveryId } };
    return { scenario, status: 'PASS', stage: 'complete', cleanup: true, sourceHead, pinsUnchanged: true,
      realProviderExecuted: false, desktopQualified: false, releaseQualified: false,
      mainEpoch, capability, providerGeneration, root, hosts,
      budgets: { startupMs: 10000, requestMs: 15000, writeMs: 5000, profileShutdownMs: 1000, inputMs: 15000 },
      counts: { allocated: 1, prepared: 1, resumeRequests: 1, resumeCompleted: count, resumeForwarded: count,
        businessInputs: count, nativeTurnStarts: count, registeredRows: count,
        serviceCapture: 2 * count, serviceCaptureACKs: 2 * count, completedEffects: 2 * count,
        writeCompleted: count, writeForwarded: count },
      openIntents: { original: 1, identicalReplay: afterEffect ? 0 : 1, reconcile: 1, numericPidProbe: 1,
        commandLookup: count, processList: count },
      barrier: { reached: true, pendingBeforeCrash: true, originalAttachmentCurrent: true,
        originalHostExited: true, callbackSettled: true, crashMarkers: 1, terminalForwarded: false,
        attachment: { mainEpoch, hostIncarnation: hosts[0]!.hostIncarnation, profileDigest: hosts[0]!.profileDigest },
        operation: afterEffect ? 'read' : 'resume', ...(afterEffect ? { nativeWriteAcknowledged: true,
          stream: 'stdout', heldBytes: 1, originalMore: false, inputEntered: 100, inputCutoff: 15100, beforeLossObserved: 200,
          terminal: { method: 'turn/completed', threadId: 'TEST-thread', turnId: 'TEST-turn' } } : {}) },
      physical: { originalHandleAliveBeforeLoss: true, originalHandleAliveAfterLoss: true, originalHandleAliveAfterRefusals: true,
        mainCloseConfirmed: true, originalHandleAbsent: true, sentinelSurvived: true, handlesAliveBeforeLoss: handles,
        handlesAliveAfterLoss: handles, handlesAliveAfterRefusals: handles, handleWaits: Array(handles).fill(true) },
      negatives: { 'stale-resume': 'refused', 'stale-write': 'refused', 'successor-resume': 'refused', 'successor-write': 'refused',
        numericPid: { ok: false, code: 'invalid', outcome: 'rejected' } },
      states: { beforeLoss: original, retained, afterCleanup: retained,
        coldRead: { attached: false, nativeReady: false, custody: 'unknown' }, reconciled: { phase: 'held', custody: 'unknown' },
        replay: { phase: 'held', custody: 'unknown', inputs: [] } },
      allocationsAfterLoss: 0, nativeWritesAfterLoss: 0, errors: [], forwardedAtLoss: { write: count },
      nativeTurn: { threadId: 'TEST-thread', requestId: 1 }, nativeTurnReply: { turnId: 'TEST-turn', requestId: 1 },
      commandReceipt, commandLookup: commandReceipt, registeredServices,
      originalProcessRows: registeredServices.map(row => ({ ...row, observation: 'same-live', canTerminate: true })),
      captures: registeredServices.map(row => ({ mainEpoch, providerCapability: capability, providerGeneration, root,
        registrar: original.binding, target: { pid: row.pid } })),
      peerJournalRows: 0, openFailure: { code: 'transport-closed', outcome: 'unknown' },
    };
  };
  const workflow = readFileSync(new URL('../../../.github/workflows/host-process-acceptance.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const section = '      - name: Require completed original platform receipts and unchanged source';
  const command = "          node --input-type=module <<'NODE'\n", end = '\n          NODE\n';
  assert.equal(workflow.split(section).length, 2);
  const start = workflow.indexOf(command, workflow.indexOf(section)), stop = workflow.indexOf(end, start);
  assert.ok(start >= 0 && stop > start);
  let script = workflow.slice(start + command.length, stop).split('\n').map(line => line.replace(/^ {10}/, '')).join('\n');
  for (const declaration of ["import assert from 'node:assert/strict';", "import { readFileSync, writeFileSync } from 'node:fs';", "import { join } from 'node:path';"]) {
    assert.equal(script.split(declaration).length, 2); script = script.replace(declaration, '');
  }
  const ownerLossRows = () => ['completed-install-before-physical-resume', 'completed-effects-before-runtime-completion'].map(emulatedOwnerLoss);
  const run = (proof = makeProof('codex'), ownerLoss = ownerLossRows()) => {
    const files = new Map<string, string>(), writes: Record<string, unknown>[] = [];
    const put = (name: string, value: unknown) => files.set(join('process-acceptance-evidence', name), JSON.stringify(value));
    const controller = { gateController: 'drained', rootExitCode: 0, activeProcesses: 0 };
    for (const name of ['windows-node24.log', 'windows-electron.log']) files.set(join('process-acceptance-evidence', name),
      JSON.stringify({ gate: 'owned-process-native-scenarios-only', platform: 'win32', arch: 'x64',
        results: ['captured-provider-native-argv-env-cwd-and-stop', 'TEST-only-debug-service-prebirth-nested-job-feasibility',
          'TEST-only-direct-I386-root-startup-and-late-application-exceptions'] }) + '\n' + JSON.stringify(controller));
    put('windows-emulated-provider-receipt.json', { kind: 'TEST_WINDOWS_EMULATED_PROVIDER_PARITY', status: 'PASS', cleanup: true,
      sourceHead, platform: 'win32-x64', nodeVersion: 'v24.21.0', realProviderExecuted: false, desktopQualified: false, releaseQualified: false,
      wrappers: ['npm-node', 'generated-bun', 'opaque-cmd', 'positional-bat', 'npm-native'],
      providers: ['codex', 'opencode'].map(emulatedProvider),
      ownerLoss });
    put('windows-emulated-provider.log', controller);
    for (const provider of ['codex', 'claude', 'opencode']) {
      put('windows-source-' + provider + '-receipt.json', provider === 'codex' ? proof : makeProof(provider));
      put('windows-source-' + provider + '.log', controller);
    }
    runInNewContext('"use strict";\n' + script, { assert, Buffer, join,
      process: { platform: 'win32', arch: 'x64', version: 'v24.21.0', env: { HOST_PROCESS_SOURCE_HEAD: sourceHead, HOST_PROCESS_PLATFORM: 'win32-x64' } },
      readFileSync(path: string, encoding: string) { assert.equal(encoding, 'utf8'); assert.ok(files.has(path)); return files.get(path)!; },
      writeFileSync(path: string, value: string) { assert.equal(path, join('process-acceptance-evidence', 'scope.json')); writes.push(JSON.parse(value)); } });
    assert.equal(writes.length, 1); assert.equal(writes[0]!.status, 'PASS'); return writes[0]!;
  };
  assert.equal(run().status, 'PASS', 'the complete original all-physical verifier fixture is valid');
  const valid = makeProof('codex'); valid.sourceScenarios[0]!.epochs[0]!.jobs[1] = reservation;
  const accepted = run(valid); // Baseline 123e fails here at the original resumed false !== true assertion.
  const checked = accepted.native as { receipt?: { provider?: string; sourceScenarios: { epochs: { jobs: unknown[] }[] }[] } }[];
  const preserved = checked.find(item => item.receipt?.provider === 'codex')!.receipt!.sourceScenarios[0]!.epochs[0]!.jobs;
  assert.equal(preserved.length, 2); assert.deepEqual(preserved[1], reservation);
  const replace = (root: Record<string, unknown>, path: string[], value: unknown, remove = false) => {
    let parent = root; for (const key of path.slice(0, -1)) parent = parent[key] as Record<string, unknown>;
    if (remove) delete parent[path.at(-1)!]; else parent[path.at(-1)!] = value;
  };
  const ownerMutations: [string[], unknown][] = [
    [['states', 'retained', 'hostIncarnation'], 'TEST-other-runtime-owner'],
    [['states', 'afterCleanup', 'hostIncarnation'], 'TEST-other-runtime-owner'],
    [['hosts', '0', 'helloHostIncarnation'], 'TEST-other-transport-owner'],
    [['hosts', '1', 'helloHostIncarnation'], 'TEST-other-transport-owner'],
    [['barrier', 'attachment', 'hostIncarnation'], 'TEST-other-transport-owner'],
    [['barrier', 'attachment', 'mainEpoch'], 'TEST-other-Main'],
    [['barrier', 'attachment', 'profileDigest'], 'd'.repeat(64)],
  ];
  for (const index of [0, 1]) {
    for (const [path, value] of ownerMutations) {
      const ownerLoss = JSON.parse(JSON.stringify(ownerLossRows())) as ReturnType<typeof ownerLossRows>;
      replace(ownerLoss[index]!, path, value);
      assert.throws(() => run(undefined, ownerLoss), { code: 'ERR_ASSERTION' }, 'owner loss ' + index + ' ' + path.join('.'));
    }
    const missing = ownerLossRows();
    for (const state of ['beforeLoss', 'retained', 'afterCleanup'])
      replace(missing[index]!, ['states', state, 'hostIncarnation'], '');
    assert.throws(() => run(undefined, missing), { code: 'ERR_ASSERTION' }, 'empty original Runtime owner');
  }
  const coincident = ownerLossRows();
  for (const row of coincident) for (const state of ['beforeLoss', 'retained', 'afterCleanup'])
    replace(row, ['states', state, 'hostIncarnation'], row.hosts[0]!.hostIncarnation);
  assert.equal(run(undefined, coincident).status, 'PASS', 'separate identity domains do not require unequal UUIDs');
  const mutations: [string[], unknown, boolean?][] = [
    [['cleanupEvidence'], null], [['cleanupEvidence'], null, true], [['cleanupEvidence', 'kind'], 'unknown'],
    [['cleanupEvidence', 'extra'], true], [['cleanupEvidence', 'mainEpoch'], 'TEST-other-Main'],
    [['cleanupEvidence', 'allocatedOwner', 'teamIncarnation'], 'a'.repeat(129)], [['cleanupEvidence', 'allocatedOwner', 'processGeneration'], 'not-a-uuid'],
    [['cleanupEvidence', 'stop', 'receipt', 'owner', 'runId'], 'TEST-foreign-receipt-owner'], [['cleanupEvidence', 'stop', 'receipt', 'attemptId'], 'TEST-foreign-receipt-attempt'],
    [['cleanupEvidence', 'stop', 'receiptRef'], 'TEST non-reference'], [['cleanupEvidence', 'stop', 'state'], 'unknown'],
    [['cleanupEvidence', 'allocatedOwner', 'runId'], 'a'.repeat(4097)],
    [['cleanupEvidence', 'capability'], 'TEST-other-capability'], [['cleanupEvidence', 'allocatedOwner', 'runId'], 'TEST-other-owner'],
    [['cleanupEvidence', 'stop', 'attemptRef'], 'TEST-other-attempt'], [['cleanupEvidence', 'stop', 'receiptRef'], 'TEST-other-ref'],
    [['cleanupEvidence', 'stop', 'receipt'], null, true], [['cleanupEvidence', 'stop', 'receipt', 'coverage'], 'job-membership'],
    [['cleanupEvidence', 'stop', 'receipt', 'rootExited'], true], [['cleanupEvidence', 'stop', 'receipt', 'proofDigest'], 'not-a-digest'],
    [['cleanupEvidence', 'drain', 'state'], 'incomplete'], [['cleanupEvidence', 'drain', 'afterStopReceiptRef'], 'TEST-other-ref'],
    [['cleanupEvidence', 'release', 'state'], 'unknown'], [['cleanupEvidence', 'release', 'receiptRef'], 'TEST-other-ref'],
    [['cleanupEvidence', 'observedCalls', 'allocate', 'returned'], 0], [['cleanupEvidence', 'observedCalls', 'prepare', 'calls'], 1],
    [['cleanupEvidence', 'observedCalls', 'resume', 'calls'], 1], [['cleanupEvidence', 'observedCalls', 'prepare'], null, true],
    [['cleanupEvidence', 'witnessCaptured'], true], [['root'], physical('TEST-root').root], [['entryStart'], 0], [['entryEnd'], 0],
    [['resumed'], true], [['originalHandleAbsent'], true], [['stopped'], false], [['drained'], false], [['released'], false],
  ];
  for (const [path, value, remove] of mutations) {
    const proof = JSON.parse(JSON.stringify(valid)) as ReturnType<typeof makeProof>;
    replace(proof.sourceScenarios[0]!.epochs[0]!.jobs[1]!, path, value, remove);
    assert.throws(() => run(proof), { code: 'ERR_ASSERTION' }, path.join('.'));
  }
  const maximum = JSON.parse(JSON.stringify(valid)) as ReturnType<typeof makeProof>, wide = 'a'.repeat(128);
  maximum.sourceScenarios[0]!.epochs[0]!.mainEpoch = wide;
  const maxRow = maximum.sourceScenarios[0]!.epochs[0]!.jobs[1]!; maxRow.capability = wide;
  for (const path of [['mainEpoch'], ['capability'], ['stop', 'attemptRef'], ['stop', 'receiptRef'], ['stop', 'receipt', 'attemptId'],
    ['drain', 'afterStopReceiptRef'], ['release', 'receiptRef']]) replace(maxRow, ['cleanupEvidence', ...path], wide);
  for (const prefix of [['allocatedOwner'], ['stop', 'receipt', 'owner']])
    for (const key of ['teamIncarnation', 'runId', 'laneId']) replace(maxRow, ['cleanupEvidence', ...prefix, key], wide);
  assert.equal(Buffer.byteLength(JSON.stringify(maxRow.cleanupEvidence)), 2471); assert.equal(run(maximum).status, 'PASS');
  for (const field of ['resumed', 'stopped', 'drained', 'released', 'originalHandleAbsent']) {
    const proof = makeProof('codex'); delete proof.sourceScenarios[0]!.epochs[0]!.jobs[0]![field];
    assert.throws(() => run(proof), { code: 'ERR_ASSERTION' }, 'ordinary physical ' + field);
  }
  for (const field of ['source', 'standalone']) {
    const unknown = JSON.parse(JSON.stringify(valid)) as ReturnType<typeof makeProof>;
    if (field === 'source') unknown.sourceScenarios[0]!.status = 'INCOMPLETE'; else unknown.sourceScenarios[0]!.standalone.phase = 'running';
    assert.throws(() => run(unknown), { code: 'ERR_ASSERTION' }, 'cleanup never promotes the original ' + field + ' failure');
  }
});


test('original exit projection is preserved beside a bounded source-bound Codex await ledger', () => {
  const source = readFileSync(new URL('../../../tools/owned-process-broker/nativeEmulatedSourceProfile.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const start = 'const projectionLedger = ${JSON.stringify(runtimeProjectionLedger)};\n';
  const end = 'await import(${JSON.stringify(pathToFileURL(cli).href)});';
  assert.equal(source.split(start).length, 2); assert.equal(source.split(end).length, 2);
  const program = source.slice(source.indexOf(start) + start.length, source.indexOf(end));
  const phaseName = 'agent-teams.legacy-host.codex-readiness', viewName = 'agent-teams.legacy-host.runtime-projection';
  const nullRecord = (fields: Record<string, unknown>) => Object.assign(Object.create(null) as Record<string, unknown>, fields);
  const event = (overrides: Record<string, unknown> = {}) => nullRecord({ schemaVersion: 1, bindingDigest: 'a'.repeat(64),
    sourceId: 'b'.repeat(64), sourceRevision: 'c'.repeat(64), sequence: 1, invocation: 1,
    operation: 'readiness', phase: 'before-await', result: null, ...overrides });
  const view = (digest = 'd'.repeat(64)) => nullRecord({ viewDigest: digest, bindingMatches: true,
    recordReady: false, providerReady: null, ownerCurrent: null, nativeReady: false });
  const create = (fault: 'none' | 'write' | 'serialize' | 'subscribe' = 'none') => {
    const subscribers = new Map<string, ((value: unknown) => void)[]>(), exits: (() => void)[] = [], writes = new Map<string, string>();
    const calls: string[] = [];
    runInNewContext(program, { assert, Buffer, projectionLedger: 'TEST-projection',
      JSON: { parse: JSON.parse, stringify(value: unknown) {
        if (fault === 'serialize' && value && typeof value === 'object' && Object.hasOwn(value, 'schemaVersion'))
          throw new Error('PRIVATE-serialization');
        return JSON.stringify(value);
      } },
      channel(name: string) {
        assert.ok(name === phaseName || name === viewName);
        return { subscribe(callback: (value: unknown) => void) {
          calls.push(name);
          if (fault === 'subscribe' && name === phaseName) throw new Error('PRIVATE-subscription');
          subscribers.set(name, [...(subscribers.get(name) ?? []), callback]);
        } };
      },
      process: { once(name: string, callback: () => void) { assert.equal(name, 'exit'); exits.push(callback); } },
      writeFileSync(path: string, raw: string, options: unknown) {
        assert.ok(path === 'TEST-projection' || path === 'TEST-projection.codex-readiness');
        assert.equal(JSON.stringify(options), '{"mode":384,"flag":"wx"}');
        if (fault === 'write' && path.endsWith('.codex-readiness')) throw new Error('PRIVATE-write');
        assert.equal(writes.has(path), false, 'one exit write per ledger'); writes.set(path, raw);
      } });
    return { calls, writes, exits,
      emit(name: string, value: unknown) { for (const callback of subscribers.get(name) ?? []) assert.doesNotThrow(() => callback(value)); },
      finish() { for (const callback of exits) assert.doesNotThrow(callback); },
    };
  };
  const baseline = create(); baseline.emit(viewName, view());
  assert.equal(baseline.writes.size, 0); baseline.finish();
  const originalRaw = baseline.writes.get('TEST-projection'); assert.ok(originalRaw);
  assert.ok(Buffer.byteLength(originalRaw) <= 512);
  assert.deepEqual(JSON.parse(originalRaw), { status: 'observed', rows: [['d'.repeat(64), true, false, null, null, false]] });
  assert.ok(baseline.writes.has('TEST-projection.codex-readiness'),
    'the original successful exit must also retain the separate Codex boundary ledger');
  assert.equal(baseline.exits.length, 2); assert.equal(baseline.calls.filter(name => name === phaseName).length, 1);
  assert.equal(baseline.calls.filter(name => name === viewName).length, 2);
  const decode = (f: ReturnType<typeof create>) => JSON.parse(f.writes.get('TEST-projection.codex-readiness')!) as Record<string, unknown>;
  assert.deepEqual(decode(baseline), { schemaVersion: 1, status: 'observed', contexts: [], events: [], views: [['d'.repeat(64), 0]] });
  const unknown = { schemaVersion: 1, status: 'unknown', reason: 'invalid-overflow-or-observer-failure' };
  const run = (values: unknown[], views = [view()]) => {
    const f = create(); for (const value of values) f.emit(phaseName, value);
    for (const value of views) f.emit(viewName, value);
    f.finish(); assert.ok(Buffer.byteLength(f.writes.get('TEST-projection.codex-readiness')!) <= 8192);
    assert.doesNotMatch(f.writes.get('TEST-projection.codex-readiness')!, /PRIVATE-|TEST-/); return f;
  };
  const valid = [event({ operation: 'open' }), event({ sequence: 2, invocation: 2, operation: 'catalog' }),
    event({ sequence: 3, invocation: 2, operation: 'catalog', phase: 'after-await' }),
    event({ sequence: 4, invocation: 2, operation: 'catalog', phase: 'returned', result: true }),
    event({ sequence: 5, operation: 'open', phase: 'after-await' }),
    event({ sequence: 6, invocation: 3 }), event({ sequence: 7, invocation: 3, phase: 'after-await' }),
    event({ sequence: 8, invocation: 3, phase: 'returned', result: false })];
  const good = run(valid), ledger = decode(good);
  assert.deepEqual(ledger, { schemaVersion: 1, status: 'observed',
    contexts: [['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)]],
    events: valid.map(row => [0, row.sequence, row.invocation, row.operation, row.phase, row.result]),
    views: [['d'.repeat(64), 8]] });
  const timing = (ordinal: number) => [ordinal * 100, ordinal, ordinal * 20, 20, ordinal, ordinal * 10, 10, ordinal, 0, 0];
  const timed = valid.map((row, index) => event({ ...row, schemaVersion: 2, timing: timing(index + 1) }));
  const timedLedger = decode(run(timed));
  assert.deepEqual(timedLedger, { ...ledger, schemaVersion: 2,
    events: timed.map(row => [0, row.sequence, row.invocation, row.operation, row.phase, row.result, row.timing]) });
  const repeated = create(); repeated.emit(phaseName, valid[0]); repeated.emit(viewName, view());
  for (const row of valid.slice(1)) repeated.emit(phaseName, row);
  repeated.emit(viewName, view()); repeated.finish(); assert.deepEqual(decode(repeated), ledger);
  for (const phases of [['before-await', 'threw'], ['before-await', 'after-await', 'threw']])
    assert.equal(decode(run(phases.map((phase, index) => event({ sequence: index + 1, phase })))).status, 'observed');
  let getterCalls = 0;
  const getter = Object.defineProperty(event(), 'result', { get() { getterCalls++; throw new Error('PRIVATE-getter'); } });
  const symbol = event(); Object.defineProperty(symbol, Symbol('PRIVATE-symbol'), { value: true });
  const invalid = [null, [], event({ extra: 'PRIVATE-extra' }), event({ sequence: 2 }), event({ invocation: 2 }),
    event({ result: false }), event({ operation: 'foreign' }), event({ phase: 'after-await' }), event({ sourceId: 'bad' }), getter, symbol,
    new Proxy(Object.create(null) as Record<string, unknown>, { ownKeys() { throw new Error('PRIVATE-reflection'); } }),
    nullRecord({ schemaVersion: 1, bindingDigest: 'a'.repeat(64), sourceId: 'b'.repeat(64), sourceRevision: 'c'.repeat(64), limit: true })];
  for (const value of invalid) assert.deepEqual(decode(run([value, ...valid])), unknown);
  assert.equal(getterCalls, 0);
  const timingGetter = Object.defineProperty(timing(1), '0', { get() { getterCalls++; return 0; } });
  const timingSymbol = timing(1); Object.defineProperty(timingSymbol, Symbol('PRIVATE-timing'), { value: true });
  const invalidTimings: unknown[] = [null, [], timing(1).slice(1), timingGetter, timingSymbol,
    [-1, ...timing(1).slice(1)], [1.5, ...timing(1).slice(1)], [1000000, ...timing(1).slice(1)],
    [100, 4097, 20, 20, 1, 10, 10, 1, 0, 0], [100, 0, 20, 20, 1, 10, 10, 1, 0, 0],
    [100, 1, 10, 20, 1, 10, 10, 1, 0, 0], [NaN, ...timing(1).slice(1)]];
  for (const value of invalidTimings)
    assert.deepEqual(decode(run([event({ schemaVersion: 2, timing: value })])), unknown);
  assert.deepEqual(decode(run([event({ timing: timing(1) })])), unknown);
  assert.deepEqual(decode(run([event({ schemaVersion: 2 })])), unknown);
  for (const changed of [[99, ...timing(2).slice(1)], [200, ...timing(1).slice(1, 2), 40, 20, 2, 20, 10, 2, 0, 0],
    [200, 2, 10, 10, 2, 20, 10, 2, 0, 0]])
    assert.deepEqual(decode(run([timed[0], event({ ...timed[1], timing: changed })])), unknown);
  assert.deepEqual(decode(run([timed[0], valid[1]])), unknown);
  assert.equal(getterCalls, 0, 'malformed timing accessors are never evaluated');
  for (const values of [[valid[0], valid[0]], [valid[0], event({ sequence: 3, phase: 'after-await' })],
    [valid[0], event({ sequence: 2, operation: 'catalog', phase: 'after-await' })],
    [...valid, event({ sequence: 9, invocation: 3, phase: 'returned', result: false })]])
    assert.deepEqual(decode(run(values)), unknown);
  const accessorView = Object.defineProperty(view(), 'recordReady', { get() { getterCalls++; return false; } });
  for (const value of [accessorView, nullRecord({ ...view(), extra: true }), nullRecord({ ...view(), providerReady: true }),
    nullRecord({ ...view(), nativeReady: true })]) {
    const f = create(); f.emit(viewName, value); f.finish(); assert.deepEqual(decode(f), unknown);
  }
  assert.equal(getterCalls, 0);
  const wide: Record<string, unknown>[] = [];
  for (const digit of 'abcd') for (let invocation = 1; invocation <= 8; invocation++)
    for (const [offset, phase] of ['before-await', 'after-await'].entries())
      wide.push(event({ bindingDigest: digit.repeat(64), sourceId: 'b'.repeat(64), sourceRevision: 'c'.repeat(64),
        sequence: (invocation - 1) * 2 + offset + 1, invocation, operation: 'open', phase }));
  const atLimit = run(wide, [...'def0'].map(digit => view(digit.repeat(64))));
  assert.equal((decode(atLimit).contexts as unknown[]).length, 4); assert.equal((decode(atLimit).events as unknown[]).length, 64);
  assert.equal((decode(atLimit).views as unknown[]).length, 4);
  assert.deepEqual(decode(run([...wide, event({ sequence: 17, invocation: 9, operation: 'open' })])), unknown);
  assert.deepEqual(decode(run([...'abcde'].map(digit => event({ bindingDigest: digit.repeat(64) })))), unknown);
  assert.deepEqual(decode(run(valid, [...'def01'].map(digit => view(digit.repeat(64))))), unknown);
  const sixteen = Array.from({ length: 16 }, (_, index) => event({ sequence: index + 1, invocation: index + 1, operation: 'open' }));
  assert.equal(decode(run(sixteen)).status, 'observed');
  assert.deepEqual(decode(run([...sixteen, event({ sequence: 17, invocation: 17, operation: 'open' })])), unknown);
  // Independent primitive widths conservatively bound every valid history; this is not a claimed executable sequence.
  const width = { schemaVersion: 1, status: 'observed',
    contexts: Array.from({ length: 4 }, () => ['f'.repeat(64), 'f'.repeat(64), 'f'.repeat(64)]),
    events: Array.from({ length: 64 }, () => [3, 64, 16, 'readiness', 'before-await', false]),
    views: Array.from({ length: 4 }, () => ['f'.repeat(64), 64]) };
  assert.equal(Buffer.byteLength(JSON.stringify(width)), 3925); assert.ok(Buffer.byteLength(JSON.stringify(width)) < 8192);
  const widestTiming = [999999, 4096, 999999, 999999, 4096, 999999, 999999, 4096, 999999, 999999];
  const timedWidth = { ...width, schemaVersion: 2, events: width.events.map(row => [...row, widestTiming]) };
  assert.equal(Buffer.byteLength(JSON.stringify(timedWidth)), 8149);
  const timedAtLimit = decode(run(wide.map(row => event({ ...row, schemaVersion: 2, timing: widestTiming })),
    [...'def0'].map(digit => view(digit.repeat(64)))));
  assert.equal(timedAtLimit.status, 'observed', 'valid maximum-width timing stays within the original byte cap');
  assert.equal((timedAtLimit.events as unknown[]).length, 64);
  for (const fault of ['write', 'serialize', 'subscribe'] as const) {
    const f = create(fault); f.emit(viewName, view()); f.finish();
    assert.equal(f.writes.get('TEST-projection'), originalRaw, 'failed new diagnostics preserve the original writer');
    const raw = f.writes.get('TEST-projection.codex-readiness');
    if (raw !== undefined) assert.deepEqual(JSON.parse(raw), unknown);
  }

  // Only reached after the old-source semantic failure above. Execute the actual new export, never a copied validator.
  const readerSource = readFileSync(new URL('../../../tools/owned-process-broker/nativeEmulatedSourceReadiness.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const exportStart = 'export function readEmulatedCodexReadinessObservation(';
  assert.equal(readerSource.split(exportStart).length, 2);
  let readerProgram = readerSource.slice(readerSource.indexOf(exportStart));
  for (const [before, after] of [[exportStart, 'function readEmulatedCodexReadinessObservation('],
    ['options: Record<string, unknown>', 'options'], ['value: unknown', 'value']] as const) {
    assert.equal(readerProgram.split(before).length, 2); readerProgram = readerProgram.replace(before, after);
  }
  const root = mkdtempSync(join(tmpdir(), 'TEST-codex-phase-reader-')), path = join(root, 'projection.codex-readiness');
  let serializationFails = false;
  let stats = 0, reads = 0, ioFault: 'none' | 'stat' | 'read' | 'symlink' | 'oversize' = 'none';
  const namespace = runInNewContext(readerProgram + '\n({ readEmulatedCodexReadinessObservation });', { assert, Buffer, Object, Array,
    JSON: { parse: JSON.parse, stringify(value: unknown) { if (serializationFails) throw new Error('PRIVATE-serialization'); return JSON.stringify(value); } },
    lstatSync(file: string) {
      stats++; assert.equal(file, path);
      if (ioFault === 'stat') throw new Error('PRIVATE-stat');
      if (ioFault === 'symlink' || ioFault === 'oversize')
        return { isFile: () => true, isSymbolicLink: () => ioFault === 'symlink', size: ioFault === 'oversize' ? 8193 : 1 };
      return lstatSync(file);
    },
    readFileSync(file: string, encoding: 'utf8') {
      reads++; assert.equal(file, path); assert.equal(encoding, 'utf8');
      if (ioFault === 'read') throw new Error('PRIVATE-read');
      return readFileSync(file, encoding);
    },
  }) as { readEmulatedCodexReadinessObservation(options: Record<string, unknown>): unknown };
  const base = () => ({ provider: 'codex', ledgerPath: path, epochs: [{ mainEpoch: 'TEST-main', projectionHostExit: 'confirmed' }],
    runtimeProjection: { status: 'observed', atomicWithFailure: false, ...view() }, lastRuntimeViewDigest: 'd'.repeat(64),
    lastLaunchReadiness: { launchId: 'TEST-launch', source: { sourceId: 'b'.repeat(64), revision: 'c'.repeat(64) },
      lastRuntimeRead: { viewDigest: 'd'.repeat(64) } },
    diagnosticLaunches: [{ launchId: 'TEST-launch', source: { sourceId: 'b'.repeat(64), revision: 'c'.repeat(64) },
      bindingDigests: ['a'.repeat(64)] }] });
  const refused = { status: 'unknown', reason: 'missing-invalid-overflow-conflicting-or-unjoined' };
  const read = (options: Record<string, unknown>, raw = JSON.stringify(ledger)) => {
    stats = 0; reads = 0; writeFileSync(path, raw);
    const result = namespace.readEmulatedCodexReadinessObservation(options);
    const copied = JSON.parse(JSON.stringify(result)) as Record<string, unknown>;
    assert.ok(Buffer.byteLength(JSON.stringify(copied)) <= 8192); assert.doesNotMatch(JSON.stringify(copied), /PRIVATE-|stack|argv|token/);
    return copied;
  };
  try {
    const accepted = read(base());
    assert.equal(stats, 1); assert.equal(reads, 1);
    assert.deepEqual(accepted, { schemaVersion: 1, status: 'observed', atomicWithFailure: false,
      samplePoint: 'last-original-projection-with-matching-view-digest',
      source: { sourceId: 'b'.repeat(64), revision: 'c'.repeat(64) }, bindingDigest: 'a'.repeat(64), viewDigest: 'd'.repeat(64),
      mainEpoch: 'TEST-main', launchId: 'TEST-launch', observedEventCount: 8,
      events: valid.map(row => [row.sequence, row.invocation, row.operation, row.phase, row.result]) });
    const timedAccepted = read(base(), JSON.stringify(timedLedger));
    assert.deepEqual(timedAccepted, { ...accepted, schemaVersion: 2, timing: {
      samplePoint: 'last-original-codex-phase-event', sequence: 8, elapsedDeciMs: timed.map(row => (row.timing as number[])[0]),
      isCurrent: timing(8).slice(1, 4), canAllocate: timing(8).slice(4, 7), mcpSourceCurrent: timing(8).slice(7, 10) } });
    const timedBefore = { ...timedLedger, views: [['d'.repeat(64), 1]] };
    assert.deepEqual(read(base(), JSON.stringify(timedBefore)).timing, {
      samplePoint: 'last-original-codex-phase-event', sequence: 1, elapsedDeciMs: [100],
      isCurrent: timing(1).slice(1, 4), canAllocate: timing(1).slice(4, 7), mcpSourceCurrent: timing(1).slice(7, 10) });
    const timedZero = read(base(), JSON.stringify({ ...timedLedger, views: [['d'.repeat(64), 0]] }));
    assert.deepEqual(timedZero.events, []); assert.equal(Object.hasOwn(timedZero, 'timing'), false);
    const before = { ...ledger, views: [['d'.repeat(64), 1]] };
    assert.deepEqual(read(base(), JSON.stringify(before)).events, [[1, 1, 'open', 'before-await', null]]);
    const zero = { ...ledger, views: [['d'.repeat(64), 0]] };
    assert.deepEqual(read(base(), JSON.stringify(zero)).events, [], 'zero observed callbacks does not invent a pending native call');
    const invalidInputs = [
      { ...base(), provider: 'opencode' }, { ...base(), epochs: [] }, { ...base(), epochs: [...base().epochs, ...base().epochs] },
      { ...base(), epochs: [{ mainEpoch: 'TEST-main', projectionHostExit: 'unknown' }] },
      { ...base(), epochs: [{ mainEpoch: 'TEST-main' }] }, { ...base(), runtimeProjection: { status: 'unknown' } },
      { ...base(), runtimeProjection: { ...base().runtimeProjection, bindingMatches: false } },
      { ...base(), lastRuntimeViewDigest: 'e'.repeat(64) }, { ...base(), lastLaunchReadiness: {} },
      { ...base(), runtimeProjection: { ...base().runtimeProjection, viewDigest: 'e'.repeat(64) } },
      { ...base(), runtimeProjection: { ...base().runtimeProjection, nativeReady: true } },
      { ...base(), diagnosticLaunches: [] }, { ...base(), diagnosticLaunches: [...base().diagnosticLaunches, ...base().diagnosticLaunches] },
      { ...base(), diagnosticLaunches: [{ ...base().diagnosticLaunches[0], launchId: 'FOREIGN' }] },
      { ...base(), diagnosticLaunches: [{ ...base().diagnosticLaunches[0], source: { sourceId: 'f'.repeat(64), revision: 'c'.repeat(64) } }] },
      { ...base(), epochs: [{ mainEpoch: '', projectionHostExit: 'confirmed' }] },
      { ...base(), lastLaunchReadiness: { ...base().lastLaunchReadiness, launchId: 'x'.repeat(257) } },
    ];
    for (const input of invalidInputs) {
      assert.deepEqual(read(input), refused); assert.equal(stats, 0, 'ineligible inputs must not touch the new file'); assert.equal(reads, 0);
    }
    for (const fault of ['stat', 'read', 'symlink', 'oversize'] as const) {
      ioFault = fault; assert.deepEqual(read(base()), refused); assert.equal(stats, 1); assert.equal(reads, fault === 'read' ? 1 : 0);
    }
    ioFault = 'none';
    const badLedgers = [null, [], { ...ledger, extra: true }, { ...ledger, status: 'unknown' },
      { ...ledger, contexts: [] }, { ...ledger, contexts: [...(ledger.contexts as unknown[]), ...(ledger.contexts as unknown[])] },
      { ...ledger, contexts: [['f'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)]] },
      { ...ledger, contexts: [['a'.repeat(64), 'f'.repeat(64), 'c'.repeat(64)]] },
      { ...ledger, contexts: [['a'.repeat(64), 'b'.repeat(64), 'f'.repeat(64)]] },
      { ...ledger, views: [['e'.repeat(64), 8]] }, { ...ledger, views: [['d'.repeat(64), 9]] },
      { ...ledger, views: [['d'.repeat(64), 8], ['d'.repeat(64), 8]] },
      { ...ledger, events: [[0, 2, 1, 'readiness', 'before-await', null]] },
      { ...ledger, events: [[0, 1, 1, 'readiness', 'returned', true]] },
      { ...ledger, events: [[4, 1, 1, 'readiness', 'before-await', null]] },
      { ...ledger, events: [[0, 1, 17, 'readiness', 'before-await', null]] },
      { ...ledger, events: [[0, 1, 1, 'readiness', 'before-await', false]] },
      { ...ledger, contexts: Array.from({ length: 5 }, (_, index) => [String(index).repeat(64), 'b'.repeat(64), 'c'.repeat(64)]) }];
    for (const invalid of badLedgers) assert.deepEqual(read(base(), JSON.stringify(invalid)), refused);
    for (const value of invalidTimings.filter(value => value !== timingGetter && value !== timingSymbol)) {
      const invalid: Record<string, unknown> = { ...timedLedger, events: [[0, 1, 1, 'open', 'before-await', null, value]], views: [['d'.repeat(64), 1]] };
      assert.deepEqual(read(base(), JSON.stringify(invalid)), refused);
    }
    for (const invalid of [{ ...timedLedger, schemaVersion: 1 }, { ...ledger, schemaVersion: 2 },
      { ...timedLedger, events: [[0, 1, 1, 'open', 'before-await', null, timing(1)],
        [0, 2, 2, 'catalog', 'before-await', null, [99, ...timing(2).slice(1)]]], views: [['d'.repeat(64), 2]] },
      { ...timedLedger, events: [[0, 1, 1, 'open', 'before-await', null, timing(1)],
        [0, 2, 2, 'catalog', 'before-await', null]], views: [['d'.repeat(64), 2]] }])
      assert.deepEqual(read(base(), JSON.stringify(invalid)), refused);
    assert.deepEqual(read(base(), '{'), refused); assert.deepEqual(read(base(), ' '.repeat(8193)), refused);
    rmSync(path); stats = 0; reads = 0;
    assert.deepEqual(JSON.parse(JSON.stringify(namespace.readEmulatedCodexReadinessObservation(base()))), refused);
    assert.equal(stats, 1); assert.equal(reads, 0);
    const foreign = ['f'.repeat(64), 'e'.repeat(64), '0'.repeat(64)];
    const mixed = { ...ledger, contexts: [foreign, ...(ledger.contexts as unknown[])], views: [['d'.repeat(64), 2]],
      events: [[0, 1, 1, 'catalog', 'before-await', null], ...valid.map(row => [1, row.sequence, row.invocation, row.operation, row.phase, row.result])] };
    const selected = read(base(), JSON.stringify(mixed)); assert.equal(selected.observedEventCount, 2);
    assert.deepEqual(selected.events, [[1, 1, 'open', 'before-await', null]], 'cut off by original global ordinal before filtering the selected source');
    serializationFails = true; assert.deepEqual(read(base()), refused); serializationFails = false;
    const widest = base(); widest.epochs[0]!.mainEpoch = '\u0001'.repeat(256);
    widest.lastLaunchReadiness.launchId = '\u0001'.repeat(256); widest.diagnosticLaunches[0]!.launchId = widest.lastLaunchReadiness.launchId;
    assert.equal(read(widest).status, 'observed'); assert.ok(Buffer.byteLength(JSON.stringify(read(widest))) <= 8192);
    const widestTimed = { ...timedLedger, events: Array.from({ length: 16 }, (_, index) =>
      ['before-await', 'after-await', 'returned'].map((phase, offset) => [0, index * 3 + offset + 1,
        index + 1, 'readiness', phase, phase === 'returned' ? false : null, widestTiming])).flat(), views: [['d'.repeat(64), 48]] };
    assert.equal(read(widest, JSON.stringify(widestTimed)).status, 'observed');
    const resultWidth = { ...accepted, schemaVersion: 2, mainEpoch: '\u0001'.repeat(256), launchId: '\u0001'.repeat(256),
      observedEventCount: 64, events: width.events.map(row => row.slice(1)), timing: {
        samplePoint: 'last-original-codex-phase-event', sequence: 64, elapsedDeciMs: Array.from({ length: 64 }, () => 999999),
        isCurrent: widestTiming.slice(1, 4), canAllocate: widestTiming.slice(4, 7), mcpSourceCurrent: widestTiming.slice(7, 10) } };
    assert.equal(Buffer.byteLength(JSON.stringify(resultWidth)), 6869);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

async function sourceReadinessDeadlineFixture(input: {
  now: number; handoffPause?: number; deadline?: number; readCosts?: number[]; ready?: boolean[]; throwRead?: Error;
  wallNow?: number; wallDeadline?: number; wallHandoffPause?: number; wallReadCosts?: number[];
}) {
  const { stripTypeScriptTypes } = await import('node:module');
  const source = readFileSync(new URL('../../../tools/owned-process-broker/nativeEmulatedSourceScenario.ts', import.meta.url), 'utf8').replace(/\r\n/gu, '\n');
  const launchSource = readFileSync(new URL('../../../tools/owned-process-broker/nativeEmulatedProfile.ts', import.meta.url), 'utf8').replace(/\r\n/gu, '\n');
  const helper = readFileSync(new URL('../../../tools/owned-process-broker/nativeEmulatedSourceReadiness.ts', import.meta.url), 'utf8').replace(/\r\n/gu, '\n');
  const begin = 'export async function pollEmulatedSource(', end = 'export const emulatedSourceOpenCodeRequestTimeoutMs';
  for (const marker of [begin, end]) assert.equal(helper.split(marker).length, 2);
  assert.equal(source.split('pollEmulatedSource as poll').length, 2);
  assert.match(source, /import \{[^}]*\bpollEmulatedSource as poll\b[^}]*\} from '\.\/nativeEmulatedSourceReadiness';/u);
  const callBegin = '      await poll(';
  const callEnd = "\n    } finally {\n      if (provider === 'codex') readiness.elapsedMs =";
  for (const marker of [callBegin, callEnd]) assert.equal(launchSource.split(marker).length, 2);
  const pollSource = stripTypeScriptTypes(helper.slice(helper.indexOf(begin), helper.indexOf(end)).replace(/^export /u, ''));
  const callerSource = stripTypeScriptTypes(launchSource.slice(launchSource.indexOf(callBegin), launchSource.indexOf(callEnd)));
  type Poll = (check: () => Promise<boolean>, message: string, budget?: number, deadline?: number, wallDeadline?: number) => Promise<void>;
  let now = input.now, wallNow = input.wallNow ?? input.now, reads = 0;
  const advance = (milliseconds: number, wallMilliseconds = milliseconds) => { now += milliseconds; wallNow += wallMilliseconds; };
  const delays: number[] = [], argumentsSeen: [number | undefined, number | undefined, number | undefined][] = [];
  const performance = { now: () => now };
  const actualPoll = runInNewContext(`(()=>{${pollSource}\nreturn pollEmulatedSource;})()`, {
    assert, performance, Date: { now: () => wallNow },
    delay: async (milliseconds: number) => { assert.equal(milliseconds, 25); delays.push(milliseconds); advance(milliseconds); },
  }) as Poll;
  const readiness: Record<string, unknown> = { readCount: 0, elapsedMs: 0, lastRuntimeRead: null };
  const run = Function('environment', `'use strict';
    const {poll,epoch,team,action,runtimeDigest,readiness,readinessStarted,performance,memberReadinessDeadline,observation}=environment;
    let view={},lastRuntimeViewDigest;
    const options={get lastRuntimeViewDigest(){return lastRuntimeViewDigest;},set lastRuntimeViewDigest(value){lastRuntimeViewDigest=value;}};
    return (async()=>{${callerSource}})();`) as (environment: Record<string, unknown>) => Promise<void>;
  return {
    run: () => run({ team: 0, action: 'A', runtimeDigest, readiness, readinessStarted: input.now,
      performance, memberReadinessDeadline: input.deadline,
      observation: input.wallDeadline === undefined ? undefined : { attemptDeadlineMs: input.wallDeadline },
      poll: (check: () => Promise<boolean>, message: string, budget?: number, deadline?: number, wallDeadline?: number) => {
        assert.equal(message, 'Original source Team readiness'); argumentsSeen.push([budget, deadline, wallDeadline]);
        advance(input.handoffPause ?? 0, input.wallHandoffPause ?? input.handoffPause ?? 0);
        return actualPoll(check, message, budget, deadline, wallDeadline);
      }, epoch: { rpc: async (team: number, method: string, command: string, payload: unknown, deadline?: number) => {
        assert.equal(team, 0); assert.equal(method, 'runtime.read'); assert.equal(command, 'TEST-ready-A');
        assert.equal(JSON.stringify(payload), '{"memberId":"alice-id"}');
        assert.equal(deadline, input.deadline, 'Runtime read receives the original monotonic cutoff');
        const index = reads++; advance(input.readCosts?.[index] ?? 0, input.wallReadCosts?.[index] ?? input.readCosts?.[index] ?? 0);
        if (input.throwRead) throw input.throwRead;
        return { memberId: 'alice-id', generation: 'TEST-original', phase: 'allocated', sealed: false,
          custody: 'owned', nativeReady: input.ready?.[index] ?? true, attached: true };
      } },
    }),
    actualPoll, readiness, argumentsSeen, delays, source, performance,
    advance, counts: () => ({ now, reads }), wallNow: () => wallNow,
  };
}

test('source Codex readiness refuses an expired absolute deadline before its first read after the poll handoff', async () => {
  const f = await sourceReadinessDeadlineFixture({ now: 89_990, handoffPause: 20, deadline: 90_000 });
  await assert.rejects(f.run(), /Original source Team readiness/);
  assert.deepEqual(f.counts(), { now: 90_010, reads: 0 });
  assert.deepEqual(f.delays, []); assert.deepEqual(f.readiness, { readCount: 0, elapsedMs: 0, lastRuntimeRead: null });
  assert.deepEqual(f.argumentsSeen, [[undefined, 90_000, undefined]], 'the caller passes the original absolute deadline, not a resampled duration');
});

test('source Codex readiness refuses a ready result delivered after its original deadline despite a handoff pause', async () => {
  const f = await sourceReadinessDeadlineFixture({ now: 89_900, handoffPause: 50, deadline: 90_000, readCosts: [60] });
  await assert.rejects(f.run(), /Original source Team readiness/);
  assert.deepEqual(f.counts(), { now: 90_010, reads: 1 }); assert.deepEqual(f.delays, []);
  assert.equal(f.readiness.readCount, 1); assert.equal(f.readiness.elapsedMs, 110);
  assert.equal((f.readiness.lastRuntimeRead as Record<string, unknown>).nativeReady, true);
  assert.deepEqual(f.argumentsSeen, [[undefined, 90_000, undefined]]);
});

test('source readiness keeps its timely success, other original budgets, 25ms cadence and exact read errors', async () => {
  const timely = await sourceReadinessDeadlineFixture({ now: 89_900, handoffPause: 25, deadline: 90_000, readCosts: [50] });
  await timely.run(); assert.deepEqual(timely.counts(), { now: 89_975, reads: 1 });
  assert.deepEqual(timely.delays, []); assert.equal(timely.readiness.readCount, 1);
  const original = await sourceReadinessDeadlineFixture({ now: 0, handoffPause: 20_000, readCosts: [14_999] });
  await original.run(); assert.deepEqual(original.counts(), { now: 34_999, reads: 1 });
  assert.deepEqual(original.argumentsSeen, [[undefined, undefined, undefined]], 'non-Codex still starts its original default 15s poll on entry');
  const boundary = await sourceReadinessDeadlineFixture({ now: 0, handoffPause: 20_000, readCosts: [15_000] });
  await assert.rejects(boundary.run(), /Original source Team readiness/);
  assert.deepEqual(boundary.counts(), { now: 35_000, reads: 1 }); assert.deepEqual(boundary.delays, []);
  const cadence = await sourceReadinessDeadlineFixture({ now: 0, ready: [false, true] });
  await cadence.run(); assert.deepEqual(cadence.delays, [25]); assert.deepEqual(cadence.counts(), { now: 25, reads: 2 });
  assert.equal(cadence.readiness.readCount, 2);
  const explicit = await sourceReadinessDeadlineFixture({ now: 0 });
  await explicit.actualPoll(async () => { explicit.advance(29_999); return true; }, 'TEST original explicit budget', 30_000);
  assert.deepEqual(explicit.counts(), { now: 29_999, reads: 0 }); assert.deepEqual(explicit.delays, []);
  const explicitLate = await sourceReadinessDeadlineFixture({ now: 0 });
  await assert.rejects(explicitLate.actualPoll(async () => { explicitLate.advance(30_000); return true; },
    'TEST original explicit budget', 30_000), /TEST original explicit budget/);
  const failure = new Error('TEST original Runtime read failed'), refused = await sourceReadinessDeadlineFixture({ now: 0, throwRead: failure });
  await assert.rejects(refused.run(), error => error === failure);
  assert.deepEqual(refused.counts(), { now: 0, reads: 1 }); assert.deepEqual(refused.delays, []);
  assert.equal(refused.readiness.readCount, 0);
});

test('source Codex readiness refuses original wall expiry before its first read despite remaining monotonic time', async () => {
  const f = await sourceReadinessDeadlineFixture({ now: 0, deadline: 90_000, wallNow: 100_000,
    wallDeadline: 100_010, wallHandoffPause: 10 });
  await assert.rejects(f.run(), /Original source Team readiness/);
  assert.deepEqual(f.counts(), { now: 0, reads: 0 }); assert.equal(f.wallNow(), 100_010);
  assert.deepEqual(f.delays, []); assert.equal(f.readiness.readCount, 0);
  assert.deepEqual(f.argumentsSeen, [[undefined, 90_000, 100_010]]);
  const timely = await sourceReadinessDeadlineFixture({ now: 500, deadline: 90_000, wallNow: 100_000,
    wallDeadline: 100_010, handoffPause: 1, wallHandoffPause: 9 });
  await timely.run(); assert.deepEqual(timely.counts(), { now: 501, reads: 1 });
  assert.equal(timely.wallNow(), 100_009); assert.deepEqual(timely.delays, []);
});

test('source Codex readiness refuses a ready result at the original wall cutoff with monotonic time remaining', async () => {
  const f = await sourceReadinessDeadlineFixture({ now: 100, deadline: 90_000, wallNow: 100_000,
    wallDeadline: 100_010, readCosts: [1], wallReadCosts: [10] });
  await assert.rejects(f.run(), /Original source Team readiness/);
  assert.deepEqual(f.counts(), { now: 101, reads: 1 }); assert.equal(f.wallNow(), 100_010);
  assert.equal(f.readiness.readCount, 1); assert.equal(f.readiness.elapsedMs, 1);
  assert.equal((f.readiness.lastRuntimeRead as Record<string, unknown>).nativeReady, true);
  assert.deepEqual(f.delays, []); assert.deepEqual(f.argumentsSeen, [[undefined, 90_000, 100_010]]);
});

async function sourceStandaloneDeadlineFixture(input: {
  now?: number; provider?: 'codex' | 'claude'; ackMs?: number; handoffPause?: number; readCost?: number;
  changeSourceOnRead?: boolean; invalidCapture?: 'input' | 'source' | 'member' | 'scope' | 'recipe';
  cleanup?: 'confirmed' | 'unresolved'; exitCode?: number; throwRead?: Error;
  selectedTimeoutMs?: number; captureCosts?: number[]; recipeCostMs?: number; resultValidationCostMs?: number; neverTerminal?: boolean;
}) {
  const clock = await sourceReadinessDeadlineFixture({ now: input.now ?? 0 });
  const { stripTypeScriptTypes } = await import('node:module');
  const begin = '      const before = first.jobs.length;';
  const end = '\n      const jobs = first.jobs.slice(before);';
  for (const marker of [begin, end]) assert.equal(clock.source.split(marker).length, 2);
  const body = stripTypeScriptTypes(clock.source.slice(clock.source.indexOf(begin), clock.source.indexOf(end)));
  const provider = input.provider ?? 'codex', scope = { projectId: 'TEST-project', contextId: 'TEST-context' };
  const source = { sourceId: 'a'.repeat(64), revision: 'b'.repeat(64) };
  const recipe = { limits: { timeoutMs: input.selectedTimeoutMs ?? 90_000 } }, runtime = { members: ['TEST original recipe'] };
  const scheduled = { runId: 'TEST-source-standalone-B', scheduleId: 'TEST-source-schedule-B',
    expectedRosterRevision: 'TEST-original-roster', config: { cwd: '/TEST/workspace', prompt: 'TEST prompt',
      providerId: provider === 'codex' ? 'codex' : 'anthropic', model: 'TEST-original-model', skipPermissions: true } };
  const capture = { schemaVersion: 1, input: structuredClone(scheduled), source: structuredClone(source),
    memberId: 'alice-id', teamScope: runtimeDigest(scope), recipeDigest: runtimeDigest(recipe),
    authorityRevision: 1, workspaceIdentity: 'c'.repeat(64), capturedAt: '2026-11-15T00:00:00.000Z' };
  if (input.invalidCapture === 'input') capture.input.config.model = 'TEST-other-model';
  if (input.invalidCapture === 'source') capture.source.revision = 'd'.repeat(64);
  if (input.invalidCapture === 'member') capture.memberId = 'TEST-other-member';
  if (input.invalidCapture === 'scope') capture.teamScope = 'd'.repeat(64);
  if (input.invalidCapture === 'recipe') capture.recipeDigest = 'd'.repeat(64);
  const trace: string[] = [], captureTimes: number[] = [], argumentsSeen: [number | undefined, number | undefined][] = [];
  const evidence: Record<string, unknown> = {}, output: string[] = [];
  let starts = 0, reads = 0;
  class OriginalStore {
    constructor(root: string, teamName: string) {
      assert.equal(root, '/TEST/original-owner'); assert.equal(teamName, 'TEST Team B');
    }
  }
  const run = Function('environment', `'use strict';
    const {first,performance,readScheduledRunCapture,TeamOwnerStore,fixture,scheduled,assert,sourceRef,b,
      provider,runtimeDigest,resolveRuntimeRecipe,evidence,poll,console,object,text}=environment;
    return (async()=>{${body}\nreturn {completed,capture};})();`) as (environment: Record<string, unknown>) => Promise<unknown>;
  return {
    run: () => run({ performance: clock.performance, provider, runtimeDigest, scheduled, evidence, assert,
      b: { source }, sourceRef: (value: typeof source) => ({ ...value }),
      fixture: { profile: { owner: { storageRoot: '/TEST/original-owner' }, runtime,
        teams: [null, { binding: { teamId: 'TEST-Team-B', teamName: 'TEST Team B' }, scope }] } },
      TeamOwnerStore: OriginalStore, readScheduledRunCapture: (store: OriginalStore, runId: string) => {
        assert.ok(store instanceof OriginalStore); assert.equal(runId, scheduled.runId);
        trace.push('capture'); captureTimes.push(clock.counts().now);
        clock.advance(input.captureCosts?.[captureTimes.length - 1] ?? 0); return structuredClone(capture);
      }, resolveRuntimeRecipe: (selected: unknown, teamId: string, memberId: string, providerId: string) => {
        assert.equal(selected, runtime); assert.equal(teamId, 'TEST-Team-B');
        assert.equal(memberId, 'alice-id'); assert.equal(providerId, 'codex');
        trace.push('recipe'); clock.advance(input.recipeCostMs ?? 0); return structuredClone(recipe);
      }, poll: (check: () => Promise<boolean>, message: string, budget?: number, deadline?: number) => {
        assert.equal(message, 'Original standalone completion'); argumentsSeen.push([budget, deadline]);
        clock.advance(input.handoffPause ?? 0); return clock.actualPoll(check, message, budget, deadline);
      }, first: { jobs: [], rpc: async (team: number, method: string, command: string, payload: unknown) => {
        assert.equal(team, 1);
        if (method === 'schedule.run.start') {
          assert.equal(command, scheduled.runId); assert.deepEqual(payload, scheduled);
          trace.push('start'); starts++; clock.advance(input.ackMs ?? 0); return { phase: 'running' };
        }
        assert.equal(method, 'schedule.run.read'); assert.equal(command, 'TEST-schedule-read');
        assert.deepEqual(payload, { runId: scheduled.runId, scheduleId: scheduled.scheduleId });
        trace.push('read'); reads++; clock.advance(input.readCost ?? 0);
        if (input.throwRead) throw input.throwRead;
        if (input.changeSourceOnRead) capture.source.revision = 'd'.repeat(64);
        if (input.neverTerminal) return { phase: 'running', cleanup: 'unresolved' };
        return { phase: 'completed', cleanup: input.cleanup ?? 'confirmed',
          result: { exitCode: input.exitCode ?? 0, stdout: provider === 'codex' ? 'OK' : 'TEST standalone complete' } };
      } }, console: { log: (value: string) => { output.push(value); } },
      object: (value: unknown) => value, text: (value: unknown) => { clock.advance(input.resultValidationCostMs ?? 0); return value; },
    }),
    trace, captureTimes, argumentsSeen, evidence, output, delays: clock.delays,
    counts: () => ({ now: clock.counts().now, starts, reads }),
  };
}

test('source standalone refuses expiry during the poll handoff after its captured recipe ceiling', async () => {
  const f = await sourceStandaloneDeadlineFixture({ ackMs: 100, handoffPause: 90_020 });
  await assert.rejects(f.run(), /Original standalone completion/);
  assert.deepEqual(f.counts(), { now: 90_120, starts: 1, reads: 0 });
  assert.deepEqual(f.delays, []); assert.deepEqual(f.trace, ['start', 'capture', 'recipe']);
  assert.deepEqual(f.argumentsSeen, [[undefined, 90_100]]);
  assert.equal((f.evidence.lastStandaloneCompletion as Record<string, unknown>).readCount, 0);
});

test('source standalone refuses a completed result delivered after its original post-ACK absolute deadline', async () => {
  const f = await sourceStandaloneDeadlineFixture({ ackMs: 100, handoffPause: 89_950, readCost: 60 });
  await assert.rejects(f.run(), /Original standalone completion/);
  assert.deepEqual(f.counts(), { now: 90_110, starts: 1, reads: 1 }); assert.deepEqual(f.delays, []);
  assert.deepEqual(f.argumentsSeen, [[undefined, 90_100]]);
  const completion = f.evidence.lastStandaloneCompletion as Record<string, unknown>;
  assert.equal(completion.readCount, 1); assert.equal(completion.elapsedMs, 90_010);
  assert.equal((completion.lastRunRead as Record<string, unknown>).phase, 'completed');
});

test('source standalone accepts one clean occurrence after 15s within its captured ceiling and records the policy', async () => {
  const f = await sourceStandaloneDeadlineFixture({ ackMs: 250, handoffPause: 16_000, readCost: 500, captureCosts: [0, 25] });
  await f.run(); assert.deepEqual(f.counts(), { now: 16_775, starts: 1, reads: 1 });
  assert.deepEqual(f.trace, ['start', 'capture', 'recipe', 'read', 'capture']); assert.deepEqual(f.delays, []);
  assert.deepEqual(f.argumentsSeen, [[undefined, 90_250]]);
  const completion = f.evidence.lastStandaloneCompletion as Record<string, unknown>;
  assert.deepEqual(completion.observation, { policy: 'captured-recipe-ceiling-v1', anchor: 'post-start-ack',
    ceilingMs: 90_000, startedAtMs: 250, deadlineMs: 90_250 });
  assert.ok(Buffer.byteLength(JSON.stringify(completion.observation)) <= 256);
  assert.deepEqual((JSON.parse(f.output[0]!) as Record<string, unknown>).observation, completion.observation);
  assert.deepEqual(completion.lastRunRead, { phase: 'completed', cleanup: 'confirmed', exitCode: 0 });
});

test('source standalone spends early source checks and handoff inside a smaller selected ceiling', async () => {
  const timely = await sourceStandaloneDeadlineFixture({ selectedTimeoutMs: 200, ackMs: 100,
    captureCosts: [25, 24], handoffPause: 50, readCost: 50 });
  await timely.run(); assert.deepEqual(timely.counts(), { now: 249, starts: 1, reads: 1 });
  assert.deepEqual(timely.argumentsSeen, [[undefined, 300]]);
  const expired = await sourceStandaloneDeadlineFixture({ selectedTimeoutMs: 200, ackMs: 100, handoffPause: 200 });
  await assert.rejects(expired.run(), /Original standalone completion/);
  assert.deepEqual(expired.counts(), { now: 300, starts: 1, reads: 0 }); assert.deepEqual(expired.delays, []);
  const checks = await sourceStandaloneDeadlineFixture({ selectedTimeoutMs: 200, ackMs: 100,
    captureCosts: [150], recipeCostMs: 50 });
  await assert.rejects(checks.run(), /Original standalone completion/);
  assert.deepEqual(checks.counts(), { now: 300, starts: 1, reads: 0 });
  assert.deepEqual(checks.trace, ['start', 'capture', 'recipe']); assert.deepEqual(checks.argumentsSeen, [[undefined, 300]]);
});

test('source standalone rejects expiry before and during its original final fresh capture despite a timely clean result', async () => {
  const before = await sourceStandaloneDeadlineFixture({ selectedTimeoutMs: 100, readCost: 90, resultValidationCostMs: 10 });
  await assert.rejects(before.run(), /Original standalone completion/);
  assert.deepEqual(before.counts(), { now: 100, starts: 1, reads: 1 }); assert.deepEqual(before.delays, []);
  assert.deepEqual(before.captureTimes, [0]); assert.deepEqual(before.trace, ['start', 'capture', 'recipe', 'read']);
  const f = await sourceStandaloneDeadlineFixture({ selectedTimeoutMs: 100, captureCosts: [10, 10], readCost: 80 });
  await assert.rejects(f.run(), /Original standalone completion/);
  assert.deepEqual(f.counts(), { now: 100, starts: 1, reads: 1 }); assert.deepEqual(f.delays, []);
  assert.deepEqual(f.captureTimes, [0, 90]); assert.deepEqual(f.trace, ['start', 'capture', 'recipe', 'read', 'capture']);
  assert.deepEqual((f.evidence.lastStandaloneCompletion as Record<string, unknown>).lastRunRead,
    { phase: 'completed', cleanup: 'confirmed', exitCode: 0 });
});

test('source standalone never renews its selected ceiling for a running occurrence', async () => {
  const f = await sourceStandaloneDeadlineFixture({ selectedTimeoutMs: 100, ackMs: 50, readCost: 20, neverTerminal: true });
  await assert.rejects(f.run(), /Original standalone completion/);
  assert.deepEqual(f.counts(), { now: 160, starts: 1, reads: 3 }); assert.deepEqual(f.delays, [25, 25]);
  assert.deepEqual(f.argumentsSeen, [[undefined, 150]]); assert.deepEqual(f.captureTimes, [50]);
  assert.deepEqual((f.evidence.lastStandaloneCompletion as Record<string, unknown>).lastRunRead,
    { phase: 'running', cleanup: 'unresolved' });
});

for (const provider of ['codex', 'claude'] as const)
test(`source ${provider} standalone preserves the original fresh capture check after successful completion`, async () => {
  const f = await sourceStandaloneDeadlineFixture({ provider, readCost: 1, changeSourceOnRead: true });
  await assert.rejects(f.run(), { code: 'ERR_ASSERTION' });
  assert.deepEqual(f.counts(), { now: 1, starts: 1, reads: 1 });
  assert.deepEqual(f.trace, provider === 'codex'
    ? ['start', 'capture', 'recipe', 'read', 'capture'] : ['start', 'read', 'capture']);
  assert.deepEqual(f.captureTimes, provider === 'codex' ? [0, 1] : [1]);
  assert.deepEqual(f.delays, []);
});

test('source standalone keeps captured authority, original relative defaults, cleanup refusals and exact read errors', async () => {
  const timely = await sourceStandaloneDeadlineFixture({ ackMs: 100, handoffPause: 25, readCost: 50 });
  await timely.run(); assert.deepEqual(timely.counts(), { now: 175, starts: 1, reads: 1 });
  const original = await sourceStandaloneDeadlineFixture({ provider: 'claude', ackMs: 20_000, handoffPause: 20_000, readCost: 14_999 });
  await original.run(); assert.deepEqual(original.counts(), { now: 54_999, starts: 1, reads: 1 });
  const boundary = await sourceStandaloneDeadlineFixture({ provider: 'claude', ackMs: 20_000, handoffPause: 20_000, readCost: 15_000 });
  await assert.rejects(boundary.run(), /Original standalone completion/);
  assert.deepEqual(boundary.counts(), { now: 55_000, starts: 1, reads: 1 });
  for (const invalidCapture of ['input', 'source', 'member', 'scope', 'recipe'] as const) {
    const f = await sourceStandaloneDeadlineFixture({ invalidCapture });
    await assert.rejects(f.run(), { code: 'ERR_ASSERTION' });
    assert.deepEqual(f.counts(), { now: 0, starts: 1, reads: 0 }); assert.deepEqual(f.delays, []);
  }
  for (const invalidResult of [{ cleanup: 'unresolved' as const }, { exitCode: 1 }]) {
    const f = await sourceStandaloneDeadlineFixture(invalidResult);
    await assert.rejects(f.run(), { code: 'ERR_ASSERTION' });
    assert.deepEqual(f.counts(), { now: 0, starts: 1, reads: 1 }); assert.deepEqual(f.delays, []);
  }
  const failure = new Error('TEST original standalone read failed');
  const refused = await sourceStandaloneDeadlineFixture({ throwRead: failure });
  await assert.rejects(refused.run(), error => error === failure);
  assert.deepEqual(refused.counts(), { now: 0, starts: 1, reads: 1 }); assert.deepEqual(refused.delays, []);
});

test('source failure stdout preserves original refusal and emits only bounded captured readiness afterward', () => {
  const source = readFileSync(new URL('../../../tools/owned-process-broker/nativeEmulatedSourceDiagnostics.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const scenario = readFileSync(new URL('../../../tools/owned-process-broker/nativeEmulatedSourceScenario.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const begin = "  if (options.failure)\n    try {\n      const diagnostic = JSON.stringify({\n        kind: 'TEST_SOURCE_FIRST_REFUSAL',";
  assert.equal(source.split(begin).length, 2);
  assert.equal(source.split('export function observeEmulatedSourceFailure(').length, 2);
  const start = source.indexOf(begin), stop = source.lastIndexOf('\n}');
  const cleanup = 'await epoch.close();', observe = '    observeEmulatedSourceFailure({';
  assert.equal(scenario.split(cleanup).length, 2); assert.equal(scenario.split(observe).length, 2);
  assert.ok(scenario.indexOf(observe) > scenario.indexOf(cleanup));
  assert.ok(scenario.indexOf(observe) < scenario.indexOf('  if (failure) throw failure;'));
  assert.ok(stop > start);
  const program = 'const options = { get failure() { return failure; } };\n' + source.slice(start, stop) + '\nif (failure) throw failure;';
  const original = new Error('PRIVATE-original-failure');
  const refusal = Object.freeze({ status: 'unknown', reason: 'empty' });
  const projection = Object.freeze({ status: 'observed', atomicWithFailure: false,
    viewDigest: 'a'.repeat(64), bindingMatches: true, recordReady: false,
    providerReady: null, ownerCurrent: null, nativeReady: false });
  const codex = Object.freeze({ schemaVersion: 1, status: 'observed', atomicWithFailure: false,
    samplePoint: 'last-original-projection-with-matching-view-digest',
    source: Object.freeze({ sourceId: 'b'.repeat(64), revision: 'c'.repeat(64) }),
    bindingDigest: 'd'.repeat(64), viewDigest: projection.viewDigest,
    mainEpoch: 'TEST-prior-main', launchId: 'TEST-prior-Team-B', observedEventCount: 1,
    events: Object.freeze([Object.freeze([1, 1, 'open', 'before-await', null])]) });
  const exercise = (evidence: Record<string, unknown>, failure: Error | null = original, failWrite = 0) => {
    const lines: string[] = []; let writes = 0;
    const run = () => runInNewContext(program, { evidence, failure, provider: 'codex', Buffer,
      console: { log(line: string) {
        writes++;
        if (writes === failWrite) throw new Error('PRIVATE-sink-failure');
        lines.push(line);
      } } });
    if (failure) assert.throws(run, error => error === failure);
    else assert.doesNotThrow(run);
    return { lines, writes };
  };
  const evidence = Object.freeze({ stage: 'B-standalone', firstRefusal: refusal,
    runtimeProjection: projection, codexReadinessObservation: codex });
  const observed = exercise(evidence);
  assert.equal(observed.writes, 2);
  assert.equal(observed.lines[0], JSON.stringify({ kind: 'TEST_SOURCE_FIRST_REFUSAL', provider: 'codex', diagnostic: refusal }));
  assert.deepEqual(JSON.parse(observed.lines[1]!), { kind: 'TEST_SOURCE_READINESS_OBSERVATIONS', provider: 'codex',
    runtimeProjection: projection, codexReadinessObservation: codex });
  assert.equal(evidence.runtimeProjection, projection); assert.equal(evidence.codexReadinessObservation, codex);
  assert.equal(JSON.parse(observed.lines[1]!).codexReadinessObservation.launchId, 'TEST-prior-Team-B');
  assert.equal(JSON.parse(observed.lines[1]!).codexReadinessObservation.atomicWithFailure, false,
    'an earlier Team-B view is not restamped as current standalone readiness');
  assert.doesNotMatch(observed.lines.join('\n'), /PRIVATE-|argv|environment|operationRef/);
  const missing = exercise({ firstRefusal: refusal });
  assert.deepEqual(JSON.parse(missing.lines[1]!), { kind: 'TEST_SOURCE_READINESS_OBSERVATIONS', provider: 'codex',
    runtimeProjection: null, codexReadinessObservation: null });
  let reads = 0;
  const success = exercise(new Proxy({}, { get() { reads++; throw new Error('PRIVATE-success-read'); } }), null);
  assert.equal(success.writes, 0); assert.equal(success.lines.length, 0); assert.equal(reads, 0);
  const emptyFrame = JSON.stringify({ kind: 'TEST_SOURCE_READINESS_OBSERVATIONS', provider: 'codex',
    runtimeProjection: '', codexReadinessObservation: null });
  const padding = 'a'.repeat(16384 - Buffer.byteLength(emptyFrame));
  const boundary = exercise({ firstRefusal: refusal, runtimeProjection: padding });
  assert.equal(boundary.writes, 2); assert.equal(Buffer.byteLength(boundary.lines[1]!), 16384);
  const overflow = exercise({ firstRefusal: refusal, runtimeProjection: padding.slice(0, -1) + 'é' });
  assert.equal(overflow.writes, 1); assert.equal(overflow.lines[0], observed.lines[0]);
  const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
  const serialization = exercise({ firstRefusal: refusal, runtimeProjection: cyclic });
  assert.equal(serialization.writes, 1); assert.equal(serialization.lines[0], observed.lines[0]);
  const firstSerialization = exercise({ firstRefusal: cyclic, runtimeProjection: projection, codexReadinessObservation: codex });
  assert.equal(firstSerialization.writes, 1); assert.equal(firstSerialization.lines[0], observed.lines[1]);
  const unavailable = exercise(Object.defineProperty({ firstRefusal: refusal }, 'runtimeProjection', {
    get() { throw new Error('PRIVATE-observation-unavailable'); },
  }));
  assert.equal(unavailable.writes, 1); assert.equal(unavailable.lines[0], observed.lines[0]);
  const firstSink = exercise(evidence, original, 1);
  assert.equal(firstSink.writes, 2); assert.deepEqual(firstSink.lines, [observed.lines[1]]);
  const secondSink = exercise(evidence, original, 2);
  assert.equal(secondSink.writes, 2); assert.deepEqual(secondSink.lines, [observed.lines[0]]);
});

test('session history retains two separately started captured launches and original inputs through cold composition restart', async t => {
  const settleLaunch = observeLaunchPreparations(t);
  const f = await fixture(t, { independentProviders: true, changeProfile(value) {
    value.teams[0]!.members = value.teams[0]!.members.slice(0, 1);
    value.teams[0]!.members[0]!.role = 'lead';
  } });
  const before = await f.rpc('team.roster.read', {}) as { value: TeamRosterConfiguration };
  const roster = await f.rpc('team.roster.replace', { expectedRevision: before.value.revision, members: [],
    savedSettings: { cwd: f.root, providerId: 'anthropic', model: 'TEST-session-history-model',
      effort: 'medium', fastMode: 'off', skipPermissions: false, limitContext: true,
      prompt: 'TEST original session input' } }, { commandId: 'TEST-history-roster' }) as { ok: boolean };
  assert.equal(roster.ok, true, JSON.stringify(roster));
  const launched: { launchId: string; startedAt: number; response: string; tokens: number }[] = [];
  for (let index = 0; index < 2; index++) {
    const captured = await f.rpc('team.launch.capture', { rosterCommandId: 'TEST-history-roster' },
      { commandId: 'TEST-history-capture-' + index }) as {
        ok: boolean; value: { launch: { launchId: string; rosterRevision: string } } };
    assert.equal(captured.ok, true, JSON.stringify(captured));
    const launch = captured.value.launch;
    assert.equal((await f.rpc('team.launch.start', { launchId: launch.launchId, rosterRevision: launch.rosterRevision },
      { commandId: 'TEST-history-start-' + index }) as
      { ok: boolean }).ok, true);
    await settleLaunch();
    await eventually(() => f.opens() === index + 1 && f.session().submits.length === 1,
      'the separately captured original prompt must reach the controlled provider');
    const session = f.session(), context = f.contexts.at(-1)!;
    const input = session.submits[0]!;
    const source = { sessionRef: session.sessionRef, inputId: input.inputId, operationRef: input.operationRef };
    const response = index === 0 ? 'TEST first retained response 🙂\n'.repeat(12000) : 'TEST second response';
    const tokens = 17 + index;
    session.emit({ ...source, kind: 'text', messageRef: 'TEST-history-response-' + index,
      block: 0, phase: 'complete', text: response });
    session.emit({ ...source, kind: 'usage', inputTokens: tokens, outputTokens: 9 + index });
    session.finish(0);
    await eventually(() => new FileRuntimeStore(f.root).fenced(context.endpoint.binding,
      tx => tx.get()?.inputs[0]?.phase === 'terminal'), 'the original response and terminal must be durable');
    const summary = await f.rpc('team.launch.read', { launchId: launch.launchId }) as {
      value: { startedAtMs: number | null } };
    assert.equal(typeof summary.value.startedAtMs, 'number');
    launched.push({ launchId: launch.launchId, startedAt: summary.value.startedAtMs!, response, tokens });
    const stopped = await f.rpc('runtime.stop', { memberId: 'alice-id',
      expectedGeneration: context.endpoint.binding.generation }) as { ok: boolean };
    assert.equal(stopped.ok, true, JSON.stringify(stopped));
  }
  assert.notEqual(launched[0]!.launchId, launched[1]!.launchId);
  type History = { sessions: { id: string; startedAt: number; generations: number;
    clock: string; window: { start: number; end: number | null } | null }[] };
  type Page = { sessionId: string; nextCursor: string | null;
    messages: { text: string; observedAt: string | null; phase?: string }[];
    log: { events: { data: { kind: string; inputTokens?: number } }[] } | null };
  const read = async <T,>(query: Record<string, unknown>): Promise<T> => {
    const result = await f.rpc('team.activity.logs.read', query) as { ok: boolean; value: T };
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.ok(Buffer.byteLength(JSON.stringify(result.value)) <= 256 * 1024);
    return result.value;
  };
  const initial = await read<History>({ scope: 'sessions' });
  assert.equal(initial.sessions.length, 2, 'the never-opened configured recipe is not a session');
  assert.deepEqual(initial.sessions.map(row => row.startedAt).sort((a, b) => a - b),
    launched.map(row => row.startedAt).sort((a, b) => a - b));
  assert.ok(initial.sessions.every(row => row.generations === 1 && row.clock === 'qualified'));
  const sortedStarts = launched.map(row => row.startedAt).sort((a, b) => a - b);
  assert.deepEqual([...initial.sessions].sort((a, b) => a.startedAt - b.startedAt).map(row => row.window),
    [{ start: sortedStarts[0], end: sortedStarts[1] }, { start: sortedStarts[1], end: null }]);
  const firstId = initial.sessions.find(row => row.startedAt === launched[0]!.startedAt)!.id;
  const oldPage = await read<Page>({ scope: 'session', sessionId: firstId, stream: 'conversation' });
  assert.ok(oldPage.nextCursor, 'original text over 256 KiB has a real continuation');
  const opens = f.opens(), submissions = f.sessions.map(session => session.submits.length);
  await f.restart();
  const cold = await read<History>({ scope: 'sessions' });
  assert.deepEqual(cold, initial, 'cold composition reconstructs both original launches from disk');
  assert.deepEqual(await f.rpc('team.activity.logs.read', {
    scope: 'session', sessionId: firstId, stream: 'conversation', cursor: oldPage.nextCursor,
  }), { ok: false, code: 'hold', outcome: 'unknown' }, 'a cold owner rejects its prior volatile cursor');
  for (const launch of launched) {
    const sessionId = cold.sessions.find(row => row.startedAt === launch.startedAt)!.id;
    assert.match(sessionId, /^host-session-[a-f0-9]{64}$/u);
    const inputs = await read<Page>({ scope: 'session', sessionId, stream: 'inputs' });
    assert.equal(inputs.messages.map(row => row.text).join(''), 'TEST original session input');
    assert.ok(inputs.messages.every(row => row.observedAt === null && row.phase === 'terminal'));
    const activity = await read<Page>({ scope: 'session', sessionId, stream: 'activity' });
    assert.ok(activity.log!.events.some(event => event.data.kind === 'usage' && event.data.inputTokens === launch.tokens));
    let cursor: string | undefined, text = '', pages = 0;
    do {
      const page = await read<Page>({ scope: 'session', sessionId, stream: 'conversation',
        ...(cursor ? { cursor } : {}) });
      text += page.messages.map(row => row.text).join('');
      assert.ok(page.messages.every(row => row.observedAt !== null));
      cursor = page.nextCursor ?? undefined;
      assert.ok(++pages < 32);
    } while (cursor);
    assert.equal(text, launch.response, 'all original response parts remain available after cold restore');
  }
  assert.equal(f.opens(), opens, 'history reads never allocate a provider');
  assert.deepEqual(f.sessions.map(session => session.submits.length), submissions,
    'history reads never replay or synthesize inputs');
});


test('P1 Host uses captured input bytes for Unicode through selected configuration and an authorized rekey', async t => {
  const settleLaunch = observeLaunchPreparations(t);
  const f = await fixture(t, { independentProviders: true,
    changeProfile(value) { value.runtime!.members[0]!.limits.inputBytes = 8 * 1024 * 1024; } });
  const store = new FileRuntimeStore(f.root);
  await prepareInitialLaunch(f);
  const read = await f.rpc('team.launch.read', {}) as { value: { launchId: string; rosterRevision: string } };
  const firstText = '界'.repeat(30_000);
  const firstCommand = { operation: 'message.send', payload: { to: 'alice', text: firstText } };
  const first = await f.rpc('team.execute', firstCommand, { commandId: 'TEST-P1-before-start' }) as {
    ok: boolean; value: CommandReceipt };
  assert.equal(first.ok, true); assert.equal(first.value.phase, 'completed');
  const started = await f.rpc('team.launch.start', {
    launchId: read.value.launchId, rosterRevision: read.value.rosterRevision,
    configuration: { members: [{ memberId: 'alice-id', model: 'TEST-P1-selected' }] },
  }, { commandId: 'TEST-P1-configured-start' }) as { ok: boolean };
  assert.equal(started.ok, true, JSON.stringify(started));
  await settleLaunch();
  const journal = new TeamOwnerStore(f.root, 'test-runtime-host');
  const preparationBytes = () => JSON.stringify(journal.fenced(() => journal.read<TeamLaunchRecord>(
    `launches/${runtimeDigest(read.value.launchId)}.json`))!.preparation);
  const originalPreparation = preparationBytes();
  const verify = async (binding: RuntimeBinding, session: ControlledSession, index: number, text: string) => {
    await eventually(() => session.submits.length === index + 1, 'original Unicode reaches the controlled provider once');
    const submitted = session.submits[index]!;
    const original = store.fenced(binding, tx => tx.get()!.inputs.find(value => value.intent.inputId === submitted.inputId)!);
    assert.equal(original.intent.content, text);
    assert.equal(submitted.content, (original.preparation?.prefix ?? '') + text);
    session.finish(index);
    await eventually(() => store.fenced(binding, tx => tx.get()!.inputs.find(
      value => value.intent.inputId === submitted.inputId)?.terminal === 'succeeded'), 'original Unicode settles');
  };
  await verify(f.runtimeBinding, f.session(), 0, firstText);
  assert.equal(f.contexts[0]!.profile.model, 'TEST-P1-selected');
  const secondText = '😀'.repeat(25_000);
  assert.equal((await f.rpc('team.execute', { operation: 'message.send',
    payload: { to: 'alice', text: secondText } }, { commandId: 'TEST-P1-emoji' }) as { ok: boolean }).ok, true);
  await verify(f.runtimeBinding, f.session(), 1, secondText);

  const launch = await f.rpc('team.launch.read', {}) as { value: { launchId: string; rosterRevision: string } };
  const restart = { launchId: launch.value.launchId, rosterRevision: launch.value.rosterRevision,
    memberId: 'alice-id', expectedGeneration: f.runtimeBinding.generation, action: 'restart' };
  for (const operation of ['prepare', 'execute']) {
    const result = await f.rpc('team.member.action.' + operation, restart,
      { commandId: 'TEST-P1-rekey' }) as { ok: boolean };
    assert.equal(result.ok, true, `${operation}: ${JSON.stringify(result)}`);
  }
  await eventually(() => f.opens() === 2, 'only the authorized successor is opened');
  const current = normalizeBinding(f.contexts.at(-1)!.endpoint.binding);
  assert.notEqual(current.generation, f.runtimeBinding.generation);
  const stale = await f.rpc('runtime.stop', { memberId: 'alice-id',
    expectedGeneration: f.runtimeBinding.generation }) as { ok: boolean };
  assert.equal(stale.ok, false, 'old generation cannot control the successor');
  const thirdText = '界'.repeat(50_000);
  assert.equal((await f.rpc('team.execute', { operation: 'message.send',
    payload: { to: 'alice', text: thirdText } }, { commandId: 'TEST-P1-after-rekey' }) as { ok: boolean }).ok, true);
  await verify(current, f.session(), 0, thirdText);
  assert.deepEqual(await f.rpc('team.execute', firstCommand, { commandId: 'TEST-P1-before-start' }), first,
    'completed old binding replay does not perform a new current-profile preflight');
  assert.equal(f.session().submits.length, 1); assert.equal(f.opens(), 2);
  assert.equal(preparationBytes(), originalPreparation, 'Restart preserves the original prepared options and fingerprint');
  await f.restart();
  const coldLaunch = await f.rpc('team.launch.read', {}) as { ok: boolean };
  assert.equal(coldLaunch.ok, true, JSON.stringify(coldLaunch));
  const coldAction = await f.rpc('team.member.action.lookup', { launchId: read.value.launchId,
    memberId: 'alice-id', originalCommandId: 'TEST-P1-rekey' }) as {
      ok: boolean; value: { stage: string; selectedGeneration: string } };
  assert.equal(coldAction.ok, true, JSON.stringify(coldAction));
  assert.equal(coldAction.value.stage, 'selected');
  assert.equal(coldAction.value.selectedGeneration, current.generation);
  assert.equal(preparationBytes(), originalPreparation);
  assert.deepEqual(await f.rpc('team.execute', firstCommand, { commandId: 'TEST-P1-before-start' }), first);
  assert.equal(f.opens(), 2, 'cold reads and original replay do not allocate a provider');
  assert.deepEqual(f.sessions.map(session => session.submits.length), [2, 1], 'cold replay resends no original input');
});

test('P1 Host rejects a known captured-provider overflow before Team or Runtime publication', async t => {
  const f = await fixture(t);
  const owner = new TeamOwnerStore(f.root, 'test-runtime-host');
  const before = owner.fenced(() => ({
    product: owner.productFingerprint('test-runtime-host'), outbox: owner.list('outbox'),
  }));
  const result = await f.rpc('team.execute', { operation: 'message.send',
    payload: { to: 'alice', text: '界'.repeat(30_000) } }, { commandId: 'TEST-P1-small-profile' }) as {
      ok: boolean; code?: string };
  assert.equal(result.ok, false); assert.equal(result.code, 'invalid');
  assert.deepEqual(await f.rpc('team.lookup', {}, { commandId: 'TEST-P1-small-profile' }), { ok: true, value: null });
  assert.deepEqual(owner.fenced(() => ({
    product: owner.productFingerprint('test-runtime-host'), outbox: owner.list('outbox'),
  })), before);
  assert.equal(new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.get()), undefined);
  assert.equal(f.opens(), 0); assert.equal(f.contexts.length, 0);
});

test('P1 Host refuses mutable captured profile limits or generation before publishing a new command', async t => {
  for (const change of ['limits', 'generation'] as const) {
    const f = await fixture(t);
    assert.equal((await f.rpc('runtime.open', { memberId: 'alice-id' }) as { ok: boolean }).ok, true);
    const captured = f.contexts[0]!.profile;
    const originalLimit = captured.limits.inputBytes, originalGeneration = captured.generation;
    const owner = new TeamOwnerStore(f.root, 'test-runtime-host');
    const before = owner.fenced(() => ({
      product: owner.productFingerprint('test-runtime-host'), outbox: owner.list('outbox'),
    }));
    if (change === 'limits') captured.limits.inputBytes++; else captured.generation++;
    try {
      const result = await f.rpc('team.execute', { operation: 'message.send',
        payload: { to: 'alice', text: 'TEST small text fits either budget' } },
      { commandId: 'TEST-P1-profile-drift' }) as { ok: boolean; code?: string };
      assert.equal(result.ok, false); assert.equal(result.code, 'hold');
      assert.deepEqual(await f.rpc('team.lookup', {}, { commandId: 'TEST-P1-profile-drift' }), { ok: true, value: null });
      assert.deepEqual(owner.fenced(() => ({
        product: owner.productFingerprint('test-runtime-host'), outbox: owner.list('outbox'),
      })), before);
      assert.equal(f.session().submits.length, 0);
      assert.equal(new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.get()!.inputs.length), 0);
    } finally {
      captured.limits.inputBytes = originalLimit;
      captured.generation = originalGeneration;
    }
  }
});

/** Configure original Host input policy; never synthesize a Runtime row or launch a provider. */
function unopenedCrossTeamProfile(
  value: TeamHostProfile,
  policy: 'captured' | 'no-runtime' | 'no-target'
) {
  const source = value.teams[0];
  const original = value.runtime?.members[0];
  assert.ok(source && original);
  const sourceMember = source.members.find((member) => member.memberId === original.memberId);
  assert.ok(sourceMember);
  sourceMember.role = 'lead';
  const binding = {
    backendId: value.owner.ownerId,
    teamId: 'TEST-input-policy-peer',
    teamName: 'test-input-policy-peer',
  };
  const scope = { ...source.scope, teamId: binding.teamId, runId: 'TEST-input-policy-peer-run' };
  const peer = {
    ...structuredClone(original),
    teamId: binding.teamId,
    memberId: 'beta-id',
    principalId: 'beta-session',
    sessionId: 'TEST-input-policy-peer-session',
    configRevision: 'TEST-input-policy-peer-config',
  };
  value.teams.push({
    binding,
    scope,
    members: [
      {
        name: 'beta',
        memberId: peer.memberId,
        role: 'lead',
        delivery: { ...binding, runId: scope.runId, memberId: peer.memberId, generation: '1' },
      },
    ],
    grants: [
      {
        principalId: value.principalId,
        memberName: 'user',
        permissions: ['read', 'message.write', 'task.write', 'admin'],
      },
      {
        principalId: peer.principalId,
        memberName: 'beta',
        permissions: ['read', 'message.write', 'task.write'],
      },
    ],
  });
  if (policy === 'no-runtime') delete value.runtime;
  else if (policy === 'captured') value.runtime?.members.push(peer);
}

function unopenedCrossTeamOriginals(f: Awaited<ReturnType<typeof fixture>>) {
  const peer = f.selected.teams.find((team) => team.binding.teamId === 'TEST-input-policy-peer');
  assert.ok(peer);
  const targetBinding = {
    ...f.binding,
    handleId: 'TEST-input-policy-peer-handle',
    scope: peer.scope,
  };
  const runtimeBinding = {
    backendId: f.selected.owner.ownerId,
    teamId: peer.binding.teamId,
    runId: peer.scope.runId,
    memberId: 'beta-id',
    generation: '1',
  };
  const stores = [
    new TeamOwnerStore(f.root, 'test-runtime-host'),
    new TeamOwnerStore(f.root, peer.binding.teamName),
  ];
  const request = {
    target: { handleId: targetBinding.handleId },
    fromMember: 'user',
    text: 'TEST original unopened Cross-Team input',
    messageId: 'TEST-input-policy-cross',
    timestamp: '2026-11-28T00:00:00.000Z',
  };
  const state = () =>
    stores.map((store) =>
      store.fenced(() => ({
        product: store.productFingerprint(
          store === stores[0] ? 'test-runtime-host' : peer.binding.teamName
        ),
        commands: store.list('commands'),
        outbox: store.list('outbox'),
      }))
    );
  return { targetBinding, runtimeBinding, stores, request, state };
}

for (const policy of ['no-runtime', 'no-target'] as const)
  test(
    `P1 actual Host holds ordinary and Cross-Team sends with ${policy} before original publication`,
    { timeout: 10000 },
    async (t) => {
      const f = await fixture(t, {
        changeProfile(value) {
          unopenedCrossTeamProfile(value, policy);
        },
        onProvider() {
          assert.fail('input policy checks cannot allocate a provider');
        },
      });
      const original = unopenedCrossTeamOriginals(f),
        before = original.state();
      const directId = 'TEST-input-policy-missing-direct';
      const direct = (await f.rpc(
        'team.execute',
        {
          operation: 'message.send',
          payload: { to: 'beta', text: 'TEST original missing policy' },
        },
        { commandId: directId, binding: original.targetBinding }
      )) as { ok: boolean; code?: string };
      assert.equal(direct.ok, false);
      assert.equal(direct.code, 'hold');
      assert.deepEqual(
        await f.rpc('team.lookup', {}, { commandId: directId, binding: original.targetBinding }),
        { ok: true, value: null }
      );
      const cross = await f.rpc(
        'team.crossTeam.send',
        {
          request: original.request,
          targetBinding: original.targetBinding,
        },
        { commandId: original.request.messageId }
      );
      assert.deepEqual(cross, { ok: false, code: 'hold', outcome: 'unknown' });
      assert.deepEqual(
        await f.rpc('team.crossTeam.lookup', {}, { commandId: original.request.messageId }),
        {
          ok: true,
          value: {
            kind: 'cross-team-lookup',
            commandId: original.request.messageId,
            phase: 'absent',
          },
        }
      );
      assert.deepEqual(await f.rpc('team.crossTeam.outbox.read', {}), {
        ok: true,
        value: { kind: 'cross-team-outbox', rows: [] },
      });
      assert.deepEqual(
        original.state(),
        before,
        'no Team receipt, inbox or delivery intent is published'
      );
      const runtime = new FileRuntimeStore(f.root);
      for (const binding of [f.runtimeBinding, original.runtimeBinding])
        assert.equal(
          runtime.fenced(binding, (transaction) => transaction.get()),
          undefined
        );
      assert.equal(f.contexts.length, 0);
      assert.equal(f.opens(), 0);
      assert.equal(f.sessions.length, 0);
    }
  );

test(
  'P1 actual Host admits original ordinary and bidirectional Cross-Team inputs before any provider Open',
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t, {
      changeProfile(value) {
        unopenedCrossTeamProfile(value, 'captured');
      },
      onProvider() {
        assert.fail('captured unopened admission must not allocate a provider');
      },
    });
    const original = unopenedCrossTeamOriginals(f);
    const directId = 'TEST-input-policy-captured-direct';
    const directCommand = {
      operation: 'message.send',
      payload: { to: 'beta', text: 'TEST original captured ordinary input' },
    };
    const direct = (await f.rpc('team.execute', directCommand, {
      commandId: directId,
      binding: original.targetBinding,
    })) as { ok: boolean; value: CommandReceipt };
    assert.equal(direct.ok, true, JSON.stringify(direct));
    assert.equal(direct.value.phase, 'completed');
    const send = { request: original.request, targetBinding: original.targetBinding };
    const first = (await f.rpc('team.crossTeam.send', send, {
      commandId: original.request.messageId,
    })) as { ok: boolean; value: BackendCrossTeamReceipt };
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.value.phase, 'completed');
    assert.equal(first.value.messageId, original.request.messageId);
    assert.equal(first.value.toMember, 'beta');
    assert.equal(first.value.deduplicated, false);
    const replyRequest = {
      ...original.request,
      target: { handleId: f.binding.handleId },
      text: 'TEST original unopened Cross-Team reply',
      messageId: 'TEST-input-policy-reply',
      conversationId: first.value.conversationId,
      replyToConversationId: first.value.conversationId,
    };
    const reply = (await f.rpc(
      'team.crossTeam.send',
      { request: replyRequest, targetBinding: f.binding },
      { commandId: replyRequest.messageId, binding: original.targetBinding }
    )) as {
      ok: boolean;
      value: BackendCrossTeamReceipt;
    };
    assert.equal(reply.ok, true, JSON.stringify(reply));
    assert.equal(reply.value.phase, 'completed');
    assert.equal(reply.value.toMember, 'alice');
    assert.equal(reply.value.conversationId, first.value.conversationId);
    const [sourceStore, targetStore] = original.stores;
    assert.ok(sourceStore && targetStore);
    for (const [sender, receiver, request, target] of [
      [sourceStore, targetStore, original.request, original.runtimeBinding],
      [targetStore, sourceStore, replyRequest, f.runtimeBinding],
    ] as const) {
      const rows = sender
        .fenced(() => sender.list<CrossTeamCommandReceipt>('commands'))
        .filter((receipt) => receipt.family === 'cross-team');
      assert.equal(rows.length, 1);
      const receipt = rows[0];
      assert.ok(receipt);
      assert.equal(receipt.phase, 'completed');
      assert.equal(receipt.commandId, request.messageId);
      assert.equal(receipt.intent.request.messageId, request.messageId);
      assert.equal(receipt.intent.request.text, request.text);
      assert.equal(receipt.intent.request.conversationId, first.value.conversationId);
      assert.equal(receipt.intent.pair.target.teamId, target.teamId);
      assert.deepEqual(receipt.intent.pair.target.recipient, {
        memberId: target.memberId,
        name: target.memberId === 'beta-id' ? 'beta' : 'alice',
        runId: target.runId,
        generation: target.generation,
      });
      const targetReceipt = receiver
        .fenced(() => receiver.list<CommandReceipt>('commands'))
        .find((row) => row.commandId === receipt.intent.targetCommandId);
      assert.ok(targetReceipt);
      assert.equal(targetReceipt.phase, 'completed');
      assert.equal(
        targetReceipt.crossTeam?.authorityFingerprint,
        receipt.intent.authorityFingerprint
      );
      const deliveries = receiver.fenced(() => receiver.list<DeliveryIntent>('outbox'));
      const delivery = deliveries.find((row) => row.commandId === receipt.intent.targetCommandId);
      assert.ok(delivery, 'the ordinary target owner publishes the original queued delivery');
      assert.equal(delivery.messageId, targetReceipt.effects.messageId);
      assert.deepEqual(normalizeBinding(delivery.binding), normalizeBinding(target));
      assert.equal(delivery.inputId, delivery.deliveryId);
      assert.ok(delivery.content.includes(request.text));
    }
    const immutable = () =>
      original.stores.map((store) =>
        store.fenced(() => ({
          commands: store.list('commands'),
        }))
      );
    const beforeReplay = immutable();
    assert.deepEqual(
      await f.rpc('team.lookup', {}, { commandId: directId, binding: original.targetBinding }),
      direct
    );
    assert.deepEqual(
      await f.rpc('team.execute', directCommand, {
        commandId: directId,
        binding: original.targetBinding,
      }),
      direct
    );
    assert.deepEqual(
      await f.rpc('team.crossTeam.send', send, { commandId: original.request.messageId }),
      {
        ok: true,
        value: { ...first.value, deduplicated: true },
      }
    );
    assert.deepEqual(
      immutable(),
      beforeReplay,
      'original replay neither rewrites nor duplicates receipts'
    );
    const runtime = new FileRuntimeStore(f.root);
    for (const binding of [f.runtimeBinding, original.runtimeBinding]) {
      const record = runtime.fenced(binding, (transaction) => transaction.get());
      if (record) {
        assert.equal(record.phase, 'unopened');
        assert.equal(record.custody, 'released');
        assert.equal(record.config, null);
        assert.equal(record.openFingerprint, null);
        assert.equal(record.nativeReady, false);
        assert.ok(record.inputs.every((input) => input.phase === 'admitted'));
      }
    }
    assert.equal(f.contexts.length, 0);
    assert.equal(f.opens(), 0);
    assert.equal(f.sessions.length, 0);
  }
);

test(
  'P1 actual Host uses the unopened target policy for the complete Cross-Team inbound text',
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t, {
      changeProfile(value) {
        unopenedCrossTeamProfile(value, 'captured');
        const peer = value.runtime?.members.find((member) => member.memberId === 'beta-id');
        assert.ok(peer);
        peer.limits.inputBytes = 8;
      },
      onProvider() {
        assert.fail('input overflow cannot allocate a provider');
      },
    });
    const original = unopenedCrossTeamOriginals(f),
      before = original.state();
    const request = { ...original.request, text: 'X' };
    assert.equal(
      Buffer.byteLength(request.text),
      1,
      'raw text alone would fit the captured policy'
    );
    const result = await f.rpc(
      'team.crossTeam.send',
      {
        request,
        targetBinding: original.targetBinding,
      },
      { commandId: request.messageId }
    );
    assert.deepEqual(result, { ok: false, code: 'invalid', outcome: 'rejected' });
    assert.deepEqual(await f.rpc('team.crossTeam.lookup', {}, { commandId: request.messageId }), {
      ok: true,
      value: { kind: 'cross-team-lookup', commandId: request.messageId, phase: 'absent' },
    });
    assert.deepEqual(original.state(), before);
    assert.equal(
      new FileRuntimeStore(f.root).fenced(original.runtimeBinding, (transaction) =>
        transaction.get()
      ),
      undefined
    );
    assert.equal(f.contexts.length, 0);
    assert.equal(f.opens(), 0);
    assert.equal(f.sessions.length, 0);
  }
);


test('private original-source RPC reads cold member metadata before native initialization or preparation',
  { timeout: 30000 }, async t => {
    const f = await fixture(t);
    const before = t.mock.method(RuntimeTeamInitialization.prototype, 'beforeOperation', async () => {
      throw new Error('TEST original metadata must precede native initialization');
    });
    const prepare = t.mock.method(RuntimeTeamInitialization.prototype, 'prepareSelected', async () => {
      throw new Error('TEST source metadata must not prepare its own missing source');
    });
    const query = { kind: 'member', operation: 'open', memberId: 'alice-id', expectedGeneration: '1' };
    const result = await f.rpc('runtime.read', { memberId: 'alice-id' }, { runtimeSourceOriginals: query }) as {
      ok: boolean; value: unknown; runtimeSourceOriginals: unknown };
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.value, null);
    const view = runtimeSourceOriginalsViewSchema.parse(result.runtimeSourceOriginals);
    assert.equal(view.launchId, f.runtimeBinding.runId);
    assert.deepEqual(view.rows, [{ memberId: 'alice-id', generation: '1', provider: 'claude',
      source: null, sourceProjectPath: null }]);
    assert.equal(before.mock.callCount(), 0);
    assert.equal(prepare.mock.callCount(), 0);
    assert.equal(f.opens(), 0);
    assert.equal(f.contexts.length, 0);
    assert.equal(new FileRuntimeStore(f.root).fenced(f.runtimeBinding, tx => tx.get()), undefined);
    assert.equal((await f.rpc('runtime.open', { memberId: 'alice-id' }, { runtimeSourceOriginals: query }) as { ok: boolean }).ok, false);
    assert.equal(before.mock.callCount(), 0, 'the private field cannot authorize a native route');
    assert.equal((await f.rpc('runtime.read', { memberId: 'bob-id' }, { runtimeSourceOriginals: query }) as { ok: boolean }).ok, false);
    assert.equal(f.opens(), 0);
  });

for (const history of [false, true] as const)
  test(`composed turnless proof follows the restore lineage across two cycles (history: ${history})`, { timeout: 180000 }, async (t) => {
    const settleLaunch = observeLaunchPreparations(t);
    const proofs: (readonly string[] | undefined)[] = [];
    const f = await fixture(t, {
      checkpointHistory: true,
      requireCheckpointSource: true,
      onOpen(context) {
        // Each generation reports its own native session, as a fresh Claude open does.
        const session = f.session(), native = `TEST-native-${context.request.generation}`;
        session.checkpoint = () => ({ ok: true,
          value: { nativeSession: native, history: session.submits.map((item) => item.content) } });
      },
      onCheckpointSource(context) {
        proofs.push(context.proveTurnlessCheckpoint?.(context.request.checkpointRef!, context.request));
      },
    });
    await prepareInitialLaunch(f);
    const scope = await f.rpc('team.launch.read', {}) as { value: { launchId: string; rosterRevision: string } };
    assert.equal((await f.rpc('team.launch.start', { launchId: scope.value.launchId,
      rosterRevision: scope.value.rosterRevision }, { commandId: 'TEST-turnless-launch' }) as { ok: boolean }).ok, true);
    await settleLaunch();
    const opened = await f.rpc('runtime.open', { memberId: 'alice-id' }) as { ok: boolean; value: { generation: string } };
    assert.equal(opened.ok, true, JSON.stringify(opened));
    if (history) {
      await f.rpc('team.execute', { operation: 'message.send', payload: { to: 'alice', text: 'TEST_TURN' } },
        { commandId: 'TEST-turnless-history' });
      await eventually(() => f.session().submits.length === 1, 'the source accepted one turn');
      f.session().finish(0);
      await eventually(() => new FileRuntimeStore(f.root).fenced(f.runtimeBinding,
        (tx) => tx.get()?.inputs[0]?.phase === 'terminal'), 'the source turn is terminal');
    }
    let generation = opened.value.generation;
    for (const cycle of [1, 2]) {
      // The real Stop publishes the checkpoint the Resume UI selects.
      const stopped = await f.rpc('runtime.stop', { memberId: 'alice-id', expectedGeneration: generation }) as { ok: boolean };
      assert.equal(stopped.ok, true, `cycle ${cycle} stop: ${JSON.stringify(stopped)}`);
      const available = await f.rpc('runtime.checkpoints.read', { memberId: 'alice-id', expectedGeneration: generation }) as {
        ok: boolean; value?: { checkpoints: { reference: string; status: string }[] } };
      const eligible = available.value?.checkpoints.filter((row) => row.status === 'owner-eligible') ?? [];
      assert.equal(eligible.length > 0, true, `cycle ${cycle}: ${JSON.stringify(available)}`);
      const captured = { value: { reference: eligible.at(-1)!.reference } };
      const resumed = await f.rpc('runtime.restore', { memberId: 'alice-id', reference: captured.value.reference,
        expectedGeneration: generation }, { commandId: `TEST-turnless-restore-${cycle}` }) as {
          ok: boolean; value: { generation: string } };
      assert.equal(resumed.ok, true, JSON.stringify(resumed));
      assert.notEqual(resumed.value.generation, generation);
      generation = resumed.value.generation;
      await settleLaunch();
    }
    // Cycle 2 restores a generation that was itself restored; its baseline adds no history and
    // every link's native session is returned for the transcript-absence proof.
    const native = (generation: number) => `TEST-native-${generation}`;
    assert.deepEqual(proofs, history ? [undefined, undefined] : [[native(1)], [native(2), native(1)]]);
  });

test('a restore generation lost to a Host quit during its open offers the original checkpoint again', { timeout: 180000 }, async (t) => {
  const gate = deferred<void>(), entered = deferred<void>();
  let hold = false;
  const f = await liveMemberEditFixture(t, {}, true, () => gate.resolve(), async (context) => {
    if (!hold || !context.request.checkpointRef) return;
    entered.resolve();
    await gate.promise;
    throw new Error('TEST native transport closed during restore open');
  });
  const { live } = f, members = ['alice-id', 'bob-id'];
  const scope = await f.launch();
  const generations: Record<string, string> = {}, references: Record<string, string> = {};
  for (const memberId of members) {
    generations[memberId] = scope.members.find((row) => row.memberId === memberId)!.binding!.generation;
    const cp = await live.rpc('runtime.checkpoint', { memberId, expectedGeneration: generations[memberId],
      checkpointId: `TEST-quit-cp-${memberId}` }) as { ok: boolean; value: { reference: string } };
    assert.equal(cp.ok, true, JSON.stringify(cp));
    references[memberId] = cp.value.reference;
    assert.equal((await live.rpc('runtime.stop', { memberId, expectedGeneration: generations[memberId] }) as { ok: boolean }).ok, true);
  }
  const prepared = await live.rpc('team.launch.resume.prepare', { launchId: scope.launchId,
    rosterRevision: scope.rosterRevision, resumeId: 'TEST-quit-resume',
    members: members.map((memberId) => ({ memberId, sourceGeneration: generations[memberId], reference: references[memberId],
      commandId: `TEST-quit-restore-${memberId}` })) }, { commandId: 'TEST-quit-prepare' }) as { ok: boolean };
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  hold = true;
  const restoring = live.send('runtime.restore', { commandId: 'TEST-quit-restore-alice-id', binding: live.binding,
    payload: { memberId: 'alice-id', reference: references['alice-id'],
      expectedGeneration: generations['alice-id'], resumeId: 'TEST-quit-resume' } });
  await Promise.race([entered.promise, live.answer(restoring).then((r) => assert.fail(JSON.stringify(r)))]);
  await live.restart('failed');
  hold = false;
  const offered = async (generation: string) => ((await live.rpc('runtime.checkpoints.read', { memberId: 'alice-id',
    expectedGeneration: generation }) as { value?: { checkpoints: { reference: string; status: string }[] } }).value
    ?.checkpoints.filter((row) => row.status === 'owner-eligible') ?? []);
  const after = await f.launch();
  const lost = after.members.find((row) => row.memberId === 'alice-id')!.binding!.generation;
  assert.notEqual(lost, generations['alice-id'], 'the lost restore generation is the current one');
  assert.deepEqual((await offered(lost)).map((row) => row.reference), [references['alice-id']]);
  const again = await live.rpc('runtime.restore', { memberId: 'alice-id', reference: references['alice-id'],
    expectedGeneration: lost }, { commandId: 'TEST-quit-restore-again' }) as { ok: boolean };
  assert.equal(again.ok, true, JSON.stringify(again));
});

test('a Stop between a requested restore and its selection leaves the member stopped and the next Launch prepares anew', async (t) => {
  let gate: (() => void) | undefined, hold: Promise<void> | undefined, entered: (() => void) | undefined;
  const reached = new Promise<void>((resolve) => { entered = resolve; });
  const f = await liveMemberEditFixture(t, {}, true, () => { // Only the restore's own cleanup waits.
    if (!hold) return undefined;
    const waiting = hold; hold = undefined; entered?.();
    return waiting;
  });
  const { live } = f, members = ['alice-id', 'bob-id'];
  const scope = await f.launch();
  const generations: Record<string, string> = {}, references: Record<string, string> = {};
  for (const memberId of members) {
    generations[memberId] = scope.members.find((row) => row.memberId === memberId)!.binding!.generation;
    const cp = await live.rpc('runtime.checkpoint', { memberId, expectedGeneration: generations[memberId],
      checkpointId: `TEST-race-cp-${memberId}` }) as { ok: boolean; value: { reference: string } };
    assert.equal(cp.ok, true, JSON.stringify(cp));
    references[memberId] = cp.value.reference;
    const stopped = await live.rpc('runtime.stop', { memberId, expectedGeneration: generations[memberId] }) as { ok: boolean };
    assert.equal(stopped.ok, true, JSON.stringify(stopped));
  }
  const prepare = async (resumeId: string) => live.rpc('team.launch.resume.prepare', { launchId: scope.launchId,
    rosterRevision: scope.rosterRevision, resumeId,
    members: members.map((memberId) => ({ memberId, sourceGeneration: generations[memberId], reference: references[memberId],
      commandId: `TEST-restore-${resumeId}-${memberId}` })) },
    { commandId: `TEST-prepare-${resumeId}` }) as Promise<{ ok: boolean }>;
  const restore = (resumeId: string, memberId: string) => live.rpc('runtime.restore', { memberId, reference: references[memberId],
    expectedGeneration: generations[memberId], resumeId }, { commandId: `TEST-restore-${resumeId}-${memberId}` }) as
    Promise<{ ok: boolean; value: { generation: string } }>;
  const refusals = async () => ((await live.rpc('team.launch.restorations.read', { launchId: scope.launchId }) as { value: {
    preparations: { members: { refused?: string }[] }[]; restorations: unknown[] } }).value);
  const first = await prepare('TEST-resume-0');
  assert.equal(first.ok, true, JSON.stringify(first));
  hold = new Promise<void>((resolve) => { gate = resolve; });
  const opensBefore = live.opens();
  const racing = restore('TEST-resume-0', 'alice-id');
  await reached; // Requested is durable; selection has not happened.
  const stop = await live.rpc('runtime.stop', { memberId: 'alice-id', expectedGeneration: generations['alice-id'] },
    { commandId: 'TEST-race-stop' }) as { ok: boolean };
  assert.equal(stop.ok, true, JSON.stringify(stop));
  gate!();
  const refused = await racing;
  assert.equal(refused.ok, false, JSON.stringify(refused));
  const bobLate = await restore('TEST-resume-0', 'bob-id');
  assert.equal(bobLate.ok, false, 'the unrequested sibling of a stopped map is closed too');
  assert.equal(live.opens(), opensBefore, 'a stopped restore never starts a member');
  const ledger = await refusals();
  assert.deepEqual(ledger.preparations.map((row) => row.members.map((member) => member.refused)), [['stopped', 'stopped']]);
  assert.equal(ledger.restorations.length, 0);
  // The next click prepares a fresh map and restores from the same checkpoints.
  const second = await prepare('TEST-resume-1');
  assert.equal(second.ok, true, JSON.stringify(second));
  for (const memberId of members) {
    const again = await restore('TEST-resume-1', memberId);
    assert.equal(again.ok, true, JSON.stringify(again));
    assert.notEqual(again.value.generation, generations[memberId]);
  }
  // A late replay of the old Stop closes nothing of the new attempt.
  await live.rpc('runtime.stop', { memberId: 'alice-id', expectedGeneration: generations['alice-id'] }, { commandId: 'TEST-race-stop' });
  assert.deepEqual((await refusals()).preparations.map((row) => row.members.map((member) => member.refused)),
    [['stopped', 'stopped'], [undefined, undefined]]);
});
