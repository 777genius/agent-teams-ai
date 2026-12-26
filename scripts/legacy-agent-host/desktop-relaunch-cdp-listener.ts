import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';

/** Bounded identity of one process that holds the TEST CDP listening socket. */
export interface CdpListenerHolder {
  pid: number;
  /** `null` once the holder already exited before it could be described. */
  ppid: number | null;
  pgid: number | null;
  executable: string | null;
}

export interface CdpListenerSources {
  holders: () => number[];
  describe: (pids: readonly number[]) => CdpListenerHolder[];
}

const MAX_HOLDER_RECHECKS = 2;

/** Machine-wide macOS census of every process holding a LISTEN socket on the TEST CDP port. */
export function readMacCdpListenerHolders(port: number): number[] {
  try {
    const rows = execFileSync('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'],
      { encoding: 'utf8', timeout: 3000 }).trim().split('\n');
    assert.ok(rows.every(row => /^[1-9][0-9]*$/.test(row)));
    return [...new Set(rows.map(Number))].sort((left, right) => left - right);
  } catch (error) {
    const e = error as { status?: number; stdout?: string; stderr?: string };
    if (e.status === 1 && !e.stdout?.trim() && !e.stderr?.trim()) return [];
    throw error;
  }
}

/** Executable basename only: argv and paths of foreign holders are never retained. */
export function describeMacCdpListenerHolders(pids: readonly number[]): CdpListenerHolder[] {
  return pids.map((pid) => {
    try {
      const row = execFileSync('/bin/ps', ['-p', String(pid), '-o', 'ppid=,pgid=,comm='],
        { encoding: 'utf8', timeout: 3000 }).trim();
      const match = /^(\d+)\s+(\d+)\s+(.+)$/u.exec(row);
      assert.ok(match, 'ps describes the CDP listener holder');
      return { pid, ppid: Number(match[1]), pgid: Number(match[2]), executable: basename(match[3]!).slice(0, 64) };
    } catch (error) {
      if ((error as { status?: number }).status === 1) return { pid, ppid: null, pgid: null, executable: null };
      throw error;
    }
  });
}

export const macCdpListenerSources = (port: number): CdpListenerSources => ({
  holders: () => readMacCdpListenerHolders(port),
  describe: describeMacCdpListenerHolders,
});

/**
 * Current holders of the TEST CDP port. Several holders are described and recorded so a failed
 * relaunch names every process that held the socket instead of only their count.
 */
export function observeCdpListenerHolders(sources: CdpListenerSources,
  record: (holders: CdpListenerHolder[]) => void): number[] {
  const pids = sources.holders();
  if (pids.length > 1) record(sources.describe(pids));
  return pids;
}

/**
 * The only process listening on the TEST CDP port, or `undefined` when none listens. A second
 * holder that already exited (a process that was ending or had not yet replaced its image) is
 * re-read a bounded number of times; a live second holder is never discarded and always fails.
 */
export function soleCdpListener(sources: CdpListenerSources,
  record: (holders: CdpListenerHolder[]) => void): number | undefined {
  for (let attempt = 0; ; attempt += 1) {
    const pids = sources.holders();
    if (pids.length <= 1) return pids[0];
    const holders = sources.describe(pids);
    record(holders);
    if (attempt >= MAX_HOLDER_RECHECKS || holders.every(holder => holder.ppid !== null)) {
      assert.fail(`Expected one TEST CDP listener holder, observed ${JSON.stringify(holders)}`);
    }
  }
}
