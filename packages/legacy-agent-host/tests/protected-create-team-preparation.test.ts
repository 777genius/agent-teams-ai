import assert from 'node:assert/strict';
import crypto, { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, dirname, parse as parsePath, sep } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { ManagementFingerprintIdentity } from '../dist/composition/ManagementFingerprintIdentity.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { captureOpenCodeReadinessOrigin } from '../dist/adapters/providers/OpenCodeReadinessOrigin.js';
import { PreparedOpenCodeReadinessOrigin, bindPreparedReadinessOrigin, protectRetainedReadinessOrigin } from '../dist/adapters/providers/PreparedOpenCodeReadinessOrigin.js';
import { captureCreateTeamDraft } from '../dist/composition/captureCreateTeamDraft.js';
import { checkBracketResets, withCheckBracket } from '../dist/adapters/fs/verificationPass.js';
import { captureLegacyCreateTeamProbeIdentity } from '../dist/composition/savedTeamModelProbe.js';
import { captureOpenCodeManagementCoordinates } from '../dist/composition/captureOpenCodeManagementCoordinates.js';
import { CreateTeamLaunchCoordinator } from '../dist/composition/CreateTeamLaunchCoordinator.js';
import { ProviderManagementCoordinator } from '../dist/composition/ProviderManagementCoordinator.js';
import { teamModelIdentityMaterial } from '../dist/composition/prepareTeamModelIdentity.js';
import { teamModelProbeMechanism } from '../dist/composition/teamLaunchModelProbe.js';
import { runtimeMemberProfileSchema } from '../dist/composition/runtimeProfile.js';
import { deriveProtectedMaterialFingerprint } from '../dist/management/deriveProtectedMaterialFingerprint.js';
import { managementDigest, managementValuesEqual } from '../dist/management/identity.js';
import { ManagementCommandError } from '../dist/management/commandRecords.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { ModelProbeOwner } from '../dist/management/ModelProbeOwner.js';
import { modelReadinessMechanismDigest } from '../dist/team-launch/launchReadiness.js';
import { TeamLaunchError } from '../dist/team-launch/contracts.js';
import { digest, effectId } from '../dist/team/identity.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import type { FileRuntimeSourceIndex } from '../dist/adapters/profile/FileRuntimeSourceIndex.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';
import type { TeamProbeManagement } from '../dist/composition/captureTeamProbePreparation.js';
import type { ProviderManagementProfile } from '../dist/management/profile.js';
import type { LocalModelReadinessPreparation, ManagementTarget, StoredModelProbe, ReadinessSourceReference } from '../dist/management/commandRecords.js';
import type { ModelProbeInput, ModelProbePreparation } from '../dist/management/ModelProbeOwner.js';
import { createTeamLaunchPreparationInputSchema } from '../dist/team-registry/createLaunchContracts.js';
import type { CreateTeamLaunchPreparationInput } from '../dist/team-registry/createLaunchContracts.js';

import { prepareRuntimeTemplateFixture } from './fixtures/prepared-runtime-templates.ts';
import { runtimeSourceSelectionFixture } from './fixtures/runtime-source-selection.ts';

const options = { concurrency: false, timeout: 20_000 };
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const refused = (error: unknown) => error instanceof TeamLaunchError || error instanceof ManagementCommandError;
const held = (error: unknown) => error instanceof ManagementCommandError && error.code === 'held';
const deny = (): never => { throw new ManagementCommandError('held'); };


