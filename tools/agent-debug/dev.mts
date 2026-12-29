#!/usr/bin/env node
// The dev launcher is a supervised interactive process, not a finite command.
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publishConnection } from './connection.mts';
import { stopOwnedSupervisor } from './supervisor-client.mts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const noReact = process.argv[2] === '--no-react';
const child = spawn(
  process.execPath,
  [
    resolve(
      root,
      process.platform === 'win32'
        ? 'tools/agent-debug/bootstrap.mts'
        : 'tools/agent-debug/group-supervisor.mts'
    ),
    ...(process.platform === 'win32' ? [] : ['dev']),
    '--remoteDebuggingPort',
    '9222',
    ...process.argv.slice(noReact ? 3 : 2),
  ],
  {
    cwd: root,
    stdio:
      process.platform === 'win32'
        ? ['inherit', 'pipe', 'pipe']
        : ['inherit', 'pipe', 'pipe', 'ipc'],
    // The live supervisor is the sole process that signals its own group.
    detached: process.platform !== 'win32',
    env: {
      ...process.env,
      VITE_AGENT_TEAMS_REACT_DEBUG: noReact ? '0' : '1',
      // Isolated macOS dev profiles have no login keychain; avoid the system dialog.
      // The app still requires an unpackaged build. An explicit value wins.
      ...(process.platform === 'darwin' &&
      process.env.AGENT_TEAMS_ELECTRON_USER_DATA_DIR &&
      process.env.AGENT_TEAMS_ELECTRON_MOCK_KEYCHAIN === undefined
        ? { AGENT_TEAMS_ELECTRON_MOCK_KEYCHAIN: '1' }
        : {}),
    },
  }
);
let connection: Promise<(() => Promise<void>) | undefined> | undefined;
let lastEndpoint: string | undefined;
for (const [stream, destination] of [
  [child.stdout, process.stdout],
  [child.stderr, process.stderr],
] as const) {
  if (!stream) continue;
  stream.pipe(destination, { end: false });
  let tail = '';
  stream.on('data', (chunk: Buffer) => {
    tail = (tail + chunk.toString()).slice(-4096);
    for (const match of tail.matchAll(
      /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[\da-f-]{36})/gi
    )) {
      const endpoint = match[1];
      if (endpoint === lastEndpoint) continue;
      lastEndpoint = endpoint;
      connection = (connection ?? Promise.resolve(undefined))
        .then(async (cleanup) => {
          await cleanup?.();
          return publishConnection(root, endpoint);
        })
        .catch((error: unknown) => {
          console.error(`Could not register the dev:mcp endpoint: ${String(error)}`);
          return undefined;
        });
    }
    const newline = tail.lastIndexOf('\n');
    if (newline !== -1) tail = tail.slice(newline + 1);
  });
}
let stopping = false;
async function stop(signal: 'SIGHUP' | 'SIGINT' | 'SIGTERM'): Promise<void> {
  if (stopping) return;
  stopping = true;
  process.exitCode = signal === 'SIGHUP' ? 129 : signal === 'SIGINT' ? 130 : 143;
  if (!child.pid) return;
  const childPid = child.pid;
  if (process.platform === 'win32') {
    const taskkill = spawn(
      join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'),
      ['/PID', String(childPid), '/T', '/F'],
      { stdio: 'ignore', windowsHide: true }
    );
    await new Promise<void>((resolve) => {
      taskkill.once('error', (error) => {
        console.error(`Could not stop desktop process tree: ${error.message}`);
        process.exitCode = 1;
        child.kill();
        resolve();
      });
      taskkill.once('exit', (code) => {
        if (code !== 0 && child.exitCode === null && child.signalCode === null) {
          console.error(`Could not stop desktop process tree: taskkill exited with ${code}`);
          process.exitCode = 1;
          child.kill();
        }
        resolve();
      });
    });
    return;
  }
  try {
    await stopOwnedSupervisor(child, signal);
  } catch (error) {
    console.error(`Could not stop desktop process tree: ${String(error)}`);
    process.exitCode = 1;
    if (child.connected) child.disconnect();
    child.unref();
  }
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void stop(signal));
if (process.platform !== 'win32') process.on('SIGHUP', () => void stop('SIGHUP'));
child.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  if (!stopping) process.exitCode = code ?? (signal ? 1 : 0);
});
// Wait for both output pipes to drain before removing their published endpoint.
child.on('close', () => {
  void connection
    ?.then((cleanup) => cleanup?.())
    .catch((error: unknown) => {
      console.error(`Could not remove the dev:mcp endpoint: ${String(error)}`);
      process.exitCode = 1;
    });
});
