import assert from 'node:assert/strict';
import type { Readable } from 'node:stream';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { drainMcpStderr } from './mcp-stderr.mts';

test('connects to an MCP server that fills stderr before initializing', async () => {
  const server = `
    const readline = require('node:readline');
    process.stderr.write(Buffer.alloc(2 * 1024 * 1024, 'x'), () => {
      readline.createInterface({ input: process.stdin }).on('line', (line) => {
        const request = JSON.parse(line);
        if (request.method === 'initialize') {
          process.stdout.write(JSON.stringify({
            jsonrpc: '2.0', id: request.id,
            result: {
              protocolVersion: request.params.protocolVersion,
              capabilities: {},
              serverInfo: { name: 'noisy-fixture', version: '1.0.0' }
            }
          }) + '\\n');
        }
      });
    });
  `;
  const client = new Client({ name: 'stderr-test', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['-e', server],
    stderr: 'pipe',
  });
  drainMcpStderr(transport);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      client.connect(transport),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Noisy MCP server did not initialize')), 10000);
      }),
    ]);
    assert.equal(client.getServerVersion()?.name, 'noisy-fixture');
  } finally {
    clearTimeout(timer);
    await client.close();
    (transport.stderr as Readable | null)?.destroy();
  }
});
