import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { discoverConnection, publishConnection } from './connection.mts';

test('discovers one live owned endpoint and rejects stale or ambiguous sessions', async () => {
  const home = await mkdtemp(join(tmpdir(), 'agent-debug-discovery-TEST-'));
  const root = join(home, 'checkout');
  let identity = '';
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ webSocketDebuggerUrl: identity }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address !== 'string');
  const port = String(address.port);
  const endpoint = `ws://127.0.0.1:${port}/devtools/browser/${randomUUID()}`;
  identity = endpoint;
  let first: (() => Promise<void>) | undefined;
  let second: (() => Promise<void>) | undefined;
  try {
    await assert.rejects(discoverConnection(root, home), /No active dev:mcp window/);
    first = await publishConnection(root, endpoint, home);
    assert.equal(await discoverConnection(root, home), port);
    await assert.rejects(discoverConnection(`${root}-other`, home), /No active dev:mcp window/);
    identity = `ws://127.0.0.1:${port}/devtools/browser/${randomUUID()}`;
    await assert.rejects(discoverConnection(root, home), /No active dev:mcp window/);
    identity = endpoint;
    second = await publishConnection(root, endpoint, home);
    await assert.rejects(discoverConnection(root, home), /Multiple dev:mcp windows/);
    await first();
    first = undefined;
    assert.equal(await discoverConnection(root, home), port);
  } finally {
    await first?.();
    await second?.();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
    await rm(home, { recursive: true, force: true });
  }
});
