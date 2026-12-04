import { groupMutationSchema } from '../dist/group-chats/operations.js';
import { DEFAULT_TEAM_GROUP_CHAT_ID } from '../dist/group-chats/contracts.js';
import { groupInboundText } from '../dist/group-chats/groupDelivery.js';
import { createTeamGroupChatsFeature } from '../dist/group-chats/createTeamGroupChatsFeature.js';
import {
  groupReceiptFingerprint,
  validateGroupCommandReceipt,
} from '../dist/group-chats/groupCommandRecords.js';
import {
  readGroupList,
  readGroupReaction,
  readGroupCommand,
} from '../dist/group-chats/publicValues.js';
import { readGroupRuntime, selectCurrentGroupEntry } from '../dist/composition/readGroupRuntime.js';
import { preflightMemberInput } from '../dist/composition/runtimeDeliveryPort.js';
import { createHostGroupComposition } from '../dist/composition/createHostGroupComposition.js';
import { capturedTeam } from '../dist/composition/runtimeCaptureSource.js';
import { createMemberObservation, qualifyMemberObservation } from '../dist/composition/createMemberEntry.js';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { FileTeamRuntimeBindings } from '../dist/adapters/team/FileTeamRuntimeBindings.js';
import { captureMemberProviderAuthority } from '../dist/composition/captureMemberProviderAuthority.js';
import { captureNativeInputAuthority } from '../dist/composition/captureNativeInputAuthority.js';
import { emptySession } from '../dist/runtime/sessionState.js';
import { deliveryFingerprint, runtimeDigest } from '../dist/runtime/identity.js';
import type { HostedTeam } from '../dist/composition/MemberEntry.js';
import type { RuntimeMemberProfile } from '../dist/composition/runtimeProfile.js';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { FileRuntimeStore } from '../dist/adapters/runtime/FileRuntimeStore.js';
import { RuntimeOwner } from '../dist/runtime/RuntimeOwner.js';
import { OwnerBackupResourceAccess } from '../dist/adapters/lifecycle/OwnerBackupResourceAccess.js';
import { createTeamMcpTools } from '../dist/mcp/tools.js';
import { formatToolResult } from '../dist/mcp/toolDefinition.js';
import { parseGroupRegistry } from '../dist/group-chats/storageSchema.js';
import { digest } from '../dist/team/identity.js';
import { teamCommandPath, validateCommandEntry } from '../dist/team/commandEntries.js';
import type { GroupMutation } from '../dist/group-chats/operations.js';
import type { GroupCommandReceipt } from '../dist/group-chats/groupCommandRecords.js';
import type { GroupMessage } from '../dist/group-chats/message.js';
import type { ImmutableDelivery } from '../dist/team/contracts.js';
import type { GroupChatStorage } from '../dist/group-chats/storage.js';
import { GroupChatError } from '../dist/group-chats/model.js';
import type { GroupChat } from '../dist/group-chats/model.js';
const id = '10000000-0000-4000-8000-000000000001';
const postId = '20000000-0000-4000-8000-000000000001';
const replyId = '30000000-0000-4000-8000-000000000001';
const guard = { before() {}, inside() {} };
function fixture(t: TestContext, memberNames: string[] = ['lead', 'alice']) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-host-groups-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const binding = { backendId: 'TEST-owner', teamId: 'TEST-team', teamName: 'test-team' };
  const members = memberNames.map((name, index) => ({
    memberId: name,
    name,
    role: index === 0 ? ('lead' as const) : ('member' as const),
    delivery: { ...binding, memberId: name, runId: 'TEST-run', generation: '1' },
  }));
  const inputBytes = new Map<string, number | undefined>(memberNames.map((name) => [name, 64 * 1024]));
  const preflightInputs: Pick<ImmutableDelivery, 'binding' | 'content' | 'attachments'>[] = [];
  const options = {
    root,
    inputPreflight(input: Pick<ImmutableDelivery, 'binding' | 'content' | 'attachments'>) {
      preflightInputs.push(structuredClone(input));
      return Buffer.byteLength(input.content, 'utf8') <= (inputBytes.get(input.binding.memberId) ?? 0);
    },
    binding,
    members,
    grants: [
      {
        principalId: 'human',
        memberName: 'user',
        permissions: ['read', 'task.write', 'message.write', 'admin'] as const,
      },
      ...members.map((member) => ({
        principalId: member.name,
        memberName: member.name,
        permissions: ['read', 'task.write', 'message.write'] as const,
      })),
    ].map((grant) => ({ ...grant, permissions: [...grant.permissions] })),
  };
  const owner = createFilesystemTeamOwner(options),
    store = new TeamOwnerStore(root, binding.teamName);
  const runtime = {
    inputBytes,
    async getRun(name: string) {
      const member = members.find((member) => member.name === name);
      const inputBytes = runtime.inputBytes.get(name);
      return member
        ? {
            provider: 'host' as const,
            protocolVersion: 1 as const,
            groupReactionProtocolVersion: 1 as const,
            binding: member.delivery,
            runKey: 'TEST-original-' + name,
            ...(inputBytes === undefined ? {} : { inputBytes }),
            isCurrent: async () => true,
          }
        : null;
    },
  };
  const human = owner.groupCommands('human', runtime),
    agent = owner.groupCommands('alice', runtime);
  const create: GroupMutation = {
    operation: 'create',
    id,
    name: 'Release',
    selectedMemberNames: ['lead', 'alice'],
    excludedMemberNames: [],
    autoIncludeNewMembers: false,
  };
  const send: GroupMutation = {
    operation: 'send',
    groupChatId: id,
    messageId: postId,
    text: 'Original human group post',
    summary: '  exact summary  ',
  };
  const inbox = (name: string) =>
    JSON.parse(
      readFileSync(join(root, 'teams', binding.teamName, 'inboxes', name + '.json'), 'utf8')
    ) as GroupMessage[];
  const outbox = () =>
    readdirSync(join(store.directory, 'outbox')).filter((name) => name.endsWith('.json'));
  return {
    root,
    binding,
    options,
    owner,
    store,
    runtime,
    preflightInputs,
    human,
    agent,
    create,
    send,
    inbox,
    outbox,
  };
}
test('NUL group messages and summaries are rejected before receipts or inbox writes', async (t) => {
  const f = fixture(t);
  await f.human.execute('TEST-create', f.create, guard);
  const base = {
    teamName: f.binding.teamName,
    groupChatId: id,
    messageId: postId,
    text: 'ordinary',
  };
  const cases = [
    { label: 'text', input: { ...base, text: 'hello\0world' } },
    { label: 'summary', input: { ...base, summary: 'bad\0summary' } },
  ];
  // The native MCP and Host command schemas must refuse before recording any intent.
  for (const { label, input } of cases) {
    assert.equal(groupMutationSchema.safeParse({ operation: 'send', ...input }).success, false);
    await assert.rejects(
      f.human.execute('TEST-nul-' + label, { operation: 'send', ...input }, guard)
    );
    assert.equal(
      f.store.fenced(() => f.store.read(teamCommandPath('TEST-nul-' + label))),
      undefined
    );
  }

  // The direct group service also has an admission fence when called without MCP.
  const direct = createTeamGroupChatsFeature(
    {} as Parameters<typeof createTeamGroupChatsFeature>[0],
    {} as Parameters<typeof createTeamGroupChatsFeature>[1]
  );
  for (const { input } of cases)
    await assert.rejects(direct.send(input), /Invalid message/);
});

