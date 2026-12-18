import { AsyncLocalStorage } from 'node:async_hooks';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { join, sep } from 'node:path';

import { isProcessAlive } from '@main/utils/processHealth';
import { readLinuxProcessStartToken } from '@main/utils/unixProcessTable';

/**
 * Cold custody release for a legacy Team that an earlier app version stopped
 * without the in-session native release proof. It is the only owner of that
 * decision: evaluate, publish, re-verify, withdraw and fence legacy relaunch.
 *
 * It only reads files and the OS process table; it never starts or signals a
 * process. Every ambiguity is HOLD (a false hold is tolerable, a false release
 * is not): an unreadable table, a recorded pid that is alive and cannot be
 * proven to have started after the recorded Stop, any process whose argv or cwd
 * names this Team, an OpenCode serve host older than the Stop for a Team with
 * OpenCode lanes, another instance of this app, missing/foreign stop markers,
 * oversized or linked evidence, and Windows (no reliable start-time table).
 *
 * Known gap: the app does not take a single-instance lock, and a second install
 * with a different executable is not recognised as an app instance. Its Team
 * processes are still caught by argv/cwd/recorded pids.
 */
export const LEGACY_COLD_CUSTODY_RELEASE_FILE = 'stop-cold-custody-release.json';

export type LegacyColdCustodyHoldReason =
  | 'platform'
  | 'stop-marker'
  | 'evidence-bounds'
  | 'evidence-unreadable'
  | 'process-table'
  | 'recorded-pid-alive'
  | 'team-process'
  | 'opencode-host'
  | 'app-instance'
  | 'record-busy'
  | 'record-invalid'
  | 'record-changed';

export interface LegacyColdCustodyProcess {
  pid: number;
  parentPid: number;
  /** Wall-clock start in ms; NaN when it cannot be established. */
  startedAtMs: number;
  command: string;
  /** Working directory when it could be read; same-user processes only. */
  cwd: string | null;
}

export interface LegacyColdCustodyProbe {
  platform: NodeJS.Platform;
  selfPid: number;
  /** The Electron executable of this app; null outside the app (no instance check). */
  appExecutable: string | null;
  /** Throws when the table cannot be read completely. */
  readProcessTable(): LegacyColdCustodyProcess[];
}

export interface LegacyColdCustodyRelease {
  version: 1;
  kind: 'cold-process-absence';
  state: 'released';
  teamName: string;
  stopId: string;
  stoppedAt: string;
  recordedPids: number[];
  evidenceDigest: string;
  verifiedAt: string;
  nonce: string;
  ownerPid: number;
}

export type LegacyColdCustodyEvaluation =
  | {
      status: 'released';
      stopId: string;
      stoppedAt: string;
      recordedPids: number[];
      evidenceDigest: string;
    }
  | { status: 'hold'; reason: LegacyColdCustodyHoldReason };

const MAX_ENTRIES = 5000;
const MAX_DEPTH = 10;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_MARKER_BYTES = 64 * 1024;
/** Start times have at most one-second precision; this bound is not widened. */
const START_TOLERANCE_MS = 2000;
/** /proc start ticks are exported in USER_HZ, which Linux fixes at 100 for userspace. */
const LINUX_USER_HZ = 100;
const PID_KEY = /"(?:[A-Za-z]*Pid|[A-Za-z]*PID|pid|pgid|processGroupId)"\s*:\s*"?(\d{1,10})"?/g;
const OPENCODE_ARTIFACT = /^(opencode-|\.opencode-runtime)/;
const OPENCODE_SERVE = /(^|[\s/])opencode(\s.*)?\sserve(\s|$)/;

class Hold extends Error {
  readonly reason: LegacyColdCustodyHoldReason;
  constructor(reason: LegacyColdCustodyHoldReason) {
    super(reason);
    this.reason = reason;
  }
}

function readJsonRecord(path: string, reason: LegacyColdCustodyHoldReason) {
  try {
    const info = lstatSync(path);
    if (!info.isFile() || info.size > MAX_MARKER_BYTES) throw new Hold(reason);
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Hold(reason);
    return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof Hold) throw error;
    throw new Hold(reason);
  }
}

