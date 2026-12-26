import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import crypto, { createHash } from 'node:crypto';
import fs, { chmodSync, linkSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync,
  symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { test, type TestContext } from 'node:test';
import { acquireProfileWriterLease, assertAcquiredProfileWriterLease } from '../dist/adapters/profile/ProfileWriterLease.js';
import { FileTeamRuntimeBindings } from '../dist/adapters/team/FileTeamRuntimeBindings.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { createTeamHost } from '../dist/composition/TeamHost.js';
import { RuntimeTeamCaptures } from '../dist/composition/RuntimeTeamCaptures.js';
import { RuntimeTeamInitialization } from '../dist/composition/RuntimeTeamInitialization.js';
import { RuntimeOwnerError } from '../dist/runtime/contracts.js';
import { captureProfileOriginal, captureProfileOriginalAsync, CapturedProfileOriginal,
  readCapturedProfile } from '../dist/owned-process/readCapturedProfile.js';
import { assertInstalledRuntimeSourceAuthority, captureTeamHostProfile, installRuntimeSourceAuthority,
  InstalledRuntimeSourceAuthority, readInstalledRuntimeSourceAuthority, readTeamHostProfile } from '../dist/composition/readProfile.js';
import { teamHostProfileSchema } from '../dist/composition/teamHostProfile.js';
import { ManagementCommandError } from '../dist/management/commandRecords.js';
import type { HostSourceInstallation } from '../dist/composition/readProfile.js';
import type { HostedTeam, MemberEntry } from '../dist/composition/MemberEntry.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { FileRuntimeStore } from '../dist/adapters/runtime/FileRuntimeStore.js';
import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { createInitialRuntimePreparation } from '../dist/composition/RuntimeTeamInitialization.js';
import { createRuntimeTeamLaunch } from '../dist/composition/createRuntimeTeamLaunch.js';
import { publishPreparedInitialMembers } from '../dist/composition/TeamLaunchComposition.js';
import { registerRuntimeOpening } from '../dist/composition/createRuntimeLifecyclePorts.js';
import { readRuntimeCaptureRecord } from '../dist/composition/retainedRuntimeCapture.js';
import { RuntimeOwner } from '../dist/runtime/RuntimeOwner.js';
import { RuntimeSessionPreparation } from '../dist/runtime/RuntimeOpenPreparation.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { TeamLaunchError } from '../dist/team-launch/contracts.js';
import { initialContextDigest } from '../dist/team-launch/context.js';
import { goalHost, GoalSession, success } from './fixtures/autonomous-goal-host.ts';
import type { SecretFingerprintKdf } from '../dist/management/secretFingerprint.js';
import type { TeamLaunchRecord } from '../dist/team-launch/contracts.js';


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
      const maximumBytes = role === 'host-profile' ? 64 * 1024 * 1024 : 256 * 1024;
      const boundary = write('"' + 'x'.repeat(maximumBytes - 2) + '"');
      assert.equal(fs.statSync(path).size, maximumBytes);
      assert.equal((await capture({ ...boundary, role })).value, 'x'.repeat(maximumBytes - 2));
      const oversized = write('"' + 'x'.repeat(maximumBytes - 1) + '"');
      assert.equal(fs.statSync(path).size, maximumBytes + 1);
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
      const prepared = initialMemberFixture(t, selected);
      await prepared.first();
      prepared.release();
      const first = open();
      await first.raw('host.handshake', { protocolVersion: 1 });
      const store = new TeamOwnerStore(root, team.binding.teamName);
      const retained = new FileTeamRuntimeBindings(store).current(delivery);
      assert.ok(retained);
      assert.equal(retained.skipped, false, 'The actual selected preparation persisted the implicit launch policy');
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
  test(
    'pending runtime metadata initialization still holds a changed original ' +
      changed +
      ' profile',
    async () => {
      const selected = profile('/TEST/no-native-execution');
      const teams = new Map<string, HostedTeam>(),
        entries = new Map<string, MemberEntry>();
      const unexpected = (): never =>
        assert.fail('A changed original cannot install or inspect retained runtime');
      const captures = new RuntimeTeamCaptures({
        profile: selected,
        hostIncarnation: 'TEST-host',
        teams,
        assertCurrent() {},
        readRuntimeSiblings: unexpected,
        install: unexpected,
        captureFingerprintIdentity: unexpected,
        assertOriginal: unexpected,
        readQualified: unexpected,
        installMetadata: unexpected,
      });
      const initialization = new RuntimeTeamInitialization({
        profile: selected,
        teams,
        captures,
        entries,
        install: unexpected,
        assertCurrent() {},
      });
      // Metadata initialization owns its scheduled callback; it does not run material preparation.
      const pending = initialization.initialize();
      if (changed === 'owner') selected.owner.revision = 'TEST-changed-revision';
      else if (changed === 'launch-policy') selected.teams[0]!.members[0]!.launchPolicy = 'skip';
      else {
        assert.ok(selected.runtime);
        selected.runtime.members[0]!.model = 'TEST-changed-model';
      }
      await assert.rejects(
        pending,
        (error) => error instanceof RuntimeOwnerError && error.code === 'hold'
      );
      assert.equal(initialization.ready, false);
      assert.equal(entries.size, 0);
      await assert.rejects(
        initialization.initialize(),
        (error) => error instanceof RuntimeOwnerError && error.code === 'hold'
      );
    }
  );
}

test('bounded raw observation rejects a file that changes after the actual open-file read', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-profile-observation-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'profile.json'), bytes = JSON.stringify({ value: 'TEST-original' });
  writeFileSync(path, bytes, { mode: 0o600 });
  // The same-size rewrite below can land in the coarse Linux (<6.13) clock tick of this write,
  // leaving mtime/ctime unchanged. Backdate mtime so the rewrite is observable by its stamps.
  const past = new Date(Date.now() - 60_000);
  utimesSync(path, past, past);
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


