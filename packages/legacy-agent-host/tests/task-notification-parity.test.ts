import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { FileRuntimeStore } from '../dist/adapters/runtime/FileRuntimeStore.js';
import { TaskEffectPlan } from '../dist/adapters/team/TaskEffectPlan.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { AttachmentArtifactStore } from '../dist/attachments/AttachmentArtifactStore.js';
import { createMemberObservation, qualifyMemberObservation } from '../dist/composition/createMemberEntry.js';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { FileTeamRuntimeBindings } from '../dist/adapters/team/FileTeamRuntimeBindings.js';
import { createNativeGoalConnection } from '../dist/composition/createNativeGoalConnection.js';
import { createTeamMcpTools } from '../dist/mcp/tools.js';
import { RuntimeOwner } from '../dist/runtime/RuntimeOwner.js';
import { TeamOwnerError } from '../dist/team/contracts.js';
import { digest } from '../dist/team/identity.js';
import { deliveryFingerprint } from '../dist/runtime/identity.js';
import type { FilesystemTeamOwnerOptions } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import type { HostedTeam } from '../dist/composition/MemberEntry.js';
import type { RuntimeMemberProfile } from '../dist/composition/runtimeProfile.js';
import type { RuntimeBinding, RuntimeTransaction } from '../dist/runtime/contracts.js';
import type { CommandReceipt, DeliveryAdmission, DeliveryIntent, TeamCommand, TeamRuntimeDeliveryPort } from '../dist/team/contracts.js';
import type { TeamInputPreflight, TeamInputPreparation, TaskMutationPort, ProvisionalTaskMutation } from '../dist/team/ports.js';
import type { TestContext } from 'node:test';
import { eventually, GoalSession } from './fixtures/autonomous-goal-host.ts';

class InterruptedStore extends TeamOwnerStore {
  failPhase: CommandReceipt['phase'] | undefined;
  override write(name: string, value: unknown): void {
    super.write(name, value);
    const receipt = value as Partial<CommandReceipt>;
    if (this.failPhase === receipt.phase && receipt.command?.operation === 'task.update') {
      this.failPhase = undefined;
      throw new Error('TEST interrupted edit receipt');
    }
  }
}

class InterruptedPlan extends TaskEffectPlan {
  failTask = false;
  protected override afterPublish(_index: number, path: string): void {
    if (this.failTask && path.startsWith('tasks/')) {
      this.failTask = false;
      throw new Error('TEST interrupted edit before inbox publication');
    }
  }
}

interface InboxRow {
  text: string;
  messageId: string;
  timestamp: string;
  from: string;
}

function fixture(t: TestContext, settings: { live?: boolean; lead?: boolean; inputPreflight?: TeamInputPreflight } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-task-notice-parity-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const binding = { backendId: 'TEST-backend', teamId: 'TEST-team', teamName: 'test-notices' };
  const store = new InterruptedStore(root, binding.teamName);
  const plan = new InterruptedPlan(root, binding.teamName, store);
  const options: FilesystemTeamOwnerOptions = {
    root,
    binding,
    store,
    taskMutations: plan,
    ...(settings.inputPreflight ? { inputPreflight: settings.inputPreflight } : {}),
    members: ['Lead', 'alice', 'bob'].map((name) => ({
      name,
      memberId: `${name}-id`,
      role: name === 'Lead' && settings.lead !== false ? 'lead' : 'member',
      ...(settings.live === false
        ? {}
        : {
            delivery: { ...binding, runId: 'TEST-run', memberId: `${name}-id`, generation: '1' },
          }),
    })),
    grants: ['user', 'Lead', 'alice', 'bob'].map((name) => ({
      principalId: name,
      memberName: name,
      permissions: ['read', 'task.write', 'message.write', 'admin'],
    })),
  };
  const owner = createFilesystemTeamOwner(options),
    human = owner.connect('user');
  const taskId = human.execute({
    commandId: 'TEST-initial',
    operation: 'task.create',
    payload: { subject: 'Original task', description: 'Original details', owner: 'alice' },
  }).effects.taskId;
  const inboxPath = (name: string) =>
    join(root, 'teams', binding.teamName, 'inboxes', `${name}.json`);
  const inbox = (name: string): InboxRow[] =>
    existsSync(inboxPath(name))
      ? (JSON.parse(readFileSync(inboxPath(name), 'utf8')) as InboxRow[])
      : [];
  const edit: TeamCommand = {
    commandId: 'TEST-edit',
    operation: 'task.update',
    payload: { taskId, subject: 'Corrected task', description: '' },
  };
  const reopen = () => {
    const { taskMutations: _plan, ...reopened } = options;
    return createFilesystemTeamOwner(reopened);
  };
  return {
    root,
    binding,
    store,
    plan,
    options,
    owner,
    human,
    taskId,
    inboxPath,
    inbox,
    edit,
    reopen,
  };
}

const hold = (error: unknown) => error instanceof TeamOwnerError && error.code === 'hold';

function preparedFixture(t: TestContext, settings: Parameters<typeof fixture>[1] = {}) {
  const f = fixture(t, settings);
  const calls: { input: Parameters<TeamInputPreparation>[0]; original(): void;
    result: ReturnType<typeof Promise.withResolvers<{ assertCurrent(): void }>>;
    settlement: ReturnType<typeof Promise.withResolvers<{ confirmed: true } | { confirmed: false }>> }[] = [];
  const captured: CommandReceipt[] = [];
  const handles: ProvisionalTaskMutation[] = [];
  let applies = 0;
  const actual = f.plan.provisional;
  const mutations: TaskMutationPort = {
    load: receipt => f.plan.load(receipt),
    prepare: (...args) => f.plan.prepare(...args),
    validate: receipt => f.plan.validate(receipt),
    publish: receipt => f.plan.publish(receipt),
    provisional: { ...actual, capture(receipt, actor, apply) {
      captured.push(structuredClone(receipt));
      const handle = actual.capture(receipt, actor, board => { applies++; return apply(board); });
      handles.push(handle);
      return handle;
    } },
  };
  const owner = createFilesystemTeamOwner({ ...f.options, taskMutations: mutations,
    prepareInput(input, original) {
      const call = { input: structuredClone(input), original,
        result: Promise.withResolvers<{ assertCurrent(): void }>(),
        settlement: Promise.withResolvers<{ confirmed: true } | { confirmed: false }>() };
      calls.push(call);
      return { result: call.result.promise, settlement: call.settlement.promise };
    } });
  const release = (index = 0) => {
    const call = calls[index]!;
    call.result.resolve({ assertCurrent: call.original });
    call.settlement.resolve({ confirmed: true });
  };
  return { ...f, owner, human: owner.connect('user'), oldHuman: f.human, calls, captured, handles,
    applies: () => applies, release };
}

test('prepared Task retains one actual policy decision and exact notification while no command is published', async t => {
  const f = preparedFixture(t), original = f.store.productFingerprint(f.binding.teamName);
  const first = f.human.executePrepared!(f.edit), second = f.human.executePrepared!(structuredClone(f.edit));
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0]!.input.binding.memberId, 'Lead-id');
  assert.equal(f.applies(), 1);
  assert.equal(f.human.lookup(f.edit.commandId), undefined);
  assert.equal(f.plan.load(f.captured[0]!), undefined);
  assert.equal(f.store.productFingerprint(f.binding.teamName), original);
  await assert.rejects(Promise.resolve().then(() => f.human.executePrepared!({ ...f.edit,
    payload: { ...f.edit.payload, subject: 'Changed duplicate' } } as TeamCommand)),
    error => error instanceof TeamOwnerError && error.code === 'conflict');
  assert.equal(f.applies(), 1);
  f.release();
  const [receipt, joined] = await Promise.all([first, second]);
  await f.owner.settlePreparedCommands();
  assert.equal(receipt.phase, 'completed');
  assert.deepEqual(joined, receipt);
  assert.equal(receipt.createdAt, f.captured[0]!.createdAt);
  assert.deepEqual(receipt.effects, f.captured[0]!.effects);
  assert.equal(f.inbox('Lead').at(-1)!.text, f.calls[0]!.input.content);
  assert.equal(f.applies(), 1);
  assert.deepEqual(await f.human.executePrepared!(f.edit), receipt);
  assert.equal(f.calls.length, 1, 'terminal replay performs no new selected preparation');
});

