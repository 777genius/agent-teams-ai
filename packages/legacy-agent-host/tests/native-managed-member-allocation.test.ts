import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { executeRuntimeMemberAction } from '../dist/composition/executeRuntimeMemberAction.js';
import { executeNativeMemberAction } from '../dist/composition/executeNativeMemberAction.js';
import { createMemberObservation } from '../dist/composition/createMemberEntry.js';
import { prepareRuntimeSelectedMembers } from '../dist/composition/resolveRuntimeControlEntry.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { NativeManagedModelAdmissionHold } from '../dist/team/contracts.js';
import { createRuntimeNativeMemberCreation } from '../dist/composition/createRuntimeNativeMemberCreation.js';
import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { PreparedRuntimeRecipeTemplates } from '../dist/composition/PreparedRuntimeRecipeTemplates.js';
import { gatewayOwnershipLocation } from '../dist/adapters/providers/OpenCodeGatewayArtifactOwnership.js';
import type { RuntimeMemberProfile } from '../dist/composition/runtimeProfile.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import { fixture } from './native-member-actions-fixture.ts';

const managedProvider = 'gateway-test-alice-0123456789ab';
const held = (error: unknown) =>
  error instanceof NativeManagedModelAdmissionHold && error.code === 'hold';
const field = (value: unknown, key: string): unknown => {
  assert.ok(value && typeof value === 'object' && key in value);
  return Reflect.get(value, key);
};
function managed(memberId: string, providerId = managedProvider) {
  return (original: RuntimeMemberProfile, root: string): RuntimeMemberProfile => {
    if (original.memberId !== memberId) return original;
    return runtimeMemberProfileSchema.parse({
      provider: 'opencode',
      protocolRevision: '1.19.5',
      endpoint: 'http://127.0.0.1:12345',
      teamId: original.teamId,
      memberId: original.memberId,
      principalId: original.principalId,
      sessionId: original.sessionId,
      generation: original.generation,
      configRevision: original.configRevision,
      model: original.model,
      accountBinding: original.accountBinding,
      executable: original.executable,
      cwd: root,
      environment: { HOME: root, XDG_DATA_HOME: root, XDG_CONFIG_HOME: root, XDG_CACHE_HOME: root },
      nativeOptions: { providerId, agent: 'build' },
      capturedMcpServers: {},
      limits: original.limits,
    });
  };
}

async function creationFixture(t: Parameters<typeof fixture>[0], defaultManaged = false) {
  const f = await fixture(
    t,
    true,
    undefined,
    (profile, root) => {
      if (profile.memberId === 'L') return managed('L')(profile, root);
      return managed('A', defaultManaged ? managedProvider : 'TEST-ordinary-provider')(
        profile,
        root
      );
    },
    (root) => ({
      cwd: root,
      providerId: 'opencode',
      model: `${managedProvider}/TEST-model`,
      syncModelsWithLead: !defaultManaged,
    })
  );
  const template = [...f.entries.values()].find((row) => row.binding.memberId === 'A')!.baseProfile;
  const profile: TeamHostProfile = {
    schemaVersion: 1,
    principalId: 'profile-admin',
    teams: [f.team.definition],
    owner: {
      ownerId: f.team.definition.binding.backendId,
      revision: '1',
      storageRoot: f.root,
      profileId: 'TEST-profile',
      protocolVersion: 1,
      buildId: 'TEST-build',
      nodeSha256: 'a'.repeat(64),
      hostEntrySha256: 'b'.repeat(64),
    },
    runtime: {
      members: [...f.entries.values()].map((row) => row.baseProfile),
      providerTemplates: [template],
    },
  };
  const identity = new FileHostFingerprintIdentity(
    f.root,
    { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId },
    () => {}
  ).readExisting();
  assert.ok(identity);
  let profileProofs = 0,
    templateProofs = 0,
    preflight = 0;
  const ordinaryPreflight = new Error('TEST-ordinary-preflight-reached');
  const create = createRuntimeNativeMemberCreation({
    profile,
    entries: f.entries,
    runtime: f.runtime,
    retainedLaunches: new Map([
      [
        runtimeDigest({ teamId: f.team.definition.binding.teamId, launchId: 'TEST-run' }),
        { team: f.team, launch: f.launch, entries: [...f.entries.values()] },
      ],
    ]),
    captureFingerprintIdentity() {
      profileProofs++;
      identity.assertCurrent();
      return identity;
    },
    async prepareTemplates(_providers, current) {
      templateProofs++;
      return PreparedRuntimeRecipeTemplates.prepare({
        templates: [template],
        identity,
        assertCurrent: current,
      });
    },
    async preflight() {
      preflight++;
      throw ordinaryPreflight;
    },
    assertCurrent() {},
    trackOpening: (pending) => (typeof pending === 'function' ? pending() : pending),
  });
  return {
    ...f,
    create,
    ordinaryPreflight,
    counts: () => ({ profileProofs, templateProofs, preflight }),
    input: {
      commandId: 'TEST-managed-native-create',
      expectedRosterRevision: f.team.connection.readRoster().revision,
      member: { name: 'newcomer', providerId: 'opencode' as const },
    },
  };
}