/** Actual original owners and preparation; no provider is allocated by this fixture. */
function initialMemberFixture(t: TestContext, input?: TeamHostProfile, preparation?: {
  entered: ReturnType<typeof Promise.withResolvers<void>>;
  release: ReturnType<typeof Promise.withResolvers<void>>;
}) {
  const root = input?.owner.storageRoot ?? realpathSync(mkdtempSync(join(tmpdir(), 'TEST-initial-members-')));
  const raw = input ?? profile(root);
  if (!input) {
    const team = raw.teams[0]!, member = team.members[0]!, base = raw.runtime!.members[0]!;
    assert.ok(member.delivery);
    team.members.push({ memberId: 'worker', name: 'worker', role: 'member',
      delivery: { ...member.delivery, memberId: 'worker' } });
    team.grants.push({ principalId: 'worker-principal', memberName: 'worker',
      permissions: ['read', 'task.write', 'message.write'] });
    raw.runtime!.members.push({ ...structuredClone(base), memberId: 'worker',
      principalId: 'worker-principal', sessionId: 'TEST-worker-session', configRevision: 'TEST-worker-config',
      environment: { ...base.environment, TEST_WORKER: 'TEST-distinct-material' } });
  }
  const selected = teamHostProfileSchema.parse(raw), original = structuredClone(selected);
  const lease = acquireProfileWriterLease(root), opening = new Set<Promise<unknown>>();
  const guard = () => { lease.assertCurrent(); assert.deepEqual(selected, original); };
  const definition = structuredClone(selected.teams[0]!);
  const store = new TeamOwnerStore(root, definition.binding.teamName);
  const owner = createFilesystemTeamOwner({ root, store, binding: definition.binding,
    members: definition.members.map(({ memberId, name, role, delivery, settings }) => ({
      memberId, name, role,
      ...(delivery === undefined ? {} : { delivery }),
      ...(settings === undefined ? {} : { settings }),
    })),
    grants: definition.grants.map(({ principalId, memberName, permissions, revoked }) => ({
      principalId, memberName, permissions,
      ...(revoked === undefined ? {} : { revoked }),
    })),
  });
  const team: HostedTeam = { definition, owner, connection: owner.connect(selected.principalId) };
  const files = new FileRuntimeStore(root);
  let native = 0;
  const runtime = new RuntimeOwner({ store: files, checkpoints: files, events: files,
    profileId: selected.owner.profileId, hostIncarnation: 'TEST-initial-host',
    authorize: (_binding, action) => owner.withLaunchAuthority(selected.principalId,
      action === 'read' ? 'read' : 'control', () => true),
    driverFactory: {
      open: async () => { native++; return assert.fail('This fixture never admits native work'); },
      ...(preparation ? { prepareOpen: async () => {
        preparation.entered.resolve(); await preparation.release.promise;
        throw new RuntimeOwnerError('hold');
      } } : {}),
    },
  });
  const header = new FileHostFingerprintIdentity(root,
    { ownerId: selected.owner.ownerId, profileId: selected.owner.profileId }, guard);
  const captureFingerprintIdentity = (descriptor?: Readonly<SecretFingerprintKdf>) => {
    guard();
    const existing = header.readExisting();
    if (descriptor) {
      assert.ok(existing, 'marked original requires its existing physical Header');
      assert.deepEqual(existing.value.fingerprintKdf, descriptor);
      return existing;
    }
    return existing ?? header.createInitial(guard);
  };
  const rows = selected.runtime!.members.map((_profile, index) =>
    createInitialRuntimePreparation({ profile: selected, team, index,
      assertCurrent: guard, captureFingerprintIdentity }));
  const entries: MemberEntry[] = [];
  let launch: ReturnType<typeof createRuntimeTeamLaunch> | undefined;
  const read = () => owner.withLaunchAuthority(selected.principalId, 'read', (_revision, actual) =>
    readRuntimeCaptureRecord({ directory: store.directory, read: actual.read }, definition.scope.runId));
  t.after(async () => {
    preparation?.release.resolve();
    await Promise.allSettled([...opening]);
    await runtime.settlePreparations();
    lease.release();
    if (!input) rmSync(root, { recursive: true, force: true });
  });
  return {
    root, selected, team, store, files, runtime, rows, entries, read, guard,
    release: () => lease.release(), native: () => native,
    async first() {
      assert.equal(launch, undefined);
      const entry = await rows[0]!.prepare(guard);
      entries.push(entry);
      launch = createRuntimeTeamLaunch({ root, team, entries, principalId: selected.principalId,
        hostIncarnation: 'TEST-initial-host', runtime,
        isCurrent: candidate => entries.includes(candidate), isSealed: () => false,
        assertWriter: guard, trackOpening: (work, scope) => registerRuntimeOpening(opening, work, scope),
        onProgress() {}, readObservations: () => rows.map(row => row.observation) });
      return launch;
    },
    async worker() { assert.ok(rows[1]); return rows[1].prepare(guard); },
    publish(entry: MemberEntry) {
      assert.ok(launch);
      publishPreparedInitialMembers({ profile: selected, team, launch, entries: [entry], runtime,
        assertCurrent: guard,
        readRuntimeSiblings: binding => files.fenced(binding, tx => tx.siblings()) });
      entries.push(entry);
    },
    mutate(change: (value: TeamLaunchRecord) => void) {
      owner.withLaunchAuthority(selected.principalId, 'control', () => {
        const value = read(); assert.ok(value); change(value);
        value.fingerprint = runtimeDigest(value.definition);
        store.write(`launches/${runtimeDigest(definition.scope.runId)}.json`, value);
      });
    },
  };
}


test('initial members qualify separately through the actual warm Host',
  { concurrency: false, timeout: 30000 }, async t => {
    const kdf = t.mock.method(crypto, 'scrypt'); syncBuiltinESMExports();
    try {
      const f = await goalHost(t);
      assert.equal(kdf.mock.callCount(), 0, 'metadata startup cannot qualify either member');
      await f.open('lead');
      const before = readRuntimeCaptureRecord(f.teamStore, f.runtimeBinding('lead').runId);
      assert.ok(before);
      const lead = before.definition.members.find(row => row.memberId === 'lead-id');
      assert.ok(lead?.configurationIdentity && lead.baseConfigurationIdentity);
      assert.equal(before.definition.members.find(row => row.memberId === 'worker-id')?.configurationDigest, null);
      assert.equal(f.runtime('worker'), undefined);
      assert.equal(kdf.mock.callCount(), 1, 'only the selected lead material enters the KDF');
      success(await f.rpc('runtime.read', { memberId: 'worker-id' }));
      assert.equal(kdf.mock.callCount(), 1, 'deferred metadata is not material preparation');
      await f.open('worker');
      const after = readRuntimeCaptureRecord(f.teamStore, f.runtimeBinding('worker').runId);
      assert.ok(after);
      assert.deepEqual(after.definition.members.find(row => row.memberId === 'lead-id'), lead);
      const worker = after.definition.members.find(row => row.memberId === 'worker-id');
      assert.ok(worker?.configurationIdentity && worker.baseConfigurationIdentity);
      assert.deepEqual(worker.binding, f.runtimeBinding('worker'));
      assert.equal(kdf.mock.callCount(), 2, 'only the later selected worker adds a derivation');
      assert.equal(f.opens(), 2);
      assert.equal(f.runtime('worker')?.phase, 'allocated');
      assert.equal((await f.close()).cleanup, 'completed');
    } finally { kdf.mock.restore(); syncBuiltinESMExports(); }
  });

