import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { z } from 'zod';
import type { TestContext } from 'node:test';

import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { TeamLaunchOwner } from '../dist/team-launch/TeamLaunchOwner.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import {
  captureSavedTeamModelProbe, readSavedTeamModelConfiguration,
} from '../dist/composition/savedTeamModelProbe.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { captureTeamModelProbe, executeTeamModelProbe, teamModelProbeContext, teamModelProbeProfile } from '../dist/composition/teamLaunchModelProbe.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { ModelProbeOwner } from '../dist/management/ModelProbeOwner.js';
import { managementDigest } from '../dist/management/identity.js';
import type { LocalModelReadinessPreparation } from '../dist/management/commandRecords.js';
import type { TeamProbeManagement } from '../dist/composition/captureTeamProbePreparation.js';
import type { RuntimeTeamCoordinator } from '../dist/composition/RuntimeTeamCoordinator.js';
import { TeamLaunchError } from '../dist/team-launch/contracts.js';
import type { HostedTeam } from '../dist/composition/MemberEntry.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import type { TeamModelProbeSelection } from '../dist/composition/teamLaunchModelProbe.js';

import { prepareRuntimeTemplateFixture } from './fixtures/prepared-runtime-templates.ts';

const testOptions = { concurrency: false, timeout: 15_000 };
const viewSchema = z.object({
  source: z.object({ sourceId: z.string(), rosterRevision: z.string() }).strict(),
  members: z.array(z.object({
    memberId: z.string(), label: z.string(), role: z.enum(['lead', 'member']),
    selected: z.object({
      model: z.string(), effort: z.enum(['low', 'high']).optional(),
      context: z.literal('model-default'),
    }).passthrough(),
  }).strict()),
}).strict();

function files(root: string, directory = ''): unknown[] {
  return readdirSync(join(root, directory), { withFileTypes: true }).flatMap((entry): unknown[] => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? files(root, path)
      : [[path, crypto.createHash('sha256').update(readFileSync(join(root, path))).digest('hex')]];
  });
}

