import type { Readable } from 'node:stream';
import type { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// Consume stderr before connecting, so a noisy child cannot block on a full pipe.
export function drainMcpStderr(transport: Pick<StdioClientTransport, 'stderr'>): void {
  (transport.stderr as Readable | null)?.resume();
}