test('initial members resume selected qualification from a real cold no-allocation checkpoint',
  { concurrency: false, timeout: 30000 }, async t => {
    const kdf = t.mock.method(crypto, 'scrypt'); syncBuiltinESMExports();
    const preparationFailures: Array<Record<string, string | number | null>> = [];
    const deadlines = new WeakMap<RuntimeSessionPreparation, number>();
    const preparationEntered = Promise.withResolvers<void>();
    let originalDeadline: number | undefined, clockStarted = false;
    const failure = (phase: string, deadline: number | undefined) => (error: unknown) => {
      try {
        if (preparationFailures.length < 4) preparationFailures.push({
          phase, at: Date.now(), deadline: deadline ?? null,
          code: error instanceof RuntimeOwnerError || error instanceof TeamLaunchError ? error.code : null,
          reason: error instanceof TeamLaunchError ? error.reason : null,
          site: error instanceof Error ? error.stack?.match(/\/dist\/[\w/.-]+:\d+:\d+/u)?.[0] ?? null : null,
        });
      } catch { /* Observe the same rejection without changing its original flight. */ }
    };
    const prepareSession = RuntimeOwner.prototype.prepareSession;
    t.mock.method(RuntimeOwner.prototype, 'prepareSession', function (
      this: RuntimeOwner, ...args: Parameters<typeof prepareSession>
    ) {
      const flight = prepareSession.apply(this, args);
      void flight.result.then(prepared => {
        if (args[2]) deadlines.set(prepared, args[2].deadlineMs);
      }, failure('prepare', args[2]?.deadlineMs));
      originalDeadline = args[2]?.deadlineMs;
      preparationEntered.resolve();
      return flight;
    });
    const open = RuntimeSessionPreparation.prototype.open;
    t.mock.method(RuntimeSessionPreparation.prototype, 'open', function (
      this: RuntimeSessionPreparation, ...args: Parameters<typeof open>
    ) {
      const refused = failure('consume', deadlines.get(this));
      try {
        const work = open.apply(this, args); void work.catch(refused); return work;
      } catch (error) { refused(error); throw error; }
    });
    const f = initialMemberFixture(t);
    let host: ReturnType<typeof createTeamHost> | undefined;
    const input = new PassThrough(), output = new PassThrough(), lines = createInterface({ input: output });
    try {
      await f.first();
      const before = f.read(); assert.ok(before);
      assert.equal(kdf.mock.callCount(), 1);
      for (const member of f.selected.teams[0]!.members) {
        assert.ok(member.delivery);
        assert.equal(f.files.fenced(member.delivery, tx => tx.get()), undefined);
      }
      // Every original preparation callback is settled and no Runtime/native owner was allocated.
      // Releasing this real producer lease preserves the checkpoint without fabricating a crash.
      f.release();
      let opens = 0;
      host = createTeamHost(f.selected, { input, output }, {
        createProvider(context) {
          const session = new GoalSession('TEST-cold-' + context.profile.memberId, context.onProgress);
          const current = () => session.ready && !session.sealed && context.isCurrent();
          return {
            factory: { open: async () => { opens++;
              return { driver: session, capabilities: [...context.request.requiredCapabilities] }; } },
            isReady: current,
            initialContextEvidence: () => current() ? { kind: 'native-configuration',
              contextDigest: initialContextDigest(context.instructions),
              generation: context.endpoint.binding.generation, configRevision: context.request.configRevision } : undefined,
            seal() { session.sealed = true; }, cleanup: async () => true,
          };
        },
      });
      let sequence = 0;
      const frames = lines[Symbol.asyncIterator]();
      const request = async (method: string, params: unknown) => {
        const id = ++sequence; input.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
        for (;;) {
          const next = await frames.next(); assert.equal(next.done, false);
          const frame = record(JSON.parse(next.value)); if (frame.id !== id) continue;
          assert.equal(frame.error, undefined); return frame.result;
        }
      };
      const rpc = (method: string, payload: unknown) => request(method, {
        commandId: 'TEST-cold-initial-' + (sequence + 1),
        binding: { schemaVersion: 1, handleId: 'TEST-cold-initial', owner: f.selected.owner,
          scope: f.selected.teams[0]!.scope }, payload,
      });
      await request('host.handshake', { protocolVersion: 1 });
      success(await rpc('runtime.read', { memberId: 'worker' }));
      assert.equal(kdf.mock.callCount(), 1, 'cold metadata cannot rederive the retained lead');
      assert.equal(opens, 0);
      const openingAt = Date.now();
      t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: openingAt }); clockStarted = true;
      const opening = rpc('runtime.open', { memberId: 'worker' });
      await preparationEntered.promise;
      t.mock.timers.tick(17);
      const opened = success(await opening);
      const after = readRuntimeCaptureRecord(f.store, f.selected.teams[0]!.scope.runId);
      assert.ok(after);
      assert.deepEqual(after.definition.members[0], before.definition.members[0]);
      assert.ok(after.definition.members[1]!.configurationIdentity);
      assert.equal(kdf.mock.callCount(), 2);
      assert.equal(opens, 1, JSON.stringify({ opened, attempts: after.members, preparationFailures }));
      const attempt = after.members.find(row => row.memberId === 'worker')!.attempts.at(-1)!;
      assert.equal(attempt.startedAtMs, openingAt);
      assert.equal(attempt.deadlineMs, openingAt + 1000, 'cold Open keeps the original member budget');
      assert.equal(originalDeadline, attempt.deadlineMs, 'the real preparation receives that same cutoff');
      t.mock.timers.tick(983);
    } finally {
      if (clockStarted) t.mock.timers.reset();
      if (host) assert.equal((await host.dispose()).cleanup, 'completed');
      lines.close(); input.destroy(); output.destroy();
      kdf.mock.restore(); syncBuiltinESMExports();
    }
  });

test('initial partial publication preserves the original owner, sibling state and clock',
  { concurrency: false, timeout: 15000 }, async t => {
    const f = initialMemberFixture(t), beforeWorker = f.rows[1]!.observation;
    assert.equal(f.rows[0]!.observation.profilePairs, undefined);
    assert.equal(beforeWorker.profilePairs, undefined);
    assert.equal(fs.existsSync(join(f.root, '.host-fingerprint-identity.json')), false);
    const launch = await f.first(), before = f.read(); assert.ok(before);
    assert.throws(() => beforeWorker.assertOriginal(), 'actual absence differs from an existing deferred tuple');
    const worker = f.rows[1]!.observation; worker.assertOriginal();
    assert.equal(worker.profilePairs, undefined);
    assert.throws(() => new FileTeamRuntimeBindings(f.store).profileOriginal(worker.delivery),
      'the generic runnable reader remains strict');
    const entry = await f.worker(); f.publish(entry);
    const after = f.read(); assert.ok(after);
    assert.equal(launch.read().rosterRevision, after.definition.rosterRevision,
      'the same original Owner accepts its own publication');
    assert.deepEqual(after.members[0], before.members[0]);
    assert.deepEqual(after.definition.members[0], before.definition.members[0]);
    assert.deepEqual(after.retries, before.retries);
    const oldAttempt = before.members[1]!.attempts[0]!, attempt = after.members[1]!.attempts[0]!;
    assert.equal(attempt.attemptId, oldAttempt.attemptId);
    assert.equal(attempt.hostIncarnation, oldAttempt.hostIncarnation);
    assert.equal(attempt.startedAtMs, oldAttempt.startedAtMs);
    assert.equal(attempt.deadlineMs, oldAttempt.deadlineMs);
    assert.equal(attempt.status, 'not-started');
    assert.equal(attempt.claimed, false);
    assert.ok(new FileTeamRuntimeBindings(f.store).profileOriginal(entry.delivery).pairs);
    assert.equal(f.native(), 0);
  });

for (const field of ['profile', 'configuration', 'config', 'binding', 'delivery'] as const) {
  test('initial metadata keeps canonical omissions but detects current ' + field + ' replacement',
    { concurrency: false, timeout: 15000 }, async t => {
      const f = initialMemberFixture(t); await f.first();
      const observation = f.rows[1]!.observation;
      const path = join(f.store.directory, 'launches', runtimeDigest(f.team.definition.scope.runId) + '.json');
      const before = fs.readFileSync(path);
      assert.ok(observation[field]);
      const current = observation[field] as unknown as Record<string, unknown>;
      const original = structuredClone(current);
      Object.assign(current, { TEST_optional_omission: undefined });
      observation.assertOriginal();
      delete current.TEST_optional_omission;
      observation.assertOriginal();
      if (field === 'profile') current.cwd = String(current.cwd) + '/TEST-replaced';
      else if (field === 'configuration') current.model = String(current.model) + '-TEST-replaced';
      else current.generation = typeof current.generation === 'string'
        ? String(Number(current.generation) + 1) : Number(current.generation) + 1;
      assert.throws(() => observation.assertOriginal(), { code: 'hold' });
      for (const key of Object.keys(current)) delete current[key];
      Object.assign(current, original);
      assert.throws(() => observation.assertOriginal(), { code: 'hold' },
        'restoring a public projection cannot revive an observed lost original');
      assert.throws(() => observation.assertProfileIdentity(), { code: 'hold' });
      assert.deepEqual(fs.readFileSync(path), before);
      assert.equal(f.native(), 0);
    });
}

for (const loss of ['claimed', 'clock', 'member-removed', 'file-removed', 'pair-companion'] as const) {
  test('initial deferred source retains observed ' + loss + ' loss after original-byte restoration',
    { concurrency: false, timeout: 15000 }, async t => {
      const f = initialMemberFixture(t); await f.first();
      const observation = f.rows[1]!.observation;
      const path = join(f.store.directory, 'launches', runtimeDigest(f.team.definition.scope.runId) + '.json');
      const bytes = fs.readFileSync(path);
      if (loss === 'file-removed') rmSync(path);
      else f.mutate(value => {
        const member = value.definition.members[1]!, state = value.members[1]!;
        if (loss === 'claimed') state.attempts[0]!.claimed = true;
        if (loss === 'clock') state.attempts[0]!.startedAtMs = 1;
        if (loss === 'member-removed') { value.definition.members.pop(); value.members.pop(); }
        if (loss === 'pair-companion') {
          const identity = value.definition.members[0]!.configurationIdentity;
          assert.ok(identity); member.configurationIdentity = identity;
        }
      });
      assert.throws(() => observation.assertOriginal());
      writeFileSync(path, bytes);
      assert.throws(() => observation.assertOriginal(), 'an issued original never heals');
      await assert.rejects(f.worker());
      assert.equal(f.native(), 0);
    });
}

