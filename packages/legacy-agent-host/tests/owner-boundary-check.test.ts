import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  boundaryCheck,
  boundaryCurrent,
  physicalCheckCount,
  withPhysicalChecks,
} from '../dist/adapters/fs/ownerBoundaryCheck.js';
import { noteOriginalWrite } from '../dist/adapters/fs/verificationPass.js';
import { withPhysicalOriginalChecks } from '../dist/composition/originalCheckRegion.js';

/** One owner original on disk and the physical check of its captured content. */
function original() {
  const root = mkdtempSync(join(tmpdir(), 'owner-boundary-'));
  const file = join(root, 'header.json');
  writeFileSync(file, 'original');
  const captured = readFileSync(file, 'utf8');
  let reads = 0;
  const physical = () => {
    reads++;
    if (readFileSync(file, 'utf8') !== captured) throw new Error('replaced');
  };
  const replace = () => {
    writeFileSync(join(root, 'next.json'), 'replacement');
    renameSync(join(root, 'next.json'), file);
  };
  return { reads: () => reads, physical, replace, close: () => rmSync(root, { recursive: true }) };
}

test('nested calls between boundaries compare only in-process state', () => {
  const owner = original();
  let memory = 0;
  const check = boundaryCheck(owner.physical, () => {
    memory++;
  });
  const before = physicalCheckCount();
  check();
  for (let index = 0; index < 50; index++) check();
  assert.equal(owner.reads(), 1);
  assert.equal(memory, 50);
  assert.equal(physicalCheckCount() - before, 1);
  owner.close();
});

test('the closing check stays physical and catches a replacement made after an await', async () => {
  for (const closing of [withPhysicalChecks, withPhysicalOriginalChecks]) {
    const owner = original();
    const check = boundaryCheck(owner.physical);
    check();
    await new Promise((resolve) => setTimeout(resolve, 1));
    owner.replace();
    // A nested port after the await does not see it: that is the accepted trade-off.
    check();
    assert.equal(owner.reads(), 1);
    // The closing check before the effect does, and does not reuse the entry verdict.
    assert.throws(() => closing(check), /replaced/);
    assert.equal(owner.reads(), 2);
    owner.close();
  }
});

test('a closing check forces nested boundary checks it calls to observe again', () => {
  const owner = original();
  const inner = boundaryCheck(owner.physical);
  const outer = boundaryCheck(() => inner());
  outer();
  assert.equal(owner.reads(), 1);
  owner.replace();
  outer();
  assert.equal(owner.reads(), 1);
  assert.throws(() => withPhysicalChecks(outer), /replaced/);
  assert.equal(owner.reads(), 2);
  owner.close();
});

test('a refusal is never remembered and the next call checks physically again', () => {
  const owner = original();
  let refuse = false;
  const check = boundaryCheck(() => {
    owner.physical();
    if (refuse) throw new Error('refused');
  });
  check();
  refuse = true;
  assert.throws(() => withPhysicalChecks(check), /refused/);
  assert.throws(() => check(), /refused/);
  assert.equal(owner.reads(), 3);
  refuse = false;
  check();
  check();
  assert.equal(owner.reads(), 4);

  let current = true;
  const guard = boundaryCurrent(() => current);
  assert.equal(guard(), true);
  current = false;
  assert.equal(withPhysicalChecks(guard), false);
  current = true;
  assert.equal(guard(), true);
  owner.close();
});

test('an in-memory refusal also leaves the next call physical', () => {
  const owner = original();
  let snapshot = true;
  const check = boundaryCheck(owner.physical, () => {
    if (!snapshot) throw new Error('snapshot');
  });
  check();
  snapshot = false;
  assert.throws(() => check(), /snapshot/);
  snapshot = true;
  check();
  assert.equal(owner.reads(), 2);
  owner.close();
});

test('an in-process authority write makes the next nested call physical', () => {
  const owner = original();
  const check = boundaryCheck(owner.physical);
  check();
  check();
  noteOriginalWrite();
  check();
  check();
  assert.equal(owner.reads(), 2);
  owner.close();
});

