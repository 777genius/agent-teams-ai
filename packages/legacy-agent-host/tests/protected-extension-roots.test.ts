import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import crypto, { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, unlinkSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { ManagementFingerprintIdentity } from '../dist/composition/ManagementFingerprintIdentity.js';
import { ProviderManagementCoordinator } from '../dist/composition/ProviderManagementCoordinator.js';
import { NativeExtensionCoordinator } from '../dist/extensions/NativeExtensionCoordinator.js';
import { NativeExtensionProcess } from '../dist/extensions/NativeExtensionProcess.js';
import { ManagementCommandError } from '../dist/management/commandRecords.js';
import { managementDigest } from '../dist/management/identity.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { PreparedManagementTarget } from '../dist/management/PreparedManagementTarget.js';
import { claudeManagementProfileSchema } from '../dist/management/profile.js';
import { captureOriginalManagementRead, observeManagementNamespace, readLegacyManagementTarget } from '../dist/management/readLegacyManagementTarget.js';
import type { CaptureManagementCommandRead } from '../dist/management/readLegacyManagementTarget.js';
import { captureSkillRoots } from '../dist/skills/CapturedSkillRoots.js';
import { SkillCoordinator } from '../dist/skills/SkillCoordinator.js';
import { skillDigest } from '../dist/skills/skillPolicy.js';
import type { ManagementTarget, StoredManagementCommand } from '../dist/management/commandRecords.js';
import type { StoredExtensionCommand } from '../dist/extensions/extensionRecords.js';
import type { StoredSkillCommand } from '../dist/skills/skillRecords.js';

const held = (error: unknown) => error instanceof ManagementCommandError && error.code === 'held';

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-protected-extension-roots-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, 'home'), config = join(root, 'config'), cwd = join(root, 'project');
  for (const path of [home, config, cwd, join(config, 'skills')]) mkdirSync(path);
  const profile = claudeManagementProfileSchema.parse({
    provider: 'claude', profileId: 'TEST-profile', configRevision: 'TEST-revision',
    accountBinding: 'TEST-account', sdkRevision: '0.3.305', configNamespace: 'custom-directory',
    cwd, executable: { path: process.execPath, sha256: 'a'.repeat(64) }, timeoutMs: 1000,
    environment: { HOME: home, CLAUDE_CONFIG_DIR: config, PATH: root, TEST_KEY: 'TEST-private-key' },
  });
  const directories = [home, config, cwd].map(path => {
    const { dev, ino } = lstatSync(path);
    return [path, { dev, ino }] as const;
  });
  const coordinates = { resourceId: managementDigest({ account: profile.accountBinding, home, config }),
    directories };
  const store = new FileManagementCommandStore(root);
  let prepared: PreparedManagementTarget | undefined, current = true, effects = 0;
  let beforeRetained: ((original: ManagementTarget) => void) | undefined;
  const assertCurrent = () => { if (!current) throw new ManagementCommandError('held'); };
  const target = (profileId: string, configRevision: string, original?: ManagementTarget): ManagementTarget => {
    assertCurrent();
    assert.equal(profileId, profile.profileId);
    assert.equal(configRevision, profile.configRevision);
    if (original) beforeRetained?.(original);
    if (original && original.selectionFingerprintKdf === undefined) {
      return readLegacyManagementTarget(profile, coordinates, original, 'roots');
    }
    if (!prepared) throw new ManagementCommandError('held');
    prepared.assertMatches(profile);
    return prepared.target;
  };
  const open = () => {
    const cold = new FileManagementCommandStore(root), fence = new ManagementResourceFence(cold.list());
    const identity = new ManagementFingerprintIdentity(root,
      { ownerId: 'TEST-owner', profileId: 'TEST-host' }, assertCurrent, cold);
    const captureRead: CaptureManagementCommandRead = (input, original) => {
      if (original) beforeRetained?.(original);
      const namespace = observeManagementNamespace(profile, () => ({
        resourceId: coordinates.resourceId,
        directories: directories.map(([path]) => {
          const { dev, ino } = lstatSync(path);
          return [path, { dev, ino }];
        }),
      }), assertCurrent);
      return captureOriginalManagementRead({ input, ...(original ? { original } : {}), namespace,
        store: cold, identity, assertCurrent });
    };
    return {
      skills: new SkillCoordinator([profile], { store: cold, fence, assertCurrent, captureRead, managementTarget: target }),
      extensions: new NativeExtensionCoordinator([profile], {
        store: cold, fence, assertCurrent, captureRead, managementTarget: target,
        createProcess: () => {
          effects++;
          return { run: async () => ({ ok: true, settled: true }), close: async () => true };
        },
      }),
    };
  };
  const prepare = async () => {
    const identity = new FileHostFingerprintIdentity(root,
      { ownerId: 'TEST-owner', profileId: 'TEST-host' }, assertCurrent).createInitial(() => {});
    prepared = await PreparedManagementTarget.create(profile, coordinates,
      { ...identity.value.fingerprintKdf }, () => { assertCurrent(); identity.assertCurrent(); });
    return prepared;
  };
  const bytes = () => readdirSync(join(root, 'management-commands')).sort().map(name =>
    [name, readFileSync(join(root, 'management-commands', name), 'utf8')]);
  // Exact historical fixture formula. Fresh production captures must never choose this path.
  const legacyRoots = (selection: Record<string, string>, rootPath: string) =>
    createHash('sha256').update(JSON.stringify({ captured: { profile, selection }, roots: directories, rootPath })).digest('hex');
  const skillSelection = () => {
    const path = join(config, 'skills'), stat = lstatSync(path);
    const namespace = legacyRoots({ scope: 'user', rootKind: 'claude', panel: 'skills' }, path);
    return { profileId: profile.profileId, configRevision: profile.configRevision,
      scope: 'user' as const, rootKind: 'claude' as const,
      targetId: skillDigest({ namespace, originalDescendants: [[path, { dev: stat.dev, ino: stat.ino }]] }) };
  };
  const extensionSelection = () => {
    const roots = legacyRoots({ panel: 'plugins', scope: 'user' }, config);
    return { profileId: profile.profileId, configRevision: profile.configRevision,
      panel: 'plugins' as const, scope: 'user' as const,
      targetId: managementDigest({ roots, nativeFile: undefined, userPlugins: roots }) };
  };
  const legacyTarget = () => ({ profileId: profile.profileId, configRevision: profile.configRevision,
    resourceId: coordinates.resourceId, selectionDigest: managementDigest({ profile, roots: directories }) });
  const seedSkill = (trash = false) => {
    const selection = skillSelection(), commandId = trash ? 'TEST-old-trash' : 'TEST-old-skill';
    const command = trash
      ? { action: 'trash' as const, folderName: 'TEST-skill', expectedIdentity: 'd'.repeat(64) }
      : { action: 'upsert' as const, folderName: 'TEST-skill', files: [{ relativePath: 'SKILL.md', content: 'TEST skill' }] };
    const input = { ...selection, commandId, command };
    const row: StoredSkillCommand = {
      schemaVersion: 1, ...legacyTarget(), commandId, providerId: 'claude',
      selectionDigest: skillDigest({ native: legacyTarget().selectionDigest, skills: selection.targetId }),
      fingerprint: skillDigest(input), kind: 'skill.mutation', targetId: selection.targetId,
      intentDigest: skillDigest({ ...selection, command }), action: command.action,
      scope: selection.scope, rootKind: selection.rootKind, phase: 'held', resourceHeld: true,
      ...(trash ? { trash: { path: join(config, 'skills', 'TEST-already-removed'),
        dev: 1, ino: 2, parentDev: 3, parentIno: 4, token: 'e'.repeat(64) } } : {}),
    };
    store.write(row);
    return { input, selection, row };
  };
  const seedExtension = () => {
    const selection = extensionSelection();
    const command = { action: 'plugin.uninstall' as const, qualifiedName: 'TEST-plugin@TEST-market', scope: 'user' as const };
    const input = { ...selection, commandId: 'TEST-old-extension', command };
    const row: StoredExtensionCommand = {
      schemaVersion: 1, ...legacyTarget(), commandId: input.commandId, providerId: 'anthropic',
      fingerprint: managementDigest(input), kind: 'extension.mutation', targetId: selection.targetId,
      intentDigest: managementDigest({ targetId: selection.targetId, panel: selection.panel, scope: selection.scope, command }),
      action: command.action, scope: selection.scope, phase: 'held', resourceHeld: true,
    };
    store.write(row);
    return { input, selection, row };
  };
  return { root, profile, store, prepare, open, bytes, seedSkill, seedExtension, skillSelection,
    extensionSelection, legacyTarget, effects: () => effects,
    revoke: () => { current = false; },
    replaceDuringSelection: (callback: (original: ManagementTarget) => void) => { beforeRetained = callback; } };
}

