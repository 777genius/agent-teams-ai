import { createTeamBackupComposition } from '../dist/composition/createTeamBackupComposition.js';
import { pruneDeletedTeamBackups } from '../dist/adapters/lifecycle/pruneDeletedTeamBackups.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { AttachmentArtifactStore } from '../dist/attachments/AttachmentArtifactStore.js';
import { ATTACHMENT_CHUNK_BYTES } from '../dist/attachments/contracts.js';
import { digest } from '../dist/team/identity.js';
import { teamCommandPath } from '../dist/team/commandEntries.js';
import type { TeamGrant } from '../dist/team/contracts.js';
import { NATIVE_MESSAGE_PNG } from './fixtures/native-message-image.ts';
import fs from 'node:fs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { TeamPermanentDeletionCoordinator } from '../dist/adapters/lifecycle/TeamPermanentDeletionCoordinator.js';
import { createOwnerLifecycleIdentity } from '../dist/adapters/lifecycle/createOwnerLifecycleIdentity.js';
import { createOwnerScopedTeamPurge } from '../dist/adapters/lifecycle/OwnerScopedTeamPurge.js';
import { ensureOwnerBackupDirectories, OwnerScopedTeamBackup } from '../dist/adapters/lifecycle/OwnerScopedTeamBackup.js';
import { readBackupManifestStrictSync, getBackupManifestPath, writeBackupManifest } from '../dist/adapters/lifecycle/teamBackupManifest.js';
import { createOwnerBackupRegistry } from '../dist/adapters/lifecycle/createOwnerBackupRegistry.js';
import { createOwnerPurgeRequest } from '../dist/adapters/lifecycle/ownerPurgeRequest.js';
test('backup directory walk creates nested native paths and refuses an intermediate junction', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-owner-backup-path-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const nested = join(root, 'backups', 'teams', 'TEST-team', 'tasks');
  ensureOwnerBackupDirectories(nested, true);
  assert.equal(realpathSync(nested), nested);
  assert.doesNotThrow(() => ensureOwnerBackupDirectories(nested, false));
  const link = join(root, 'TEST-linked-backups');
  symlinkSync(join(root, 'backups'), link, 'junction');
  // Even an existing leaf cannot conceal a replacement ancestor from custody checks.
  assert.throws(() => ensureOwnerBackupDirectories(join(link, 'teams', 'TEST-team', 'tasks'), false));
  assert.throws(() => ensureOwnerBackupDirectories(join(link, 'TEST-unowned-leaf'), true));
  assert.equal(existsSync(join(root, 'backups', 'TEST-unowned-leaf')), false);
});