test('prepared native Goal checks its original Runtime outside Team fences and refuses source loss across await', async t => {
  const f = preparedFixture(t);
  const team: HostedTeam = {
    owner: f.owner, connection: f.human,
    definition: { binding: f.binding, members: f.options.members, grants: f.options.grants,
      scope: { projectId: 'TEST-project', workspaceId: 'TEST-workspace', teamId: f.binding.teamId,
        runId: 'TEST-run', memberId: 'user', generation: '1' } },
  };
  const profile: RuntimeMemberProfile = {
    provider: 'claude', teamId: f.binding.teamId, memberId: 'Lead-id', principalId: 'Lead',
    sessionId: 'TEST-prepared-goal-session', generation: 1, configRevision: 'TEST-config',
    cwd: f.root, model: 'TEST-controlled-model', accountBinding: 'TEST-controlled-account',
    environment: { HOME: f.root, CLAUDE_CONFIG_DIR: f.root },
    executable: { path: join(f.root, 'TEST-never-executed'), sha256: 'a'.repeat(64) },
    nativeTools: [], autoAllowedTools: [],
    limits: { queuedInputs: 8, inputBytes: 65536, outputBytes: 65536,
      outputEvents: 256, pendingInteractions: 8, timeoutMs: 1000 },
  };
  const profilePath = join(f.root, 'TEST-prepared-goal-profile.json');
  const profileBytes = JSON.stringify(profile);
  writeFileSync(profilePath, profileBytes, { mode: 0o600 });
  const assertStableOriginal = () => {
    assert.equal(readFileSync(profilePath, 'utf8'), profileBytes, 'actual original Goal profile');
  };
  const assertOriginal = () => {
    assertStableOriginal();
    f.owner.withLaunchAuthority('user', 'read', () => {});
  };
  const delivery = team.definition.members.find(
    (member) => member.memberId === profile.memberId
  )?.delivery;
  assert.ok(delivery);
  const readOriginal = () =>
    f.owner.withLaunchAuthority('user', 'read', (_authority, store) =>
      new FileTeamRuntimeBindings(store).profileOriginal(delivery)
    );
  const identity = new FileHostFingerprintIdentity(
    f.root,
    { ownerId: f.binding.backendId, profileId: 'TEST-prepared-goal-profile' },
    assertStableOriginal
  ).createInitial(assertOriginal);
  const observation = createMemberObservation({
    ownerId: f.binding.backendId,
    team,
    baseProfile: profile,
    assertOriginal,
    readOriginal,
  });
  const entry = await qualifyMemberObservation({
    observation,
    baseProfile: profile,
    identity,
    assertStableOriginal,
    assertPreparationCurrent: assertOriginal,
    readOriginal,
  });
  const intake = f.owner.executeGoalCommand('user', {
    commandId: 'TEST-prepared-goal-intake', operation: 'message.send', payload: {
      to: 'Lead', text: 'TEST original bounded task work', actionMode: 'do',
      autonomousGoal: { durationHours: 1, maxAttempts: 3 },
    },
  }, { intake: { binding: entry.delivery } });
  assert.equal(intake.phase, 'completed');
  const original = f.human.pendingDeliveries().find(input => input.commandId === intake.commandId);
  assert.ok(original);
  const session = new GoalSession('TEST-prepared-goal-native', () => {});
  const runtimeStore = new FileRuntimeStore(f.root);
  const runtime = new RuntimeOwner({ store: runtimeStore, profileId: 'TEST-prepared-goal-profile',
    hostIncarnation: 'TEST-prepared-goal-host',
    driverFactory: { open: async config => ({ driver: session, capabilities: [...config.requiredCapabilities] }) },
    authorize: (binding, action, intent) =>
      f.owner.authorizeMemberBinding(binding, action) &&
      (!intent || f.owner.authorizeDeliveryIntent(intent, action)),
    canDispatch: () => true,
    withDispatchAuthority: (_binding, intent, claim) => f.owner.goals.withDispatchAuthority(intent, claim),
  });
  let teamDepth = 0, runtimeDepth = 0, runtimeReads = 0, proofChecks = 0;
  const teamFence = f.store.fenced.bind(f.store), runtimeFence = runtimeStore.fenced.bind(runtimeStore);
  t.mock.method(f.store, 'fenced', function<T>(action: () => T): T {
    return teamFence(() => { teamDepth++; try { return action(); } finally { teamDepth--; } });
  });
  t.mock.method(runtimeStore, 'fenced', function<T>(binding: RuntimeBinding,
    action: (transaction: RuntimeTransaction) => T): T {
    return runtimeFence(binding, transaction => {
      runtimeDepth++; try { return action(transaction); } finally { runtimeDepth--; }
    });
  });
  const connection = createNativeGoalConnection({ entry, profileId: 'TEST-prepared-goal-profile',
    hostIncarnation: 'TEST-prepared-goal-host', config: entry.config,
    entries: new Map([['Lead', entry]]), ownerStorageRoot: f.root,
    isCurrent: selected => selected === entry,
    assertCurrent: () => f.owner.assertExecutionAllowed('Lead'), onProgress: () => {},
    readRuntime: binding => {
      assert.equal(teamDepth, 0, 'the full original Runtime read must precede the Team fence');
      assert.equal(runtimeDepth, 0, 'a retained preparation callback must not re-enter a Runtime fence');
      runtimeReads++;
      return runtime.readCapturedSession(binding);
    },
  });
  assert.ok(connection.executePrepared);
  const pending: Promise<CommandReceipt>[] = [];
  try {
    await runtime.openSession({ binding: entry.binding, config: entry.config });
    await runtime.admitDelivery(original);
    await runtime.dispatchNext(entry.binding);
    assert.equal(runtime.readCapturedSession(entry.binding).record?.inputs[0]?.phase, 'consumed');
    const create: TeamCommand = { commandId: 'TEST-prepared-goal-task', operation: 'task.create',
      payload: { subject: 'TEST original prepared Goal task', owner: 'bob' } };
    const accepted = connection.executePrepared(create);
    pending.push(accepted);
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0]!.input.binding.memberId, 'bob-id');
    assert.equal(f.human.lookup(create.commandId), undefined);
    const first = f.calls[0]!;
    runtimeStore.fenced(entry.binding, () => first.original());
    first.result.resolve({ assertCurrent() {
      assert.ok(teamDepth > 0, 'the selected proof retains the final Team commit fence');
      proofChecks++; first.original();
    } });
    first.settlement.resolve({ confirmed: true });
    const receipt = await accepted;
    await f.owner.settlePreparedCommands();
    assert.equal(receipt.phase, 'completed');
    assert.equal(receipt.goal?.source?.inputId, original.inputId);
    assert.equal(proofChecks, 1);
    assert.equal(f.applies(), 1);
    const command: TeamCommand = { ...create, commandId: 'TEST-prepared-goal-source-lost',
      payload: { subject: 'TEST must remain unpublished', owner: 'bob' } };
    const before = f.store.productFingerprint(f.binding.teamName), task = f.human.getTask(receipt.effects.taskId);
    const outbox = f.store.list('outbox'), plans = f.store.list('task-plans');
    const refused = connection.executePrepared(command);
    pending.push(refused);
    const rejection = assert.rejects(refused, hold);
    assert.equal(f.calls.length, 2);
    assert.equal(f.applies(), 2, 'each original command runs its real Task policy once');
    session.finish(0);
    await eventually(() => runtime.readCapturedSession(entry.binding).record?.inputs[0]?.phase === 'terminal',
      'the controlled provider settles the original source during selected preparation');
    assert.equal(f.store.productFingerprint(f.binding.teamName), before,
      'only Runtime changed; Team authority and the private Task preimage remain current');
    f.release(1);
    await rejection;
    await f.owner.settlePreparedCommands();
    assert.equal(f.human.lookup(command.commandId), undefined);
    assert.deepEqual(f.human.getTask(receipt.effects.taskId), task);
    assert.throws(() => f.human.getTask(f.captured[1]!.effects.taskId));
    assert.equal(f.store.productFingerprint(f.binding.teamName), before);
    assert.deepEqual(f.store.list('outbox'), outbox);
    assert.deepEqual(f.store.list('task-plans'), plans);
    assert.equal(session.submits.length, 1);
    assert.ok(runtimeReads > 0);
  } finally {
    f.calls.forEach((_call, index) => f.release(index));
    await Promise.allSettled(pending);
    try { await f.owner.settlePreparedCommands(); }
    finally { assert.equal((await runtime.stopCapturedSession(entry.binding)).custody, 'released'); }
  }
});

