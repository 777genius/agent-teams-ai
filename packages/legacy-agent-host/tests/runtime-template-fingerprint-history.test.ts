import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  renameSync, rmSync, symlinkSync, truncateSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { acquireProfileWriterLease } from '../dist/adapters/profile/ProfileWriterLease.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { RuntimeFingerprintHistory } from '../dist/composition/RuntimeFingerprintHistory.js';
import { capturedRuntimeMcpRecipeArtifactSchema, readCapturedRuntimeMcpRecipeArtifact } from '../dist/composition/capturedRuntimeMcpRecipes.js';
import { liveRuntimeCaptureSchema, liveRuntimeCaptureSeedSchema } from '../dist/composition/liveRuntimeCaptureSchema.js';
import { nativeMemberRuntimeCaptureSchema } from '../dist/composition/nativeMemberRuntimeCapture.js';
import { runtimeCaptureSourceSchema } from '../dist/composition/runtimeCaptureSource.js';
import { scheduledRunCaptureSchema } from '../dist/composition/scheduledRunCapture.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { TeamLaunchOwner } from '../dist/team-launch/TeamLaunchOwner.js';
import { liveExpectedMemberSchema } from '../dist/team-launch/liveRosterMembership.js';
import type { JsonValue } from '../dist/contracts.js';
import type { SecretFingerprintKdf } from '../dist/management/secretFingerprint.js';
import type { ExpectedLaunchMember, TeamLaunchRecord } from '../dist/team-launch/contracts.js';
import type { TestContext } from 'node:test';