test('Host groups use original receipts/outboxes, exact physical envelopes and canonical replay without fanout', async (t) => {
  const f = fixture(t);
  await f.human.execute('TEST-create', f.create, guard);
  const first = await f.human.execute('TEST-send', f.send, guard);
  assert.equal(first.phase, 'completed');
  assert.equal(f.outbox().length, 2);
  const canonical = f.inbox('user');
  assert.equal(canonical.length, 1);
  assert.equal(canonical[0]!.groupMessageId, postId);
  assert.equal(canonical[0]!.source, 'user_sent');
  assert.equal(canonical[0]!.summary, '  exact summary  ');
  for (const name of ['lead', 'alice']) {
    const physical = f.inbox(name)[0]!;
    assert.notEqual(physical.messageId, postId);
    assert.equal(physical.groupMessageId, postId);
    assert.equal(physical.groupRunKey, 'TEST-original-' + name);
    assert.equal(physical.to, name);
    assert.equal(physical.summary, '  exact summary  ');
  }
  const before = f
    .outbox()
    .map((name) => readFileSync(join(f.store.directory, 'outbox', name), 'utf8'));
  assert.deepEqual(await f.human.execute('TEST-send', f.send, guard), first);
  await f.human.execute('TEST-transport-retry', f.send, guard);
  assert.equal(f.inbox('user').length, 1);
  assert.equal(f.inbox('alice').length, 1);
  assert.deepEqual(
    f.outbox().map((name) => readFileSync(join(f.store.directory, 'outbox', name), 'utf8')),
    before
  );
  const command = f.store.fenced(
    () => f.store.read<GroupCommandReceipt>(teamCommandPath('TEST-send'))!
  );
  assert.equal(validateCommandEntry(command).commandId, 'TEST-send');
  assert.equal(command.deliveries.length, 2);
  assert.ok(
    command.deliveries.every(
      (row) => !('message' in row) && /^[a-f0-9]{64}$/.test(row.messageDigest)
    )
  );
  const pending = f.owner.connect('human').pendingDeliveries();
  assert.equal(pending.length, 2);
  assert.ok(pending.every((row) => row.content.includes('group_chat_send')));
  await assert.rejects(
    f.human.execute('TEST-send', { ...f.send, text: 'Changed' }, guard),
    /conflict/
  );
});
test('newer completed group post prevents stale canonical inbox restore while the current snapshot remains restorable', async (t) => {
  const f = fixture(t);
  await f.human.execute('TEST-create', f.create, guard);
  const first = await f.human.execute('TEST-send', f.send, guard);
  assert.equal(first.phase, 'completed');
  const resource = new OwnerBackupResourceAccess(f.store, f.binding);
  const path = `teams/${f.binding.teamName}/inboxes/user.json`;
  const original = resource.capture(path);
  const reply = await f.agent.execute(
    'TEST-reply',
    {
      operation: 'send',
      groupChatId: id,
      messageId: replyId,
      text: 'Newer actual group reply',
      relayOfMessageId: f.inbox('alice')[0]!.messageId!,
    },
    guard
  );
  assert.equal(reply.phase, 'completed');
  assert.deepEqual(
    f.inbox('user').map((row) => row.groupMessageId),
    [postId, replyId]
  );
  const current = resource.capture(path);
  const originalReceipts = f.store.fenced(() => f.store.list('commands'));
  const originalDeliveries = f
    .outbox()
    .map((name) => readFileSync(join(f.store.directory, 'outbox', name), 'utf8'));
  const originalPeerInboxes = ['lead', 'alice'].map((name) => f.inbox(name));
  unlinkSync(join(f.root, path));
  assert.equal(resource.restoreMissing(path, original.bytes, original.proof), 'held');
  assert.equal(existsSync(join(f.root, path)), false);
  assert.notEqual(current.proof.ownerVersion, original.proof.ownerVersion);
  assert.equal(resource.restoreMissing(path, current.bytes, current.proof), 'restored');
  assert.deepEqual(readFileSync(join(f.root, path)), current.bytes);
  assert.deepEqual(
    f.store.fenced(() => f.store.list('commands')),
    originalReceipts
  );
  assert.deepEqual(
    f.outbox().map((name) => readFileSync(join(f.store.directory, 'outbox', name), 'utf8')),
    originalDeliveries
  );
  assert.deepEqual(
    ['lead', 'alice'].map((name) => f.inbox(name)),
    originalPeerInboxes
  );
  assert.deepEqual(f.human.lookup('TEST-send'), first);
  assert.deepEqual(f.agent.lookup('TEST-reply'), reply);
});

for (const phase of ['prepared', 'held'] as const) {
  test(`a ${phase} original group send holds canonical inbox backup and restore without replay`, async (t) => {
    const f = fixture(t);
    await f.human.execute('TEST-create', f.create, guard);
    await f.human.execute('TEST-send', f.send, guard);
    const resource = new OwnerBackupResourceAccess(f.store, f.binding);
    const path = `teams/${f.binding.teamName}/inboxes/user.json`;
    const original = resource.capture(path);
    let reached!: () => void, release!: () => void;
    const paused = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let refuse = false;
    const commands = f.owner.groupCommands('human', {
      async getRun(name) {
        if (phase === 'prepared') {
          reached();
          await gate;
          throw new Error('TEST-original-runtime-unavailable');
        }
        return f.runtime.getRun(name);
      },
      afterDelivery() {
        refuse = true;
      },
    });
    const pending = commands.execute(
      'TEST-pending-send',
      { ...f.send, messageId: replyId, text: 'Original pending group post' },
      {
        inside() {},
        before() {
          if (refuse) throw new Error('TEST-original-input-lost');
        },
      }
    );
    const settled = assert.rejects(pending, /TEST-original-(runtime-unavailable|input-lost)/);
    try {
      if (phase === 'prepared') await paused;
      else await settled;
      assert.equal(commands.lookup('TEST-pending-send').phase, phase);
      const originalReceipts = f.store.fenced(() => f.store.list('commands'));
      const originalDeliveries = f
        .outbox()
        .map((name) => readFileSync(join(f.store.directory, 'outbox', name), 'utf8'));
      assert.throws(() => resource.capture(path), /hold/);
      unlinkSync(join(f.root, path));
      assert.equal(resource.restoreMissing(path, original.bytes, original.proof), 'held');
      assert.equal(existsSync(join(f.root, path)), false);
      assert.deepEqual(
        f.store.fenced(() => f.store.list('commands')),
        originalReceipts
      );
      assert.deepEqual(
        f.outbox().map((name) => readFileSync(join(f.store.directory, 'outbox', name), 'utf8')),
        originalDeliveries
      );
    } finally {
      release();
      await settled;
    }
  });
}

