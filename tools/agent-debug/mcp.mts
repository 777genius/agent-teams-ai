#!/usr/bin/env node
// MCP uses a long-lived bidirectional stdio stream; the child owns its lifecycle.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverConnection } from './connection.mts';
import { requireDebugNode } from './runtime.mts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const tools = resolve(root, 'tools/agent-debug/node_modules');
try {
  requireDebugNode();
} catch (error) {
  console.error(String(error));
  process.exit(2);
}
const kind = process.argv[2];
let rawPort = process.env.AGENT_TEAMS_DEBUG_PORT;
if (rawPort === undefined) {
  try {
    // Registration follows the Electron startup message asynchronously.
    for (let attempt = 0; attempt < 30; attempt++) {
      try {
        rawPort = await discoverConnection(root);
        break;
      } catch (error) {
        if (attempt === 29 || !String(error).includes('No active dev:mcp window')) throw error;
        await new Promise((done) => setTimeout(done, 100));
      }
    }
  } catch (error) {
    console.error(String(error));
    process.exit(2);
  }
}
const port = Number(rawPort);
if (!rawPort || !/^\d+$/.test(rawPort) || !Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(
    'Set AGENT_TEAMS_DEBUG_PORT to the actual port printed by the owned dev:mcp instance.'
  );
  process.exit(2);
}
const endpoint = `http://127.0.0.1:${port}`;
const commands = {
  playwright: [
    resolve(tools, '@playwright/mcp/cli.js'),
    `--cdp-endpoint=${endpoint}`,
    '--caps=devtools',
    '--console-level=info',
  ],
  chrome: [
    resolve(tools, 'chrome-devtools-mcp/out/Default/gen/src/bin/chrome-devtools-mcp.js'),
    `--browser-url=${endpoint}`,
    '--category-experimental-third-party=true',
  ],
  stagewright: [
    resolve(tools, '@electron-stagewright/core/dist/cli.js'),
    '--tool-profile',
    'essential',
    '--app-root',
    root,
  ],
};
if (!Object.hasOwn(commands, kind)) {
  console.error('Choose playwright, chrome, or stagewright.');
  process.exit(2);
}
const selected = commands[kind as keyof typeof commands];
if (!existsSync(selected[0])) {
  console.error('Agent debug tools are not installed. Run npm ci in tools/agent-debug.');
  process.exit(2);
}
const child = spawn(process.execPath, selected, { cwd: root, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => child.kill(signal));
}
child.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