test('initial qualification cannot erase an actual no-allocation Skip intent',
  { concurrency: false, timeout: 15000 }, async t => {
    const f = initialMemberFixture(t), launch = await f.first();
    const actions = launch.memberActions(), current = actions.read('worker');
    actions.prepare({ commandId: 'TEST-worker-skip', launchId: current.launchId,
      rosterRevision: current.rosterRevision, memberId: 'worker', expectedGeneration: '1', action: 'skip' },
      { ...current.member, skipped: true });
    const before = f.read(); await assert.rejects(f.worker());
    assert.deepEqual(f.read(), before);
    assert.equal(f.native(), 0);
  });

test('initial publication refuses even released Runtime history for the same member',
  { concurrency: false, timeout: 15000 }, async t => {
    const f = initialMemberFixture(t); await f.first();
    const entry = await f.worker(), before = f.read();
    const retired = { ...entry.binding, runId: 'TEST-earlier-run', generation: 'TEST-earlier-generation' };
    const stopped = await f.runtime.stopCapturedSession(retired);
    assert.equal(stopped.phase, 'closed'); assert.equal(stopped.custody, 'released');
    assert.doesNotThrow(() => f.runtime.assertMemberReleased(entry.binding));
    assert.throws(() => f.publish(entry), error => error instanceof TeamLaunchError && error.code === 'hold');
    assert.deepEqual(f.read(), before);
    assert.equal(f.entries.length, 1); assert.equal(f.native(), 0);
  });

test('initial publication holds the real sibling opening until its callback settles',
  { concurrency: false, timeout: 15000 }, async t => {
    const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    const f = initialMemberFixture(t, undefined, { entered, release }), launch = await f.first();
    const opening = launch.startMember('lead'); assert.ok(opening);
    await entered.promise;
    const before = f.read(); assert.ok(before);
    const entry = await f.worker();
    assert.throws(() => f.publish(entry), error => error instanceof TeamLaunchError && error.code === 'hold');
    const blocked = f.read(); assert.ok(blocked);
    assert.deepEqual(blocked.definition, before.definition);
    assert.equal(blocked.members[0]!.attempts[0]!.startedAtMs, before.members[0]!.attempts[0]!.startedAtMs);
    assert.equal(blocked.members[0]!.attempts[0]!.deadlineMs, before.members[0]!.attempts[0]!.deadlineMs);
    assert.equal(f.entries.length, 1);
    release.resolve(); await opening;
    f.publish(entry);
    assert.equal(f.entries.length, 2); assert.equal(f.native(), 0);
  });


function installationFixture(t: TestContext, configure?: (value: TeamHostProfile) => void) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-source-installation-')));
  const storageRoot = join(root, 'store'), rawParent = join(root, 'raw'), descriptorParent = join(root, 'desktop');
  for (const path of [storageRoot, rawParent, descriptorParent]) mkdirSync(path);
  const rawProfile = profile(storageRoot);
  rawProfile.management = ['selected', 'unselected'].map(label => ({
    provider: 'claude', sdkRevision: '0.3.305', configNamespace: 'custom-directory',
    profileId: 'TEST-' + label, accountBinding: 'TEST-account-' + label,
    configRevision: 'TEST-config-' + label, cwd: storageRoot, timeoutMs: 1000,
    executable: { path: join(storageRoot, 'TEST-no-native-execution'), sha256: 'c'.repeat(64) },
    environment: { HOME: storageRoot, CLAUDE_CONFIG_DIR: storageRoot, PATH: '/TEST/no-native-execution' },
  }));
  configure?.(rawProfile);
  const selected = structuredClone(teamHostProfileSchema.parse(rawProfile));
  const lease = acquireProfileWriterLease(storageRoot), release = lease.release;
  t.after(() => { release(); rmSync(root, { recursive: true, force: true }); });
  function write(path: string, value: unknown, mode: number) {
    const bytes = JSON.stringify(value);
    writeFileSync(path, bytes, { mode });
    chmodSync(path, mode);
    return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  const raw = write(join(rawParent, 'profile.json'), rawProfile, 0o644);
  const ref = { ownerId: selected.owner.ownerId, revision: selected.owner.revision };
  const descriptorValue = {
    schemaVersion: 1 as const, defaultOwner: { ...ref },
    owners: [{ ...ref, storageRoot, profile: {
      profileId: 'TEST-launcher-namespace', nodeExecutable: process.execPath, nodeVersion: process.version,
      nodeSha256: selected.owner.nodeSha256, hostEntry: join(storageRoot, 'TEST-no-Host-entry'),
      hostEntrySha256: selected.owner.hostEntrySha256, expectedBuildId: selected.owner.buildId,
      cwd: storageRoot, env: { HOME: storageRoot,
        LEGACY_AGENT_HOST_PROFILE_PATH: raw.path, LEGACY_AGENT_HOST_PROFILE_SHA256: raw.sha256 },
      startupTimeoutMs: 1000, requestTimeoutMs: 1000, writeTimeoutMs: 1000, shutdownTimeoutMs: 1000,
    } }],
    handles: [],
    management: [{ runtimeId: 'claude' as const, owner: { ...ref }, contextId: 'TEST-context',
      projectPath: null, profileId: 'TEST-selected', configRevision: 'TEST-config-selected' }],
  };
  const descriptorPath = join(descriptorParent, 'descriptor.json');
  const writeDescriptor = () => write(descriptorPath, descriptorValue, 0o600);
  const descriptor = writeDescriptor();
  const installation = (kind: HostSourceInstallation['kind']): HostSourceInstallation =>
    kind === 'file-desktop' ? { kind, profile: raw, descriptor } :
      kind === 'file-host-profile' ? { kind, profile: raw } : { kind };
  return { root, storageRoot, rawParent, descriptorParent, selected, rawProfile, lease,
    raw, descriptor, descriptorValue, installation, write, writeDescriptor };
}

const installationHeld = (error: unknown) =>
  error instanceof ManagementCommandError && error.code === 'held';

test('installation compares the complete independently parsed raw Host profile', t => {
  const f = installationFixture(t);
  const mismatches = [
    (value: TeamHostProfile) => { value.owner.profileId = 'TEST-other-raw-namespace'; },
    (value: TeamHostProfile) => { value.principalId = 'TEST-other-principal'; },
    (value: TeamHostProfile) => { value.management![1]!.timeoutMs++; },
    (value: TeamHostProfile) => { value.runtime!.members[0]!.model = 'TEST-other-model'; },
    (value: TeamHostProfile) => { value.teams[0]!.members[0]!.launchPolicy = 'skip'; },
  ];
  for (const mismatch of mismatches) {
    const candidate = structuredClone(f.selected);
    mismatch(candidate);
    assert.throws(() => installRuntimeSourceAuthority(candidate, f.lease,
      f.installation('file-host-profile')), installationHeld);
  }
  const invalid = { ...f.selected, unexpected: 'TEST-closed-profile' };
  assert.throws(() => installRuntimeSourceAuthority(invalid, f.lease,
    f.installation('programmatic-host-profile')), installationHeld);
  assertInstalledRuntimeSourceAuthority(installRuntimeSourceAuthority(f.selected, f.lease,
    f.installation('file-host-profile')), f.selected);
});