test('human first-ID creation, archived replay and agent physical acknowledgement retain original semantics', async (t) => {
  const f = fixture(t);
  const created = await f.human.execute('TEST-create', f.create, guard);
  const replayed = await f.human.execute(
    'TEST-other-create',
    { ...f.create, name: 'Changed' },
    guard
  );
  assert.equal(created.phase, 'completed');
  assert.equal(replayed.phase, 'completed');
  assert.ok('result' in created && 'result' in replayed);
  assert.deepEqual(replayed.result, created.result);
  await f.human.execute('TEST-send', f.send, guard);
  const physical = f.inbox('alice')[0]!;
  const acknowledged = await f.agent.execute(
    'TEST-ack',
    { operation: 'reaction.ack', groupChatId: id, relayOfMessageId: physical.messageId! },
    guard
  );
  assert.equal(acknowledged.phase, 'completed');
  assert.deepEqual(
    await f.human.read('reaction.read', { groupChatId: id, messageId: postId }, guard),
    {
      groupChatId: id,
      messageId: postId,
      actorNames: ['alice'],
      hasUserReacted: false,
      canReact: true,
    }
  );
  await f.agent.execute(
    'TEST-reply',
    {
      operation: 'send',
      groupChatId: id,
      messageId: replyId,
      text: 'Actual group reply',
      relayOfMessageId: physical.messageId!,
    },
    guard
  );
  assert.equal(f.inbox('user').length, 2);
  assert.equal(f.inbox('lead').length, 2);
  assert.equal(f.inbox('alice').length, 1);
  await assert.rejects(
    f.agent.execute(
      'TEST-forged-ack',
      { operation: 'reaction.ack', groupChatId: id, relayOfMessageId: postId },
      guard
    ),
    /physical inbound/
  );
  await f.human.execute(
    'TEST-archive',
    { operation: 'archive', groupChatId: id, archived: true },
    guard
  );
  const replay = await f.human.execute('TEST-create-after-archive', f.create, guard);
  assert.equal(replay.phase, 'completed');
  assert.ok(
    replay.result &&
      typeof replay.result === 'object' &&
      'archivedAt' in replay.result &&
      replay.result.archivedAt
  );
  await assert.rejects(
    f.human.execute(
      'TEST-archived-send',
      { ...f.send, messageId: '40000000-0000-4000-8000-000000000001', text: 'New' },
      guard
    ),
    /archived/i
  );
});
test('revocation between runtime admission and publication holds without canonical or physical writes', async (t) => {
  const f = fixture(t);
  await f.human.execute('TEST-create', f.create, guard);
  let reached!: () => void, release!: () => void;
  const paused = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const commands = f.owner.groupCommands('human', {
    async getRun(name) {
      reached();
      await gate;
      return f.runtime.getRun(name);
    },
  });
  const original = commands.execute('TEST-revoked-send', f.send, guard);
  await paused;
  f.owner.connect('human').revoke('human');
  release();
  await assert.rejects(original, /forbidden/);
  assert.equal(
    f.store.fenced(() => f.store.read('../inboxes/user.json')),
    undefined
  );
  assert.equal(
    f.store.fenced(() => f.store.read('../inboxes/alice.json')),
    undefined
  );
});
test('agent creation rejects fabricated inbox originals and uses exact persisted human DO receipt', async (t) => {
  const f = fixture(t);
  f.owner.connect('human').execute({
    commandId: 'TEST-human-do',
    operation: 'message.send',
    payload: { to: 'alice', text: 'Create a shared group', actionMode: 'do' },
  });
  const source = f.inbox('alice')[0]!.messageId!;
  const request = {
    operation: 'create.agent' as const,
    sourceMessageId: source,
    name: 'Requested',
    selectedMemberNames: ['lead', 'alice'],
  };
  const accepted = await f.agent.execute('TEST-agent-create', request, guard);
  assert.equal(accepted.phase, 'completed');
  const rows = f.inbox('alice');
  rows.push({
    from: 'user',
    to: 'alice',
    messageId: 'TEST-fabricated',
    text: 'Fake',
    timestamp: new Date().toISOString(),
    read: false,
    source: 'user_sent',
  });
  writeFileSync(
    join(f.root, 'teams', f.binding.teamName, 'inboxes', 'alice.json'),
    JSON.stringify(rows)
  );
  await assert.rejects(
    f.agent.execute(
      'TEST-forged-create',
      { ...request, sourceMessageId: 'TEST-fabricated' },
      guard
    ),
    /original Team receipt/
  );
  const other = f.owner.connect('human').execute({
    commandId: 'TEST-human-ask',
    operation: 'message.send',
    payload: { to: 'alice', text: 'Should we create?', actionMode: 'ask' },
  });
  await assert.rejects(
    f.agent.execute(
      'TEST-ask-create',
      { ...request, sourceMessageId: other.effects.messageId },
      guard
    ),
    /explicit user request|DO|authorize|action mode/i
  );
});
test('group MCP finite schemas reject claimed actor and preserve asynchronous/read-only tool contracts', async (t) => {
  const f = fixture(t);
  const calls: GroupMutation[] = [];
  const tools = createTeamMcpTools({
    ...f.owner.connect('alice'),
    groups: {
      list: async () => [],
      lookup: (commandId) => ({ commandId }),
      execute: async (_command, request) => {
        calls.push(request);
        return { phase: 'completed' };
      },
    },
  });
  const rows = tools.list();
  assert.equal(rows.find((row) => row.name === 'group_chat_list')?.annotations?.readOnlyHint, true);
  assert.equal(
    rows.find((row) => row.name === 'group_chat_lookup')?.annotations?.readOnlyHint,
    true
  );
  assert.throws(() => tools.call('group_chat_send', {}), /unsupported/);
  await assert.rejects(
    tools.callAsync('group_chat_send', {
      commandId: 'TEST-wire',
      groupChatId: id,
      messageId: replyId,
      text: 'Reply',
      from: 'lead',
    }),
    /invalid/
  );
  await tools.callAsync('group_chat_send', {
    commandId: 'TEST-wire',
    groupChatId: id,
    messageId: replyId,
    text: 'Reply',
  });
  assert.equal(calls.length, 1);
  assert.equal(
    digest(calls[0]),
    digest({ operation: 'send', groupChatId: id, messageId: replyId, text: 'Reply' })
  );
});

test('native source projection reads the human-owned receipt only through the exact original Team input proof', async (t) => {
  const f = fixture(t);
  await f.human.execute('TEST-create', f.create, guard);
  await f.human.execute('TEST-send', f.send, guard);
  const raw = f.owner
    .connect('human')
    .pendingDeliveries()
    .find((row) => row.binding.memberId === 'alice')!;
  const proof = f.owner.captureNativeMcpAuthority('alice', raw.binding, raw, false);
  assert.ok('messageCommandId' in proof.cause);
  if (!('messageCommandId' in proof.cause)) throw new Error('Missing original message cause');
  const messageCommandId = proof.cause.messageCommandId;
  assert.throws(() => f.owner.connect('alice').lookup(messageCommandId), /forbidden/);
  assert.deepEqual(f.owner.groupInputSource('alice', proof), {
    sourceMessageId: postId,
    groupChatId: id,
    physicalMessageId: raw.messageId,
  });
  assert.throws(
    () =>
      f.owner.groupInputSource('alice', {
        ...proof,
        original: { ...proof.original, messageId: 'TEST-forged' },
      }),
    /forbidden/
  );
});