async function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-protected-saved-source-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const template = runtimeMemberProfileSchema.parse({
    provider: 'claude', teamId: 'TEST-template', memberId: 'TEST-template-member',
    principalId: 'TEST-template-agent', sessionId: 'TEST-template-session', generation: 1,
    configRevision: 'TEST-unchanged-private-revision', cwd: root, model: 'TEST-private-default',
    accountBinding: 'TEST-private-account',
    executable: { path: join(root, 'TEST-never-launched-native'), sha256: 'c'.repeat(64) },
    environment: { HOME: root, CLAUDE_CONFIG_DIR: root, TEST_PRIVATE: 'TEST-private-key' },
    extraArgs: ['--debug=TEST-private-argument'], nativeTools: [], autoAllowedTools: [],
    nativeOptions: { projectInstructions: { append: 'TEST private instructions' } },
    limits: { queuedInputs: 1, inputBytes: 4096, outputBytes: 8192,
      outputEvents: 100, pendingInteractions: 1, timeoutMs: 1000 },
  });
  if (template.provider !== 'claude') throw new Error('TEST expected Claude template');
  const definition = {
    binding: { backendId: 'TEST-owner', teamId: 'TEST-team', teamName: 'test-protected-source' },
    scope: { projectId: 'TEST-project', workspaceId: 'TEST-workspace', teamId: 'TEST-team',
      runId: 'TEST-import', memberId: 'human', generation: '1' },
    savedSettings: { cwd: root, providerId: 'anthropic', model: 'TEST-lead-model',
      effort: 'low', syncModelsWithLead: false, limitContext: true },
    members: [
      { memberId: 'team-lead', name: 'team-lead', role: 'lead', settings: {} },
      { memberId: 'alice', name: 'alice', role: 'member',
        settings: { providerId: 'anthropic', model: 'TEST-alice-model', effort: 'high' } },
    ],
    grants: [{ principalId: 'TEST-human', memberName: 'user', permissions: ['read', 'admin'] }],
  } satisfies TeamHostProfile['teams'][number];
  const profile: TeamHostProfile = {
    schemaVersion: 1, principalId: 'TEST-human', teams: [definition],
    owner: { ownerId: 'TEST-owner', revision: 'TEST-owner-revision', storageRoot: root,
      profileId: 'TEST-host', protocolVersion: 1, buildId: 'TEST-build',
      nodeSha256: 'a'.repeat(64), hostEntrySha256: 'b'.repeat(64) },
    runtime: { members: [], providerTemplates: [template] },
  };
  const owner = createFilesystemTeamOwner({
    root, binding: definition.binding, savedSettings: definition.savedSettings!,
    members: definition.members.map(({ delivery, ...member }: TeamHostProfile['teams'][number]['members'][number]) => ({
      ...member, settings: member.settings ?? {}, ...(delivery === undefined ? {} : { delivery }),
    })),
    grants: definition.grants.map(({ revoked, ...grant }: TeamHostProfile['teams'][number]['grants'][number]) => ({
      ...grant, ...(revoked === undefined ? {} : { revoked }),
    })),
  });
  const team: HostedTeam = { definition, owner, connection: owner.connect(profile.principalId) };
  const expected = { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId };
  const store = new FileHostFingerprintIdentity(root, expected, () => {});
  store.createInitial(() => {});
  let selectedStore = store, current = true;
  const captureFingerprintIdentity = () => {
    const original = selectedStore.readExisting();
    assert.ok(original, 'TEST expected original fingerprint header');
    return original;
  };
  const assertCurrent = () => {
    if (!current) throw new TeamLaunchError('hold', 'TEST-owner-retired');
  };
  let templates = await prepareRuntimeTemplateFixture(profile, captureFingerprintIdentity, assertCurrent);
  const prepareTemplates = async () => {
    templates = await prepareRuntimeTemplateFixture(profile, captureFingerprintIdentity, assertCurrent);
  };
  const options = { profile, team, captureFingerprintIdentity, assertCurrent,
    captureTemplates: () => templates };
  const view = async () => viewSchema.parse(await readSavedTeamModelConfiguration(options));
  const selection = (value: z.infer<typeof viewSchema>, memberId = 'team-lead'): TeamModelProbeSelection => {
    const member = value.members.find(row => row.memberId === memberId);
    assert.ok(member);
    return { launchId: value.source.sourceId, rosterRevision: value.source.rosterRevision, memberId,
      model: member.selected.model, effort: member.selected.effort, context: member.selected.context };
  };
  return {
    root, profile, template, owner, team, options, view, selection, prepareTemplates,
    reopen: async () => {
      selectedStore = new FileHostFingerprintIdentity(root, expected, () => {});
      await prepareTemplates();
    },
    revoke: () => { current = false; },
    capture: (input: TeamModelProbeSelection, assertPreparationCurrent?: () => void) =>
      captureSavedTeamModelProbe({ ...options, input, action: 'start', assertPreparationCurrent }),
  };
}

