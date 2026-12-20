import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import {
  captureInitialRuntimeMemberAdmission,
  captureInitialRuntimeModelAdmission,
} from '../dist/composition/initialRuntimeModelAdmission.js';
import { attachInitialRuntimeModelAdmission } from '../dist/composition/PreparedModelReadinessSource.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { readMemberProfilePairs } from '../dist/composition/createMemberEntry.js';
import { runtimeDigest as digest } from '../dist/runtime/identity.js';
import { managementValuesEqual } from '../dist/management/identity.js';
import { RuntimeOwnerError } from '../dist/runtime/contracts.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import { fixture } from './native-member-actions-fixture.ts';

const options = { concurrency: false, timeout: 30_000 };
const configuration = (key: string) => JSON.stringify({ provider: {
  'TEST-provider': { npm: '@ai-sdk/openai-compatible',
    options: { baseURL: 'https://example.test/v1', apiKey: key },
    models: { 'TEST-model': { name: 'TEST model' } } },
} });

async function initialFixture(t: TestContext) {
  const f = await fixture(t, true, undefined, (original, root) => {
    if (original.memberId !== 'A') return original;
    const home = join(root, 'TEST-initial-home'), cwd = join(root, 'TEST-initial-workspace'),
      data = join(root, 'TEST-initial-data'), config = join(root, 'TEST-initial-config'),
      cache = join(root, 'TEST-initial-cache');
    for (const path of [home, cwd, data, config, cache]) mkdirSync(path, { mode: 0o700 });
    writeFileSync(join(cwd, 'opencode.json'), configuration('TEST-original-key'), { mode: 0o600 });
    return runtimeMemberProfileSchema.parse({
      provider: 'opencode', protocolRevision: '1.19.4', endpoint: 'http://127.0.0.1:12345',
      teamId: original.teamId, memberId: original.memberId, principalId: original.principalId,
      sessionId: original.sessionId, generation: original.generation,
      configRevision: original.configRevision, model: original.model,
      accountBinding: original.accountBinding, executable: original.executable, cwd,
      environment: { HOME: home, USERPROFILE: home, XDG_DATA_HOME: data,
        XDG_CONFIG_HOME: config, XDG_CACHE_HOME: cache },
      nativeOptions: { providerId: 'TEST-provider', agent: 'build' }, limits: original.limits,
    });
  }, undefined, undefined, { freshAggregate: true });
  const close = async () => {
    try { f.launch.seal(); }
    finally {
      for (const entry of f.entries.values()) await f.runtime.stopCapturedSession(entry.binding);
    }
  };
  try {
    let entry = [...f.entries.values()].find(value => value.binding.memberId === 'A');
    assert.ok(entry && entry.profile.provider === 'opencode');
    const profile: TeamHostProfile = {
      schemaVersion: 1, principalId: 'profile-admin', teams: [structuredClone(f.team.definition)],
      owner: { ownerId: f.team.definition.binding.backendId, revision: 'TEST-owner-revision',
        storageRoot: f.root, profileId: 'TEST-profile', protocolVersion: 1, buildId: 'TEST-build',
        nodeSha256: 'b'.repeat(64), hostEntrySha256: 'c'.repeat(64) },
      runtime: { members: [...f.entries.values()].map(value => value.baseProfile) },
    };
    const action = { method: 'runtime.open' as const, teamId: entry.binding.teamId,
      commandId: 'TEST-initial-open', payload: { memberId: entry.profile.memberId } };
    const admission = await captureInitialRuntimeModelAdmission(profile, action);
    assert.ok(profile.runtime);
    profile.runtime.initialModelAdmissions = [admission];
    const originalParent = structuredClone(profile);
    const assertParentCurrent = () => {
      if (!managementValuesEqual(profile, originalParent)) throw new RuntimeOwnerError('hold');
    };
    const initial = captureInitialRuntimeMemberAdmission(profile, entry, assertParentCurrent);
    assert.ok(initial);
    entry.initialModelAdmission = initial;
    await attachInitialRuntimeModelAdmission({
      launch: f.launch, entries: [entry], ...action, hostIncarnation: 'TEST-host',
      actorDigest: f.owner.withLaunchAuthority('profile-admin', 'control',
        revision => digest({ principalId: 'profile-admin', authorityRevision: revision })),
      assertCurrent() {},
    });
    // Real initial attempt/consumer ownership, using the fixture's already allocated controlled driver.
    await f.launch.startMember(entry.binding.memberId);
    const selection = { binding: structuredClone(entry.binding),
      configRevision: entry.profile.configRevision, ...readMemberProfilePairs(entry) };
    f.launch.consumeModelReadiness(f.launch.readModelReadiness(selection).consumer.consumerId);
    const original = f.launch.readModelReadiness(selection);
    assert.equal(original.consumer.disposition, 'consumed');
    assert.equal(original.attempt.claimed, true);
    assert.equal(original.attempt.noAllocation, false);
    assert.deepEqual(f.opened, ['L:1', 'A:1', 'B:1']);

    // The fixture's real registry adopts a distinct cold candidate; the old entry's issuer is never reset.
    entry = await f.qualify(entry.baseProfile, assertParentCurrent);
    const cold = captureInitialRuntimeMemberAdmission(profile, entry, assertParentCurrent);
    assert.ok(cold && cold !== initial);
    entry.initialModelAdmission = cold;
    f.replaceEntry(entry);
    assert.deepEqual(f.launch.readModelReadiness(selection), original);
    return { ...f, entry, selection, original, close };
  } catch (error) {
    await close();
    throw error;
  }
}