test('a second Task is held before apply while independent prepared messages may proceed', async t => {
  const f = preparedFixture(t);
  const pending = f.human.executePrepared!(f.edit);
  void pending.catch(() => {});
  await assert.rejects(Promise.resolve().then(() => f.human.executePrepared!({ ...f.edit, commandId: 'TEST-other-edit' })), hold);
  assert.throws(() => f.human.execute({ ...f.edit, commandId: 'TEST-sync-other-edit' }), hold);
  assert.equal(f.applies(), 1);
  const message = f.human.executePrepared!({ commandId: 'TEST-independent-message', operation: 'message.send',
    payload: { to: 'bob', text: 'TEST independent original input' } });
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1]!.input.binding.memberId, 'bob-id');
  f.release(1);
  assert.equal((await message).phase, 'completed');
  // Its real product effect changes the complete Task preimage; the old private Task cannot overwrite it.
  f.release(0);
  await assert.rejects(pending, hold);
  await f.owner.settlePreparedCommands();
  assert.equal(f.human.lookup(f.edit.commandId), undefined);
  assert.equal(f.applies(), 1);
  assert.equal(f.inbox('bob').at(-1)!.text, 'TEST independent original input');
});

test('public result does not publish a prepared Task before actual selected settlement', async t => {
  const f = preparedFixture(t), before = f.store.productFingerprint(f.binding.teamName);
  const pending = f.human.executePrepared!(f.edit);
  const call = f.calls[0]!;
  call.result.resolve({ assertCurrent: call.original });
  await Promise.resolve(); await Promise.resolve();
  assert.equal(f.human.lookup(f.edit.commandId), undefined);
  assert.equal(f.store.productFingerprint(f.binding.teamName), before);
  let drained = false;
  const drain = f.owner.settlePreparedCommands().then(() => { drained = true; });
  await Promise.resolve();
  assert.equal(drained, false);
  call.settlement.resolve({ confirmed: true });
  assert.equal((await pending).phase, 'completed');
  await drain;
  assert.equal(drained, true);
});

test('sealing rejects the response while the same Task work remains owned until actual callback settlement', async t => {
  const f = preparedFixture(t), before = f.store.productFingerprint(f.binding.teamName);
  const work = join(f.root, 'teams', f.binding.teamName, '.host-owner', 'task-work');
  const pending = f.human.executePrepared!(f.edit), refusal = assert.rejects(pending, hold);
  assert.equal(readdirSync(work).length, 1);
  f.owner.sealPreparedCommands();
  await refusal;
  let drained = false;
  const drain = f.owner.settlePreparedCommands().then(() => { drained = true; });
  await Promise.resolve();
  assert.equal(drained, false);
  assert.equal(readdirSync(work).length, 1);
  f.release();
  await drain;
  assert.deepEqual(readdirSync(work), []);
  assert.equal(f.store.productFingerprint(f.binding.teamName), before);
  assert.equal(f.human.lookup(f.edit.commandId), undefined);
  await assert.rejects(f.human.executePrepared!(f.edit), hold);
  assert.equal(f.applies(), 1);
});

for (const settlement of ['false', 'rejected'] as const) {
  test(settlement + ' selected settlement retains cleanup debt without publishing a Task', async t => {
    const f = preparedFixture(t), before = f.store.productFingerprint(f.binding.teamName);
    const pending = f.human.executePrepared!(f.edit), refusal = assert.rejects(pending, hold);
    const call = f.calls[0]!;
    call.result.resolve({ assertCurrent: call.original });
    if (settlement === 'false') call.settlement.resolve({ confirmed: false });
    else call.settlement.reject(new Error('TEST actual settlement unavailable'));
    await refusal;
    await assert.rejects(f.owner.settlePreparedCommands(), hold);
    assert.equal(f.store.productFingerprint(f.binding.teamName), before);
    assert.equal(f.human.lookup(f.edit.commandId), undefined);
    assert.equal(f.applies(), 1);
  });
}

for (const original of ['grant', 'product', 'work-copy', 'defaults'] as const) {
  test('prepared Task cannot revive its observed ' + original + ' loss after restoring original bytes', async t => {
    const f = preparedFixture(t), before = f.store.productFingerprint(f.binding.teamName);
    const pending = f.human.executePrepared!(f.edit);
    const refusal = assert.rejects(pending, error => error instanceof TeamOwnerError);
    let restore: () => void;
    if (original === 'defaults') {
      const path = join(f.root, 'review-flow-defaults.json');
      assert.equal(existsSync(path), false);
      writeFileSync(path, '{}');
      restore = () => rmSync(path);
    } else {
      const work = join(f.root, 'teams', f.binding.teamName, '.host-owner', 'task-work');
      const path = original === 'grant' ? join(f.root, 'teams', f.binding.teamName, '.host-owner', 'state.json')
        : join(original === 'work-copy' ? join(work, readdirSync(work)[0]!) : f.root,
          'tasks', f.binding.teamName, f.taskId + '.json');
      const bytes = readFileSync(path);
      if (original === 'grant') f.oldHuman.revoke('user');
      else writeFileSync(path, JSON.stringify({ ...JSON.parse(bytes.toString('utf8')), subject: 'TEST foreign bytes' }));
      restore = () => writeFileSync(path, bytes);
    }
    assert.throws(f.calls[0]!.original);
    restore();
    assert.throws(f.calls[0]!.original);
    f.release();
    await refusal;
    await f.owner.settlePreparedCommands();
    assert.equal(f.human.lookup(f.edit.commandId), undefined);
    assert.equal(f.store.productFingerprint(f.binding.teamName), before);
    await assert.rejects(f.human.executePrepared!(f.edit), error => error instanceof TeamOwnerError);
    assert.equal(f.applies(), 1);
  });
}

