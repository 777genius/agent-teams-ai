#!/usr/bin/env node
/** Run under dbus-run-session; every display, keyring and process is disposable. */
import assert from 'node:assert/strict';
import { type ChildProcess, execFile, spawn, type SpawnOptions } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { ownedKeyringReady } from './keyring-readiness.ts';

const exec = promisify(execFile);
const deviceFlow = process.argv.includes('--device-flow');
const projectHistory = process.argv.includes('--project-team-history');
const sourceSelection = process.argv.includes('--opencode-source-selection');
const hostSkills = process.argv.includes('--host-emulated-skills');
if (sourceSelection) {
  assert.equal([process.env.OPENCODE_V1_UI_SOURCE_SELECTION_GO, process.env.OPENCODE_V2_UI_SOURCE_SELECTION_GO]
    .filter((value) => value === '1').length, 1, 'Source-selection session requires exactly one OpenCode generation.');
  assert.deepEqual(process.argv.slice(2), ['--opencode-source-selection']);
}
if (hostSkills) {
  assert.deepEqual(
    process.argv.slice(2), ['--host-emulated-skills'], 'Skills session accepts only its fixed target.'
  );
  assert.equal(
    process.env.LEGACY_DESKTOP_BACKEND_GO, '1', 'Skills session requires original Desktop authorization.'
  );
  assert.equal(
    process.env.LEGACY_DESKTOP_EMULATED_ONLY, '1', 'Skills session requires provider emulation.'
  );
  assert.equal(
    process.env.LEGACY_DESKTOP_PROOF_MODE, 'skills-ui', 'Skills session requires its original proof mode.'
  );
  assert.ok(process.env.LEGACY_DESKTOP_TEST_DISPLAY, 'Skills session requires its original display.');
  assert.ok(
    process.env.LEGACY_DESKTOP_TEST_XAUTHORITY, 'Skills session requires its original display authorization.'
  );
  assert.equal(
    process.env.DISPLAY, process.env.LEGACY_DESKTOP_TEST_DISPLAY, 'Skills display must match its original.'
  );
  assert.equal(
    process.env.XAUTHORITY, process.env.LEGACY_DESKTOP_TEST_XAUTHORITY,
    'Skills display authorization must match its original.'
  );
}
if (process.platform !== 'linux') throw new Error('This harness requires Linux.');
if (!process.env.DBUS_SESSION_BUS_ADDRESS)
  throw new Error('Start this harness with dbus-run-session.');
const root = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-native-TEST-'));
const env = {
  ...process.env,
  XDG_RUNTIME_DIR: path.join(root, 'runtime'),
  XDG_DATA_HOME: path.join(root, 'data'),
  XDG_CONFIG_HOME: path.join(root, 'config'),
  XDG_CURRENT_DESKTOP: 'GNOME',
  ...(sourceSelection || hostSkills ? { DESKTOP_SESSION: 'gnome' } : {}),
  GNOME_KEYRING_CONTROL: path.join(root, 'runtime'),
  DISPLAY: process.env.DISPLAY,
};
await Promise.all(
  [env.XDG_RUNTIME_DIR, env.XDG_DATA_HOME, env.XDG_CONFIG_HOME].map(async (directory) => {
    await mkdir(directory, { mode: 0o700 });
    await chmod(directory, 0o700);
  })
);
const children: ChildProcess[] = [];
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
function start(command: string, args: string[], extra: SpawnOptions = {}): ChildProcess {
  const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'], ...extra });
  children.push(child);
  child.on('error', (error) => process.stderr.write(`${command}: ${error.message}\n`));
  assert(child.stderr, 'Owned fixture subprocess must pipe its error output.');
  child.stderr.on('data', (chunk: Buffer) => process.stderr.write(chunk));
  return child;
}
function stop() {
  for (const child of children.toReversed()) if (child.exitCode === null) child.kill('SIGTERM');
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);