function readStopMarkers(teamDir: string, teamName: string) {
  const marker = readJsonRecord(join(teamDir, 'launch-stopped.json'), 'stop-marker');
  const freshness = readJsonRecord(join(teamDir, 'launch-freshness.json'), 'stop-marker');
  const stoppedAtMs = typeof marker.stoppedAt === 'string' ? Date.parse(marker.stoppedAt) : NaN;
  if (
    marker.version !== 1 ||
    marker.teamName !== teamName ||
    typeof marker.stopId !== 'string' ||
    !marker.stopId.trim() ||
    // A branded in-session proof is the existing owner's decision, never re-derived here.
    marker.nativeRelease !== undefined ||
    !Number.isFinite(stoppedAtMs) ||
    freshness.version !== 1 ||
    freshness.teamName !== teamName ||
    freshness.kind !== 'stop' ||
    freshness.stopId !== marker.stopId
  )
    throw new Hold('stop-marker');
  return {
    stopId: marker.stopId,
    stoppedAt: marker.stoppedAt as string,
    stoppedAtMs,
    marker,
    freshness,
  };
}

const isOwnRecordFile = (name: string) =>
  name === LEGACY_COLD_CUSTODY_RELEASE_FILE ||
  name.startsWith(`${LEGACY_COLD_CUSTODY_RELEASE_FILE}.`);

/** Every pid-like number recorded anywhere below the Team directory, plus OpenCode lane presence. */
function collectEvidence(teamDir: string): { pids: number[]; openCode: boolean } {
  const pids = new Set<number>();
  let entries = 0;
  let openCode = false;
  const walk = (directory: string, depth: number): void => {
    if (depth > MAX_DEPTH) throw new Hold('evidence-bounds');
    for (const name of readdirSync(directory)) {
      if (++entries > MAX_ENTRIES) throw new Hold('evidence-bounds');
      if (depth === 0 && isOwnRecordFile(name)) continue;
      if (depth === 0 && OPENCODE_ARTIFACT.test(name)) openCode = true;
      const path = join(directory, name);
      const info = lstatSync(path);
      if (info.isSymbolicLink()) throw new Hold('evidence-unreadable');
      if (info.isDirectory()) {
        walk(path, depth + 1);
        continue;
      }
      if (!info.isFile()) throw new Hold('evidence-unreadable');
      if (info.size > MAX_FILE_BYTES) throw new Hold('evidence-bounds');
      const text = readFileSync(path, 'latin1');
      if (text.includes('secondary:opencode:')) openCode = true;
      for (const match of text.matchAll(PID_KEY)) {
        const pid = Number(match[1]);
        if (Number.isSafeInteger(pid) && pid > 1) pids.add(pid);
      }
    }
  };
  try {
    walk(teamDir, 0);
  } catch (error) {
    if (error instanceof Hold) throw error;
    throw new Hold('evidence-unreadable');
  }
  return { pids: [...pids].sort((a, b) => a - b), openCode };
}