function readinessReference(path: string, root: string): ReadinessSourceReference {
  const directories: unknown[] = [];
  let directory = parsePath(path).root;
  for (const part of ['', ...dirname(path).slice(directory.length).split(sep).filter(Boolean)]) {
    if (part) directory = join(directory, part);
    let stat;
    try { stat = statSync(directory); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return { path, root, present: false, digest: digest({ path, root, directories, missing: directory }) };
    }
    directories.push([directory, stat.dev, stat.ino, stat.mode, stat.uid]);
  }
  let stat;
  try { stat = statSync(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return { path, root, present: false, digest: digest({ path, root, directories, missing: path }) };
  }
  return { path, root, present: true, digest: digest({ path, root, directories,
    file: [stat.dev, stat.ino, stat.mode, stat.uid, stat.size, stat.mtimeMs, stat.ctimeMs, stat.nlink],
    bytes: createHash('sha256').update(readFileSync(path)).digest('hex'),
  }) };
}

async function fixture(t: TestContext, provider: 'claude' | 'opencode' = 'claude', withSources = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-protected-create-')));
  const home = join(root, 'home'), cwd = join(root, 'project'), config = join(root, 'config');
  for (const path of [home, cwd, config]) mkdirSync(path, { mode: 0o700 });
  const common = { teamId: 'TEST-template', memberId: 'TEST-template', principalId: 'TEST-template',
    sessionId: 'TEST-template', generation: 0, configRevision: 'TEST-template', accountBinding: 'TEST-account',
    model: 'TEST-first', cwd, executable: { path: realpathSync(process.execPath), sha256: 'a'.repeat(64) },
    environment: { HOME: home, PATH: dirname(realpathSync(process.execPath)), CLAUDE_CONFIG_DIR: config, XDG_CONFIG_HOME: config,
      XDG_DATA_HOME: config, XDG_CACHE_HOME: config, TEST_PRIVATE_KEY: 'TEST-original-private-key' },
    limits: { queuedInputs: 8, inputBytes: 4096, outputBytes: 8192, outputEvents: 128,
      pendingInteractions: 8, timeoutMs: 1000 },
  };
  const template = runtimeMemberProfileSchema.parse(provider === 'claude'
    ? { ...common, provider, nativeTools: [], autoAllowedTools: [] }
    : { ...common, provider, nativeGeneration: 'v2', protocolRevision: '2.1.4',
        endpoint: 'http://127.0.0.1:12345', nativeOptions: { providerId: 'test-provider', agent: 'build', instructions: '' },
        embedded: { version: '2.1.4', directory: root, manifestSha256: 'b'.repeat(64),
          platform: process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux',
          arch: process.arch === 'arm64' ? 'arm64' : 'x64', externalDirectory: 'deny' } });
  const profile: TeamHostProfile = { schemaVersion: 1, principalId: 'TEST-human', teams: [],
    creation: { contextIds: ['TEST-context'] },
    owner: { ownerId: 'TEST-owner', profileId: 'TEST-host', revision: 'TEST-revision', storageRoot: root,
      protocolVersion: 1, buildId: 'TEST-build', nodeSha256: 'a'.repeat(64), hostEntrySha256: 'b'.repeat(64) },
    runtime: { members: [], providerTemplates: [template] } };
  const input: CreateTeamLaunchPreparationInput = createTeamLaunchPreparationInputSchema.parse({ preparationId: 'TEST-preparation', draft: {
    contextId: 'TEST-context', teamName: 'TEST-created',
    savedSettings: { cwd, providerId: provider === 'claude' ? 'anthropic' : 'opencode',
      model: provider === 'claude' ? 'TEST-first' : 'test-provider/TEST-first', prompt: 'TEST prompt' },
    // The OpenCode shared group has identical private instructions after compilation.
    members: [{ name: 'worker', memberSettings: provider === 'claude' ? { role: 'TEST worker' } : {} }],
  } });
  const configPath = join(cwd, 'opencode.json');
  if (provider === 'opencode') writeFileSync(configPath, JSON.stringify({ provider: {
    'test-provider': { npm: '@ai-sdk/openai-compatible',
      options: { baseURL: 'https://example.test/v1', apiKey: 'TEST-local-key' } },
  } }), { mode: 0o600 });
  let current = true, headerReads = 0, nativeRuns = 0, nativeCloses = 0, writes = 0;
  const assertCurrent = () => { if (!current) deny(); };
  const headerStore = new ManagementFingerprintIdentity(root,
    { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId }, assertCurrent,
    new FileManagementCommandStore(root), assertCurrent);
  const header = headerStore.capture();
  const captureHeader = () => { headerReads++; header.assertCurrent(); return header; };
  const sources = withSources ? await runtimeSourceSelectionFixture(profile, assertCurrent, captureHeader,
    saved => headerStore.captureOriginal(saved)) : undefined;
  let templates = await prepareRuntimeTemplateFixture(profile, captureHeader, assertCurrent);
  const captureTemplates = () => templates;
  let initializeSources: (() => Promise<void>) | undefined;
  const parent = new ProviderManagementCoordinator([], assertCurrent, root, {
    captureFingerprintIdentity: captureHeader,
    createProcess: () => { assert.fail('TEST Create proof cannot allocate a native process'); },
  });
  const profiles = new Map<string, ProviderManagementProfile>();
  const store = new FileManagementCommandStore(root);
  const write = store.write.bind(store);
  t.mock.method(store, 'write', (row: Parameters<typeof store.write>[0]) => { writes++; return write(row); });
  const writeCancellation = store.writeCancellation.bind(store);
  t.mock.method(store, 'writeCancellation', (row: Parameters<typeof writeCancellation>[0]) => { writes++; return writeCancellation(row); });
  const pending = new Map<string, (ok: boolean) => void>();
  let legacyTarget: ManagementTarget | undefined;
  const select = (id: string, revision: string, original?: ManagementTarget) => {
    if (legacyTarget && legacyTarget.profileId === id) return legacyTarget;
    const selected = profiles.get(id);
    if (!selected || selected.configRevision !== revision) return deny();
    return selected.provider === 'claude' ? parent.claude.target(id, revision, original)
      : selected.provider === 'opencode' ? parent.readinessTarget(selected, original)
        : parent.codex.target(id, revision, original);
  };
  const native: ModelProbePreparation = (request, isCurrent) => ({
    timeoutMs: 90000,
    run: async () => {
      assert.equal(isCurrent(), true);
      nativeRuns++;
      return new Promise<boolean>(resolve => { pending.set(request.commandId, resolve); });
    },
    close: async () => {
      nativeCloses++;
      pending.get(request.commandId)?.(false); pending.delete(request.commandId);
      return true;
    },
  });
  const probes = new ModelProbeOwner({ store, fence: new ManagementResourceFence(store.list()),
    assertWriter: assertCurrent, select, prepare: native,
    readinessOriginCurrent(origin, input, isCurrent, prepared) {
      const selected = profiles.get(input.profileId);
      assert.ok(selected?.provider === 'opencode');
      return captureOpenCodeReadinessOrigin(origin, selected, input.providerId,
        isCurrent ?? (() => true), prepared).isCurrent();
    } });
  const admit = (value: ProviderManagementProfile) => {
    parent.admitTeamProbeProfile(value); profiles.set(value.profileId, structuredClone(value));
  };
  let afterTarget: (() => Promise<void>) | undefined;
  const management: TeamProbeManagement = {
    probes,
    captureFingerprintIdentity: captureHeader,
    admitTeamProbeProfile: admit,
    async prepareProfileTarget(value, assertOperation) {
      admit(value);
      const target = await parent.prepareProfileTarget(value, assertOperation);
      if (afterTarget) await afterTarget();
      assertOperation();
      return target;
    },
    prepareSelection: parent.prepareSelection.bind(parent),
    readinessMechanismDigest: parent.readinessMechanismDigest.bind(parent),
    async prepareTeamProbeAdmission(value, request, assertOperation, source, purpose, origin) {
      await management.prepareProfileTarget(value, assertOperation);
      const original = structuredClone({ request, source, purpose, origin });
      const readiness = origin && value.provider === 'opencode'
        ? await PreparedOpenCodeReadinessOrigin.prepare(origin, value, request.providerId,
            () => { try { assertOperation(); return true; } catch { return false; } }, assertOperation)
        : undefined;
      const prepare: ModelProbePreparation = (next, isCurrent, nextPurpose, nextOrigin) => {
        assert.equal(managementValuesEqual(original,
          { request: next, source, purpose: nextPurpose, origin: nextOrigin }), true);
        return native(next, isCurrent, nextPurpose, nextOrigin);
      };
      // Only the native adapter is controlled. Header, target, journal and owner are real.
      return { prepare: bindPreparedReadinessOrigin(prepare, readiness), account: undefined };
    },
  };
  let registryEffects = 0;
  const coordinator = new CreateTeamLaunchCoordinator({ profile, management, assertCurrent, captureTemplates,
    initializeSources: async () => { await initializeSources?.(); },
    ...(sources ? { sources: sources.index,
      prepareTemplates: async (_providers, current, descriptor) => {
        current();
        assert.deepEqual(descriptor, header.value.fingerprintKdf);
        templates?.assertHeader(header);
        current();
        return templates;
      } } : {}),
    registry: {
      create: () => { registryEffects++; assert.fail('TEST proof case may not create a Team'); },
      lookup: () => null,
    },
    runtime: {
      executeLaunch: () => { assert.fail('TEST proof case may not enter Runtime'); },
      readLaunchAdmission: () => { assert.fail('TEST proof case may not read a Runtime admission'); },
    },
    team: () => undefined,
  });
  const rows = () => [...store.list()].filter((row): row is StoredModelProbe => row.kind === 'model.probe');
  const settle = async () => {
    for (const resolve of pending.values()) resolve(true);
    pending.clear();
    for (let count = 0; count < 40 && rows().some(row => row.phase === 'running'); count++) await tick();
    assert.equal(rows().some(row => row.phase === 'running'), false, 'TEST bounded original owner settlement');
  };
  t.after(async () => {
    try { await probes.close(); await parent.close(); await sources?.index.close(); }
    finally { rmSync(root, { recursive: true, force: true }); }
  });
  return { root, profile, input, template, header, headerStore, captureHeader, captureTemplates, assertCurrent, coordinator, parent, sources,
    async prepareTemplates() { templates = await prepareRuntimeTemplateFixture(profile, captureHeader, assertCurrent); },
    initialize: (action: (() => Promise<void>) | undefined) => { initializeSources = action; },
    management, store, probes, profiles, rows, settle, admit, select,
    counts: () => ({ headerReads, nativeRuns, nativeCloses, writes, registryEffects }),
    revoke: () => { current = false; },
    afterTarget: (action: (() => Promise<void>) | undefined) => { afterTarget = action; },
    seedLegacyTarget: (target: ManagementTarget | undefined) => { legacyTarget = target; },
    async origin(remainingMs = 90000): Promise<LocalModelReadinessPreparation> {
      const origin: LocalModelReadinessPreparation['origin'] = { schemaVersion: 1, kind: 'create',
        ownerDigest: digest(profile.owner), contextId: input.draft.contextId,
        commandId: input.preparationId, selectionDigest: digest(input),
        workspaces: [{ path: cwd, project: { selectedPath: configPath, invalid: false,
          sources: ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc']
            .map(name => readinessReference(join(cwd, name), cwd)),
          providers: [{ providerId: 'test-provider', baseUrl: 'https://example.test/v1',
            preset: 'custom', hasConfiguredApiKey: true }] },
          global: { notConsulted: 'project-precedence' } }],
        approval: { notConsulted: 'no-private-target' } };
      return { remainingMs, origin: await protectRetainedReadinessOrigin(origin, assertCurrent) };
    },
  };
}

/** Controlled await boundary only; positive proof tests below call the actual unchanged KDF. */
function cryptoBoundary(t: TestContext) {
  const entered = Promise.withResolvers<void>();
  const callbacks: Parameters<typeof crypto.scrypt>[4][] = [];
  const buffers: Buffer[] = [], pending: Promise<unknown>[] = [];
  let count = 0;
  t.mock.method(crypto, 'scrypt', (...[input, salt, length, parameters, callback]: Parameters<typeof crypto.scrypt>) => {
    assert.ok(Buffer.isBuffer(input) && Buffer.isBuffer(salt));
    assert.equal(length, 32);
    assert.deepEqual(parameters, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
    buffers.push(input, salt); callbacks.push(callback); count++; entered.resolve();
  });
  syncBuiltinESMExports();
  const finish = () => { const callback = callbacks.shift(); assert.ok(callback); callback(null, Buffer.alloc(32, 0x61)); };
  let restored = false;
  const restore = async () => {
    if (restored) return;
    restored = true;
    let timer: NodeJS.Timeout | undefined;
    try {
      for (let turn = 0; turn < 16; turn++) {
        while (callbacks.length) finish();
        await Promise.resolve();
      }
      await Promise.race([Promise.allSettled(pending), new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('TEST crypto boundary did not drain')), 1000);
      })]);
    } finally { clearTimeout(timer); t.mock.restoreAll(); syncBuiltinESMExports(); }
  };
  t.after(restore);
  return { entered: entered.promise, buffers, finish, restore, count: () => count,
    track<T>(promise: Promise<T>): Promise<T> { pending.push(promise); void promise.catch(() => {}); return promise; } };
}

