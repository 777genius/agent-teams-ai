import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { realpathSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_HOST_LIMITS,
  HOST_CLOSED_DIAGNOSTIC_PREFIX,
  HOST_PROTOCOL_VERSION,
} from '../dist/contracts.js';
import { describeHostFatal } from '../dist/hostExitDiagnostic.js';
import { createHostServer } from '../dist/index.js';
import { HostOutput } from '../dist/output.js';

import type { HostCloseReason, HostTransportFailure } from '../dist/contracts.js';

const nodeExecutable = realpathSync(process.env.AGENT_BACKEND_TEST_NODE ?? process.execPath);
const FRAME_BYTES = 900_000; // Larger than any OS pipe buffer, so the write completes asynchronously.

function blockEventLoop(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function reader(script: string) {
  const child = spawn(nodeExecutable, ['-e', script], { stdio: ['pipe', 'pipe', 'ignore'] });
  child.stdin.on('error', () => {}); // The killed TEST reader may close a still-pending write.
  return { child, done: once(child.stdout, 'data') };
}

test('a blocked Host event loop is not charged to a reader that keeps draining stdout', async (t) => {
  const { child, done } = reader(
    `let n = 0; process.stdin.on('data', c => { n += c.length; if (n > ${FRAME_BYTES}) process.stdout.write('drained'); });`
  );
  t.after(() => child.kill());
  const failures: (HostCloseReason | HostTransportFailure)[] = [];
  const output = new HostOutput(
    child.stdin,
    { ...DEFAULT_HOST_LIMITS, writeTimeoutMs: 200 },
    (reason, failure) => failures.push(failure ?? reason)
  );
  assert.equal(
    output.sendPriority({ jsonrpc: '2.0', id: 1, result: 'x'.repeat(FRAME_BYTES) }),
    true
  );
  // Synchronous durable I/O on slow storage: libuv cannot write while our own loop is blocked.
  blockEventLoop(600);
  await done;
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(failures, [], 'the Host must not close itself for its own event-loop stall');
  output.stop();
});

test('a reader that stops draining still closes the Host with a named stall diagnostic', async (t) => {
  const { child } = reader('setInterval(() => {}, 1000);');
  t.after(() => child.kill());
  const failures: (HostCloseReason | HostTransportFailure)[] = [];
  const output = new HostOutput(
    child.stdin,
    { ...DEFAULT_HOST_LIMITS, writeTimeoutMs: 200 },
    (reason, failure) => failures.push(failure ?? reason)
  );
  output.sendPriority({ jsonrpc: '2.0', id: 1, result: 'x'.repeat(FRAME_BYTES) });
  const started = performance.now();
  while (!failures.length && performance.now() - started < 5000)
    await new Promise((resolve) => setTimeout(resolve, 20));
  const [failure] = failures as HostTransportFailure[];
  assert.equal(failure?.reason, 'write_timeout');
  assert.equal(failure.cause, 'reader-stalled');
  assert.ok(failure.frameBytes! > FRAME_BYTES && failure.stalledMs! >= 200);
  output.stop();
});

test('the Host server names the output guard that closed it', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  output.resume();
  const failures: HostTransportFailure[] = [];
  const server = createHostServer({
    input,
    output,
    buildId: 'TEST-transport-failure',
    limits: { maxFrameBytes: 1024 },
    onTransportFailure: (failure) => failures.push(failure),
    methods: { large: { lane: 'work', handle: () => 'x'.repeat(4096) } },
  });
  input.write(
    `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'host.handshake', params: { protocolVersion: HOST_PROTOCOL_VERSION } })}\n`
  );
  input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'large' })}\n`);
  assert.equal((await server.closed).reason, 'priority_overflow');
  assert.equal(failures.length, 1);
  assert.equal(failures[0]!.cause, 'unencodable-frame');
});

test('the Host CLI names an unsuccessful close before exiting', async () => {
  const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
  const host = spawn(nodeExecutable, [cli], { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '' } });
  let stderr = '';
  host.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
  host.stdout.resume();
  host.stdin.on('error', () => {}); // remote closure is expected for a rejected frame
  host.stdin.end(Buffer.alloc(DEFAULT_HOST_LIMITS.maxFrameBytes + 1, 32));
  const [code] = (await once(host, 'close')) as [number | null];
  assert.equal(code, 1);
  const prefix = HOST_CLOSED_DIAGNOSTIC_PREFIX;
  const line = stderr.split('\n').find((row) => row.startsWith(prefix));
  assert.ok(line, stderr);
  const closed = JSON.parse(line.slice(prefix.length)) as Record<string, unknown>;
  assert.equal(closed.reason, 'frame_too_large');
  assert.equal(closed.cleanup, 'completed');
});

test('a fatal Host diagnostic keeps only error identity and locations, never the message', () => {
  const error = Object.assign(new TypeError('provider rejected sk-TESTsecret0123456789abcdef'), {
    code: 'ERR_TEST_FATAL',
    token: 'TEST-token-value',
  });
  const fatal = describeHostFatal('unhandledRejection', error);
  assert.equal(fatal.kind, 'unhandledRejection');
  assert.equal(fatal.name, 'TypeError');
  assert.equal(fatal.code, 'ERR_TEST_FATAL');
  assert.ok(
    fatal.frames.length > 0 &&
      fatal.frames.every((frame) => /^[^\s]+@[^\s/\\]+:\d+:\d+$/.test(frame))
  );
  const serialized = JSON.stringify(fatal);
  assert.ok(
    !serialized.includes('secret') &&
      !serialized.includes('TEST-token') &&
      !serialized.includes('/')
  );
  assert.deepEqual(describeHostFatal('uncaughtException', 'TEST plain rejection value'), {
    kind: 'uncaughtException',
    frames: [],
  });
});
