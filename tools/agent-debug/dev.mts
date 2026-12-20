#!/usr/bin/env node
// The dev launcher is a supervised interactive process, not a finite command.
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const child = spawn(
  process.execPath,
  [
    resolve(root, 'scripts/dev-with-runtime.mjs'),
    '--remoteDebuggingPort',
    '9222',
    ...process.argv.slice(2),
  ],
  {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, VITE_AGENT_TEAMS_REACT_DEBUG: '1' },
  }
);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => child.kill(signal));
child.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
