import assert from 'node:assert/strict';
import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { withCheckBracket, withVerificationPass } from '../dist/adapters/fs/verificationPass.js';
import { FileRuntimeSourceIndex } from '../dist/adapters/profile/FileRuntimeSourceIndex.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { managementDigest } from '../dist/management/identity.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { freezeFileTimes, rewriteInPlace } from './fixtures/same-tick-rewrite.ts';

import {
  captureRuntimeSourceStructuralHistory,
  type RuntimeSourceHistoryMemo,
} from '../dist/composition/runtimeSourceGrantAuthority.js';
import type { StoredRuntimeSourceCommand } from '../dist/management/commandRecords.js';

function ports(signature: () => string | undefined) {
  const calls = { list: 0, read: 0, lost: 0 };
  const memo: RuntimeSourceHistoryMemo = {};
  return {
    calls,
    value: {
      commands: {
        list: () => {
          calls.list++;
          return [];
        },
        read: () => undefined,
      },
      read: () => {
        calls.read++;
        return { schemaVersion: 1 as const, records: [], current: [] };
      },
      stateSignature: signature,
      memo,
      validatePublication: () => undefined,
      assertOriginal: () => undefined,
      loseOriginal: () => {
        calls.lost++;
      },
    },
  };
}

test('an unchanged file-state signature reuses the validated history snapshot', () => {
  const p = ports(() => 'state-1');
  const history = captureRuntimeSourceStructuralHistory(p.value);
  history.assertCurrent();
  history.assertCurrent();
  assert.equal(p.calls.list, 1);
  assert.equal(p.calls.read, 1);
});

test('inside a check bracket the history is read once, and the closing phase reads it again', () => {
  const p = ports(() => undefined);
  const history = captureRuntimeSourceStructuralHistory(p.value);
  const before = p.calls.list;
  withCheckBracket(() => {
    history.assertCurrent();
    history.assertCurrent();
    history.assertCurrent();
  });
  // One full observation inside plus one closing observation; outside a bracket every call reads.
  assert.equal(p.calls.list - before, 2);
  history.assertCurrent();
  assert.equal(p.calls.list - before, 3);
});

test('observeCurrent is never skipped by a bracket and returns the live current pointer', () => {
  const p = ports(() => undefined);
  let current: { revision: string }[] = [];
  p.value.read = () => ({ schemaVersion: 1 as const, records: [], current }) as never;
  const history = captureRuntimeSourceStructuralHistory(p.value);
  withCheckBracket(() => {
    history.assertCurrent();
    current = [{ revision: 'published-inside-bracket' }];
    // A repeat of assertCurrent is skipped, but a pointer comparison must see the new index.
    history.assertCurrent();
    assert.deepEqual(history.observeCurrent().current, current);
  });
});

test('a history that changed inside a check bracket is refused by the closing phase', () => {
  const p = ports(() => undefined);
  let records: unknown[] = [];
  p.value.read = () => ({ schemaVersion: 1 as const, records, current: [] }) as never;
  const history = captureRuntimeSourceStructuralHistory(p.value);
  assert.throws(() =>
    withCheckBracket(() => {
      history.assertCurrent();
      records = [{ commandId: 'forged' }];
      // The repeat is skipped, so only the closing observation can see the change.
      history.assertCurrent();
    })
  );
  assert.equal(p.calls.lost, 1);
});

test('a changed or unprovable file state is always read and validated in full', () => {
  let signature: string | undefined = 'state-1';
  const p = ports(() => signature);
  const history = captureRuntimeSourceStructuralHistory(p.value);
  signature = 'state-2';
  history.assertCurrent();
  assert.equal(p.calls.list, 2);
  signature = undefined;
  history.assertCurrent();
  history.assertCurrent();
  assert.equal(p.calls.list, 4);
});

test('a state that changes while the history is being read is not remembered', () => {
  let reads = 0;
  const p = ports(() => `state-${reads}`);
  p.value.read = () => {
    reads++;
    return { schemaVersion: 1 as const, records: [], current: [] };
  };
  const history = captureRuntimeSourceStructuralHistory(p.value);
  // The signature moved between the two samples around each read, so nothing was ever kept.
  assert.equal(p.value.memo.value, undefined);
  history.assertCurrent();
  assert.equal(p.value.memo.value, undefined);
  assert.equal(p.calls.list, 2);
});

