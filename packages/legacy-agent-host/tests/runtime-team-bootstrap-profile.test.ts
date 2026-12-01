import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs, { chmodSync, linkSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync,
  symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { FileTeamRuntimeBindings } from '../dist/adapters/team/FileTeamRuntimeBindings.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { createTeamHost } from '../dist/composition/TeamHost.js';
import { RuntimeTeamCaptures } from '../dist/composition/RuntimeTeamCaptures.js';
import { RuntimeTeamInitialization } from '../dist/composition/RuntimeTeamInitialization.js';
import { RuntimeOwnerError } from '../dist/runtime/contracts.js';
import { captureProfileOriginal, captureProfileOriginalAsync, CapturedProfileOriginal,
  readCapturedProfile } from '../dist/owned-process/readCapturedProfile.js';
import { captureTeamHostProfile, readTeamHostProfile } from '../dist/composition/readProfile.js';
import type { HostedTeam, MemberEntry } from '../dist/composition/MemberEntry.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';

for (const asynchronous of [false, true]) {
  const label = asynchronous ? 'asynchronous' : 'synchronous';
  const capture = asynchronous ? captureProfileOriginalAsync : captureProfileOriginal;
  test(label + ' physical profile capture preserves role policy, exact cap and detached values', async t => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-profile-original-')));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const path = join(root, 'profile.json');
    function write(bytes: string | Buffer, mode = 0o600) {
      writeFileSync(path, bytes, { mode });
      chmodSync(path, mode);
      return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
    }
    const originalValue = { nested: { label: 'TEST-original' } };
    const selection = write(JSON.stringify(originalValue), 0o644);
    const raw = await capture({ ...selection, role: 'host-profile' });
    assert.deepEqual(readCapturedProfile(selection.path, selection.sha256), originalValue);
    const copy = raw.value as typeof originalValue & { injected?: boolean };
    copy.nested.label = 'TEST-caller-mutation';
    copy.injected = true;
    assert.deepEqual(raw.value, originalValue);
    raw.assertCurrent();
    writeFileSync(join(root, 'ordinary-neighbor'), 'TEST-sibling');
    raw.assertCurrent();
    if (process.platform !== 'win32')
      await assert.rejects(async () => capture({ ...selection, role: 'desktop-descriptor' }));
    linkSync(path, join(root, 'same-file-link'));
    (await capture({ ...selection, role: 'host-profile' })).assertCurrent();
    chmodSync(path, 0o600);
    (await capture({ ...selection, role: 'desktop-descriptor' })).assertCurrent();
    const badUtf8 = write(Buffer.from([123, 34, 118, 34, 58, 34, 255, 34, 125]));
    assert.deepEqual((await capture({ ...badUtf8, role: 'host-profile' })).value, { v: '\ufffd' });
    await assert.rejects(async () => capture({ ...badUtf8, role: 'desktop-descriptor' }));
    for (const role of ['host-profile', 'desktop-descriptor'] as const) {
      const boundary = write('"' + 'x'.repeat(256 * 1024 - 2) + '"');
      assert.equal((await capture({ ...boundary, role })).value, 'x'.repeat(256 * 1024 - 2));
      const oversized = write('"' + 'x'.repeat(256 * 1024 - 1) + '"');
      await assert.rejects(async () => capture({ ...oversized, role }));
    }
  });

  for (const loss of ['deleted', 'file-replaced', 'parent-replaced', 'content', 'permission'] as const) {
    test(label + ' profile original permanently loses observed ' + loss, async t => {
      if (loss === 'permission' && process.platform === 'win32') return t.skip('POSIX mode policy');
      const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-profile-lifetime-')));
      t.after(() => rmSync(root, { recursive: true, force: true }));
      const parent = join(root, 'captured-parent');
      mkdirSync(parent);
      const path = join(parent, 'profile.json'), bytes = JSON.stringify({ retained: 'TEST-original' });
      writeFileSync(path, bytes, { mode: 0o600 });
      const selection = { path, sha256: createHash('sha256').update(bytes).digest('hex'),
        role: 'desktop-descriptor' as const };
      const original = await capture(selection);
      if (loss === 'deleted') rmSync(path);
      if (loss === 'file-replaced') {
        renameSync(path, join(parent, 'old-profile.json'));
        writeFileSync(path, bytes, { mode: 0o600 });
      }
      if (loss === 'parent-replaced') {
        renameSync(parent, join(root, 'old-parent'));
        mkdirSync(parent);
        renameSync(join(root, 'old-parent', 'profile.json'), path);
      }
      if (loss === 'content') writeFileSync(path, JSON.stringify({ retained: 'TEST-changed' }));
      if (loss === 'permission') chmodSync(path, 0o644);
      assert.throws(() => original.assertCurrent());
      writeFileSync(path, bytes, { mode: 0o600 });
      chmodSync(path, 0o600);
      assert.throws(() => original.assertCurrent(), 'Equal bytes never heal an observed lost original');
      (await capture(selection)).assertCurrent();
      assert.deepEqual(original.value, { retained: 'TEST-original' });
    });
  }
}

