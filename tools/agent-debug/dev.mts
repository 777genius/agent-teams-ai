#!/usr/bin/env node
// The dev launcher is a supervised interactive process, not a finite command.
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { processGroupHasLiveMembers } from './process-list.mts';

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
    // A group lets us stop the wrapper and its Electron descendants even when
    // only this launcher receives a signal.
    detached: process.platform !== 'win32',
    env: { ...process.env, VITE_AGENT_TEAMS_REACT_DEBUG: '1' },
  }
);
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
  const group = -childPid;
  const send = (value: NodeJS.Signals): boolean => {
    try {
      process.kill(group, value);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
      if (
        (error as NodeJS.ErrnoException).code === 'EPERM' &&
        !processGroupHasLiveMembers(childPid)
      )
        return false;
      throw error;
    }
  };
  try {
    if (!processGroupHasLiveMembers(childPid) || !send(signal)) return;
    for (let i = 0; i < 40 && processGroupHasLiveMembers(childPid); i++)
      await new Promise((resolve) => setTimeout(resolve, 100));
    if (processGroupHasLiveMembers(childPid)) {
      send('SIGKILL');
      for (let i = 0; i < 20 && processGroupHasLiveMembers(childPid); i++)
        await new Promise((resolve) => setTimeout(resolve, 100));
      if (processGroupHasLiveMembers(childPid))
        throw new Error('Desktop process group did not exit');
    }
  } catch (error) {
    console.error(`Could not stop desktop process tree: ${String(error)}`);
    process.exitCode = 1;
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
