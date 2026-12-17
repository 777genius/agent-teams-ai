import assert from 'node:assert/strict';
import { lstatSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';

import { readUnchangedFileBytes } from '../dist/adapters/fs/unchangedFileBytes.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { managementDigest } from '../dist/management/identity.js';
import { freezeFileTimes, rewriteInPlace } from './fixtures/same-tick-rewrite.ts';
import type { StoredRuntimeSourceCommand } from '../dist/management/commandRecords.js';

function command(commandId: string, phase: 'prepared' | 'published'): StoredRuntimeSourceCommand {
  return {
    schemaVersion: 1,
    kind: 'runtime.source',
    commandId,
    profileId: 'TEST-profile',
    configRevision: 'TEST-config',
    providerId: 'codex',
    fingerprint: 'a'.repeat(64),
    selectionDigest: 'b'.repeat(64),
    resourceId: 'c'.repeat(64),
    sourceId: 'c'.repeat(64),
    revision: 'd'.repeat(64),
    expectedRevision: 'b'.repeat(64),
    resourceHeld: false,
    phase,
    publicationJson: '{}',
  };
}

function write(root: string, body: StoredRuntimeSourceCommand): string {
  const path = join(root, 'management-commands', managementDigest(body.commandId) + '.json');
  writeFileSync(path, JSON.stringify({ ...body, digest: managementDigest(body) }), { mode: 0o600 });
  return path;
}

test('a receipt signature needs a verified, settled file and changes with its content', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-receipt-signature-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new FileManagementCommandStore(root);
  const body = command('TEST-command', 'prepared');
  const path = write(root, body);

  // Nothing has been verified yet, and a file changed moments ago is never trusted.
  assert.equal(store.receiptSignature('TEST-command'), undefined);
  store.read('TEST-command');
  assert.equal(store.receiptSignature('TEST-command'), undefined);

  await delay(1200);
  store.read('TEST-command');
  const first = store.receiptSignature('TEST-command');
  assert.ok(first);
  assert.equal(store.receiptSignature('TEST-command'), first);

  // A rewritten receipt is a different file identity, so the earlier signature can never match it.
  write(root, command('TEST-command', 'published'));
  assert.notEqual(store.receiptSignature('TEST-command'), first);
  assert.equal(store.receiptSignature('TEST-missing'), undefined);
  void path;
});

test('a receipt directory signature needs settled files and changes with its content', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-receipt-state-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new FileManagementCommandStore(root);
  assert.equal(store.stateSignature(), '');
  write(root, command('TEST-one', 'prepared'));
  // A receipt written moments ago could still change inside one timestamp tick.
  assert.equal(store.stateSignature(), undefined);

  await delay(1200);
  const first = store.stateSignature();
  assert.ok(first);
  assert.equal(store.stateSignature(), first);

  write(root, command('TEST-two', 'prepared'));
  assert.equal(store.stateSignature(), undefined);
  await delay(1200);
  assert.notEqual(store.stateSignature(), first);
});

test('a receipt inside the racy window counts only with the exact bytes this store decoded', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-receipt-racy-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new FileManagementCommandStore(root);
  const original = command('TEST-racy', 'prepared');
  const path = write(root, original);
  const ctimeMs = Number(lstatSync(path, { bigint: true }).ctimeNs / 1_000_000n);
  // Keep every receipt inside the racy window however slowly this test runs.
  t.mock.method(Date, 'now', () => ctimeMs + 10);
  assert.equal(store.stateSignature(), undefined, 'never decoded by this store');
  [...store.list()];
  const decoded = store.stateSignature();
  assert.ok(decoded);
  assert.equal(store.stateSignature(), decoded);

  // Same inode, size and timestamps: only the content tells this rewrite apart.
  const restore = freezeFileTimes(path);
  t.after(restore);
  const changed = { ...original, phase: 'verifying' as const, resourceHeld: true };
  rewriteInPlace(path, JSON.stringify({ ...changed, digest: managementDigest(changed) }));
  assert.equal(store.stateSignature(), undefined, 'bytes differ from the last decode');
  [...store.list()];
  const redecoded = store.stateSignature();
  assert.ok(redecoded);
  assert.notEqual(redecoded, decoded, 'equal timestamps, different content');
  restore();

  // A write by this store is not covered by the bytes it decoded before writing.
  store.write(original);
  assert.equal(store.stateSignature(), undefined);
  [...store.list()];
  assert.ok(store.stateSignature());
});

test('racy content is read only from the exact file its lstat described', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-unchanged-bytes-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'TEST-file');
  writeFileSync(path, 'TEST-one', { mode: 0o600 });
  const described = lstatSync(path, { bigint: true });
  assert.equal(readUnchangedFileBytes(path, described, 64)?.toString(), 'TEST-one');
  assert.equal(readUnchangedFileBytes(path, described, 4), undefined, 'over its bound');
  // Equal length, other content and timestamps: no longer the file that lstat described.
  writeFileSync(path, 'TEST-two');
  utimesSync(path, 1, 1);
  assert.equal(readUnchangedFileBytes(path, described, 64), undefined);
});

for (const mode of ['replacement', 'missing'] as const) {
  test('verified receipt byte budget is reclaimed after ' + mode, (t) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-receipt-budget-')));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const store = new FileManagementCommandStore(root);
    const now = Date.now;
    // Model settled files without waiting a second per write. Real filesystem identities
    // and the production byte budget, decode and signature checks remain in use.
    t.mock.method(Date, 'now', () => now() + 2000);
    const commandId = 'TEST-budget';
    for (let revision = 0; revision < 5; revision++) {
      const body = {
        ...command(commandId, 'prepared'),
        publicationJson: JSON.stringify({ TEST: '"'.repeat(600_000 + revision) }),
      };
      const path = write(root, body);
      assert.ok(
        Buffer.byteLength(JSON.stringify({ ...body, digest: managementDigest(body) })) > 2 * 1024 * 1024
      );
      assert.equal(store.receiptSignature(commandId), undefined);
      assert.deepEqual(store.read(commandId), body);
      assert.ok(store.receiptSignature(commandId), 'the verified entry fits the existing byte budget');
      if (mode === 'missing') {
        rmSync(path);
        assert.equal(store.read(commandId), undefined);
      }
    }
  });
}
