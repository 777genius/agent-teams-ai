import { stat } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';

import type { TestContext } from 'node:test';

/** Every request since the previous read, as `METHOD /path connection-header`. */
export type KeepAliveServerStats = { connections: number; seen: string[] };

/**
 * The native server's idle keep-alive close, scaled down. OpenCode 1.19.5 answers with
 * "Keep-Alive: timeout=5" and closes after 6 s; a sub-second hint would stop undici from
 * reusing the socket at all, so this server sends none and undici keeps it for its 4 s default.
 */
export const SERVER_IDLE_MS = 300;

// Its own thread: the idle close fires while the test thread is blocked, as a native server's would.
const serverSource = `
const { parentPort, workerData } = require('node:worker_threads');
let stats = { connections: 0, seen: [] };
const server = require('node:http').createServer((request, response) => {
  request.resume();
  request.on('end', () => {
    stats.seen.push(request.method + ' ' + request.url + ' ' + request.headers.connection);
    response.setHeader('connection', 'keep-alive');
    response.setHeader('content-type', 'application/json');
    setTimeout(() => response.end('true'), request.url.includes('/warm') ? 100 : 0);
  });
});
server.keepAliveTimeout = workerData.idleMs;
server.keepAliveTimeoutBuffer = 0;
server.on('connection', () => stats.connections++);
parentPort.on('message', () => {
  parentPort.postMessage(stats);
  stats = { connections: 0, seen: [] };
});
server.listen(0, '127.0.0.1', () => parentPort.postMessage(server.address().port));
`;

/**
 * A loopback HTTP/1.1 server that answers every request with JSON `true` and closes idle
 * keep-alive sockets after `idleMs`; paths containing /warm answer after 100 ms.
 */
export async function keepAliveServer(t: TestContext, idleMs = SERVER_IDLE_MS) {
  const worker = new Worker(serverSource, { eval: true, workerData: { idleMs } });
  t.after(() => worker.terminate());
  const port = await new Promise<number>((resolve) => worker.once('message', resolve));
  return {
    origin: `http://127.0.0.1:${port}`,
    /** What the server received since the previous call. */
    stats: () =>
      new Promise<KeepAliveServerStats>((resolve) => {
        worker.once('message', resolve);
        worker.postMessage('stats');
      }),
  };
}

/**
 * Runs `warm`, then blocks one poll-phase callback across the server's idle close and sends
 * from it: a Host stall in an I/O callback followed by the next native call, after undici's
 * own idle-socket check has already run.
 */
export async function sendAcrossStall<T>(warm: () => Promise<unknown>, send: () => Promise<T>) {
  await warm();
  await delay(SERVER_IDLE_MS / 3);
  return new Promise<T>((resolve) =>
    stat(import.meta.filename, () => {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, SERVER_IDLE_MS * 3);
      resolve(send());
    })
  );
}
