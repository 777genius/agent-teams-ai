import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { noteOriginalWrite, verificationBarrier } from '../dist/adapters/fs/verificationPass.js';
import { createTeamHost } from '../dist/composition/TeamHost.js';
import {
  DISPLAY_READ_TTL_MS,
  displayCurrent,
  displayVerdict,
  withDisplayRead,
} from '../dist/composition/displayReadCache.js';
import { PreparedRuntimeProfileIdentity } from '../dist/composition/PreparedRuntimeRecipeTemplates.js';
import { initialContextDigest } from '../dist/team-launch/context.js';
import type { MemberProvider, MemberProviderContext } from '../dist/adapters/providers/MemberProvider.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import type { Session } from '@agent-teams/provider-session-contracts';

test('display verdicts are reused only inside display reads and never across a write or failure', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const owner = {};
  let computed = 0;
  const read = () => displayVerdict(owner, 'value', () => ++computed);
  assert.equal(read(), 1, 'outside a display read every call computes');
  assert.equal(read(), 2);
  assert.equal(withDisplayRead(read), 3);
  assert.equal(withDisplayRead(read), 3, 'a recent verdict is reused by the next display read');
  assert.equal(withDisplayRead(() => displayVerdict({}, 'value', () => -1)), -1,
    'another owner never shares the verdict');
  noteOriginalWrite();
  assert.equal(withDisplayRead(read), 4, 'an in-process Team/Host write invalidates it');
  verificationBarrier('runtime-session');
  verificationBarrier('opaque-check');
  assert.equal(withDisplayRead(read), 4, 'Runtime journals and opaque checks are not custody writes');
  verificationBarrier();
  assert.equal(withDisplayRead(read), 5, 'a store write barrier invalidates it');
  t.mock.timers.tick(DISPLAY_READ_TTL_MS);
  assert.equal(withDisplayRead(read), 6, 'an out-of-process change is observed after the TTL');
  assert.equal(withDisplayRead(() => displayVerdict(owner, 'deadline', () => 'x', {
    deadlineMs: Date.now() + 10 })), 'x');
  t.mock.timers.tick(10);
  let expired = 0;
  withDisplayRead(() => displayVerdict(owner, 'deadline', () => ++expired, { deadlineMs: Date.now() }));
  assert.equal(expired, 1, 'an expired verdict deadline is never reused');

  let checks = 0, healthy = false;
  const current = () => withDisplayRead(() => displayCurrent(owner, 'current', () => {
    checks++;
    if (!healthy) throw new Error('TEST not current');
  }));
  assert.equal(current(), false);
  assert.equal(current(), false);
  assert.equal(checks, 2, 'a failed verdict is never retained');
  healthy = true;
  assert.equal(current(), true);
  assert.equal(current(), true);
  assert.equal(checks, 3);
});

test('a write while computing a verdict keeps the next display read fresh', () => {
  const owner = {};
  let computed = 0;
  const read = () => withDisplayRead(() => displayVerdict(owner, 'value', () => {
    computed++;
    if (computed === 1) noteOriginalWrite();
    return computed;
  }));
  assert.equal(read(), 1);
  assert.equal(read(), 2, 'a verdict that overlapped a write is not retained');
  assert.equal(read(), 2);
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
      executable: { path: '/TEST/nonexistent-no-execution', sha256: 'c'.repeat(64) },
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
  const request = async (method: string, params: unknown) => {
    const id = ++sequence;
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    for (let count = 0; count < 200_000 && !frames.has(id); count++) await tick();
    const frame = frames.get(id);
    assert.ok(frame, `${method} answers`);
    assert.equal(frame.error, undefined, JSON.stringify(frame.error));
    return frame.result as { ok: boolean; code?: string; value?: any };
  };
  const rpc = (method: string, payload: unknown, scope = binding.scope) =>
    request(method, { commandId: `TEST-command-${sequence + 1}`, binding: { ...binding, scope }, payload });
  await request('host.handshake', { protocolVersion: 1 });
  assert.equal((await rpc('team.launch.capture', { initial: true })).ok, true);
  const captured = (await rpc('team.launch.read', {})).value;
  assert.equal((await rpc('team.launch.start', { launchId: captured.launchId,
    rosterRevision: captured.rosterRevision })).ok, true);
  for (let count = 0; count < 200_000 && opens < 2; count++) await tick();
  let ready = 0;
  for (let count = 0; count < 400 && ready < 2; count++) {
    ready = (await rpc('team.launch.read', {})).value.ready;
    await tick();
  }
  assert.equal(ready, 2, 'both members are natively ready');
  const store = new TeamOwnerStore(root, selected.teams[0]!.binding.teamName);
  return { root, rpc, scope: binding.scope, store };
}

test('Host display reads reuse custody verdicts but stay fresh after a write and keep Team authorization', async (t) => {
  const f = await launchedHost(t);
  const pairReads = t.mock.method(PreparedRuntimeProfileIdentity, 'readMemberPairs');
  const ready = async () => (await f.rpc('team.launch.read', {})).value.ready as number;
  assert.equal(await ready(), 2);
  const warm = pairReads.mock.callCount();
  for (const method of ['team.launch.read', 'team.snapshot', 'team.launch.configuration.read']) {
    const result = await f.rpc(method, {});
    assert.equal(result.ok, true, `${method}: ${JSON.stringify(result)}`);
  }
  assert.equal(pairReads.mock.callCount(), warm, 'unchanged state re-reads no member profile proof');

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

  // An out-of-process change can stay unobserved by display reads for at most the TTL.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  assert.equal(await ready(), 2);
  writeFileSync(join(f.store.directory, 'state.json'), JSON.stringify(revoked));
  t.mock.timers.tick(DISPLAY_READ_TTL_MS);
  assert.equal(await ready(), 1, 'the external change is observed once the display TTL elapsed');
});