/** Controls cancellation at the actual KDF callback; other cases use real scrypt. */
function deferredCrypto(t: TestContext) {
  const callbacks: Parameters<typeof crypto.scrypt>[4][] = [], buffers: Buffer[] = [];
  const pending: Promise<unknown>[] = [];
  t.mock.method(crypto, 'scrypt', (...[input, salt, length, options, callback]: Parameters<typeof crypto.scrypt>) => {
    assert.ok(Buffer.isBuffer(input) && Buffer.isBuffer(salt));
    assert.equal(length, 32);
    assert.deepEqual(options, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
    buffers.push(input, salt);
    callbacks.push(callback);
  });
  syncBuiltinESMExports();
  const finish = () => {
    const callback = callbacks.shift();
    assert.ok(callback, 'TEST expected original pending KDF');
    callback(null, Buffer.alloc(32, 0x61));
  };
  t.after(async () => {
    let timer: NodeJS.Timeout | undefined;
    try {
      let count = 0;
      while (callbacks.length) {
        assert.ok(++count <= 3, 'TEST finite callback drain');
        finish();
      }
      await Promise.race([
        Promise.allSettled(pending),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('TEST KDF did not settle')), 1000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
  return {
    buffers, finish, count: () => callbacks.length,
    track<T>(value: Promise<T>): Promise<T> {
      pending.push(value);
      void value.catch(() => {});
      return value;
    },
  };
}

test('saved metadata keeps stable protected source identity across reads and header reopen without file changes', testOptions, async t => {
  const f = await fixture(t), before = files(f.root);
  const first = await f.view();
  assert.match(first.source.sourceId, /^saved-model-v2-[a-f0-9]{32}-[a-f0-9]{64}$/u);
  assert.deepEqual(first.members.map(row => row.selected.model), ['TEST-lead-model', 'TEST-alice-model']);
  assert.deepEqual(first.members.map(row => row.selected.effort), ['low', 'high']);
  assert.doesNotMatch(JSON.stringify(first), /TEST-private-key|TEST-private-argument|TEST private instructions/);
  assert.deepEqual(await f.view(), first);
  await f.reopen();
  assert.deepEqual(await f.view(), first);
  assert.deepEqual(files(f.root), before);
  assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), []);
});

test('unchanged public revision cannot hide a private environment change or authorize the old source', testOptions, async t => {
  const f = await fixture(t), first = await f.view(), input = f.selection(first);
  const before = files(f.root), revision = f.template.configRevision;
  f.template.environment.TEST_PRIVATE = 'TEST-different-private-key';
  await f.prepareTemplates();
  const next = await f.view();
  assert.equal(f.template.configRevision, revision);
  assert.notEqual(next.source.sourceId, first.source.sourceId);
  assert.deepEqual(next.members, first.members);
  await assert.rejects(f.capture(input), { reason: 'saved-model-source' });
  assert.deepEqual(files(f.root), before);
  assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), []);
});

test('raw default, argument and instruction changes all bind the saved source without changing its selected model', testOptions, async t => {
  const f = await fixture(t), first = await f.view(), before = files(f.root);
  let previous = first.source.sourceId;
  for (const change of [
    () => { f.template.model = 'TEST-other-private-default'; },
    () => { f.template.extraArgs = ['--debug=TEST-other-private-argument']; },
    () => { f.template.nativeOptions = { projectInstructions: { append: 'TEST other private instructions' } }; },
  ]) {
    change();
    await f.prepareTemplates();
    const next = await f.view();
    assert.notEqual(next.source.sourceId, previous);
    assert.deepEqual(next.members, first.members);
    previous = next.source.sourceId;
  }
  assert.deepEqual(files(f.root), before);
});

test('a prepared saved profile keeps live authority and observed source loss cannot heal', testOptions, async t => {
  const f = await fixture(t), input = f.selection(await f.view());
  const captured = await f.capture(input);
  assert.ok(captured.profile);
  assert.match(captured.profile.profileId, /^team-probe-v2-[a-f0-9]{32}-[a-f0-9]{64}$/u);
  assert.equal(captured.profile.environment.TEST_PRIVATE, 'TEST-private-key');
  assert.equal(captured.isCurrent(), true);
  const original = [...f.template.extraArgs!];
  f.template.extraArgs = ['--debug', 'TEST-replaced-original'];
  assert.equal(captured.isCurrent(), false);
  f.template.extraArgs = original;
  assert.equal(captured.isCurrent(), false);
  const before = files(f.root);
  await f.prepareTemplates();
  const restored = f.selection(await f.view());
  assert.deepEqual(restored, input);
  const recaptured = await f.capture(restored);
  assert.equal(recaptured.isCurrent(), true);
  assert.equal(captured.isCurrent(), false);
  assert.deepEqual(files(f.root), before);
  assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), []);
});

test('the issued saved profile does not retain a completed preparation guard', testOptions, async t => {
  const f = await fixture(t), input = f.selection(await f.view());
  let preparing = true;
  const captured = await f.capture(input, () => {
    if (!preparing) throw new TeamLaunchError('hold', 'TEST-preparation-ended');
  });
  assert.ok(captured.profile);
  preparing = false;
  assert.equal(captured.isCurrent(), true);
  f.team.connection.revoke('TEST-human');
  assert.equal(captured.isCurrent(), false);
  await assert.rejects(f.view(), { code: 'forbidden' });
});

