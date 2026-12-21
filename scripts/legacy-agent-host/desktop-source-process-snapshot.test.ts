import assert from 'node:assert/strict';
import test from 'node:test';
import { assertDesktopSourceChildClassified, assertStableDesktopSourceChildren } from './desktop-source-process-snapshot.ts';

test('a child appearing only in the second ps snapshot cannot pass the census', () => {
  const child = { pid: 20, parentPid: 10, groupId: 20, birth: 'ps birth', command: 'bun' };
  assert.doesNotThrow(() => assertStableDesktopSourceChildren(10, [], [], [], []));
  assert.throws(() => assertStableDesktopSourceChildren(10, [], [child], [], []),
    /complete direct Host children stable across ps snapshots/);
});

test('kernel birth changes cannot pass even when ps snapshots match', () => {
  const child = { pid: 20, parentPid: 10, groupId: 20, birth: 'ps birth', command: 'bun' };
  const identity = { pid: 20, ppid: 10, group: 20, birth: '100' };
  assert.throws(() => assertStableDesktopSourceChildren(10, [child], [child], [identity],
    [{ ...identity, birth: '101' }]), /complete direct Host children stable across kernel snapshots/);
});


test('a stable Bun omitted by the owned native census cannot pass classification', () => {
  const child = { pid: 20, ppid: 10, group: 20, birth: '100' };
  assert.throws(() => assertDesktopSourceChildClassified(child, '/test/bun', '/test/bun', []),
    /selected executable child must match native census/);
  assert.doesNotThrow(() => assertDesktopSourceChildClassified(child, '/test/other', '/test/bun', []));
  assert.throws(() => assertDesktopSourceChildClassified(child, '/test/other', '/test/bun', [child]),
    /selected executable child must match native census/);
  assert.doesNotThrow(() => assertDesktopSourceChildClassified(child, '/test/bun', '/test/bun', [child]));
  assert.throws(() => assertDesktopSourceChildClassified(child, '/test/bun', '/test/bun',
    [{ ...child, birth: '101' }]));
});