async function fixture(t: import('node:test').TestContext, extraGrants: TeamGrant[] = []) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-owner-scoped-backup-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const binding = { backendId: 'TEST-owner', teamId: 'TEST-team-id', teamName: 'TEST-team' }, store = new TeamOwnerStore(root, binding.teamName);
  const owner = createFilesystemTeamOwner({ root, binding, store, members: [{ memberId: 'lead', name: 'team-lead', role: 'lead' }],
    grants: [{ principalId: 'human', memberName: 'user', permissions: ['read', 'admin', 'task.write'] }, ...extraGrants] });
  const roots = { teams: join(root, 'teams'), tasks: join(root, 'tasks'), appData: join(root, 'appData'), backups: join(root, 'backups') };
  for (const directory of Object.values(roots)) mkdirSync(directory, { recursive: true });
  const backupDirectory = join(roots.backups, 'teams', binding.teamName);
  const registry = createOwnerBackupRegistry({ directory: roots.backups, assertWriter() {}, withSharedLock: (scope, operation) => coordinator.withSharedLock(scope, operation) });
  const coordinator = new TeamPermanentDeletionCoordinator({ awaitInitialization: async () => {}, isInitialized: () => true,
    isShuttingDown: () => false, withTeamMutex: async (_name, operation) => operation(), registry: registry.entries,
    loadManifest: async () => readBackupManifestStrictSync(getBackupManifestPath(backupDirectory), binding.teamName),
    saveManifest: async (_name, manifest) => writeBackupManifest(backupDirectory, manifest), saveRegistryEntry: async (_name, entry) => registry.publish(entry) }, roots);
  await registry.initialize();
  await coordinator.initialize();
  const identity = createOwnerLifecycleIdentity({ store, binding, coordinator, assertWriter() {}, withReadAuthority: operation => owner.withLaunchAuthority('human', 'read', operation) });
  await identity.publish();
  const backup = new OwnerScopedTeamBackup({ store, binding, roots, backupDirectory, assertWriter() {},
    publishRegistryEntry: registry.publish,
    withIdentityFence: operation => coordinator.withTeamIdentityFence(binding.teamName, operation), assertPublicationCurrent: identity.assertProductPublicationCurrent });
  const api = owner.connect('human'), receipt = api.execute({ commandId: 'TEST-create', operation: 'task.create', payload: { subject: 'original task' } });
  const taskId = (receipt.result as { id: string }).id;
  return { root, binding, store, owner, api, roots, backup, registry, coordinator, identity, taskId, taskPath: join(root, 'tasks', binding.teamName, `${taskId}.json`) };
}
for (const kind of ['task', 'message'] as const) {
  for (const missing of ['payload', 'manifest', 'both', 'both-and-product'] as const) {
    test(`completed ${kind} attachment backup restores ${missing} through the original read API`, async t => {
      const f = await fixture(t, kind === 'message'
        ? [{ principalId: 'TEST-lead-author', memberName: 'team-lead', permissions: ['read', 'message.write'] }]
        : []);
      const artifacts = new AttachmentArtifactStore(f.root, f.binding, f.store);
      const purpose = kind === 'task'
        ? { kind: 'task' as const, taskId: f.taskId }
        : { kind: 'message' as const, member: 'user' };
      const request = { uploadId: 'TEST-backup-upload', purpose,
        attachment: { id: 'TEST-backup-image', filename: 'original.png', mimeType: 'image/png', size: NATIVE_MESSAGE_PNG.length },
        digest: createHash('sha256').update(NATIVE_MESSAGE_PNG).digest('hex'),
        offset: 0, base64: NATIVE_MESSAGE_PNG.toString('base64') };
      const uploaded = artifacts.upload(request);
      assert.equal(uploaded.nextOffset, null); assert.ok(uploaded.reference);
      const reference = uploaded.reference, payloadPath = artifacts.resolve(reference).nativePath;
      assert.equal(payloadPath, join(f.roots.appData, 'attachments', f.binding.teamName,
        request.uploadId, reference.artifactId, 'payload'));
      const receipt = kind === 'task'
        ? f.api.execute({ commandId: 'TEST-attach', operation: 'task.attachment.add',
          payload: { taskId: f.taskId, attachment: reference } })
        : f.owner.connect('TEST-lead-author').execute({ commandId: 'TEST-send', operation: 'message.send',
          payload: { to: 'user', text: 'TEST completed attachment', attachments: [reference] } });
      assert.equal(receipt.phase, 'completed');
      const productPath = kind === 'task' ? f.taskPath : join(f.roots.teams, f.binding.teamName, 'inboxes', 'user.json');
      const metadata = () => {
        if (kind === 'task') return f.api.getTask(f.taskId).attachments;
        const rows = JSON.parse(readFileSync(productPath, 'utf8')) as { messageId: string; attachments?: unknown }[];
        const matches = rows.filter(row => row.messageId === receipt.effects.messageId);
        assert.equal(matches.length, 1);
        return matches[0]!.attachments;
      };
      const originalMetadata = artifacts.metadata([reference], purpose);
      assert.deepEqual(metadata(), originalMetadata, 'the completed command published this exact artifact metadata');
      assert.deepEqual((metadata() as { artifactId: string }[]).map(row => row.artifactId), [reference.artifactId]);
      const manifestPath = join(f.store.directory, 'attachments', `${reference.artifactId}.json`);
      const originalManifest = readFileSync(manifestPath), originalProduct = readFileSync(productPath);
      const controls = () => ['state.json', ...['commands', 'task-plans', `attachment-chunks/${reference.artifactId}`]
        .flatMap(directory => fs.readdirSync(join(f.store.directory, directory)).sort().map(name => `${directory}/${name}`))]
        .map(path => [path, readFileSync(join(f.store.directory, path))]);
      const originalControls = controls();
      assert.equal(artifacts.read(metadata(), request.attachment.id, 0, request.digest)?.base64, request.base64);
      assert.deepEqual((await f.backup.snapshot()).held, []);
      if (missing !== 'manifest') unlinkSync(payloadPath);
      if (missing !== 'payload') unlinkSync(manifestPath);
      if (missing === 'both-and-product') unlinkSync(productPath);
      assert.equal(existsSync(payloadPath), missing === 'manifest');
      assert.equal(existsSync(manifestPath), missing === 'payload');
      const restored = await f.backup.restoreMissing();
      assert.deepEqual(restored.held, []);
      assert.deepEqual(readFileSync(productPath), originalProduct);
      assert.deepEqual(metadata(), originalMetadata);
      const read = artifacts.read(metadata(), request.attachment.id, 0, request.digest);
      assert.ok(read, 'the original public read must recover the completed attachment');
      assert.equal(read.nextOffset, null); assert.equal(read.sha256, request.digest);
      assert.deepEqual(Buffer.from(read.base64, 'base64'), NATIVE_MESSAGE_PNG);
      assert.deepEqual(readFileSync(manifestPath), originalManifest);
      assert.deepEqual(controls(), originalControls, 'backup cannot replay or restore private owner controls');
    });
  }
}