async function capturedGroupPort(t: TestContext) {
  const f = fixture(t);
  await f.human.execute('TEST-create', f.create, guard);
  await f.human.execute('TEST-send', f.send, guard);
  const canonical: HostedTeam = {
    owner: f.owner,
    connection: f.owner.connect('human'),
    definition: {
      binding: f.binding,
      members: f.options.members,
      grants: f.options.grants,
      scope: {
        projectId: 'TEST-project',
        workspaceId: 'TEST-workspace',
        teamId: f.binding.teamId,
        runId: 'TEST-run',
        memberId: 'human',
        generation: '1',
      },
    },
  };
  const source = {
    commandId: 'TEST-capture',
    rosterCommandId: 'TEST-roster',
    configurationRevision: 'a'.repeat(64),
    savedSettings: { cwd: f.root },
    members: f.options.members.map((member) => ({
      memberId: member.memberId,
      name: member.name,
      role: member.role,
      settings: {},
      recipeDigest: 'b'.repeat(64),
    })),
  };
  const captured = capturedTeam(canonical, source, {
    commandId: source.commandId,
    configurationRevision: source.configurationRevision,
    launchId: 'TEST-run',
    members: f.options.members.map((member) => ({
      memberId: member.memberId,
      principalId: member.name,
      delivery: member.delivery,
    })),
  });
  const baseProfile: RuntimeMemberProfile = {
    provider: 'claude',
    teamId: f.binding.teamId,
    memberId: 'alice',
    principalId: 'alice',
    sessionId: 'TEST-native-session',
    generation: 1,
    configRevision: 'TEST-captured-config',
    model: 'TEST-model',
    accountBinding: 'TEST-local',
    cwd: f.root,
    environment: { HOME: f.root },
    executable: { path: join(f.root, 'TEST-never-executed'), sha256: 'c'.repeat(64) },
    nativeTools: [],
    autoAllowedTools: [],
    limits: {
      queuedInputs: 2,
      inputBytes: 8192,
      outputBytes: 8192,
      outputEvents: 100,
      pendingInteractions: 2,
      timeoutMs: 1000,
    },
  };
  const profilePath = join(f.root, 'TEST-group-member-profile.json');
  const profileBytes = JSON.stringify(baseProfile);
  writeFileSync(profilePath, profileBytes, { mode: 0o600 });
  const assertStableOriginal = () => {
    assert.equal(readFileSync(profilePath, 'utf8'), profileBytes, 'actual original group profile');
  };
  const assertOriginal = () => {
    assertStableOriginal();
    f.owner.withLaunchAuthority('human', 'read', () => {});
  };
  const delivery = captured.definition.members.find(
    (member) => member.memberId === baseProfile.memberId
  )?.delivery;
  assert.ok(delivery);
  const readOriginal = () =>
    f.owner.withLaunchAuthority('human', 'read', (_authority, store) =>
      new FileTeamRuntimeBindings(store).profileOriginal(delivery)
    );
  const identity = new FileHostFingerprintIdentity(
    f.root,
    { ownerId: f.binding.backendId, profileId: 'TEST-profile' },
    assertStableOriginal
  ).createInitial(assertOriginal);
  const observation = createMemberObservation({
    ownerId: f.binding.backendId,
    team: captured,
    baseProfile,
    assertOriginal,
    readOriginal,
  });
  const entry = await qualifyMemberObservation({
    observation,
    baseProfile,
    identity,
    assertStableOriginal,
    assertPreparationCurrent: assertOriginal,
    readOriginal,
  });
  const raw = f.owner
    .connect('human')
    .pendingDeliveries()
    .find((value) => value.binding.memberId === 'alice')!;
  const intent = {
    binding: entry.binding,
    deliveryId: raw.deliveryId,
    inputId: raw.inputId,
    messageId: raw.messageId,
    content: raw.content,
  };
  const record = emptySession(entry.binding, 'TEST-profile', 'TEST-host');
  Object.assign(record, {
    config: entry.config,
    phase: 'allocated',
    custody: 'owned',
    nativeReady: true,
    sessionRef: 'TEST-original-session',
    openFingerprint: runtimeDigest({ profileId: 'TEST-profile', config: entry.config }),
  });
  record.inputs = [
    {
      intent,
      fingerprint: deliveryFingerprint(intent),
      operationRef: 'TEST-original-operation',
      phase: 'consumed',
    },
  ];
  let current = true;
  const authority = captureMemberProviderAuthority({
    entry,
    request: entry.config,
    profileId: 'TEST-profile',
    hostIncarnation: 'TEST-host',
    assertCurrent() {
      assert.ok(current, 'TEST current member authority');
    },
    readRuntime: () => ({ record, attached: true }),
  });
  const teams = new Map([[f.binding.teamId, canonical]]);
  const composition = createHostGroupComposition({
    profile: {
      principalId: 'human',
      owner: {
        ownerId: f.binding.backendId,
        revision: 'TEST-revision',
        storageRoot: f.root,
        profileId: 'TEST-profile',
        protocolVersion: 1,
        buildId: 'TEST-build',
        nodeSha256: 'd'.repeat(64),
        hostEntrySha256: 'e'.repeat(64),
      },
    },
    teams,
    assertCurrent() {},
    getRun: async (_team, member) => f.runtime.getRun(member),
    kick() {},
  });
  const makePort = () =>
    composition.member(
      entry,
      (requireLead = false) =>
        captureNativeInputAuthority({
          binding: entry.binding,
          profileId: 'TEST-profile',
          hostIncarnation: 'TEST-host',
          config: entry.config,
          readRuntime: () => ({ record, attached: true }),
          assertCurrent: authority.assertCurrent,
          captureTeam: (value) =>
            f.owner.captureNativeMcpAuthority('alice', entry.delivery, value, requireLead),
        }),
      () => current && authority.isCurrent()
    );
  const snapshot = (directory = f.root): unknown =>
    readdirSync(directory, { withFileTypes: true }).flatMap((item) =>
      item.isDirectory()
        ? [[item.name, snapshot(join(directory, item.name))]]
        : [[item.name, readFileSync(join(directory, item.name))]]
    );
  return {
    ...f,
    canonical,
    captured,
    entry,
    teams,
    port: makePort(),
    makePort,
    raw,
    record,
    snapshot,
    stale() {
      current = false;
    },
  };
}

test('native group port accepts the actual captured Team snapshot and preserves original relay authority', async (t) => {
  const f = await capturedGroupPort(t);
  assert.notEqual(f.captured, f.canonical);
  assert.equal(f.captured.owner, f.canonical.owner);
  assert.equal(f.captured.connection, f.canonical.connection);
  assert.equal(readGroupList(await f.port.list())[0]!.id, id);
  const before = f.snapshot();
  await assert.rejects(
    f.port.execute('TEST-wrong-relay', {
      operation: 'reaction.ack',
      groupChatId: id,
      relayOfMessageId: postId,
    }),
    /forbidden/
  );
  assert.deepEqual(f.snapshot(), before, 'logical ID cannot replace the original physical relay');
  const result = readGroupCommand(
    await f.port.execute('TEST-original-captured-ack', {
      operation: 'reaction.ack',
      groupChatId: id,
      relayOfMessageId: f.raw.messageId,
    }),
    'TEST-original-captured-ack'
  );
  assert.equal(result.phase, 'completed');
  assert.equal(result.commandId, 'TEST-original-captured-ack');
  const receipt = f.store.fenced(
    () => f.store.read<GroupCommandReceipt>(teamCommandPath(result.commandId))!
  );
  assert.equal(receipt.principalId, 'alice');
  assert.equal(receipt.actor, 'alice');
  assert.deepEqual(receipt.binding, f.binding);
});