for (const mismatch of ['owner-id', 'owner-revision', 'storage-root', 'build', 'node-pin',
  'entry-pin', 'raw-path', 'raw-pin'] as const) {
  test('Desktop installation refuses the independent ' + mismatch + ' owner join', t => {
    const f = installationFixture(t), owner = f.descriptorValue.owners[0]!;
    if (mismatch === 'owner-id' || mismatch === 'owner-revision') {
      const key = mismatch === 'owner-id' ? 'ownerId' : 'revision';
      owner[key] = 'TEST-other-owner-coordinate';
      f.descriptorValue.defaultOwner[key] = owner[key];
      f.descriptorValue.management[0]!.owner[key] = owner[key];
    }
    if (mismatch === 'storage-root') owner.storageRoot = f.root;
    if (mismatch === 'build') owner.profile.expectedBuildId = 'TEST-other-build';
    if (mismatch === 'node-pin') owner.profile.nodeSha256 = 'd'.repeat(64);
    if (mismatch === 'entry-pin') owner.profile.hostEntrySha256 = 'd'.repeat(64);
    if (mismatch === 'raw-path') owner.profile.env.LEGACY_AGENT_HOST_PROFILE_PATH = join(f.rawParent, 'other.json');
    if (mismatch === 'raw-pin') owner.profile.env.LEGACY_AGENT_HOST_PROFILE_SHA256 = 'd'.repeat(64);
    assert.throws(() => installRuntimeSourceAuthority(f.selected, f.lease,
      { kind: 'file-desktop', profile: f.raw, descriptor: f.writeDescriptor() }), installationHeld);
    assertAcquiredProfileWriterLease(f.lease, f.storageRoot);
  });
}

test('actual Codex capture transforms remain idempotent across strict raw installation', t => {
  const f = installationFixture(t, selected => {
    const member = selected.runtime!.members[0]!;
    assert.equal(member.provider, 'claude');
    if (member.provider !== 'claude') return assert.fail('TEST expected the Claude fixture');
    const { nativeTools: _nativeTools, autoAllowedTools: _autoAllowedTools, ...common } = member;
    selected.runtime = { members: [{
      ...common, provider: 'codex', protocolRevision: '0.162.0',
      environment: { HOME: selected.owner.storageRoot, CODEX_HOME: selected.owner.storageRoot },
      nativeOptions: { approvalPolicy: 'never', sandbox: 'read-only' },
      capturedMcpCatalog: { digest: 'd'.repeat(64), servers: [{
        name: 'TEST-unexecuted-catalog', enabled: true,
        transport: { type: 'stdio', command: '/TEST/no-native-execution' },
      }] },
    }] };
  });
  const parsed = teamHostProfileSchema.parse(f.selected);
  assert.deepEqual(parsed, f.selected);
  const member = parsed.runtime!.members[0]!;
  assert.equal(member.provider, 'codex');
  if (member.provider !== 'codex') return assert.fail('TEST expected the Codex selection');
  assert.ok(member.capturedMcpCatalog);
  assert.equal(Object.isFrozen(member.capturedMcpCatalog), true);
  assert.equal(Object.isFrozen(member.capturedMcpCatalog.servers), true);
  const issuer = installRuntimeSourceAuthority(f.selected, f.lease, f.installation('file-desktop'));
  assertInstalledRuntimeSourceAuthority(issuer, f.selected);
});

for (const mutation of ['owner', 'unselected-management', 'runtime'] as const) {
  test('installed full profile loss remains sticky after restoring ' + mutation, t => {
    const f = installationFixture(t), before = structuredClone(f.selected);
    const issuer = installRuntimeSourceAuthority(f.selected, f.lease, f.installation('programmatic-host-profile'));
    if (mutation === 'owner') f.selected.owner.profileId = 'TEST-changed-namespace';
    if (mutation === 'unselected-management') f.selected.management![1]!.timeoutMs++;
    if (mutation === 'runtime') f.selected.runtime!.members[0]!.model = 'TEST-changed-model';
    assert.throws(() => assertInstalledRuntimeSourceAuthority(issuer, f.selected), installationHeld);
    Object.assign(f.selected, before);
    assert.throws(() => readInstalledRuntimeSourceAuthority(issuer, f.selected), installationHeld);
    assertAcquiredProfileWriterLease(f.lease, f.storageRoot);
    const fresh = installRuntimeSourceAuthority(f.selected, f.lease, f.installation('programmatic-host-profile'));
    assertInstalledRuntimeSourceAuthority(fresh, f.selected);
    assert.throws(() => assertInstalledRuntimeSourceAuthority(issuer, f.selected), installationHeld);
  });
}

for (const loss of ['raw-file', 'descriptor-file', 'raw-parent', 'descriptor-parent', 'leased-root'] as const) {
  test('installed ' + loss + ' loss cannot be healed by restoring the same original', t => {
    const f = installationFixture(t);
    const issuer = installRuntimeSourceAuthority(f.selected, f.lease, f.installation('file-desktop'));
    const path = loss === 'raw-file' ? f.raw.path : loss === 'descriptor-file' ? f.descriptor.path :
      loss === 'raw-parent' ? f.rawParent : loss === 'descriptor-parent' ? f.descriptorParent : f.storageRoot;
    const moved = path + '-TEST-retained';
    renameSync(path, moved);
    try {
      assert.throws(() => assertInstalledRuntimeSourceAuthority(issuer, f.selected), installationHeld);
    } finally { renameSync(moved, path); }
    assert.throws(() => readInstalledRuntimeSourceAuthority(issuer, f.selected), installationHeld);
    // Existing cleanup still belongs to the real restored lease, not positive installation.
    f.lease.assertCurrent();
    if (loss === 'leased-root') {
      assert.throws(() => installRuntimeSourceAuthority(f.selected, f.lease,
        f.installation('file-desktop')), installationHeld);
    } else {
      const fresh = installRuntimeSourceAuthority(f.selected, f.lease, f.installation('file-desktop'));
      assertInstalledRuntimeSourceAuthority(fresh, f.selected);
    }
    assert.throws(() => assertInstalledRuntimeSourceAuthority(issuer, f.selected), installationHeld);
  });
}

test('released original installation cannot adopt a later acquired lease', t => {
  const f = installationFixture(t);
  const issuer = installRuntimeSourceAuthority(f.selected, f.lease, f.installation('file-host-profile'));
  f.lease.release();
  const next = acquireProfileWriterLease(f.storageRoot);
  try {
    assert.throws(() => assertInstalledRuntimeSourceAuthority(issuer, f.selected), installationHeld);
    const fresh = installRuntimeSourceAuthority(f.selected, next, f.installation('file-host-profile'));
    assertInstalledRuntimeSourceAuthority(fresh, f.selected);
    assert.throws(() => readInstalledRuntimeSourceAuthority(issuer, f.selected), installationHeld);
  } finally { next.release(); }
});

test('failed actual file capture still observes acquired-root loss before returning', t => {
  const f = installationFixture(t), moved = f.storageRoot + '-TEST-moved';
  const actualRead = fs.readSync;
  let reads = 0;
  fs.readSync = ((...args: Parameters<typeof fs.readSync>) => {
    const count = actualRead(...args);
    reads++;
    if (reads === 1) {
      renameSync(f.storageRoot, moved);
      throw new Error('TEST actual file read failed after acquired-root loss');
    }
    return count;
  }) as typeof fs.readSync;
  syncBuiltinESMExports();
  try {
    assert.throws(() => installRuntimeSourceAuthority(f.selected, f.lease,
      f.installation('file-host-profile')), installationHeld);
    assert.equal(reads, 1);
  } finally {
    fs.readSync = actualRead;
    syncBuiltinESMExports();
    renameSync(moved, f.storageRoot);
  }
  assert.throws(() => assertAcquiredProfileWriterLease(f.lease, f.storageRoot));
  assert.throws(() => installRuntimeSourceAuthority(f.selected, f.lease,
    f.installation('file-host-profile')), installationHeld);
  f.lease.assertCurrent();
});

test('file observation cannot replace the copied locators during installation', t => {
  const f = installationFixture(t);
  const installation: HostSourceInstallation = {
    kind: 'file-desktop', profile: { ...f.raw }, descriptor: { ...f.descriptor },
  };
  const actualRead = fs.readSync;
  let changed = false;
  fs.readSync = ((...args: Parameters<typeof fs.readSync>) => {
    const count = actualRead(...args);
    if (!changed) {
      changed = true;
      Object.assign(installation.profile, { path: join(f.root, 'TEST-missing'), sha256: '0'.repeat(64) });
      Object.assign(installation.descriptor, { path: join(f.root, 'TEST-missing'), sha256: '0'.repeat(64) });
    }
    return count;
  }) as typeof fs.readSync;
  syncBuiltinESMExports();
  let issuer: InstalledRuntimeSourceAuthority;
  try {
    issuer = installRuntimeSourceAuthority(f.selected, f.lease, installation);
    assert.equal(changed, true);
  } finally { fs.readSync = actualRead; syncBuiltinESMExports(); }
  assert.equal(readInstalledRuntimeSourceAuthority(issuer, f.selected).kind, 'desktop');
  assertInstalledRuntimeSourceAuthority(issuer, f.selected);
});

