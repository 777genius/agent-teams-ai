import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { classifyDesktopCustodyFailure, createDesktopDevCustody } from './desktop-dev-custody.ts';

// Isolated process fixture; it never launches Electron, providers, or user data.
test('retains a real supervisor IPC pair and rejects disconnect before shutdown', { timeout: 30000 }, async () => {
  assert.ok(process.platform === 'darwin' || process.platform === 'linux');
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-desktop-custody-')));
  const directory = join(root, 'tools/agent-debug'); await mkdir(directory, { recursive: true });
  await writeFile(join(root, 'launcher.mjs'), `import { spawn } from 'node:child_process';
const child = spawn('node', ['./tools/agent-debug/dev.mts', '--remoteDebuggingPort', '15555'], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
process.on('message', value => child.send(value)); child.on('message', value => process.send(value));
process.on('SIGTERM', () => child.kill('SIGTERM'));
child.on('exit', () => process.exit(0));`);
  await writeFile(join(directory, 'dev.mts'), `import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
const child = spawn(process.execPath, [resolve('tools/agent-debug/group-supervisor.mts'), 'dev', '--remoteDebuggingPort', '9222', ...process.argv.slice(2)], { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
process.on('message', () => { child.disconnect(); process.send('disconnected'); });
process.on('SIGTERM', () => child.kill('SIGTERM'));
child.on('exit', () => process.exit(0));`);
  await writeFile(join(directory, 'group-supervisor.mts'), `setInterval(() => {}, 1000);
process.on('disconnect', () => {}); process.on('SIGTERM', () => process.exit(0));`);
  const app = spawn(process.execPath, [join(root, 'launcher.mjs')], {
    cwd: root, detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    env: { HOME: root, TMPDIR: root, PATH: `${dirname(process.execPath)}:/usr/bin:/bin` },
  });
  assert.ok(app.pid);
  let custody: ReturnType<typeof createDesktopDevCustody> | undefined;
  try {
    const identity = execFileSync('/bin/ps', ['-p', String(app.pid), '-o', 'lstart=,command='], { encoding: 'utf8' }).trim();
    custody = createDesktopDevCustody({ app, launcherGroup: app.pid, launcherIdentity: identity,
      repo: root, devNode: process.execPath, port: 15555, noSandbox: false });
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline && !custody.capture()) await new Promise(done => setTimeout(done, 25));
    assert.ok(custody.desktopGroup > 0);
    custody.assertLive();
    const disconnected = once(app, 'message'); app.send('disconnect');
    assert.equal((await disconnected)[0], 'disconnected');
    assert.throws(() => custody!.assertLive());
  } finally {
    if (app.exitCode === null && app.signalCode === null) app.kill('SIGTERM');
    await new Promise<void>((done, reject) => {
      if (app.exitCode !== null || app.signalCode !== null) return done();
      const timer = setTimeout(() => reject(new Error('TEST launcher did not exit')), 5000);
      app.once('exit', () => { clearTimeout(timer); done(); });
    });
    custody?.assertAbsent();
    await rm(root, { recursive: true, force: true });
  }
});

test('capture reports only an allowlisted phase and code, never raw exception data', { timeout: 10000 }, async () => {
  const app = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    detached: true, stdio: ['ignore', 'ignore', 'ignore'], env: { PATH: '/usr/bin:/bin' },
  });
  assert.ok(app.pid);
  try {
    const custody = createDesktopDevCustody({ app, launcherGroup: app.pid, launcherIdentity: 'TEST-private-identity',
      repo: '/TEST-repo', devNode: process.execPath, port: 15555, noSandbox: false });
    assert.throws(() => custody.capture());
    assert.deepEqual(custody.captureFailure, { phase: 'outer-identity', code: 'assertion' });
    assert.ok(!JSON.stringify(custody.captureFailure).includes('TEST-private-identity'));
  } finally {
    if (app.exitCode === null && app.signalCode === null) {
      const exited = once(app, 'exit'); app.kill('SIGTERM'); await exited;
    }
  }
});

test('failure codes are allowlisted and never include probe messages or paths', () => {
  assert.equal(classifyDesktopCustodyFailure(new assert.AssertionError({ message: 'TEST-private' })), 'assertion');
  for (const [code, expected] of [['ETIMEDOUT', 'probe-timeout'], ['EACCES', 'probe-permission'],
    ['EPERM', 'probe-permission'], ['ENOENT', 'probe-missing'], ['ESRCH', 'probe-missing'],
    ['TEST-private', 'other']] as const)
    assert.equal(classifyDesktopCustodyFailure({ code, message: '/TEST-private' }), expected);
  assert.equal(classifyDesktopCustodyFailure({ status: 1, message: 'TEST-private' }), 'probe-status');
  assert.equal(classifyDesktopCustodyFailure({ signal: 'SIGTERM', message: 'TEST-private' }), 'probe-signalled');
});