test('existing backup manifest and canonical resource proof restore missing product files without replacing control state', async t => {
  const f = await fixture(t), controls = f.store.read('state.json'), commands = f.store.list('commands');
  assert.deepEqual((await f.backup.snapshot()).held, []);
  assert.equal(f.registry.entries()['TEST-team']!.identityId, 'TEST-team-id');
  unlinkSync(f.taskPath);
  unlinkSync(join(f.root, 'teams/TEST-team/config.json'));
  const result = await f.backup.restoreMissing();
  assert.equal(result.restored, 2);
  assert.deepEqual(result.held, []);
  assert.deepEqual(f.store.read('state.json'), controls);
  assert.deepEqual(f.store.list('commands'), commands);
});
for (const code of ['EINVAL', 'EPERM', 'EIO', 'ENOSPC'] as const) {
  test(`backup restore distinguishes unsupported directory sync from ${code} storage refusal`, async t => {
    const f = await fixture(t), before = readFileSync(f.taskPath), controls = f.store.read('state.json');
    await f.backup.snapshot();
    unlinkSync(f.taskPath);
    const original = fs.openSync;
    let attempts = 0;
    t.mock.method(fs, 'openSync', ((path, flags, mode) => {
      if (path === dirname(f.taskPath) && flags === fs.constants.O_RDONLY) {
        attempts++;
        throw Object.assign(new Error(`TEST directory sync ${code}`), { code });
      }
      return original(path, flags, mode);
    }) as typeof fs.openSync);
    syncBuiltinESMExports();
    let result: Awaited<ReturnType<OwnerScopedTeamBackup['restoreMissing']>>;
    try { result = await f.backup.restoreMissing(); }
    finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
    assert.equal(attempts, 1);
    const unsupported = code === 'EINVAL' || (process.platform === 'win32' && code === 'EPERM');
    assert.deepEqual(result, unsupported
      ? { restored: 1, held: [] }
      : { restored: 0, held: [`tasks/${f.taskId}.json`] });
    assert.deepEqual(readFileSync(f.taskPath), before, 'only the original no-clobber bytes were published');
    assert.deepEqual(f.store.read('state.json'), controls);
    assert.equal(fs.readdirSync(dirname(f.taskPath)).some(name => name.startsWith('.tmp.host-backup-')), false);
  });
}
test('unsupported directory sync cannot hide a real close failure or claim restored bytes', async t => {
  const f = await fixture(t), before = readFileSync(f.taskPath);
  await f.backup.snapshot();
  unlinkSync(f.taskPath);
  const open = fs.openSync, sync = fs.fsyncSync, close = fs.closeSync;
  let directory: number | undefined, syncFailures = 0, closeFailures = 0;
  t.mock.method(fs, 'openSync', ((path, flags, mode) => {
    if (path === dirname(f.taskPath) && flags === fs.constants.O_RDONLY) {
      // A controlled descriptor permits the same fault sequence on Windows,
      // where opening the real directory may already be unsupported.
      return directory = open(f.taskPath, fs.constants.O_RDONLY);
    }
    return open(path, flags, mode);
  }) as typeof fs.openSync);
  t.mock.method(fs, 'fsyncSync', ((fd: number) => {
    if (fd === directory) {
      syncFailures++;
      throw Object.assign(new Error('TEST unsupported directory sync'), { code: 'EINVAL' });
    }
    return sync(fd);
  }) as typeof fs.fsyncSync);
  t.mock.method(fs, 'closeSync', ((fd: number) => {
    close(fd);
    if (fd === directory) {
      closeFailures++;
      directory = undefined;
      throw Object.assign(new Error('TEST real close failure'), { code: 'EIO' });
    }
  }) as typeof fs.closeSync);
  syncBuiltinESMExports();
  let result: Awaited<ReturnType<OwnerScopedTeamBackup['restoreMissing']>>;
  try { result = await f.backup.restoreMissing(); }
  finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.equal(syncFailures, 1); assert.equal(closeFailures, 1);
  assert.deepEqual(result, { restored: 0, held: [`tasks/${f.taskId}.json`] });
  assert.deepEqual(readFileSync(f.taskPath), before);
});
test('actual completed delete/update defeat old backup per resource and deletion boundary fences further backup publication', async t => {
  const f = await fixture(t);
  await f.backup.snapshot();
  f.api.execute({ commandId: 'TEST-delete', operation: 'task.lifecycle', payload: { taskId: f.taskId, action: 'delete' } });
  unlinkSync(f.taskPath);
  assert.ok((await f.backup.restoreMissing()).held.includes(`tasks/${f.taskId}.json`));
  const next = f.api.execute({ commandId: 'TEST-neighbor', operation: 'task.create', payload: { subject: 'neighbor stays usable' } });
  assert.equal(next.phase, 'completed');
  const intent = await f.coordinator.beginPermanentDeletion('TEST-team');
  await f.coordinator.commitPermanentDeletionBoundary(intent);
  await assert.rejects(f.backup.snapshot());
  await assert.rejects(f.backup.restoreMissing());
});

test('original physical purge refuses retained references, then uses the same deletion proof and never restores deleted bytes', async t => {
  const f = await fixture(t);
  await f.backup.snapshot();
  const lifecycle = f.owner.lifecycleCommands('human');
  lifecycle.execute({ commandId: 'TEST-trash-before-purge', operation: 'trash', expectedRevision: lifecycle.view().revision });
  f.owner.lifecycleContinuation().settleCleanup('TEST-trash-before-purge', receipt => {
    assert.equal(receipt.targets.length, 0); assert.equal(receipt.runtimeBindings.length, 0);
  });
  let debt = true, purged = 0;
  const purge = createOwnerScopedTeamPurge({ binding: { backendId: 'TEST-owner', teamId: 'TEST-team-id', teamName: 'TEST-team' },
    capturedScope: { projectId: 'TEST-context' }, store: f.store, roots: f.roots, lifecycle: f.owner.lifecycleContinuation(), principalId: 'human', coordinator: f.coordinator,
    assertWriter() {}, authorizePurge: () => f.owner.withLaunchAuthority('human', 'control', () => {}),
    assertReferencesReleased() { if (debt) throw new Error('TEST-retained-reference'); }, onPurged() { purged++; } });
  await assert.rejects(purge.purge('TEST-purge-command', lifecycle.view().revision), /retained-reference/);
  assert.equal(existsSync(f.taskPath), true); assert.equal(purged, 0);
  debt = false;
  assert.equal((await purge.purge('TEST-purge-command', lifecycle.view().revision)).deleted, true);
  assert.equal(existsSync(f.taskPath), false);
  assert.equal(existsSync(join(f.roots.teams, 'TEST-team/.host-owner/state.json')), false);
  assert.equal(f.registry.entries()['TEST-team']!.status, 'deleted_by_user');
  assert.equal(purged, 1);
  await assert.rejects(f.backup.restoreMissing());
});

test('physical target replacement is retained across purge failure and original recovery cannot bypass its identity proof', async t => {
  const f = await fixture(t), lifecycle = f.owner.lifecycleCommands('human');
  lifecycle.execute({ commandId: 'TEST-trash-replacement', operation: 'trash', expectedRevision: lifecycle.view().revision });
  f.owner.lifecycleContinuation().settleCleanup('TEST-trash-replacement', receipt => { assert.equal(receipt.targets.length + receipt.runtimeBindings.length, 0); });
  const oldTasks = join(f.root, 'TEST-original-task-debt'), taskNamespace = join(f.roots.tasks, 'TEST-team');
  let checks = 0;
  const purge = createOwnerScopedTeamPurge({ binding: { backendId: 'TEST-owner', teamId: 'TEST-team-id', teamName: 'TEST-team' },
    capturedScope: { projectId: 'TEST-context' }, store: f.store, roots: f.roots, lifecycle: f.owner.lifecycleContinuation(), principalId: 'human', coordinator: f.coordinator,
    assertWriter() {}, authorizePurge: () => f.owner.withLaunchAuthority('human', 'control', () => {}),
    assertReferencesReleased() {
      if (++checks === 2) { renameSync(taskNamespace, oldTasks); mkdirSync(taskNamespace); writeFileSync(join(taskNamespace, 'TEST-replacement.json'), 'TEST-protected-replacement'); }
    }, onPurged() { assert.fail('replacement target cannot produce completed purge'); } });
  await assert.rejects(purge.purge('TEST-purge-command', lifecycle.view().revision));
  assert.equal(readFileSync(join(taskNamespace, 'TEST-replacement.json'), 'utf8'), 'TEST-protected-replacement');
  assert.equal(existsSync(join(oldTasks, `${f.taskId}.json`)), true);
  const original = (await f.coordinator.listPendingPermanentDeletions())[0]!;
  assert.equal(original.phase, 'deleting');
  await assert.rejects(purge.continueOriginal(original));
  assert.equal(readFileSync(join(taskNamespace, 'TEST-replacement.json'), 'utf8'), 'TEST-protected-replacement');
});

