import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { test } from 'node:test';

import { DEFAULT_HOST_LIMITS } from '../dist/contracts.js';
import { HostOutput } from '../dist/output.js';

import type { HostCloseReason, HostLimits } from '../dist/contracts.js';

class GateWritable extends Writable {
  readonly sizes: number[] = [];
  readonly callbacks: (() => void)[] = [];
  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: () => void) {
    this.sizes.push(chunk.length);
    this.callbacks.push(callback);
  }
  async release(): Promise<void> {
    this.callbacks.shift()?.();
    await new Promise((resolve) => setImmediate(resolve));
  }
}

const limits: HostLimits = { ...DEFAULT_HOST_LIMITS, maxPriorityBytes: 1000, maxFrameBytes: 600 };
const response = (id: string, bytes: number) => ({
  jsonrpc: '2.0' as const,
  id,
  result: 'x'.repeat(bytes - Buffer.byteLength(JSON.stringify({ jsonrpc: '2.0', id, result: '' }))),
});
const setup = () => {
  const target = new GateWritable();
  const reasons: HostCloseReason[] = [];
  const output = new HostOutput(target, limits, (reason) => reasons.push(reason));
  return { target, reasons, output };
};
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('responses never exceed the byte budget and a large head is not overtaken by smaller replies', async () => {
  const { target, reasons, output } = setup();
  const order: string[] = [];
  const send = (id: string, bytes: number) =>
    output.sendResponse(response(id, bytes)).then((ok) => { order.push(id); return ok; });
  // a is in flight (not queued); b+c fill 900 of 1000 bytes.
  const sent = [send('a', 300), send('b', 450), send('c', 450)];
  await settle();
  const big = send('big', 600); // does not fit next to b+c
  const small = send('small', 100); // would fit, but must not overtake big
  await settle();
  assert.deepEqual(order, ['a', 'b', 'c']);
  await target.release(); // a done, b in flight, c queued: big still does not fit
  assert.deepEqual(order, ['a', 'b', 'c']);
  await target.release(); // b done, c in flight, queue empty: big, then small, are admitted in order
  await settle();
  for (let index = 0; index < 4; index++) await target.release();
  await Promise.all([...sent, big, small]);
  assert.deepEqual(order, ['a', 'b', 'c', 'big', 'small']);
  assert.deepEqual(reasons, []);
  output.stop();
  target.destroy();
});

test('stop wakes waiting responses with false and they are never written', async () => {
  const { target, reasons, output } = setup();
  const first = output.sendResponse(response('a', 300));
  const second = output.sendResponse(response('b', 600));
  const third = output.sendResponse(response('c', 600));
  const blocked = output.sendResponse(response('d', 600));
  await settle();
  output.stop();
  assert.deepEqual(await Promise.all([first, second, third, blocked]), [true, true, false, false]);
  assert.equal(target.sizes.length, 1);
  assert.deepEqual(reasons, []);
  target.destroy();
});

test('an unencodable response still fails closed immediately', async () => {
  const { target, reasons, output } = setup();
  assert.equal(await output.sendResponse({ jsonrpc: '2.0', id: 'x', result: 'x'.repeat(700) }), false);
  assert.deepEqual(reasons, ['priority_overflow']);
  output.stop();
  target.destroy();
});

test('a response larger than the whole priority budget fails closed instead of waiting forever', async () => {
  const target = new GateWritable();
  const reasons: HostCloseReason[] = [];
  const output = new HostOutput(
    target,
    { ...DEFAULT_HOST_LIMITS, maxPriorityBytes: 500, maxFrameBytes: 600 },
    (reason) => reasons.push(reason)
  );
  assert.equal(await output.sendResponse(response('big', 550)), false);
  assert.deepEqual(reasons, ['priority_overflow']);
  output.stop();
  target.destroy();
});