test('a state that changes while the history is being read is not remembered inside one verification pass', () => {
  let reads = 0;
  const p = ports(() => `state-${reads}`);
  p.value.read = () => {
    reads++;
    return { schemaVersion: 1 as const, records: [], current: [] };
  };
  withVerificationPass(() => {
    const history = captureRuntimeSourceStructuralHistory(p.value);
    assert.equal(p.value.memo.value, undefined);
    history.assertCurrent();
    assert.equal(p.value.memo.value, undefined);
    assert.equal(p.calls.list, 2);
  });
});

function sourceReceipt(commandId: string): StoredRuntimeSourceCommand {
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
    phase: 'prepared',
    publicationJson: '{}',
  };
}

const receiptBytes = (body: StoredRuntimeSourceCommand) =>
  JSON.stringify({ ...body, digest: managementDigest(body) });

/** Keep every file of this test inside the racy window however slowly it runs. */
function insideRacyWindow(t: TestContext, path: string): void {
  const ctimeMs = Number(lstatSync(path, { bigint: true }).ctimeNs / 1_000_000n);
  t.mock.method(Date, 'now', () => ctimeMs + 10);
}

test('a racy runtime source index counts only with the exact bytes of its last completed read', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-index-racy-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const index = new FileRuntimeSourceIndex(root, () => undefined);
  const path = join(root, 'runtime-sources', 'index.json');
  const body = { schemaVersion: 1, records: [], current: [] };
  const document = JSON.stringify({ ...body, digest: runtimeDigest(body) });
  writeFileSync(path, document.replace('"records":', '"records": '), { mode: 0o600 });
  insideRacyWindow(t, path);
  assert.equal(index.stateSignature(), undefined, 'not read yet');
  index.read();
  const read = index.stateSignature();
  assert.ok(read);
  assert.equal(index.stateSignature(), read);

  // Same inode, size and timestamps: only the bytes tell these rewrites apart.
  const restore = freezeFileTimes(path);
  t.after(restore);
  // A full read holds an index readable by others or linked elsewhere; equal times cannot hide it.
  chmodSync(path, 0o640);
  assert.notEqual(index.stateSignature(), read);
  chmodSync(path, 0o600);
  assert.equal(index.stateSignature(), read);
  linkSync(path, join(root, 'TEST-index-link'));
  assert.notEqual(index.stateSignature(), read);
  unlinkSync(join(root, 'TEST-index-link'));
  assert.equal(index.stateSignature(), read);
  rewriteInPlace(path, document.replace('"current":', '"current": '));
  assert.equal(index.stateSignature(), undefined, 'the same document in other bytes is unread');
  index.read();
  assert.ok(index.stateSignature());
  const other = { schemaVersion: 2, records: [], current: [] };
  rewriteInPlace(
    path,
    JSON.stringify({ ...other, digest: runtimeDigest(other) }).replace('"records":', '"records": ')
  );
  assert.equal(index.stateSignature(), undefined);
  assert.throws(() => index.read(), 'a document this owner never published is refused');
  assert.equal(index.stateSignature(), undefined);
  // A reader that decoded the other document never shares a signature with the first one.
  const reader = new FileRuntimeSourceIndex(root, () => undefined);
  reader.read();
  const otherSignature = reader.stateSignature();
  assert.ok(otherSignature);
  assert.notEqual(otherSignature, read, 'equal timestamps, other document');
});