test('saved cleanup selection remains before the fingerprint header and private source resolution', testOptions, async t => {
  const f = await fixture(t), input = f.selection(await f.view());
  const before = files(f.root);
  f.profile.runtime = undefined;
  let captures = 0;
  const captured = await captureSavedTeamModelProbe({
    ...f.options, input, action: 'cancel',
    captureTemplates: () => { throw new Error('TEST cleanup must not capture templates'); },
    captureFingerprintIdentity: () => {
      captures++;
      throw new Error('TEST cleanup must not read the fingerprint header');
    },
  });
  assert.equal(captured.profile, null);
  assert.equal(captures, 0);
  assert.deepEqual(files(f.root), before);
});

for (const change of ['owner', 'preparation'] as const) {
  test('saved source refuses ' + change + ' loss across the KDF callback before publication', testOptions, async t => {
    const f = await fixture(t), before = files(f.root), boundary = deferredCrypto(t);
    let preparing = true;
    const pending = boundary.track(readSavedTeamModelConfiguration({
      ...f.options,
      assertPreparationCurrent: () => {
        if (!preparing) throw new TeamLaunchError('hold', 'TEST-preparation-retired');
      },
    }));
    assert.equal(boundary.count(), 1);
    if (change === 'owner') f.revoke();
    else preparing = false;
    assert.ok(boundary.buffers[0]!.some(byte => byte !== 0));
    boundary.finish();
    await assert.rejects(pending, { code: 'hold' });
    assert.equal(boundary.count(), 0);
    for (const buffer of boundary.buffers) assert.ok(buffer.every(byte => byte === 0));
    assert.deepEqual(files(f.root), before);
    assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), []);
  });
}

/** The actual wrapper/Owner and profile KDF stop before provider admission; no native proof is simulated. */
function probePreparationBoundary(t: TestContext, f: Awaited<ReturnType<typeof fixture>>, input: TeamModelProbeSelection) {
  const records = new FileManagementCommandStore(f.root);
  const boundary = deferredCrypto(t);
  const entered = Promise.withResolvers<void>();
  const stop = new Error('TEST completed original identity boundary');
  let captures = 0, targetPreparations = 0, admissions = 0, nativeFactories = 0;
  const owner = new ModelProbeOwner({
    store: records, fence: new ManagementResourceFence(records.list()), assertWriter: f.options.assertCurrent,
    select: () => { throw new Error('TEST no target selection before original identity'); },
    prepare: () => { nativeFactories++; throw new Error('TEST no native factory before original identity'); },
  });
  t.after(() => owner.close());
  const registered = t.mock.method(owner, 'prepareContextual');
  const management: TeamProbeManagement = {
    probes: owner,
    captureFingerprintIdentity: () => assert.fail('TEST no parent Header before source identity'),
    admitTeamProbeProfile: () => assert.fail('TEST no profile admission before source identity'),
    prepareSelection: async () => assert.fail('TEST no public selection before source identity'),
    prepareProfileTarget: async () => {
      targetPreparations++;
      throw new Error('TEST target preparation must follow the original identity');
    },
    prepareTeamProbeAdmission: async () => {
      admissions++;
      throw new Error('TEST native admission must follow the original identity');
    },
    readinessMechanismDigest: () => { throw new Error('TEST no mechanism selection before admission'); },
  };
  const runtime: Pick<RuntimeTeamCoordinator, 'captureLaunchModelProbe'> = {
    async captureLaunchModelProbe(teamId, selection, action, assertPreparationCurrent) {
      assert.equal(teamId, f.team.definition.binding.teamId);
      if (action === 'cancel') return {
        profile: null, context: teamModelProbeContext(teamId, selection),
        model: selection.model, effort: selection.effort, modelContext: selection.context,
        assertOperationAuthority: (permission: 'read' | 'control') =>
          f.owner.withLaunchAuthority(f.profile.principalId, permission, () => undefined),
        isCurrent: () => false,
      };
      captures++;
      entered.resolve();
      await teamModelProbeProfile(f.template, f.options.captureFingerprintIdentity(),
        f.options.assertCurrent, assertPreparationCurrent);
      throw stop;
    },
  };
  const originalOwner = { backendId: 'TEST-owner', profileId: 'TEST-host' };
  const handleId = 'TEST-original-handle', scope = { teamId: f.team.definition.binding.teamId };
  const commandId = 'TEST-original-preparation-command';
  const preparation = (remainingMs: number): LocalModelReadinessPreparation => ({
    remainingMs,
    // Transport-shape provenance only: the controlled boundary never reaches native qualification.
    origin: {
      schemaVersion: 1, kind: 'team', ownerDigest: managementDigest(originalOwner),
      contextId: 'TEST-original-context', commandId,
      selectionDigest: managementDigest({ handleId, scope, payload: input }),
      workspaces: [{
        path: f.root,
        project: {
          selectedPath: join(f.root, 'opencode.json'), invalid: false, providers: [],
          sources: ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc']
            .map(name => ({ root: f.root, path: join(f.root, name), present: false, digest: '1'.repeat(64) })),
        },
        global: {
          selectedPath: join(f.root, '.config/opencode/opencode.json'), invalid: false, providers: [],
          sources: ['opencode.json', 'opencode.jsonc'].map(name => ({
            root: f.root, path: join(f.root, '.config/opencode', name), present: false, digest: '2'.repeat(64),
          })),
        },
      }],
      approval: { notConsulted: 'no-private-target' },
    },
  });
  return {
    boundary, entered: entered.promise, stop, records,
    counts: () => ({ captures, targetPreparations, admissions, nativeFactories }),
    registered: () => registered.mock.callCount(),
    read: () => boundary.track(executeTeamModelProbe({
      runtime, management, teamId: f.team.definition.binding.teamId, action: 'read', commandId, payload: input,
    })),
    start: (remainingMs: number) => boundary.track(executeTeamModelProbe({
      runtime, management, teamId: f.team.definition.binding.teamId, action: 'start', commandId, payload: input,
      readiness: { preparation: preparation(remainingMs), owner: originalOwner, handleId, scope },
    })),
  };
}

