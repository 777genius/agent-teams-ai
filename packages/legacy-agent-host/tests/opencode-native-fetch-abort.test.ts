import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';

import {
  fetchOpenCodeNative,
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