test('a native probe claim is refused when its original changed during nested preparation', async () => {
  const { FileManagementCommandStore } =
    await import('../dist/adapters/providers/FileManagementCommandStore.js');
  const { ModelProbeOwner } = await import('../dist/management/ModelProbeOwner.js');
  const { ManagementResourceFence } = await import('../dist/management/ManagementResourceFence.js');
  const input = (commandId: string) => ({
    commandId,
    profileId: 'TEST-profile',
    configRevision: 'TEST-revision',
    providerId: 'TEST-provider',
    modelId: 'TEST-model',
    context: '1'.repeat(64),
  });
  for (const replaced of [false, true]) {
    const owner = original();
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'owner-boundary-probe-')));
    const store = new FileManagementCommandStore(root);
    let nested = 0;
    const probes = new ModelProbeOwner({
      store,
      fence: new ManagementResourceFence(store.list()),
      assertWriter() {},
      select: () => ({
        profileId: 'TEST-profile',
        configRevision: 'TEST-revision',
        selectionDigest: '2'.repeat(64),
        resourceId: '3'.repeat(64),
      }),
      prepare: (_input: unknown, current: () => boolean) => {
        // Nested preparation reads: in-process state only, even after the original changed.
        if (replaced) owner.replace();
        for (let index = 0; index < 20; index++) {
          nested++;
          assert.equal(current(), true);
        }
        return { timeoutMs: 30_000, run: async () => false, close: async () => true };
      },
    });
    const guard = boundaryCurrent(() => {
      owner.physical();
      return true;
    });
    const commandId = `TEST-boundary-${replaced}`;
    if (replaced) {
      assert.throws(() => probes.start(input(commandId), guard), { code: 'held' });
      assert.equal(store.read(commandId), undefined);
    } else assert.equal(probes.start(input(commandId), guard).phase, 'running');
    // Physical reads: entry, the closing check before the durable claim and, once claimed, the
    // check before the native run starts. The nested preparation reads add none.
    assert.equal(nested, 20);
    assert.equal(owner.reads(), replaced ? 2 : 3);
    await probes.close().catch(() => {});
    rmSync(root, { recursive: true, force: true });
    owner.close();
  }
});

test('a verdict during which the process wrote an original is not kept', () => {
  const owner = original();
  let write = true;
  const check = boundaryCheck(() => {
    owner.physical();
    if (write) noteOriginalWrite();
  });
  check();
  write = false;
  check();
  check();
  assert.equal(owner.reads(), 2);
  owner.close();
});

test('a restore member preparation is not installed when its profile changed after an await', async (t) => {
  const { prepareRuntimeSelectedMembers } = await import('../dist/composition/resolveRuntimeControlEntry.js');
  const { PreparedRuntimeProfileIdentity } = await import('../dist/composition/PreparedRuntimeRecipeTemplates.js');
  t.mock.method(PreparedRuntimeProfileIdentity, 'readMemberPairs', () => ({}));
  const binding = { teamId: 'TEST-team', runId: 'TEST-run', memberId: 'TEST-member' };
  for (const replaced of [false, true]) {
    const profile = original();
    let nested = 0,
      installed = 0,
      retained: (() => void) | undefined;
    const team = { owner: {} };
    const observation = {
      team, binding, profile: {}, profilePairs: undefined, config: {}, delivery: {},
      assertOriginal() {},
      assertProfileIdentity: profile.physical,
    };
    const preparation = prepareRuntimeSelectedMembers({
      team, teamId: binding.teamId, launchId: binding.runId, bindings: [binding],
      rows: [{
        observation,
        async prepare(preparing: () => void) {
          retained = preparing;
          for (let index = 0; index < 20; index++) {
            nested++;
            preparing();
          }
          await new Promise((resolve) => setImmediate(resolve));
          if (replaced) profile.replace();
          preparing(); // Nested after the await: the closing check before install sees it.
          return { binding };
        },
      }],
      readQualified: () => undefined,
      assertPreparationCurrent() {},
      install: () => {
        installed++;
      },
    } as never);
    if (replaced) await assert.rejects(preparation, /replaced/);
    else await preparation;
    assert.equal(installed, replaced ? 0 : 1);
    assert.equal(nested, 20);
    // Physical reads: the entry check and the closing check before install.
    assert.equal(profile.reads(), 2);
    // A guard kept by the prepared member after the operation checks physically again.
    if (!replaced) {
      retained!();
      assert.equal(profile.reads(), 3);
    }
    profile.close();
  }
});