async function coldProtectedFixture(t: TestContext) {
  const f = fixture(t),
    owners: ProviderManagementCoordinator[] = [];
  let material = 0,
    native = 0;
  const spawn = t.mock.method(childProcess, 'spawn', () => {
    native++;
    return assert.fail('TEST original projection cannot launch a native process');
  });
  syncBuiltinESMExports();
  t.after(() => {
    spawn.mock.restore();
    syncBuiltinESMExports();
  });
  const open = () => {
    const identity = new ManagementFingerprintIdentity(
      f.root,
      { ownerId: 'TEST-owner', profileId: 'TEST-host' },
      () => {},
      f.store
    );
    const owner = new ProviderManagementCoordinator([f.profile], () => {}, f.root, {
      captureFingerprintIdentity: () => {
        material++;
        return identity.capture();
      },
      originalFingerprintIdentity: identity,
    });
    owners.push(owner);
    return owner;
  };
  t.after(async () => {
    await Promise.allSettled(owners.map((owner) => owner.close()));
  });
  const fresh = open(),
    prepared = await fresh.prepareProfileTarget(f.profile, () => {});
  const forbidMaterial = () => {
    material = 0;
    const mock = t.mock.method(crypto, 'scrypt', () =>
      assert.fail('TEST original cannot derive current material')
    );
    syncBuiltinESMExports();
    t.after(() => {
      mock.mock.restore();
      syncBuiltinESMExports();
    });
  };
  const upsert = async () => {
    const {
      rootPath,
      projectRoot: _projectRoot,
      ...selection
    } = fresh.skills.capture({
      profileId: f.profile.profileId,
      configRevision: f.profile.configRevision,
      scope: 'user',
      rootKind: 'claude',
    });
    const command = {
      action: 'upsert' as const,
      folderName: 'TEST-cold-skill',
      files: [{ relativePath: 'SKILL.md', content: 'TEST cold original skill' }],
    };
    const input = {
      ...selection,
      commandId: 'TEST-cold-upsert',
      command,
      reviewPlanId: fresh.skills.preview({ ...selection, command }).planId,
    };
    const result = await fresh.skills.mutate(input);
    assert.equal(result.receipt.phase, 'completed');
    return { rootPath, selection, input, result };
  };
  return {
    ...f,
    fresh,
    prepared,
    open,
    forbidMaterial,
    upsert,
    counts: () => ({ material, native }),
  };
}