test('installation observes a full-profile change made during the actual file read', t => {
  const f = installationFixture(t), before = structuredClone(f.selected);
  const actualRead = fs.readSync;
  let changed = false;
  fs.readSync = ((...args: Parameters<typeof fs.readSync>) => {
    const count = actualRead(...args);
    if (!changed) {
      changed = true;
      f.selected.management![1]!.timeoutMs++;
    }
    return count;
  }) as typeof fs.readSync;
  syncBuiltinESMExports();
  try {
    assert.throws(() => installRuntimeSourceAuthority(f.selected, f.lease,
      f.installation('file-desktop')), installationHeld);
    assert.equal(changed, true);
  } finally { fs.readSync = actualRead; syncBuiltinESMExports(); }
  Object.assign(f.selected, before);
  assertInstalledRuntimeSourceAuthority(installRuntimeSourceAuthority(f.selected, f.lease,
    f.installation('file-desktop')), f.selected);
});

function installationNamespace(root: string) {
  return fs.readdirSync(root, { recursive: true }).sort().map(path => {
    const absolute = join(root, String(path));
    return { path, bytes: fs.statSync(absolute).isFile() ?
      createHash('sha256').update(fs.readFileSync(absolute)).digest('hex') : null };
  });
}

test('installation variants are closed and missing or partial locators never become programmatic authority', t => {
  const f = installationFixture(t), before = installationNamespace(f.root);
  const malformed: unknown[] = [
    undefined, null, {}, { kind: undefined }, { kind: '' }, { kind: 'desktop' }, { kind: 'host-profile' },
    { kind: 'programmatic-host-profile', profile: f.raw },
    { kind: 'programmatic-host-profile', descriptor: undefined },
    { kind: 'file-host-profile' }, { kind: 'file-host-profile', profile: {} },
    { kind: 'file-host-profile', profile: { path: f.raw.path } },
    { kind: 'file-host-profile', profile: { sha256: f.raw.sha256 } },
    { kind: 'file-host-profile', profile: { ...f.raw, unexpected: true } },
    { kind: 'file-host-profile', profile: { path: '', sha256: f.raw.sha256 } },
    { kind: 'file-host-profile', profile: { path: f.raw.path, sha256: '' } },
    { kind: 'file-host-profile', profile: f.raw, descriptor: f.descriptor },
    { kind: 'file-desktop', profile: f.raw },
    { kind: 'file-desktop', profile: f.raw, descriptor: { path: f.descriptor.path } },
    { ...f.installation('file-desktop'), unexpected: true },
  ];
  for (const input of malformed) {
    assert.throws(() => installRuntimeSourceAuthority(f.selected, f.lease,
      input as HostSourceInstallation), installationHeld);
    assertAcquiredProfileWriterLease(f.lease, f.storageRoot);
  }
  assert.deepEqual(installationNamespace(f.root), before);
  assertInstalledRuntimeSourceAuthority(installRuntimeSourceAuthority(f.selected, f.lease,
    f.installation('file-desktop')), f.selected);
});

test('only the same acquired lease can install before any file observation', t => {
  const f = installationFixture(t), other = installationFixture(t);
  let callbacks = 0, opens = 0;
  const fake = { assertCurrent() { callbacks++; }, release() { callbacks++; } };
  const proxy = new Proxy(f.lease, {
    get() { callbacks++; throw new Error('TEST no caller property'); },
    getPrototypeOf() { callbacks++; throw new Error('TEST no caller prototype'); },
  });
  const actualOpen = fs.openSync;
  fs.openSync = ((...args: Parameters<typeof fs.openSync>) => {
    opens++;
    return actualOpen(...args);
  }) as typeof fs.openSync;
  syncBuiltinESMExports();
  try {
    for (const lease of [fake, { ...f.lease }, Object.create(Object.getPrototypeOf(f.lease)), proxy, other.lease])
      assert.throws(() => installRuntimeSourceAuthority(f.selected, lease,
        f.installation('file-desktop')), installationHeld);
    assert.equal(opens, 0);
    assert.equal(callbacks, 0);
    assertAcquiredProfileWriterLease(f.lease, f.storageRoot);
    assertAcquiredProfileWriterLease(other.lease, other.storageRoot);
    f.lease.release();
    assert.throws(() => installRuntimeSourceAuthority(f.selected, f.lease,
      f.installation('file-desktop')), installationHeld);
    assert.equal(opens, 0);
  } finally { fs.openSync = actualOpen; syncBuiltinESMExports(); }
});

test('issuer brand and exact profile association refuse copied views and foreign callers without poisoning originals', t => {
  const f = installationFixture(t), other = installationFixture(t);
  const issuer = installRuntimeSourceAuthority(f.selected, f.lease, f.installation('file-desktop'));
  const view = readInstalledRuntimeSourceAuthority(issuer, f.selected);
  let callbacks = 0;
  const fake = { assertCurrent() { callbacks++; }, ...view };
  const proxy = new Proxy(issuer, {
    get() { callbacks++; throw new Error('TEST no caller property'); },
    getPrototypeOf() { callbacks++; throw new Error('TEST no caller prototype'); },
  });
  for (const invalid of [undefined, null, view, fake, { ...issuer },
    Object.create(InstalledRuntimeSourceAuthority.prototype), proxy]) {
    assert.throws(() => assertInstalledRuntimeSourceAuthority(invalid as InstalledRuntimeSourceAuthority,
      f.selected), installationHeld);
    assert.throws(() => readInstalledRuntimeSourceAuthority(invalid as InstalledRuntimeSourceAuthority,
      f.selected), installationHeld);
  }
  assert.throws(() => Reflect.construct(InstalledRuntimeSourceAuthority,
    [Symbol('TEST foreign constructor'), fake]), installationHeld);
  for (const different of [structuredClone(f.selected), other.selected]) {
    assert.throws(() => assertInstalledRuntimeSourceAuthority(issuer, different), installationHeld);
    assert.throws(() => readInstalledRuntimeSourceAuthority(issuer, different), installationHeld);
  }
  const actualReader = InstalledRuntimeSourceAuthority.readCurrent;
  InstalledRuntimeSourceAuthority.readCurrent = () => { callbacks++; return view; };
  try {
    assert.throws(() => readInstalledRuntimeSourceAuthority(fake as unknown as InstalledRuntimeSourceAuthority,
      f.selected), installationHeld);
    assertInstalledRuntimeSourceAuthority(issuer, f.selected);
  } finally { InstalledRuntimeSourceAuthority.readCurrent = actualReader; }
  assert.equal(callbacks, 0);
  assert.equal(readInstalledRuntimeSourceAuthority(issuer, f.selected), view);
  assertAcquiredProfileWriterLease(other.lease, other.storageRoot);
});