test('Create identities bind all original Runtime fields with the retained Host descriptor and no native effects', options, async t => {
  const f = await fixture(t);
  const before = JSON.stringify(f.rows());
  let templateReads = 0;
  const first = await captureCreateTeamDraft(f.profile, f.input, f.captureHeader(), () => {}, true,
    undefined, undefined, () => { templateReads++; return f.captureTemplates(); });
  assert.equal(templateReads, 1, 'all original recaptures retain the same nominal templates');
  const expected = await deriveProtectedMaterialFingerprint({
    domain: 'agent-teams/create-team-draft-v2', ownerId: f.profile.owner.ownerId,
    profileId: f.profile.owner.profileId, material: teamModelIdentityMaterial([
      { owner: f.profile.owner, principalId: f.profile.principalId, draft: f.input.draft },
      ...f.profile.runtime!.providerTemplates!,
    ]),
  }, { ...f.header.value.fingerprintKdf }, () => {});
  assert.equal(first.seedDraftDigest, expected.fingerprint);
  assert.equal(first.draftDigest, expected.fingerprint);
  const profileId = first.selections[0]!.selection.profile.profileId;
  assert.match(profileId, /^team-probe-v2-[a-f0-9]{32}-[a-f0-9]{64}$/u);
  assert.equal(first.selections[0]!.key, first.selections[1]!.key);
  const reopened = new FileHostFingerprintIdentity(f.root,
    { ownerId: f.profile.owner.ownerId, profileId: f.profile.owner.profileId }, () => {}).readExisting();
  assert.ok(reopened);
  const coldTemplates = await prepareRuntimeTemplateFixture(f.profile, () => reopened);
  const cold = await captureCreateTeamDraft(f.profile, f.input, reopened, () => {}, true,
    undefined, undefined, coldTemplates);
  assert.equal(cold.draftDigest, first.draftDigest);
  assert.equal(cold.selections[0]!.selection.profile.profileId, profileId);

  // This Runtime field is omitted by the management mechanism, but remains part of the protected identity.
  const originalEvents = f.template.limits.outputEvents;
  f.template.limits.outputEvents++;
  assert.throws(first.assertCurrent, refused);
  await f.prepareTemplates();
  const changed = await captureCreateTeamDraft(f.profile, f.input, f.header, () => {}, true,
    undefined, undefined, f.captureTemplates());
  assert.notEqual(changed.draftDigest, first.draftDigest);
  assert.notEqual(changed.selections[0]!.selection.profile.profileId, profileId);
  assert.deepEqual(teamModelProbeMechanism(changed.selections[0]!.recipe),
    teamModelProbeMechanism(first.selections[0]!.recipe));
  f.template.limits.outputEvents = originalEvents;
  assert.throws(first.assertCurrent, refused, 'observed loss does not revive an issued capture');
  await f.prepareTemplates();
  const recovered = await captureCreateTeamDraft(f.profile, f.input, f.header, () => {}, true,
    undefined, undefined, f.captureTemplates());
  assert.equal(recovered.draftDigest, first.draftDigest);
  assert.equal(recovered.selections[0]!.selection.profile.profileId, profileId);
  assert.equal(JSON.stringify(f.rows()), before);
  assert.equal(f.counts().nativeRuns, 0);
  assert.equal(f.counts().registryEffects, 0);
});

test('a source selected before the first KDF refuses rollback to a different actual retained default', options, async t => {
  const f = await fixture(t, 'claude', true);
  const indexPath = join(f.root, 'runtime-sources', 'index.json');
  const first = await f.sources!.publish('TEST-source-first');
  const previous = readFileSync(indexPath);
  const second = await f.sources!.publish('TEST-source-second');
  const current = readFileSync(indexPath);
  assert.notEqual(first.selection.revision, second.selection.revision);
  const boundary = cryptoBoundary(t);
  const pending = boundary.track(f.coordinator.prepare('start', f.input));
  await Promise.race([boundary.entered, pending.then(() => assert.fail('TEST preparation ended before crypto'))]);
  try {
    writeFileSync(indexPath, previous, { mode: 0o600 });
    boundary.finish();
    await assert.rejects(pending, refused);
  } finally { writeFileSync(indexPath, current, { mode: 0o600 }); }
  assert.equal(boundary.count(), 1);
  assert.deepEqual(f.rows(), []);
  assert.equal(f.counts().nativeRuns, 0);
  assert.equal(f.counts().registryEffects, 0);
  for (const buffer of boundary.buffers) assert.ok(buffer.every(byte => byte === 0));
});

