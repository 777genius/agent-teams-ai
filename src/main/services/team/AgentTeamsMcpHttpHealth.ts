import http from 'node:http';

import type {
  AgentTeamsMcpHttpHealthProbe,
  AgentTeamsMcpHttpIdentity,
} from './AgentTeamsMcpHttpServer';

export const MCP_HTTP_READY_POLL_MS = 100;
const MCP_HTTP_HEALTH_BODY_MAX_BYTES = 8 * 1024;

export async function probeMcpHttpHealth(
  host: string,
  port: number,
  parseHealthIdentity: (raw: string) => AgentTeamsMcpHttpIdentity | null
): Promise<AgentTeamsMcpHttpHealthProbe> {
  return new Promise((resolve) => {
    let settled = false;
    let body = '';
    const finish = (probe: AgentTeamsMcpHttpHealthProbe): void => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(probe);
    };

    const request = http.get(
      {
        host,
        port,
        path: '/health',
        timeout: MCP_HTTP_READY_POLL_MS,
      },
      (response) => {
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          if (body.length >= MCP_HTTP_HEALTH_BODY_MAX_BYTES) {
            return;
          }
          body += chunk.slice(0, MCP_HTTP_HEALTH_BODY_MAX_BYTES - body.length);
        });
        response.on('end', () => {
          const statusCode = response.statusCode ?? null;
          const healthy = statusCode !== null && statusCode >= 200 && statusCode < 300;
          finish({
            healthy,
            statusCode,
            identity: healthy ? parseHealthIdentity(body) : null,
          });
        });
      }
    );
    request.once('timeout', () => {
      request.destroy();
      finish({ healthy: false, statusCode: null, identity: null });
    });
    request.once('error', () => {
      finish({ healthy: false, statusCode: null, identity: null });
    });
  });
}

export async function waitForMcpHttpHealth(
  host: string,
  port: number,
  timeoutMs: number,
  parseHealthIdentity: (raw: string) => AgentTeamsMcpHttpIdentity | null
): Promise<void> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if ((await probeMcpHttpHealth(host, port, parseHealthIdentity)).healthy) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, MCP_HTTP_READY_POLL_MS));
  }
  throw new Error(
    `Agent Teams MCP HTTP server did not become healthy at ${host}:${port} in ${timeoutMs}ms`
  );
}
