#!/usr/bin/env node
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireDebugNode } from './runtime.mts';

try {
  requireDebugNode();
} catch (error) {
  console.error(String(error));
  process.exit(2);
}

const args = process.argv.slice(2);
const port = args[0] === '--auto' ? undefined : args[0];
if (
  (!port && args[0] !== '--auto') ||
  (port && (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535))
) {
  console.error('Usage: node tools/agent-debug/config.mts <actual-dev-mcp-port|--auto> [--codex]');
  process.exit(2);
}
if (args.length > 2 || (args[1] && args[1] !== '--codex')) {
  console.error('Unknown argument; use --codex for TOML output.');
  process.exit(2);
}
const launcher = resolve(dirname(fileURLToPath(import.meta.url)), 'mcp.mts');
if (args[1] === '--codex') {
  for (const name of ['playwright', 'chrome', 'stagewright']) {
    console.log(`[mcp_servers.agent_teams_${name}]`);
    console.log(`command = ${JSON.stringify(process.execPath)}`);
    console.log(`args = [${JSON.stringify(launcher)}, ${JSON.stringify(name)}]`);
    if (port) {
      console.log(`[mcp_servers.agent_teams_${name}.env]`);
      console.log(`AGENT_TEAMS_DEBUG_PORT = ${JSON.stringify(port)}`);
    }
    console.log();
  }
  process.exit(0);
}
const mcpServers = Object.fromEntries(
  ['playwright', 'chrome', 'stagewright'].map((name) => [
    `agent-teams-${name}`,
    {
      command: process.execPath,
      args: [launcher, name],
      ...(port ? { env: { AGENT_TEAMS_DEBUG_PORT: port } } : {}),
    },
  ])
);
console.log(JSON.stringify({ mcpServers }, null, 2));