try {
  // Skills retains its original outer xvfb-run and its owned authorization file.
  if (!hostSkills) {
    const xvfb = start(
      process.env.PR_MONITOR_E2E_XVFB ?? 'Xvfb',
      ['-displayfd', '3', '-screen', '0', '1440x1000x24', '-nolisten', 'tcp'],
      { stdio: ['ignore', 'ignore', 'pipe', 'pipe'] }
    );
    let display = '';
    const displayPipe = xvfb.stdio[3];
    assert(displayPipe, 'Xvfb display descriptor must be piped.');
    displayPipe.on('data', (data: Buffer) => {
      display += data.toString();
    });
    for (let attempt = 0; attempt < 100 && !display.includes('\n'); attempt++) {
      if (xvfb.exitCode !== null) throw new Error('Private Xvfb exited before readiness.');
      await pause(100);
    }
    if (!/^\d+\s*$/.test(display)) throw new Error('Private Xvfb did not expose a display.');
    env.DISPLAY = `:${display.trim()}`;
  }
  // D-Bus activation inherits the bus's environment, not this child's env.
  // Update only the disposable session bus, never the systemd/user manager.
  await exec(
    'dbus-update-activation-environment',
    [
      'DISPLAY',
      'XDG_RUNTIME_DIR',
      'XDG_DATA_HOME',
      'XDG_CONFIG_HOME',
      'XDG_CURRENT_DESKTOP',
      'GNOME_KEYRING_CONTROL',
    ],
    { env, timeout: 1000 }
  );
  const keyring = start(
    process.env.PR_MONITOR_E2E_KEYRING ?? 'gnome-keyring-daemon',
    [
      '--foreground',
      '--unlock',
      '--components=secrets',
      '--control-directory',
      env.XDG_RUNTIME_DIR,
    ],
    { stdio: ['pipe', 'pipe', 'pipe'] }
  );
  assert(keyring.stdin, 'Owned keyring must accept its disposable unlock secret.');
  assert(keyring.pid, 'Owned keyring must expose its process identity.');
  keyring.stdin.end(randomBytes(32).toString('hex'));
  let ready = false;
  for (let attempt = 0; attempt < 100 && !ready; attempt++) {
    if (keyring.exitCode !== null || keyring.signalCode !== null)
      throw new Error('Private system keyring exited.');
    // All readiness reads share the original per-attempt 1s budget.
    const deadline = Date.now() + 1000;
    ready = await ownedKeyringReady(keyring.pid, async (args) => {
      const timeout = deadline - Date.now();
      if (timeout <= 0) throw new Error('Private keyring readiness probe timed out.');
      return exec('gdbus', args, { env, timeout });
    });
    if (!ready) await pause(100);
  }
  if (!ready) throw new Error('Private system keyring was not ready.');
  const harness = start(process.execPath, hostSkills ? [
    fileURLToPath(new URL('../../legacy-agent-host/desktop-backend-smoke.ts', import.meta.url)),
  ] : sourceSelection ? [
    '--test',
    fileURLToPath(new URL('../../legacy-agent-host/desktop-runtime-source-selection.native.ts', import.meta.url)),
  ] : [
    ...(projectHistory ? ['--import', 'tsx'] : []),
    fileURLToPath(new URL(projectHistory ? '../project-scoped-team-history-desktop.ts' : '../pr-monitor-desktop.ts', import.meta.url)),
    ...(deviceFlow ? ['--device-flow'] : []),
    ...(process.argv.includes('--packaged') ? ['--packaged'] : []),
    ...(process.argv.includes('--visual') ? ['--visual'] : []),
  ]);
  assert(harness.stdout, 'Owned harness must pipe its output.');
  harness.stdout.pipe(process.stdout);
  const exitCode = await new Promise<number>((resolve) => {
    harness.once('error', () => resolve(1));
    harness.once('exit', (code) => resolve(code ?? 1));
  });
  process.exitCode = exitCode;
} finally {
  stop();
  await rm(root, { recursive: true, force: true });
}
