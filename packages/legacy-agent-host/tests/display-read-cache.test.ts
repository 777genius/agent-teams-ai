import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { noteOriginalWrite, originalWriteEpoch, verificationBarrier } from '../dist/adapters/fs/verificationPass.js';
import { createTeamHost } from '../dist/composition/TeamHost.js';
import {
  displayCurrent,
  displayVerdict,
  withDisplayRead,
} from '../dist/composition/displayReadCache.js';
import { PreparedRuntimeProfileIdentity } from '../dist/composition/PreparedRuntimeRecipeTemplates.js';
import { initialContextDigest } from '../dist/team-launch/context.js';
import type { MemberProvider, MemberProviderContext } from '../dist/adapters/providers/MemberProvider.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import type { RuntimeLaunchObservation, TeamLaunchSummary } from '../dist/team-launch/contracts.js';
import type { Session } from '@agent-teams/provider-session-contracts';

// Keep the previous window as a regression interval; production reuse now ends with each read.
const FORMER_DISPLAY_READ_TTL_MS = 2_000;
type RpcResult<Value = unknown> = { ok: boolean; code?: string; value?: Value };
type RuntimeReadValue = Pick<RuntimeLaunchObservation, 'nativeReady'>;

test('display verdicts are reused only within one display read and never across a write or failure', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const owner = {};
  let computed = 0;
  const read = () => displayVerdict(owner, 'value', () => ++computed);
  assert.equal(read(), 1, 'outside a display read every call computes');
  assert.equal(read(), 2);
  withDisplayRead(() => {
    assert.equal(read(), 3);
    assert.equal(read(), 3, 'the same display read reuses its completed verdict');
    assert.equal(withDisplayRead(read), 3, 'a nested display scope stays in the same read');
    assert.equal(displayVerdict({}, 'value', () => -1), -1,
      'another owner never shares the verdict');
    noteOriginalWrite();
    assert.equal(read(), 4, 'an in-process Team/Host write invalidates it');
    verificationBarrier('runtime-session');
    verificationBarrier('opaque-check');
    assert.equal(read(), 4, 'Runtime journals and opaque checks are not custody writes');
    verificationBarrier();
    assert.equal(read(), 5, 'a store write barrier invalidates it');
    assert.equal(displayVerdict(owner, 'deadline', () => 'x', {
      deadlineMs: Date.now() + 10 }), 'x');
    t.mock.timers.tick(10);
    let expired = 0;
    displayVerdict(owner, 'deadline', () => ++expired, { deadlineMs: Date.now() });
    assert.equal(expired, 1, 'an expired verdict deadline is never reused, even in the same read');
  });
  assert.equal(withDisplayRead(read), 6, 'the next display read observes the original again');
  t.mock.timers.tick(FORMER_DISPLAY_READ_TTL_MS);
  assert.equal(withDisplayRead(read), 7, 'a later display read also starts fresh');

  let checks = 0, healthy = false;
  const current = () => displayCurrent(owner, 'current', () => {
    checks++;
    if (!healthy) throw new Error('TEST not current');
  });
  withDisplayRead(() => {
    assert.equal(current(), false);
    assert.equal(current(), false);
    assert.equal(checks, 2, 'a failed verdict is never retained');
    healthy = true;
    assert.equal(current(), true);
    assert.equal(current(), true);
    assert.equal(checks, 3, 'a successful guard is shared within this read');
  });
  assert.equal(withDisplayRead(current), true);
  assert.equal(checks, 4, 'a later display reruns the successful guard');
});

test('a write while computing a verdict keeps the next display read fresh', () => {
  const owner = {};
  let computed = 0;
  const read = () => displayVerdict(owner, 'value', () => {
    computed++;
    if (computed === 1) noteOriginalWrite();
    return computed;
  });
  withDisplayRead(() => {
    assert.equal(read(), 1);
    assert.equal(read(), 2, 'a verdict that overlapped a write is not retained');
    assert.equal(read(), 2, 'a subsequent unchanged verdict is shared within the read');
  });
  assert.equal(withDisplayRead(read), 3, 'another display read computes a fresh verdict');
});