async function bounded<T>(promise: Promise<T>, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(label)), 5000);
    })]);
  } finally { clearTimeout(timer); }
}

/** Hold the original source callback after its V2 parent/recipe checks; no proof is fabricated. */
function cryptoBarrier(t: TestContext) {
  const actual = crypto.scrypt, entered = Promise.withResolvers<void>(),
    released = Promise.withResolvers<void>(), pending: Promise<unknown>[] = [];
  let calls = 0, sourceHeld = false;
  void entered.promise.catch(() => {});
  const mock = t.mock.method(crypto, 'scrypt',
    (...[input, salt, length, parameters, callback]: Parameters<typeof crypto.scrypt>) => {
      calls++;
      const first = !sourceHeld && JSON.parse(input.toString()).domain === 'agent-teams/initial-runtime-source/v2';
      if (first) sourceHeld = true;
      try {
        actual(input, salt, length, parameters, (error, key) => {
          if (error) { entered.reject(error); callback(error, key); return; }
          if (!first) { callback(error, key); return; }
          entered.resolve();
          void released.promise.then(() => callback(error, key));
        });
      } catch (error) { entered.reject(error); throw error; }
    });
  syncBuiltinESMExports();
  const release = () => released.resolve();
  t.signal.addEventListener('abort', release, { once: true });
  return {
    calls: () => calls,
    entered: () => bounded(entered.promise, 'TEST actual initial-source crypto did not begin'),
    release,
    track<T>(promise: Promise<T>): Promise<T> {
      pending.push(promise); void promise.catch(() => {}); return promise;
    },
    async finish() {
      release();
      try { await bounded(Promise.allSettled(pending), 'TEST original restart did not drain'); }
      finally {
        t.signal.removeEventListener('abort', release);
        mock.mock.restore(); syncBuiltinESMExports();
      }
    },
  };
}

