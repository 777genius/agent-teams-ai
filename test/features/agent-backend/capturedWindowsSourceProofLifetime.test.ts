// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { captureExistingHostFingerprintIdentityReader } from '@agent-teams/legacy-agent-host/owned-process';
import { afterEach, expect, it, vi } from 'vitest';

import { FileHostFingerprintIdentity } from '../../../packages/legacy-agent-host/dist/adapters/profile/FileHostFingerprintIdentity.js';
import { acquireProfileWriterLease } from '../../../packages/legacy-agent-host/dist/adapters/profile/ProfileWriterLease.js';
import { FileManagementCommandStore } from '../../../packages/legacy-agent-host/dist/adapters/providers/FileManagementCommandStore.js';
import { PreparedRuntimeSourceSeed } from '../../../packages/legacy-agent-host/dist/composition/PreparedRuntimeSourceSeed.js';
import { PreparedRuntimeSourceSeeds } from '../../../packages/legacy-agent-host/src/composition/PreparedRuntimeSourceSeeds.js';
import { secretFingerprintKdfSchema } from '../../../packages/legacy-agent-host/src/management/secretFingerprint.js';
import { RuntimeSourceIndex } from '../../../packages/legacy-agent-host/dist/composition/RuntimeSourceIndex.js';
import { publishRuntimeSourceSchema } from '../../../packages/legacy-agent-host/dist/composition/runtimeSourceContracts.js';
import { providerManagementProfileSchema } from '../../../packages/legacy-agent-host/dist/management/profile.js';
import { readCapturedProfile } from '../../../packages/legacy-agent-host/dist/owned-process/readCapturedProfile.js';
import { runtimeDigest } from '../../../packages/legacy-agent-host/dist/runtime/identity.js';
import { CapturedWindowsRuntimeSources } from '../../../src/features/agent-backend/main/infrastructure/CapturedWindowsRuntimeSources';

import type { TeamHostProfile } from '../../../packages/legacy-agent-host/dist/composition/TeamHost.js';
import type { RuntimeSourceGrant } from '@agent-teams/legacy-agent-host/runtime-sources';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of cleanup.splice(0)) await close();
});

