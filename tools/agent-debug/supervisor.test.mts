import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { stopOwnedSupervisor } from './supervisor-client.mts';

test(
  'supervisor retires a descendant after its wrapper is killed',
  { skip: process.platform === 'win32', timeout: 20000 },
  async () => {
    const supervisor = spawn(
      process.execPath,
      [fileURLToPath(new URL('./group-supervisor.mts', import.meta.url)), 'fixture'],
      {
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        env: { ...process.env, AGENT_TEAMS_SUPERVISOR_TEST: '1' },
      }
    );
    assert(supervisor.stdout && supervisor.stderr);
    let output = '';
    supervisor.stdout.on('data', (chunk) => {
      output += chunk;
    });
    supervisor.stderr.on('data', (chunk) => {
      output += chunk;
    });
    try {
      const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
        (resolve, reject) => {
          supervisor.once('error', reject);
          supervisor.once('close', (code, signal) => resolve({ code, signal }));
        }
      );
      assert.deepEqual(result, { code: 1, signal: null }, output);
      const pid = Number(output.match(/fixture-child:(\d+)/)?.[1]);
      assert(pid > 1, output);
      const ps = spawnSync('ps', ['-p', String(pid), '-o', 'stat='], { encoding: 'utf8' });
      assert(
        ps.status !== 0 || !ps.stdout.trim() || ps.stdout.trim().startsWith('Z'),
        'Fixture descendant survived'
      );
    } finally {
      if (supervisor.exitCode === null && supervisor.signalCode === null)
        await stopOwnedSupervisor(supervisor, 'SIGTERM');
    }
  }
);

test(
  'supervisor reports and verifies its own forced group shutdown',
  { skip: process.platform === 'win32', timeout: 10000 },
  async () => {
    const supervisor = spawn(
      process.execPath,
      [fileURLToPath(new URL('./group-supervisor.mts', import.meta.url)), 'fixture'],
      {
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        env: {
          ...process.env,
          AGENT_TEAMS_SUPERVISOR_TEST: '1',
          AGENT_TEAMS_SUPERVISOR_FORCE_TEST: '1',
        },
      }
    );
    assert(supervisor.stdout);
    await new Promise<void>((resolve, reject) => {
      supervisor.once('error', reject);
      supervisor.stdout!.once('data', () => resolve());
    });
    await stopOwnedSupervisor(supervisor, 'SIGTERM', 7000);
    assert.equal(supervisor.signalCode, 'SIGKILL');
  }
);

test(
  'an unannounced SIGKILL remains a shutdown failure',
  { skip: process.platform === 'win32', timeout: 10000 },
  async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    const result = stopOwnedSupervisor(child, 'SIGTERM', 5000);
    child.kill('SIGKILL');
    await assert.rejects(result, /terminated by SIGKILL/);
  }
);
