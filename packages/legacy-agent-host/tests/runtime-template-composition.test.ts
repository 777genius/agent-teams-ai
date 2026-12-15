import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { ProviderManagementCoordinator } from '../dist/composition/ProviderManagementCoordinator.js';
import { PreparedManagementTarget } from '../dist/management/PreparedManagementTarget.js';
import { PreparedManagementTargets } from '../dist/management/PreparedManagementTargets.js';
import { openCodeManagementProfileSchema } from '../dist/management/profile.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { FileHostFingerprintIdentity, HostFingerprintIdentityUnavailable } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { createHostProviderManagementComposition } from '../dist/composition/createHostProviderManagementComposition.js';
import { PreparedRuntimeRecipeTemplates } from '../dist/composition/PreparedRuntimeRecipeTemplates.js';
import { RuntimeSourceIndex } from '../dist/composition/RuntimeSourceIndex.js';
import { RuntimeTeamCoordinator } from '../dist/composition/RuntimeTeamCoordinator.js';
import { RuntimeTeamCaptures } from '../dist/composition/RuntimeTeamCaptures.js';
import { RuntimeTeamInitialization } from '../dist/composition/RuntimeTeamInitialization.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { ManagementCommandError } from '../dist/management/commandRecords.js';
import { SecretFingerprintError } from '../dist/management/secretFingerprint.js';
import { RuntimeOwnerError } from '../dist/runtime/contracts.js';
import { TeamLaunchError } from '../dist/team-launch/contracts.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import type { RuntimeMemberProfile } from '../dist/composition/runtimeProfile.js';
import type { HostedTeam, MemberEntry } from '../dist/composition/MemberEntry.js';

const options = { concurrency: false, timeout: 15_000 };
const held = (error: unknown) => error instanceof ManagementCommandError && error.code === 'held';
const templateHeld = (error: unknown) => error instanceof TeamLaunchError && error.code === 'hold';

function fixture(t: TestContext, withTemplates = true) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-template-composition-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const template = runtimeMemberProfileSchema.parse({
    provider: 'claude', cwd: root,
    executable: { path: realpathSync(process.execPath), sha256: 'a'.repeat(64) },
    environment: { HOME: root, USERPROFILE: root, TEST_KEY: 'TEST-private-template-key' },
    teamId: 'TEST-template-team', memberId: 'TEST-template-member', principalId: 'TEST-template-principal',
    sessionId: 'TEST-template-session', generation: 0, configRevision: 'TEST-template-revision',
    model: 'TEST-model', accountBinding: 'TEST-account', nativeTools: [], autoAllowedTools: [],
    limits: { queuedInputs: 4, inputBytes: 65536, outputBytes: 8192,
      outputEvents: 16, pendingInteractions: 4, timeoutMs: 1000 },
  });
  const profile: TeamHostProfile = {
    schemaVersion: 1, owner: { ownerId: 'TEST-owner', profileId: 'TEST-profile',
      revision: 'TEST-revision', storageRoot: root, protocolVersion: 1, buildId: 'TEST-build',
      nodeSha256: 'c'.repeat(64), hostEntrySha256: 'd'.repeat(64) },
    principalId: 'TEST-user', teams: [],
    runtime: { members: [], providerTemplates: withTemplates ? [template] : [] },
  };
  let current = true;
  const assertWriter = () => { t.signal.throwIfAborted(); if (!current) throw new ManagementCommandError('held'); };
  const create = () => createHostProviderManagementComposition(profile, assertWriter, () => {});
  return { root, profile, template, create, revoke: () => { current = false; },
    header: join(root, '.host-fingerprint-identity.json') };
}

test('template material cannot be issued through the runtime constructor', options, t => {
  const f = fixture(t), identity = new FileHostFingerprintIdentity(f.root,
    { ownerId: f.profile.owner.ownerId, profileId: f.profile.owner.profileId }, () => {}).createInitial(() => {});
  assert.throws(() => Reflect.construct(PreparedRuntimeRecipeTemplates, [
    [f.template], new Map([[f.template.provider, 'a'.repeat(64)]]), identity.value.fingerprintKdf, () => {},
  ]), templateHeld);
});