for (const phase of ['completed', 'held'] as const) {
  test(
    'a truly cold protected Skill ' + phase + ' original keeps its composite opaque',
    { timeout: 15000 },
    async (t) => {
      const f = await coldProtectedFixture(t),
        { rootPath, selection, input } = await f.upsert();
      const saved = f.store.read(input.commandId);
      assert.ok(saved?.kind === 'skill.mutation');
      f.store.write({ ...saved, phase, resourceHeld: phase !== 'completed' });
      assert.notEqual(saved.selectionDigest, f.prepared.target.selectionDigest);
      const bytes = f.bytes(),
        path = join(rootPath, input.command.folderName, 'SKILL.md'),
        body = readFileSync(path);
      if (phase === 'held') await assert.rejects(f.fresh.close(), { code: 'held' });
      else await f.fresh.close();
      const cold = f.open();
      f.forbidMaterial();
      const receipt = cold.skills.lookup({ ...selection, commandId: input.commandId });
      assert.equal(receipt?.phase, phase);
      assert.deepEqual((await cold.skills.mutate(input)).receipt, receipt);
      assert.deepEqual(
        cold.skills.pending({ ...selection, command: input.command }),
        phase === 'held' ? receipt : null
      );
      assert.equal(cold.skills.lookup({ ...selection, commandId: 'TEST-absent-skill' }), null);
      await assert.rejects(
        cold.skills.mutate({ ...input, commandId: 'TEST-no-fresh-skill-grant' })
      );
      assert.deepEqual(f.bytes(), bytes);
      assert.deepEqual(readFileSync(path), body);
      assert.deepEqual(f.counts(), { material: 0, native: 0 });
    }
  );
}