test('Create owns actual selected sources before the existing preparation owner defers its callback', options, async t => {
  const f = await fixture(t, 'claude', true), sources = f.sources!.index;
  const first = await f.sources!.publish('TEST-selected-before-callback');
  const captured: unknown[] = [];
  const capture = sources.captureRecipeSelection.bind(sources), publish = sources.publish.bind(sources);
  t.mock.method(sources, 'captureRecipeSelection', (input: Parameters<typeof capture>[0]) => {
    const original = capture(input);
    captured.push(original.reference);
    return original;
  });
  let boundary: ReturnType<typeof cryptoBoundary> | undefined;
  let pending: ReturnType<typeof f.coordinator.prepare> | undefined;
  t.mock.method(sources, 'publish', (raw: unknown, admit: Parameters<typeof publish>[1]) => publish(raw, profile => {
    admit(profile);
    // Publication has finished its actual material work; the original atomic commit follows this callback.
    assert.equal(pending, undefined);
    boundary = cryptoBoundary(t);
    pending = boundary.track(f.coordinator.prepare('start', f.input));
    assert.equal(captured.length, 2, 'both actual source slots precede the preparation owner microtask');
  }));
  const second = await f.sources!.publish('TEST-published-during-admission');
  assert.notEqual(second.selection.revision, first.selection.revision);
  assert.deepEqual(captured, Array.from({ length: 2 }, () => ({
    sourceId: first.selection.sourceId, revision: first.selection.revision,
  })));
  assert.ok(pending && boundary);
  await assert.rejects(pending, refused);
  assert.equal(boundary.count(), 0, 'the captured source loss is refused before new material work');
  assert.deepEqual(f.rows(), []);
  assert.equal(f.counts().nativeRuns, 0);
  assert.equal(f.counts().registryEffects, 0);
});

test('Create refuses a raw template replacement before the registered preparation callback runs', options, async t => {
  const f = await fixture(t), boundary = cryptoBoundary(t), before = f.counts();
  const pending = boundary.track(f.coordinator.prepare('start', f.input));
  f.template.environment.TEST_PRIVATE_KEY = 'TEST-new-private-key';
  await assert.rejects(pending, refused);
  assert.equal(boundary.count(), 0);
  assert.equal(f.counts().headerReads, before.headerReads);
  assert.equal(f.counts().writes, before.writes);
  assert.deepEqual(f.rows(), []);
  assert.equal(f.counts().nativeRuns, 0);
  assert.equal(f.counts().registryEffects, 0);
});

test('pending Create cancellation refuses a changed draft and settles the same original without Header access', options, async t => {
  const f = await fixture(t), boundary = cryptoBoundary(t);
  const pending = boundary.track(f.coordinator.prepare('start', f.input));
  await Promise.race([boundary.entered, pending.then(() => assert.fail('TEST preparation ended before crypto'))]);
  const changed = structuredClone(f.input);
  changed.draft.savedSettings.prompt = 'TEST another draft';
  await assert.rejects(f.coordinator.prepare('cancel', changed), { code: 'conflict' });
  const reads = f.counts().headerReads;
  writeFileSync(join(f.root, '.host-fingerprint-identity.json'), '{TEST broken header', { mode: 0o600 });
  const cancelled = await f.coordinator.prepare('cancel', f.input);
  assert.equal(cancelled.ready, false);
  assert.equal(cancelled.probes[0]!.phase, 'cancelled');
  assert.equal(f.counts().headerReads, reads);
  assert.equal(boundary.count(), 1);
  assert.deepEqual(f.rows(), []);
  assert.ok(boundary.buffers[0]!.some(byte => byte !== 0), 'in-flight crypto retains its raw input until callback');
  boundary.finish();
  await assert.rejects(pending);
  assert.equal(f.counts().nativeRuns, 0);
  assert.equal(f.counts().writes, 2);
  for (const buffer of boundary.buffers) assert.ok(buffer.every(byte => byte === 0));
});