test('actual native OpenCode initial Restart joins duplicate preparation before one Stop and one successor', options, async t => {
  const f = await initialFixture(t), gate = cryptoBarrier(t);
  const stop = t.mock.method(f.runtime, 'stopSession');
  const original = f.request('TEST-initial-restart');
  try {
    await f.call('prepare', original.commandId, original.body);
    assert.equal(gate.calls(), 0, 'preparing the original action starts no source crypto');
    const recordPath = 'launches/' + digest('TEST-run') + '.json';
    const before = f.store.read(recordPath), runtimeBefore = f.runtime.readSession(f.selection.binding);
    const first = gate.track(f.call('execute', original.commandId, original.body));
    const duplicate = gate.track(f.call('execute', original.commandId, original.body));
    await gate.entered();
    assert.equal(gate.calls(), 3, 'the duplicate shares one aggregate, recipe and original source primitive');
    assert.equal(stop.mock.callCount(), 0);
    assert.equal(f.drivers.get('A:1')!.closed, 0);
    assert.deepEqual(f.opened, ['L:1', 'A:1', 'B:1']);
    assert.deepEqual(f.store.read(recordPath), before, 'no requested action or retired consumer before preparation');
    assert.deepEqual(f.runtime.readSession(f.selection.binding), runtimeBefore);
    const competing = f.request('TEST-competing-initial-restart');
    await assert.rejects(f.call('prepare', competing.commandId, competing.body), /hold|member-action-unresolved/);
    await assert.rejects(f.call('execute', competing.commandId, competing.body), /conflict/);
    await assert.rejects(f.call('execute', original.commandId, { ...original.body, action: 'skip' }), /conflict/);
    assert.equal(gate.calls(), 3);
    assert.equal(stop.mock.callCount(), 0);

    gate.release();
    const results = await Promise.all([first, duplicate]);
    assert.deepEqual(results[0], results[1]);
    assert.equal(gate.calls(), 4, 'one aggregate, selected recipe, source and account fingerprint');
    assert.equal(stop.mock.callCount(), 1);
    assert.equal(f.drivers.get('A:1')!.closed, 1);
    assert.equal(f.drivers.get('B:1')!.closed, 0);
    assert.deepEqual(f.opened, ['L:1', 'A:1', 'B:1', 'A:2']);
    assert.equal(f.launch.readModelReadinessAction('TEST-initial-open', 'A')?.disposition, 'retired');
    const successor = f.launch.readModelReadinessAction(original.commandId, 'A');
    assert.equal(successor?.initialProfile?.predecessorConsumerId, f.original.consumer.consumerId);
    assert.equal(successor?.initialProfile?.captureDigest, f.original.consumer.initialProfile?.captureDigest);
    assert.equal(successor?.baseConfigurationDigest, f.original.consumer.baseConfigurationDigest);
    assert.ok(f.original.consumer.baseConfigurationIdentity);
    assert.deepEqual(successor?.baseConfigurationIdentity, f.original.consumer.baseConfigurationIdentity);
    assert.ok(successor?.configurationIdentity);
    assert.deepEqual(await f.call('execute', original.commandId, original.body), results[0]);
    assert.equal(gate.calls(), 4, 'completed original replay performs no fresh preparation');
    assert.equal(stop.mock.callCount(), 1);
    assert.equal(f.opened.length, 4);
  } finally {
    try { await gate.finish(); } finally { await f.close(); }
  }
});

for (const loss of ['grant', 'source'] as const)
test('actual initial Restart loses ' + loss + ' during preparation without Stop or consumer retirement', options, async t => {
  const f = await initialFixture(t), gate = cryptoBarrier(t);
  const stop = t.mock.method(f.runtime, 'stopSession');
  const original = f.request('TEST-lost-initial-restart-' + loss);
  try {
    await f.call('prepare', original.commandId, original.body);
    const recordPath = 'launches/' + digest('TEST-run') + '.json';
    const before = f.store.read(recordPath), runtimeBefore = f.runtime.readSession(f.selection.binding);
    const first = gate.track(f.call('execute', original.commandId, original.body));
    const duplicate = gate.track(f.call('execute', original.commandId, original.body));
    await gate.entered();
    assert.equal(gate.calls(), 3);
    if (loss === 'grant') f.human.revoke('native-L');
    else writeFileSync(join(f.entry.profile.cwd, 'opencode.json'), configuration('TEST-replaced-key'), { mode: 0o600 });
    gate.release();
    for (const outcome of await Promise.allSettled([first, duplicate])) {
      assert.equal(outcome.status, 'rejected');
      if (outcome.status === 'rejected') assert.match(String(outcome.reason), /hold|forbidden/);
    }
    assert.equal(gate.calls(), 3, 'no account fingerprint is derived after the original source loss');
    assert.equal(stop.mock.callCount(), 0);
    assert.equal(f.drivers.get('A:1')!.closed, 0);
    assert.equal(f.drivers.get('B:1')!.closed, 0);
    assert.deepEqual(f.opened, ['L:1', 'A:1', 'B:1']);
    assert.deepEqual(f.store.read(recordPath), before);
    assert.deepEqual(f.runtime.readSession(f.selection.binding), runtimeBefore);
    assert.deepEqual(f.launch.readModelReadiness(f.selection), f.original);
  } finally {
    try { await gate.finish(); } finally { await f.close(); }
  }
});