test(
  'a truly cold protected Extension original projects its saved intent without a new target',
  { timeout: 15000 },
  async (t) => {
    const f = await coldProtectedFixture(t);
    const selection = f.fresh.extensions.capture({
      profileId: f.profile.profileId,
      configRevision: f.profile.configRevision,
      panel: 'plugins',
      scope: 'user',
    });
    const command = {
      action: 'plugin.uninstall' as const,
      qualifiedName: 'TEST-plugin@TEST-market',
      scope: 'user' as const,
    };
    const input = { ...selection, commandId: 'TEST-cold-extension', command };
    const saved: StoredExtensionCommand = {
      schemaVersion: 1,
      ...f.prepared.target,
      commandId: input.commandId,
      providerId: 'anthropic',
      fingerprint: managementDigest(input),
      kind: 'extension.mutation',
      targetId: selection.targetId,
      intentDigest: managementDigest({
        targetId: selection.targetId,
        panel: selection.panel,
        scope: selection.scope,
        command,
      }),
      action: command.action,
      scope: selection.scope,
      phase: 'held',
      resourceHeld: true,
    };
    f.store.write(saved);
    const bytes = f.bytes();
    await assert.rejects(f.fresh.close(), { code: 'held' });
    const cold = f.open();
    f.forbidMaterial();
    const receipt = cold.extensions.mutations.lookup({ ...selection, commandId: input.commandId });
    assert.equal(receipt?.phase, 'held');
    assert.deepEqual(await cold.extensions.mutations.pending({ ...selection, command }), receipt);
    assert.deepEqual(await cold.extensions.mutations.execute(input), receipt);
    assert.equal(
      cold.extensions.mutations.lookup({ ...selection, commandId: 'TEST-absent-extension' }),
      null
    );
    await assert.rejects(
      cold.extensions.mutations.execute({ ...input, commandId: 'TEST-no-fresh-extension-grant' })
    );
    assert.deepEqual(f.bytes(), bytes);
    assert.deepEqual(f.counts(), { material: 0, native: 0 });
  }
);