test('canonical rejected, non-notifying, offline and user-inbox prepared commands acquire no native material', async t => {
  const rejected = preparedFixture(t);
  const receipt = await rejected.human.executePrepared!({ commandId: 'TEST-missing-task', operation: 'task.update',
    payload: { taskId: 'TEST-missing', subject: 'TEST rejected' } });
  assert.equal(receipt.phase, 'rejected');
  assert.equal(rejected.applies(), 1);
  assert.equal(rejected.calls.length, 0);
  const member = preparedFixture(t);
  assert.equal((await member.owner.connect('alice').executePrepared!(member.edit)).phase, 'completed');
  assert.equal(member.calls.length, 0);
  const offline = preparedFixture(t, { live: false });
  assert.equal((await offline.human.executePrepared!(offline.edit)).phase, 'completed');
  assert.equal(offline.calls.length, 0);
  const response = await member.owner.connect('alice').executePrepared!({ commandId: 'TEST-user-reply',
    operation: 'message.send', payload: { to: 'user', text: 'TEST original human reply' } });
  assert.equal(response.phase, 'completed');
  assert.equal(member.calls.length, 0);
});

test('the actual complete notification preflight still rejects once after selected material succeeds', async t => {
  let allowed = true;
  const f = preparedFixture(t, { inputPreflight: () => allowed });
  const before = f.store.productFingerprint(f.binding.teamName);
  const pending = f.human.executePrepared!(f.edit);
  allowed = false;
  f.release();
  assert.equal((await pending).phase, 'rejected');
  await f.owner.settlePreparedCommands();
  assert.equal(f.store.productFingerprint(f.binding.teamName), before);
  assert.equal(f.applies(), 1);
  assert.equal(f.plan.load(f.captured[0]!), undefined);
});

test('a prepared owner retracts original saved deliveries without material and finishes without joining itself', async t => {
  let unavailable = false;
  const f = preparedFixture(t, { inputPreflight() {
    if (unavailable) throw new Error('TEST original credentials unavailable');
    return true;
  } });
  const command: TeamCommand = { commandId: 'TEST-prepared-delete', operation: 'task.lifecycle',
    payload: { taskId: f.taskId, action: 'delete' } };
  await assert.rejects(f.human.executePrepared!(command), hold);
  await f.owner.settlePreparedCommands();
  const before = f.human.lookup(command.commandId)!;
  assert.equal(before.phase, 'held');
  assert.equal(f.applies(), 1);
  unavailable = true;
  let lookups = 0;
  const runtime: TeamRuntimeDeliveryPort = {
    fingerprintDelivery: deliveryFingerprint,
    async admitDelivery() { assert.fail('retraction cannot admit a new input'); },
    async lookupDelivery(intent) {
      lookups++;
      assert.equal(f.owner.authorizeDeliveryIntent(intent, 'control'), true);
      const { backendId, teamId, runId, memberId, generation } = intent.binding;
      return { inputId: intent.inputId, outcome: 'not_admitted', receipt: {
        schemaVersion: 1, inputId: intent.inputId, binding: { backendId, teamId, runId, memberId, generation },
        fingerprint: deliveryFingerprint(intent), operationRef: 'TEST-' + intent.inputId, phase: 'cancelled',
      } };
    },
    async cancelDelivery() { assert.fail('a settled original cannot be cancelled again'); },
  };
  assert.deepEqual(await f.owner.resumeTaskCommands(runtime), [{ commandId: command.commandId, outcome: 'completed' }]);
  await f.owner.settlePreparedCommands();
  assert.equal(lookups, 1);
  assert.equal(f.applies(), 1);
  assert.equal(f.calls.length, 0);
  const completed = f.human.lookup(command.commandId)!;
  assert.equal(completed.phase, 'completed');
  assert.equal(completed.createdAt, before.createdAt);
  assert.deepEqual(completed.effects, before.effects);
  assert.deepEqual(await f.owner.resumeTaskCommands(runtime), []);
  assert.equal(lookups, 1);
});

for (const fault of ['task-before-inbox', 'lost-ack'] as const) {
  test('prepared Task ' + fault + ' resumes its actual plan without another policy apply', async t => {
    const f = preparedFixture(t);
    if (fault === 'task-before-inbox') f.plan.failTask = true;
    else f.store.failPhase = 'completed';
    const pending = f.human.executePrepared!(f.edit), refused = assert.rejects(pending, hold);
    f.release();
    await refused;
    await f.owner.settlePreparedCommands();
    const original = f.human.lookup(f.edit.commandId)!;
    assert.equal(original.phase, 'held');
    const resumed = f.owner.resumeTaskCommands();
    if (fault === 'task-before-inbox') { assert.equal(f.calls.length, 2); f.release(1); }
    else assert.equal(f.calls.length, 1, 'the exact saved outbox requires no fresh material');
    assert.deepEqual(await resumed, [{ commandId: f.edit.commandId, outcome: 'completed' }]);
    await f.owner.settlePreparedCommands();
    assert.equal(f.applies(), 1);
    assert.equal(f.inbox('Lead').length, 1);
    assert.equal(f.inbox('Lead')[0]!.messageId, original.effects.messageId);
    assert.equal(f.inbox('Lead')[0]!.timestamp, original.createdAt);
    assert.equal(f.human.pendingDeliveries().filter(row => row.commandId === f.edit.commandId).length, 1);
  });
}

test('another prepared receipt cannot replace captured absence even after its removal', async t => {
  const f = preparedFixture(t), before = f.store.productFingerprint(f.binding.teamName);
  const pending = f.human.executePrepared!(f.edit), refused = assert.rejects(pending, hold);
  const key = 'commands/' + digest(f.edit.commandId) + '.json';
  f.store.write(key, f.captured[0]);
  assert.throws(f.calls[0]!.original, hold);
  rmSync(join(f.root, 'teams', f.binding.teamName, '.host-owner', key));
  assert.throws(f.calls[0]!.original, hold);
  f.release();
  await refused;
  await f.owner.settlePreparedCommands();
  assert.equal(f.human.lookup(f.edit.commandId), undefined);
  assert.equal(f.store.productFingerprint(f.binding.teamName), before);
  assert.equal(f.applies(), 1);
});

test('only a full exact terminal winner may satisfy a suspended original', async t => {
  const f = preparedFixture(t);
  const pending = f.human.executePrepared!(f.edit);
  f.store.write('commands/' + digest(f.edit.commandId) + '.json', f.captured[0]);
  const winner = f.oldHuman.execute(f.edit);
  assert.equal(winner.phase, 'completed');
  const before = f.store.productFingerprint(f.binding.teamName);
  f.release();
  assert.deepEqual(await pending, winner);
  await f.owner.settlePreparedCommands();
  assert.equal(f.store.productFingerprint(f.binding.teamName), before);
  assert.equal(f.inbox('Lead').length, 1);
  assert.equal(f.applies(), 1);
});

test('a recipient generation loss cannot heal while actual Task preparation is suspended', async t => {
  const f = preparedFixture(t), before = f.store.productFingerprint(f.binding.teamName);
  const pending = f.human.executePrepared!(f.edit), refused = assert.rejects(pending, hold);
  const original = f.store.read<{ members: { name: string; delivery?: { generation: string } }[] }>('state.json')!;
  const changed = structuredClone(original);
  changed.members.find(member => member.name === 'Lead')!.delivery!.generation = 'TEST-replacement';
  f.store.write('state.json', changed);
  assert.throws(f.calls[0]!.original);
  f.store.write('state.json', original);
  assert.throws(f.calls[0]!.original, hold);
  f.release();
  await refused;
  await f.owner.settlePreparedCommands();
  assert.equal(f.store.productFingerprint(f.binding.teamName), before);
  assert.equal(f.human.lookup(f.edit.commandId), undefined);
});