const hash = 'a'.repeat(64);
const families = ['source', 'intent', 'live-seed', 'live-capture', 'native', 'scheduled', 'mcp'] as const;
type Family = typeof families[number];
const descriptor = (value: string): SecretFingerprintKdf => ({ version: 1, salt: value.repeat(32) });
const json = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue;

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-runtime-template-history-')));
  const lease = acquireProfileWriterLease(root), assertWriter = () => lease.assertCurrent();
  const history = new RuntimeFingerprintHistory(root, assertWriter);
  const header = new FileHostFingerprintIdentity(root, { ownerId: 'TEST-owner', profileId: 'TEST-profile' }, assertWriter);
  t.after(() => { lease.release(); rmSync(root, { recursive: true, force: true }); });

  // Strict metadata vectors authored in real stores/launch journals. They grant no Runtime or native authority.
  const write = (family: Family, kdf?: SecretFingerprintKdf, teamName = 'TEST-team') => {
    const store = new TeamOwnerStore(root, teamName), launchId = 'TEST-launch-' + family;
    const commandId = 'TEST-command-' + family;
    const templateIdentity = kdf ? { version: 2 as const, fingerprintKdf: { ...kdf } } : undefined;
    const marker = templateIdentity ? { templateIdentity } : {};
    const expected = (memberId: string): ExpectedLaunchMember => ({
      memberId, binding: { backendId: 'TEST-owner', teamId: teamName, runId: launchId, memberId, generation: '1' },
      configurationDigest: hash, baseConfigurationDigest: hash, contextDigest: hash,
      configRevision: 'TEST-config', skipped: false, timeoutMs: 1000, runtimeGeneration: 1,
    });
    const source = runtimeCaptureSourceSchema.parse({
      commandId, rosterCommandId: 'TEST-roster', configurationRevision: hash, ...marker,
      savedSettings: { cwd: root, providerId: 'anthropic' },
      members: [{ memberId: 'TEST-lead', name: 'lead', role: 'lead', settings: {}, recipeDigest: hash }],
    });
    if (family === 'scheduled') {
      const value = scheduledRunCaptureSchema.parse({
        schemaVersion: 1, ...marker,
        input: { runId: 'TEST-run', scheduleId: 'TEST-schedule', expectedRosterRevision: hash,
          config: { cwd: root, prompt: 'TEST original prompt', providerId: 'anthropic' } },
        teamScope: hash, memberId: 'TEST-lead', authorityRevision: 1, recipeDigest: hash,
        workspaceIdentity: hash, capturedAt: new Date().toISOString(),
      });
      const path = join(store.directory, 'scheduled-runs', runtimeDigest(value.input.runId) + '.json');
      store.write('scheduled-runs/' + runtimeDigest(value.input.runId) + '.json', value);
      return { path, store, launchId };
    }
    if (family === 'mcp') {
      const value = readCapturedRuntimeMcpRecipeArtifact({
        schemaVersion: 1, ...marker, commandId, memberId: 'TEST-lead', provider: 'claude',
        baseRecipeDigest: hash, cwd: root, overlay: { capturedMcpServers: {} },
      });
      const name = 'launches/mcp-recipes/' + runtimeDigest([commandId, value.memberId]) + '.json';
      store.write(name, value);
      return { path: join(store.directory, name), store, launchId };
    }
    const name = 'launches/' + runtimeDigest(launchId) + '.json';
    const launch = new TeamLaunchOwner({
      definition: { launchId, rosterRevision: hash, members: [expected('TEST-lead')],
        ...(family === 'source' ? { capture: json(source) } : {}) },
      hostIncarnation: 'TEST-host', store,
      authorized: (_action, callback) => store.fenced(callback),
      runtime: {
        read: () => assert.fail('history metadata must not inspect Runtime'),
        open: async () => assert.fail('history metadata must not allocate a provider'),
      },
    });
    if (family === 'intent') store.fenced(() => {
      const record = store.read<TeamLaunchRecord>(name)!;
      record.worktreePreparation = { intent: json(source), admission: hash };
      store.write(name, record);
    });
    if (family === 'live-seed' || family === 'live-capture') {
      const memberId = 'TEST-live-member', live = launch.liveMembership(callback => store.fenced(callback));
      const intent = {
        commandId, requestDigest: hash, originalFingerprint: hash, authorityRevision: 1,
        principalId: 'TEST-human', launchId, sourceCaptureDigest: runtimeDigest(null),
        expectedRevision: hash, hostIncarnation: 'TEST-host', cutoff: Date.now() + 60000,
        kind: 'add' as const, memberId, source: null, previous: null,
      };
      assert.equal(live.begin(intent), true);
      const seed = liveRuntimeCaptureSeedSchema.parse({
        schemaVersion: 1, ...marker, commandId, requestDigest: hash, sourceCaptureDigest: intent.sourceCaptureDigest,
        expectedRevision: hash, launchId, sourceCwd: root, savedSettings: { cwd: root },
        leadProvider: 'anthropic', member: { memberId, name: 'member', role: 'member', settings: {} },
        templateDigest: hash, previous: null,
      });
      live.seed(commandId, json(seed));
      if (family === 'live-capture') {
        const selected = expected(memberId);
        assert.ok(selected.binding);
        selected.binding.generation = `live-${runtimeDigest({ commandId: intent.commandId,
          requestDigest: intent.requestDigest, previous: null })}`;
        live.capture(commandId, json(liveRuntimeCaptureSchema.parse({
          ...seed, workspace: root, mcpRecipeReference: { memberId, digest: hash },
          recipeDigest: hash, configurationDigest: hash, runtimeGeneration: 1,
        })), selected);
      }
    }
    if (family === 'native') {
      const memberId = 'TEST-native-member';
      const capture = nativeMemberRuntimeCaptureSchema.parse({
        schemaVersion: 1, ...marker, commandId, configurationRevision: hash, launchId,
        savedSettings: { cwd: root }, leadProvider: 'anthropic',
        member: { memberId, name: 'member', role: 'member', settings: {} },
        mcpRecipeReference: { memberId, digest: hash }, recipeDigest: hash,
      });
      assert.equal(launch.appendExpectedNativeMember({
        commandId, inputAuthority: hash, rosterRevision: hash, member: expected(memberId), capture: json(capture),
      }, callback => store.fenced(callback)), true);
    }
    return { path: join(store.directory, name), store, launchId };
  };
  return { root, history, header, write };
}

test('template history presence remains cheap, readonly, and independent of current configured teams', t => {
  const f = fixture(t), before = readdirSync(f.root).sort();
  assert.equal(f.history.present(), false);
  f.history.assertCompatible();
  assert.deepEqual(readdirSync(f.root).sort(), before);
  const row = f.write('source');
  writeFileSync(row.path, 'TEST malformed retained launch');
  assert.equal(f.history.present(), true, 'bootstrap only detects the original namespace');
  assert.throws(() => f.history.assertCompatible());
  assert.equal(readFileSync(row.path, 'utf8'), 'TEST malformed retained launch');
});

for (const family of families) {
  test('protected ' + family + ' original forbids missing Header replacement without repairing history', t => {
    const f = fixture(t), row = f.write(family, descriptor('1')), before = readFileSync(row.path);
    assert.equal(f.history.present(), true);
    assert.throws(() => f.header.createInitial(() => f.history.assertCompatible()));
    assert.equal(f.header.readExisting(), undefined);
    assert.equal(existsSync(join(f.root, 'runtime-checkpoints')), false);
    assert.deepEqual(readFileSync(row.path), before);
  });

  test('every ' + family + ' descriptor must match the actual original Header across retained teams', t => {
    const f = fixture(t), identity = f.header.createInitial(() => f.history.assertCompatible());
    f.write(family, { ...identity.value.fingerprintKdf });
    f.history.assertCompatible(identity.value.fingerprintKdf);
    const other = f.write(family, descriptor('4'), 'TEST-retired-team');
    writeFileSync(join(f.root, 'teams', 'TEST-retired-team', 'config.json'),
      JSON.stringify({ deletedAt: new Date().toISOString() }));
    const before = readFileSync(other.path);
    assert.throws(() => f.history.assertCompatible(identity.value.fingerprintKdf));
    assert.deepEqual(readFileSync(other.path), before);
    identity.assertCurrent();
  });
}