test('profile captures copy input before await and cannot be constructed from a copied DTO', async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-profile-nominal-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'profile.json'), bytes = JSON.stringify({ value: 'TEST-original' });
  writeFileSync(path, bytes, { mode: 0o600 });
  const selection = { path, sha256: createHash('sha256').update(bytes).digest('hex'),
    role: 'host-profile' as const };
  const pending = captureProfileOriginalAsync(selection);
  selection.path = join(root, 'missing.json');
  selection.sha256 = '0'.repeat(64);
  const original = await pending;
  assert.equal(original.selection.path, path);
  assert.deepEqual(original.value, { value: 'TEST-original' });
  original.assertCurrent();
  assert.throws(() => Reflect.construct(CapturedProfileOriginal, [Symbol('foreign'), original.selection, {}]));
  const forged: CapturedProfileOriginal = Object.create(CapturedProfileOriginal.prototype);
  assert.throws(() => forged.assertCurrent());
  const copied = { ...original };
  assert.throws(() => CapturedProfileOriginal.prototype.assertCurrent.call(copied as CapturedProfileOriginal));
});

test('shared raw reader retains strict Host parsing and rejects non-file, alias and mismatched pins', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-profile-reader-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'profile.json'), selected = profile(root), bytes = JSON.stringify(selected);
  writeFileSync(path, bytes, { mode: 0o644 });
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  assert.deepEqual(readTeamHostProfile(path, sha256), selected);
  const retained = captureTeamHostProfile(path, sha256);
  assert.deepEqual(retained.profile, selected);
  retained.profile.owner.profileId = 'TEST-caller-only';
  assert.deepEqual(retained.original.value, selected);
  retained.original.assertCurrent();
  assert.throws(() => readCapturedProfile(path, '0'.repeat(64)), /Invalid host profile/);
  assert.throws(() => readCapturedProfile(root, sha256));
  if (process.platform !== 'win32') {
    const alias = join(root, 'alias.json');
    symlinkSync(path, alias);
    assert.throws(() => readCapturedProfile(alias, sha256));
  }
  const invalid = JSON.stringify({ ...selected, unexpected: 'TEST-not-a-Host-profile' });
  writeFileSync(path, invalid);
  const invalidSha = createHash('sha256').update(invalid).digest('hex');
  assert.equal(record(readCapturedProfile(path, invalidSha)).unexpected, 'TEST-not-a-Host-profile');
  assert.throws(() => readTeamHostProfile(path, invalidSha));
});

function record(value: unknown): Record<string, unknown> {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return Object.fromEntries(Object.entries(value));
}