test('a retry with shorter remaining time shares the first original profile preparation', testOptions, async t => {
  const f = await fixture(t), input = f.selection(await f.view());
  let now = 1_000_000;
  t.mock.method(Date, 'now', () => now);
  const probe = probePreparationBoundary(t, f, input), before = files(f.root);
  const first = probe.start(1000);
  await probe.entered;
  assert.equal(probe.boundary.count(), 1);
  now += 50;
  const retry = probe.start(1);
  await Promise.resolve();
  assert.equal(probe.registered(), 2);
  assert.equal(probe.counts().captures, 1);
  now += 500;
  probe.boundary.finish();
  await assert.rejects(first, error => error === probe.stop);
  await assert.rejects(retry, error => error === probe.stop);
  assert.deepEqual(probe.counts(), { captures: 1, targetPreparations: 0, admissions: 0, nativeFactories: 0 });
  assert.deepEqual([...probe.records.list()], []);
  assert.deepEqual(files(f.root), before);
});

test('a retry cannot extend the first cutoff while its profile KDF still owns the buffers', testOptions, async t => {
  const f = await fixture(t), input = f.selection(await f.view());
  let now = 1_000_000;
  t.mock.method(Date, 'now', () => now);
  const probe = probePreparationBoundary(t, f, input), before = files(f.root);
  const first = probe.start(1000);
  await probe.entered;
  now += 10;
  const retry = probe.start(100_000);
  await Promise.resolve();
  assert.equal(probe.registered(), 2);
  assert.equal(probe.counts().captures, 1);
  now = 1_001_001;
  assert.ok(probe.boundary.buffers[0]!.some(byte => byte !== 0));
  probe.boundary.finish();
  await assert.rejects(first, { code: 'hold', reason: 'probe-preparation-original' });
  await assert.rejects(retry, { code: 'hold', reason: 'probe-preparation-original' });
  assert.deepEqual(probe.counts(), { captures: 1, targetPreparations: 0, admissions: 0, nativeFactories: 0 });
  assert.equal(probe.boundary.count(), 0);
  for (const buffer of probe.boundary.buffers) assert.ok(buffer.every(byte => byte === 0));
  assert.deepEqual([...probe.records.list()], []);
  assert.deepEqual(files(f.root), before);
});

