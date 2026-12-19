import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { existsSync, promises as fsPromises, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ReviewApplier } from '../dist/review/apply/index.js';
import {
  atomicCreateAsync,
  atomicWriteAsync,
  executeReviewFileTransaction,
  finalizeReviewFileTransaction,
  inspectReviewFileTransaction,
  prepareReviewFileTransaction,
} from '../dist/review/io/index.js';
import { renameWithRetry } from '../dist/review/io/atomicPersistence.js';
import type { TestContext } from 'node:test';
import type { FileChangeWithContent } from '../dist/contracts.js';

function gate() {
  let entered!: () => void, release!: () => void;
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    async revokeAtHook(effect: Promise<unknown>, revoke: () => void) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          ready,
          effect.then(() => { throw new Error('Operation completed before expected publication hook'); }),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(new Error('Expected publication hook was not reached')), 5_000);
          }),
        ]);
        revoke();
      } finally {
        if (timer) clearTimeout(timer);
        release(); // Always unblock the original operation, including early refusal/failure.
      }
    },
    release,
    wait: async () => {
      entered();
      await pending;
    },
  };
}
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'TEST-review-authority-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'work.txt');
  await writeFile(file, 'after\n');
  let current = true;
  const authority = {
    assertCurrent() {
      if (!current) throw new Error('TEST captured authority revoked');
    },
  };
  return {
    root,
    file,
    authority,
    revoke: () => {
      current = false;
    },
    restore: () => {
      current = true;
    },
  };
}
test('captured Applier guard after awaited WAL staging prevents a new disk publication', async (t) => {
  const f = await fixture(t),
    staged = gate();
  const applier = new ReviewApplier(f.authority);
  const file: FileChangeWithContent = {
    filePath: f.file,
    relativePath: 'work.txt',
    snippets: [{
      toolUseId: 'TEST-authority-ledger-edit', filePath: f.file, toolName: 'Edit',
      type: 'edit', oldString: 'before\n', newString: 'after\n', replaceAll: false,
      timestamp: '2026-10-23T00:00:00Z', isError: false,
      ledger: {
        eventId: 'TEST-authority-ledger-edit', source: 'ledger-exact', confidence: 'high',
        originalFullContent: 'before\n', modifiedFullContent: 'after\n', operation: 'modify',
        beforeHash: createHash('sha256').update('before\n').digest('hex'),
        afterHash: createHash('sha256').update('after\n').digest('hex'),
        beforeState: { exists: true }, afterState: { exists: true },
      },
    }],
    linesAdded: 1,
    linesRemoved: 1,
    isNewFile: false,
    originalFullContent: 'before\n',
    modifiedFullContent: 'after\n',
    contentSource: 'ledger-exact',
  };
  const pending = applier.applyReviewDecisions(
    {
      teamName: 'test-authority',
      decisions: [{ filePath: f.file, fileDecision: 'rejected', hunkDecisions: {} }],
    },
    new Map([[f.file, file]]),
    { checkpointDiskTransitions: staged.wait }
  );
  await staged.revokeAtHook(pending, f.revoke);
  const result = await pending;
  assert.equal(result.applied, 0);
  assert.ok(result.errors.length > 0);
  assert.equal(await readFile(f.file, 'utf8'), 'after\n');
});
test('revocation during before-detach await preserves original source bytes', async (t) => {
  const f = await fixture(t),
    staged = gate();
  const transaction = await prepareReviewFileTransaction(
    {
      kind: 'replace',
      sourcePath: f.file,
      targetPath: f.file,
      expectedContent: 'after\n',
      nextContent: 'before\n',
    },
    f.authority
  );
  const pending = executeReviewFileTransaction(transaction, {
    ...f.authority,
    beforeDetach: staged.wait,
  });
  await staged.revokeAtHook(pending, f.revoke);
  await assert.rejects(pending, /authority revoked/);
  assert.equal(await readFile(f.file, 'utf8'), 'after\n');
});
test('revocation after an accepted detach stays partial; original transaction can resume without replacement intent', async (t) => {
  const f = await fixture(t),
    staged = gate();
  const target = join(f.root, 'renamed.txt');
  const transaction = await prepareReviewFileTransaction(
    {
      kind: 'move',
      sourcePath: f.file,
      targetPath: target,
      expectedContent: 'after\n',
      nextContent: 'before\n',
    },
    f.authority
  );
  const pending = executeReviewFileTransaction(transaction, {
    ...f.authority,
    beforePublish: staged.wait,
  });
  await staged.revokeAtHook(pending, f.revoke);
  await assert.rejects(pending, /authority revoked/);
  assert.equal(existsSync(f.file), false);
  assert.equal(existsSync(target), false);
  assert.equal(await inspectReviewFileTransaction(transaction), 'detached');
  f.restore();
  await executeReviewFileTransaction(transaction, f.authority);
  assert.equal(await readFile(target, 'utf8'), 'before\n');
  assert.equal(await inspectReviewFileTransaction(transaction), 'published');
});
test('guard-only rename publishes in the same turn as the final authority check', async (t) => {
  const f = await fixture(t);
  const next = join(f.root, 'next.txt');
  await writeFile(next, 'new bytes\n');
  const asynchronous = t.mock.method(fsPromises, 'rename', async () => {
    throw new Error('guarded rename must not use asynchronous publication');
  });
  await renameWithRetry(next, f.file, undefined, f.authority.assertCurrent);
  assert.equal(asynchronous.mock.callCount(), 0);
  assert.equal(readFileSync(f.file, 'utf8'), 'new bytes\n');
  assert.equal(existsSync(next), false);
});