test('the first Create cutoff survives identical retries with a shorter remaining budget', options, async t => {
  const baseline = await fixture(t, 'opencode'), f = await fixture(t, 'opencode');
  const baselineOrigin = await baseline.origin(90000), originalOrigin = await f.origin(90000);
  const admittedAt = Date.now();
  let now = admittedAt;
  t.mock.method(Date, 'now', () => now);
  let entered = Promise.withResolvers<void>();
  const originalScrypt = crypto.scrypt;
  let cryptoCalls = 0;
  t.mock.method(crypto, 'scrypt', (...args: Parameters<typeof crypto.scrypt>) => {
    cryptoCalls++; entered.resolve(); return originalScrypt(...args);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  await baseline.coordinator.prepare('start', baseline.input, baselineOrigin);
  const singlePreparationCalls = cryptoCalls;
  assert.ok(singlePreparationCalls > 0, 'the baseline exercises protected material preparation');
  await baseline.coordinator.prepare('cancel', baseline.input);
  cryptoCalls = 0;
  entered = Promise.withResolvers<void>();
  const first = f.coordinator.prepare('start', f.input, originalOrigin);
  void first.catch(() => {});
  await Promise.race([entered.promise, first.then(() => assert.fail('TEST expected crypto preparation'))]);
  const second = f.coordinator.prepare('start', f.input, { ...originalOrigin, remainingMs: 40000 });
  void second.catch(() => {});
  now = admittedAt + 60000;
  const [left, right] = await Promise.all([first, second]);
  assert.deepEqual(left, right);
  assert.equal(f.rows().length, 1);
  assert.equal(f.rows()[0]!.localModelReadinessPreparation?.expiresAt, admittedAt + 90000);
  assert.equal(f.rows()[0]!.readinessScope?.cutoff, admittedAt + 90000);
  assert.equal(f.counts().nativeRuns, 1);
  assert.equal(cryptoCalls, singlePreparationCalls, 'an identical concurrent retry adds no material derivations');
  assert.equal(f.counts().writes, 1);
  await f.coordinator.prepare('cancel', f.input);
  assert.equal(f.counts().nativeRuns, 1);
});

test('an original cutoff expiring during KDF prevents further preparation and any owner claim', options, async t => {
  const f = await fixture(t, 'opencode'), originalOrigin = await f.origin(90000);
  const boundary = cryptoBoundary(t), admittedAt = Date.now();
  let now = admittedAt;
  t.mock.method(Date, 'now', () => now);
  const pending = boundary.track(f.coordinator.prepare('start', f.input, originalOrigin));
  await Promise.race([boundary.entered, pending.then(() => assert.fail('TEST expected crypto preparation'))]);
  now = admittedAt + 90001;
  boundary.finish();
  await assert.rejects(pending, refused);
  assert.equal(boundary.count(), 1);
  assert.deepEqual(f.rows(), []);
  assert.equal(f.counts().nativeRuns, 0);
  assert.equal(f.counts().writes, 0);
});

test('Create READ validates a running original without joining the START pending result', options, async t => {
  const f = await fixture(t);
  const started = await f.coordinator.prepare('start', f.input);
  assert.equal(started.probes[0]!.phase, 'running');
  const read = await f.coordinator.prepare('read', f.input);
  assert.equal(read.probes[0]!.commandId, started.probes[0]!.commandId);
  assert.equal(read.probes[0]!.phase, 'running');
  assert.equal(f.counts().nativeRuns, 1);
  assert.equal(f.counts().writes, 1);
  await f.settle();
  const completed = await f.coordinator.prepare('read', f.input);
  assert.equal(completed.ready, true);
  const after = JSON.stringify(f.rows());
  assert.equal((await f.coordinator.prepare('start', f.input)).ready, true);
  assert.equal(JSON.stringify(f.rows()), after);
  assert.equal(f.counts().nativeRuns, 1);
});

test('a Create READ of the same draft reuses its START capture instead of a new Header and KDF pass', options, async t => {
  const f = await fixture(t);
  await f.coordinator.prepare('start', f.input);
  const reads = f.counts().headerReads;
  const first = await f.coordinator.prepare('read', f.input);
  const second = await f.coordinator.prepare('read', f.input);
  assert.equal(f.counts().headerReads, reads, 'unchanged draft needs no new Header capture');
  assert.equal(second.draftDigest, first.draftDigest);
  assert.equal(second.probes[0]!.commandId, first.probes[0]!.commandId);
  // The next model group advances through its own START of the same preparation.
  await f.coordinator.prepare('start', f.input);
  assert.equal(f.counts().headerReads, reads, 'a repeated START reuses the same capture');
  await f.settle();
});

test('a Create READ of a changed draft is refused and never served from the START capture', options, async t => {
  const f = await fixture(t);
  await f.coordinator.prepare('start', f.input);
  const changed = structuredClone(f.input);
  changed.draft.savedSettings.prompt = 'TEST another draft';
  await assert.rejects(f.coordinator.prepare('read', changed), { code: 'conflict' });
  await f.settle();
});

test('Create cancellation drops the runnable capture and the next READ observes only original terminal receipts', options, async t => {
  const f = await fixture(t);
  await f.coordinator.prepare('start', f.input);
  await f.coordinator.prepare('cancel', f.input);
  const reads = f.counts().headerReads;
  const read = await f.coordinator.prepare('read', f.input);
  assert.equal(read.ready, false);
  assert.equal(read.probes[0]!.phase, 'cancelled');
  assert.equal(f.counts().headerReads, reads, 'terminal observation must not prepare a new target');
});

function coldCancellation(f: Awaited<ReturnType<typeof fixture>>) {
  const store = new FileManagementCommandStore(f.root);
  const probes = new ModelProbeOwner({ store, fence: new ManagementResourceFence(store.list()),
    assertWriter: f.assertCurrent, select: () => assert.fail('TEST cold read must not select a target'),
    prepare: () => assert.fail('TEST cold read must not prepare native work') });
  const coordinator = new CreateTeamLaunchCoordinator({
    profile: f.profile, assertCurrent: f.assertCurrent,
    management: { ...f.management, probes },
    captureTemplates: () => assert.fail('TEST cold cancellation must not capture templates'),
    initializeSources: async () => assert.fail('TEST cold cancellation must not initialize sources'),
    registry: { lookup: () => null, create: () => assert.fail('TEST no Team allocation') },
    runtime: { executeLaunch: () => assert.fail('TEST no Runtime allocation'),
      readLaunchAdmission: () => assert.fail('TEST no Runtime admission') },
    team: () => undefined,
  });
  return { store, probes, coordinator };
}

test('lost unstarted cancellation acknowledgement remains terminal after a cold restart without Header access', options, async t => {
  const f = await fixture(t), before = f.counts();
  const cancelled = await f.coordinator.prepare('cancel', f.input);
  assert.deepEqual(cancelled.probes.map(row => row.phase), ['cancelled', 'cancelled']);
  writeFileSync(join(f.root, '.host-fingerprint-identity.json'), '{TEST unavailable header', { mode: 0o600 });
  const cold = coldCancellation(f); t.after(() => cold.probes.close());
  const observed = await cold.coordinator.prepare('read', f.input);
  assert.deepEqual(observed, cancelled);
  const changed = structuredClone(f.input); changed.draft.savedSettings.prompt = 'TEST foreign draft';
  await assert.rejects(cold.coordinator.prepare('read', changed), refused);
  await assert.rejects(cold.coordinator.prepare('cancel', changed), refused);
  await assert.rejects(cold.coordinator.prepare('start', f.input));
  assert.equal(f.counts().headerReads, before.headerReads);
  assert.equal(f.counts().nativeRuns, 0);
  assert.equal(f.counts().registryEffects, 0);
  assert.deepEqual(f.rows(), []);
});

test('partial cancellation publication retains absence as unknown until the original cancellation is retried', options, async t => {
  const f = await fixture(t), write = f.store.writeCancellation.bind(f.store);
  let writes = 0;
  t.mock.method(f.store, 'writeCancellation', (row: Parameters<typeof write>[0]) => {
    if (++writes === 2) throw new Error('TEST second cancellation publication failed');
    return write(row);
  });
  await assert.rejects(f.coordinator.prepare('cancel', f.input), /second cancellation publication failed/);
  writeFileSync(join(f.root, '.host-fingerprint-identity.json'), '{TEST unavailable header', { mode: 0o600 });
  const cold = coldCancellation(f); t.after(() => cold.probes.close());
  const observed = await cold.coordinator.prepare('read', f.input);
  assert.deepEqual(observed.probes.map(row => row.phase), ['cancelled', 'not-started']);
  const resumed = await cold.coordinator.prepare('cancel', f.input);
  assert.deepEqual(resumed.probes.map(row => row.phase), ['cancelled', 'cancelled']);
  assert.deepEqual(await cold.coordinator.prepare('read', f.input), resumed);
  assert.equal(f.counts().nativeRuns, 0);
  assert.equal(f.counts().registryEffects, 0);
});

test('a changed full original during readonly target preparation cannot be overwritten or submitted', options, async t => {
  const f = await fixture(t);
  await f.coordinator.prepare('start', f.input); await f.settle();
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  f.afterTarget(async () => { entered.resolve(); await release.promise; });
  const pending = f.coordinator.submit('TEST-no-Team-write', f.input);
  void pending.catch(() => {});
  try {
    await Promise.race([entered.promise, pending.then(() => assert.fail('TEST expected target await'))]);
    const original = f.rows()[0]!;
    f.store.write({ ...original, expiresAt: original.expiresAt + 1 });
    const foreign = JSON.stringify(f.rows()), writes = f.counts().writes;
    release.resolve();
    await assert.rejects(pending, refused);
    assert.equal(JSON.stringify(f.rows()), foreign);
    assert.equal(f.counts().writes, writes);
    assert.equal(f.counts().nativeRuns, 1);
    assert.equal(f.counts().registryEffects, 0);
  } finally { release.resolve(); await Promise.allSettled([pending]); f.afterTarget(undefined); }
});

async function seedLegacy(f: Awaited<ReturnType<typeof fixture>>, useSource = false) {
  if (f.template.provider !== 'opencode') assert.fail('TEST legacy fixture requires OpenCode');
  // Preserve deliberately noncanonical insertion order from an actual historical raw profile.
  const { environment, ...rest } = f.template;
  f.profile.runtime!.providerTemplates = [{ environment, ...rest }];
  const captured = await captureCreateTeamDraft(f.profile, f.input, f.header, f.assertCurrent,
    true, undefined, undefined, f.captureTemplates());
  const selected = captured.selections.find(row => row.memberName === 'team-lead');
  assert.ok(selected);
  const recipe = selected.recipe;
  const mechanism = teamModelProbeMechanism(recipe);
  const hashInput = mechanism.timeoutMs > 30000
    ? { profile: recipe, startupPolicy: 'opencode-v2-probe-budget-v1' } : recipe;
  const rawHash = createHash('sha256').update(JSON.stringify(hashInput)).digest('hex');
  assert.notEqual(rawHash, digest(hashInput), 'historical runtimeDigest is not sorted team.digest');
  const key = 'team-probe-' + rawHash;
  const profile: ProviderManagementProfile = { ...mechanism, profileId: key, configRevision: key };
  if (profile.provider !== 'opencode') assert.fail('TEST legacy mechanism must remain OpenCode');
  const coordinates = captureOpenCodeManagementCoordinates(profile);
  const target: ManagementTarget = {
    profileId: key, configRevision: key, resourceId: coordinates.resourceId,
    selectionDigest: managementDigest({ profile, directories: coordinates.directories }),
  };
  const commandId = effectId('creation-probe', digest(f.profile.owner), f.input.preparationId, 'team-lead');
  const seedDraftDigest = digest({ owner: f.profile.owner, principalId: f.profile.principalId,
    draft: f.input.draft, templates: f.profile.runtime!.providerTemplates });
  const history: ReturnType<FileRuntimeSourceIndex['read']> | undefined =
    useSource ? f.sources!.historicalStore.read() : undefined;
  const pointer = history?.current.find(row => row.sourceId === f.sources!.grant.targetId);
  const source = history?.records.find(row => row.revision === pointer?.revision);
  if (useSource) {
    assert.ok(source);
    assert.deepEqual(source.candidate.executable, recipe.executable);
    assert.equal(source.grant.projectPath, recipe.cwd);
  }
  // Only reconstruct the historical reference from the actual stored namespace; no material grant.
  const sourceReferences = source ? captured.selections.map(({ memberName }) => ({
    sourceId: source.grant.targetId, revision: source.revision,
    memberId: memberName === 'team-lead' ? 'lead' : effectId('creation-preflight-member', memberName),
  })) : [];
  const draftDigest = sourceReferences.length ? digest({ seedDraftDigest, sourceReferences }) : seedDraftDigest;
  const selection = { ...selected.selection, profile };
  const context = digest({ draftDigest, preparationId: f.input.preparationId, selection });
  const request: ModelProbeInput = { commandId, profileId: key, configRevision: key,
    providerId: selection.providerId, modelId: selection.model, context,
    ...(selection.effort === undefined ? {} : { effort: selection.effort }),
    ...(selection.context === undefined ? {} : { modelContext: selection.context }),
  };
  f.admit(profile);
  f.seedLegacyTarget(target);
  try {
    // Actual old owner/receipt shape with a controlled native adapter; no vendor or Runtime qualification.
    f.probes.startPrepared(request, () => true, undefined, {
      schemaVersion: 1, kind: 'create', actionDigest: runtimeDigest({ preparationId: f.input.preparationId, draftDigest }),
      selectionDigest: runtimeDigest(f.input), sourceRevision: draftDigest, rosterRevision: runtimeDigest(f.input.draft),
      mechanismDigest: modelReadinessMechanismDigest(profile), workspace: profile.cwd,
      cutoff: Date.now() + 90000, destinationKeys: (f.input.draft.members[0]!.memberSettings.model === undefined
        ? ['team-lead', 'worker'] : ['team-lead']).map(runtimeDigest),
    });
    await f.settle();
  } finally { f.seedLegacyTarget(undefined); }
  const original = f.rows().find(row => row.commandId === commandId)!;
  assert.equal(original.phase, 'completed'); assert.equal(original.ok, true);
  assert.equal(original.selectionFingerprintKdf, undefined);
  assert.equal(original.preparationContext, undefined);
  if (!useSource) {
    const observed = captureLegacyCreateTeamProbeIdentity(f.profile, f.input, 'team-lead', () => {},
      original, () => f.store.read(commandId));
    assert.equal(observed.profileId, key);
  } else assert.equal(sourceReferences.length, 2, 'both historical references retain the actual stored source');
  return { original, draftDigest, key };
}

test('exact historical Create proof remains readable and cancellable but cannot replay weak material', options, async t => {
  const f = await fixture(t, 'opencode');
  const { original, draftDigest } = await seedLegacy(f);
  const before = JSON.stringify(f.rows()), reads = f.counts().headerReads, writes = f.counts().writes;
  const configPath = join(f.template.cwd, 'opencode.json'), config = readFileSync(configPath, 'utf8');
  f.initialize(async () => { assert.fail('TEST retained original must not initialize fresh templates'); });
  writeFileSync(join(f.root, '.host-fingerprint-identity.json'), '{TEST unavailable header', { mode: 0o600 });
  t.mock.method(crypto, 'scrypt', () => assert.fail('TEST readonly historical Create cannot derive a new identity'));
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const read = await f.coordinator.prepare('read', f.input);
  assert.equal(read.ready, true);
  assert.equal(read.draftDigest, draftDigest);
  assert.equal(read.probes[0]!.commandId, original.commandId);
  await assert.rejects(f.coordinator.prepare('start', f.input), held);
  assert.equal(readFileSync(configPath, 'utf8'), config);
  assert.equal(JSON.stringify(f.rows()), before);
  assert.equal(f.counts().writes, writes);
  assert.equal(f.counts().headerReads, reads);
  assert.equal(f.counts().nativeRuns, 1);
  const cancelled = await f.coordinator.prepare('cancel', f.input);
  assert.equal(cancelled.ready, false);
  assert.equal(JSON.stringify(f.rows()), before, 'independent cancellation preserves the original probe');
  assert.equal(f.counts().headerReads, reads);
  assert.equal(f.counts().nativeRuns, 1);
});

test('historical source-associated Create exposes only original read and cleanup when material is unavailable', options, async t => {
  const f = await fixture(t, 'opencode', true);
  const { grant, seed, historicalStore } = f.sources!;
  const profile = f.profile.management!.find(row => row.profileId === grant.profileId)!;
  const selectionDigest = runtimeDigest({ grant, seed: profile });
  let previousRevision = selectionDigest;
  // Reconstruct actual version-one history. A current owner may read these original receipts,
  // but it cannot create an OpenCode publication through an unmarked legacy grant.
  const seedHistoricalSource = (commandId: string, captured = false) => {
    const executable = captured ? seed : { ...seed, path: join(f.root, commandId) };
    if (!captured) writeFileSync(executable.path, readFileSync(seed.path), { mode: 0o700 });
    const input = { grant, commandId, expectedRevision: previousRevision,
      candidate: { sourceKind: 'app-managed' as const, executable } };
    const original = { previousRevision, commandId, grant, candidate: input.candidate };
    const record = { ...original, revision: runtimeDigest(original) };
    f.store.write({ schemaVersion: 1, kind: 'runtime.source', phase: 'published', commandId,
      profileId: grant.profileId, configRevision: grant.configRevision, providerId: grant.runtimeId,
      fingerprint: runtimeDigest(input), selectionDigest, resourceId: grant.targetId,
      resourceHeld: false, sourceId: grant.targetId, revision: record.revision,
      expectedRevision: previousRevision, publicationJson: JSON.stringify(input) });
    historicalStore.publish(record, selectionDigest);
    previousRevision = record.revision;
    return executable;
  };
  const first = seedHistoricalSource('TEST-legacy-selected-source', true);
  assert.equal(historicalStore.read().current[0]!.revision, previousRevision);
  const { original, draftDigest } = await seedLegacy(f, true);
  seedHistoricalSource('TEST-later-selected-source');
  assert.equal(historicalStore.read().current[0]!.revision, previousRevision);
  await assert.rejects(f.sources!.index.current({ grant }), held);
  await f.sources!.index.close();
  rmSync(first.path);
  writeFileSync(join(f.root, '.host-fingerprint-identity.json'), '{TEST unavailable original header', { mode: 0o600 });
  const before = JSON.stringify(f.rows()), originals = JSON.stringify([...f.store.list()]), counts = f.counts();
  f.initialize(async () => assert.fail('TEST historical observation cannot initialize sources'));
  t.mock.method(crypto, 'scrypt', () => assert.fail('TEST historical observation cannot derive material'));
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const read = await f.coordinator.prepare('read', f.input);
  assert.equal(read.ready, true);
  assert.equal(read.draftDigest, draftDigest);
  assert.ok(read.probes.every(row => row.commandId === original.commandId && row.phase === 'completed'));
  const changed = structuredClone(f.input);
  changed.draft.savedSettings.prompt = 'TEST foreign stored scope';
  await assert.rejects(f.coordinator.prepare('read', changed), refused);
  await assert.rejects(f.coordinator.prepare('cancel', changed), refused);
  await assert.rejects(f.coordinator.prepare('start', f.input), refused);
  await assert.rejects(f.coordinator.submit('TEST-unavailable-original-submit', f.input), refused);
  const cancelled = await f.coordinator.prepare('cancel', f.input);
  assert.equal(cancelled.ready, false);
  assert.equal(cancelled.probes[0]!.commandId, original.commandId);
  assert.equal(JSON.stringify(f.rows()), before);
  assert.equal(JSON.stringify([...f.store.list()]), originals, 'read and cleanup preserve every source and probe original');
  assert.equal(f.counts().headerReads, counts.headerReads);
  assert.equal(f.counts().writes, counts.writes + 1);
  assert.equal(f.counts().nativeRuns, counts.nativeRuns);
  assert.equal(f.counts().registryEffects, 0);
});

test('historical Create observation checks the full saved scope and brackets its original owner snapshot', options, async t => {
  const f = await fixture(t, 'opencode'), { original } = await seedLegacy(f);
  const counts = f.counts();
  t.mock.method(crypto, 'scrypt', () => assert.fail('TEST stored observation cannot derive material'));
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  for (const scope of [
    { ...original.readinessScope!, actionDigest: 'a'.repeat(64) },
    { ...original.readinessScope!, selectionDigest: 'b'.repeat(64) },
    { ...original.readinessScope!, rosterRevision: 'c'.repeat(64) },
    { ...original.readinessScope!, destinationKeys: [runtimeDigest('team-lead'), runtimeDigest('TEST-foreign-member')] },
  ]) {
    f.store.write({ ...original, readinessScope: scope });
    await assert.rejects(f.coordinator.prepare('read', f.input), refused);
    f.store.write(original);
  }
  const read = f.probes.readContextual.bind(f.probes);
  t.mock.method(f.probes, 'readContextual', (commandId: string, context: string) => {
    const snapshot = read(commandId, context);
    if (commandId === original.commandId) f.store.write({ ...original, expiresAt: original.expiresAt - 1 });
    return snapshot;
  });
  await assert.rejects(f.coordinator.prepare('read', f.input), { reason: 'creation-original-changed' });
  f.store.write(original);
  assert.equal(f.counts().headerReads, counts.headerReads);
  assert.equal(f.counts().nativeRuns, counts.nativeRuns);
  assert.equal(f.counts().registryEffects, 0);
});

test('a partially completed protected Create continues the next group with the same original source locator', options, async t => {
  const f = await fixture(t, 'opencode');
  f.input.draft.members[0]!.memberSettings.model = 'test-provider/TEST-second';
  const first = await f.coordinator.prepare('start', f.input);
  assert.equal(first.probes[0]!.phase, 'running');
  assert.equal(first.probes[1]!.phase, 'not-started');
  await f.settle();
  const original = f.rows().find(row => row.commandId === first.probes[0]!.commandId);
  assert.ok(original?.phase === 'completed' && original.ok);
  assert.deepEqual(original.selectionFingerprintKdf, f.header.value.fingerprintKdf);
  const draftDigest = first.draftDigest, oldBytes = JSON.stringify(original);
  const next = await f.coordinator.prepare('start', f.input);
  assert.equal(next.draftDigest, draftDigest);
  assert.equal(next.probes[0]!.phase, 'completed');
  assert.equal(next.probes[1]!.phase, 'running');
  assert.notEqual(next.probes[0]!.commandId, next.probes[1]!.commandId);
  const retained = f.rows().find(row => row.commandId === original.commandId)!;
  const fresh = f.rows().find(row => row.commandId === next.probes[1]!.commandId)!;
  assert.equal(JSON.stringify(retained), oldBytes);
  assert.deepEqual(fresh.selectionFingerprintKdf, f.header.value.fingerprintKdf);
  assert.match(fresh.profileId, /^team-probe-v2-[a-f0-9]{32}-[a-f0-9]{64}$/u);
  assert.equal(fresh.readinessScope?.sourceRevision, original.readinessScope?.sourceRevision);
  assert.equal(fresh.readinessScope?.sourceRevision, draftDigest);
  assert.ok(fresh.preparationContext);
  assert.equal(f.counts().nativeRuns, 2, 'the completed first group never repeats its native effect');
  assert.equal(f.counts().registryEffects, 0);
  await f.settle();
  assert.equal((await f.coordinator.prepare('read', f.input)).ready, true);
  const all = JSON.stringify(f.rows());
  assert.equal((await f.coordinator.prepare('start', f.input)).ready, true);
  assert.equal(JSON.stringify(f.rows()), all);
  assert.equal(f.counts().nativeRuns, 2);
});

test('a partially completed weak Create cannot authorize a new group or change its original bytes', options, async t => {
  const f = await fixture(t, 'opencode');
  f.input.draft.members[0]!.memberSettings.model = 'test-provider/TEST-second';
  const { original, draftDigest } = await seedLegacy(f);
  const before = JSON.stringify(f.rows()), counts = f.counts();
  const configPath = join(f.template.cwd, 'opencode.json'), config = readFileSync(configPath, 'utf8');
  const read = await f.coordinator.prepare('read', f.input);
  assert.equal(f.counts().headerReads, counts.headerReads);
  assert.equal(read.probes[0]!.commandId, original.commandId);
  assert.equal(read.draftDigest, draftDigest);
  assert.equal(read.probes[0]!.phase, 'completed');
  assert.equal(read.probes[1]!.phase, 'not-started');
  assert.equal(read.ready, false);
  await assert.rejects(f.coordinator.prepare('start', f.input), held);
  assert.equal(JSON.stringify(f.rows()), before);
  assert.equal(readFileSync(configPath, 'utf8'), config);
  assert.equal(f.counts().writes, counts.writes);
  assert.equal(f.counts().nativeRuns, counts.nativeRuns);
  assert.equal(f.counts().registryEffects, 0);
  const reads = f.counts().headerReads;
  const cancelled = await f.coordinator.prepare('cancel', f.input);
  assert.equal(cancelled.ready, false);
  assert.equal(cancelled.probes[0]!.commandId, original.commandId);
  assert.equal(JSON.stringify(f.rows()), before);
  assert.equal(f.counts().headerReads, reads);
  assert.equal(f.counts().nativeRuns, counts.nativeRuns);
  assert.equal(f.counts().registryEffects, 0);
});

test('Create cancellation owns pending template initialization before any new Header or KDF capture', options, async t => {
  const f = await fixture(t), entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  f.initialize(async () => { entered.resolve(); await release.promise; });
  const before = f.counts(), boundary = cryptoBoundary(t);
  const pending = boundary.track(f.coordinator.prepare('start', f.input));
  try {
    await Promise.race([entered.promise, pending.then(() => assert.fail('TEST expected original initialization wait'))]);
    const changed = structuredClone(f.input);
    changed.draft.savedSettings.prompt = 'TEST another initialization owner';
    await assert.rejects(f.coordinator.prepare('cancel', changed), { code: 'conflict' });
    const cancelled = await f.coordinator.prepare('cancel', f.input);
    assert.equal(cancelled.probes[0]!.phase, 'cancelled');
    assert.equal(f.counts().headerReads, before.headerReads);
    assert.equal(boundary.count(), 0);
    release.resolve();
    await assert.rejects(pending, refused);
    assert.equal(boundary.count(), 0);
    assert.deepEqual(f.rows(), []);
    assert.equal(f.counts().writes, before.writes + 2);
    assert.equal(f.counts().nativeRuns, before.nativeRuns);
  } finally {
    release.resolve();
    await Promise.allSettled([pending]);
  }
});

test('Create validates its actual template selection before Header capture or the prepared getter', options, async t => {
  const f = await fixture(t), before = f.counts();
  let captures = 0, headers = 0;
  const capture = () => captureCreateTeamDraft(f.profile, f.input, () => { headers++; return f.header; }, () => {}, true,
    undefined, undefined, () => { captures++; throw new Error('TEST malformed selection cannot capture templates'); });
  f.profile.runtime!.providerTemplates!.push(structuredClone(f.template));
  await assert.rejects(capture(), { reason: 'runtime-template-ambiguous' });
  assert.equal(captures, 0);
  assert.equal(headers, 0);
  f.profile.runtime!.providerTemplates = [];
  await assert.rejects(capture(), { reason: 'creation-provider-unconfigured' });
  assert.equal(captures, 0);
  assert.equal(headers, 0);
  assert.deepEqual(f.rows(), []);
  assert.equal(f.counts().writes, before.writes);
  assert.equal(f.counts().nativeRuns, before.nativeRuns);
});

test('Create cannot transfer real templates between distinct actual Header observations with equal descriptors', options, async t => {
  const f = await fixture(t), boundary = cryptoBoundary(t), before = f.counts();
  const other = new FileHostFingerprintIdentity(f.root,
    { ownerId: f.profile.owner.ownerId, profileId: f.profile.owner.profileId }, f.assertCurrent).readExisting();
  assert.ok(other);
  assert.deepEqual(other.value.fingerprintKdf, f.header.value.fingerprintKdf);
  assert.notEqual(other.value, f.header.value);
  await assert.rejects(captureCreateTeamDraft(f.profile, f.input, other, f.assertCurrent,
    true, undefined, undefined, f.captureTemplates()), { reason: 'runtime-template-original' });
  assert.equal(boundary.count(), 0);
  assert.equal(f.counts().writes, before.writes);
  assert.equal(f.counts().nativeRuns, before.nativeRuns);
  assert.equal(f.counts().registryEffects, before.registryEffects);
});

test('one Create draft check observes its material on both bracket sides, not once per nested recipe check', options, async t => {
  const f = await fixture(t, 'claude', true);
  await f.sources!.publish('TEST-check-cost');
  let calls = 0, failAt = 0;
  const guard = () => { calls++; if (calls === failAt) throw new TeamLaunchError('hold', 'model-identity-original'); };
  const captured = await captureCreateTeamDraft(f.profile, f.input, f.header, guard, true,
    f.sources!.index, undefined, f.captureTemplates());
  // Guard calls count every nested stable check. The quadratic form needed 3058 per prepare and 167
  // per check here, because each nested recipe proof re-read the whole material again; adjacent
  // duplicate checks in the probe proof brought one prepare from 772 down to 492, and one check
  // bracket per guard call (each nested draft check skipped until its closing check) to 222.
  assert.ok(calls <= 260, `prepare ran ${calls} guard checks`);
  calls = 0;
  captured.assertCurrent();
  const check = calls;
  assert.ok(check <= 4, `one check ran ${check} guard checks`);
  calls = 0;
  captured.assertCurrent();
  assert.equal(calls, check, 'a later check observes again; nothing is shared across calls');
  // The closing side of the bracket runs after all nested work, so a loss there still refuses.
  calls = 0;
  failAt = check;
  assert.throws(() => captured.assertCurrent(), { code: 'hold', reason: 'model-identity-original' });
  failAt = 0;
  assert.throws(() => captured.assertCurrent(), 'a refused draft stays retired');
});

test('a draft change made inside one bracketed check and left in place refuses that same check', options, async t => {
  const f = await fixture(t, 'claude', true);
  await f.sources!.publish('TEST-bracket-change');
  let calls = 0, changeAt = 0, raw = structuredClone(f.input);
  const guard = () => {
    calls++;
    if (calls === changeAt) raw.draft.teamName = 'TEST-changed-inside-check';
  };
  const capture = async () => {
    raw = structuredClone(f.input);
    return captureCreateTeamDraft(f.profile, raw, f.header, guard, true,
      f.sources!.index, undefined, f.captureTemplates());
  };
  const probe = await capture();
  calls = 0;
  probe.assertCurrent();
  const check = calls;
  // Early, middle and last nested positions: the material was read before the change.
  for (const position of [2, Math.floor(check / 2), check - 1]) {
    const captured = await capture();
    calls = 0;
    changeAt = position;
    assert.throws(() => captured.assertCurrent(), (error: unknown) => error instanceof TeamLaunchError,
      `a change at guard check ${position} of ${check}`);
    changeAt = 0;
  }
});

test('repeated draft guards inside one Host check bracket run once per side and still refuse a loss', options, async t => {
  const f = await fixture(t, 'claude', true);
  await f.sources!.publish('TEST-host-bracket');
  let calls = 0, current = true;
  const guard = () => { calls++; if (!current) throw new TeamLaunchError('hold', 'model-identity-original'); };
  const captured = await captureCreateTeamDraft(f.profile, f.input, f.header, guard, true,
    f.sources!.index, undefined, f.captureTemplates());
  const launcher = captured.selections[0]!.launcherSource;
  // The shape of one Host process guard: the draft check and its launcher source, repeated.
  const composite = () => {
    for (let index = 0; index < 4; index++) {
      captured.assertCurrent();
      launcher.assertCurrent();
    }
  };
  calls = 0;
  composite();
  const unbracketed = calls;
  calls = 0;
  const resets = checkBracketResets();
  withCheckBracket(composite);
  const bracketed = calls;
  assert.ok(bracketed * 3 <= unbracketed, `${bracketed} guard checks in a bracket, ${unbracketed} without`);
  // The runtime source metadata and recipe read intervals surround Host-owned reads only
  // (verificationInterval('host-read')): they keep the bracket, so its repeats stay skipped.
  // Resetting at the recipe or metadata interval gives 4-6 resets here (the seed read interval is
  // pinned in runtime-source-fingerprints); on Windows it cost 8 metadata / 19 original checks.
  assert.ok(checkBracketResets() - resets <= 2, `${checkBracketResets() - resets} bracket resets`);
  assert.throws(() => withCheckBracket(() => {
    captured.assertCurrent();
    current = false;
    launcher.assertCurrent();
    captured.assertCurrent();
  }), { code: 'hold', reason: 'model-identity-original' });
});
