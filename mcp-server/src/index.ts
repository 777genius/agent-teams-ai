#!/usr/bin/env node
import { realpathSync } from 'fs';
import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'url';

import { FastMCP } from 'fastmcp';

import { getDesktopMcpBackendOwner } from './controller';
import { registerTools, type McpToolProfile } from './tools';

const HTTP_TRANSPORT = 'httpStream';
const STDIO_TRANSPORT = 'stdio';
const DEFAULT_HTTP_HOST = '127.0.0.1';
const DEFAULT_HTTP_ENDPOINT = '/mcp';
const MCP_HTTP_IDENTITY_SERVICE = 'agent-teams-mcp-http';
const MCP_HTTP_IDENTITY_SERVICE_ENV = 'AGENT_TEAMS_MCP_HTTP_IDENTITY_SERVICE';
const MCP_HTTP_CLAUDE_DIR_HASH_ENV = 'AGENT_TEAMS_MCP_HTTP_CLAUDE_DIR_HASH';
const MCP_HTTP_LAUNCH_SPEC_HASH_ENV = 'AGENT_TEAMS_MCP_HTTP_LAUNCH_SPEC_HASH';
const MCP_HTTP_OWNER_INSTANCE_ID_ENV = 'AGENT_TEAMS_MCP_HTTP_OWNER_INSTANCE_ID';

export type AgentTeamsMcpStartOptions =
  | {
      transportType: typeof STDIO_TRANSPORT;
    }
  | {
      transportType: typeof HTTP_TRANSPORT;
      httpStream: {
        host: string;
        port: number;
        endpoint: `/${string}`;
      };
    };

export interface AgentTeamsMcpHttpHealthIdentity {
  schemaVersion: 1;
  service: typeof MCP_HTTP_IDENTITY_SERVICE;
  transport: typeof HTTP_TRANSPORT;
  host: string;
  port: number;
  endpoint: `/${string}`;
  claudeDirHash: string;
  launchSpecHash: string;
  ownerInstanceId: string;
}

function assertManagementContext(toolProfile: McpToolProfile | undefined): void {
  if (
    toolProfile === 'management' &&
    (!process.env.AGENT_TEAMS_BOUND_CONTROL_URL || !process.env.AGENT_TEAMS_BOUND_CONTEXT_JSON)
  ) {
    throw new Error('Management MCP requires a bound desktop context');
  }
}

function getHttpAuthority(httpOptions: { host: string; port: number } | null): string | null {
  const authorityHost = httpOptions?.host === '::1' ? '[::1]' : httpOptions?.host;
  return httpOptions ? `${authorityHost}:${httpOptions.port}` : null;
}

export function createServer(
  input: {
    healthIdentity?: AgentTeamsMcpHttpHealthIdentity | null;
    startOptions?: AgentTeamsMcpStartOptions;
    toolProfile?: McpToolProfile;
  } = {}
) {
  const httpOptions =
    input.startOptions?.transportType === HTTP_TRANSPORT ? input.startOptions.httpStream : null;
  const bound =
    process.env.AGENT_TEAMS_BOUND_CONTROL_URL !== undefined ||
    process.env.AGENT_TEAMS_BOUND_CONTEXT_JSON !== undefined;
  assertManagementContext(input.toolProfile);
  if (bound && httpOptions && !['127.0.0.1', '::1', 'localhost'].includes(httpOptions.host)) {
    throw new Error('Desktop-bound MCP must listen on loopback');
  }
  const authority = getHttpAuthority(httpOptions);
  const backendOwner = getDesktopMcpBackendOwner();
  if (bound && httpOptions && backendOwner === undefined)
    throw new Error('Desktop MCP backend owner is unavailable');
  const ingressToken =
    bound && httpOptions && backendOwner === 'host'
      ? process.env.AGENT_TEAMS_MCP_REGISTRATION_TOKEN
      : undefined;
  if (
    bound &&
    httpOptions &&
    backendOwner === 'host' &&
    (typeof ingressToken !== 'string' || !/^[\w-]{43}$/.test(ingressToken))
  )
    throw new Error('Desktop MCP registration authorization is unavailable');
  if (
    bound &&
    httpOptions &&
    backendOwner === 'legacy' &&
    process.env.AGENT_TEAMS_MCP_REGISTRATION_TOKEN !== undefined
  )
    throw new Error('Legacy MCP cannot borrow Desktop registration authorization');
  const server = new FastMCP({
    name: 'agent-teams-mcp',
    version: '1.0.0',
    ...(bound && authority
      ? {
          // Patched transport admission covers every method, before CORS and session lookup.
          httpRequestGate: (request: IncomingMessage, response: ServerResponse) => {
            if (
              request.headers.host !== authority ||
              (request.headers.origin !== undefined &&
                request.headers.origin !== `http://${authority}`)
            ) {
              response.writeHead(403, { 'content-type': 'application/json' });
              response.end(JSON.stringify({ error: 'Forbidden Host or Origin' }));
              return false;
            }
            if (
              backendOwner === 'host' &&
              !(request.method === 'GET' && request.url === '/health')
            ) {
              const authorization = request.headers.authorization;
              const expected = `Bearer ${ingressToken}`;
              if (
                typeof authorization !== 'string' ||
                !/^Bearer [\w-]{43}$/.test(authorization) ||
                !timingSafeEqual(Buffer.from(authorization), Buffer.from(expected))
              ) {
                response.writeHead(401, { 'content-type': 'application/json' });
                response.end(JSON.stringify({ error: 'App connection authorization required' }));
                return false;
              }
            }
            return true;
          },
        }
      : {}),
    ...(input.healthIdentity
      ? {
          health: {
            enabled: true,
            path: '/health',
            status: 200,
            message: JSON.stringify(input.healthIdentity),
          },
        }
      : {}),
  });

  registerTools(server, input.toolProfile);

  return server;
}