function mentionsTeam(text: string, teamName: string, teamDirs: readonly string[]): boolean {
  if (teamDirs.some((dir) => text.includes(dir))) return true;
  const escaped = teamName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9_.-])${escaped}($|[^A-Za-z0-9_.-])`).test(text);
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

/** Pure read-only decision; used by publication, cold re-verification and dry-run census. */
export function evaluateLegacyColdCustody(
  teamDir: string,
  teamName: string,
  probe: LegacyColdCustodyProbe = defaultLegacyColdCustodyProbe()
): LegacyColdCustodyEvaluation {
  try {
    if (probe.platform !== 'darwin' && probe.platform !== 'linux') throw new Hold('platform');
    const stop = readStopMarkers(teamDir, teamName);
    const evidence = collectEvidence(teamDir);
    let teamDirs: string[];
    try {
      teamDirs = [...new Set([teamDir, realpathSync(teamDir)])];
    } catch {
      throw new Hold('evidence-unreadable');
    }
    let table: LegacyColdCustodyProcess[];
    try {
      table = probe.readProcessTable();
    } catch {
      throw new Hold('process-table');
    }
    if (table.length === 0) throw new Hold('process-table');
    const parents = new Map(table.map((row) => [row.pid, row.parentPid]));
    const recorded = new Set(evidence.pids);
    const startedAfterStop = (row: LegacyColdCustodyProcess) =>
      Number.isFinite(row.startedAtMs) && row.startedAtMs > stop.stoppedAtMs + START_TOLERANCE_MS;
    for (const row of table) {
      if (row.pid === probe.selfPid) continue;
      if (recorded.has(row.pid) && !startedAfterStop(row)) throw new Hold('recorded-pid-alive');
      if (
        mentionsTeam(row.command, teamName, teamDirs) ||
        (row.cwd !== null &&
          teamDirs.some((dir) => row.cwd === dir || row.cwd!.startsWith(dir + sep)))
      )
        throw new Hold('team-process');
      if (evidence.openCode && OPENCODE_SERVE.test(row.command) && !startedAfterStop(row))
        throw new Hold('opencode-host');
      if (
        probe.appExecutable &&
        row.command.startsWith(probe.appExecutable) &&
        !isDescendantOf(row.pid, probe.selfPid, parents)
      )
        throw new Hold('app-instance');
    }
    const evidenceDigest = createHash('sha256')
      .update(JSON.stringify([teamName, stop.marker, stop.freshness, evidence.pids]))
      .digest('hex');
    return {
      status: 'released',
      stopId: stop.stopId,
      stoppedAt: stop.stoppedAt,
      recordedPids: evidence.pids,
      evidenceDigest,
    };
  } catch (error) {
    return { status: 'hold', reason: error instanceof Hold ? error.reason : 'evidence-unreadable' };
  }
}

function runTableCommand(command: string, args: string[]): string {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
    timeout: 15_000,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (
    result.error ||
    result.status !== 0 ||
    typeof result.stdout !== 'string' ||
    !result.stdout.trim()
  )
    throw new Error(`Unreadable ${command} output`);
  return result.stdout;
}

function parseElapsedMs(value: string): number {
  const match = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(value);
  if (!match) throw new Error('Unreadable elapsed process time');
  const [, days = '0', hours = '0', minutes, seconds] = match;
  return (
    (((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000
  );
}

/** Linux: exact start from /proc start ticks and the boot time; NaN when it cannot be said. */
function createLinuxStartReader(): (pid: number) => number {
  const btime = /^btime (\d+)$/m.exec(readFileSync('/proc/stat', 'utf8'));
  if (!btime) throw new Error('Unreadable boot time');
  const bootMs = Number(btime[1]) * 1000;
  return (pid) => {
    const token = readLinuxProcessStartToken(pid);
    const ticks = token?.startsWith('proc:') ? Number(token.slice(5)) : NaN;
    return Number.isSafeInteger(ticks) ? bootMs + (ticks * 1000) / LINUX_USER_HZ : NaN;
  };
}

/** Parses `ps` rows of `pid ppid uid [etime] command`. */
export function parseLegacyColdCustodyPsRows(
  stdout: string,
  start:
    | { kind: 'elapsed'; sampledBeforeMs: number }
    | { kind: 'reader'; read(pid: number): number }
): (LegacyColdCustodyProcess & { uid: number })[] {
  const rows: (LegacyColdCustodyProcess & { uid: number })[] = [];
  const pattern =
    start.kind === 'elapsed'
      ? /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s?(.*)$/
      : /^\s*(\d+)\s+(\d+)\s+(\d+)(?:\s(.*))?$/;
  for (const raw of stdout.split('\n')) {
    if (!raw.trim()) continue;
    const match = pattern.exec(raw);
    if (!match) throw new Error('Unreadable process table row');
    const pid = Number(match[1]);
    rows.push({
      pid,
      parentPid: Number(match[2]),
      uid: Number(match[3]),
      // The sample instant precedes the table, so an elapsed-time start is never later than real + 1 s.
      startedAtMs:
        start.kind === 'elapsed'
          ? start.sampledBeforeMs - parseElapsedMs(match[4])
          : start.read(pid),
      command: (start.kind === 'elapsed' ? match[5] : match[4]) ?? '',
      cwd: null,
    });
  }
  if (rows.length === 0) throw new Error('Empty process table');
  return rows;
}

function readCwds(platform: NodeJS.Platform, uid: number, pids: readonly number[]) {
  const cwds = new Map<number, string>();
  if (platform === 'linux') {
    for (const pid of pids) {
      try {
        cwds.set(pid, readlinkSync(`/proc/${pid}/cwd`));
      } catch (error) {
        // ENOENT: gone since the table read. EACCES/EPERM: a non-dumpable process
        // (for example sshd privilege separation); the Node CLI is dumpable, and
        // argv remains the attribution channel for it. Anything else is HOLD.
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== 'ENOENT' && code !== 'EACCES' && code !== 'EPERM') throw error;
      }
    }
    return cwds;
  }
  let pid = 0;
  for (const line of runTableCommand('lsof', [
    '-a',
    '-d',
    'cwd',
    '-Fpn',
    '-u',
    String(uid),
    '-w',
  ]).split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n') && pid > 0) cwds.set(pid, line.slice(1));
  }
  return cwds;
}

export function defaultLegacyColdCustodyProbe(
  platform: NodeJS.Platform = process.platform
): LegacyColdCustodyProbe {
  return {
    platform,
    selfPid: process.pid,
    appExecutable: process.versions.electron ? process.execPath : null,
    readProcessTable() {
      const uid = process.getuid?.();
      if (uid === undefined) throw new Error('Unsupported process table');
      const rows =
        platform === 'linux'
          ? parseLegacyColdCustodyPsRows(
              runTableCommand('ps', ['-axww', '-o', 'pid=,ppid=,uid=,command=']),
              { kind: 'reader', read: createLinuxStartReader() }
            )
          : (() => {
              const sampledBeforeMs = Date.now();
              return parseLegacyColdCustodyPsRows(
                runTableCommand('ps', ['-axww', '-o', 'pid=,ppid=,uid=,etime=,command=']),
                { kind: 'elapsed', sampledBeforeMs }
              );
            })();
      const own = rows.filter((row) => row.uid === uid);
      const cwds = readCwds(
        platform,
        uid,
        own.map((row) => row.pid)
      );
      for (const row of own) row.cwd = cwds.get(row.pid) ?? null;
      return rows;
    },
  };
}

interface StoredRecord {
  state: 'pending' | 'released';
  nonce: string;
  ownerPid?: number;
  value: Record<string, unknown>;
}

function readRecord(path: string): StoredRecord | null {
  let value: Record<string, unknown>;
  try {
    value = readJsonRecord(path, 'record-invalid');
  } catch (error) {
    if (!lstatExists(path)) return null;
    throw error;
  }
  if (
    value.version !== 1 ||
    value.kind !== 'cold-process-absence' ||
    (value.state !== 'pending' && value.state !== 'released') ||
    typeof value.nonce !== 'string'
  )
    throw new Hold('record-invalid');
  return {
    state: value.state,
    nonce: value.nonce,
    ownerPid: typeof value.ownerPid === 'number' ? value.ownerPid : undefined,
    value,
  };
}

function lstatExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw new Hold('record-invalid');
  }
}

function syncDirectory(directory: string): void {
  const fd = openSync(directory, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** A complete, durable temporary file; only rename/link ever expose it at `path`. */
function writeTemporary(path: string, nonce: string, value: unknown): string {
  const temporary = `${path}.${nonce}.tmp`;
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    writeSync(fd, `${JSON.stringify(value, null, 2)}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return temporary;
}

