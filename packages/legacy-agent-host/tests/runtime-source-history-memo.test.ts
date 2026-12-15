import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withVerificationPass } from '../dist/adapters/fs/verificationPass.js';

import {
  captureRuntimeSourceStructuralHistory,
  type RuntimeSourceHistoryMemo,
} from '../dist/composition/runtimeSourceGrantAuthority.js';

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