function getArgValue(argv: string[], name: string): string | null {
  const directPrefix = `${name}=`;
  for (let index = 2; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === name) {
      return argv[index + 1] ?? null;
    }
    if (value.startsWith(directPrefix)) {
      return value.slice(directPrefix.length);
    }
  }
  return null;
}

export function resolveToolProfile(argv: string[] = process.argv): McpToolProfile {
  const profile = getArgValue(argv, '--tool-profile') ?? 'full';
  if (profile !== 'full' && profile !== 'management') {
    throw new Error(`Unknown MCP tool profile: ${profile}`);
  }
  return profile;
}

function normalizeEndpoint(value: string | null | undefined): `/${string}` {
  const trimmed = value?.trim();
  if (!trimmed) {
    return DEFAULT_HTTP_ENDPOINT;
  }
  return (trimmed.startsWith('/') ? trimmed : `/${trimmed}`) as `/${string}`;
}

function parsePort(value: string | null | undefined): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 65535) {
    throw new Error(`Invalid agent-teams MCP HTTP port: ${value ?? '<empty>'}`);
  }
  return parsed;
}

function readIdentityValue(env: NodeJS.ProcessEnv, name: string): string | null {
  const value = env[name]?.trim();
  return value && value.length > 0 ? value : null;
}

export function buildHttpHealthIdentity(
  options: AgentTeamsMcpStartOptions,
  env: NodeJS.ProcessEnv = process.env
): AgentTeamsMcpHttpHealthIdentity | null {
  if (options.transportType !== HTTP_TRANSPORT) {
    return null;
  }

  const service = readIdentityValue(env, MCP_HTTP_IDENTITY_SERVICE_ENV);
  const claudeDirHash = readIdentityValue(env, MCP_HTTP_CLAUDE_DIR_HASH_ENV);
  const launchSpecHash = readIdentityValue(env, MCP_HTTP_LAUNCH_SPEC_HASH_ENV);
  const ownerInstanceId = readIdentityValue(env, MCP_HTTP_OWNER_INSTANCE_ID_ENV);
  if (
    service !== MCP_HTTP_IDENTITY_SERVICE ||
    !claudeDirHash ||
    !launchSpecHash ||
    !ownerInstanceId
  ) {
    return null;
  }

  return {
    schemaVersion: 1,
    service: MCP_HTTP_IDENTITY_SERVICE,
    transport: HTTP_TRANSPORT,
    host: options.httpStream.host,
    port: options.httpStream.port,
    endpoint: options.httpStream.endpoint,
    claudeDirHash,
    launchSpecHash,
    ownerInstanceId,
  };
}

export function resolveStartOptions(
  argv: string[] = process.argv,
  env: NodeJS.ProcessEnv = process.env
): AgentTeamsMcpStartOptions {
  const transport =
    getArgValue(argv, '--transport') ??
    getArgValue(argv, '--transportType') ??
    env.AGENT_TEAMS_MCP_TRANSPORT ??
    STDIO_TRANSPORT;

  if (transport !== HTTP_TRANSPORT) {
    return { transportType: STDIO_TRANSPORT };
  }

  return {
    transportType: HTTP_TRANSPORT,
    httpStream: {
      host:
        getArgValue(argv, '--host')?.trim() ??
        env.AGENT_TEAMS_MCP_HTTP_HOST?.trim() ??
        DEFAULT_HTTP_HOST,
      port: parsePort(getArgValue(argv, '--port') ?? env.AGENT_TEAMS_MCP_HTTP_PORT),
      endpoint: normalizeEndpoint(
        getArgValue(argv, '--endpoint') ?? env.AGENT_TEAMS_MCP_HTTP_ENDPOINT
      ),
    },
  };
}

async function main(): Promise<void> {
  const startOptions = resolveStartOptions();
  const server = createServer({
    startOptions,
    toolProfile: resolveToolProfile(),
    healthIdentity: buildHttpHealthIdentity(startOptions),
  });
  await server.start(startOptions);
}

function isEntrypoint(argv: string[] = process.argv): boolean {
  const entryPath = argv[1];
  if (!entryPath) {
    return false;
  }
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entryPath);
  } catch {
    return fileURLToPath(import.meta.url) === entryPath;
  }
}

if (isEntrypoint()) {
  main().catch((error) => {
    console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    process.exitCode = 1;
  });
}