/**
 * Removes the record only when it still carries `nonce`. The record is first
 * moved aside atomically, so a concurrently created fresh record is never
 * deleted: a foreign one is linked back (a newer one already at `path` wins).
 */
function removeRecordIf(teamDir: string, nonce: string): boolean {
  const path = join(teamDir, LEGACY_COLD_CUSTODY_RELEASE_FILE);
  const aside = `${path}.${randomUUID()}.aside`;
  try {
    renameSync(path, aside);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
  let owned = false;
  try {
    owned = readRecord(aside)?.nonce === nonce;
  } catch {
    owned = false;
  }
  if (!owned) {
    try {
      linkSync(aside, path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  rmSync(aside, { force: true });
  syncDirectory(teamDir);
  return owned;
}

function sameRelease(
  record: Record<string, unknown>,
  teamName: string,
  evaluation: Extract<LegacyColdCustodyEvaluation, { status: 'released' }>
): boolean {
  return (
    record.teamName === teamName &&
    record.stopId === evaluation.stopId &&
    record.stoppedAt === evaluation.stoppedAt &&
    record.evidenceDigest === evaluation.evidenceDigest &&
    JSON.stringify(record.recordedPids) === JSON.stringify(evaluation.recordedPids) &&
    typeof record.verifiedAt === 'string'
  );
}

/**
 * Re-verifies an existing release or publishes a new one. The pending record is
 * linked into place atomically BEFORE the process table is read, so a
 * concurrent legacy Launch either is already visible in the table/markers or
 * sees the fence. Returns null (HOLD) with the reason through `onHold`.
 */
export function ensureLegacyColdCustodyRelease(
  teamDir: string,
  teamName: string,
  options: {
    probe?: LegacyColdCustodyProbe;
    onHold?: (reason: LegacyColdCustodyHoldReason) => void;
  } = {}
): LegacyColdCustodyRelease | null {
  const path = join(teamDir, LEGACY_COLD_CUSTODY_RELEASE_FILE);
  const hold = (reason: LegacyColdCustodyHoldReason) => {
    options.onHold?.(reason);
    return null;
  };
  try {
    const existing = readRecord(path);
    if (existing?.state === 'released') {
      const evaluation = evaluateLegacyColdCustody(teamDir, teamName, options.probe);
      if (evaluation.status === 'hold') return hold(evaluation.reason);
      // A changed census keeps the fence: something touched a released Team.
      if (!sameRelease(existing.value, teamName, evaluation)) return hold('record-changed');
      relyOnRecord(teamDir, existing.nonce, false);
      return existing.value as unknown as LegacyColdCustodyRelease;
    }
    if (existing?.state === 'pending') {
      // Only an abandoned pending record of a gone instance is reclaimed, by its own nonce.
      if (existing.ownerPid === undefined || isProcessAlive(existing.ownerPid))
        return hold('record-busy');
      if (!removeRecordIf(teamDir, existing.nonce)) return hold('record-busy');
    }
    // A read-only pass first: a Team that holds anyway never gets a record written.
    const preview = evaluateLegacyColdCustody(teamDir, teamName, options.probe);
    if (preview.status === 'hold') return hold(preview.reason);
    const nonce = randomUUID();
    const pending = writeTemporary(path, nonce, {
      version: 1,
      kind: 'cold-process-absence',
      state: 'pending',
      teamName,
      nonce,
      ownerPid: process.pid,
    });
    try {
      linkSync(pending, path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return hold('record-busy');
      throw error;
    } finally {
      rmSync(pending, { force: true });
    }
    syncDirectory(teamDir);
    const evaluation = evaluateLegacyColdCustody(teamDir, teamName, options.probe);
    if (evaluation.status === 'hold') {
      removeRecordIf(teamDir, nonce);
      return hold(evaluation.reason);
    }
    // A live owner's pending record is never reclaimed by another instance.
    if (readRecord(path)?.nonce !== nonce) return hold('record-busy');
    const release: LegacyColdCustodyRelease = {
      version: 1,
      kind: 'cold-process-absence',
      state: 'released',
      teamName,
      stopId: evaluation.stopId,
      stoppedAt: evaluation.stoppedAt,
      recordedPids: evaluation.recordedPids,
      evidenceDigest: evaluation.evidenceDigest,
      verifiedAt: new Date().toISOString(),
      nonce,
      ownerPid: process.pid,
    };
    renameSync(writeTemporary(path, `${nonce}-released`, release), path);
    syncDirectory(teamDir);
    relyOnRecord(teamDir, nonce, true);
    return release;
  } catch (error) {
    return hold(error instanceof Hold ? error.reason : 'record-invalid');
  }
}

interface RelianceEntry {
  teamDir: string;
  nonce: string;
  /** Published by an operation of this process (a record from before stays). */
  created: boolean;
  /** Live operations relying on the record. */
  live: number;
  /** An operation relying on it finished with an outcome the Host may have received. */
  kept: boolean;
}
/** In-process reliance on cold custody records, keyed by team directory and nonce. */
const reliance = new Map<string, RelianceEntry>();
const operationScope = new AsyncLocalStorage<Set<string>>();

function relyOnRecord(teamDir: string, nonce: string, created: boolean): void {
  const relied = operationScope.getStore();
  if (!relied) return;
  const key = `${teamDir}\0${nonce}`;
  if (relied.has(key)) return;
  relied.add(key);
  const entry = reliance.get(key);
  if (entry) {
    entry.live += 1;
    entry.created ||= created;
  } else reliance.set(key, { teamDir, nonce, created, live: 1, kept: false });
}

/**
 * Runs one import operation and tracks every cold custody record it relies on,
 * created or re-verified, for every Team of a saved project family. A record
 * published in this process is withdrawn only after the last operation relying
 * on it has finished and none of them finished with an outcome the Host may have
 * received (`withdraw` false). Records from before this process always stay.
 */
export async function runLegacyColdCustodyOperation<T>(
  operation: () => Promise<T>,
  withdraw: (outcome: { ok: true; value: T } | { ok: false }) => boolean
): Promise<T> {
  const relied = new Set<string>();
  let outcome: { ok: true; value: T } | { ok: false } = { ok: false };
  try {
    const value = await operationScope.run(relied, operation);
    outcome = { ok: true, value };
    return value;
  } finally {
    const refused = withdraw(outcome);
    for (const key of relied) {
      const entry = reliance.get(key);
      if (!entry) continue;
      entry.live -= 1;
      if (!refused) entry.kept = true;
      if (entry.live > 0) continue;
      reliance.delete(key);
      if (!entry.created || entry.kept) continue;
      try {
        removeRecordIf(entry.teamDir, entry.nonce);
      } catch {
        // An unreadable directory keeps its fence; the manual exit is documented.
      }
    }
  }
}

export class LegacyColdCustodyFenceError extends Error {
  readonly code = 'LEGACY_COLD_CUSTODY_FENCE';
  readonly recordPath: string;
  readonly state: 'pending' | 'released' | 'unreadable';
  constructor(recordPath: string, state: 'pending' | 'released' | 'unreadable') {
    super(
      state === 'released'
        ? `This team was handed to the new backend after a cold check found none of its processes running. Open it without AGENT_TEAMS_BACKEND=legacy. If that import was abandoned and no process of this team is running, delete ${recordPath} to launch it with the legacy backend again.`
        : state === 'pending'
          ? `A cold custody check for this team is in progress or was interrupted. Retry in a moment; if no other app instance is running and no process of this team is running, delete ${recordPath}.`
          : `The cold custody record ${recordPath} is unreadable. Check that no process of this team is running, then delete the file to launch it with the legacy backend again.`
    );
    this.name = 'LegacyColdCustodyFenceError';
    this.recordPath = recordPath;
    this.state = state;
  }
}

/** Legacy Launch fence: a pending, released or unreadable record hands the Team to the Host. */
export function assertNoLegacyColdCustodyFence(teamDir: string): void {
  const path = join(teamDir, LEGACY_COLD_CUSTODY_RELEASE_FILE);
  let record: StoredRecord | null;
  try {
    record = readRecord(path);
  } catch {
    throw new LegacyColdCustodyFenceError(path, 'unreadable');
  }
  if (record) throw new LegacyColdCustodyFenceError(path, record.state);
}
