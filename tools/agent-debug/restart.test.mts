import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { discoverConnection } from './connection.mts';

test(
  'launcher replaces its discoverable CDP identity after Electron restarts',
  { skip: process.platform === 'win32', timeout: 30000 },
  async () => {
    const home = await mkdtemp(join(tmpdir(), 'agent-debug-restart-TEST-'));
    const checkout = join(home, 'checkout');
    const tools = join(checkout, 'tools/agent-debug');
    await mkdir(tools, { recursive: true });
    const root = await realpath(checkout);
    for (const file of [
      'dev.mts',
      'group-supervisor.mts',
      'supervisor-client.mts',
      'group-members.mts',
      'connection.mts',
    ])
      await copyFile(fileURLToPath(new URL(`./${file}`, import.meta.url)), join(tools, file));
    await writeFile(
      join(tools, 'bootstrap.mts'),
      `
    import { createServer } from 'node:http';
    import { randomUUID } from 'node:crypto';
    let first = ''; let second = '';
    const a = createServer((req, res) => {
      if (req.url === '/restart') console.error('DevTools listening on ' + second);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ webSocketDebuggerUrl: first }));
    });
    const b = createServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ webSocketDebuggerUrl: second }));
    });
    await new Promise((resolve) => a.listen(0, '127.0.0.1', resolve));
    await new Promise((resolve) => b.listen(0, '127.0.0.1', resolve));
    first = 'ws://127.0.0.1:' + a.address().port + '/devtools/browser/' + randomUUID();
    second = 'ws://127.0.0.1:' + b.address().port + '/devtools/browser/' + randomUUID();
    console.error('DevTools listening on ' + first);
    console.log('second-port:' + b.address().port);
  `
    );
    const child = spawn(process.execPath, [join(tools, 'dev.mts')], {
      cwd: root,
      env: { ...process.env, HOME: home },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', (data) => {
        output += data;
      });
    const exited = new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', () => resolve());
    });
    const waitUntil = async (condition: () => Promise<boolean>) => {
      const until = Date.now() + 10000;
      while (Date.now() < until) {
        if (child.exitCode !== null || child.signalCode !== null)
          throw new Error(`Launcher exited: ${output}`);
        if (await condition()) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(`Timed out waiting for launcher: ${output}`);
    };
    try {
      let firstPort = '';
      await waitUntil(async () => {
        try {
          firstPort = await discoverConnection(root, home);
          return true;
        } catch {
          return false;
        }
      });
      await waitUntil(async () => /second-port:\d+/.test(output));
      const secondPort = output.match(/second-port:(\d+)/)?.[1];
      assert(secondPort && secondPort !== firstPort);
      await fetch(`http://127.0.0.1:${firstPort}/restart`);
      await waitUntil(async () => {
        try {
          return (await discoverConnection(root, home)) === secondPort;
        } catch {
          return false;
        }
      });
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      await exited;
      const sessions = join(home, '.agent-teams/debug-sessions');
      for (const directory of await readdir(sessions).catch(() => []))
        assert.deepEqual(await readdir(join(sessions, directory)), []);
      await rm(home, { recursive: true, force: true });
    }
  }
);
