import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';

import { OpenCodeClientFactory } from '@agent-teams/provider-implementations/opencode';

import {
  fetchOpenCodeNative,
  isOpenCodeRequestTimeout,
  isOpenCodeStaleSocket,
  openCodeCallerSignal,
} from '../dist/adapters/providers/fetchOpenCodeNative.js';
import { collectGarbage } from './stalled-native-reply.ts';

import type { AddressInfo } from 'node:net';

test(
  'a native OpenCode call keeps its caller abort after the derived Request is collected',
  { timeout: 15_000 },
  async (t) => {
    const received = Promise.withResolvers<void>();
    const server = createServer((_request, response) => {
      received.resolve();
      // A stalled native server: only the caller's abort can end this call early.
      const timer = setTimeout(() => response.end('{}'), 10_000);
      response.on('close', () => clearTimeout(timer));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/session/ses_TEST`;
    const controller = new AbortController();
    const init: RequestInit = { method: 'POST', body: '{"TEST":true}', signal: controller.signal };
    const call = (() => {
      // The derived Request is unreachable once the call is handed to fetch.
      const request = new Request(url, init);
      return fetchOpenCodeNative(
        fetch,
        request,
        new Headers(request.headers),
        openCodeCallerSignal(url, init)
      );
    })();
    void call.catch(() => {});
    await received.promise;
    await collectGarbage();
    const aborted = Date.now();
    controller.abort(new Error('TEST caller timeout'));
    await assert.rejects(call, /TEST caller timeout/);
    assert.ok(Date.now() - aborted < 2_000, 'the in-flight native call ends with its caller abort');
  }
);

test('a native read survives a closed keep-alive socket; a mutation is never repeated', async (t) => {
  const seen: string[] = [];
  let drops = 0;
  const server = createServer((request, response) => {
    seen.push(request.method!);
    // The server closes the socket before any response, as with a stale pooled connection.
    if (drops > 0) {
      drops--;
      request.socket.destroy();
      return;
    }
    response.setHeader('content-type', 'application/json');
    response.end('{"TEST":true}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/session/ses_TEST`;
  const send = (method: 'GET' | 'POST') => {
    const init: RequestInit = {
      method,
      ...(method === 'POST' ? { body: '{}' } : {}),
      signal: new AbortController().signal,
    };
    const request = new Request(url, init);
    return fetchOpenCodeNative(fetch, request, new Headers(), openCodeCallerSignal(url, init));
  };

  drops = 2;
  const read = await send('GET');
  assert.equal(read.status, 200);
  assert.deepEqual(await read.json(), { TEST: true });
  assert.deepEqual(seen, ['GET', 'GET', 'GET'], 'bounded resend of the same read');

  seen.length = 0;
  drops = 3;
  const exhausted = await send('GET').catch((error: unknown) => error);
  assert.equal(isOpenCodeStaleSocket(exhausted), true, 'the original transport error surfaces');
  assert.deepEqual(seen, ['GET', 'GET', 'GET'], 'the resend budget is finite');

  seen.length = 0;
  drops = 1;
  const mutation = await send('POST').catch((error: unknown) => error);
  assert.equal(isOpenCodeStaleSocket(mutation), true);
  assert.deepEqual(seen, ['POST'], 'a native mutation is never sent twice');
});

test('only an explicit caller signal is passed on, never a Request-derived one', () => {
  const controller = new AbortController();
  const input = new Request('http://127.0.0.1:9/TEST', { signal: controller.signal });
  assert.throws(() => openCodeCallerSignal(input), TypeError);
  const explicit = new AbortController();
  assert.equal(openCodeCallerSignal(input, { signal: explicit.signal }), explicit.signal);
  assert.equal(
    openCodeCallerSignal('http://127.0.0.1:9/TEST', { signal: explicit.signal }),
    explicit.signal
  );
  assert.equal(openCodeCallerSignal('http://127.0.0.1:9/TEST'), undefined);
});

/** The pinned client's own error for one native read, with the given native behavior. */
async function nativeReadError(
  fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  signal = new AbortController().signal
): Promise<unknown> {
  const client = new OpenCodeClientFactory({ fetchImpl }).create('http://127.0.0.1:9', {
    signal,
    remainingMs: () => 50,
  });
  return client.getSession('ses_TEST').then(
    () => assert.fail('the TEST read must fail'),
    (error: unknown) => error
  );
}

test('only the pinned client request timeout counts as a retryable timeout', async () => {
  const hanging = (_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) =>
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true })
    );
  assert.equal(isOpenCodeRequestTimeout(await nativeReadError(hanging)), true);
  const caller = new AbortController();
  const closed = nativeReadError(hanging, caller.signal);
  caller.abort(new Error('TEST close'));
  assert.equal(isOpenCodeRequestTimeout(await closed), false, 'a caller abort is not retried');
  const refused = await nativeReadError(async () => {
    throw new TypeError('TEST transport refused');
  });
  assert.equal(isOpenCodeRequestTimeout(refused), false);
  assert.equal(isOpenCodeRequestTimeout('OpenCode request timed out after 1ms for /x'), false);
});
