import assert from 'node:assert/strict';
import { execFileSync, spawnSync, type ChildProcess, type SpawnSyncReturns } from 'node:child_process';
import { readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { command, processTable, type ProcessIdentity } from './desktop-backend-observations.ts';
import { findIpcPair, linuxIpcEndpoints, macIpcEndpoints } from './desktop-ipc-pair.ts';

type CapturePhase = 'outer-child' | 'outer-row' | 'outer-identity' | 'dev-enumeration' | 'dev-ancestry' |
  'supervisor-enumeration' | 'ipc-first' | 'birth-capture' | 'verify-before-table' | 'verify-before-chain' |
  'verify-before-rows' | 'verify-before-birth' | 'verify-argv' | 'verify-executable' | 'verify-ipc-first' |
  'verify-after-table' | 'verify-after-chain' | 'verify-after-rows' | 'verify-after-birth' | 'verify-ipc-last';
type FailureCode = 'assertion' | 'probe-timeout' | 'probe-permission' | 'probe-missing' | 'probe-status' | 'probe-signalled' | 'other';
export interface DesktopDevCustody {
  readonly launcherGroup: number;
  readonly desktopGroup: number;
  readonly captureFailure: { phase: CapturePhase; code: FailureCode } | undefined;
  capture(): boolean;
  assertLive(): void;
  assertAbsent(): void;
}
interface Input { app: ChildProcess; launcherGroup: number; launcherIdentity: string; repo: string; devNode: string; port: number; noSandbox: boolean }
interface Captured { dev: ProcessIdentity; supervisor: ProcessIdentity; chain: (ProcessIdentity & { birth: string })[]; devBirth: string; supervisorBirth: string; ipc: string }

// OS-specific Host custody and live descriptor observation are outside the
// shared finite-command contract; the TEST harness owns these bounded probes.
const probe = (file: string, args: string[]) => execFileSync(file, args, {
  encoding: 'utf8', timeout: 3000, maxBuffer: 1024 * 1024,
});
function birth(pid: number): string {
  if (process.platform === 'linux') {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const end = stat.lastIndexOf(')'); assert.ok(end > 0);
    const fields = stat.slice(end + 2).trim().split(/\s+/u);
    assert.match(fields[19] ?? '', /^\d+$/u); return fields[19]!;
  }
  assert.equal(process.platform, 'darwin');
  const value = probe('/bin/ps', ['-p', String(pid), '-o', 'lstart=']).trim();
  assert.ok(value); return value;
}
/** Parse only two complete system codesign executable records; no output grants signal authority. */
export function matchesDarwinExecutablePaths(result: SpawnSyncReturns<string>, node: string): boolean {
  if (result.error || result.signal || result.status !== 0 || result.stdout !== '') return false;
  const match = /^Executable=(\/[^\r\n]+)\nExecutable=(\/[^\r\n]+)\n$/u.exec(result.stderr);
  if (!match) return false;
  try {
    const expected = realpathSync(node);
    return realpathSync(match[1]!) === expected && realpathSync(match[2]!) === expected;
  } catch { return false; }
}
function nodeExecutables(dev: number, supervisor: number, node: string): boolean {
  const expected = realpathSync(node);
  if (process.platform === 'linux')
    return [dev, supervisor].every(pid => realpathSync(readlinkSync(`/proc/${pid}/exe`)) === expected);
  assert.equal(process.platform, 'darwin');
  assert.ok(Number.isSafeInteger(dev) && dev > 0 && Number.isSafeInteger(supervisor) && supervisor > 0 && dev !== supervisor);
  // codesign resolves each PID through the system dynamic-code interface and proc_pidpath;
  // ps comm/argv are not executable identity. The output is never retained or logged.
  const result = spawnSync('/usr/bin/codesign', ['-d', String(dev), String(supervisor)], {
    encoding: 'utf8', timeout: 3000, maxBuffer: 16384, cwd: '/private/tmp',
    env: { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' },
  });
  if (result.error) {
    const failure = new Error('system executable lookup failed') as NodeJS.ErrnoException;
    const code = (result.error as NodeJS.ErrnoException).code;
    if (['ETIMEDOUT', 'EACCES', 'EPERM', 'ENOENT', 'ESRCH'].includes(code ?? '')) failure.code = code;
    throw failure;
  }
  if (result.signal) throw Object.assign(new Error('system executable lookup signalled'), { signal: result.signal });
  if (result.status !== 0) throw Object.assign(new Error('system executable lookup refused'), { status: result.status });
  return matchesDarwinExecutablePaths(result, expected);
}
function ipcPair(dev: number, supervisor: number): string | undefined {
  if (process.platform === 'darwin')
    return findIpcPair(macIpcEndpoints(probe('/usr/sbin/lsof', ['-nP', '-a', '-p', `${dev},${supervisor}`, '-U', '-Fpfdtn']), [dev, supervisor]), dev, supervisor);
  assert.equal(process.platform, 'linux');
  const pair = findIpcPair(linuxIpcEndpoints(probe('/usr/bin/ss', ['-xnep'])), dev, supervisor);
  if (!pair) return;
  const [fd, local, peer] = pair.split('/');
  assert.ok(readlinkSync(`/proc/${supervisor}/fd/3`) === `socket:[${local}]`, 'supervisor IPC descriptor changed');
  assert.ok(readlinkSync(`/proc/${dev}/fd/${fd}`) === `socket:[${peer}]`, 'dev IPC descriptor changed');
  return pair;
}
export function classifyDesktopCustodyFailure(error: unknown): FailureCode {
  if (error instanceof assert.AssertionError) return 'assertion';
  if (!error || typeof error !== 'object') return 'other';
  const value = error as { code?: unknown; status?: unknown; signal?: unknown };
  if (value.code === 'ETIMEDOUT') return 'probe-timeout';
  if (value.code === 'EACCES' || value.code === 'EPERM') return 'probe-permission';
  if (value.code === 'ENOENT' || value.code === 'ESRCH') return 'probe-missing';
  if (typeof value.signal === 'string') return 'probe-signalled';
  if (typeof value.status === 'number') return 'probe-status';
  return 'other';
}

function same(a: ProcessIdentity | undefined, b: ProcessIdentity): boolean {
  return !!a && a.pid === b.pid && a.ppid === b.ppid && a.pgid === b.pgid;
}
export function createDesktopDevCustody(input: Input): DesktopDevCustody {
  const { app, launcherGroup, launcherIdentity, repo, devNode, port, noSandbox } = input;
  assert.ok(app.pid === launcherGroup && launcherGroup > 0 && launcherIdentity);
  assert.ok(Number.isSafeInteger(port) && port >= 1024 && port <= 65535);
  const forwarded = `--remoteDebuggingPort ${port}${noSandbox ? ' --noSandbox' : ''}`;
  const devCommands = new Set([`node ./tools/agent-debug/dev.mts ${forwarded}`, `${devNode} ./tools/agent-debug/dev.mts ${forwarded}`]);
  const supervisorCommand = `${devNode} ${join(repo, 'tools/agent-debug/group-supervisor.mts')} dev --remoteDebuggingPort 9222 ${forwarded}`;
  let selected: Captured | undefined;
  let phase: CapturePhase = 'outer-child';
  let captureFailure: { phase: CapturePhase; code: FailureCode } | undefined;
  const outer = (table: ProcessIdentity[]) => {
    phase = 'outer-child'; assert.equal(app.pid, launcherGroup); assert.equal(app.exitCode, null); assert.equal(app.signalCode, null);
    phase = 'outer-row'; const row = table.find(item => item.pid === launcherGroup);
    assert.ok(row && row.ppid === process.pid && row.pgid === launcherGroup);
    phase = 'outer-identity'; assert.equal(probe('/bin/ps', ['-p', String(launcherGroup), '-o', 'lstart=,command=']).trim(), launcherIdentity);
  };
  const ancestry = (table: ProcessIdentity[], dev: ProcessIdentity): ProcessIdentity[] | undefined => {
    const chain: ProcessIdentity[] = []; const seen = new Set<number>();
    let row: ProcessIdentity | undefined = dev;
    while (row && row.pid !== launcherGroup && chain.length < 64) {
      if (row.pgid !== launcherGroup || seen.has(row.pid)) return;
      seen.add(row.pid); chain.push(row); row = table.find(item => item.pid === row!.ppid);
    }
    return row?.pid === launcherGroup ? chain : undefined;
  };
  const verifyChain = (table: ProcessIdentity[], value: Captured) => {
    const chain = ancestry(table, table.find(row => row.pid === value.dev.pid)!);
    assert.ok(chain && chain.length === value.chain.length && chain.every((row, i) => same(row, value.chain[i]!) && birth(row.pid) === value.chain[i]!.birth), 'desktop launcher ancestry changed');
  };
  const verify = (value: Captured) => {
    phase = 'verify-before-table'; const before = processTable(); outer(before); phase = 'verify-before-chain'; verifyChain(before, value);
    phase = 'verify-before-rows';
    assert.ok(same(before.find(row => row.pid === value.dev.pid), value.dev));
    assert.ok(same(before.find(row => row.pid === value.supervisor.pid), value.supervisor));
    phase = 'verify-before-birth'; assert.equal(birth(value.dev.pid), value.devBirth); assert.equal(birth(value.supervisor.pid), value.supervisorBirth);
    phase = 'verify-argv'; assert.ok(devCommands.has(command(value.dev.pid))); assert.equal(command(value.supervisor.pid), supervisorCommand);
    phase = 'verify-executable'; assert.ok(nodeExecutables(value.dev.pid, value.supervisor.pid, devNode));
    phase = 'verify-ipc-first'; assert.ok(ipcPair(value.dev.pid, value.supervisor.pid) === value.ipc, 'captured supervisor IPC changed');
    phase = 'verify-after-table'; const after = processTable(); outer(after); phase = 'verify-after-chain'; verifyChain(after, value);
    phase = 'verify-after-rows';
    assert.ok(same(after.find(row => row.pid === value.dev.pid), value.dev));
    assert.ok(same(after.find(row => row.pid === value.supervisor.pid), value.supervisor));
    phase = 'verify-after-birth'; assert.equal(birth(value.dev.pid), value.devBirth); assert.equal(birth(value.supervisor.pid), value.supervisorBirth);
    phase = 'verify-ipc-last'; assert.ok(ipcPair(value.dev.pid, value.supervisor.pid) === value.ipc, 'captured supervisor IPC changed');
  };
  return {
    launcherGroup,
    get desktopGroup() { assert.ok(selected, 'desktop supervisor has not been captured'); return selected.supervisor.pid; },
    get captureFailure() { return captureFailure; },
    capture() {
      try {
        if (selected) { verify(selected); return true; }
        phase = 'verify-before-table'; const table = processTable(); outer(table);
        phase = 'dev-enumeration'; assert.ok(table.filter(row => row.pgid === launcherGroup).length <= 256, 'launcher group exceeds bounded custody');
        const devs = table.filter(row => row.pgid === launcherGroup && row.pid !== launcherGroup && devCommands.has(command(row.pid)));
        assert.ok(devs.length <= 1, 'ambiguous dev launcher');
        if (!devs.length) return false;
        const dev = devs[0]!;
        phase = 'dev-ancestry'; const chain = ancestry(table, dev);
        assert.ok(chain, 'dev launcher is not a descendant of original pnpm');
        phase = 'supervisor-enumeration'; const supers = table.filter(row => row.ppid === dev.pid && row.pgid === row.pid && command(row.pid) === supervisorCommand);
        assert.ok(supers.length <= 1, 'ambiguous desktop supervisor');
        if (!supers.length) return false;
        const supervisor = supers[0]!;
        phase = 'ipc-first'; const ipc = ipcPair(dev.pid, supervisor.pid);
        assert.ok(ipc, 'desktop supervisor IPC is not provably connected');
        phase = 'birth-capture'; const value = { dev, supervisor, chain: chain.map(row => ({ ...row, birth: birth(row.pid) })), devBirth: birth(dev.pid), supervisorBirth: birth(supervisor.pid), ipc };
        verify(value); selected = value; return true;
      } catch (error) { captureFailure = { phase, code: classifyDesktopCustodyFailure(error) }; throw error; }
    },
    assertLive() { assert.ok(selected, 'desktop supervisor not captured'); verify(selected); },
    assertAbsent() {
      assert.ok(selected, 'desktop supervisor not captured; cleanup is unknown');
      assert.ok(app.exitCode !== null || app.signalCode !== null, 'original launcher not reaped');
      const table = processTable();
      assert.ok(!table.some(row => row.pgid === launcherGroup || row.pgid === selected!.supervisor.pid), 'captured groups remain');
    },
  };
}