test('lost purge reply resolves only the original retained actor/CAS request after cold startup and removed Team data', async t => {
  const f = await fixture(t), binding = { backendId: 'TEST-owner', teamId: 'TEST-team-id', teamName: 'TEST-team' };
  const lifecycle = f.owner.lifecycleCommands('human');
  lifecycle.execute({ commandId: 'TEST-trash-cold', operation: 'trash', expectedRevision: lifecycle.view().revision });
  f.owner.lifecycleContinuation().settleCleanup('TEST-trash-cold', receipt => { assert.equal(receipt.targets.length + receipt.runtimeBindings.length, 0); });
  const revision = lifecycle.view().revision;
  let effects = 0;
  const purge = createOwnerScopedTeamPurge({ binding, capturedScope: { projectId: 'TEST-context' }, store: f.store, roots: f.roots, lifecycle: f.owner.lifecycleContinuation(), principalId: 'human', coordinator: f.coordinator,
    assertWriter() {}, authorizePurge: () => f.owner.withLaunchAuthority('human', 'control', () => {}),
    assertReferencesReleased() {}, onPurged() { effects++; throw new Error('TEST-lost-reply'); } });
  await assert.rejects(purge.purge('TEST-cold-purge', revision), /lost-reply/);
  assert.equal(existsSync(join(f.roots.teams, 'TEST-team')), false);
  await f.coordinator.initialize();
  const original = await purge.lookup('TEST-cold-purge', revision);
  assert.equal(original?.phase, 'deleted');
  assert.equal((await purge.purge('TEST-cold-purge', revision)).transactionId, original?.transactionId);
  assert.equal(effects, 1, 'exact retry returns original proof without repeating purge or publication');
  assert.equal(await purge.lookup('TEST-other-command', revision), null);
  assert.equal(await purge.lookup('TEST-cold-purge', '0'.repeat(64)), null);
  assert.equal(await f.coordinator.lookupOwnerPermanentDeletion(createOwnerPurgeRequest(binding, 'different-actor', 'TEST-cold-purge', revision, { projectId: 'TEST-context' })), null);
  assert.equal(await f.coordinator.lookupOwnerPermanentDeletion(createOwnerPurgeRequest(binding, 'human', 'TEST-cold-purge', revision, { projectId: 'TEST-ABA-context' })), null);
});

test('Host prepared purge retains original command across startup; legacy prepared intent keeps its rollback semantics', async t => {
  const f = await fixture(t), binding = { backendId: 'TEST-owner', teamId: 'TEST-team-id', teamName: 'TEST-team' };
  const request = createOwnerPurgeRequest(binding, 'human', 'TEST-prepared-purge', '0'.repeat(64), { projectId: 'TEST-context' });
  const intent = await f.coordinator.beginPermanentDeletion('TEST-team', { ownerRequest: request });
  await f.coordinator.initialize();
  assert.equal((await f.coordinator.lookupOwnerPermanentDeletion(request))?.transactionId, intent.transactionId);
  await assert.rejects(f.coordinator.beginPermanentDeletion('TEST-team', { ownerRequest: createOwnerPurgeRequest(binding, 'human', 'TEST-other', '0'.repeat(64), { projectId: 'TEST-context' }) }), /differs/);
  await f.coordinator.abortPreparedPermanentDeletion(intent);
  await f.coordinator.beginPermanentDeletion('TEST-team');
  await f.coordinator.initialize();
  assert.equal(await f.coordinator.lookupOwnerPermanentDeletion(request), null);
});

test('old backup retention holds referenced/debt artifacts and corrupt timestamps without blocking an unrelated owner backup', async t => {
  const f = await fixture(t);
  await f.backup.snapshot();
  const entry = { teamName: 'TEST-team', identityId: 'TEST-team-id', status: 'deleted_by_user' as const, deletedByUserAt: '2001-01-01T00:00:00.000Z', lastBackupAt: '2001-01-01T00:00:00.000Z' };
  const directory = join(f.roots.backups, 'teams/TEST-team');
  const manifest = readBackupManifestStrictSync(getBackupManifestPath(directory), 'TEST-team')!;
  await writeBackupManifest(directory, { ...manifest, status: 'deleted_by_user', deletedByUserAt: entry.deletedByUserAt }, { strict: true });
  await f.registry.publish(entry);
  let held = true;
  const options: Parameters<typeof pruneDeletedTeamBackups>[0] = { entries: f.registry.entries, directory: () => directory,
    withIdentityFence: (name: string, operation: () => Promise<boolean>) => f.coordinator.withTeamIdentityFence(name, operation),
    assertPrunable() { if (held) throw new Error('TEST-reference-debt'); },
    onPruned: async (_name, original) => f.registry.remove(original, () => {}), log() {} };
  assert.equal(await pruneDeletedTeamBackups(options), 0);
  assert.equal(existsSync(getBackupManifestPath(directory)), true);
  held = false;
  await f.registry.publish({ ...entry, deletedByUserAt: 'TEST-not-a-timestamp' });
  assert.equal(await pruneDeletedTeamBackups(options), 0);
  await f.registry.publish(entry);
  assert.equal(await pruneDeletedTeamBackups(options), 1);
  assert.equal(existsSync(directory), false);
});

