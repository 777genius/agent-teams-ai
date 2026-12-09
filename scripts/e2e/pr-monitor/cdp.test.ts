import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

import { connectFixtureCdp, requestFixtureAppQuit } from './cdp.ts';

import type { AddressInfo } from 'node:net';

interface FixtureSocket {
  on(event: 'message', listener: (raw: Buffer) => void): void;
  send(data: string): void;
  close(): void;
}
interface FixtureServer {
  once(event: 'listening', listener: () => void): void;
  address(): AddressInfo | string | null;
  on(event: 'connection', listener: (socket: FixtureSocket) => void): void;
  close(callback: (error?: Error) => void): void;
}

// The existing CDP transport uses this installed JavaScript dependency without declarations.
const websocket: unknown = createRequire(import.meta.url)('ws');
assert(websocket && (typeof websocket === 'object' || typeof websocket === 'function'));
const serverFactory: unknown = Reflect.get(websocket, 'WebSocketServer');
assert(typeof serverFactory === 'function');
const WebSocketServer = serverFactory as new (options: {
  host: string;
  port: number;
}) => FixtureServer;

for (const mode of [
  'reply',
  'close-before-reply',
  'context-closed',
  'application-error',
  'timeout',
]) {
  test('native quit uses the real CDP transport: ' + mode, { timeout: 5000 }, async () => {
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    assert(address && typeof address !== 'string');
    const messages: { method: string; params: { expression: string } }[] = [];
    server.on('connection', (socket) => {
      socket.on('message', (raw) => {
        const message = JSON.parse(raw.toString()) as {
          id: number;
          method: string;
          params: { expression: string };
        };
        messages.push(message);
        if (mode === 'close-before-reply') socket.close();
        else if (mode === 'context-closed')
          socket.send(
            JSON.stringify({
              id: message.id,
              error: { message: 'Execution context was destroyed.' },
            })
          );
        else if (mode === 'timeout')
          socket.send(
            JSON.stringify({
              id: message.id,
              error: { message: 'CDP command timed out: Runtime.evaluate' },
            })
          );
        else
          socket.send(
            JSON.stringify({
              id: message.id,
              result:
                mode === 'application-error'
                  ? { exceptionDetails: { exception: { description: 'TEST native quit refused' } } }
                  : { result: { type: 'undefined' } },
            })
          );
      });
    });
    const client = await connectFixtureCdp(`ws://127.0.0.1:${address.port}`);
    try {
      if (mode === 'application-error' || mode === 'timeout')
        await assert.rejects(requestFixtureAppQuit(client), /TEST native quit refused|timed out/);
      else
        assert.equal(
          await requestFixtureAppQuit(client),
          mode === 'reply' ? 'acknowledged' : 'target-closed-before-reply'
        );
      assert.equal(messages.length, 1);
      assert.equal(messages[0]?.method, 'Runtime.evaluate');
      assert.equal(messages[0]?.params.expression, 'window.electronAPI.windowControls.close()');
    } finally {
      await client.close();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}