for (const format of ['protected', 'markerless'] as const)
for (const relation of ['absent', 'present', 'token', 'nested-path', 'parent', 'root'] as const) {
  test(
    'cold ' + format + ' Skill trash completion retains the actual ' + relation + ' relation',
    { timeout: 15000 },
    async (t) => {
      const f = await coldProtectedFixture(t),
        { selection, input } = await f.upsert();
      const item = f.fresh.skills.read(selection).items[0];
      assert.ok(item);
      const command = {
        action: 'trash' as const,
        folderName: input.command.folderName,
        expectedIdentity: item.identity,
      };
      const staged = await f.fresh.skills.mutate({
        ...selection,
        commandId: 'TEST-cold-trash',
        command,
        reviewPlanId: f.fresh.skills.preview({ ...selection, command }).planId,
      });
      assert.ok(staged.nativeTrash);
      const saved = f.store.read('TEST-cold-trash');
      assert.ok(saved?.kind === 'skill.mutation' && saved.trash);
      if (format === 'markerless') {
        // Historical saved shape of the same actual canonical staging, not a new weak grant.
        delete saved.selectionFingerprintKdf;
        f.store.write(saved);
      }
      if (relation !== 'present') rmSync(saved.trash.path, { recursive: true });
      if (relation === 'token') saved.trash.token = 'f'.repeat(64);
      if (relation === 'nested-path') {
        saved.trash.path = join(saved.trash.path, 'TEST-child');
        saved.trash.token = skillDigest({
          commandId: saved.commandId,
          path: saved.trash.path,
          original: { dev: saved.trash.dev, ino: saved.trash.ino },
          parent: { dev: saved.trash.parentDev, ino: saved.trash.parentIno },
          targetId: saved.targetId,
        });
      }
      if (relation === 'token' || relation === 'nested-path') f.store.write(saved);
      if (relation === 'parent') {
        renameSync(dirname(saved.trash.path), dirname(saved.trash.path) + '.original');
        mkdirSync(dirname(saved.trash.path));
      }
      if (relation === 'root')
        renameSync(dirname(dirname(saved.trash.path)), dirname(dirname(saved.trash.path)) + '.original');
      const bytes = f.bytes();
      await assert.rejects(f.fresh.close(), { code: 'held' });
      if (format === 'markerless') unlinkSync(join(f.root, '.host-fingerprint-identity.json'));
      const cold = f.open();
      f.forbidMaterial();
      const finish = (nativeCompleted = true) =>
        cold.skills.finishTrash({
          ...selection,
          commandId: saved.commandId,
          token: saved.trash!.token,
          nativeCompleted,
        });
      if (relation === 'absent' || relation === 'present') {
        if (format === 'markerless' && relation === 'absent') {
          assert.equal(finish(false).phase, 'held', 'absence alone cannot claim native completion');
          assert.equal(f.store.read(saved.commandId)?.resourceHeld, true);
        }
        const receipt = finish();
        assert.equal(receipt.phase, relation === 'absent' ? 'completed' : 'held');
        assert.deepEqual(finish(), receipt);
        assert.equal(f.store.read(saved.commandId)?.resourceHeld, relation !== 'absent');
      } else {
        assert.throws(finish);
        assert.deepEqual(f.bytes(), bytes, 'self-inconsistent originals never publish completion');
      }
      if (format === 'markerless') {
        assert.equal(f.store.read(saved.commandId)?.selectionFingerprintKdf, undefined);
        assert.equal(f.store.read(saved.commandId)?.selectionDigest, saved.selectionDigest);
        assert.equal(existsSync(join(f.root, '.host-fingerprint-identity.json')), false);
      }
      assert.deepEqual(f.counts(), { material: 0, native: 0 });
    }
  );
}

test('fresh Skill and Extension locators use the same protected target without exposing the historical raw-profile identity',
  { timeout: 15_000 }, async t => {
    const f = fixture(t), proof = await f.prepare(), owner = f.open();
    const selection = { profileId: f.profile.profileId, configRevision: f.profile.configRevision };
    const skill = owner.skills.capture({ ...selection, scope: 'user', rootKind: 'claude' });
    const extension = owner.extensions.capture({ ...selection, panel: 'plugins', scope: 'user' });
    assert.notEqual(skill.targetId, f.skillSelection().targetId);
    assert.notEqual(extension.targetId, f.extensionSelection().targetId);
    assert.deepEqual(owner.skills.capture({ ...selection, scope: 'user', rootKind: 'claude' }), skill);
    assert.deepEqual(owner.extensions.capture({ ...selection, panel: 'plugins', scope: 'user' }), extension);
    assert.doesNotMatch(JSON.stringify({ skill, extension, target: proof.target }), /TEST-private-key/u);
    assert.equal(f.effects(), 0);
    assert.equal([...f.store.list()].length, 0);
    await owner.extensions.close();
  });

