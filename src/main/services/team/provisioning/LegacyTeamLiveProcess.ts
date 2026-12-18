import { spawnSync } from 'node:child_process';

import { listWindowsProcessTableSync } from '@main/utils/windowsProcessTable';

import { commandArgEquals } from '../runtime-projection/RuntimeProjectionProcessTableEvidence';

/**
 * Liveness guard for moving a legacy Team to the Host (owner decision 2026-12-18).
 *
 * A legacy Team none of whose processes runs is an ordinary stopped Team, whatever
 * stop markers, launch state or WorkSync files an earlier version left behind. The
 * only refusal is that the Team may still be running:
 * - a process carries `--team-name <team>` (the attribution rule Stop cleanup uses
 *   for teammates and orphans), including one of this app's own children;
 * - another instance of this app runs: it may own the Team's lead, whose argv does
 *   not name the Team;
 * - the process table cannot be read, so neither can be ruled out.
 *
 * It only reads the OS process table; it never starts, signals or writes anything.
 */
export type LegacyTeamLiveProcessReason = 'process-table' | 'team-process' | 'app-instance';

export interface LegacyTeamProcessRow {
  pid: number;
  parentPid: number;
  command: string;
}

export interface LegacyTeamProcessProbe {
  platform: NodeJS.Platform;
  selfPid: number;
  /** The Electron executable of this app; null outside the app (no instance check). */
  appExecutable: string | null;
  /** Throws when the table cannot be read completely. */
  readProcessTable(): LegacyTeamProcessRow[];
}

function isDescendantOf(
  pid: number,
  ancestor: number,
  parents: ReadonlyMap<number, number>
): boolean {
  let current: number | undefined = pid;
  for (let depth = 0; current !== undefined && current > 1 && depth < 256; depth++) {
    if (current === ancestor) return true;
    current = parents.get(current);
  }
  return false;
}

function startsWithExecutable(
  command: string,
  executable: string,
  platform: NodeJS.Platform
): boolean {
  const unquoted = command.startsWith('"') ? command.slice(1) : command;
  return platform === 'win32'
    ? unquoted.toLowerCase().startsWith(executable.toLowerCase())
    : unquoted.startsWith(executable);
}

/** Returns why the Team may still be running, or null when no process of it is alive. */
export function findLiveLegacyTeamProcess(
  teamName: string,
  probe: LegacyTeamProcessProbe = defaultLegacyTeamProcessProbe()
): LegacyTeamLiveProcessReason | null {
  let rows: LegacyTeamProcessRow[];
  try {
    rows = probe.readProcessTable();
  } catch {
    return 'process-table';
  }
  if (rows.length === 0) return 'process-table';
  const parents = new Map(rows.map((row) => [row.pid, row.parentPid]));
  for (const row of rows) {
    if (row.pid === probe.selfPid) continue;
    if (commandArgEquals(row.command, '--team-name', teamName)) return 'team-process';
    if (
      probe.appExecutable &&
      startsWithExecutable(row.command, probe.appExecutable, probe.platform) &&
      !isDescendantOf(row.pid, probe.selfPid, parents)
    )
      return 'app-instance';
  }
  return null;
}

/** Parses `ps -o pid=,ppid=,command=` rows; an unparseable row makes the table unreadable. */
export function parseLegacyTeamProcessRows(stdout: string): LegacyTeamProcessRow[] {
  const rows: LegacyTeamProcessRow[] = [];
  for (const raw of stdout.split('\n')) {
    if (!raw.trim()) continue;
    const match = /^\s*(\d+)\s+(\d+)(?:\s(.*))?$/.exec(raw);
    if (!match) throw new Error('Unreadable process table row');
    rows.push({ pid: Number(match[1]), parentPid: Number(match[2]), command: match[3] ?? '' });
  }
  if (rows.length === 0) throw new Error('Empty process table');
  return rows;
}

export function defaultLegacyTeamProcessProbe(
  platform: NodeJS.Platform = process.platform
): LegacyTeamProcessProbe {
  return {
    platform,
    selfPid: process.pid,
    appExecutable: process.versions.electron ? process.execPath : null,
    readProcessTable() {
      if (platform === 'win32')
        return listWindowsProcessTableSync().map((row) => ({
          pid: row.pid,
          parentPid: row.ppid,
          command: row.command,
        }));
      const result = spawnSync('ps', ['-axww', '-o', 'pid=,ppid=,command='], {
        encoding: 'utf8',
        env: { ...process.env, LC_ALL: 'C' },
        timeout: 15_000,
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
      });
      if (result.error || result.status !== 0 || typeof result.stdout !== 'string')
        throw new Error('Unreadable ps output');
      return parseLegacyTeamProcessRows(result.stdout);
    },
  };
}