test('a readonly lookup does not conflict with the same command pending start registration', testOptions, async t => {
  const f = await fixture(t), input = f.selection(await f.view());
  const probe = probePreparationBoundary(t, f, input), before = files(f.root);
  const first = probe.start(100_000);
  await probe.entered;
  const lookup = probe.read();
  await Promise.resolve();
  assert.equal(probe.registered(), 1, 'only the original start owns a pending registration');
  assert.equal(probe.counts().captures, 2, 'readonly observation has its own current source guard');
  assert.equal(probe.boundary.count(), 1, 'the unchanged crypto queue still permits only one active callback');
  probe.boundary.finish();
  await assert.rejects(first, error => error === probe.stop);
  assert.equal(probe.boundary.count(), 1);
  probe.boundary.finish();
  await assert.rejects(lookup, error => error === probe.stop);
  assert.deepEqual(probe.counts(), { captures: 2, targetPreparations: 0, admissions: 0, nativeFactories: 0 });
  assert.deepEqual([...probe.records.list()], []);
  assert.deepEqual(files(f.root), before);
});

test('exact saved members and malformed fallback choices never evaluate an unused template getter', testOptions, async t => {
  const f = await fixture(t);
  f.profile.runtime!.members = f.team.definition.members.map(member => runtimeMemberProfileSchema.parse({
    ...structuredClone(f.template), teamId: f.team.definition.binding.teamId, memberId: member.memberId,
    principalId: 'TEST-exact-' + member.memberId, sessionId: 'TEST-session-' + member.memberId,
  }));
  f.profile.runtime!.providerTemplates = [f.template, structuredClone(f.template)];
  const before = files(f.root);
  let captures = 0;
  const read = () => readSavedTeamModelConfiguration({ ...f.options,
    captureTemplates: () => { captures++; throw new Error('TEST unused templates must not be captured'); },
  });
  const value = viewSchema.parse(await read());
  assert.deepEqual(value.members.map(member => member.selected.model), ['TEST-lead-model', 'TEST-alice-model']);
  assert.equal(captures, 0);
  f.profile.runtime!.members = [];
  await assert.rejects(read(), { reason: 'runtime-template-ambiguous' });
  assert.equal(captures, 0);
  f.profile.runtime!.providerTemplates = [];
  await assert.rejects(read(), { reason: 'runtime-recipe-unconfigured' });
  assert.equal(captures, 0);
  assert.deepEqual(files(f.root), before);
  assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), []);
});

for (const observedBy of ['selection', 'template'] as const) {
  test('an exact saved source cannot replace a draft template original lost through ' + observedBy, testOptions, async t => {
    const f = await fixture(t);
    f.profile.runtime!.members = f.team.definition.members.map(member => runtimeMemberProfileSchema.parse({
      ...structuredClone(f.template), teamId: f.team.definition.binding.teamId, memberId: member.memberId,
      principalId: 'TEST-exact-' + member.memberId, sessionId: 'TEST-session-' + member.memberId,
    }));
    const view = await f.view(), before = files(f.root);
    const input: TeamModelProbeSelection = {
      ...f.selection(view), memberId: 'draft:new-worker', model: '__provider_default__',
      draft: { providerId: 'anthropic', target: { kind: 'member', name: 'new-worker' } },
    };
    let templateReads = 0;
    const capture = () => captureSavedTeamModelProbe({ ...f.options, input, action: 'start',
      captureTemplates: () => { templateReads++; return f.options.captureTemplates(); },
    });
    const proofA = f.options.captureTemplates();
    assert.ok(proofA);
    const original = await capture();
    assert.ok(original.profile);
    assert.equal(original.isCurrent(), true);
    assert.equal(templateReads, 1, 'the actual draft resolves one original template capability');
    const raw = f.template.environment.TEST_PRIVATE!;
    f.template.environment.TEST_PRIVATE = 'TEST-observed-draft-template-loss';
    if (observedBy === 'selection') assert.equal(original.isCurrent(), false);
    else assert.throws(() => proofA.assertCurrent(), { code: 'hold' });
    f.template.environment.TEST_PRIVATE = raw;
    await f.prepareTemplates();
    const proofB = f.options.captureTemplates();
    assert.ok(proofB);
    assert.notEqual(proofB, proofA);
    proofB.assertCurrent();
    assert.equal(original.isCurrent(), false, 'same restored raw bytes cannot replace the issued capability');
    assert.equal(templateReads, 1, 'the old selection never asks the latest getter to heal its original');
    assert.deepEqual(await f.view(), view, 'the exact saved source remains independently valid');
    const restored = await capture();
    assert.ok(restored.profile);
    assert.equal(restored.isCurrent(), true);
    assert.deepEqual(restored.profile, original.profile, 'an explicit new capture preserves stable protected IDs');
    assert.equal(templateReads, 2);
    assert.equal(original.isCurrent(), false);
    assert.deepEqual(files(f.root), before);
    assert.deepEqual(f.owner.runtimeCaptures('TEST-human'), []);
  });
}