test('native managed creation rejects explicit, inherited and private-default routes before any owner publication or preparation', async (t) => {
  for (const selection of ['explicit', 'inherited', 'private-unqualified', 'private-default'] as const) {
    await t.test(selection, async (t) => {
      const f = await creationFixture(
        t,
        selection === 'private-default' || selection === 'private-unqualified'
      );
      const input = {
        ...f.input,
        member: {
          ...f.input.member,
          ...(selection === 'explicit'
            ? { model: `${managedProvider}/TEST-explicit` }
            : selection === 'private-unqualified'
              ? { model: 'TEST-private-default' }
              : {}),
        },
      };
      const before = [
        f.store.read('state.json'),
        f.store.read('../config.json'),
        f.store.read(`launches/${runtimeDigest('TEST-run')}.json`),
      ];
      assert.ok(before[1], 'The original product configuration must exist');
      await assert.rejects(f.create(f.lead, 'create', input, f.source), held);
      assert.deepEqual(f.counts(), { profileProofs: 0, templateProofs: 0, preflight: 0 });
      assert.deepEqual(
        [
          f.store.read('state.json'),
          f.store.read('../config.json'),
          f.store.read(`launches/${runtimeDigest('TEST-run')}.json`),
        ],
        before
      );
      assert.deepEqual(f.owner.nativeRoster.nativeCreation().retained('profile-admin'), []);
      assert.equal(await f.create(f.lead, 'lookup', input, f.source), null);
      await assert.rejects(f.create(f.lead, 'create', input, f.source), held);
      assert.deepEqual(f.opened, ['L:1', 'A:1', 'B:1']);
      assert.equal(
        [...f.drivers.values()].some((driver) => driver.closed),
        false
      );
    });
  }
});

test('a managed lead selecting an ordinary OpenCode member reaches its original preflight', async (t) => {
  const f = await creationFixture(t);
  const input = { ...f.input, member: { ...f.input.member, model: 'TEST-ordinary-model' } };
  await assert.rejects(
    f.create(f.lead, 'create', input, f.source),
    (error) => error === f.ordinaryPreflight
  );
  assert.ok(f.counts().profileProofs > 0 && f.counts().templateProofs > 0);
  assert.equal(f.counts().preflight, 1);
  const receipt = f.owner.nativeRoster.nativeCreation().retained('profile-admin')[0]!;
  assert.equal(receipt.nativeCreation.member.name, 'newcomer');
  assert.ok(receipt.nativeCreation.selection);
  assert.deepEqual(f.opened, ['L:1', 'A:1', 'B:1']);
});

test('native managed Restart holds before preparation or cleanup; original reads and Main preparation remain available', async (t) => {
  const f = await fixture(t, true, undefined, managed('A'));
  const request = f.request('TEST-managed-native-restart');
  const readiness = t.mock.method(f.launch, 'readModelReadiness', () => {
    assert.fail('native hold must precede model readiness');
  });
  await assert.rejects(f.call('prepare', request.commandId, request.body), held);
  assert.equal(readiness.mock.callCount(), 0);
  assert.equal(f.launch.memberActions().lookup(request.commandId), null);
  assert.equal(f.drivers.get('A:1')!.closed, 0);
  assert.deepEqual(f.opened, ['L:1', 'A:1', 'B:1']);
  assert.deepEqual(
    field(
      await f.call('read', 'TEST-managed-read', {
        launchId: 'TEST-run',
        memberId: 'A',
      }),
      'actions'
    ),
    []
  );
  assert.equal(
    await f.call('lookup', 'TEST-managed-lookup', {
      launchId: 'TEST-run',
      memberId: 'A',
      originalCommandId: request.commandId,
    }),
    null
  );
  const prepared = await executeRuntimeMemberAction(
    {
      retainedLaunches: new Map([
        [
          runtimeDigest({
            teamId: f.team.definition.binding.teamId,
            launchId: 'TEST-run',
          }),
          { team: f.team, launch: f.launch },
        ],
      ]),
      entries: f.entries,
      runtime: f.runtime,
      principalId: 'profile-admin',
      assertCurrent() {},
      isSealed: () => false,
    },
    f.team.definition.binding.teamId,
    'prepare',
    'TEST-managed-human-restart',
    request.body
  );
  assert.equal(field(prepared, 'stage'), 'prepared');
  assert.equal(readiness.mock.callCount(), 0);
  assert.equal(f.drivers.get('A:1')!.closed, 0);
});