test('captured native group port retains lossless pages and rejects foreign or stale continuations', async (t) => {
  const f = await capturedGroupPort(t);
  const file = join(f.root, 'teams', f.binding.teamName, 'group-chats.json');
  const original = parseGroupRegistry(JSON.parse(readFileSync(file, 'utf8')));
  const groups = [...original, ...Array.from({ length: 350 }, (_, index) => ({
    ...original[0]!,
    id: index.toString(16).padStart(8, '0') + '-0000-4000-8000-000000000000',
    name: '漢😀' + '\u0001'.repeat(90) + index,
    archivedAt: original[0]!.createdAt,
  }))];
  // One validated retained-history fixture; no command or native effect per row.
  const document = { version: 1, groups };
  assert.deepEqual(parseGroupRegistry(document), groups);
  writeFileSync(file, JSON.stringify(document));
  const before = f.snapshot();
  const expected = readGroupList(await f.agent.read('list', {}, guard));
  assert.ok(Buffer.byteLength(JSON.stringify(expected)) > 256 * 1024);
  const received: ReturnType<typeof readGroupList> = [];
  let cursor: string | undefined, firstCursor: string | undefined, pages = 0;
  do {
    const page = await f.port.list(cursor);
    assert.ok(page && typeof page === 'object' && !Array.isArray(page));
    assert.ok('kind' in page && page.kind === 'group-catalog-page');
    assert.ok('groups' in page && 'nextCursor' in page);
    assert.ok(page.nextCursor === null || typeof page.nextCursor === 'string');
    const formatted = formatToolResult(page, false);
    assert.deepEqual(formatted.structuredContent?.result, page);
    const content = formatted.content[0];
    assert.ok(content?.type === 'text');
    assert.equal(content.text, JSON.stringify(page));
    assert.ok(Buffer.byteLength(content.text) <= 256 * 1024);
    const rows = readGroupList(page.groups);
    assert.ok(rows.length > 0);
    received.push(...rows);
    firstCursor ??= page.nextCursor ?? undefined;
    cursor = page.nextCursor ?? undefined;
    assert.ok(++pages < 8);
  } while (cursor !== undefined);
  assert.ok(pages > 1 && firstCursor);
  assert.deepEqual(received, expected);
  await assert.rejects(f.makePort().list(firstCursor), { code: 'hold' });
  assert.deepEqual(f.snapshot(), before);
  const binding = f.entry.binding;
  f.entry.binding = { ...binding, generation: 'TEST-stale-capture' };
  await assert.rejects(f.port.list(firstCursor), { code: 'forbidden' });
  assert.deepEqual(f.snapshot(), before);
  f.entry.binding = binding;
  f.owner.connect('human').revoke('alice');
  const revoked = f.snapshot();
  await assert.rejects(f.port.list(firstCursor), { code: 'forbidden' });
  assert.deepEqual(f.snapshot(), revoked);
});

test('native group port never adopts a missing or replaced canonical Team or stale captured authority', async (t) => {
  const changes: ((f: Awaited<ReturnType<typeof capturedGroupPort>>) => void)[] = [
    (f) => {
      f.teams.delete(f.binding.teamId);
    },
    (f) => {
      f.teams.set(f.binding.teamId, { ...f.canonical });
    },
    (f) => {
      f.canonical.owner = fixture(t).owner;
    },
    (f) => {
      f.canonical.connection = f.owner.connect('human');
    },
    (f) => {
      f.canonical.definition.binding = { ...f.binding, backendId: 'TEST-foreign-owner' };
    },
    (f) => {
      f.captured.definition.binding = { ...f.binding, teamId: 'TEST-foreign-team' };
    },
    (f) => {
      f.entry.binding = { ...f.entry.binding, teamId: 'TEST-other-team' };
    },
    (f) => {
      f.entry.binding = { ...f.entry.binding, generation: 'TEST-stale-generation' };
    },
    (f) => {
      f.stale();
    },
  ];
  for (const change of changes) {
    const f = await capturedGroupPort(t),
      before = f.snapshot();
    change(f);
    await assert.rejects(async () => f.port.list(), /forbidden/);
    assert.throws(() => f.port.lookup('TEST-original-captured-ack'), /forbidden/);
    await assert.rejects(
      f.port.execute('TEST-never-adopt', {
        operation: 'reaction.ack',
        groupChatId: id,
        relayOfMessageId: f.raw.messageId,
      }),
      /forbidden/
    );
    assert.deepEqual(f.snapshot(), before, 'refused port performs no canonical writes');
  }
  const late = await capturedGroupPort(t),
    before = late.snapshot();
  late.teams.delete(late.binding.teamId);
  const unbound = late.makePort();
  late.teams.set(late.binding.teamId, late.canonical);
  await assert.rejects(
    async () => unbound.list(),
    /forbidden/,
    'a port cannot adopt a later canonical incarnation'
  );
  assert.deepEqual(late.snapshot(), before);
});
test('held archive after publication never overwrites a newer opposite user action', async (t) => {
  const f = fixture(t);
  await f.human.execute('TEST-create', f.create, guard);
  let refuse = true;
  const afterSave = {
    inside() {},
    before() {
      const registry = f.store.fenced(() =>
        f.store.read<{ groups: { archivedAt: string | null }[] }>('../group-chats.json')
      );
      if (refuse && registry?.groups[0]?.archivedAt) throw new Error('TEST-observation-lost');
    },
  };
  const archive = { operation: 'archive' as const, groupChatId: id, archived: true };
  await assert.rejects(
    f.human.execute('TEST-original-archive', archive, afterSave),
    /TEST-observation-lost/
  );
  const original = f.store.fenced(
    () => f.store.read<GroupCommandReceipt>(teamCommandPath('TEST-original-archive'))!
  );
  assert.equal(original.phase, 'held');
  assert.equal(original.publication, 'requested');
  refuse = false;
  await f.human.execute('TEST-new-unarchive', { ...archive, archived: false }, guard);
  assert.equal((await f.human.execute('TEST-original-archive', archive, guard)).phase, 'held');
  const groups = await f.human.read('list', {}, guard);
  assert.ok(Array.isArray(groups));
  assert.equal(groups[0]?.archivedAt, null);
});
test('partial physical fanout remains original and held retry never dispatches another recipient', async (t) => {
  const f = fixture(t);
  await f.human.execute('TEST-create', f.create, guard);
  let refuse = false,
    deliveries = 0;
  const originalGuard = {
    inside() {},
    before() {
      if (refuse) throw new Error('TEST-original-input-lost');
    },
  };
  const commands = f.owner.groupCommands('human', {
    ...f.runtime,
    afterDelivery() {
      deliveries++;
      refuse = true;
    },
  });
  await assert.rejects(
    commands.execute('TEST-partial-send', f.send, originalGuard),
    /TEST-original-input-lost/
  );
  assert.equal(deliveries, 1);
  assert.equal(f.inbox('user').length, 1);
  assert.equal(f.outbox().length, 1);
  refuse = false;
  assert.equal((await commands.execute('TEST-partial-send', f.send, originalGuard)).phase, 'held');
  assert.equal(deliveries, 1);
  assert.equal(f.outbox().length, 1);
});

test('current Team delivery selects the new launch entry even when a stopped historical entry was inserted first', () => {
  const binding = {
    backendId: 'TEST-owner',
    teamId: 'TEST-team',
    teamName: 'test-team',
    runId: 'TEST-old-run',
    memberId: 'alice',
    generation: '1',
  };
  const old = { delivery: binding, state: 'stopped' },
    current = { delivery: { ...binding, runId: 'TEST-new-run', generation: '2' }, state: 'owned' };
  const entries = new Map([
    ['old', old],
    ['new', current],
  ]);
  assert.equal(selectCurrentGroupEntry(entries.values(), current.delivery), current);
  assert.equal(selectCurrentGroupEntry([old], current.delivery), undefined);
  assert.equal(selectCurrentGroupEntry([old, current], undefined), undefined);
  assert.equal(selectCurrentGroupEntry([current, { ...current }], current.delivery), undefined);
});