for (const kind of ['file-desktop', 'file-host-profile', 'programmatic-host-profile'] as const) {
  test('actual ' + kind + ' installation retains its original without material or namespace effects', t => {
    const f = installationFixture(t, selected => {
      selected.teams = [];
      delete selected.runtime;
      delete selected.creation;
    });
    const before = installationNamespace(f.root), original = structuredClone(f.selected);
    const counters = [
      t.mock.method(crypto, 'scrypt', () => assert.fail('Installation cannot prepare material')),
      t.mock.method(crypto, 'scryptSync', () => assert.fail('Installation cannot prepare material')),
      t.mock.method(childProcess, 'spawn', () => assert.fail('Installation cannot launch native work')),
      t.mock.method(childProcess, 'spawnSync', () => assert.fail('Installation cannot launch native work')),
      t.mock.method(childProcess, 'execFile', () => assert.fail('Installation cannot launch native work')),
      t.mock.method(childProcess, 'execFileSync', () => assert.fail('Installation cannot launch native work')),
    ];
    syncBuiltinESMExports();
    try {
      const issuer = installRuntimeSourceAuthority(f.selected, f.lease, f.installation(kind));
      assert.equal(Object.isFrozen(issuer), true);
      assert.deepEqual(Object.keys(issuer), []);
      assert.equal(assertInstalledRuntimeSourceAuthority(issuer, f.selected), undefined);
      const view = readInstalledRuntimeSourceAuthority(issuer, f.selected);
      assert.equal(Object.isFrozen(view), true);
      assert.equal(view.kind, kind === 'file-desktop' ? 'desktop' : 'host-profile');
      assert.equal(readInstalledRuntimeSourceAuthority(issuer, f.selected), view);
      if (view.kind === 'desktop') {
        assert.equal(view.owner, view.descriptor.owners[0]);
        assert.notEqual(view.owner.profile.profileId, f.selected.owner.profileId);
        assert.equal(view.owner.profile.profileId, 'TEST-launcher-namespace');
        assert.equal(Object.isFrozen(view.descriptor.owners), true);
        assert.equal(Object.isFrozen(view.owner.profile.env), true);
        assert.equal(Reflect.set(view.owner.profile.env, 'LEGACY_AGENT_HOST_PROFILE_PATH', 'TEST-other'), false);
      }
      assert.deepEqual(installationNamespace(f.root), before, 'No Header, source index or command was written');
      assert.deepEqual(f.selected, original);
      for (const counter of counters) assert.equal(counter.mock.callCount(), 0);
      writeFileSync(join(f.rawParent, 'TEST-neighbor'), 'ordinary sibling');
      writeFileSync(join(f.descriptorParent, 'TEST-neighbor'), 'ordinary sibling');
      writeFileSync(join(f.storageRoot, 'TEST-neighbor'), 'ordinary sibling');
      assertInstalledRuntimeSourceAuthority(issuer, f.selected);
    } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  });
}


function captureInitialPrivateWitness(row: ReturnType<typeof createInitialRuntimePreparation>) {
  assert.ok(row.captureOriginal, 'the actual initial factory supplies its private inventory view');
  return row.captureOriginal();
}

for (const loss of ['claimed', 'clock', 'member-removed', 'file-removed', 'pair-companion'] as const) {
  test('initial private witness retains observed ' + loss + ' loss after original-byte restoration',
    { concurrency: false, timeout: 15000 }, async t => {
      const f = initialMemberFixture(t); await f.first();
      const witness = captureInitialPrivateWitness(f.rows[1]!);
      const path = join(f.store.directory, 'launches', runtimeDigest(f.team.definition.scope.runId) + '.json');
      const bytes = fs.readFileSync(path);
      try {
        if (loss === 'file-removed') rmSync(path);
        else f.mutate(value => {
          const member = value.definition.members[1]!, state = value.members[1]!;
          if (loss === 'claimed') state.attempts[0]!.claimed = true;
          if (loss === 'clock') state.attempts[0]!.startedAtMs = 1;
          if (loss === 'member-removed') { value.definition.members.pop(); value.members.pop(); }
          if (loss === 'pair-companion') {
            const identity = value.definition.members[0]!.configurationIdentity;
            assert.ok(identity); member.configurationIdentity = identity;
          }
        });
        // No public observation is consulted after mutation: this private close sees the loss first.
        assert.throws(() => witness.assertOriginal(), { code: 'hold' });
      } finally {
        f.store.fenced(() => writeFileSync(path, bytes));
      }
      assert.deepEqual(fs.readFileSync(path), bytes);
      assert.throws(() => witness.assertOriginal(), { code: 'hold' },
        'restored durable bytes cannot revive this private witness');
      await assert.rejects(f.worker());
      assert.equal(f.native(), 0);
    });
}

test('initial private witness freezes detached binding and preserves actual read and callback census',
  { concurrency: false, timeout: 15000 }, async t => {
    const f = initialMemberFixture(t); await f.first();
    const before = f.read(); assert.ok(before);
    const launchName = `launches/${runtimeDigest(f.team.definition.scope.runId)}.json`;
    const events: string[] = [];
    const actualRead = f.store.read.bind(f.store);
    const reader = t.mock.method(f.store, 'read', function<T>(
      this: TeamOwnerStore, name: string, decode?: (text: string) => T
    ): T | undefined {
      assert.equal(this, f.store, 'the original Team store remains the reader receiver');
      const value = actualRead<T>(name, decode);
      events.push(`read:${name}:${decode ? 'decoded' : 'json'}`);
      return value;
    });
    const take = () => events.splice(0);
    try {
      // The real first publication leaves one configured and one deferred member.
      for (const index of [0, 1]) {
        const row = createInitialRuntimePreparation({
          profile: f.selected, team: f.team, index,
          assertCurrent() { f.guard(); events.push('current'); },
          captureFingerprintIdentity: () => assert.fail('structural views do not acquire a Header'),
        });
        take();
        const observation = row.observation, publicConstruction = take();
        const witness = captureInitialPrivateWitness(row), privateConstruction = take();
        assert.deepEqual(privateConstruction, publicConstruction,
          'private construction delegates the same actual source/owner reads and callbacks');
        assert.ok(publicConstruction.some(event => event.startsWith(`read:${launchName}:`)));
        assert.ok(publicConstruction.includes('current'));
        observation.assertOriginal();
        const publicClose = take();
        witness.assertOriginal();
        assert.deepEqual(take(), publicClose,
          'private final close still delegates both actual original inspections');
        assert.ok(publicClose.some(event => event.startsWith(`read:${launchName}:`)));
        assert.ok(publicClose.includes('current'));

        const binding = structuredClone(witness.binding);
        assert.deepEqual(witness.binding, observation.binding);
        assert.notEqual(witness.binding, observation.binding);
        assert.notEqual(witness.binding, f.team.definition.members[index]!.delivery);
        assert.equal(Reflect.set(witness.binding, 'memberId', 'TEST-foreign-inventory-member'), false);
        assert.equal(Reflect.set(witness, 'binding', { ...binding, memberId: 'TEST-foreign-inventory-member' }), false);
        assert.deepEqual(witness.binding, binding, 'neither nested nor outer mutation changes inventory identity');
        observation.binding.memberId = 'TEST-caller-only-member';
        witness.assertOriginal();
        assert.deepEqual(witness.binding, binding, 'the public DTO does not alias private inventory facts');
        assert.throws(() => observation.assertOriginal(), { code: 'hold' });
        assert.doesNotThrow(() => witness.assertOriginal(), 'public DTO loss does not poison valid private facts');
        take();
      }
    } finally {
      reader.mock.restore();
    }
    assert.deepEqual(f.read(), before);
    for (const member of f.team.definition.members) {
      assert.ok(member.delivery);
      assert.equal(f.files.fenced(member.delivery, tx => tx.get()), undefined);
    }
    assert.equal(f.native(), 0);
  });