function selectedTemplates(t: TestContext) {
  const f = fixture(t), owner = { ownerId: f.profile.owner.ownerId, profileId: f.profile.owner.profileId };
  const headerOwner = new FileHostFingerprintIdentity(f.root, owner, () => {});
  const identity = headerOwner.createInitial(() => {});
  const opencode = runtimeMemberProfileSchema.parse({
    provider: 'opencode', cwd: f.root, executable: f.template.executable,
    environment: { HOME: f.root, XDG_CONFIG_HOME: f.root, XDG_DATA_HOME: f.root, XDG_CACHE_HOME: f.root },
    teamId: 'TEST-template-team', memberId: 'TEST-opencode-member', principalId: 'TEST-opencode-principal',
    sessionId: 'TEST-opencode-session', generation: 0, configRevision: 'TEST-template-revision',
    model: 'TEST-model', accountBinding: 'TEST-account', limits: f.template.limits,
    protocolRevision: '1.19.4', endpoint: 'http://127.0.0.1:12345',
    nativeOptions: { providerId: 'TEST-provider', agent: 'build' },
  });
  const templates = [f.template, opencode], bytes = readFileSync(f.header);
  const jobs: { released: boolean; release(): void }[] = [], pending: Promise<PreparedRuntimeRecipeTemplates>[] = [];
  const mock = t.mock.method(crypto, 'scrypt', (...[input, salt, length, settings, next]: Parameters<typeof crypto.scrypt>) => {
    assert.ok(Buffer.isBuffer(input)); assert.ok(Buffer.isBuffer(salt));
    assert.equal(length, 32);
    assert.deepEqual(settings, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
    const job = { released: false, release() {
      if (job.released) return;
      job.released = true;
      next(null, crypto.createHash('sha256').update(input).update(salt).digest());
    } };
    jobs.push(job);
  });
  syncBuiltinESMExports();
  t.after(async () => {
    mock.mock.restore(); syncBuiltinESMExports();
    jobs.forEach(job => job.release());
    await Promise.allSettled(pending);
  });
  let latest: PreparedRuntimeRecipeTemplates | undefined, parentCurrent = true;
  const assertCurrent = () => { if (!parentCurrent) throw new TeamLaunchError('hold', 'TEST-original-parent'); };
  const request = (providers: readonly RuntimeMemberProfile['provider'][], assertPreparationCurrent = () => {}) => ({
    templates, providers, identity, ...(latest ? { previous: latest } : {}), assertCurrent, assertPreparationCurrent,
    publish(build: (current: PreparedRuntimeRecipeTemplates | undefined) => PreparedRuntimeRecipeTemplates) {
      const before = latest, next = build(before);
      assert.equal(latest, before, 'TEST synchronous publication cannot overwrite another current proof');
      assertCurrent(); assertPreparationCurrent();
      latest = next;
      return next;
    },
  });
  const prepare = (selection: Parameters<typeof PreparedRuntimeRecipeTemplates.prepareSelected>[0]) => {
    const result = PreparedRuntimeRecipeTemplates.prepareSelected(selection);
    pending.push(result); void result.catch(() => {});
    return result;
  };
  const start = (providers: readonly RuntimeMemberProfile['provider'][], assertPreparationCurrent = () => {}) =>
    prepare(request(providers, assertPreparationCurrent));
  return { ...f, owner, identity, opencode, templates, bytes, jobs, request, prepare, start,
    captureHeader: () => headerOwner.readExisting()!,
    current: () => latest, parent: (value: boolean) => { parentCurrent = value; },
    async releaseNext() {
      const job = jobs.find(value => !value.released);
      assert.ok(job, 'TEST actual crypto callback must be pending'); job.release();
      await new Promise<void>(done => setImmediate(done));
    },
  };
}

for (const firstProvider of ['claude', 'opencode'] as const) {
  test('concurrent selected templates preserve both subsets when ' + firstProvider + ' completes first', options, async t => {
    const f = selectedTemplates(t), secondProvider = firstProvider === 'claude' ? 'opencode' : 'claude';
    const first = f.start([firstProvider]), second = f.start([secondProvider]);
    assert.equal(f.current(), undefined, 'neither pending operation grants synchronous material');
    await f.releaseNext();
    const one = await first, firstTemplate = f.templates.find(value => value.provider === firstProvider)!;
    const secondTemplate = f.templates.find(value => value.provider === secondProvider)!;
    assert.match(one.fingerprint(firstTemplate), /^[a-f0-9]{64}$/);
    assert.throws(() => one.fingerprint(secondTemplate), templateHeld);
    await f.releaseNext();
    const both = await second;
    assert.equal(f.current(), both);
    assert.equal(both.fingerprint(firstTemplate), one.fingerprint(firstTemplate));
    assert.match(both.fingerprint(secondTemplate), /^[a-f0-9]{64}$/);
    assert.equal(f.jobs.length, 2);
    assert.equal(await f.start([firstProvider]), both, 'same owned proof is reused without a new derivation');
    assert.equal(f.jobs.length, 2);
    assert.deepEqual(readFileSync(f.header), f.bytes);
  });
}

test('overlapping same-provider preparation cannot overwrite the latest other-provider subset', options, async t => {
  const f = selectedTemplates(t), first = f.start(['claude']), other = f.start(['opencode']), overlap = f.start(['claude']);
  await f.releaseNext(); const original = await first;
  await f.releaseNext(); const combined = await other;
  await f.releaseNext();
  assert.equal(await overlap, combined);
  assert.equal(f.current(), combined);
  assert.equal(combined.fingerprint(f.template), original.fingerprint(f.template));
  assert.match(combined.fingerprint(f.opencode), /^[a-f0-9]{64}$/);
  assert.equal(f.jobs.length, 3);
});

test('ready selected subsets reuse the same physical Header without growing the proof chain', options, async t => {
  const f = selectedTemplates(t), pending = f.start(['claude']); await f.releaseNext(); const original = await pending;
  for (let index = 0; index < 4; index++) {
    const identity = f.captureHeader();
    assert.notEqual(identity, f.identity); assert.equal(identity.value, f.identity.value);
    const reused = await f.prepare({ ...f.request(['claude']), identity, assertCurrent() { identity.assertCurrent(); } });
    assert.equal(reused, original, 'a new checking wrapper over the same original must not add a proof ancestor');
  }
  assert.equal(f.jobs.length, 1);
});

test('publication cannot resurrect a prior subset after the latest cache loses it', options, async t => {
  const f = selectedTemplates(t), first = f.start(['claude']); await f.releaseNext(); const one = await first;
  const second = f.start(['opencode']); await f.releaseNext(); const both = await second;
  for (const smaller of [undefined, one])
    await assert.rejects(f.prepare({ ...f.request(['claude']), publish: build => build(smaller) }), templateHeld);
  assert.equal(f.current(), both);
  assert.doesNotThrow(() => both.fingerprint(f.template));
  assert.doesNotThrow(() => both.fingerprint(f.opencode));
  assert.equal(f.jobs.length, 2);
});

test('an empty selected proof cannot be reissued after its original publication cache is lost', options, async t => {
  const f = selectedTemplates(t), templates: RuntimeMemberProfile[] = [];
  const request = { ...f.request([]), templates };
  const original = await f.prepare(request);
  await assert.rejects(f.prepare({ ...request, previous: original, publish: build => build(undefined) }), templateHeld);
  assert.equal(await f.prepare({ ...request, previous: original }), original);
  assert.doesNotThrow(() => original.assertCurrent());
  assert.equal(f.jobs.length, 0);
});

test('an expired selected waiter cannot publish or retire another completed subset', options, async t => {
  const f = selectedTemplates(t); let current = true;
  const valid = f.start(['opencode']), expired = f.start(['claude'], () => {
    if (!current) throw new Error('TEST original selected cutoff');
  });
  await f.releaseNext(); const completed = await valid;
  current = false;
  const refusal = assert.rejects(expired, /TEST original selected cutoff/);
  await f.releaseNext(); await refusal;
  assert.equal(f.current(), completed);
  assert.match(completed.fingerprint(f.opencode), /^[a-f0-9]{64}$/);
  assert.throws(() => completed.fingerprint(f.template), templateHeld);
  const fresh = f.start(['claude']); await f.releaseNext(); const both = await fresh;
  assert.match(both.fingerprint(f.template), /^[a-f0-9]{64}$/);
  assert.equal(both.fingerprint(f.opencode), completed.fingerprint(f.opencode));
});

test('selected template proof retains stable parent lifetime but not the completed operation cutoff', options, async t => {
  const f = selectedTemplates(t); let preparing = true;
  const assertOperation = () => { if (!preparing) throw new Error('TEST preparation ended'); };
  const first = f.start(['claude'], assertOperation); await f.releaseNext(); await first;
  const second = f.start(['opencode'], assertOperation); await f.releaseNext(); const both = await second;
  preparing = false;
  assert.doesNotThrow(() => both.fingerprint(f.template));
  f.parent(false); assert.throws(() => both.assertCurrent(), templateHeld);
  f.parent(true); assert.throws(() => both.assertCurrent(), templateHeld);
  assert.deepEqual(readFileSync(f.header), f.bytes);
});

test('latest subset donation retains its own original guard after a concurrent publication', options, async t => {
  const f = selectedTemplates(t); let originalCurrent = true;
  const first = f.prepare({ ...f.request(['claude']), assertCurrent() {
    if (!originalCurrent) throw new TeamLaunchError('hold', 'TEST-donated-original');
  } });
  const second = f.start(['opencode']);
  await f.releaseNext(); await first;
  await f.releaseNext(); const both = await second;
  originalCurrent = false; assert.throws(() => both.assertCurrent(), templateHeld);
  originalCurrent = true; assert.throws(() => both.assertCurrent(), templateHeld);
  f.identity.assertCurrent();
  assert.deepEqual(readFileSync(f.header), f.bytes);
});

test('selected templates reject copied parents, foreign Header observations and unissued proofs locally', options, async t => {
  const f = selectedTemplates(t), pending = f.start(['claude']); await f.releaseNext(); const original = await pending;
  const otherHeader = new FileHostFingerprintIdentity(f.root, f.owner, () => {}).readExisting()!;
  assert.deepEqual(otherHeader.value, f.identity.value);
  assert.notEqual(otherHeader.value, f.identity.value);
  const forged = Object.create(Object.getPrototypeOf(original)) as PreparedRuntimeRecipeTemplates;
  for (const change of [{ templates: structuredClone(f.templates) }, { identity: otherHeader }, { previous: forged }]) {
    await assert.rejects(f.prepare({ ...f.request(['claude']), ...change }), templateHeld);
    assert.equal(f.current(), original);
    assert.doesNotThrow(() => original.fingerprint(f.template));
  }
  const { previous: _previous, ...request } = f.request(['claude']);
  const foreign = f.prepare({ ...request, templates: structuredClone(f.templates), publish: build => build(undefined) });
  await f.releaseNext();
  await assert.rejects(f.prepare({ ...f.request(['claude']), previous: await foreign }), templateHeld);
  assert.equal(f.current(), original);
  assert.equal(f.jobs.length, 2, 'none of the foreign selections can start another crypto job');
  assert.deepEqual(readFileSync(f.header), f.bytes);
});

test('empty, duplicate and absent selected providers refuse before crypto admission', options, async t => {
  const f = selectedTemplates(t);
  for (const providers of [[], ['claude', 'claude'], ['codex']] as const)
    await assert.rejects(f.start(providers), templateHeld);
  assert.equal(f.jobs.length, 0); assert.equal(f.current(), undefined);
  const empty = await PreparedRuntimeRecipeTemplates.prepare({ templates: [], identity: f.identity, assertCurrent() {} });
  assert.ok(PreparedRuntimeRecipeTemplates.is(empty), 'the existing empty prepare(all) contract stays compatible');
});

test('selected template currentness checks must complete synchronously without returning a value', options, async t => {
  const f = selectedTemplates(t);
  for (const check of [() => false, () => Promise.resolve()]) {
    for (const change of [{ assertCurrent: check }, { assertPreparationCurrent: check },
      { identity: { value: f.identity.value, assertCurrent: check } }])
      await assert.rejects(f.prepare({ ...f.request(['claude']), ...change }), templateHeld);
  }
  assert.equal(f.jobs.length, 0); assert.equal(f.current(), undefined);
  const valid = f.start(['claude']); await f.releaseNext();
  assert.match((await valid).fingerprint(f.template), /^[a-f0-9]{64}$/);
});

test('a selected publication builder cannot escape, repeat or return a substituted proof', options, async t => {
  const f = selectedTemplates(t), first = f.start(['claude']); await f.releaseNext(); const original = await first;
  type Builder = Parameters<Parameters<typeof PreparedRuntimeRecipeTemplates.prepareSelected>[0]['publish']>[0];
  let escaped: Builder | undefined;
  await assert.rejects(f.prepare({ ...f.request(['claude']), publish(build) {
    escaped = build; return original;
  } }), templateHeld);
  assert.ok(escaped); assert.throws(() => escaped!(original), templateHeld);
  await assert.rejects(f.prepare({ ...f.request(['claude']), publish(build) {
    build(original); return build(original);
  } }), templateHeld);
  await assert.rejects(f.prepare({ ...f.request(['claude']), publish(build) {
    build(original); return Object.create(Object.getPrototypeOf(original)) as PreparedRuntimeRecipeTemplates;
  } }), templateHeld);
  assert.equal(f.current(), original);
  assert.doesNotThrow(() => original.fingerprint(f.template));
  assert.equal(f.jobs.length, 1);
});

test('synchronous owner publication refuses a reentrant cache replacement without overwriting it', options, async t => {
  const f = selectedTemplates(t), one = f.start(['claude']); await f.releaseNext(); const original = await one;
  const two = f.start(['opencode']); await f.releaseNext(); const complete = await two;
  let cache = original, publishing = false;
  await assert.rejects(f.prepare({ ...f.request(['claude']), previous: original,
    assertCurrent() { if (publishing) cache = complete; },
    publish(build) {
      const before = cache; publishing = true;
      let next: PreparedRuntimeRecipeTemplates;
      try { next = build(before); } finally { publishing = false; }
      if (cache !== before) throw new TeamLaunchError('hold', 'TEST-reentrant-template-publication');
      cache = next; return next;
    },
  }), templateHeld);
  assert.equal(cache, complete);
  assert.doesNotThrow(() => complete.fingerprint(f.template));
  assert.doesNotThrow(() => complete.fingerprint(f.opencode));
  assert.equal(f.jobs.length, 2);
});

for (const loss of ['raw-parent', 'header'] as const) {
  test('accumulated template proof keeps observed ' + loss + ' loss sticky after restoration', options, async t => {
    const f = selectedTemplates(t), first = f.start(['claude']); await f.releaseNext(); await first;
    const next = f.start(['opencode']); await f.releaseNext(); const both = await next;
    const original = f.opencode.environment.HOME;
    if (loss === 'raw-parent') f.opencode.environment.HOME = 'TEST-replaced';
    else unlinkSync(f.header);
    assert.throws(() => both.assertCurrent());
    if (loss === 'raw-parent') f.opencode.environment.HOME = original!;
    else writeFileSync(f.header, f.bytes, { mode: 0o600 });
    assert.throws(() => both.fingerprint(f.template));
    const { previous: _previous, ...request } = f.request(['claude']);
    const fresh = f.prepare({ ...request, templates: structuredClone(f.templates),
      identity: new FileHostFingerprintIdentity(f.root, f.owner, () => {}).readExisting()!,
      publish: build => build(undefined) });
    await f.releaseNext(); assert.match((await fresh).fingerprint(f.template), /^[a-f0-9]{64}$/);
    assert.throws(() => both.assertCurrent());
    assert.deepEqual(readFileSync(f.header), f.bytes);
  });
}

test('no templates and no Sources require no identity file or preparation', options, async t => {
  const f = fixture(t, false);
  t.mock.method(PreparedRuntimeRecipeTemplates, 'prepareSelected', () => assert.fail('empty templates cannot run crypto'));
  const composition = f.create();
  assert.equal(composition.sources, undefined);
  assert.equal(composition.management, undefined);
  assert.equal(composition.captureTemplates(), undefined);
  await composition.initialize();
  assert.equal(composition.captureTemplates(), undefined);
  assert.equal(existsSync(f.header), false);
});

test('template-only composition prepares one shared proof and preserves the Header across cold startup', options, async t => {
  const f = fixture(t), originalPrepare = PreparedRuntimeRecipeTemplates.prepareSelected;
  let calls = 0;
  t.mock.method(PreparedRuntimeRecipeTemplates, 'prepareSelected', (...args: Parameters<typeof originalPrepare>) => {
    calls++; return originalPrepare(...args);
  });
  const composition = f.create();
  assert.equal(composition.sources, undefined); assert.equal(composition.management, undefined);
  assert.throws(() => composition.captureTemplates(), held);
  const first = composition.initialize(), second = composition.initialize();
  assert.equal(first, second);
  await Promise.all([first, second]);
  assert.equal(calls, 0, 'metadata initialization cannot prepare a template');
  assert.equal(existsSync(f.header), false);
  assert.throws(() => composition.captureTemplates(), held);
  const selected = await composition.prepareTemplates(['claude'], () => {});
  const captured = composition.captureTemplates();
  assert.ok(captured); assert.equal(calls, 1);
  assert.equal(captured, selected);
  assert.equal(composition.captureTemplates(), captured);
  const fingerprint = captured.fingerprint(f.template), bytes = readFileSync(f.header);
  const cold = f.create();
  await cold.initialize();
  assert.equal(calls, 1, 'cold metadata cannot derive the selected template');
  assert.throws(() => cold.captureTemplates(), held);
  const restored = await cold.prepareTemplates(['claude'], () => {}, captured.fingerprintKdf);
  assert.equal(cold.captureTemplates(), restored);
  assert.equal(cold.captureTemplates()!.fingerprint(f.template), fingerprint);
  assert.equal(calls, 2);
  assert.deepEqual(readFileSync(f.header), bytes);
});

test('an issued template proof cannot recover after its original material loss was observed', options, async t => {
  const f = fixture(t), composition = f.create();
  await composition.initialize();
  assert.throws(() => composition.captureTemplates(), held);
  const selected = await composition.prepareTemplates(['claude'], () => {});
  const original = composition.captureTemplates();
  assert.ok(original);
  assert.equal(original, selected);
  const key = f.profile.runtime!.providerTemplates![0]!.environment.TEST_KEY!;
  f.profile.runtime!.providerTemplates![0]!.environment.TEST_KEY = 'TEST-temporary-replacement';
  assert.throws(() => composition.captureTemplates(), held);
  f.profile.runtime!.providerTemplates![0]!.environment.TEST_KEY = key;
  assert.throws(() => composition.captureTemplates(), templateHeld);
  assert.throws(() => original.assertCurrent(), templateHeld);
  const fresh = f.create();
  await fresh.initialize();
  assert.throws(() => fresh.captureTemplates(), held);
  await fresh.prepareTemplates(['claude'], () => {}, original.fingerprintKdf);
  assert.ok(fresh.captureTemplates());
  assert.notEqual(fresh.captureTemplates(), original);
  assert.throws(() => original.assertCurrent(), templateHeld);
});

test('an observed missing Header permits metadata initialization but cannot issue or renew a template proof', options, async t => {
  const f = fixture(t), seed = f.create();
  seed.captureFingerprintIdentity();
  const original = readFileSync(f.header), composition = f.create();
  unlinkSync(f.header);
  await composition.initialize();
  assert.throws(() => composition.captureTemplates(), held);
  await assert.rejects(composition.prepareTemplates(['claude'], () => {}), HostFingerprintIdentityUnavailable);
  assert.equal(existsSync(f.header), false);
  writeFileSync(f.header, original, { mode: 0o600 });
  await composition.initialize();
  await assert.rejects(composition.prepareTemplates(['claude'], () => {}), held);
  assert.throws(() => composition.captureTemplates(), held);
  assert.deepEqual(readFileSync(f.header), original);
});

test('a corrupt existing Header remains unchanged while template admission stays held', options, async t => {
  const f = fixture(t);
  writeFileSync(f.header, 'TEST-invalid-header', { mode: 0o600 });
  const composition = f.create(), original = readFileSync(f.header);
  await composition.initialize();
  assert.throws(() => composition.captureTemplates(), held);
  assert.deepEqual(readFileSync(f.header), original);
});

for (const loss of ['writer', 'original'] as const) {
  test('template preparation cannot conceal ' + loss + ' loss as readonly compatibility', options, async t => {
    const f = fixture(t), composition = f.create();
    const initialization = composition.initialize();
    await initialization;
    assert.throws(() => composition.captureTemplates(), held);
    const originalScrypt = crypto.scrypt;
    const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    // Retain real crypto, but pause its original completion before selected proof publication.
    const mock = t.mock.method(crypto, 'scrypt', (...[input, salt, length, settings, next]: Parameters<typeof originalScrypt>) => {
      originalScrypt(input, salt, length, settings, (error, key) => {
        if (error) { entered.reject(error); next(error, key); return; }
        entered.resolve();
        void release.promise.then(() => next(null, key));
      });
    });
    syncBuiltinESMExports();
    const pending = composition.prepareTemplates(['claude'], () => {});
    const drained = Promise.allSettled([pending]);
    try {
      await Promise.race([entered.promise, pending.then(() => assert.fail('TEST selected proof must wait at its original crypto callback'))]);
      const header = readFileSync(f.header);
      assert.throws(() => composition.captureTemplates(), held);
      if (loss === 'writer') f.revoke();
      else f.profile.runtime!.providerTemplates![0]!.environment.TEST_KEY = 'TEST-replaced';
      release.resolve();
      await assert.rejects(pending, loss === 'writer' ? HostFingerprintIdentityUnavailable : held);
      assert.throws(() => composition.captureTemplates(), held);
      assert.deepEqual(readFileSync(f.header), header);
      if (loss === 'original') {
        f.profile.runtime!.providerTemplates![0]!.environment.TEST_KEY = 'TEST-private-template-key';
        await assert.rejects(pending, held);
        assert.throws(() => composition.captureTemplates(), held);
        assert.equal(composition.initialize(), initialization);
        assert.deepEqual(readFileSync(f.header), header);
      }
    } finally {
      release.resolve();
      await drained;
      mock.mock.restore();
      syncBuiltinESMExports();
    }
  });
}

test('Host initialization retains original owner loss after restoration without provider allocation', options, async t => {
  const f = fixture(t), composition = f.create(), revision = f.profile.owner.revision;
  const runtimeHeld = (error: unknown) => error instanceof RuntimeOwnerError && error.code === 'hold';
  const identity = composition.captureFingerprintIdentity(), header = readFileSync(f.header);
  await composition.initialize();
  assert.throws(() => composition.captureTemplates(), held);
  let restorations = 0, materialCalls = 0;
  const current = () => { t.signal.throwIfAborted(); identity.assertCurrent(); };
  const unexpected = (): never => {
    materialCalls++;
    return assert.fail('TEST metadata initialization cannot qualify or install a provider entry');
  };
  const create = () => {
    const teams = new Map<string, HostedTeam>(), entries = new Map<string, MemberEntry>();
    const captures = new RuntimeTeamCaptures({
      profile: f.profile, hostIncarnation: 'TEST-metadata-host', teams,
      assertCurrent: current, assertOriginal: current,
      captureFingerprintIdentity: composition.captureFingerprintIdentity,
      readRuntimeSiblings: unexpected, readQualified: unexpected,
      install: unexpected, installMetadata: unexpected,
    });
    const initialization = new RuntimeTeamInitialization({
      profile: f.profile, teams, captures, entries, install: unexpected, assertCurrent: current,
    });
    return { captures, entries, initialization };
  };
  const original = create(), restore = original.captures.restore;
  t.mock.method(original.captures, 'restore', function (this: RuntimeTeamCaptures, ...args: Parameters<typeof restore>) {
    const value = restore.apply(this, args);
    restorations++;
    f.profile.owner.revision = 'TEST-replaced-owner-during-initialization';
    return value;
  });
  const pending = original.initialization.initialize(), drained = Promise.allSettled([pending]);
  let fresh: ReturnType<typeof create> | undefined;
  try {
    await assert.rejects(pending, runtimeHeld);
    assert.equal(original.initialization.ready, false);
    assert.equal(original.entries.size, 0);
    assert.equal(restorations, 1, 'loss follows the actual original metadata restoration');
    assert.equal(materialCalls, 0);
    f.profile.owner.revision = revision;
    assert.equal(original.initialization.initialize(), pending);
    await assert.rejects(original.initialization.initialize(), runtimeHeld,
      'restoring the original profile cannot retry its refused initialization');
    await original.initialization.settlePreparations();
    assert.equal(original.initialization.initialize(), pending, 'draining cannot renew the original promise');
    fresh = create();
    await fresh.initialization.initialize();
    assert.equal(fresh.initialization.ready, true);
    assert.equal(fresh.entries.size, 0);
    await assert.rejects(original.initialization.initialize(), runtimeHeld,
      'a fresh valid initializer cannot revive the previous refused initializer');
    assert.equal(restorations, 1);
    assert.equal(materialCalls, 0);
    identity.assertCurrent();
    assert.deepEqual(readFileSync(f.header), header, 'source restoration cannot create a replacement identity');
  } finally {
    f.profile.owner.revision = revision;
    await drained;
    await Promise.all([original.initialization.settlePreparations(), fresh?.initialization.settlePreparations()]);
  }
});

for (const failure of [new SecretFingerprintError('busy'), new Error('TEST-unexpected-template-failure')]) {
  test('template initialization preserves ' + failure.message + ' failures', options, async t => {
    const f = fixture(t);
    const prepare = t.mock.method(PreparedRuntimeRecipeTemplates, 'prepareSelected', () => Promise.reject(failure));
    const composition = f.create();
    await composition.initialize();
    assert.equal(prepare.mock.callCount(), 0);
    await assert.rejects(composition.prepareTemplates(['claude'], () => {}), error => error === failure);
    assert.equal(prepare.mock.callCount(), 1);
    assert.throws(() => composition.captureTemplates(), held);
  });
}

test('a Source initialization refusal is never converted into template-only compatibility', options, async t => {
  const f = fixture(t);
  mkdirSync(join(f.root, 'runtime-sources'));
  const failure = new ManagementCommandError('held');
  const source = t.mock.method(RuntimeSourceIndex.prototype, 'initializeMetadata', () => { throw failure; });
  const prepare = t.mock.method(PreparedRuntimeRecipeTemplates, 'prepareSelected', () => assert.fail('a refused source cannot prepare templates'));
  const composition = f.create();
  const first = composition.initialize();
  await assert.rejects(first, error => error === failure);
  assert.equal(composition.initialize(), first);
  await assert.rejects(composition.initialize(), error => error === failure);
  assert.equal(source.mock.callCount(), 1);
  assert.equal(prepare.mock.callCount(), 0);
  assert.throws(() => composition.captureTemplates(), held);
});

test('an ordinary runtime projects its full Host owner into the exact persistent identity schema', options, async t => {
  const f = fixture(t, false);
  f.profile.runtime!.members.push(f.template);
  f.profile.owner.buildId = 'TEST-build';
  f.profile.owner.nodeSha256 = 'a'.repeat(64);
  f.profile.owner.hostEntrySha256 = 'b'.repeat(64);
  t.mock.method(PreparedRuntimeRecipeTemplates, 'prepare', () => assert.fail('an exact runtime has no template preparation'));
  const composition = f.create();
  let cold: ReturnType<typeof f.create> | undefined;
  try {
    assert.ok(composition.management);
    const identity = composition.captureFingerprintIdentity(), bytes = readFileSync(f.header);
    assert.equal(identity.value.ownerId, f.profile.owner.ownerId);
    assert.equal(identity.value.profileId, f.profile.owner.profileId);
    assert.deepEqual(Object.keys(JSON.parse(bytes.toString('utf8'))).sort(),
      ['fingerprintKdf', 'ownerId', 'profileId', 'schemaVersion']);
    await composition.initialize();
    assert.equal(composition.captureTemplates(), undefined);
    cold = f.create();
    await cold.initialize();
    assert.deepEqual(cold.captureFingerprintIdentity().value, identity.value);
    assert.deepEqual(readFileSync(f.header), bytes);
    identity.assertCurrent();
  } finally {
    await cold?.management?.close();
    await composition.management?.close();
  }
});


function managementProfile(root: string) {
  return openCodeManagementProfileSchema.parse({
    provider: 'opencode', profileId: 'TEST-management', configRevision: 'TEST-revision',
    accountBinding: 'TEST-account', cwd: root,
    executable: { path: realpathSync(process.execPath), sha256: 'a'.repeat(64) },
    environment: { HOME: root, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root, XDG_CACHE_HOME: root },
    endpoint: 'http://127.0.0.1:12345', timeoutMs: 1000,
  });
}

test('composition settlement never initializes fresh work and joins its actual started metadata callback', options, async t => {
  const f = fixture(t);
  f.profile.management = [managementProfile(f.root)];
  const composition = f.create(), original = RuntimeSourceIndex.prototype.initializeMetadata;
  assert.ok(composition.sources);
  composition.captureFingerprintIdentity();
  const bytes = readFileSync(f.header);
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let calls = 0;
  t.mock.method(RuntimeSourceIndex.prototype, 'initializeMetadata', async function (this: RuntimeSourceIndex, ...args: Parameters<typeof original>) {
    calls++;
    const value = original.apply(this, args);
    entered.resolve();
    await release.promise;
    return value;
  });
  const material = t.mock.method(PreparedRuntimeRecipeTemplates, 'prepareSelected', () =>
    assert.fail('TEST metadata initialization cannot start selected proof preparation'));
  let preparing: Promise<void> | undefined, draining: Promise<void> | undefined;
  let cleanup: PromiseSettledResult<void | undefined>[] = [];
  try {
    await composition.settlePreparations();
    assert.equal(calls, 0, 'draining alone cannot start metadata preparation');
    assert.equal(material.mock.callCount(), 0);
    preparing = composition.initialize(); void preparing.catch(() => {});
    await Promise.race([entered.promise, preparing.then(() =>
      assert.fail('TEST initialization must wait at its actual metadata callback'))]);
    f.revoke();
    let settled = false;
    draining = composition.settlePreparations().then(() => { settled = true; });
    await new Promise<void>(done => setImmediate(done));
    assert.equal(settled, false);
    release.resolve();
    await assert.rejects(preparing, held);
    await draining;
    assert.equal(calls, 1);
    assert.equal(composition.initialize(), preparing);
    await assert.rejects(composition.initialize(), held);
    assert.equal(material.mock.callCount(), 0);
    assert.throws(() => composition.captureTemplates(), held);
    assert.deepEqual(readFileSync(f.header), bytes);
  } finally {
    release.resolve();
    await Promise.allSettled([preparing, draining]);
    cleanup = await Promise.allSettled([composition.sources?.close(), composition.management?.close()]);
  }
  const [sourceCleanup, managementCleanup] = cleanup;
  assert.equal(sourceCleanup?.status, 'rejected', 'source close retains the revoked cleanup writer');
  if (sourceCleanup?.status === 'rejected') assert.ok(held(sourceCleanup.reason));
  assert.equal(managementCleanup?.status, 'fulfilled', 'empty management cleanup still drains');
});

for (const started of [false, true]) {
  test('Runtime close joins only its ' + (started ? 'already started' : 'absent') + ' opening callback', options, async t => {
    const f = fixture(t), composition = f.create();
    const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    const runtimeHeld = (error: unknown) => error instanceof RuntimeOwnerError && error.code === 'hold';
    let preparations = 0, callbacks = 0, native = 0;
    const runtime = new RuntimeTeamCoordinator({
      profile: f.profile, teams: new Map(),
      captureFingerprintIdentity: composition.captureFingerprintIdentity,
      captureTemplates: composition.captureTemplates, assertWriter() {},
      async initializeSources() { preparations++; assert.fail('TEST metadata startup cannot start source material'); },
      createProvider() { native++; return assert.fail('TEST cleanup cannot allocate a provider'); },
    });
    let preparing: Promise<unknown> | undefined, closing: Promise<void> | undefined;
    try {
      const readActiveTeam = RuntimeTeamCaptures.prototype.readActiveTeam;
      const lookup = t.mock.method(RuntimeTeamCaptures.prototype, 'readActiveTeam', function (this: RuntimeTeamCaptures, ...args: Parameters<typeof readActiveTeam>) {
        return readActiveTeam.apply(this, args);
      });
      const teamId = f.template.teamId, input = { memberId: f.template.memberId };
      await assert.rejects(runtime.execute(teamId, 'read', input), error =>
        error instanceof RuntimeOwnerError && error.code === 'invalid');
      const beforeLookup = lookup.mock.callCount();
      assert.ok(beforeLookup > 0, 'the pre-seal control reaches the actual target lookup');
      const beforeOperation = RuntimeTeamInitialization.prototype.beforeOperation;
      t.mock.method(RuntimeTeamInitialization.prototype, 'beforeOperation', async function (this: RuntimeTeamInitialization, ...args: Parameters<typeof beforeOperation>) {
        const value = await beforeOperation.apply(this, args);
        callbacks++;
        if (started && callbacks === 1) { entered.resolve(); await release.promise; }
        return value;
      });
      if (started) {
        preparing = runtime.execute(teamId, 'open', input, 'TEST-close-original-opening');
        void preparing.catch(() => {});
        await Promise.race([entered.promise, preparing.then(() =>
          assert.fail('TEST the owned opening must wait at its actual callback'))]);
      }
      let closed = false;
      closing = runtime.close().finally(() => { closed = true; }); void closing.catch(() => {});
      await new Promise<void>(done => setImmediate(done));
      assert.equal(preparations, 0, 'close never invokes removed source initialization');
      assert.equal(callbacks, started ? 1 : 0, 'only the actual opening starts an operation callback');
      assert.equal(closed, !started, 'only an actual existing callback delays cleanup');
      assert.equal(native, 0);
      release.resolve();
      if (preparing) await assert.rejects(preparing, runtimeHeld);
      await closing;
      assert.equal(closed, true);
      assert.equal(lookup.mock.callCount(), beforeLookup, 'the sealed opening refuses before target lookup');
      await assert.rejects(runtime.execute(teamId, 'open', input, 'TEST-close-later-opening'), runtimeHeld);
      assert.equal(lookup.mock.callCount(), beforeLookup, 'a fresh post-seal request cannot use missing-target refusal');
      assert.equal(native, 0);
      assert.equal(preparations, 0);
    } finally {
      release.resolve();
      await Promise.allSettled([preparing, closing ?? runtime.close()]);
    }
  });
}

test('sealed target cache retains actual proof work and refuses late publication or new preparation', options, async t => {
  const f = fixture(t), composition = f.create(), profile = managementProfile(f.root);
  const cache = new PreparedManagementTargets(composition.captureFingerprintIdentity);
  const original = PreparedManagementTarget.create;
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let calls = 0;
  t.mock.method(PreparedManagementTarget, 'create', async (...args: Parameters<typeof original>) => {
    calls++;
    const value = await original(...args);
    entered.resolve();
    await release.promise;
    return value;
  });
  const coordinates = () => ({ resourceId: 'b'.repeat(64), directories: { HOME: f.root } });
  const preparing = cache.prepare(profile, coordinates, () => {}, () => {});
  const refused = assert.rejects(preparing, held);
  await entered.promise;
  cache.sealPreparations();
  let settled = false;
  const draining = cache.settlePreparations().then(() => { settled = true; });
  try {
    await new Promise<void>(done => setImmediate(done));
    assert.equal(settled, false);
    await assert.rejects(cache.prepare(profile, coordinates, () => {}, () => {}), held);
    assert.equal(calls, 1);
  } finally {
    release.resolve();
    await Promise.all([refused, draining]);
  }
  assert.throws(() => cache.current(profile), held);
  assert.throws(() => cache.forSelection(profile.profileId, profile.configRevision), held);
  assert.deepEqual([...new FileManagementCommandStore(f.root).list()], []);
});

for (const callback of ['identity', 'coordinates'] as const) {
  test('target cache refuses reentrant seal from ' + callback + ' before starting a derivation', options, async t => {
    const f = fixture(t), composition = f.create(), profile = managementProfile(f.root);
    let calls = 0;
    const cache = new PreparedManagementTargets(() => {
      if (callback === 'identity') cache.sealPreparations();
      return composition.captureFingerprintIdentity();
    });
    t.mock.method(PreparedManagementTarget, 'create', async () => { calls++; return assert.fail('TEST no post-seal derivation'); });
    await assert.rejects(cache.prepare(profile, () => {
      if (callback === 'coordinates') cache.sealPreparations();
      return { resourceId: 'b'.repeat(64), directories: { HOME: f.root } };
    }, () => {}, () => {}), held);
    await cache.settlePreparations();
    assert.equal(calls, 0);
  });
}

for (const action of ['catalog', 'team-probe'] as const) {
  test('management close joins complete ' + action + ' preparation before any native owner exists', options, async t => {
    const f = fixture(t), composition = f.create(), profile = managementProfile(f.root);
    const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    let native = 0;
    const coordinator = new ProviderManagementCoordinator([profile], () => {}, f.root, {
      captureFingerprintIdentity: composition.captureFingerprintIdentity,
      ...(action === 'catalog' ? { initializeProfiles: async () => { entered.resolve(); await release.promise; } } : {}),
      createProcess() { native++; return assert.fail('TEST cleanup cannot allocate a native process'); },
    });
    if (action === 'team-probe') {
      const original = coordinator.prepareProfileTarget.bind(coordinator);
      t.mock.method(coordinator, 'prepareProfileTarget', async (...args: Parameters<typeof original>) => {
        const target = await original(...args);
        entered.resolve();
        await release.promise;
        return target;
      });
    }
    const selected = { profileId: profile.profileId, configRevision: profile.configRevision };
    const preparing = action === 'catalog' ? coordinator.catalog(selected)
      : coordinator.prepareTeamProbeAdmission(profile, { ...selected,
        commandId: 'TEST-team-probe', providerId: 'TEST-provider', modelId: 'TEST-model' }, () => {});
    const refused = assert.rejects(preparing, { code: 'unavailable' });
    await entered.promise;
    let closed = false;
    const closing = coordinator.close().then(() => { closed = true; });
    try {
      await new Promise<void>(done => setImmediate(done));
      assert.equal(closed, false, 'the complete original call is retained outside the target/native maps');
      assert.equal(native, 0);
    } finally {
      release.resolve();
      await Promise.all([refused, closing]);
    }
    assert.equal(native, 0);
    assert.deepEqual([...new FileManagementCommandStore(f.root).list()], []);
  });
}
