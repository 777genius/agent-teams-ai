#!/usr/bin/env node
import assert from 'node:assert/strict';
import { type ChildProcess, execFile, spawn, type SpawnOptions } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/**
 * linux-session.ts supplies the disposable display and keyring used by the
 * native PR Monitor fixture. Run it under dbus-run-session so activation and
 * collection checks address a private bus. Device Flow starts only after that
 * bus exposes an unlocked default collection; process startup alone does not
 * establish that credentials can be encrypted by the application's keychain.
 *
 * Xvfb chooses its display after the bus has started. Its display and temporary
 * XDG directories must reach D-Bus activation before any keyring request, so
 * activated keyring helpers share this fixture's environment. Cleanup terminates
 * only child processes started here and removes only this fixture's directory.
 */
const exec = promisify(execFile);
const deviceFlow = process.argv.includes('--device-flow');
if (process.platform !== 'linux') throw new Error('This harness requires Linux.');
if (deviceFlow && !process.env.DBUS_SESSION_BUS_ADDRESS)
  throw new Error('Start this harness with dbus-run-session.');
const root = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-native-TEST-'));
const env = {
  ...process.env,
  XDG_RUNTIME_DIR: path.join(root, 'runtime'),
  XDG_DATA_HOME: path.join(root, 'data'),
  XDG_CONFIG_HOME: path.join(root, 'config'),
  XDG_CURRENT_DESKTOP: 'GNOME',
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
  if (deviceFlow) {
    // The private bus inherited the pre-Xvfb environment. Update its activation
    // environment before helpers can start with an absent display or user paths.
    await exec(
      'dbus-update-activation-environment',
      ['DISPLAY', 'XDG_RUNTIME_DIR', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME'],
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
    keyring.stdin.end(randomBytes(32).toString('hex'));
    let ready = false;
    for (let attempt = 0; attempt < 100 && !ready; attempt++) {
      if (keyring.exitCode !== null) throw new Error('Private system keyring exited.');
      // Poll the bus itself before addressing Secret Service. A request to an
      // unowned service can activate a second daemon before our unlock completes.
      const owner = await exec(
        'gdbus',
        [
          'call',
          '--session',
          '--dest',
          'org.freedesktop.DBus',
          '--object-path',
          '/org/freedesktop/DBus',
          '--method',
          'org.freedesktop.DBus.GetConnectionUnixProcessID',
          'org.freedesktop.secrets',
        ],
        { env, timeout: 1000 }
      ).then(
        ({ stdout }) => stdout.trim(),
        () => ''
      );
      if (!owner) {
        await pause(100);
        continue;
      }
      assert.equal(owner, `(uint32 ${keyring.pid},)`, 'Secret Service must be our owned keyring.');
      ready = await exec(
        'gdbus',
        [
          'call',
          '--session',
          '--dest',
          'org.freedesktop.secrets',
          '--object-path',
          '/org/freedesktop/secrets/aliases/default',
          '--method',
          'org.freedesktop.DBus.Properties.Get',
          'org.freedesktop.Secret.Collection',
          'Locked',
        ],
        { env, timeout: 1000 }
      ).then(
        ({ stdout }) => stdout.trim() === '(<false>,)',
        () => false
      );
      if (!ready) await pause(100);
    }
    if (!ready) throw new Error('Private system keyring default collection was not unlocked.');
  }
  const harness = start(process.execPath, [
    fileURLToPath(new URL('../pr-monitor-desktop.ts', import.meta.url)),
    ...(deviceFlow ? ['--device-flow'] : []),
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
