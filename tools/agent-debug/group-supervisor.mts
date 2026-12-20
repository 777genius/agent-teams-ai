#!/usr/bin/env node
// Owns one POSIX process group. Only its live leader signals the group.
import { spawn, spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasOtherLiveGroupMembers } from './group-members.mts';

if (process.platform === 'win32' || !process.send) throw new Error('POSIX IPC supervisor required');
const groupCheck = spawnSync('ps', ['-p', String(process.pid), '-o', 'pgid='], {
  encoding: 'utf8',
  timeout: 2000,
});
if (groupCheck.status !== 0 || Number(groupCheck.stdout.trim()) !== process.pid)
  throw new Error('Supervisor must lead its own process group');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const [role, ...args] = process.argv.slice(2);
if (role !== 'dev' && role !== 'smoke' && role !== 'smoke-direct' && role !== 'fixture')
  throw new Error('Unknown supervisor role');
if (role === 'fixture' && process.env.AGENT_TEAMS_SUPERVISOR_TEST !== '1')
  throw new Error('Supervisor fixture is test-only');
if (role === 'smoke' && !['dev:mcp', 'dev:mcp:plain'].includes(args[0] ?? ''))
  throw new Error('Unknown desktop command');
const command = role === 'smoke' ? 'pnpm' : process.execPath;
const commandArgs =
  role === 'dev'
    ? [resolve(root, 'tools/agent-debug/bootstrap.mts'), ...args]
    : role === 'smoke-direct'
      ? [resolve(root, 'tools/agent-debug/dev.mts'), ...args]
      : role === 'fixture'
        ? [resolve(root, 'tools/agent-debug/supervisor-fixture.mts')]
        : args;
let stopping = false;
const delay = (ms: number) => new Promise((done) => setTimeout(done, ms));
function groupHasOtherLiveProcesses(): boolean {
  const ps = spawnSync('ps', ['-axo', 'pid=,pgid=,stat='], { encoding: 'utf8', timeout: 2000 });
  if (ps.status !== 0)
    throw new Error(
      `Cannot inspect the owned process group (status=${ps.status}, signal=${ps.signal}, error=${ps.error?.message ?? 'none'})`
    );
  return hasOtherLiveGroupMembers(ps.stdout, process.pid, new Set([process.pid, ps.pid]));
}
type StopSignal = 'SIGHUP' | 'SIGINT' | 'SIGTERM';
function stop(signal: StopSignal, exitCode: number): void {
  if (stopping) return;
  stopping = true;
  // This process is still the group leader during the syscall, so its group ID
  // cannot have been recycled to an unrelated process.
  process.kill(-process.pid, signal);
  void (async () => {
    // The outer smoke group must give the nested desktop supervisor time to stop.
    const timeout =
      role === 'fixture' && process.env.AGENT_TEAMS_SUPERVISOR_FORCE_TEST === '1'
        ? 500
        : role === 'smoke' || role === 'smoke-direct'
          ? 30000
          : 15000;
    const deadline = Date.now() + timeout;
    let lastError: unknown;
    while (Date.now() < deadline) {
      try {
        if (!groupHasOtherLiveProcesses()) process.exit(exitCode);
        lastError = undefined;
      } catch (error) {
        // A concurrent shutdown can interrupt the ps probe; retry while the
        // live group leader still anchors ownership.
        lastError = error;
      }
      await delay(100);
    }
    console.error(
      lastError
        ? `Could not inspect desktop process group: ${String(lastError)}`
        : 'Desktop process group did not stop; forcing shutdown'
    );
    // The parent must distinguish our escalation from an unrelated SIGKILL.
    // Flush this message before the live group leader signals its own group.
    const forceStop = () => process.kill(-process.pid, 'SIGKILL');
    if (process.connected && process.send) {
      try {
        process.send({ action: 'escalating-shutdown' }, forceStop);
      } catch {
        forceStop();
      }
    } else forceStop();
  })();
}
for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM'] as const)
  process.on(signal, () =>
    stop(signal, signal === 'SIGHUP' ? 129 : signal === 'SIGINT' ? 130 : 143)
  );
process.on('message', (message: unknown) => {
  if (typeof message !== 'object' || message === null || !('signal' in message)) return;
  const signal = message.signal;
  if (signal !== 'SIGHUP' && signal !== 'SIGINT' && signal !== 'SIGTERM') return;
  if ('action' in message && message.action === 'signal-child' && role === 'smoke-direct') {
    if (child.exitCode === null && child.signalCode === null) child.kill(signal);
    return;
  }
  if (!('action' in message) || message.action === 'stop')
    stop(signal, signal === 'SIGHUP' ? 129 : signal === 'SIGINT' ? 130 : 143);
});
process.on('disconnect', () => stop('SIGTERM', 1));
const child = spawn(command, commandArgs, { cwd: root, stdio: 'inherit', env: process.env });
child.on('error', (error) => {
  console.error(`Desktop launcher failed: ${error.message}`);
  stop('SIGTERM', 1);
});
child.on('exit', (code, signal) => stop('SIGTERM', code ?? (signal ? 1 : 0)));