test('initial private witness follows genuine deferred publication without reviving its old baseline',
  { concurrency: false, timeout: 15000 }, async t => {
    const f = initialMemberFixture(t), launch = await f.first();
    const before = f.read(); assert.ok(before);
    const row = f.rows[1]!, old = captureInitialPrivateWitness(row);
    const entry = await f.worker();
    f.publish(entry);
    const after = f.read(); assert.ok(after);
    assert.throws(() => old.assertOriginal(), { code: 'hold' },
      'the private deferred tuple must observe actual original-owner publication');
    const current = captureInitialPrivateWitness(row);
    current.assertOriginal();
    assert.deepEqual(current.binding, entry.binding);
    assert.throws(() => old.assertOriginal(), { code: 'hold' },
      'a later valid capture cannot revive the issued old witness');
    assert.equal(launch.read().rosterRevision, after.definition.rosterRevision);
    assert.deepEqual(after.members[0], before.members[0]);
    assert.deepEqual(after.definition.members[0], before.definition.members[0]);
    assert.deepEqual(after.retries, before.retries);
    const prior = before.members[1]!.attempts[0]!, attempt = after.members[1]!.attempts[0]!;
    assert.equal(attempt.attemptId, prior.attemptId);
    assert.equal(attempt.hostIncarnation, prior.hostIncarnation);
    assert.equal(attempt.startedAtMs, prior.startedAtMs);
    assert.equal(attempt.deadlineMs, prior.deadlineMs);
    assert.equal(attempt.status, 'not-started');
    assert.equal(attempt.claimed, false);
    const original = f.team.owner.withLaunchAuthority(f.selected.principalId, 'read', (_revision, reader) =>
      new FileTeamRuntimeBindings(reader).profileOriginal(entry.delivery));
    assert.ok(original.pairs?.configurationIdentity);
    assert.deepEqual(original.pairs.configurationIdentity,
      after.definition.members[1]!.configurationIdentity);
    for (const member of f.team.definition.members) {
      assert.ok(member.delivery);
      assert.equal(f.files.fenced(member.delivery, tx => tx.get()), undefined);
    }
    assert.equal(f.native(), 0);
  });


test('initial original inventory closes each row before later callbacks and then closes all members',
  { concurrency: false, timeout: 30000 }, async t => {
    const f = initialMemberFixture(t), launch = await f.first();
    f.publish(await f.worker());
    const before = f.read(); assert.ok(before);
    assert.equal(before.definition.members.length, 2);
    const first = before.definition.members[0]!, later = before.definition.members[1]!;
    assert.ok(first.binding && first.configurationIdentity);
    assert.ok(later.binding && later.configurationIdentity);
    const teamId = f.team.definition.binding.teamId, launchId = f.team.definition.scope.runId;
    const path = join(f.store.directory, 'launches', runtimeDigest(launchId) + '.json');
    const originalBytes = fs.readFileSync(path);
    const actions = launch.memberActions(), source = actions.read(first.memberId);
    assert.ok(source.member.binding);
    const commandId = 'TEST-initial-inventory-original-skip';
    const prepared = actions.prepare({ commandId, launchId: source.launchId,
      rosterRevision: source.rosterRevision, memberId: first.memberId,
      expectedGeneration: source.member.binding.generation, action: 'skip' },
      { ...source.member, skipped: true });
    assert.equal(prepared.record.noAllocation, true);
    assert.equal(actions.request(commandId).record.phase, 'requested');
    assert.equal(actions.unallocated(commandId).phase, 'unallocated');
    const receipt = actions.publish(commandId);
    assert.equal(receipt.phase, 'selected');
    assert.equal(receipt.noAllocation, true);
    const selected = f.read(); assert.ok(selected);
    assert.deepEqual(selected.memberActions?.find(row => row.input.commandId === commandId), receipt);
    assert.equal(selected.definition.members.find(row => row.memberId === first.memberId)?.skipped, true);
    assert.deepEqual(selected.definition.members.find(row => row.memberId === later.memberId), later);
    const selectedBytes = fs.readFileSync(path);
    assert.notDeepEqual(selectedBytes, originalBytes);
    const statePath = join(f.store.directory, 'state.json'), stateBytes = fs.readFileSync(statePath);
    const headerPath = join(f.root, '.host-fingerprint-identity.json'), headerBytes = fs.readFileSync(headerPath);
    let headerReads = 0;
    const header = new FileHostFingerprintIdentity(f.root,
      { ownerId: f.selected.owner.ownerId, profileId: f.selected.owner.profileId }, f.guard);
    const inventory = () => {
      const captures = new RuntimeTeamCaptures({ profile: f.selected,
        hostIncarnation: 'TEST-initial-host', teams: new Map([[teamId, f.team]]),
        assertCurrent: f.guard, assertOriginal: f.guard,
        readRuntimeSiblings: binding => f.files.fenced(binding, tx => tx.siblings()),
        readQualified: binding => f.entries.find(entry => runtimeDigest(entry.binding) === runtimeDigest(binding)),
        captureFingerprintIdentity(descriptor) {
          headerReads++; f.guard();
          const original = header.readExisting(); assert.ok(original);
          if (descriptor) assert.deepEqual(original.value.fingerprintKdf, descriptor);
          return original;
        },
        installMetadata() { assert.fail('An initial inventory check cannot publish metadata'); },
        install() { assert.fail('An initial inventory check cannot install a runnable entry'); },
      });
      captures.initializeMetadata();
      return captures;
    };
    const actualRead = FileTeamRuntimeBindings.prototype.profileOriginal;
    // Both images were published by the real owner. Never reuse the selected Launch owner after rollback.
    for (const boundary of ['row-local', 'all-members'] as const) {
      f.store.fenced(() => writeFileSync(path, originalBytes));
      const captures = inventory();
      assert.doesNotThrow(() => captures.assertOriginals(teamId, launchId));
      const reads: string[] = [];
      let changed = false, healedByLater = false;
      const reader = t.mock.method(FileTeamRuntimeBindings.prototype, 'profileOriginal', function (
        this: FileTeamRuntimeBindings, ...args: Parameters<FileTeamRuntimeBindings['profileOriginal']>
      ) {
        const original = actualRead.apply(this, args), binding = args[0];
        if (binding.teamId !== teamId || binding.runId !== launchId) return original;
        reads.push(binding.memberId);
        const ordinal = reads.filter(memberId => memberId === binding.memberId).length;
        // #2 closes the constructor prefix; #4 is the later row's last local original read.
        const trigger = boundary === 'row-local'
          ? binding.memberId === first.memberId && ordinal === 2
          : binding.memberId === later.memberId && ordinal === 4;
        if (!changed && trigger) {
          changed = true;
          writeFileSync(path, selectedBytes);
        } else if (boundary === 'row-local' && changed && binding.memberId === later.memberId) {
          healedByLater = true;
          writeFileSync(path, originalBytes);
        }
        return original;
      });
      try {
        assert.throws(() => captures.assertOriginals(teamId, launchId),
          error => error instanceof RuntimeOwnerError && error.code === 'hold');
        assert.equal(changed, true, 'the delegated physical reader reaches the intended mutation');
        if (boundary === 'row-local') {
          assert.equal(healedByLater, false, 'the first row closes before a later callback can heal it');
          assert.deepEqual(reads, [first.memberId, first.memberId, first.memberId]);
        } else {
          assert.deepEqual(reads, [first.memberId, first.memberId, first.memberId, first.memberId,
            later.memberId, later.memberId, later.memberId, later.memberId, first.memberId],
          'the final pass rechecks the earlier row after the later row has closed');
        }
        assert.deepEqual(fs.readFileSync(path), selectedBytes);
        assert.deepEqual(fs.readFileSync(statePath), stateBytes);
        assert.deepEqual(fs.readFileSync(headerPath), headerBytes);
      } finally {
        reader.mock.restore();
        f.store.fenced(() => writeFileSync(path, originalBytes));
      }
    }
    try {
      f.store.fenced(() => writeFileSync(path, selectedBytes));
      const fresh = inventory();
      assert.doesNotThrow(() => fresh.assertOriginals(teamId, launchId));
      const current = fresh.readObservations(teamId, launchId)
        .find(row => row.profile.memberId === first.memberId);
      assert.ok(current?.selection);
      assert.equal(current.selection.skipped, true);
      assert.deepEqual(f.read()?.memberActions?.find(row => row.input.commandId === commandId), receipt);
    } finally { f.store.fenced(() => writeFileSync(path, originalBytes)); }
    assert.equal(headerReads, 0, 'structural inventory checking does not qualify material');
    assert.equal(f.native(), 0);
    for (const entry of f.entries)
      assert.deepEqual(f.files.fenced(entry.binding, tx => tx.siblings()), []);
    assert.deepEqual(fs.readFileSync(path), originalBytes);
    assert.deepEqual(fs.readFileSync(statePath), stateBytes);
    assert.deepEqual(fs.readFileSync(headerPath), headerBytes);
  });
