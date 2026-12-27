import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findIpcPair, linuxIpcEndpoints, macIpcEndpoints } from './desktop-ipc-pair.ts';

test('Mac IPC pair is symmetric and unique', () => {
  const sample = ['p101', 'f7', 'tunix', 'd0xabc', 'n->0xdef', 'p102', 'f3', 'tunix', 'd0xdef', 'n->0xabc'].join('\n');
  assert.equal(findIpcPair(macIpcEndpoints(sample, [101, 102]), 101, 102), '7/0xdef/0xabc');
  assert.equal(findIpcPair(macIpcEndpoints(sample.replace('n->0xabc', 'n->0x999'), [101, 102]), 101, 102), undefined);
  assert.equal(findIpcPair(macIpcEndpoints(sample.replace('f3', 'f4'), [101, 102]), 101, 102), undefined);
  assert.throws(() => macIpcEndpoints(sample + '\nxunknown', [101, 102]));
});
test('Linux peer inodes refuse cross-peer and duplicates', () => {
  const rows = [
    'u_str ESTAB 0 0 * 707037059 * 707037060 users:(("MainThread",pid=101,fd=21)) <->',
    'u_str ESTAB 0 0 * 707037060 * 707037059 users:(("MainThread",pid=102,fd=3)) <->',
  ].join('\n');
  const entries = linuxIpcEndpoints(rows);
  assert.equal(findIpcPair(entries, 101, 102), '21/707037060/707037059');
  assert.equal(findIpcPair(entries, 103, 102), undefined);
  assert.equal(findIpcPair([...entries, entries[0]!], 101, 102), undefined);
  assert.equal(findIpcPair(linuxIpcEndpoints(rows.replace('707037059 users', '707037061 users')), 101, 102), undefined);
});