test('group projection admits the full Team roster and one human reaction without widening creation selection', async (t) => {
  const members = Array.from({ length: 256 }, (_, index) => `member-${index}`);
  const group = {
    id,
    name: 'Full roster',
    createdAt: new Date().toISOString(),
    membership: { kind: 'auto', excludedMemberNames: [] },
    archivedAt: null,
    memberNames: members,
    availableRecipientNames: members,
    canSend: true,
  };
  const roster = ['lead', 'alice', ...members.slice(2)];
  const f = fixture(t, roster);
  await f.human.execute('TEST-full-create', { ...f.create, autoIncludeNewMembers: true }, guard);
  await f.human.execute('TEST-full-send', f.send, guard);
  assert.equal(f.outbox().length, 256);
  const registryPath = join(f.root, 'teams', f.binding.teamName, 'group-chats.json');
  const beforeCreation = readFileSync(registryPath);
  await assert.rejects(
    f.agent.execute(
      'TEST-oversize-metadata',
      {
        operation: 'create.agent',
        sourceMessageId: postId,
        name: 'Refused original audience',
        selectedMemberNames: ['lead', 'alice'],
        autoIncludeNewMembers: false,
      },
      guard
    ),
    /creation metadata/
  );
  assert.deepEqual(readFileSync(registryPath), beforeCreation);
  const readable = await f.human.read('list', {}, guard);
  assert.ok(Array.isArray(readable));
  assert.equal(readable.find((value) => value.id === id)?.memberNames.length, 256);
  assert.equal(readGroupList([group])[0]!.memberNames.length, 256);
  assert.throws(() => readGroupList([{ ...group, memberNames: [...members, 'overflow'] }]));
  const reaction = {
    groupChatId: id,
    messageId: postId,
    actorNames: [...members, 'user'],
    hasUserReacted: true,
    canReact: true,
  };
  assert.equal(readGroupReaction(reaction).actorNames.length, 257);
  assert.throws(() =>
    readGroupReaction({ ...reaction, actorNames: [...reaction.actorNames, 'overflow'] })
  );
  const sent = {
    kind: 'group-chat-command',
    commandId: 'TEST-full-roster',
    phase: 'completed',
    operation: 'send',
    result: {
      saved: true,
      groupChatId: id,
      messageId: postId,
      statusPersisted: true,
      deliverySummary: {
        recordedAt: group.createdAt,
        recipients: members.map((memberName) => ({
          memberName,
          physicalMessageId: postId + ':g:' + memberName,
          status: 'accepted',
        })),
      },
    },
  };
  assert.equal(
    groupMutationSchema.safeParse({
      operation: 'create',
      id,
      name: 'Bounded selection',
      selectedMemberNames: members.slice(0, 201),
      excludedMemberNames: [],
      autoIncludeNewMembers: false,
    }).success,
    false
  );
  const binding = { backendId: 'TEST-owner', teamId: 'TEST-team', teamName: 'test-team' };
  const draft: Omit<GroupCommandReceipt, 'fingerprint'> = {
    schemaVersion: 1,
    family: 'group-chat',
    binding,
    commandId: 'TEST-full-roster',
    principalId: 'human',
    actor: 'user',
    authorityRevision: 1,
    request: { operation: 'send', groupChatId: id, messageId: postId, text: 'Full roster' },
    createdAt: group.createdAt,
    phase: 'prepared',
    publication: 'not-requested',
    deliveries: members.map((name) => ({
      recipient: {
        name,
        physicalMessageId: postId + ':g:' + name,
        commandId: postId + ':g:' + name,
        binding: { ...binding, memberId: name, runId: 'TEST-run', generation: '1' },
      },
      messageDigest: 'a'.repeat(64),
    })),
  };
  const receipt = { ...draft, fingerprint: groupReceiptFingerprint(draft) };
  assert.equal(validateGroupCommandReceipt(receipt).deliveries.length, 256);
  assert.throws(
    () =>
      validateGroupCommandReceipt({
        ...receipt,
        deliveries: [
          ...receipt.deliveries,
          {
            ...receipt.deliveries[0]!,
            recipient: { ...receipt.deliveries[0]!.recipient, name: 'overflow' },
          },
        ],
      }),
    /hold/
  );
  assert.equal(readGroupCommand(sent, sent.commandId).phase, 'completed');
  assert.throws(() =>
    readGroupCommand(
      {
        ...sent,
        result: {
          ...sent.result,
          deliverySummary: {
            ...sent.result.deliverySummary,
            recipients: [
              ...sent.result.deliverySummary.recipients,
              { memberName: 'overflow', physicalMessageId: postId, status: 'accepted' },
            ],
          },
        },
      },
      sent.commandId
    )
  );
});

function assertUnpublishedGroup(f: ReturnType<typeof fixture>, commandId: string) {
  assert.equal(existsSync(join(f.root, 'teams', f.binding.teamName, 'group-chats.json')), false);
  for (const name of ['user', 'lead', 'alice'])
    assert.equal(existsSync(join(f.root, 'teams', f.binding.teamName, 'inboxes', name + '.json')), false);
  assert.equal(f.owner.connect('human').pendingDeliveries().length, 0);
  const original = f.store.fenced(() => f.store.read<GroupCommandReceipt>(teamCommandPath(commandId))!);
  assert.equal(original.phase, 'held');
  assert.equal(original.publication, 'not-requested');
  assert.deepEqual(original.deliveries, []);
  assert.equal(f.preflightInputs.length, 0, 'no individual target publication was attempted');
}

test('Host group preflight rejects a later oversized recipient before default group or any inbox publication', async (t) => {
  const f = fixture(t);
  f.runtime.inputBytes.set('lead', 8 * 1024 * 1024);
  f.runtime.inputBytes.set('alice', 256 * 1024);
  await assert.rejects(f.human.execute('TEST-group-byte-budget', {
    operation: 'send', groupChatId: DEFAULT_TEAM_GROUP_CHAT_ID, messageId: postId,
    text: '漢'.repeat(50_000),
  }, guard), /input|limit|large|budget/i);
  assertUnpublishedGroup(f, 'TEST-group-byte-budget');
});

for (const limit of [undefined, 0, -1, NaN, Infinity, 1.5, 8 * 1024 * 1024 + 1])
  test('Host group refuses an unavailable or invalid captured bound: ' + String(limit), async (t) => {
    const f = fixture(t);
    f.runtime.inputBytes.set('alice', limit);
    await assert.rejects(f.human.execute('TEST-group-invalid-budget', {
      operation: 'send', groupChatId: DEFAULT_TEAM_GROUP_CHAT_ID, messageId: postId,
      text: 'TEST valid message',
    }, guard), /input limit/i);
    assertUnpublishedGroup(f, 'TEST-group-invalid-budget');
  });

test('capable Host group preserves the complete50k CJK envelope and original replay without another fanout', async (t) => {
  const f = fixture(t), text = '漢'.repeat(50_000);
  for (const name of ['lead', 'alice']) f.runtime.inputBytes.set(name, 8 * 1024 * 1024);
  const request = { operation: 'send', groupChatId: DEFAULT_TEAM_GROUP_CHAT_ID, messageId: postId, text };
  const sent = await f.human.execute('TEST-group-capable', request, guard);
  assert.equal(sent.phase, 'completed');
  assert.equal(f.inbox('user')[0]!.text, text);
  const pending = f.owner.connect('human').pendingDeliveries();
  assert.equal(pending.length, 2);
  for (const input of pending) {
    const physical = f.inbox(input.binding.memberId)[0]!;
    assert.equal(physical.text, text);
    assert.ok(typeof physical.messageId === 'string' && physical.messageId.length > 0);
    assert.ok(typeof physical.to === 'string' && physical.to.length > 0);
    assert.equal(input.content, groupInboundText({
      message: { ...physical, messageId: physical.messageId, to: physical.to },
    }));
    assert.ok(Buffer.byteLength(input.content, 'utf8') > 256 * 1024);
    assert.ok(f.preflightInputs.some(candidate => candidate.binding.memberId === input.binding.memberId &&
      candidate.content === input.content));
  }
  const before = f.preflightInputs.length;
  f.runtime.inputBytes.set('lead', 1);
  f.runtime.inputBytes.set('alice', 1);
  assert.deepEqual(await f.human.execute('TEST-group-capable', request, guard), sent);
  assert.equal(f.preflightInputs.length, before);
  assert.deepEqual(f.owner.connect('human').pendingDeliveries(), pending);
});

