import { open, readdir, readlink, realpath, stat } from 'node:fs/promises';

import { readProcessStartTimeMs } from '@main/utils/processStartTime';

import { containingProcessRoot, localProcessProbe } from './localProcessProbe';
import { MAX_LOCAL_PROCESSES, MAX_PROCESS_COMMAND_BYTES } from './localProcessTypes';

import type { LocalProcessRead, LocalProcessRecord } from './localProcessTypes';

interface UnixIdentity {
  pid: number;
  parentPid: number;
  startIdentity: string;
  startedAt?: number;
}

async function boundedFile(file: string, limit: number): Promise<string> {
  const handle = await open(file, 'r');
  try {
    const data = Buffer.alloc(limit + 1);
    const { bytesRead } = await handle.read(data, 0, data.length, 0);
    if (bytesRead > limit) throw new Error('Process observation exceeds its bound');
    return data.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
}

function linuxIdentity(pid: number, value: string): UnixIdentity | null {
  const end = value.lastIndexOf(')');
  if (end < 0) return null;
  const fields = value
    .slice(end + 2)
    .trim()
    .split(/\s+/);
  if (fields[0] === 'Z' || fields[0] === 'X' || !/^\d+$/.test(fields[19] ?? '')) return null;
  const parentPid = Number(fields[1]);
  return Number.isSafeInteger(parentPid) && parentPid >= 0
    ? { pid, parentPid, startIdentity: `proc:${fields[19]}` }
    : null;
}

export async function readLinuxLocalProcesses(
  roots: readonly string[],
  signal: AbortSignal
): Promise<LocalProcessRead> {
  const uid = process.getuid?.();
  if (uid === undefined) return { processes: [], coverage: 'unavailable' };
  const processes: LocalProcessRecord[] = [];
  let coverage: LocalProcessRead['coverage'] = 'complete';
  const entries = await readdir('/proc');
  let inspected = 0;
  for (const entry of entries) {
    signal.throwIfAborted();
    if (!/^\d+$/.test(entry)) continue;
    const pid = Number(entry);
    if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid) continue;
    try {
      // Ownership is checked before any cwd, identity or command read.
      if ((await stat(`/proc/${pid}`)).uid !== uid) continue;
      if (++inspected > 2_048 || processes.length >= MAX_LOCAL_PROCESSES) {
        coverage = 'partial';
        break;
      }
      const before = linuxIdentity(pid, await boundedFile(`/proc/${pid}/stat`, 4_096));
      if (!before) continue;
      const cwd = await realpath(await readlink(`/proc/${pid}/cwd`));
      if (!containingProcessRoot(cwd, roots)) continue;
      const command = (await boundedFile(`/proc/${pid}/cmdline`, MAX_PROCESS_COMMAND_BYTES))
        .replace(/\0/g, ' ')
        .trim();
      const startedAt = await readProcessStartTimeMs(pid, 'linux', 1_000);
      signal.throwIfAborted();
      const after = linuxIdentity(pid, await boundedFile(`/proc/${pid}/stat`, 4_096));
      const afterCwd = await realpath(await readlink(`/proc/${pid}/cwd`));
      if (
        (await stat(`/proc/${pid}`)).uid !== uid ||
        !after ||
        before.startIdentity !== after.startIdentity ||
        cwd !== afterCwd ||
        startedAt === null ||
        !command
      ) {
        coverage = 'partial';
        continue;
      }
      processes.push({ ...before, cwd, command, startedAt });
    } catch (error) {
      if (signal.aborted) throw error;
      // Exiting processes are normal; an inaccessible same-user observation is incomplete.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') coverage = 'partial';
    }
  }
  return { processes, coverage };
}

export function parseMacProcessIdentities(value: string, uid: number): UnixIdentity[] {
  const rows: UnixIdentity[] = [];
  for (const line of value.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
    if (!match || Number(match[1]) !== uid || /[ZX]/.test(match[4]!)) continue;
    const pid = Number(match[2]);
    const parentPid = Number(match[3]);
    const startedAt = Date.parse(match[5]!);
    if (
      !Number.isSafeInteger(pid) ||
      pid <= 0 ||
      !Number.isSafeInteger(parentPid) ||
      parentPid < 0 ||
      !Number.isFinite(startedAt)
    )
      continue;
    rows.push({ pid, parentPid, startedAt, startIdentity: `ps:${startedAt}` });
  }
  return rows;
}

export async function readMacLocalProcesses(
  roots: readonly string[],
  signal: AbortSignal,
  uid = process.getuid?.()
): Promise<LocalProcessRead> {
  if (uid === undefined) return { processes: [], coverage: 'unavailable' };
  const table = await localProcessProbe(
    '/bin/ps',
    ['-U', String(uid), '-o', 'uid=,pid=,ppid=,stat=,lstart='],
    signal
  );
  const candidates = parseMacProcessIdentities(table, uid).filter((row) => row.pid !== process.pid);
  const cwdTable = await localProcessProbe(
    '/usr/sbin/lsof',
    ['-a', '-u', String(uid), '-d', 'cwd', '-Fpn', '-w'],
    signal,
    2 * 1024 * 1024
  );
  const cwdByPid = new Map<number, string>();
  let currentPid = 0;
  for (const line of cwdTable.split('\n')) {
    if (/^p\d+$/.test(line)) currentPid = Number(line.slice(1));
    else if (line.startsWith('n') && currentPid > 0) cwdByPid.set(currentPid, line.slice(1));
  }
  const admitted: Array<{ identity: UnixIdentity; cwd: string }> = [];
  let coverage: LocalProcessRead['coverage'] = 'complete';
  for (const identity of candidates) {
    const observedCwd = cwdByPid.get(identity.pid);
    if (!observedCwd) {
      coverage = 'partial';
      continue;
    }
    const cwd = await realpath(observedCwd).catch(() => null);
    if (cwd && containingProcessRoot(cwd, roots)) admitted.push({ identity, cwd });
  }
  const processes: LocalProcessRecord[] = [];
  if (admitted.length > MAX_LOCAL_PROCESSES) coverage = 'partial';
  for (const { identity: before, cwd } of admitted.slice(0, MAX_LOCAL_PROCESSES)) {
    signal.throwIfAborted();
    try {
      const command = (
        await localProcessProbe(
          '/bin/ps',
          ['-p', String(before.pid), '-o', 'command='],
          signal,
          MAX_PROCESS_COMMAND_BYTES
        )
      ).trim();
      const afterOutput = await localProcessProbe(
        '/bin/ps',
        ['-p', String(before.pid), '-o', 'uid=,pid=,ppid=,stat=,lstart='],
        signal,
        4_096
      );
      const after = parseMacProcessIdentities(afterOutput, uid)[0];
      const afterCwdOutput = await localProcessProbe(
        '/usr/sbin/lsof',
        ['-a', '-u', String(uid), '-p', String(before.pid), '-d', 'cwd', '-Fn', '-w'],
        signal,
        32_768
      );
      const afterPaths = afterCwdOutput
        .split('\n')
        .filter((line) => line.startsWith('n'))
        .map((line) => line.slice(1));
      const afterCwd = afterPaths.length === 1 ? await realpath(afterPaths[0]!) : null;
      if (!after || after.startIdentity !== before.startIdentity || afterCwd !== cwd || !command) {
        coverage = 'partial';
        continue;
      }
      processes.push({ ...before, startedAt: before.startedAt!, cwd, command });
    } catch (error) {
      if (signal.aborted) throw error;
      coverage = 'partial';
    }
  }
  return { processes, coverage };
}