test('final Host backup runs after ingress seal with the original owner/lease and includes latest completed Task outcomes', async t => {
  const f = await fixture(t);
  let sealed = false;
  const team = { owner: f.owner, definition: { scope: { projectId: 'TEST-context' }, binding: { backendId: 'TEST-owner', teamId: 'TEST-team-id', teamName: 'TEST-team' } } };
  const storage = createTeamBackupComposition({ directories: f.roots, principalId: 'human', ownerId: 'TEST-owner',
    resources: teamId => { assert.equal(teamId, 'TEST-team-id'); return { team, store: f.store }; }, teamIds: () => ['TEST-team-id'],
    assertCurrent() { if (sealed) throw new Error('TEST ingress sealed'); }, assertWriter() {}, isShuttingDown: () => sealed,
    assertBackupPrunable() { assert.fail('active Team is not a deleted-retention candidate'); } });
  await storage.run('TEST-team-id', 'snapshot');
  const latest = f.api.execute({ commandId: 'TEST-final-task', operation: 'task.create', payload: { subject: 'latest original completed command' } });
  const latestId = (latest.result as { id: string }).id;
  sealed = true;
  await assert.rejects(storage.run('TEST-team-id', 'snapshot'), /ingress sealed/);
  assert.deepEqual(await storage.shutdown(), { heldTeamIds: [] });
  const manifest = readBackupManifestStrictSync(getBackupManifestPath(join(f.roots.backups, 'teams/TEST-team')), 'TEST-team')!;
  assert.ok(manifest.fileStats[`tasks/${latestId}.json`]);
  assert.ok(manifest.fileStats[`tasks/${f.taskId}.json`]);
});

test('selected Host backup retains the profile owner marker without granting restore authority', async t => {
  const f = await fixture(t);
  const markerPath = join(f.roots.teams, 'TEST-team', '.agent-teams-owner.json');
  const marker = '{"schemaVersion":1,"profileScope":"TEST-profile"}\n';
  writeFileSync(markerPath, marker);
  const backup = await f.backup.snapshot();
  assert.deepEqual(backup.held, []);
  const manifest = readBackupManifestStrictSync(
    getBackupManifestPath(join(f.roots.backups, 'teams/TEST-team')),
    'TEST-team'
  )!;
  assert.ok(manifest.fileStats['.agent-teams-owner.json']);
  assert.equal(
    readFileSync(join(f.roots.backups, 'teams/TEST-team/.agent-teams-owner.json'), 'utf8'),
    marker
  );
  // A foreign profile cannot acquire this team merely by restoring backup metadata.
  unlinkSync(markerPath);
  const result = await f.backup.restoreMissing();
  assert.equal(result.restored, 0);
  assert.equal(existsSync(markerPath), false);
});

async function completedAttachmentFixture(t: import('node:test').TestContext, comment = false) {
  const f = await fixture(t), artifacts = new AttachmentArtifactStore(f.root, f.binding, f.store);
  const request = { uploadId: 'TEST-owned-upload', purpose: { kind: 'task' as const, taskId: f.taskId },
    attachment: { id: 'TEST-owned-image', filename: 'original.png', mimeType: 'image/png', size: NATIVE_MESSAGE_PNG.length },
    digest: createHash('sha256').update(NATIVE_MESSAGE_PNG).digest('hex'), offset: 0, base64: NATIVE_MESSAGE_PNG.toString('base64') };
  const uploaded = artifacts.upload(request);
  assert.equal(uploaded.nextOffset, null); assert.ok(uploaded.reference);
  const reference = uploaded.reference, payloadPath = artifacts.resolve(reference).nativePath;
  const manifestKey = `attachments/${reference.artifactId}.json`, manifestPath = join(f.store.directory, manifestKey);
  const receipt = f.api.execute(comment
    ? { commandId: 'TEST-comment-file', operation: 'task.comment', payload: { taskId: f.taskId, text: 'TEST original comment', attachments: [reference] } }
    : { commandId: 'TEST-task-file', operation: 'task.attachment.add', payload: { taskId: f.taskId, attachment: reference } });
  assert.equal(receipt.phase, 'completed');
  const metadata = () => {
    const task = f.api.getTask(f.taskId);
    if (!comment) return task.attachments;
    const matches = (task.comments as { id: string; attachments?: unknown }[]).filter(row => row.id === receipt.effects.commentId);
    assert.equal(matches.length, 1); return matches[0]!.attachments;
  };
  assert.deepEqual(metadata(), artifacts.metadata([reference], request.purpose));
  const read = () => artifacts.read(metadata(), request.attachment.id, 0, request.digest);
  assert.equal(read()?.base64, request.base64);
  const controls = () => ['state.json', ...['commands', 'task-plans', `attachment-chunks/${reference.artifactId}`]
    .flatMap(directory => fs.readdirSync(join(f.store.directory, directory)).sort().map(name => `${directory}/${name}`))]
    .map(name => [name, readFileSync(join(f.store.directory, name))]);
  return { ...f, artifacts, request, reference, receipt, payloadPath, manifestPath, manifestKey, metadata, read, controls };
}

test('completed task comment attachment restores its original effect and bytes after product loss', async t => {
  const f = await completedAttachmentFixture(t, true), controls = f.controls(), product = readFileSync(f.taskPath);
  assert.deepEqual((await f.backup.snapshot()).held, []);
  unlinkSync(f.payloadPath); unlinkSync(f.manifestPath); unlinkSync(f.taskPath);
  assert.deepEqual((await f.backup.restoreMissing()).held, []);
  assert.deepEqual(readFileSync(f.taskPath), product);
  assert.equal(f.read()?.base64, f.request.base64);
  assert.deepEqual(f.controls(), controls);
});

