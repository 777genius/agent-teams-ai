import assert from 'node:assert/strict';
import test from 'node:test';

import { observeCdpListenerHolders, soleCdpListener, type CdpListenerHolder, type CdpListenerSources } from './desktop-relaunch-cdp-listener.ts';

const live = (pid: number): CdpListenerHolder => ({ pid, ppid: 1, pgid: pid, executable: 'Agent Teams AI' });
const gone = (pid: number): CdpListenerHolder => ({ pid, ppid: null, pgid: null, executable: null });

function sources(reads: number[][], describe: (pid: number) => CdpListenerHolder): CdpListenerSources & { reads: number } {
  const state = { reads: 0 } as CdpListenerSources & { reads: number };
  state.holders = () => reads[Math.min(state.reads++, reads.length - 1)]!;
  state.describe = pids => pids.map(describe);
  return state;
}

test('a successor that alone holds the TEST CDP port is selected', () => {
  const recorded: CdpListenerHolder[][] = [];
  assert.equal(soleCdpListener(sources([[42]], live), holders => recorded.push(holders)), 42);
  assert.equal(soleCdpListener(sources([[]], live), holders => recorded.push(holders)), undefined);
  assert.deepEqual(recorded, []);
});

test('a second holder that already exited is re-read and recorded, never silently dropped', () => {
  const recorded: CdpListenerHolder[][] = [];
  const read = sources([[42, 43], [42]], pid => (pid === 43 ? gone(pid) : live(pid)));
  assert.equal(soleCdpListener(read, holders => recorded.push(holders)), 42);
  assert.equal(read.reads, 2);
  assert.deepEqual(recorded, [[live(42), gone(43)]]);
});

test('a live second holder fails with the identity of every holder', () => {
  const recorded: CdpListenerHolder[][] = [];
  const read = sources([[42, 43]], live);
  assert.throws(() => soleCdpListener(read, holders => recorded.push(holders)),
    (error: Error) => error.message.includes('"pid":43') && error.message.includes('Agent Teams AI'));
  assert.equal(read.reads, 1);
  assert.equal(recorded.length, 1);
});

test('exited holders cannot keep the re-read loop alive beyond its bound', () => {
  const read = sources([[42, 43]], pid => (pid === 43 ? gone(pid) : live(pid)));
  assert.throws(() => soleCdpListener(read, () => undefined), /Expected one TEST CDP listener holder/);
  assert.equal(read.reads, 3);
});

test('the successor wait observes several holders without qualifying either of them', () => {
  const recorded: CdpListenerHolder[][] = [];
  assert.deepEqual(observeCdpListenerHolders(sources([[42, 43]], live), holders => recorded.push(holders)), [42, 43]);
  assert.deepEqual(recorded, [[live(42), live(43)]]);
});