test('cold markerless Skill lookup, pending and identical replay keep the exact original without a header or new grant',
  async t => {
    const f = fixture(t), { input, selection, row } = f.seedSkill(), before = f.bytes(), owner = f.open();
    assert.equal(owner.skills.lookup({ ...selection, commandId: input.commandId })?.phase, 'held');
    assert.equal(owner.skills.pending({ ...selection, command: input.command })?.commandId, input.commandId);
    assert.equal((await owner.skills.mutate(input)).receipt.commandId, input.commandId);
    assert.deepEqual(f.store.read(input.commandId), row);
    assert.deepEqual(f.bytes(), before);
    await assert.rejects(owner.skills.mutate({ ...input, commandId: 'TEST-new-command' }), held);
    assert.throws(() => owner.skills.capture({
      profileId: f.profile.profileId, configRevision: f.profile.configRevision, scope: 'user', rootKind: 'claude',
    }), held);
    assert.equal(existsSync(join(f.root, '.host-fingerprint-identity.json')), false);
    assert.equal(f.effects(), 0);
    await owner.extensions.close();
  });

test('a noncanonical historical Skill trash locator retains its exact original custody', t => {
  const f = fixture(t), { selection, input, row } = f.seedSkill(true), owner = f.open();
  const bytes = f.bytes();
  for (let replay = 0; replay < 2; replay++)
    assert.throws(() => owner.skills.finishTrash({ ...selection, commandId: input.commandId,
      token: row.trash!.token, nativeCompleted: true }), { code: 'conflict' });
  assert.deepEqual(f.store.read(input.commandId), row);
  assert.equal(row.resourceHeld, true);
  assert.deepEqual(f.bytes(), bytes);
  assert.equal(existsSync(join(f.root, '.host-fingerprint-identity.json')), false);
  assert.equal(f.effects(), 0);
});

test('cold markerless Extension lookup, pending and replay never dispatch or acquire a fresh identity', async t => {
  const f = fixture(t), { input, selection, row } = f.seedExtension(), before = f.bytes(), owner = f.open();
  assert.equal(owner.extensions.mutations.lookup({ ...selection, commandId: input.commandId })?.phase, 'held');
  assert.equal((await owner.extensions.mutations.pending({ ...selection, command: input.command }))?.commandId, input.commandId);
  assert.equal((await owner.extensions.mutations.execute(input)).commandId, input.commandId);
  assert.deepEqual(f.store.read(input.commandId), row);
  assert.deepEqual(f.bytes(), before);
  await assert.rejects(owner.extensions.mutations.execute({ ...input, commandId: 'TEST-new-extension' }), held);
  assert.equal(f.effects(), 0);
  assert.equal(existsSync(join(f.root, '.host-fingerprint-identity.json')), false);
  await owner.extensions.close();
});

test('a new Extension command copies the original protected descriptor and cannot reuse an old locator',
  { timeout: 15_000 }, async t => {
    const f = fixture(t), { row } = f.seedExtension();
    f.store.write({ ...row, phase: 'completed', resourceHeld: false, finishedAtMs: 1 });
    const originalBytes = f.bytes();
    const proof = await f.prepare(), owner = f.open();
    const selection = owner.extensions.capture({ profileId: f.profile.profileId,
      configRevision: f.profile.configRevision, panel: 'plugins', scope: 'user' });
    const command = { action: 'plugin.uninstall' as const, qualifiedName: 'TEST-plugin@TEST-market', scope: 'user' as const };
    const input = { ...selection, commandId: 'TEST-new-protected-extension', command };
    assert.equal((await owner.extensions.mutations.execute(input)).phase, 'completed');
    assert.equal(f.effects(), 1);
    assert.deepEqual(f.store.read(input.commandId)?.selectionFingerprintKdf, proof.fingerprintKdf);
    const before = f.bytes();
    assert.equal((await owner.extensions.mutations.execute(input)).phase, 'completed');
    assert.deepEqual(f.bytes(), before);
    await assert.rejects(owner.extensions.mutations.execute({
      ...input, commandId: 'TEST-old-locator-new-intent', targetId: f.extensionSelection().targetId,
    }), { code: 'conflict' });
    assert.equal(f.effects(), 1);
    assert.deepEqual(f.bytes().filter(([name]) => originalBytes.some(([original]) => original === name)), originalBytes);
    await owner.extensions.close();
  });