test('a retained launch draft keeps its first deferred template capability across a replacement getter', testOptions, async t => {
  const f = await fixture(t), roster = f.team.connection.readRoster();
  const member = runtimeMemberProfileSchema.parse({ ...structuredClone(f.template),
    teamId: f.team.definition.binding.teamId, memberId: 'team-lead',
    principalId: 'TEST-retained-lead', sessionId: 'TEST-retained-session' });
  f.profile.runtime!.members = [member];
  const binding = { backendId: f.profile.owner.ownerId, teamId: member.teamId,
    runId: 'TEST-retained-draft-launch', memberId: member.memberId, generation: '1' };
  let allocations = 0;
  const launch = new TeamLaunchOwner({
    definition: { launchId: binding.runId, rosterRevision: roster.revision, members: [{
      memberId: member.memberId, binding, configurationDigest: runtimeDigest(member),
      baseConfigurationDigest: runtimeDigest(member), runtimeGeneration: member.generation,
      contextDigest: runtimeDigest('TEST-no-input'), configRevision: member.configRevision,
      skipped: false, timeoutMs: 1000,
    }] },
    hostIncarnation: 'TEST-retained-draft-host',
    store: new TeamOwnerStore(f.root, f.team.definition.binding.teamName),
    authorized: (action, operation) => f.owner.withLaunchAuthority(f.profile.principalId, action, operation),
    runtime: { read: () => ({ attached: false, nativeReady: false }),
      open: async () => { allocations++; throw new Error('TEST selection cannot allocate native work'); } },
  });
  const input: TeamModelProbeSelection = {
    launchId: binding.runId, rosterRevision: roster.revision, memberId: 'draft:new-worker',
    model: '__provider_default__',
    draft: { providerId: 'anthropic', target: { kind: 'member', name: 'new-worker' } },
  };
  let templateReads = 0;
  const capture = () => captureTeamModelProbe({
    launch, team: f.team, entries: [], runtime: f.profile.runtime, input, action: 'start',
    principalId: f.profile.principalId, assertCurrent: f.options.assertCurrent,
    captureFingerprintIdentity: f.options.captureFingerprintIdentity,
    captureTemplates: () => { templateReads++; return f.options.captureTemplates(); },
  });
  try {
    const before = files(f.root), proofA = f.options.captureTemplates();
    assert.ok(proofA);
    const original = await capture();
    assert.equal(original.isCurrent(), true);
    assert.equal(templateReads, 1);
    const raw = f.template.environment.TEST_PRIVATE!;
    f.template.environment.TEST_PRIVATE = 'TEST-retained-draft-template-loss';
    assert.throws(() => proofA.assertCurrent(), { code: 'hold' });
    f.template.environment.TEST_PRIVATE = raw;
    await f.prepareTemplates();
    assert.notEqual(f.options.captureTemplates(), proofA);
    assert.equal(original.isCurrent(), false);
    assert.equal(templateReads, 1);
    const restored = await capture();
    assert.equal(restored.isCurrent(), true);
    assert.deepEqual(restored.profile, original.profile);
    assert.equal(templateReads, 2);
    assert.equal(original.isCurrent(), false);
    assert.equal(allocations, 0);
    assert.deepEqual(files(f.root), before, 'selection and explicit recapture never rewrite the original launch');
  } finally { launch.seal(); }
});