test('Host group currency pins the full original profile without changing the existing run key', async (t) => {
  const f = await capturedGroupPort(t);
  f.entry.endpoint = {
    url: 'http://127.0.0.1:1/TEST-no-listener', bearerToken: 'TEST-unused',
    binding: f.entry.delivery, revoke() {}, async close() {},
    getCatalogReceipt: () => ({
      binding: f.entry.delivery, sequence: 1, servedAtMs: 1,
      toolNames: ['group_chat_list', 'group_chat_create', 'group_chat_send', 'group_chat_react', 'group_chat_lookup'],
    }),
  };
  const options = { entry: f.entry, current: () => true,
    read: () => ({ record: f.record, attached: true }) };
  const original = readGroupRuntime(options);
  assert.ok(original);
  assert.equal(original.inputBytes, 8192);
  const originalProfile = structuredClone(f.entry.profile);
  f.entry.profile = { ...f.entry.profile, limits: { ...f.entry.profile.limits, inputBytes: 4096 } };
  assert.equal(await original.isCurrent?.(), false);
  assert.equal(readGroupRuntime(options), null, 'a fresh read cannot adopt a changed original profile');
  f.entry.profile = originalProfile;
  const current = readGroupRuntime(options);
  assert.ok(current);
  assert.equal(current.runKey, original.runKey, 'the persisted identity and old fingerprints stay unchanged');
  assert.equal(current.inputBytes, 8192);
  assert.equal(await original.isCurrent?.(), true);
  for (const limit of [0, -1, NaN, Infinity, 1.5, 8 * 1024 * 1024 + 1]) {
    f.entry.profile.limits.inputBytes = limit;
    assert.equal(readGroupRuntime(options), null);
  }
  Reflect.deleteProperty(f.entry.profile.limits, 'inputBytes');
  assert.equal(readGroupRuntime(options), null);
});

test('legacy group runs keep their existing admission without a Host input bound', async () => {
  const groups: GroupChat[] = [], inboxes = new Map<string, GroupMessage[]>();
  const physical: GroupMessage[] = [];
  const storage: GroupChatStorage = {
    async teamRoot() { return 'TEST-memory-team'; },
    async logicalPost(_key, action) { return action(); },
    async readCreationOriginal() { return {}; },
    async readReactions() { return []; },
    async withReactions(_team, action) { return action([], async () => {}); },
    async withRegistry(_team, action) { return action(groups, async () => {}); },
    async withInbox(_team, member, action) {
      const rows = inboxes.get(member) ?? [];
      inboxes.set(member, rows);
      return action(rows, async () => {});
    },
  };
  const feature = createTeamGroupChatsFeature({
    roster: async () => ['lead', 'alice'],
    getRun: async (_team, member) => ({
      provider: member === 'lead' ? 'lead' : 'native',
      runKey: 'TEST-legacy-' + member, protocolVersion: 1, isCurrent: async () => true,
    }),
    configurationOperation: async (_team, action) => action(),
    async deliver(_team, message) { physical.push(structuredClone(message)); return 'queued'; },
  }, storage);
  const sent = await feature.send({
    teamName: 'test-team', groupChatId: DEFAULT_TEAM_GROUP_CHAT_ID,
    messageId: postId, text: 'TEST legacy message',
  });
  assert.equal(sent.saved, true);
  assert.equal(physical.length, 2);
  assert.equal(inboxes.get('user')?.length, 1);
});

test('Host group refuses profile drift before capture without default-group or canonical publication', async (t) => {
  const f = await capturedGroupPort(t);
  f.entry.endpoint = {
    url: 'http://127.0.0.1:1/TEST-no-listener', bearerToken: 'TEST-unused',
    binding: f.entry.delivery, revoke() {}, async close() {},
    getCatalogReceipt: () => ({ binding: f.entry.delivery, sequence: 1, servedAtMs: 1,
      toolNames: ['group_chat_list', 'group_chat_create', 'group_chat_send', 'group_chat_react', 'group_chat_lookup'] }),
  };
  f.entry.profile = { ...f.entry.profile, limits: { ...f.entry.profile.limits, inputBytes: 8 * 1024 * 1024 } };
  f.runtime.inputBytes.set('lead', 8 * 1024 * 1024);
  const original = { entry: f.entry, current: () => true,
    read: () => ({ record: f.record, attached: true }) };
  let targetPreflights = 0;
  const owner = createFilesystemTeamOwner({ ...f.options, inputPreflight(input) {
    targetPreflights++;
    return input.binding.memberId === 'alice'
      ? preflightMemberInput({ entry: f.entry, storageRoot: f.root, input, assertCurrent() {} })
      : f.options.inputPreflight(input);
  } });
  const runtime = { async getRun(member: string) {
    return member === 'alice' ? readGroupRuntime(original) : f.runtime.getRun(member);
  } };
  const canonicalBefore = f.inbox('user');
  const productBefore = f.store.fenced(() => f.store.productFingerprint(f.binding.teamName));
  const pendingBefore = owner.connect('human').pendingDeliveries();
  const outcome = await Promise.allSettled([owner.groupCommands('human', runtime).execute(
    'TEST-group-profile-before-capture', {
      operation: 'send', groupChatId: DEFAULT_TEAM_GROUP_CHAT_ID,
      messageId: '40000000-0000-4000-8000-000000000001', text: '漢'.repeat(50_000),
    }, guard
  )]);
  assert.equal(f.inbox('user').length, canonicalBefore.length,
    'no canonical group post may precede the original profile check');
  assert.deepEqual(f.inbox('user'), canonicalBefore);
  assert.equal(f.store.fenced(() => f.store.productFingerprint(f.binding.teamName)), productBefore);
  assert.deepEqual(owner.connect('human').pendingDeliveries(), pendingBefore);
  assert.equal(targetPreflights, 0, 'no individual target may be attempted after a stale profile');
  assert.equal(outcome[0]!.status, 'rejected');
  assert.equal(readGroupRuntime(original), null);
});