class TestSession implements Session {
  readonly sessionRef: string;
  ready = false;
  private ended = false;
  private waiter: (() => void) | undefined;
  constructor(sessionRef: string) {
    this.sessionRef = sessionRef;
  }
  submit: Session['submit'] = async (input) => ({ ok: true, value: { inputId: input.inputId,
    operationRef: input.operationRef, delivery: 'client-consumed', providerAcceptance: 'unknown' } });
  observe = async function* (this: TestSession): AsyncIterable<never> {
    while (!this.ended) await new Promise<void>((resolve) => { this.waiter = resolve; });
    yield* [];
  };
  respondToInteraction: Session['respondToInteraction'] = async () => ({ ok: true, value: undefined });
  interrupt: Session['interrupt'] = async () => ({ ok: true, value: { requested: true, terminal: 'unconfirmed' } });
  checkReadiness: Session['checkReadiness'] = async () => {
    this.ready = true;
    return { ok: true, value: undefined };
  };
  checkpoint: Session['checkpoint'] = () => ({ ok: false, code: 'unsupported' });
  close: Session['close'] = async () => {
    this.ended = true;
    this.ready = false;
    this.waiter?.();
    return { logicallyClosed: true, cleanup: 'confirmed' };
  };
}

function profile(root: string): TeamHostProfile {
  const binding = { backendId: 'TEST-display-backend', teamId: 'TEST-display-team', teamName: 'test-display-team' };
  const names = ['lead', 'worker'];
  return {
    schemaVersion: 1,
    owner: { ownerId: binding.backendId, revision: 'revision-1', storageRoot: root, profileId: 'TEST-display-profile',
      protocolVersion: 1, buildId: 'TEST-display-host', nodeSha256: 'a'.repeat(64), hostEntrySha256: 'b'.repeat(64) },
    principalId: 'human',
    teams: [{ binding,
      scope: { projectId: 'TEST-project', workspaceId: 'TEST-workspace', teamId: binding.teamId,
        runId: 'TEST-display-run', memberId: 'human', generation: '1' },
      members: names.map((name, index) => ({ name, memberId: `${name}-id`, role: index === 0 ? 'lead' : 'member',
        delivery: { ...binding, runId: 'TEST-display-run', memberId: `${name}-id`, generation: '1' } })),
      grants: [{ principalId: 'human', memberName: 'user', permissions: ['read', 'task.write', 'message.write', 'admin'] },
        ...names.map((name) => ({ principalId: `${name}-session`, memberName: name,
          permissions: ['read', 'task.write', 'message.write'] as ('read' | 'task.write' | 'message.write')[] }))] }],
    runtime: { members: names.map((name) => ({ teamId: binding.teamId, memberId: `${name}-id`,
      principalId: `${name}-session`, sessionId: `TEST-${name}-session`, generation: 1,
      configRevision: `TEST-${name}-config`, cwd: root, model: 'TEST-model', accountBinding: `TEST-${name}-account`,
      provider: 'claude' as const, environment: { HOME: root, PATH: '/TEST/no-native-execution', CLAUDE_CONFIG_DIR: root },
      nativeTools: [], autoAllowedTools: [],
      executable: { path: join(root, 'TEST-nonexistent-no-execution'), sha256: 'c'.repeat(64) },
      limits: { queuedInputs: 8, inputBytes: 65536, outputBytes: 65536, outputEvents: 256,
        pendingInteractions: 8, timeoutMs: 30000 } })) },
  };
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Real Host, Team, Runtime and stores; only the provider session is controlled. */
async function launchedHost(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-display-read-')));
  const selected = profile(root);
  const input = new PassThrough(), output = new PassThrough();
  const frames = new Map<number, { result?: unknown; error?: unknown }>();
  let tail = '';
  output.on('data', (chunk: Buffer) => {
    tail += chunk.toString();
    for (let newline = tail.indexOf('\n'); newline >= 0; newline = tail.indexOf('\n')) {
      const frame = JSON.parse(tail.slice(0, newline)) as { id: number; result?: unknown; error?: unknown };
      frames.set(frame.id, frame);
      tail = tail.slice(newline + 1);
    }
  });
  let opens = 0;
  const composition = {
    createProvider(context: MemberProviderContext): MemberProvider {
      const session = new TestSession(`TEST-native-${context.profile.memberId}`);
      const current = () => session.ready && context.isCurrent();
      return {
        factory: { open: async () => {
          opens++;
          return { driver: session, capabilities: [...context.request.requiredCapabilities] };
        } },
        isReady: current,
        initialContextEvidence: () => current() ? { kind: 'native-configuration',
          contextDigest: initialContextDigest(context.instructions), generation: context.endpoint.binding.generation,
          configRevision: context.request.configRevision } : undefined,
        seal: () => {},
        cleanup: async () => true,
      };
    },
  };
  const host = createTeamHost(selected, { input, output, limits: { disposeTimeoutMs: 30000 } }, composition);
  t.after(async () => {
    await host.dispose();
    rmSync(root, { recursive: true, force: true });
  });
  const binding = { schemaVersion: 1, handleId: 'TEST-handle', owner: selected.owner, scope: selected.teams[0]!.scope };
  let sequence = 0;
  const request = async <Value = unknown>(method: string, params: unknown) => {
    const id = ++sequence;
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    for (let count = 0; count < 200_000 && !frames.has(id); count++) await tick();
    const frame = frames.get(id);
    assert.ok(frame, `${method} answers`);
    assert.equal(frame.error, undefined, JSON.stringify(frame.error));
    return frame.result as RpcResult<Value>;
  };
  const rpc = <Value = unknown>(method: string, payload: unknown, scope = binding.scope) =>
    request<Value>(method, { commandId: `TEST-command-${sequence + 1}`, binding: { ...binding, scope }, payload });
  await request('host.handshake', { protocolVersion: 1 });
  assert.equal((await rpc('team.launch.capture', { initial: true })).ok, true);
  const captured = (await rpc<TeamLaunchSummary>('team.launch.read', {})).value!;
  assert.equal((await rpc('team.launch.start', { launchId: captured.launchId,
    rosterRevision: captured.rosterRevision })).ok, true);
  for (let count = 0; count < 200_000 && opens < 2; count++) await tick();
  let ready = 0;
  for (let count = 0; count < 400 && ready < 2; count++) {
    ready = (await rpc<TeamLaunchSummary>('team.launch.read', {})).value!.ready;
    await tick();
  }
  assert.equal(ready, 2, 'both members are natively ready');
  const store = new TeamOwnerStore(root, selected.teams[0]!.binding.teamName);
  return { root, rpc, scope: binding.scope, store };
}

test('Host display reads rerun custody checks and stay fresh after writes with Team authorization', async (t) => {
  const f = await launchedHost(t);
  const pairReads = t.mock.method(PreparedRuntimeProfileIdentity, 'readMemberPairs');
  const ready = async () => (await f.rpc<TeamLaunchSummary>('team.launch.read', {})).value!.ready as number;
  assert.equal(await ready(), 2);
  for (const method of ['team.launch.read', 'team.snapshot', 'team.launch.configuration.read']) {
    const before = pairReads.mock.callCount();
    const result = await f.rpc(method, {});
    assert.equal(result.ok, true, `${method}: ${JSON.stringify(result)}`);
    if (method !== 'team.snapshot')
      assert.ok(pairReads.mock.callCount() > before, `${method} observes member profile proofs again`);
  }

  // Another Team's binding is still refused after this Team's verdicts are warm.
  for (const method of ['team.launch.read', 'team.snapshot', 'team.changes.read']) {
    const foreign = await f.rpc(method, {}, { ...f.scope, teamId: 'TEST-foreign-team' });
    assert.equal(foreign.ok, false, `${method} never reads a foreign Team`);
  }

  // Revoke the worker through the real Team store: the next display read observes it at once.
  const state = f.store.fenced(() => f.store.read<{ grants: { memberName: string; revoked?: boolean }[] }>('state.json'));
  assert.ok(state);
  const revoked = structuredClone(state);
  revoked.grants = revoked.grants.filter((grant) => grant.memberName !== 'worker');
  f.store.fenced(() => f.store.write('state.json', revoked));
  assert.equal(await ready(), 1, 'an in-process authority write is never served from the display cache');
  f.store.fenced(() => f.store.write('state.json', state));
  assert.equal(await ready(), 2);

  // Each new display reads current originals, including an out-of-process change.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  assert.equal(await ready(), 2);
  writeFileSync(join(f.store.directory, 'state.json'), JSON.stringify(revoked));
  assert.equal(await ready(), 1, 'the next display observes the external change immediately');
  t.mock.timers.tick(FORMER_DISPLAY_READ_TTL_MS);
  assert.equal(await ready(), 1, 'a later display continues to observe the same external change');
});


test('Runtime read shares verdicts only inside itself and observes a revocation at once', async (t) => {
  const f = await launchedHost(t);
  const pairReads = t.mock.method(PreparedRuntimeProfileIdentity, 'readMemberPairs');
  const read = () => f.rpc<RuntimeReadValue>('runtime.read', { memberId: 'worker-id' });
  const first = await read();
  assert.equal(first.ok, true);
  assert.equal(first.value!.nativeReady, true);
  const before = pairReads.mock.callCount();
  assert.equal((await read()).value!.nativeReady, true);
  assert.ok(pairReads.mock.callCount() > before, 'every Runtime read observes member profile proofs again');

  // An in-process authority write is never served from the previous read's verdicts.
  const state = f.store.fenced(() => f.store.read<{ grants: { memberName: string; revoked?: boolean }[] }>('state.json'));
  assert.ok(state);
  const revoked = structuredClone(state);
  revoked.grants = revoked.grants.filter((grant) => grant.memberName !== 'worker');
  f.store.fenced(() => f.store.write('state.json', revoked));
  const refused = await read();
  assert.ok(!refused.ok || refused.value!.nativeReady === false, 'the revoked worker is not ready');
  f.store.fenced(() => f.store.write('state.json', state));
});

test('Host display readiness does not revive an original guard already refused by Runtime read', async (t) => {
  const f = await launchedHost(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const originalReadPairs = PreparedRuntimeProfileIdentity.readMemberPairs;
  let unavailable = false, refusedReads = 0;
  const identities = new Set<unknown>();
  t.mock.method(PreparedRuntimeProfileIdentity, 'readMemberPairs', (
    entry: Parameters<typeof originalReadPairs>[0],
    readMetadata: Parameters<typeof originalReadPairs>[1]
  ) => {
    if (entry.profile.memberId !== 'worker-id') return originalReadPairs(entry, readMetadata);
    identities.add(entry.profileIdentity);
    return originalReadPairs(entry, () => {
      if (unavailable) {
        refusedReads++;
        throw new Error('TEST original member profile observation is unavailable');
      }
      return readMetadata();
    });
  });
  // Pass the former cache window, then observe the same worker's healthy display verdict.
  t.mock.timers.tick(FORMER_DISPLAY_READ_TTL_MS);
  const ready = async () => (await f.rpc<TeamLaunchSummary>('team.launch.read', {})).value!.ready as number;
  assert.equal(await ready(), 2);
  const before = await f.rpc<RuntimeReadValue>('runtime.read', { memberId: 'worker-id' });
  assert.equal(before.ok, true);
  assert.equal(before.value!.nativeReady, true);
  const epoch = originalWriteEpoch();

  // Only an owned TEST observation fails; all real Host/Team/Runtime stores remain unchanged.
  unavailable = true;
  const refused = await f.rpc<RuntimeReadValue>('runtime.read', { memberId: 'worker-id' });
  assert.equal(refused.ok, true);
  assert.equal(refused.value!.nativeReady, false, 'ordinary Runtime read observes the failed guard');
  assert.ok(refusedReads > 0, 'the original pair owner actually receives the observation failure');
  assert.equal(identities.size, 1, 'the warm and failed reads concern the same retained identity');
  assert.equal(originalWriteEpoch(), epoch, 'the observed failure is not an authority write');
  assert.equal(await ready(), 1, 'the next display cannot revive the already refused worker');
  assert.equal(originalWriteEpoch(), epoch, 'the display does not repair or rewrite authority');
});