test('unconfirmed private work cleanup before handle issuance retains owner debt and leaves a replacement untouched', async t => {
  const f = fixture(t), before = f.store.productFingerprint(f.binding.teamName);
  const actual = f.plan.provisional;
  let replacement = '';
  const mutations: TaskMutationPort = {
    load: receipt => f.plan.load(receipt), prepare: (...args) => f.plan.prepare(...args),
    validate: receipt => f.plan.validate(receipt), publish: receipt => f.plan.publish(receipt),
    provisional: { ...actual, capture(receipt, actor, apply) {
      return actual.capture(receipt, actor, board => {
        const result = apply(board), directory = join(f.root, 'teams', f.binding.teamName, '.host-owner', 'task-work');
        replacement = join(directory, readdirSync(directory)[0]!);
        renameSync(replacement, replacement + '-original');
        mkdirSync(replacement);
        writeFileSync(join(replacement, 'TEST-neighbor'), 'TEST keep replacement');
        return result;
      });
    } },
  };
  const owner = createFilesystemTeamOwner({ ...f.options, taskMutations: mutations,
    prepareInput() { assert.fail('failed capture cannot begin selected preparation'); } });
  await assert.rejects(owner.connect('user').executePrepared!(f.edit), hold);
  await assert.rejects(owner.settlePreparedCommands(), hold);
  assert.equal(readFileSync(join(replacement, 'TEST-neighbor'), 'utf8'), 'TEST keep replacement');
  assert.equal(f.human.lookup(f.edit.commandId), undefined);
  assert.equal(f.store.productFingerprint(f.binding.teamName), before);
});

test('private Task handles reject copies, foreign issuers and a second consumption without poisoning their original', async t => {
  const f = preparedFixture(t), pending = f.human.executePrepared!(f.edit);
  const handle = f.handles[0]!, original = f.captured[0]!, actual = f.plan.provisional;
  const foreign = new TaskEffectPlan(f.root, f.binding.teamName, f.store);
  assert.throws(() => actual.inspect(original, { ...handle }), hold);
  assert.throws(() => foreign.provisional.inspect(original, handle), hold);
  assert.throws(() => actual.inspect({ ...original, commandId: 'TEST-other-command' }, handle), hold);
  assert.doesNotThrow(() => actual.assertCurrent(original, handle));
  const retained = actual.inspect(original, handle);
  assert.equal(retained.rejected, false);
  const retainedResultBytes = Buffer.byteLength(JSON.stringify(retained));
  f.release();
  const completed = await pending;
  await f.owner.settlePreparedCommands();
  assert.throws(() => actual.commit(completed, handle), hold);
  assert.throws(() => actual.inspect(original, handle), hold);
  assert.doesNotThrow(() => actual.dispose(handle));
  assert.equal(f.applies(), 1);
  t.diagnostic(JSON.stringify({ retainedResultBytes,
    durablePlanBytes: Buffer.byteLength(JSON.stringify(f.plan.load(completed))) }));
});

test('prepared message retains the entire actual attachment manifest and does not revive a changed original', async t => {
  const f = preparedFixture(t), bytes = Buffer.from('TEST exact attachment');
  const artifacts = new AttachmentArtifactStore(f.root, f.binding, f.store);
  const uploaded = artifacts.upload({ uploadId: 'TEST-prepared-attachment',
    purpose: { kind: 'message', member: 'bob' },
    attachment: { id: 'TEST-original-file', filename: 'TEST-original.txt', mimeType: 'text/plain', size: bytes.length },
    digest: createHash('sha256').update(bytes).digest('hex'), offset: 0, base64: bytes.toString('base64') });
  assert.ok(uploaded.reference);
  const command: TeamCommand = { commandId: 'TEST-attachment-message', operation: 'message.send',
    payload: { to: 'bob', text: 'TEST exact content', attachments: [uploaded.reference] } };
  const before = f.store.productFingerprint(f.binding.teamName);
  const pending = f.human.executePrepared!(command), refused = assert.rejects(pending, hold);
  assert.deepEqual(f.calls[0]!.input.attachments, [uploaded.reference]);
  const key = 'attachments/' + uploaded.reference.artifactId + '.json';
  const original = f.store.read<{ attachment: { filename: string } }>(key)!;
  const changed = structuredClone(original);
  changed.attachment.filename = 'TEST-later-name.txt';
  f.store.write(key, changed);
  assert.throws(f.calls[0]!.original, hold);
  f.store.write(key, original);
  assert.throws(f.calls[0]!.original, hold);
  f.release();
  await refused;
  await f.owner.settlePreparedCommands();
  assert.equal(f.human.lookup(command.commandId), undefined);
  assert.equal(f.store.productFingerprint(f.binding.teamName), before);
  assert.deepEqual(Buffer.from(artifacts.resolve(uploaded.reference).bytes), bytes);
  assert.equal(f.applies(), 0);
});

test('a failed outer Team fence permanently retires the suspended original after its same directory returns', async t => {
  const f = preparedFixture(t), before = f.store.productFingerprint(f.binding.teamName);
  const pending = f.human.executePrepared!(f.edit);
  void pending.catch(() => {});
  const displaced = f.root + '-TEST-displaced';
  try {
    renameSync(f.root, displaced);
    try { assert.throws(f.calls[0]!.original); }
    finally { renameSync(displaced, f.root); }
    assert.throws(f.calls[0]!.original, hold);
  } finally { f.release(); await pending.catch(() => {}); }
  await assert.rejects(pending, hold);
  await f.owner.settlePreparedCommands();
  assert.equal(f.human.lookup(f.edit.commandId), undefined);
  assert.equal(f.store.productFingerprint(f.binding.teamName), before);
});

test('task byte refusal preserves title, board, inboxes and task plan before publication', t => {
  let limit = 256 * 1024;
  const seen: Parameters<TeamInputPreflight>[0][] = [];
  const f = fixture(t, { inputPreflight(input) {
    seen.push(structuredClone(input)); return Buffer.byteLength(input.content) <= limit;
  } });
  const original = f.human.getTask(f.taskId);
  const before = f.store.productFingerprint(f.binding.teamName);
  const plans = f.store.list('task-plans').length, obligations = f.store.list('task-obligations').length;
  limit = 64 * 1024;
  const receipt = f.human.execute({ commandId: 'TEST-large-title', operation: 'task.update',
    payload: { taskId: f.taskId, subject: '界'.repeat(30_000) } });
  t.diagnostic(JSON.stringify({ phase: receipt.phase,
    productChanged: f.store.productFingerprint(f.binding.teamName) !== before,
    planCreated: f.plan.load(receipt) !== undefined }));
  assert.equal(receipt.phase, 'rejected');
  assert.deepEqual(f.human.getTask(f.taskId), original);
  assert.equal(f.store.productFingerprint(f.binding.teamName), before);
  assert.equal(f.plan.load(receipt), undefined);
  assert.equal(f.store.list('task-plans').length, plans);
  assert.equal(f.store.list('task-obligations').length, obligations);
  assert.ok(seen.some(input => input.binding.memberId === 'Lead-id' && Buffer.byteLength(input.content) > limit));
  assert.equal(readdirSync(f.root, { encoding: 'utf8', recursive: true }).some(name => name.endsWith('.stage')), false);
});