test('completed comment attachment reopens a new owner and restores exact bytes without replaying controls', async t => {
  const f = await completedAttachmentFixture(t, true), controls = f.controls();
  const product = readFileSync(f.taskPath), manifest = readFileSync(f.manifestPath);
  assert.deepEqual((await f.backup.snapshot()).held, []);
  const selectedStore = new TeamOwnerStore(f.root, f.binding.teamName);
  // Existing ready state supplies the original grants; reopening does not bootstrap new authority.
  const selectedOwner = createFilesystemTeamOwner({ root: f.root, binding: f.binding, store: selectedStore, members: [], grants: [] });
  const assertWriter = () => selectedOwner.withLaunchAuthority('human', 'control', () => {});
  const identity = createOwnerLifecycleIdentity({ store: selectedStore, binding: f.binding, coordinator: f.coordinator, assertWriter,
    withReadAuthority: operation => selectedOwner.withLaunchAuthority('human', 'read', operation) });
  const reopened = new OwnerScopedTeamBackup({ store: selectedStore, binding: f.binding, roots: f.roots,
    backupDirectory: join(f.roots.backups, 'teams', f.binding.teamName), assertWriter, publishRegistryEntry: f.registry.publish,
    withIdentityFence: operation => f.coordinator.withTeamIdentityFence(f.binding.teamName, operation),
    assertPublicationCurrent: identity.assertProductPublicationCurrent });
  const reader = new AttachmentArtifactStore(f.root, f.binding, selectedStore), api = selectedOwner.connect('human');
  assert.deepEqual(f.controls(), controls, 'reopening preserves the retained owner and command authority');
  unlinkSync(f.payloadPath); unlinkSync(f.manifestPath);
  assert.deepEqual(await reopened.restoreMissing(), { restored: 2, held: [] });
  const read = selectedOwner.withLaunchAuthority('human', 'read', () => {
    const task = api.getTask(f.taskId) as { attachments?: unknown[]; comments?: { attachments?: unknown[] }[] };
    const metadata = [...(task.attachments ?? []), ...(task.comments ?? []).flatMap(comment => comment.attachments ?? [])];
    return reader.read(metadata, f.request.attachment.id, 0, f.request.digest);
  });
  assert.ok(read, 'the reopened ordinary reader must recover the original completed attachment');
  assert.equal(read.nextOffset, null); assert.equal(read.sha256, f.request.digest);
  assert.deepEqual(Buffer.from(read.base64, 'base64'), NATIVE_MESSAGE_PNG);
  assert.deepEqual(readFileSync(f.manifestPath), manifest); assert.deepEqual(readFileSync(f.taskPath), product);
  assert.deepEqual(f.controls(), controls, 'recovery cannot replay or restore private owner controls');
  assert.deepEqual(await reopened.restoreMissing(), { restored: 0, held: [] });
  assert.deepEqual(f.controls(), controls);
});

test('duplicate Task and comment metadata cannot acquire attachment backup authority', async t => {
  const f = await completedAttachmentFixture(t, true), task = JSON.parse(readFileSync(f.taskPath, 'utf8'));
  task.attachments = structuredClone(task.comments[0].attachments);
  writeFileSync(f.taskPath, JSON.stringify(task));
  const product = readFileSync(f.taskPath), controls = f.controls();
  const metadata = [...task.attachments,
    ...task.comments.flatMap((comment: { attachments?: unknown[] }) => comment.attachments ?? [])];
  assert.throws(() => f.artifacts.read(metadata, f.request.attachment.id, 0, f.request.digest), { code: 'hold' });
  const snapshot = await f.backup.snapshot();
  assert.ok(snapshot.held.some(path => path.startsWith('host-attachments/')));
  const archiveRoot = join(f.roots.backups, 'teams', f.binding.teamName);
  const manifest = JSON.parse(readFileSync(getBackupManifestPath(archiveRoot), 'utf8'));
  assert.equal(Object.keys(manifest.hostOwner.attachments ?? {}).length, 0);
  assert.equal(existsSync(join(archiveRoot, 'host-attachments', f.reference.artifactId)), false);
  unlinkSync(f.payloadPath); unlinkSync(f.manifestPath);
  const restored = await f.backup.restoreMissing();
  assert.equal(restored.restored, 0);
  assert.ok(restored.held.some(path => path.startsWith('host-attachments/')));
  assert.equal(existsSync(f.payloadPath), false); assert.equal(existsSync(f.manifestPath), false);
  assert.deepEqual(readFileSync(f.taskPath), product); assert.deepEqual(f.controls(), controls);
});

test('completed same-id deduplication does not authorize the unused attachment artifact', async t => {
  const f = await completedAttachmentFixture(t), originalMetadata = f.metadata();
  const other = f.artifacts.upload({ ...f.request, uploadId: 'TEST-deduplicated-upload' });
  assert.ok(other.reference); assert.notEqual(other.reference.artifactId, f.reference.artifactId);
  const otherPath = f.artifacts.resolve(other.reference).nativePath;
  const otherManifest = join(f.store.directory, 'attachments', `${other.reference.artifactId}.json`);
  const completed = f.api.execute({ commandId: 'TEST-deduplicated-add', operation: 'task.attachment.add',
    payload: { taskId: f.taskId, attachment: other.reference } });
  assert.equal(completed.phase, 'completed'); assert.deepEqual(f.metadata(), originalMetadata);
  await f.backup.snapshot(); const controls = f.controls();
  unlinkSync(f.payloadPath); unlinkSync(f.manifestPath); unlinkSync(otherPath); unlinkSync(otherManifest);
  await f.backup.restoreMissing();
  assert.equal(f.read()?.base64, f.request.base64);
  assert.equal(existsSync(otherPath), false); assert.equal(existsSync(otherManifest), false);
  assert.deepEqual(f.metadata(), originalMetadata); assert.deepEqual(f.controls(), controls);
});