function profile(root: string): TeamHostProfile {
  const binding = { backendId: 'TEST-backend', teamId: 'TEST-team', teamName: 'test-bootstrap' };
  return {
    schemaVersion: 1, principalId: 'human',
    owner: { ownerId: binding.backendId, revision: 'TEST-revision', storageRoot: root,
      profileId: 'TEST-profile', protocolVersion: 1, buildId: 'TEST-build',
      nodeSha256: 'a'.repeat(64), hostEntrySha256: 'b'.repeat(64) },
    teams: [{
      binding,
      scope: { projectId: 'TEST-project', workspaceId: 'TEST-project', teamId: binding.teamId,
        runId: 'TEST-run', memberId: 'human', generation: '1' },
      members: [{ memberId: 'lead', name: 'team-lead', role: 'lead',
        delivery: { ...binding, runId: 'TEST-run', memberId: 'lead', generation: '1' } }],
      grants: [
        { principalId: 'human', memberName: 'user', permissions: ['read', 'admin', 'task.write', 'message.write'] },
        { principalId: 'lead-principal', memberName: 'team-lead', permissions: ['read', 'task.write', 'message.write'] },
      ],
    }],
    runtime: { members: [{
      provider: 'claude', teamId: binding.teamId, memberId: 'lead', principalId: 'lead-principal',
      sessionId: 'TEST-session', generation: 1, configRevision: 'TEST-configuration',
      cwd: root, model: 'TEST-model', accountBinding: 'TEST-account',
      executable: { path: join(root, 'TEST-no-native-execution'), sha256: 'c'.repeat(64) },
      environment: { HOME: root, CLAUDE_CONFIG_DIR: root, PATH: '/TEST/no-native-execution' },
      nativeTools: [], autoAllowedTools: [],
      limits: { queuedInputs: 1, inputBytes: 65536, outputBytes: 65536,
        outputEvents: 256, pendingInteractions: 1, timeoutMs: 1000 },
    }] },
  };
}

for (const lifecycle of ['active', 'trashed'] as const) {
  test('cold Host restores ' + lifecycle + ' selection without mutating its captured profile',
    { timeout: 10000 }, async t => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-bootstrap-profile-')));
      const selected = profile(root), original = structuredClone(selected);
      const team = selected.teams[0]!, member = team.members[0]!;
      assert.ok(member.delivery);
      assert.equal(Object.hasOwn(member, 'launchPolicy'), false);
      const delivery = structuredClone(member.delivery);
      const opened: Array<{
        host: ReturnType<typeof createTeamHost>; input: PassThrough; output: PassThrough;
        lines: ReturnType<typeof createInterface>;
      }> = [];
      let providerCalls = 0, sequence = 0;
      function open() {
        const input = new PassThrough(), output = new PassThrough();
        const lines = createInterface({ input: output }), frames = lines[Symbol.asyncIterator]();
        const host = createTeamHost(selected, { input, output }, {
          createProvider() { providerCalls++; return assert.fail('Bootstrap cannot allocate a provider'); },
          createScheduledProvider() { providerCalls++; return assert.fail('Bootstrap cannot execute a scheduled run'); },
        });
        const raw = async (method: string, params: unknown): Promise<unknown> => {
          const id = ++sequence;
          input.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
          while (true) {
            const next = await frames.next();
            assert.ok(!next.done, 'The original Host must answer before transport closure');
            const frame = record(JSON.parse(next.value));
            if (frame.id !== id) continue;
            assert.equal(frame.error, undefined);
            return frame.result;
          }
        };
        const call = async (method: string, payload: unknown): Promise<Record<string, unknown>> => {
          const result = record(await raw(method, {
            commandId: 'TEST-bootstrap-' + sequence,
            binding: { schemaVersion: 1, handleId: 'TEST-handle', owner: selected.owner, scope: team.scope },
            payload,
          }));
          assert.equal(result.ok, true);
          return record(result.value);
        };
        const owned = { host, input, output, lines, raw, call };
        opened.push(owned);
        return owned;
      }
      t.after(async () => {
        try {
          for (const owned of opened) {
            await owned.host.dispose();
            owned.lines.close(); owned.input.destroy(); owned.output.destroy();
          }
        } finally { rmSync(root, { recursive: true, force: true }); }
      });
      const first = open();
      await first.raw('host.handshake', { protocolVersion: 1 });
      const store = new TeamOwnerStore(root, team.binding.teamName);
      const retained = new FileTeamRuntimeBindings(store).current(delivery);
      assert.ok(retained);
      assert.equal(retained.skipped, false, 'The actual first Host persisted the implicit launch policy');
      assert.equal(retained.generation, 1);
      assert.deepEqual(retained.binding, {
        backendId: delivery.backendId, teamId: delivery.teamId, runId: delivery.runId,
        memberId: delivery.memberId, generation: delivery.generation,
      });
      if (lifecycle === 'trashed') {
        const before = await first.call('team.lifecycle.read', {});
        await first.call('team.lifecycle.change', { action: 'trash', expectedRevision: before.revision });
      }
      const before = await first.call('team.lifecycle.read', {});
      assert.equal(before.cleanupPending, false);
      if (lifecycle === 'trashed')
        assert.ok(typeof before.deletedAt === 'string' && before.deletedAt.length > 0);
      else assert.equal(before.deletedAt, null);
      const ownerBefore = record(store.read('state.json'));
      assert.equal((await first.host.dispose()).cleanup, 'completed');

      // Previously this second original constructor held in RuntimeTeamInitialization.finish:
      // createMemberEntry materialized launchPolicy on the same object as profile.teams.
      const cold = open();
      await cold.raw('host.handshake', { protocolVersion: 1 });
      assert.deepEqual(await cold.call('team.lifecycle.read', {}), before);
      assert.deepEqual(new FileTeamRuntimeBindings(store).current(delivery), retained);
      const ownerAfter = record(store.read('state.json'));
      assert.deepEqual(ownerAfter.members, ownerBefore.members);
      assert.deepEqual(ownerAfter.grants, ownerBefore.grants);
      assert.deepEqual(selected, original);
      assert.equal(Object.hasOwn(member, 'launchPolicy'), false);
      assert.equal(providerCalls, 0);
    });
}