for (const kind of ['start', 'comment', 'answer'] as const) {
  test(`oversized ${kind} notification leaves the original task and every inbox unchanged`, t => {
    let limit = 256 * 1024;
    const seen: Parameters<TeamInputPreflight>[0][] = [];
    const f = fixture(t, { inputPreflight(input) {
      seen.push(structuredClone(input)); return Buffer.byteLength(input.content) <= limit;
    } });
    const text = '界'.repeat(30_000);
    if (kind === 'start') f.human.execute({ commandId: 'TEST-start-details', operation: 'task.update',
      payload: { taskId: f.taskId, description: text } });
    if (kind === 'answer') f.human.execute({ commandId: 'TEST-answer-question', operation: 'task.clarification',
      payload: { taskId: f.taskId, value: 'user' } });
    const original = f.human.getTask(f.taskId);
    const command: TeamCommand = kind === 'start'
      ? { commandId: 'TEST-large-start', operation: 'task.start', payload: { taskId: f.taskId, notification: 'user' } }
      : { commandId: 'TEST-large-' + kind, operation: 'task.comment', payload: { taskId: f.taskId, text,
        ...(kind === 'answer' ? { answerClarificationRequestId: String(original.clarificationRequestId) } : {}) } };
    const before = f.store.productFingerprint(f.binding.teamName);
    const plans = f.store.list('task-plans').length, obligations = f.store.list('task-obligations').length;
    seen.length = 0; limit = 64 * 1024;
    const receipt = f.human.execute(command);
    assert.equal(receipt.phase, 'rejected');
    assert.deepEqual(f.human.getTask(f.taskId), original);
    assert.equal(f.store.productFingerprint(f.binding.teamName), before);
    assert.equal(f.plan.load(receipt), undefined);
    assert.equal(f.store.list('task-plans').length, plans);
    assert.equal(f.store.list('task-obligations').length, obligations);
    assert.ok(seen.some(input => input.binding.memberId === 'alice-id' && Buffer.byteLength(input.content) > limit));
    assert.equal(readdirSync(f.root, { encoding: 'utf8', recursive: true }).some(name => name.endsWith('.stage')), false);
  });
}

test('a later oversized reassignment recipient rejects the whole canonical notification batch', t => {
  let enforce = false;
  const seen: string[] = [];
  const f = fixture(t, { inputPreflight(input) {
    if (enforce) seen.push(input.binding.memberId);
    return Buffer.byteLength(input.content) <= (enforce && input.binding.memberId === 'bob-id' ? 64 * 1024 : 256 * 1024);
  } });
  f.owner.connect('alice').execute({ commandId: 'TEST-agent-long-title', operation: 'task.update',
    payload: { taskId: f.taskId, subject: '界'.repeat(30_000) } });
  const before = f.store.productFingerprint(f.binding.teamName);
  enforce = true;
  const receipt = f.human.execute({ commandId: 'TEST-batch-overflow', operation: 'task.assign',
    payload: { taskId: f.taskId, owner: 'bob' } });
  assert.equal(receipt.phase, 'rejected');
  assert.equal(f.store.productFingerprint(f.binding.teamName), before);
  assert.equal(f.human.getTask(f.taskId).owner, 'alice');
  assert.equal(f.plan.load(receipt), undefined);
  assert.ok(seen.indexOf('alice-id') >= 0 && seen.indexOf('alice-id') < seen.indexOf('bob-id'));
  assert.equal(readdirSync(f.root, { encoding: 'utf8', recursive: true }).some(name => name.endsWith('.stage')), false);
});

test('preflight authority errors stay held and do not become known Task policy rejections', t => {
  let changed = false;
  const f = fixture(t, { inputPreflight() {
    if (changed) throw new TeamOwnerError('forbidden'); return true;
  } });
  const before = f.store.productFingerprint(f.binding.teamName);
  changed = true;
  assert.throws(() => f.human.execute(f.edit), hold);
  const receipt = f.human.lookup(f.edit.commandId)!;
  assert.equal(receipt.phase, 'held'); assert.equal(f.plan.load(receipt), undefined);
  assert.equal(f.store.productFingerprint(f.binding.teamName), before);
  assert.equal(readdirSync(f.root, { encoding: 'utf8', recursive: true }).some(name => name.endsWith('.stage')), false);
});

test('large non-notifying fields and offline members keep their existing product behavior', t => {
  const text = '界'.repeat(30_000);
  const live = fixture(t, { inputPreflight: input => Buffer.byteLength(input.content) <= 64 * 1024 });
  assert.equal(live.human.execute({ commandId: 'TEST-long-description', operation: 'task.update',
    payload: { taskId: live.taskId, description: text } }).phase, 'completed');
  assert.equal(live.human.getTask(live.taskId).description, text);
  const offline = fixture(t, { live: false, inputPreflight() { assert.fail('offline inbox is product-only'); } });
  assert.equal(offline.human.execute({ commandId: 'TEST-offline-title', operation: 'task.update',
    payload: { taskId: offline.taskId, subject: text } }).phase, 'completed');
  assert.equal(offline.human.getTask(offline.taskId).subject, text);
  assert.deepEqual(offline.human.pendingDeliveries(), []);
});

for (const stage of ['before-lookup', 'before-cancel', 'before-lookup-proof', 'before-cancel-proof'] as const) {
  test(`loaded task notifications remain held ${stage} without publishing retraction effects`, async t => {
    let enforce = false;
    const f = fixture(t, { inputPreflight(input) {
      return Buffer.byteLength(input.content) <= (enforce && input.binding.memberId === 'bob-id' ? 64 * 1024 : 256 * 1024);
    } });
    f.human.execute({ commandId: 'TEST-long-dependent', operation: 'task.create',
      payload: { subject: '界'.repeat(30_000), owner: 'bob', blockedBy: [f.taskId] } });
    const command: TeamCommand = { commandId: 'TEST-delete-blocker', operation: 'task.lifecycle',
      payload: { taskId: f.taskId, action: 'delete' } };
    assert.throws(() => f.human.execute(command), hold);
    const receipt = f.human.lookup(command.commandId)!;
    const plan = f.plan.load(receipt)!;
    assert.ok(plan.notifications.some(row => row.member === 'bob' && Buffer.byteLength(row.content) > 64 * 1024));
    const key = `task-obligations/${digest(command.commandId)}.json`;
    const original = f.store.read<{ retractions: { intent: DeliveryIntent }[] }>(key)!;
    assert.ok(original.retractions.length > 0, 'real deletion combines original cancellation and a dependent wakeup');
    const before = f.store.productFingerprint(f.binding.teamName);
    const obligations = JSON.stringify(original), planBytes = JSON.stringify(plan);
    const outbox = JSON.stringify(f.store.list('outbox'));
    let lookups = 0, cancellations = 0;
    const gate = Promise.withResolvers<DeliveryAdmission>();
    const cancelled = (intent: DeliveryIntent): DeliveryAdmission => {
      const { backendId, teamId, runId, memberId, generation } = intent.binding;
      return { inputId: intent.inputId, outcome: 'not_admitted', receipt: {
        schemaVersion: 1, inputId: intent.inputId, binding: { backendId, teamId, runId, memberId, generation },
        fingerprint: deliveryFingerprint(intent), operationRef: 'TEST-' + intent.inputId, phase: 'cancelled',
      } };
    };
    const port: TeamRuntimeDeliveryPort = {
      fingerprintDelivery: deliveryFingerprint,
      async admitDelivery() { assert.fail('task recovery cannot admit a replacement input'); },
      async lookupDelivery(intent) {
        lookups++;
        return stage === 'before-cancel-proof' ? { inputId: intent.inputId, outcome: 'unknown' } : gate.promise;
      },
      async cancelDelivery() { cancellations++; return gate.promise; },
    };
    if (stage === 'before-lookup') enforce = true;
    const resumed = f.owner.resumeTaskCommands(port);
    if (stage !== 'before-lookup') {
      const entered = () => stage === 'before-cancel-proof' ? cancellations === 1 : lookups === 1;
      const deadline = performance.now() + 2000;
      try {
        while (!entered() && performance.now() < deadline) await new Promise<void>(done => setImmediate(done));
        assert.ok(entered(), 'the original controlled Runtime boundary was reached');
        enforce = true;
      } finally {
        const intent = original.retractions[0]!.intent;
        gate.resolve(stage === 'before-cancel' ? { inputId: intent.inputId, outcome: 'unknown' } : cancelled(intent));
      }
    }
    assert.deepEqual(await resumed, [{ commandId: command.commandId, outcome: 'held' }]);
    assert.equal(lookups, stage === 'before-lookup' ? 0 : 1);
    assert.equal(cancellations, stage === 'before-cancel-proof' ? 1 : 0);
    assert.equal(f.store.productFingerprint(f.binding.teamName), before);
    assert.equal(JSON.stringify(f.store.read(key)), obligations);
    assert.equal(JSON.stringify(f.plan.load(receipt)), planBytes);
    assert.equal(JSON.stringify(f.store.list('outbox')), outbox);
    assert.equal(f.human.lookup(command.commandId)!.phase, 'held');
  });
}