test('atomic replace cannot publish after staging revocation and cleanup preserves an external temp replacement', async (t) => {
  const f = await fixture(t),
    staged = gate();
  const pending = atomicWriteAsync(f.file, 'new bytes\n', {
    ...f.authority,
    beforeCommit: staged.wait,
  });
  let temp = '';
  await staged.revokeAtHook(pending, () => {
    temp = join(f.root, readdirSync(f.root).find((name) => name.startsWith('.tmp.'))!);
    unlinkSync(temp);
    writeFileSync(temp, 'TEST external replacement\n');
    f.revoke();
  });
  await assert.rejects(pending, /authority revoked/);
  assert.equal(await readFile(f.file, 'utf8'), 'after\n');
  assert.equal(await readFile(temp, 'utf8'), 'TEST external replacement\n');
});
test('guarded create rechecks after actual temp write and leaves an external replacement alone', async (t) => {
  const f = await fixture(t),
    target = join(f.root, 'new.txt');
  let external: string | undefined;
  await assert.rejects(
    atomicCreateAsync(target, 'new bytes\n', {
      assertCurrent() {
        f.authority.assertCurrent();
        const temp = readdirSync(f.root).find((name) => name.startsWith('.review-create.'));
        if (!temp) return;
        const path = join(f.root, temp);
        if (readFileSync(path, 'utf8') !== 'new bytes\n') return;
        unlinkSync(path);
        writeFileSync(path, 'TEST external replacement\n');
        external = path;
        f.revoke();
        f.authority.assertCurrent();
      },
    }),
    /authority revoked/
  );
  assert.equal(existsSync(target), false);
  assert.ok(external);
  assert.equal(await readFile(external, 'utf8'), 'TEST external replacement\n');
});
test('finalization refuses a raced artifact replacement instead of unlinking the replacement', async (t) => {
  const f = await fixture(t);
  const transaction = await prepareReviewFileTransaction(
    {
      kind: 'replace',
      sourcePath: f.file,
      targetPath: f.file,
      expectedContent: 'after\n',
      nextContent: 'before\n',
    },
    f.authority
  );
  await executeReviewFileTransaction(transaction, f.authority);
  const dir = join(
    f.root,
    (await readdir(f.root)).find((name) => name.startsWith('.review-txn-'))!
  );
  const artifact = join(dir, 'after.tmp');
  const pending = finalizeReviewFileTransaction(transaction, f.authority);
  unlinkSync(artifact);
  writeFileSync(artifact, 'TEST external replacement\n');
  await assert.rejects(pending);
  assert.equal(await readFile(artifact, 'utf8'), 'TEST external replacement\n');
  assert.equal(await readFile(f.file, 'utf8'), 'before\n');
});