test('all markerless capture families retain original first Header eligibility', t => {
  const f = fixture(t);
  for (const family of families) f.write(family, undefined, 'TEST-legacy-' + family);
  f.history.assertCompatible();
  const identity = f.header.createInitial(() => f.history.assertCompatible());
  f.history.assertCompatible(identity.value.fingerprintKdf);
  identity.assertCurrent();
});

test('a later live capture descriptor cannot borrow the matching seed descriptor', t => {
  const f = fixture(t), identity = f.header.createInitial(() => f.history.assertCompatible());
  const row = f.write('live-capture', { ...identity.value.fingerprintKdf });
  const record = JSON.parse(readFileSync(row.path, 'utf8')) as TeamLaunchRecord;
  const live = record.liveMembership![0]!, capture = liveRuntimeCaptureSchema.parse(live.capture);
  capture.templateIdentity = { version: 2, fingerprintKdf: descriptor('5') };
  live.capture = json(capture); live.captureDigest = runtimeDigest(capture);
  row.store.write('launches/' + runtimeDigest(row.launchId) + '.json', record);
  assert.throws(() => f.history.assertCompatible(identity.value.fingerprintKdf));
});

test('malformed and private extra artifact fields remain refused by the same strict artifact parser', t => {
  const f = fixture(t), row = f.write('mcp', descriptor('1'));
  const value = JSON.parse(readFileSync(row.path, 'utf8')) as Record<string, unknown>;
  value.templateIdentity = { version: 2, fingerprintKdf: { version: 1, salt: 'TEST-invalid' } };
  writeFileSync(row.path, JSON.stringify(value));
  assert.throws(() => f.history.assertCompatible(descriptor('1')));
  value.templateIdentity = { version: 2, fingerprintKdf: descriptor('1') };
  value.privateDiagnostic = 'TEST must remain outside the retained artifact contract';
  writeFileSync(row.path, JSON.stringify(value));
  assert.throws(() => f.history.assertCompatible(descriptor('1')));
});

for (const [family, bytes] of [['source', 1024 * 1024], ['scheduled', 512 * 1024], ['mcp', 2 * 1024 * 1024]] as const)
  test(family + ' history retains its existing per-record byte bound', t => {
    const f = fixture(t), row = f.write(family);
    truncateSync(row.path, bytes + 1); // Sparse TEST file, without a large allocation.
    assert.throws(() => f.history.assertCompatible());
  });

test('canonical record locators and every private directory refuse aliases', t => {
  const f = fixture(t), row = f.write('source');
  const original = readFileSync(row.path);
  const wrong = join(row.store.directory, 'launches', 'f'.repeat(64) + '.json');
  renameSync(row.path, wrong);
  assert.throws(() => f.history.assertCompatible());
  renameSync(wrong, row.path);
  const outside = join(f.root, 'TEST-original-owner');
  renameSync(row.store.directory, outside);
  symlinkSync(outside, row.store.directory, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => f.history.assertCompatible());
  assert.deepEqual(readFileSync(join(outside, 'launches', runtimeDigest(row.launchId) + '.json')), original);
});

test('only the fixed capture namespaces affect Header eligibility', t => {
  const f = fixture(t), row = f.write('source');
  const unrelated = join(f.root, 'teams', 'TEST-team', 'user-artifacts');
  mkdirSync(unrelated);
  writeFileSync(join(unrelated, 'example.json'), JSON.stringify({
    templateIdentity: { version: 2, fingerprintKdf: descriptor('7') },
  }));
  f.history.assertCompatible();
  assert.equal(existsSync(row.path), true);
});