/** The examples are consumed as tool inputs, not only checked for familiar text. */
function examples(text: string): { name: string; args: Record<string, unknown> }[] {
  const found = [
    ...text.matchAll(
      /\b(task_get|task_start|task_add_comment|task_complete|message_send|group_chat_list|group_chat_create|group_chat_send|group_chat_react)\s+(\{[^\n]*\})/g
    ),
  ];
  assert.ok(found.length, 'The notice must include concrete tool examples');
  return found.map((match) => ({
    name: match[1]!,
    args: JSON.parse(match[2]!) as Record<string, unknown>,
  }));
}

for (const kind of ['assignment', 'comment', 'dependency'] as const) {
  test(`${kind} wakeup examples execute through the captured Host MCP schemas`, (t) => {
    const f = fixture(t);
    let member = 'alice';
    if (kind === 'comment')
      f.human.execute({
        commandId: 'TEST-comment',
        operation: 'task.comment',
        payload: { taskId: f.taskId, text: 'Please check the acceptance criteria.' },
      });
    if (kind === 'dependency') {
      member = 'bob';
      f.human.execute({
        commandId: 'TEST-blocked',
        operation: 'task.create',
        payload: { subject: 'Dependent task', owner: member, blockedBy: [f.taskId] },
      });
      f.human.execute({
        commandId: 'TEST-complete-blocker',
        operation: 'task.lifecycle',
        payload: { taskId: f.taskId, action: 'complete' },
      });
    }
    const notice = f.inbox(member).at(-1)!;
    assert.doesNotMatch(notice.text, /SendMessage|teamName:|from:|actor:/);
    const tools = createTeamMcpTools(f.owner.connect(member));
    const calls = examples(notice.text);
    assert.ok(
      calls.some((call) => call.name === (kind === 'comment' ? 'task_add_comment' : 'task_get'))
    );
    if (kind === 'assignment') assert.ok(calls.some((call) => call.name === 'message_send'));
    for (const [index, call] of calls.entries()) {
      assert.equal(Object.hasOwn(call.args, 'teamName'), false);
      assert.equal(Object.hasOwn(call.args, 'actor'), false);
      assert.equal(Object.hasOwn(call.args, 'from'), false);
      if (call.name !== 'task_get') {
        assert.equal(
          typeof call.args.commandId,
          'string',
          'Every write advertises an idempotency key'
        );
        call.args.commandId = `TEST-example-${kind}-${index}`;
      }
      if (call.name === 'message_send') call.args.to = 'Lead';
      const result = tools.call(call.name, call.args);
      assert.notEqual(result.isError, true, `${call.name} example must be executable`);
      assert.deepEqual(
        tools.call(call.name, call.args),
        result,
        'Retry retains the original result'
      );
    }
  });
}