test('unreferenced completed uploads and unfinished chunks grant no backup recovery', async t => {
  const f = await completedAttachmentFixture(t);
  const unused = f.artifacts.upload({ ...f.request, uploadId: 'TEST-unused-upload',
    attachment: { ...f.request.attachment, id: 'TEST-unused-image' } });
  assert.ok(unused.reference);
  const unusedPath = f.artifacts.resolve(unused.reference).nativePath;
  const unusedManifest = join(f.store.directory, 'attachments', `${unused.reference.artifactId}.json`);
  const bytes = Buffer.alloc(ATTACHMENT_CHUNK_BYTES + 1, 65), uploadId = 'TEST-incomplete-upload', id = 'TEST-incomplete-file';
  const incomplete = f.artifacts.upload({ uploadId, purpose: f.request.purpose,
    attachment: { id, filename: 'partial.bin', mimeType: 'application/octet-stream', size: bytes.length },
    digest: createHash('sha256').update(bytes).digest('hex'), offset: 0,
    base64: bytes.subarray(0, ATTACHMENT_CHUNK_BYTES).toString('base64') });
  assert.equal(incomplete.nextOffset, ATTACHMENT_CHUNK_BYTES); assert.equal(incomplete.reference, undefined);
  const incompleteId = digest([uploadId, id]), incompleteManifest = join(f.store.directory, 'attachments', `${incompleteId}.json`);
  const chunkPath = join(f.store.directory, 'attachment-chunks', incompleteId, '0.json'), chunk = readFileSync(chunkPath);
  assert.equal(f.store.read<{ completed: boolean }>(`attachments/${incompleteId}.json`)?.completed, false);
  await f.backup.snapshot(); const controls = f.controls();
  unlinkSync(unusedPath); unlinkSync(unusedManifest); unlinkSync(incompleteManifest);
  await f.backup.restoreMissing();
  assert.equal(existsSync(unusedPath), false); assert.equal(existsSync(unusedManifest), false);
  assert.equal(existsSync(incompleteManifest), false);
  assert.equal(existsSync(join(f.roots.appData, 'attachments', f.binding.teamName, uploadId, incompleteId, 'payload')), false);
  assert.deepEqual(readFileSync(chunkPath), chunk); assert.deepEqual(f.controls(), controls);
});

for (const decision of ['detach', 'delete', 'update'] as const) {
  test(`later completed ${decision} defeats the old attachment archive`, async t => {
    const f = await completedAttachmentFixture(t); await f.backup.snapshot();
    const receipt = f.api.execute(decision === 'detach'
      ? { commandId: 'TEST-newer-decision', operation: 'task.attachment.remove', payload: { taskId: f.taskId, attachmentId: f.request.attachment.id } }
      : decision === 'delete'
        ? { commandId: 'TEST-newer-decision', operation: 'task.lifecycle', payload: { taskId: f.taskId, action: 'delete' } }
        : { commandId: 'TEST-newer-decision', operation: 'task.update', payload: { taskId: f.taskId, description: 'TEST newer task decision' } });
    assert.equal(receipt.phase, 'completed');
    const product = readFileSync(f.taskPath), controls = f.controls();
    unlinkSync(f.payloadPath); unlinkSync(f.manifestPath);
    assert.ok((await f.backup.restoreMissing()).held.length > 0);
    assert.equal(existsSync(f.payloadPath), false); assert.equal(existsSync(f.manifestPath), false);
    assert.deepEqual(readFileSync(f.taskPath), product); assert.deepEqual(f.controls(), controls);
  });
}

for (const fault of ['missing-receipt', 'held-receipt', 'malformed-receipt', 'purpose', 'binding', 'metadata'] as const) {
  test(`attachment recovery refuses ${fault} without replacing current evidence`, async t => {
    const f = await completedAttachmentFixture(t); await f.backup.snapshot();
    const commandKey = teamCommandPath(f.receipt.commandId);
    if (fault === 'missing-receipt') unlinkSync(join(f.store.directory, commandKey));
    else if (fault === 'held-receipt') f.store.write(commandKey, { ...f.receipt, phase: 'held' });
    else if (fault === 'malformed-receipt') f.store.write(commandKey, { ...f.receipt, fingerprint: 'TEST-corrupt' });
    else if (fault === 'metadata') {
      const task = JSON.parse(readFileSync(f.taskPath, 'utf8')) as { attachments: { filename: string }[] };
      task.attachments[0]!.filename = 'TEST-current-name.png'; writeFileSync(f.taskPath, JSON.stringify(task));
    } else {
      const manifest = f.store.read<Record<string, unknown>>(f.manifestKey)!;
      f.store.write(f.manifestKey, fault === 'purpose'
        ? { ...manifest, purpose: { kind: 'task', taskId: 'TEST-another-task' } }
        : { ...manifest, binding: { ...f.binding, teamId: 'TEST-another-owner' } });
    }
    const keepManifest = fault === 'purpose' || fault === 'binding';
    const manifest = keepManifest ? readFileSync(f.manifestPath) : undefined;
    const product = readFileSync(f.taskPath), controls = f.controls();
    unlinkSync(f.payloadPath); if (!keepManifest) unlinkSync(f.manifestPath);
    assert.ok((await f.backup.restoreMissing()).held.length > 0);
    assert.equal(existsSync(f.payloadPath), false); assert.equal(existsSync(f.manifestPath), keepManifest);
    if (manifest) assert.deepEqual(readFileSync(f.manifestPath), manifest);
    assert.deepEqual(readFileSync(f.taskPath), product); assert.deepEqual(f.controls(), controls);
  });
}

for (const conflict of ['payload', 'manifest', 'archive-payload'] as const) {
  test(`attachment recovery preserves conflicting ${conflict} bytes and creates no counterpart`, async t => {
    const f = await completedAttachmentFixture(t); await f.backup.snapshot();
    let target = conflict === 'payload' ? f.payloadPath : f.manifestPath;
    if (conflict === 'archive-payload') {
      const directory = join(f.roots.backups, 'teams', f.binding.teamName, 'host-attachments', f.reference.artifactId);
      const payloads = fs.readdirSync(directory).filter(name => name.endsWith('.bin'));
      assert.equal(payloads.length, 1); target = join(directory, payloads[0]!);
    }
    const bytes = Buffer.from('TEST conflicting bytes'); writeFileSync(target, bytes);
    if (conflict !== 'payload') unlinkSync(f.payloadPath);
    if (conflict !== 'manifest') unlinkSync(f.manifestPath);
    assert.ok((await f.backup.restoreMissing()).held.length > 0);
    assert.deepEqual(readFileSync(target), bytes);
    assert.equal(existsSync(f.payloadPath), conflict === 'payload');
    assert.equal(existsSync(f.manifestPath), conflict === 'manifest');
  });
}