// Exercise the original physical group delivery through the same queue and
// Runtime cancellation path as a direct message, without opening a driver.
test('queued human group and direct inputs retain independent cancellation and replay', async (t) => {
  const f = fixture(t);
  await f.human.execute('TEST-create', f.create, guard);
  const originalGroup = await f.human.execute('TEST-send', f.send, guard);
  const groupMessageId = f.inbox('alice')[0]!.messageId!;
  const peerBefore = f.inbox('lead');
  const canonicalBefore = f.inbox('user');
  const direct = f.owner.connect('human').execute({
    commandId: 'TEST-direct-queue',
    operation: 'message.send',
    payload: { to: 'alice', text: 'Independent direct input' },
  });
  const directMessageId = direct.effects.messageId;
  const pending = f.owner.connect('human').pendingDeliveries();
  const groupIntent = pending.find((intent) => intent.messageId === groupMessageId)!;
  assert.ok(groupIntent.content.includes('Group context:'));
  let opens = 0;
  const runtime = new RuntimeOwner({
    store: new FileRuntimeStore(f.root),
    profileId: 'TEST-profile',
    hostIncarnation: 'TEST-incarnation',
    driverFactory: {
      async open() {
        opens++;
        throw new Error('Queue operations must not allocate native work');
      },
    },
    authorize: (target, action, input) =>
      input
        ? f.owner.authorizeDeliveryIntent(input, action)
        : f.owner.authorizeMemberBinding(target, action),
    canDispatch: () => false,
  });
  const queue = f.owner.queuedMessages('human', {
    fingerprintDelivery: runtime.fingerprintDelivery.bind(runtime),
    admitDelivery: runtime.admitDelivery.bind(runtime),
    lookupDelivery: runtime.lookupDelivery.bind(runtime),
    cancelDelivery: runtime.cancelDelivery.bind(runtime),
  });
  const listedIds = async () =>
    (await queue.list('alice')).messages.map((message) => message.messageId).sort();
  assert.deepEqual(await listedIds(), [directMessageId, groupMessageId].sort());
  const outboxPath = `outbox/${groupIntent.deliveryId}.json`;
  f.store.fenced(() => {
    f.store.write(outboxPath, { ...groupIntent, content: 'Changed group input' });
  });
  await assert.rejects(queue.list('alice'), /hold/);
  f.store.fenced(() => f.store.write(outboxPath, groupIntent));
  const dmDiscard = await queue.discard({
    commandId: 'TEST-discard-dm',
    member: 'alice',
    messageIds: [directMessageId],
  });
  assert.deepEqual(dmDiscard.discardedMessageIds, [directMessageId]);
  assert.equal(dmDiscard.remainingQueued, 1);
  assert.deepEqual(await listedIds(), [groupMessageId]);
  const groupDiscardInput = {
    commandId: 'TEST-discard-group',
    member: 'alice',
    messageIds: [groupMessageId],
  };
  const groupDiscard = await queue.discard(groupDiscardInput);
  assert.deepEqual(groupDiscard.discardedMessageIds, [groupMessageId]);
  assert.equal(groupDiscard.remainingQueued, 0);
  assert.deepEqual(groupDiscard.targets[0]!.intent, groupIntent);
  assert.equal(groupDiscard.targets[0]!.fingerprint, runtime.fingerprintDelivery(groupIntent));
  assert.deepEqual(await queue.discard(groupDiscardInput), groupDiscard);
  assert.deepEqual(await f.human.execute('TEST-send', f.send, guard), originalGroup);
  assert.deepEqual(await listedIds(), []);
  assert.deepEqual(f.inbox('alice'), []);
  assert.deepEqual(f.inbox('lead'), peerBefore);
  assert.deepEqual(f.inbox('user'), canonicalBefore);
  const retained = f.store.fenced(() => f.store.read<ImmutableDelivery>(outboxPath)!);
  assert.equal(retained.content, groupIntent.content);
  assert.equal(opens, 0);
});


test('desktop group send forwards only proven no-effect refusal and preserves an uncertain saved post', async (t) => {
  const f = fixture(t);
  await f.human.execute('TEST-create', f.create, guard);
  const team: HostedTeam = {
    owner: f.owner, connection: f.owner.connect('human'),
    definition: {
      binding: f.binding, members: f.options.members, grants: f.options.grants,
      scope: { projectId: 'TEST-project', workspaceId: 'TEST-workspace',
        teamId: f.binding.teamId, runId: 'TEST-run', memberId: 'human', generation: '1' },
    },
  };
  const owner = {
    ownerId: f.binding.backendId, revision: 'TEST-revision', storageRoot: f.root,
    profileId: 'TEST-profile', protocolVersion: 1 as const, buildId: 'TEST-build',
    nodeSha256: 'd'.repeat(64), hostEntrySha256: 'e'.repeat(64),
  };
  const inboxPath = join(f.root, 'teams', f.binding.teamName, 'inboxes', 'user.json');
  const canonical = () => existsSync(inboxPath) ? f.inbox('user') : [];
  let unavailable = false, failAfterPublication = false;
  const uncertainId = '40000000-0000-4000-8000-000000000001';
  const composition = createHostGroupComposition({
    profile: { owner, principalId: 'human' }, teams: new Map([[f.binding.teamId, team]]),
    assertCurrent() {
      if (failAfterPublication && canonical().some(row => row.messageId === uncertainId))
        throw new GroupChatError('invalid-recipient', 'TEST failure after publication');
    },
    getRun: async (_team, name) => unavailable && name === 'alice' ? null : f.runtime.getRun(name),
    kick() {},
  });
  const send = (commandId: string, messageId: string, recipientName: string, text = 'TEST draft') =>
    composition.methods['team.group.send']!.handle({
      commandId, binding: { schemaVersion: 1, handleId: 'TEST-handle', owner, scope: team.definition.scope },
      payload: { groupChatId: id, messageId, recipientName, text },
    }, { requestId: commandId, signal: new AbortController().signal });
  const before = canonical(), pending = f.owner.connect('human').pendingDeliveries();
  const refusal = async (commandId: string, result: unknown, code: string) => {
    assert.deepEqual(await result, { ok: false, code, outcome: 'rejected' });
    const receipt = f.store.fenced(() => f.store.read<GroupCommandReceipt>(teamCommandPath(commandId))!);
    assert.equal(receipt.phase, 'held');
    assert.equal(receipt.publication, 'not-requested');
    assert.deepEqual(receipt.deliveries, []);
    assert.deepEqual(canonical(), before);
    assert.deepEqual(f.owner.connect('human').pendingDeliveries(), pending);
  };
  await refusal('TEST-removed-recipient', send('TEST-removed-recipient', postId, 'removed'), 'invalid-recipient');
  unavailable = true;
  await refusal('TEST-unavailable-recipient', send('TEST-unavailable-recipient', postId, 'alice'), 'recipient-unavailable');
  unavailable = false;
  await f.human.execute('TEST-archive', { operation: 'archive', groupChatId: id, archived: true }, guard);
  await refusal('TEST-archived-send', send('TEST-archived-send', postId, 'alice'), 'archived');
  await f.human.execute('TEST-unarchive', { operation: 'archive', groupChatId: id, archived: false }, guard);
  await refusal('TEST-oversize-send', send('TEST-oversize-send', postId, 'alice', '界'.repeat(30_000)), 'invalid-input');
  assert.deepEqual(await send('TEST-corrected-send', replyId, 'alice'), {
    ok: true, value: f.human.lookup('TEST-corrected-send'),
  });
  assert.deepEqual(canonical().map(row => row.messageId), [replyId]);
  failAfterPublication = true;
  assert.deepEqual(await send('TEST-uncertain-send', uncertainId, 'alice'), {
    ok: false, code: 'hold', outcome: 'unknown',
  });
  failAfterPublication = false;
  const saved = f.store.fenced(() => f.store.read<GroupCommandReceipt>(teamCommandPath('TEST-uncertain-send'))!);
  assert.equal(saved.publication, 'requested');
  assert.equal(saved.phase, 'held');
  assert.deepEqual(canonical().map(row => row.messageId), [replyId, uncertainId]);
  const after = canonical();
  assert.deepEqual(await send('TEST-uncertain-send', uncertainId, 'alice'), {
    ok: true, value: f.human.lookup('TEST-uncertain-send'),
  });
  assert.deepEqual(canonical(), after);
});