/** Actual Host header/history and Main cache; inert fixture bytes are never executed. */
async function fixture(published = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-main-source-proof-')));
  const lease = acquireProfileWriterLease(root), assertWriter = () => lease.assertCurrent();
  let owner: RuntimeSourceIndex | undefined;
  cleanup.push(async () => {
    try { await owner?.close(); }
    finally { lease.release(); rmSync(root, { recursive: true, force: true }); }
  });
  const path = join(root, 'TEST-inert-source'), bytes = 'TEST inert native image; never executed\n';
  writeFileSync(path, bytes, { mode: 0o700 });
  const executable = { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  const seed = providerManagementProfileSchema.parse({
    provider: 'opencode', profileId: 'TEST-seed', configRevision: 'TEST-seed-revision',
    accountBinding: 'TEST-account', endpoint: 'http://127.0.0.1:12345', cwd: root, executable,
    environment: { HOME: root, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root,
      TEST_SECRET: 'TEST-private-original' }, timeoutMs: 1000,
  });
  const profile: TeamHostProfile = {
    schemaVersion: 1, principalId: 'TEST-human', teams: [], creation: { contextIds: ['TEST-context'] },
    owner: { ownerId: 'TEST-owner', revision: 'TEST-owner-revision', profileId: 'TEST-host-profile',
      storageRoot: root, protocolVersion: 1, buildId: 'TEST-build',
      nodeSha256: 'a'.repeat(64), hostEntrySha256: 'b'.repeat(64) },
    management: [seed],
  };
  const grant: RuntimeSourceGrant = {
    targetId: 'c'.repeat(64), ownerId: profile.owner.ownerId, ownerRevision: profile.owner.revision,
    contextId: 'TEST-context', projectPath: root, runtimeId: 'opencode',
    profileId: seed.profileId, configRevision: seed.configRevision, teamScopes: [],
  };
  const profilePath = join(root, 'TEST-original-profile.json'), profileBytes = JSON.stringify(profile);
  writeFileSync(profilePath, profileBytes, { mode: 0o600 });
  const profileSha256 = createHash('sha256').update(profileBytes).digest('hex');
  const assertOriginal = () => { readCapturedProfile(profilePath, profileSha256); };
  const header = new FileHostFingerprintIdentity(root, {
    ownerId: profile.owner.ownerId, profileId: profile.owner.profileId,
  }, assertWriter);
  const native = vi.fn((): never => { throw new Error('TEST source proof must not allocate native work'); });
  const selected: RuntimeSourceIndex = new RuntimeSourceIndex(profile, assertWriter, {
    captureFingerprintIdentity: () => header.readExisting() ??
      header.createInitial(() => selected.assertFingerprintIdentityCreationEligible()),
    createNativeCheck: native,
  });
  owner = selected;
  // This fixture covers the retained legacy Main proof, not fresh source-family installation.
  // The Host must refuse a fresh markerless OpenCode grant.
  await expect(selected.current({ grant })).rejects.toMatchObject({ code: 'held' });
  const originalHeader = header.readExisting() ??
    header.createInitial(() => selected.assertFingerprintIdentityCreationEligible());
  const assertHeader = () => originalHeader.assertCurrent();
  const originalSeed = await PreparedRuntimeSourceSeed.create(
    seed, originalHeader.value.fingerprintKdf, assertHeader, assertHeader
  );
  let expectedRevision = originalSeed.selectionDigest(grant);
  const publish = async (commandId = 'TEST-published-source', configuration = false) => {
    const publication = publishRuntimeSourceSchema.parse({
      grant, commandId, expectedRevision,
      candidate: { sourceKind: 'captured', executable,
        ...(configuration ? { openCodePreferences: { defaultModelId: null, modelLimitOverrides: {} } } : {}) },
      ...(configuration ? { intent: 'configuration' } : {}),
    });
    // Restore an actual historical prepared journal before resuming its original publication.
    const selection = {
      previousRevision: publication.expectedRevision,
      commandId: publication.commandId,
      grant: publication.grant,
      candidate: publication.candidate,
      ...(publication.intent ? { intent: publication.intent } : {}),
    };
    new FileManagementCommandStore(root).write({
      schemaVersion: 1,
      kind: 'runtime.source',
      commandId: publication.commandId,
      profileId: publication.grant.profileId,
      configRevision: publication.grant.configRevision,
      providerId: publication.grant.runtimeId,
      fingerprint: runtimeDigest(publication),
      selectionDigest: expectedRevision,
      selectionFingerprintKdf: originalSeed.fingerprintKdf,
      resourceId: publication.grant.targetId,
      sourceId: publication.grant.targetId,
      revision: runtimeDigest(selection),
      expectedRevision,
      publicationJson: JSON.stringify(publication),
      phase: 'prepared',
      resourceHeld: false,
    });
    expect((await selected.current({ grant })).revision).toBe(expectedRevision);
    const result = await selected.publish(publication, () => {});
    expect(result.phase).toBe('published');
    if (!result.selection) throw new Error('TEST source publication missing');
    expectedRevision = result.selection.revision;
  };
  if (published) await publish();
  const main = new CapturedWindowsRuntimeSources(profile, [grant], [], assertOriginal);
  const input = { commandId: 'TEST-configuration', expectedRevision };
  const files = () => readdirSync(root, { recursive: true, encoding: 'utf8' }).sort()
    .filter(name => statSync(join(root, name)).isFile())
    .map(name => [name, readFileSync(join(root, name)).toString('hex')]);
  return { root, main, grant, input, profile, profilePath, profileBytes, assertOriginal, native, files, publish,
    headerPath: join(root, '.host-fingerprint-identity.json') };
}

it('does not reuse a prepared seed proof across distinct original owners', async () => {
  const f = await fixture();
  const seeds = new PreparedRuntimeSourceSeeds();
  const descriptor = secretFingerprintKdfSchema.parse({ version: 1, salt: 'c'.repeat(32) });
  const seed = f.profile.management?.[0];
  if (!seed) throw new Error('TEST missing provider management seed');
  let ownerBCurrent = true;
  const assertOwnerB = () => {
    if (!ownerBCurrent) throw new Error('TEST owner B original was invalidated');
  };
  const assertOwnerA = () => {
    // A's original check can invalidate B after B was checked.
    ownerBCurrent = false;
  };

  const proofB = await seeds.prepare(seed, descriptor, assertOwnerB, () => true);
  const proofA = await seeds.prepare(seed, descriptor, assertOwnerA, () => true);

  expect(proofA).not.toBe(proofB);
  expect(() => proofB.assertCurrent()).toThrow();
  expect(() => proofA.assertCurrent()).not.toThrow();
}, 15000);

it('recovery remains available after the Host publishes a previously absent original', async () => {
  const f = await fixture();
  const release = await f.main.prepareRecovery(f.grant, () => true);
  release();
  await f.publish();
  const before = f.files();
  const releaseNext = await f.main.prepareRecovery(f.grant, () => true);
  releaseNext();
  expect(f.files()).toEqual(before);
  expect(f.native).not.toHaveBeenCalled();
}, 15000);

it('configuration preparation accepts its original Host publication progressing to published', async () => {
  const f = await fixture();
  const release = await f.main.prepareConfiguration(f.grant, f.input, () => true);
  release();
  await f.publish(f.input.commandId, true);
  const before = f.files();
  const releaseNext = await f.main.prepareConfiguration(f.grant, f.input, () => true);
  releaseNext();
  expect(f.files()).toEqual(before);
  expect(f.native).not.toHaveBeenCalled();
}, 15000);

for (const source of ['initial', 'published'] as const) {
  it(source + ' refuses a warm proof admission when preparation is sealed before its continuation', async () => {
    const f = await fixture(source === 'published'), before = f.files();
    const release = await f.main.prepareConfiguration(f.grant, f.input, () => true);
    release();
    const pending = f.main.prepareConfiguration(f.grant, f.input, () => true);
    f.main.sealPreparations();
    await expect(pending).rejects.toThrow();
    await expect(f.main.settlePreparations()).resolves.toEqual({ confirmed: true });
    expect(f.files()).toEqual(before);
    expect(f.native).not.toHaveBeenCalled();
  }, 15000);

  it(source + ' Main source proof survives the end of request A and serves request B unchanged', async () => {
    const f = await fixture(source === 'published'), before = f.files();
    const derive = PreparedRuntimeSourceSeed.create;
    const issued: PreparedRuntimeSourceSeed[] = [];
    const create = vi.spyOn(PreparedRuntimeSourceSeed, 'create').mockImplementation(async (...args) => {
      const proof = await derive(...args);
      issued.push(proof);
      return proof;
    });
    let aCurrent = true;
    const releaseA = await f.main.prepareConfiguration(f.grant, f.input, () => aCurrent);
    releaseA();
    expect(create).toHaveBeenCalledTimes(1);
    const original = issued[0];
    if (!original) throw new Error('TEST missing actual issued proof');
    aCurrent = false;
    await expect(f.main.prepareConfiguration(f.grant, f.input, () => aCurrent)).rejects.toThrow();
    const releaseB = await f.main.prepareConfiguration(f.grant, f.input, () => true);
    releaseB();
    expect(() => original.assertCurrent()).not.toThrow();
    expect(create).toHaveBeenCalledTimes(1);
    expect(f.files()).toEqual(before);
    expect(f.native).not.toHaveBeenCalled();
  }, 15000);
}

for (const source of ['initial', 'published'] as const) for (const loss of ['profile', 'header'] as const) {
  it(source + ' source keeps an observed original ' + loss + ' loss permanent for its issued proof', async () => {
    const f = await fixture(source === 'published'), before = f.files();
    const derive = PreparedRuntimeSourceSeed.create;
    const issued: PreparedRuntimeSourceSeed[] = [];
    const create = vi.spyOn(PreparedRuntimeSourceSeed, 'create').mockImplementation(async (...args) => {
      const proof = await derive(...args);
      issued.push(proof);
      return proof;
    });
    const release = await f.main.prepareConfiguration(f.grant, f.input, () => true);
    release();
    expect(create).toHaveBeenCalledTimes(1);
    const original = issued[0];
    if (!original) throw new Error('TEST missing actual issued proof');
    const path = loss === 'profile' ? f.profilePath : f.headerPath, bytes = readFileSync(path);
    if (loss === 'profile') {
      const changed = structuredClone(f.profile);
      changed.management![0]!.environment.TEST_SECRET = 'TEST-replaced-private-value';
      writeFileSync(path, JSON.stringify(changed), { mode: 0o600 });
    } else writeFileSync(path, 'TEST corrupt original header', { mode: 0o600 });
    expect(() => original.assertCurrent()).toThrow();
    writeFileSync(path, bytes, { mode: 0o600 });
    expect(f.assertOriginal).not.toThrow();
    expect(() => original.assertCurrent()).toThrow();
    await expect(f.main.prepareConfiguration(f.grant, f.input, () => true)).rejects.toThrow();
    expect(create).toHaveBeenCalledTimes(1);
    expect(f.files()).toEqual(before);
    expect(f.native).not.toHaveBeenCalled();
  }, 15000);
}

for (const loss of ['missing', 'different-descriptor'] as const) {
  it('a protected published source refuses a ' + loss + ' header before preparation', async () => {
    const f = await fixture(true);
    if (loss === 'missing') rmSync(f.headerPath);
    else {
      const original = JSON.parse(readFileSync(f.headerPath, 'utf8')) as {
        fingerprintKdf: { salt: string };
      };
      const salt = original.fingerprintKdf.salt;
      original.fingerprintKdf.salt = (salt[0] === '0' ? '1' : '0') + salt.slice(1);
      writeFileSync(f.headerPath, JSON.stringify(original), { mode: 0o600 });
    }
    const before = f.files();
    const create = vi.spyOn(PreparedRuntimeSourceSeed, 'create');
    await expect(f.main.prepareConfiguration(f.grant, f.input, () => true)).rejects.toThrow();
    expect(create).not.toHaveBeenCalled();
    expect(f.files()).toEqual(before);
    expect(f.native).not.toHaveBeenCalled();
  }, 15000);
}

it('a live Main request B keeps the shared proof when request A is retired before issuance', async () => {
  const f = await fixture(), before = f.files();
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const create = PreparedRuntimeSourceSeed.create;
  let aCurrent = true, observeWaiters: (() => void) | undefined;
  const spy = vi.spyOn(PreparedRuntimeSourceSeed, 'create').mockImplementation(async (...args) => {
    observeWaiters = args[3];
    try {
      const proof = await create(...args);
      entered.resolve();
      await release.promise;
      return proof;
    } catch (error) { entered.reject(error); throw error; }
  });
  const a = f.main.prepareConfiguration(f.grant, f.input, () => aCurrent);
  const b = f.main.prepareConfiguration(f.grant, f.input, () => true);
  const settled = Promise.allSettled([a, b]);
  try {
    await entered.promise;
    aCurrent = false;
    if (!observeWaiters) throw new Error('TEST missing original waiter guard');
    observeWaiters();
  } finally { release.resolve(); await settled; }
  await expect(a).rejects.toThrow();
  const releaseB = await b;
  releaseB();
  aCurrent = true;
  await expect(a).rejects.toThrow();
  const releaseNext = await f.main.prepareConfiguration(f.grant, f.input, () => true);
  releaseNext();
  expect(spy).toHaveBeenCalledTimes(1);
  expect(f.files()).toEqual(before);
  expect(f.native).not.toHaveBeenCalled();
}, 15000);

/** A Main whose profile checks are counted, with the production Header reader on the same check. */
function countedMain(f: Awaited<ReturnType<typeof fixture>>) {
  const counter = { reads: 0 };
  const assertOriginal = () => {
    counter.reads++;
    f.assertOriginal();
  };
  const reader = captureExistingHostFingerprintIdentityReader(f.root, {
    ownerId: f.profile.owner.ownerId, profileId: f.profile.owner.profileId,
  }, assertOriginal);
  const main = new CapturedWindowsRuntimeSources(f.profile, [f.grant], [], assertOriginal, undefined, () => {
    const identity = reader.readExisting();
    if (!identity) throw new Error('TEST original Header missing');
    return identity;
  });
  return { main, counter };
}

it('one configuration preparation reads the captured profile a bounded number of times', async () => {
  const f = await fixture();
  const { main, counter } = countedMain(f);
  const release = await main.prepareConfiguration(f.grant, f.input, () => true);
  release();
  // Measured 75 here; without its proof passes every nested Host history read re-read the profile
  // (685 here, thousands on a real Windows profile).
  expect(counter.reads).toBeLessThanOrEqual(150);
  expect(f.native).not.toHaveBeenCalled();
}, 15000);

it('a profile substituted inside a configuration proof pass is refused by the pass closing check', async () => {
  // Main without a Header reader: the Host's own Header check then runs under the pass as well.
  const f = await fixture(), before = f.files(), main = f.main;
  let waiterCalls = 0;
  // The first waiter call precedes the pass; the second runs inside it after its first checks.
  const current = () => {
    if (++waiterCalls === 2) writeFileSync(f.profilePath, f.profileBytes.replace('TEST-human', 'TEST-other'));
    return true;
  };
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 40;
  let refusal: unknown;
  try {
    await main.prepareConfiguration(f.grant, f.input, current);
  } catch (error) {
    refusal = error;
  } finally {
    Error.stackTraceLimit = limit;
  }
  expect(waiterCalls).toBeGreaterThanOrEqual(2);
  expect(refusal).toBeInstanceOf(Error);
  // Refused by a pass's own closing check, not later by the published value or native preparation.
  expect((refusal as Error).stack).toMatch(/\bclose\b/);
  expect((refusal as Error).stack).toMatch(/\bpass\b/);
  expect((refusal as Error).stack).not.toMatch(/CapturedWindowsRuntimeSources\.prepare\b/);
  writeFileSync(f.profilePath, f.profileBytes);
  expect(f.files()).toEqual(before);
  expect(f.native).not.toHaveBeenCalled();
}, 15000);