for (const changed of ['owner', 'model', 'launch-policy'] as const) {
  test('pending runtime preparation still holds a changed original ' + changed + ' profile', async () => {
    const selected = profile('/TEST/no-native-execution');
    const teams = new Map<string, HostedTeam>(), entries = new Map<string, MemberEntry>();
    const entered = Promise.withResolvers<void>(), released = Promise.withResolvers<void>();
    const unexpected = (): never => assert.fail('A changed original cannot install or inspect retained runtime');
    const captures = new RuntimeTeamCaptures({
      profile: selected, hostIncarnation: 'TEST-host', teams, assertCurrent() {},
      readRuntimeSiblings: unexpected, install: unexpected,
    });
    const initialization = new RuntimeTeamInitialization({
      profile: selected, teams, captures, entries, install: unexpected, assertCurrent() {},
      prepareSources() { entered.resolve(); return released.promise; },
    });
    const pending = initialization.initialize();
    await entered.promise;
    if (changed === 'owner') selected.owner.revision = 'TEST-changed-revision';
    else if (changed === 'launch-policy') selected.teams[0]!.members[0]!.launchPolicy = 'skip';
    else {
      assert.ok(selected.runtime);
      selected.runtime.members[0]!.model = 'TEST-changed-model';
    }
    released.resolve();
    await assert.rejects(pending, error => error instanceof RuntimeOwnerError && error.code === 'hold');
    assert.equal(initialization.ready, false);
    assert.equal(entries.size, 0);
    await assert.rejects(initialization.initialize(), error =>
      error instanceof RuntimeOwnerError && error.code === 'hold');
  });
}

test('bounded raw observation rejects a file that changes after the actual open-file read', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-profile-observation-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'profile.json'), bytes = JSON.stringify({ value: 'TEST-original' });
  writeFileSync(path, bytes, { mode: 0o600 });
  const selection = { path, sha256: createHash('sha256').update(bytes).digest('hex'),
    role: 'host-profile' as const };
  const actualRead = fs.readSync;
  let observed = false;
  fs.readSync = ((...args: Parameters<typeof fs.readSync>) => {
    const count = actualRead(...args);
    if (!observed) {
      observed = true;
      writeFileSync(path, JSON.stringify({ value: 'TEST-replaced' }));
    }
    return count;
  }) as typeof fs.readSync;
  syncBuiltinESMExports();
  try {
    assert.throws(() => captureProfileOriginal(selection));
    assert.equal(observed, true, 'The actual bounded fd read reached its post-read identity guard');
  } finally {
    fs.readSync = actualRead;
    syncBuiltinESMExports();
  }
});