for (const change of ['hardlink', 'junction', 'replaced-ancestor'] as const) {
  test(`attachment recovery refuses ${change} custody without publishing into a replacement`, async t => {
    const f = await completedAttachmentFixture(t); await f.backup.snapshot();
    const parent = dirname(f.payloadPath), detached = join(f.root, 'TEST-detached-artifact'), outside = join(f.root, 'TEST-outside');
    unlinkSync(f.manifestPath); let replaced = false;
    if (change === 'hardlink') fs.linkSync(f.payloadPath, outside);
    else {
      unlinkSync(f.payloadPath);
      if (change === 'junction') { renameSync(parent, detached); mkdirSync(outside); symlinkSync(outside, parent, 'junction'); }
      else {
        const open = fs.openSync;
        t.mock.method(fs, 'openSync', ((path, flags, mode) => {
          const exclusive = flags === 'wx' || (typeof flags === 'number' && (flags & fs.constants.O_EXCL) !== 0);
          if (!replaced && typeof path === 'string' && dirname(path) === parent && exclusive) {
            replaced = true; renameSync(parent, detached); mkdirSync(parent);
            writeFileSync(join(parent, 'TEST-current-owner'), 'TEST preserve replacement');
          }
          return open(path, flags, mode);
        }) as typeof fs.openSync); syncBuiltinESMExports();
      }
    }
    try { assert.ok((await f.backup.restoreMissing()).held.length > 0); }
    finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
    assert.equal(existsSync(f.manifestPath), false);
    if (change === 'hardlink') {
      assert.deepEqual(readFileSync(outside), NATIVE_MESSAGE_PNG);
      assert.deepEqual(readFileSync(f.payloadPath), NATIVE_MESSAGE_PNG); assert.equal(fs.lstatSync(f.payloadPath).nlink, 2);
    }
    else {
      assert.equal(existsSync(f.payloadPath), false);
      if (change === 'junction') assert.deepEqual(fs.readdirSync(outside), []);
      else { assert.equal(replaced, true); assert.equal(readFileSync(join(parent, 'TEST-current-owner'), 'utf8'), 'TEST preserve replacement'); }
    }
  });
}

for (const fault of ['payload-sync', 'publication-loss'] as const) {
  test(`attachment recovery keeps a partial ${fault} publication uncompleted`, async t => {
    const f = await completedAttachmentFixture(t); await f.backup.snapshot();
    const controls = f.controls(), originalConfig = f.store.read<Record<string, unknown>>('../config.json')!;
    unlinkSync(f.payloadPath); unlinkSync(f.manifestPath);
    const open = fs.openSync, sync = fs.fsyncSync, close = fs.closeSync;
    let payloadFd: number | undefined, flushes = 0, refuse = true;
    t.mock.method(fs, 'openSync', ((path, flags, mode) => {
      const fd = open(path, flags, mode);
      if (path === f.payloadPath && typeof flags === 'number' && (flags & fs.constants.O_RDWR) !== 0) payloadFd = fd;
      return fd;
    }) as typeof fs.openSync);
    t.mock.method(fs, 'closeSync', ((fd: number) => { try { close(fd); } finally { if (fd === payloadFd) payloadFd = undefined; } }) as typeof fs.closeSync);
    t.mock.method(fs, 'fsyncSync', ((fd: number) => {
      if (fd !== payloadFd) return sync(fd);
      flushes++;
      if (fault === 'payload-sync' && refuse) throw Object.assign(new Error('TEST payload fsync failure'), { code: 'EIO' });
      sync(fd);
      if (fault === 'publication-loss') f.store.write('../config.json', { ...originalConfig, _backupIdentityId: 'TEST-replaced-owner' });
    }) as typeof fs.fsyncSync); syncBuiltinESMExports();
    try {
      assert.ok((await f.backup.restoreMissing()).held.length > 0);
      assert.equal(flushes, 1); assert.deepEqual(readFileSync(f.payloadPath), NATIVE_MESSAGE_PNG);
      assert.equal(existsSync(f.manifestPath), false);
      if (fault === 'payload-sync') {
        assert.ok((await f.backup.restoreMissing()).held.length > 0);
        assert.equal(flushes, 2); assert.equal(existsSync(f.manifestPath), false);
        refuse = false;
        assert.deepEqual((await f.backup.restoreMissing()).held, []);
        assert.equal(flushes, 3); assert.equal(f.read()?.base64, f.request.base64);
      } else {
        await assert.rejects(f.backup.restoreMissing());
        assert.equal(f.store.read<{ _backupIdentityId: string }>('../config.json')?._backupIdentityId, 'TEST-replaced-owner');
      }
      assert.deepEqual(f.controls(), controls);
    } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  });
}

for (const changed of [false, true]) {
  test(`a missing source retains its prior attachment archive only with unchanged authority (${changed})`, async t => {
    const f = await completedAttachmentFixture(t); await f.backup.snapshot();
    unlinkSync(f.payloadPath); unlinkSync(f.manifestPath);
    if (changed) assert.equal(f.api.execute({ commandId: 'TEST-new-version', operation: 'task.update',
      payload: { taskId: f.taskId, description: 'TEST changed before next snapshot' } }).phase, 'completed');
    const controls = f.controls(), product = readFileSync(f.taskPath);
    await f.backup.snapshot();
    const result = await f.backup.restoreMissing();
    if (changed) {
      assert.ok(result.held.length > 0);
      assert.equal(existsSync(f.payloadPath), false); assert.equal(existsSync(f.manifestPath), false);
    } else { assert.deepEqual(result.held, []); assert.equal(f.read()?.base64, f.request.base64); }
    assert.deepEqual(readFileSync(f.taskPath), product); assert.deepEqual(f.controls(), controls);
  });
}