type PairHolder = {
  name: string;
  family: Family;
  parent: readonly (string | number)[];
  digest: string;
  identity: string;
  schema: { safeParse(value: unknown): { success: boolean } };
};
const pairedHolders: readonly PairHolder[] = [
  { name: 'capture recipe', family: 'source', parent: ['definition', 'capture', 'members', 0],
    digest: 'recipeDigest', identity: 'recipeIdentity', schema: runtimeCaptureSourceSchema.shape.members.element },
  { name: 'worktree intent recipe', family: 'intent', parent: ['worktreePreparation', 'intent', 'members', 0],
    digest: 'recipeDigest', identity: 'recipeIdentity', schema: runtimeCaptureSourceSchema.shape.members.element },
  { name: 'live seed template', family: 'live-seed', parent: ['liveMembership', 0, 'seed'],
    digest: 'templateDigest', identity: 'templateDigestIdentity', schema: liveRuntimeCaptureSeedSchema },
  { name: 'live capture template', family: 'live-capture', parent: ['liveMembership', 0, 'capture'],
    digest: 'templateDigest', identity: 'templateDigestIdentity', schema: liveRuntimeCaptureSchema },
  { name: 'live capture recipe', family: 'live-capture', parent: ['liveMembership', 0, 'capture'],
    digest: 'recipeDigest', identity: 'recipeIdentity', schema: liveRuntimeCaptureSchema },
  { name: 'live capture configuration', family: 'live-capture', parent: ['liveMembership', 0, 'capture'],
    digest: 'configurationDigest', identity: 'configurationIdentity', schema: liveRuntimeCaptureSchema },
  { name: 'native capture recipe', family: 'native', parent: ['nativeAdditions', 0, 'capture'],
    digest: 'recipeDigest', identity: 'recipeIdentity', schema: nativeMemberRuntimeCaptureSchema },
  { name: 'scheduled recipe', family: 'scheduled', parent: [],
    digest: 'recipeDigest', identity: 'recipeIdentity', schema: scheduledRunCaptureSchema },
  { name: 'private MCP base recipe', family: 'mcp', parent: [],
    digest: 'baseRecipeDigest', identity: 'baseRecipeIdentity', schema: capturedRuntimeMcpRecipeArtifactSchema },
  { name: 'expected effective configuration', family: 'source', parent: ['definition', 'members', 0],
    digest: 'configurationDigest', identity: 'configurationIdentity', schema: liveExpectedMemberSchema },
  { name: 'expected base configuration', family: 'source', parent: ['definition', 'members', 0],
    digest: 'baseConfigurationDigest', identity: 'baseConfigurationIdentity', schema: liveExpectedMemberSchema },
];
function pairParent(value: unknown, path: readonly (string | number)[]): Record<string, unknown> {
  let parent = value;
  for (const key of path) {
    assert.ok(parent !== null && typeof parent === 'object');
    parent = Reflect.get(parent, key);
  }
  assert.ok(parent !== null && typeof parent === 'object' && !Array.isArray(parent));
  return parent as Record<string, unknown>;
}
function resealHistory(value: unknown): void {
  const record = value as TeamLaunchRecord;
  if (!record.definition) return;
  record.fingerprint = runtimeDigest(record.definition);
  for (const row of record.liveMembership ?? []) {
    row.fingerprint = runtimeDigest(row.intent);
    if (row.seed !== undefined) row.seedDigest = runtimeDigest(row.seed);
    if (row.capture !== undefined) row.captureDigest = runtimeDigest(row.capture);
  }
  for (const row of record.nativeAdditions ?? []) {
    const { fingerprint: _fingerprint, ...body } = row;
    row.fingerprint = runtimeDigest(body);
  }
}

for (const selected of pairedHolders) {
  test(selected.name + ' keeps its complete original pair in strict readers and Header history', t => {
    const f = fixture(t), identity = f.header.createInitial(() => f.history.assertCompatible());
    const row = f.write(selected.family), value: unknown = JSON.parse(readFileSync(row.path, 'utf8'));
    const parent = pairParent(value, selected.parent), name = relative(row.store.directory, row.path).split(sep).join('/');
    parent[selected.identity] = { version: 1, fingerprintKdf: { ...identity.value.fingerprintKdf } };
    assert.equal(selected.schema.safeParse(parent).success, true);
    assert.equal(selected.schema.safeParse({ ...parent, [selected.identity]: undefined }).success, false);
    const missingHash = { ...parent };
    delete missingHash[selected.digest];
    assert.equal(selected.schema.safeParse(missingHash).success, false);
    const historical = { ...parent };
    delete historical[selected.identity];
    assert.equal(selected.schema.safeParse(historical).success, true, 'markerless original remains readable');
    resealHistory(value);
    row.store.write(name, value);
    const before = readFileSync(row.path);
    f.history.assertCompatible(identity.value.fingerprintKdf);
    assert.throws(() => f.history.assertCompatible(), 'protected parent requires its existing Header');
    assert.deepEqual(readFileSync(row.path), before);
    parent[selected.identity] = { version: 1, fingerprintKdf: descriptor('7') };
    resealHistory(value);
    row.store.write(name, value);
    const foreign = readFileSync(row.path);
    assert.throws(() => f.history.assertCompatible(identity.value.fingerprintKdf));
    assert.deepEqual(readFileSync(row.path), foreign, 'history observation never repairs a foreign original');
    identity.assertCurrent();
  });
}