test('native managed no-allocation Retry holds before readiness and leaves the original attempt unchanged', async (t) => {
  const f = await fixture(t, false, undefined, managed('A'));
  const entry = [...f.entries.values()].find((row) => row.binding.memberId === 'A')!;
  entry.config = { ...entry.config, generation: -1 };
  await f.launch.startMember('A');
  entry.config = { ...entry.config, generation: 1 };
  const original = f.launch.read();
  assert.equal(original.members.find((row) => row.memberId === 'A')!.attempt.noAllocation, true);
  const readiness = t.mock.method(f.launch, 'readModelReadiness', () => {
    assert.fail('native hold must precede model readiness');
  });
  await assert.rejects(
    f.call('retry', 'TEST-managed-native-retry', {
      launchId: 'TEST-run',
      rosterRevision: original.rosterRevision,
      memberId: 'A',
      attemptId: 'TEST-managed-new-attempt',
    }),
    held
  );
  assert.equal(readiness.mock.callCount(), 0);
  assert.deepEqual(f.launch.memberActions().read('A').retries, []);
  assert.equal(
    f.launch.read().members.find((row) => row.memberId === 'A')!.attempt.attemptId,
    original.members.find((row) => row.memberId === 'A')!.attempt.attemptId
  );
  assert.deepEqual(f.opened, ['L:1', 'B:1']);
});

for (const changed of [false, true]) {
  test(`ordinary Gateway-shaped Retry retains its source across the existing worktree await (changed=${changed})`, async (t) => {
    const f = await fixture(t, false, undefined, (original, root) => {
      const selected = managed('A')(original, root);
      if (selected.provider === 'opencode') selected.environment.OPENCODE_CONFIG_CONTENT = JSON.stringify({
        provider: { [managedProvider]: { npm: '@ai-sdk/openai-compatible',
          options: { apiKey: 'TEST-ordinary-native-key', baseURL: 'https://ordinary.example/v1' },
          models: { 'TEST-model': {} } } },
      });
      return selected;
    });
    const entry = [...f.entries.values()].find((row) => row.binding.memberId === 'A')!;
    entry.config = { ...entry.config, generation: -1 };
    await f.launch.startMember('A');
    entry.config = { ...entry.config, generation: 1 };
    const original = f.launch.read();
    assert.equal(original.members.find((row) => row.memberId === 'A')!.attempt.noAllocation, true);
    const reachedReadiness = new Error('TEST-original-ordinary-readiness-reached');
    const readiness = t.mock.method(f.launch, 'readModelReadiness', () => { throw reachedReadiness; });
    const pending = f.call('retry', 'TEST-ordinary-lookalike-retry', {
      launchId: 'TEST-run', rosterRevision: original.rosterRevision,
      memberId: 'A', attemptId: 'TEST-ordinary-lookalike-attempt',
    });
    if (changed) {
      const marker = gatewayOwnershipLocation(f.root, join(f.root, '.config', 'opencode', 'opencode.json'), managedProvider);
      mkdirSync(marker.directory, { recursive: true });
      writeFileSync(marker.markerPath, JSON.stringify({ schemaVersion: 1, owner: 'agent-teams-gateway' }));
    }
    await assert.rejects(pending, changed ? held : (error: unknown) => error === reachedReadiness);
    assert.equal(readiness.mock.callCount(), changed ? 0 : 1);
    assert.deepEqual(f.launch.memberActions().read('A').retries, []);
    assert.equal(f.launch.read().members.find((row) => row.memberId === 'A')!.attempt.attemptId,
      original.members.find((row) => row.memberId === 'A')!.attempt.attemptId);
    assert.deepEqual(f.opened, ['L:1', 'B:1']);
  });
}

