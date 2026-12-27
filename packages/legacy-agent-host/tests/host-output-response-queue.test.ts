import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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

test('waiting responses materialize frames only at FIFO admission', async (context) => {
  const { target, reasons, output } = setup();
  context.after(() => { output.stop(); target.destroy(); });
  const frames = context.mock.method(Buffer, 'from');
  const waitingFrames = () => frames.mock.calls.map(({ arguments: [value] }) => value).filter(
    (value): value is string => typeof value === 'string' &&
      (value.startsWith('{"jsonrpc":"2.0","id":"big",') ||
        value.startsWith('{"jsonrpc":"2.0","id":"small",'))
  );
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
  assert.deepEqual(waitingFrames(), []);
  await target.release(); // a done, b in flight, c queued: big still does not fit
  assert.deepEqual(order, ['a', 'b', 'c']);
  assert.deepEqual(waitingFrames(), []);
  await target.release(); // b done, c in flight, queue empty: big, then small, are admitted in order
  await settle();
  for (let index = 0; index < 4; index++) await target.release();
  await Promise.all([...sent, big, small]);
  assert.deepEqual(order, ['a', 'b', 'c', 'big', 'small']);
  assert.deepEqual(waitingFrames().map((frame) => JSON.parse(frame).id), ['big', 'small']);
  assert.deepEqual(target.sizes, [301, 451, 451, 601, 101]);
  assert.deepEqual(reasons, []);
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
  const inFlight = output.sendResponse(response('a', 300));
  const admitted = output.sendResponse(response('b', 600));
  const waiting = output.sendResponse(response('c', 600));
  assert.equal(await output.sendResponse(response('invalid', 700)), false);
  assert.deepEqual(reasons, ['priority_overflow']);
  assert.equal(target.sizes.length, 1);
  output.stop();
  assert.deepEqual(await Promise.all([inFlight, admitted, waiting]), [true, true, false]);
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

test('samples private chunk queue time only when that frame starts writing', async (context) => {
  const { target, output } = setup();
  const previous = process.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS;
  process.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS = '1';
  context.after(() => {
    if (previous === undefined) delete process.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS;
    else process.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS = previous;
    output.stop();
    target.destroy();
  });
  const lines: string[] = [];
  const prefix = 'legacy-agent-host: windows-chunk-write ';
  context.mock.method(process.stderr, 'write', (line: unknown) => {
    if (typeof line === 'string' && line.startsWith(prefix)) lines.push(line.slice(prefix.length));
    return true;
  });
  const chunk = {
    jsonrpc: '2.0' as const, id: 'private-request-test', method: 'private-test',
    params: { call: { operation: 'launch-chunk' } },
  };
  output.sendPriority(response('in-flight', 100));
  assert.equal(output.sendPrivate(chunk, false, 600), true);
  output.sendPriority(response('control', 100));
  assert.deepEqual(lines, []);
  await target.release(); // Control continues to overtake work on the original queue.
  assert.deepEqual(lines, []);
  await target.release();
  assert.equal(lines.length, 1);
  const { chunkRef, outputQueueMs } = JSON.parse(lines[0]);
  assert.equal(chunkRef, createHash('sha256').update(chunk.id).digest('hex').slice(0, 24));
  assert(outputQueueMs >= 0);
  assert(!lines[0].includes(chunk.id));
});
