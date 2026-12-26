import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import { OpenCodeClientFactory } from '@agent-teams/provider-implementations/opencode';

import {
  fetchOpenCodeNative,
  openCodeCallerSignal,
} from '../dist/adapters/providers/fetchOpenCodeNative.js';
import { keepAliveServer, sendAcrossStall } from './keep-alive-stall.ts';

/** How a write to a socket the peer already closed surfaces: Linux UND_ERR_SOCKET, macOS ECONNRESET. */
const STALE_SOCKET_CODES = new Set(['UND_ERR_SOCKET', 'ECONNRESET', 'EPIPE']);

/** The native transport of the OpenCode member and management Hosts, without their auth headers. */
function hostFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init);
  return fetchOpenCodeNative(
    fetch,
    request,
    new Headers(request.headers),
    openCodeCallerSignal(input, init)
  );
}

const nativeClient = (origin: string) =>
  new OpenCodeClientFactory({ fetchImpl: hostFetch }).create(origin, {
    signal: new AbortController().signal,
    remainingMs: () => 10_000,
  });

const outcome = (call: Promise<unknown>) =>
  call.then(
    () => 'answered',
    (error: unknown) => {
      const code = (error as { cause?: { code?: unknown } }).cause?.code;
      return typeof code === 'string' && STALE_SOCKET_CODES.has(code) ? 'stale socket' : error;
    }
  );

test(
  'a non-GET native call after a stall takes a socket of its own, never a pooled keep-alive one',
  { timeout: 20_000 },
  async (t) => {
    const server = await keepAliveServer(t);
    const client = nativeClient(server.origin);
    const warm = () =>
      Promise.all([
        fetch(server.origin + '/warm').then((r) => r.text()),
        fetch(server.origin + '/warm').then((r) => r.text()),
        client.abortSession('warm'),
      ]);
    const outcomes = await sendAcrossStall(warm, () =>
      Promise.all([
        outcome(client.promptSessionAsync('ses_TEST', { parts: [{ type: 'text', text: 'TEST' }] })),
        outcome(client.deleteProviderAuth('TEST')),
        // Control: a GET keeps its pooled socket, which the server closed during the stall.
        outcome(hostFetch(server.origin + '/control')),
      ])
    );
    assert.deepEqual(outcomes, ['answered', 'answered', 'stale socket']);
    const { connections, seen } = await server.stats();
    assert.deepEqual(seen.sort(), [
      'DELETE /auth/TEST close',
      'GET /warm keep-alive',
      'GET /warm keep-alive',
      'POST /session/ses_TEST/prompt_async close',
      'POST /session/warm/abort close',
    ]);
    assert.equal(connections, 5, 'two pooled GET sockets and one socket per non-GET call');
  }
);

test(
  'a native GET keeps reusing one pooled keep-alive connection',
  { timeout: 20_000 },
  async (t) => {
    // Idle long enough that no gap between the calls can meet the server's close.
    const server = await keepAliveServer(t, 2_000);
    const client = nativeClient(server.origin);
    for (let call = 0; call < 3; call++) {
      assert.equal(await client.getSession('ses_TEST'), true);
      // undici frees the socket just after the body ends; a back-to-back call would open another.
      await delay(20);
    }
    assert.deepEqual(await server.stats(), {
      connections: 1,
      seen: Array(3).fill('GET /session/ses_TEST keep-alive'),
    });
  }
);

test('loading the native fetch leaves the process-wide fetch dispatcher unchanged', () => {
  // A child process: anything this test file loaded may already have set it. Compared around
  // the import, since an env proxy (NODE_USE_ENV_PROXY) sets it before any module loads.
  const entry = new URL('../dist/adapters/providers/fetchOpenCodeNative.js', import.meta.url);
  const unchanged = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `const slots = () => [1, 2].map((v) => globalThis[Symbol.for('undici.globalDispatcher.' + v)]);
       const before = slots();
       await import(${JSON.stringify(entry.href)});
       const after = slots();
       process.stdout.write(JSON.stringify(before.map((dispatcher, i) => dispatcher === after[i])));`,
    ],
    { encoding: 'utf8' }
  );
  assert.equal(unchanged, '[true,true]', 'undici made its own Agent the fetch dispatcher');
});