test('lead and member group briefings use captured group tool schemas', async (t) => {
  const f = fixture(t);
  const accepted: string[] = [];
  const tools = createTeamMcpTools({
    ...f.owner.connect('alice'),
    groups: {
      async list() {
        accepted.push('list');
        return [];
      },
      async execute(_id, request) {
        accepted.push(request.operation);
        return request;
      },
      lookup() {
        return null;
      },
    },
  });
  const leadQueries = f.owner.connect('Lead').readQueries;
  const memberQueries = f.owner.connect('alice').readQueries;
  assert.ok(leadQueries);
  assert.ok(memberQueries?.memberBriefing);
  const lead = await leadQueries.leadBriefing();
  const member = await memberQueries.memberBriefing({
    includeActiveProcesses: false,
  });
  for (const briefing of [lead, member]) {
    assert.doesNotMatch(briefing, /group_chat_(?:list|react)\(teamName, from/);
    const calls = examples(briefing).filter((call) => call.name.startsWith('group_chat_'));
    assert.equal(
      calls.length,
      4,
      'Create, list, send and acknowledge must all match the captured tools'
    );
    for (const [index, call] of calls.entries()) {
      if (call.name !== 'group_chat_list') call.args.commandId = `TEST-group-example-${index}`;
      if (call.args.groupChatId) call.args.groupChatId = '10000000-0000-4000-8000-000000000001';
      if (call.args.messageId) call.args.messageId = '20000000-0000-4000-8000-000000000001';
      assert.notEqual((await tools.callAsync(call.name, call.args)).isError, true);
    }
  }
  assert.deepEqual(accepted.sort(), [
    'create.agent',
    'create.agent',
    'list',
    'list',
    'reaction.ack',
    'reaction.ack',
    'send',
    'send',
  ]);
});

test('human task edits notify the live canonical lead once with retained receipt identity', (t) => {
  const f = fixture(t);
  const receipt = f.human.execute(f.edit);
  assert.equal(receipt.phase, 'completed');
  const messages = f.inbox('Lead');
  assert.equal(messages.length, 1);
  assert.equal(messages[0]!.messageId, receipt.effects.messageId);
  assert.equal(messages[0]!.timestamp, receipt.createdAt);
  assert.equal(messages[0]!.from, 'user');
  assert.match(messages[0]!.text, /title, description/);
  assert.match(messages[0]!.text, /Corrected task/);
  assert.equal(f.human.getTask(f.taskId).description, '');
  const delivery = f.human.pendingDeliveries().filter((row) => row.commandId === f.edit.commandId);
  assert.equal(delivery.length, 1);
  assert.equal(delivery[0]!.binding.memberId, 'Lead-id');
  assert.equal(delivery[0]!.messageId, receipt.effects.messageId);
  const bytes = readFileSync(f.inboxPath('Lead'), 'utf8');
  assert.deepEqual(f.reopen().connect('user').execute(f.edit), receipt);
  assert.equal(readFileSync(f.inboxPath('Lead'), 'utf8'), bytes);
});

test('human group association edits notify the live lead and replay without duplicating delivery', (t) => {
  const f = fixture(t);
  const groupId = '10000000-0000-4000-8000-000000000001';
  writeFileSync(
    join(f.root, 'teams', f.binding.teamName, 'group-chats.json'),
    JSON.stringify({
      version: 1,
      groups: [{
        id: groupId,
        name: 'TEST task group',
        createdAt: '2026-10-27T00:00:00.000Z',
        archivedAt: null,
        membership: { kind: 'auto', excludedMemberNames: [] },
      }],
    })
  );
  const edits = [
    { commandId: 'TEST-link-group', groupChatId: groupId, notice: 'group chat set' },
    { commandId: 'TEST-clear-group', groupChatId: null, notice: 'group chat cleared' },
  ] as const;
  const commands: { command: TeamCommand; receipt: CommandReceipt }[] = [];
  for (const edit of edits) {
    const command: TeamCommand = {
      commandId: edit.commandId,
      operation: 'task.update',
      payload: { taskId: f.taskId, groupChatId: edit.groupChatId },
    };
    const receipt = f.human.execute(command);
    assert.equal(receipt.phase, 'completed');
    const task = f.human.getTask(f.taskId);
    assert.equal(task.subject, 'Original task');
    assert.equal(task.description, 'Original details');
    assert.equal(task.groupChatId, edit.groupChatId ?? undefined);
    const messages = f.inbox('Lead').filter((row) => row.messageId === receipt.effects.messageId);
    assert.equal(messages.length, 1);
    assert.ok(messages[0]!.text.includes(`(changed: ${edit.notice}).`));
    assert.equal(messages[0]!.timestamp, receipt.createdAt);
    const delivery = f.human.pendingDeliveries().filter((row) => row.commandId === edit.commandId);
    assert.equal(delivery.length, 1);
    assert.equal(delivery[0]!.binding.memberId, 'Lead-id');
    assert.equal(delivery[0]!.messageId, receipt.effects.messageId);
    commands.push({ command, receipt });
  }
  const bytes = readFileSync(f.inboxPath('Lead'), 'utf8');
  const reopened = f.reopen().connect('user');
  for (const { command, receipt } of commands) {
    assert.deepEqual(reopened.execute(command), receipt);
    assert.equal(reopened.pendingDeliveries().filter((row) => row.commandId === command.commandId).length, 1);
  }
  assert.equal(reopened.getTask(f.taskId).groupChatId, undefined);
  assert.equal(readFileSync(f.inboxPath('Lead'), 'utf8'), bytes);
});

test('human edit by an existing short task ref retains canonical task resolution and notice', (t) => {
  const f = fixture(t);
  const task = f.human.getTask(f.taskId);
  const displayId = task.displayId;
  assert.ok(typeof displayId === 'string' && displayId.length > 0);
  const receipt = f.human.execute({
    commandId: 'TEST-short-edit',
    operation: 'task.update',
    payload: { taskId: displayId, subject: 'Edited by short ref' },
  });
  assert.equal(receipt.phase, 'completed');
  assert.equal(f.human.getTask(f.taskId).subject, 'Edited by short ref');
  assert.equal(f.inbox('Lead')[0]!.messageId, receipt.effects.messageId);
});

for (const mode of ['agent', 'offline', 'missing-lead'] as const) {
  test(`${mode} edit preserves task changes without a synthetic lead wakeup`, (t) => {
    const f = fixture(t, { live: mode !== 'offline', lead: mode !== 'missing-lead' });
    const writer = mode === 'agent' ? f.owner.connect('alice') : f.human;
    assert.equal(writer.execute(f.edit).phase, 'completed');
    assert.equal(f.human.getTask(f.taskId).subject, 'Corrected task');
    assert.equal(f.inbox('Lead').length, 0);
    assert.equal(
      f.human.pendingDeliveries().filter((row) => row.commandId === f.edit.commandId).length,
      0
    );
  });
}

for (const fault of ['task-before-inbox', 'lost-ack'] as const) {
  test(`task edit ${fault} recovery publishes only the original notice and delivery`, async (t) => {
    const f = fixture(t);
    if (fault === 'task-before-inbox') f.plan.failTask = true;
    else f.store.failPhase = 'completed';
    assert.throws(() => f.human.execute(f.edit), hold);
    const original = f.human.lookup(f.edit.commandId)!;
    assert.equal(f.human.getTask(f.taskId).subject, 'Corrected task');
    if (fault === 'task-before-inbox') assert.equal(f.inbox('Lead').length, 0);
    const reopened = f.reopen();
    assert.deepEqual(await reopened.resumeTaskCommands(), [
      { commandId: f.edit.commandId, outcome: 'completed' },
    ]);
    const receipt = reopened.connect('user').execute(f.edit);
    assert.equal(receipt.phase, 'completed');
    assert.equal(f.inbox('Lead').length, 1);
    assert.equal(f.inbox('Lead')[0]!.messageId, original.effects.messageId);
    assert.equal(f.inbox('Lead')[0]!.timestamp, original.createdAt);
    assert.equal(
      reopened
        .connect('user')
        .pendingDeliveries()
        .filter((row) => row.commandId === f.edit.commandId).length,
      1
    );
  });
}

for (const change of ['stopped', 'replacement'] as const) {
  test(`prepared edit notice cannot wake a ${change} Team delivery`, async (t) => {
    const f = fixture(t);
    f.plan.failTask = true;
    assert.throws(() => f.human.execute(f.edit), hold);
    const state = f.store.read<{ members: { delivery?: { generation: string } }[] }>('state.json')!;
    for (const member of state.members) {
      if (change === 'stopped') delete member.delivery;
      else if (member.delivery) member.delivery.generation = 'replacement';
    }
    f.store.write('state.json', state);
    const reopened = f.reopen();
    assert.deepEqual(await reopened.resumeTaskCommands(), [
      { commandId: f.edit.commandId, outcome: 'held' },
    ]);
    assert.equal(f.inbox('Lead').length, 0);
    assert.equal(
      reopened
        .connect('user')
        .pendingDeliveries()
        .filter((row) => row.commandId === f.edit.commandId).length,
      0
    );
  });
}

for (const change of ['lead', 'missing-lead', 'description'] as const) {
  test(`unplanned prepared edit holds after original ${change} snapshot changes`, (t) => {
    const f = fixture(t);
    f.store.failPhase = 'prepared';
    assert.throws(() => f.human.execute(f.edit), /TEST interrupted edit receipt/);
    assert.equal(f.human.lookup(f.edit.commandId)?.phase, 'prepared');
    const path =
      change === 'description'
        ? join(f.root, 'tasks', f.binding.teamName, `${f.taskId}.json`)
        : join(f.root, 'teams', f.binding.teamName, 'config.json');
    const value = JSON.parse(readFileSync(path, 'utf8')) as {
      description?: string;
      members?: { name: string; agentType: string }[];
    };
    if (change === 'description') value.description = 'A newer edit must not be overwritten';
    else
      for (const member of value.members!)
        member.agentType =
          change === 'lead' && member.name === 'bob' ? 'team-lead' : 'general-purpose';
    writeFileSync(path, JSON.stringify(value));
    const bytes = readFileSync(path, 'utf8');
    assert.throws(() => f.reopen().connect('user').execute(f.edit), hold);
    assert.equal(readFileSync(path, 'utf8'), bytes);
    assert.equal(f.inbox('Lead').length, 0);
    assert.equal(f.inbox('bob').length, 0);
  });
}

test('unchanged prepared edit can still finish against its original live lead', (t) => {
  const f = fixture(t);
  f.store.failPhase = 'prepared';
  assert.throws(() => f.human.execute(f.edit), /TEST interrupted edit receipt/);
  const original = f.human.lookup(f.edit.commandId)!;
  const receipt = f.reopen().connect('user').execute(f.edit);
  assert.equal(receipt.phase, 'completed');
  assert.equal(f.inbox('Lead')[0]!.messageId, original.effects.messageId);
});