test('the history memo is never served for receipt content changed inside one timestamp tick', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-history-racy-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new FileManagementCommandStore(root);
  const index = new FileRuntimeSourceIndex(root, () => undefined);
  const original = sourceReceipt('TEST-history');
  // Equal length, so an in-place rewrite keeps inode and size; only phase and hold differ.
  const changed = { ...original, phase: 'verifying' as const, resourceHeld: true };
  const path = join(root, 'management-commands', managementDigest(original.commandId) + '.json');
  writeFileSync(path, receiptBytes(original), { mode: 0o600 });
  insideRacyWindow(t, path);
  let lists = 0;
  let beforeList: (() => void) | undefined;
  let afterRead: (() => void) | undefined;
  const memo: RuntimeSourceHistoryMemo = {};
  const remembered = () => memo.value;
  const ports = {
    commands: {
      list: () => {
        lists++;
        beforeList?.();
        return store.list();
      },
      read: (commandId: string) => {
        const row = store.read(commandId);
        afterRead?.();
        return row;
      },
    },
    read: () => index.read(),
    stateSignature: () => {
      const indexState = index.stateSignature();
      const commandState = store.stateSignature();
      return indexState === undefined || commandState === undefined
        ? undefined
        : `${indexState}#${commandState}`;
    },
    memo,
    validatePublication: () => undefined,
    assertOriginal: () => undefined,
    loseOriginal: () => undefined,
  };
  const history = captureRuntimeSourceStructuralHistory(ports);
  assert.equal(remembered(), undefined, 'nothing was decoded before the first read');
  history.assertCurrent();
  assert.ok(remembered(), 'the decoded racy state is remembered');
  history.assertCurrent();
  assert.equal(lists, 2, 'an unchanged racy state is served from the memo');

  const restore = freezeFileTimes(path);
  t.after(restore);
  rewriteInPlace(path, receiptBytes(changed));
  history.assertCurrent();
  assert.equal(lists, 3, 'equal timestamps with other bytes read again');

  // The read sees the original bytes while the file holds the change before and after it.
  beforeList = () => rewriteInPlace(path, receiptBytes(original));
  afterRead = () => rewriteInPlace(path, receiptBytes(changed));
  history.assertCurrent();
  beforeList = afterRead = undefined;
  assert.equal(lists, 4);
  history.assertCurrent();
  assert.equal(lists, 5, 'a read that saw other bytes than its brackets is never remembered');
  history.assertCurrent();
  history.assertCurrent();
  assert.equal(lists, 6, 'the bytes decoded last are remembered once proven again');
  assert.equal(remembered()?.rows[0]?.phase, 'verifying');
  restore();

  // A write by the same owner is never covered by bytes decoded before it.
  store.write(original);
  history.assertCurrent();
  assert.equal(lists, 7);
});

test('a receipt that changed and came back between list and read is held, never remembered', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-history-aba-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new FileManagementCommandStore(root);
  const index = new FileRuntimeSourceIndex(root, () => undefined);
  const original = sourceReceipt('TEST-history');
  const changed = { ...original, phase: 'verifying' as const, resourceHeld: true };
  const path = join(root, 'management-commands', managementDigest(original.commandId) + '.json');
  writeFileSync(path, receiptBytes(original), { mode: 0o600 });
  insideRacyWindow(t, path);
  const restore = freezeFileTimes(path);
  t.after(restore);
  let beforeList: (() => void) | undefined;
  let afterList: (() => void) | undefined;
  const memo: RuntimeSourceHistoryMemo = {};
  const history = captureRuntimeSourceStructuralHistory({
    commands: {
      list: () => {
        beforeList?.();
        const rows = [...store.list()];
        afterList?.();
        return rows;
      },
      read: (commandId: string) => store.read(commandId),
    },
    read: () => index.read(),
    stateSignature: () => {
      const indexState = index.stateSignature();
      const commandState = store.stateSignature();
      return indexState === undefined || commandState === undefined
        ? undefined
        : `${indexState}#${commandState}`;
    },
    memo,
    validatePublication: () => undefined,
    assertOriginal: () => undefined,
    loseOriginal: () => undefined,
  });
  history.assertCurrent();
  assert.ok(memo.value, 'the original receipt is remembered');
  // An expired snapshot makes the next check read in full under the still valid signature of P.
  memo.at = 0;
  beforeList = () => rewriteInPlace(path, receiptBytes(changed));
  afterList = () => rewriteInPlace(path, receiptBytes(original));
  assert.throws(() => history.assertCurrent(), { code: 'held' });
  assert.equal(memo.value, undefined, 'the listed X is never remembered under the signature of P');
});