for (const format of ['protected', 'markerless'] as const)
test(format + ' retained comparisons refuse a full-row replacement even when target and fingerprint remain equal', async t => {
  const skill = fixture(t);
  await skill.prepare();
  const skillOwner = skill.open();
  const { rootPath: _rootPath, projectRoot: _projectRoot, ...selection } = skillOwner.skills.capture({
    profileId: skill.profile.profileId, configRevision: skill.profile.configRevision,
    scope: 'user', rootKind: 'claude',
  });
  const command = { action: 'upsert' as const, folderName: 'TEST-row-original',
    files: [{ relativePath: 'SKILL.md', content: 'TEST original row' }] };
  const input = { ...selection, commandId: 'TEST-protected-row-skill', command,
    reviewPlanId: skillOwner.skills.preview({ ...selection, command }).planId };
  await skillOwner.skills.mutate(input);
  const row = skill.store.read(input.commandId);
  assert.ok(row?.kind === 'skill.mutation' && row.selectionFingerprintKdf);
  if (format === 'markerless') { delete row.selectionFingerprintKdf; skill.store.write(row); }
  const changedSkill: StoredSkillCommand = { ...row, phase: 'held', resourceHeld: true };
  let skillReplaced = false;
  skill.replaceDuringSelection(() => {
    if (skillReplaced) return;
    skillReplaced = true;
    skill.store.write(changedSkill);
  });
  assert.throws(() => skillOwner.skills.lookup({ ...selection, commandId: input.commandId }), held);
  assert.equal(skillReplaced, true);
  assert.deepEqual(skill.store.read(input.commandId), changedSkill);
  assert.equal(skill.effects(), 0);

  const extension = fixture(t);
  await extension.prepare();
  const extensionOwner = extension.open();
  const extensionSelection = extensionOwner.extensions.capture({ profileId: extension.profile.profileId,
    configRevision: extension.profile.configRevision, panel: 'plugins', scope: 'user' });
  const extensionInput = { ...extensionSelection, commandId: 'TEST-protected-row-extension',
    command: { action: 'plugin.uninstall' as const, qualifiedName: 'TEST-plugin@TEST-market', scope: 'user' as const } };
  await extensionOwner.extensions.mutations.execute(extensionInput);
  const extensionRow = extension.store.read(extensionInput.commandId);
  assert.ok(extensionRow?.kind === 'extension.mutation' && extensionRow.selectionFingerprintKdf);
  if (format === 'markerless') { delete extensionRow.selectionFingerprintKdf; extension.store.write(extensionRow); }
  const changedExtension: StoredExtensionCommand = { ...extensionRow, phase: 'failed', resourceHeld: false, finishedAtMs: 1 };
  const effects = extension.effects();
  let extensionReplaced = false;
  extension.replaceDuringSelection(() => {
    if (extensionReplaced) return;
    extensionReplaced = true;
    extension.store.write(changedExtension);
  });
  assert.throws(() => extensionOwner.extensions.mutations.lookup({
    ...extensionSelection, commandId: extensionInput.commandId,
  }), held);
  assert.equal(extensionReplaced, true);
  assert.deepEqual(extension.store.read(extensionInput.commandId), changedExtension);
  assert.equal(extension.effects(), effects, 'row replacement cannot dispatch another native effect');
  await skillOwner.extensions.close(); await extensionOwner.extensions.close();
});

test('a fresh root refuses an added original command or null without adopting it',
  { timeout: 15_000 }, async t => {
    const f = fixture(t), proof = await f.prepare(), { row } = f.seedSkill(), before = f.bytes();
    for (const original of [row, null]) {
      const identity: { target: ManagementTarget; original?: StoredManagementCommand } = { target: proof.target };
      const roots = captureSkillRoots(f.profile, { scope: 'user', rootKind: 'claude' },
        () => proof.assertMatches(f.profile), identity);
      assert.doesNotThrow(() => roots.assertCurrent());
      Object.assign(identity, { original });
      assert.throws(() => roots.assertCurrent(), held);
      assert.throws(() => roots.assertDescendant(join(roots.rootPath, 'TEST-file')), held);
    }
    assert.deepEqual(f.bytes(), before);
    assert.equal(f.effects(), 0);
  });