test('native Skip still closes its managed target without preparing another allocation', async (t) => {
  const f = await fixture(t, true, undefined, managed('A'));
  const request = f.request('TEST-managed-native-skip', 'skip');
  assert.equal(
    field(await f.call('prepare', request.commandId, request.body), 'stage'),
    'prepared'
  );
  assert.equal(
    field(await f.call('execute', request.commandId, request.body), 'stage'),
    'selected'
  );
  assert.equal(f.drivers.get('A:1')!.closed, 1);
  assert.deepEqual(f.opened, ['L:1', 'A:1', 'B:1']);
});

test('cold native managed Restart and Retry refuse before the existing prepared-member installation', async (t) => {
  for (const operation of ['prepare', 'retry'] as const) {
    await t.test(operation, async (t) => {
      const f = await fixture(t, operation !== 'retry', undefined, managed('A'));
      const entry = [...f.entries.values()].find((row) => row.binding.memberId === 'A')!;
      if (operation === 'retry') {
        entry.config = { ...entry.config, generation: -1 };
        await f.launch.startMember('A');
        entry.config = { ...entry.config, generation: 1 };
      }
      const request = f.request(`TEST-cold-managed-${operation}`);
      const input =
        operation === 'retry'
          ? {
              launchId: 'TEST-run',
              rosterRevision: f.launch.read().rosterRevision,
              memberId: 'A',
              attemptId: 'TEST-cold-managed-attempt',
            }
          : request.body;
      const identity = new FileHostFingerprintIdentity(
        f.root,
        { ownerId: f.team.definition.binding.backendId, profileId: 'TEST-profile' },
        () => {}
      ).readExisting();
      assert.ok(identity);
      const observation = createMemberObservation({
        ownerId: f.team.definition.binding.backendId,
        team: f.team,
        baseProfile: entry.baseProfile,
        readOriginal: entry.readProfileOriginal,
        assertOriginal: () => entry.profileIdentity.assertCurrent(),
        captureFingerprintIdentity: () => identity,
      });
      const before = [
        f.store.read('state.json'),
        f.store.read(`launches/${runtimeDigest('TEST-run')}.json`),
      ];
      let installed = 0;
      const readiness = t.mock.method(f.launch, 'readModelReadiness', () => {
        assert.fail('cold admission must precede readiness');
      });
      f.entries.delete(runtimeDigest(entry.binding));
      await assert.rejects(
        executeNativeMemberAction(
          {
            team: f.team,
            launch: f.launch,
            entries: f.entries,
            runtime: f.runtime,
            source: f.source,
            assertCurrent() {},
            isSealed: () => false,
            prepareSelected: (selection) =>
              prepareRuntimeSelectedMembers({
                team: f.team,
                teamId: selection.teamId,
                launchId: selection.launchId,
                memberIds: selection.memberIds,
                bindings: [entry.binding],
                rows: [
                  { observation, prepare: (current) => f.qualify(entry.baseProfile, current) },
                ],
                readQualified: () => undefined,
                assertPreparationCurrent: selection.assertPreparationCurrent,
                install(entries) {
                  installed++;
                  for (const member of entries)
                    f.entries.set(runtimeDigest(member.binding), member);
                },
                ...(selection.onPrepared ? { onPrepared: selection.onPrepared } : {}),
              }),
          },
          operation,
          request.commandId,
          input
        ),
        held
      );
      assert.equal(installed, 0);
      assert.equal(readiness.mock.callCount(), 0);
      assert.equal(f.entries.has(runtimeDigest(entry.binding)), false);
      assert.deepEqual(
        [f.store.read('state.json'), f.store.read(`launches/${runtimeDigest('TEST-run')}.json`)],
        before
      );
      assert.equal(
        [...f.drivers.values()].some((driver) => driver.closed),
        false
      );
      assert.deepEqual(f.opened, operation === 'retry' ? ['L:1', 'B:1'] : ['L:1', 'A:1', 'B:1']);
    });
  }
});

test('a managed lead can restart an ordinary target through the unchanged native owner', async (t) => {
  const f = await fixture(t, true, undefined, managed('L'));
  const request = f.request('TEST-ordinary-target-restart');
  assert.equal(
    field(await f.call('prepare', request.commandId, request.body), 'stage'),
    'prepared'
  );
  assert.equal(
    field(await f.call('execute', request.commandId, request.body), 'stage'),
    'selected'
  );
  assert.equal(f.drivers.get('A:1')!.closed, 1);
  assert.deepEqual(f.opened, ['L:1', 'A:1', 'B:1', 'A:2']);
});