test('a retained markerless row cannot grant material roots before or after its original is removed', t => {
  const f = fixture(t), { row } = f.seedSkill(), before = f.bytes();
  const identity: { target: ManagementTarget; original?: StoredManagementCommand } = {
    target: f.legacyTarget(), original: row,
  };
  const capture = () => captureSkillRoots(f.profile, { scope: 'user', rootKind: 'claude' },
    () => assert.deepEqual(f.store.read(row.commandId), row), identity);
  assert.throws(capture, held);
  delete identity.original;
  assert.throws(capture, { code: 'conflict' });
  assert.deepEqual(f.bytes(), before);
  assert.equal(existsSync(join(f.root, '.host-fingerprint-identity.json')), false);
  assert.equal(f.effects(), 0);
});

test('legacy rows are comparison inputs and cannot manufacture a fresh root grant or native process', t => {
  const f = fixture(t), target = f.legacyTarget();
  assert.throws(() => captureSkillRoots(f.profile, { scope: 'user', rootKind: 'claude' },
    () => {}, { target }), { code: 'conflict' });
  let allocations = 0;
  assert.throws(() => new NativeExtensionProcess(f.profile, { panel: 'plugins', scope: 'user' },
    () => {}, target, () => { allocations++; throw new Error('TEST-no-process'); }), { code: 'conflict' });
  assert.equal(allocations, 0);
  assert.equal([...f.store.list()].length, 0);
});

test('loss of the original header after a fresh capture prevents native effects and journal admission',
  { timeout: 15_000 }, async t => {
    const f = fixture(t);
    await f.prepare();
    const owner = f.open();
    const selection = owner.extensions.capture({ profileId: f.profile.profileId,
      configRevision: f.profile.configRevision, panel: 'plugins', scope: 'user' });
    unlinkSync(join(f.root, '.host-fingerprint-identity.json'));
    await assert.rejects(owner.extensions.mutations.execute({
      ...selection, commandId: 'TEST-lost-header',
      command: { action: 'plugin.uninstall', qualifiedName: 'TEST-plugin@TEST-market', scope: 'user' },
    }));
    assert.equal(f.effects(), 0);
    assert.equal([...f.store.list()].length, 0);
    await owner.extensions.close();
  });

test('a protected Skill original replays after a cold coordinator without a fresh capture or filesystem effects',
  { timeout: 15_000 }, async t => {
    const f = fixture(t);
    await f.prepare();
    const first = f.open();
    const captured = first.skills.capture({ profileId: f.profile.profileId,
      configRevision: f.profile.configRevision, scope: 'user', rootKind: 'claude' });
    const { rootPath, projectRoot: _projectRoot, ...selection } = captured;
    const command = { action: 'upsert' as const, folderName: 'TEST-original-skill',
      files: [{ relativePath: 'SKILL.md', content: 'TEST original skill body' }] };
    const preview = first.skills.preview({ ...selection, command });
    const input = { ...selection, command, commandId: 'TEST-protected-skill',
      reviewPlanId: preview.planId };
    const original = await first.skills.mutate(input);
    assert.equal(original.receipt.phase, 'completed');
    const path = join(rootPath, command.folderName, 'SKILL.md');
    const body = readFileSync(path, 'utf8'), before = f.bytes();
    assert.equal(body, command.files[0]!.content);

    const cold = f.open();
    assert.deepEqual(cold.skills.lookup({ ...selection, commandId: input.commandId }), original.receipt);
    assert.deepEqual(await cold.skills.mutate(input), original);
    assert.deepEqual(f.bytes(), before);
    assert.equal(readFileSync(path, 'utf8'), body);
    await assert.rejects(cold.skills.mutate({ ...input, commandId: 'TEST-new-cold-command' }), { code: 'conflict' });
    assert.deepEqual(f.bytes(), before);
    assert.equal(readFileSync(path, 'utf8'), body);
    assert.equal(f.effects(), 0);
    await first.extensions.close();
    await cold.extensions.close();
  });
