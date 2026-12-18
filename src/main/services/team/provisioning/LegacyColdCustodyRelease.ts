import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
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

/**
 * Cold custody release for a legacy Team that an earlier app version stopped
 * without the in-session native release proof. It is the only owner of that
 * decision: evaluate, publish, re-verify and fence legacy relaunch.
 *
 * It only reads files and the OS process table; it never starts or signals a
 * process. Every ambiguity is HOLD: an unreadable table, a recorded pid that is
 * alive and cannot be proven to have started after the recorded Stop, any
 * process whose argv or cwd names this Team, missing/foreign stop markers,
 * oversized or linked evidence, and Windows (no reliable start-time table).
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
  | 'record-busy'
  | 'record-invalid'
  | 'record-changed';

export interface LegacyColdCustodyProcess {
  pid: number;
  /** Wall-clock start in ms, derived from the table's elapsed time (second precision). */
  startedAtMs: number;
  command: string;
  /** Working directory when it could be read; same-user processes only. */
  cwd: string | null;
}

export interface LegacyColdCustodyProbe {
  platform: NodeJS.Platform;
  selfPid: number;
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
/** ps elapsed time has one-second precision; never count an earlier process as later. */
const START_TOLERANCE_MS = 2000;
const PID_KEY = /"(?:[A-Za-z]*Pid|[A-Za-z]*PID|pid|pgid|processGroupId)"\s*:\s*"?(\d{1,10})"?/g;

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

/** Every pid-like number recorded anywhere below the Team directory. */
function collectRecordedPids(teamDir: string): number[] {
  const pids = new Set<number>();
  let entries = 0;
  const walk = (directory: string, depth: number): void => {
    if (depth > MAX_DEPTH) throw new Hold('evidence-bounds');
    for (const name of readdirSync(directory)) {
      if (++entries > MAX_ENTRIES) throw new Hold('evidence-bounds');
      if (depth === 0 && name === LEGACY_COLD_CUSTODY_RELEASE_FILE) continue;
      const path = join(directory, name);
      const info = lstatSync(path);
      if (info.isSymbolicLink()) throw new Hold('evidence-unreadable');
      if (info.isDirectory()) {
        walk(path, depth + 1);
        continue;
      }
      if (!info.isFile()) throw new Hold('evidence-unreadable');
      if (info.size > MAX_FILE_BYTES) throw new Hold('evidence-bounds');
      for (const match of readFileSync(path, 'latin1').matchAll(PID_KEY)) {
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
  return [...pids].sort((a, b) => a - b);
}

function mentionsTeam(text: string, teamName: string, teamDirs: readonly string[]): boolean {
  if (teamDirs.some((dir) => text.includes(dir))) return true;
  const escaped = teamName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9_.-])${escaped}($|[^A-Za-z0-9_.-])`).test(text);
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
    const recordedPids = collectRecordedPids(teamDir);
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
    const recorded = new Set(recordedPids);
    for (const row of table) {
      if (row.pid === probe.selfPid) continue;
      if (
        recorded.has(row.pid) &&
        !(
          Number.isFinite(row.startedAtMs) &&
          row.startedAtMs > stop.stoppedAtMs + START_TOLERANCE_MS
        )
      )
        throw new Hold('recorded-pid-alive');
      if (
        mentionsTeam(row.command, teamName, teamDirs) ||
        (row.cwd !== null &&
          teamDirs.some((dir) => row.cwd === dir || row.cwd!.startsWith(dir + sep)))
      )
        throw new Hold('team-process');
    }
    const evidenceDigest = createHash('sha256')
      .update(JSON.stringify([teamName, stop.marker, stop.freshness, recordedPids]))
      .digest('hex');
    return {
      status: 'released',
      stopId: stop.stopId,
      stoppedAt: stop.stoppedAt,
      recordedPids,
      evidenceDigest,
    };
  } catch (error) {
    return { status: 'hold', reason: error instanceof Hold ? error.reason : 'evidence-unreadable' };
  }
}

function parseElapsedMs(value: string): number {
  const match = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(value);
  if (!match) throw new Error('Unreadable elapsed process time');
  const [, days = '0', hours = '0', minutes, seconds] = match;
  return (
    (((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000
  );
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
  const result = spawnSync('lsof', ['-a', '-d', 'cwd', '-Fpn', '-u', String(uid), '-w'], {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
    timeout: 15_000,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error || result.status !== 0 || typeof result.stdout !== 'string')
    throw new Error('Unreadable process working directories');
  let pid = 0;
  for (const line of result.stdout.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n') && pid > 0) cwds.set(pid, line.slice(1));
  }
  return cwds;
}

export function defaultLegacyColdCustodyProbe(): LegacyColdCustodyProbe {
  const platform = process.platform;
  return {
    platform,
    selfPid: process.pid,
    readProcessTable() {
      const uid = process.getuid?.();
      if (uid === undefined) throw new Error('Unsupported process table');
      const result = spawnSync('ps', ['-axww', '-o', 'pid=,uid=,etime=,command='], {
        encoding: 'utf8',
        env: { ...process.env, LC_ALL: 'C' },
        timeout: 15_000,
        maxBuffer: 64 * 1024 * 1024,
      });
      const nowMs = Date.now();
      if (result.error || result.status !== 0 || typeof result.stdout !== 'string')
        throw new Error('Unreadable process table');
      const rows: (LegacyColdCustodyProcess & { uid: number })[] = [];
      for (const raw of result.stdout.split('\n')) {
        if (!raw.trim()) continue;
        const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s?(.*)$/.exec(raw);
        if (!match) throw new Error('Unreadable process table row');
        rows.push({
          pid: Number(match[1]),
          uid: Number(match[2]),
          startedAtMs: nowMs - parseElapsedMs(match[3]),
          command: match[4],
          cwd: null,
        });
      }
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

function writeDurably(path: string, text: string, flags: 'wx' | 'w'): void {
  const fd = openSync(path, flags, 0o600);
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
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
 * created exclusively BEFORE the process table is read, so a concurrent legacy
 * Launch either is already visible in the table/markers or sees the fence.
 * Returns null (HOLD) with the reason through `onHold`.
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
      return existing.value as unknown as LegacyColdCustodyRelease;
    }
    if (existing?.state === 'pending') {
      if (existing.ownerPid !== undefined && isProcessAlive(existing.ownerPid))
        return hold('record-busy');
      rmSync(path);
    }
    const nonce = randomUUID();
    try {
      writeDurably(
        path,
        `${JSON.stringify({ version: 1, kind: 'cold-process-absence', state: 'pending', teamName, nonce, ownerPid: process.pid }, null, 2)}\n`,
        'wx'
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return hold('record-busy');
      throw error;
    }
    const ownsPending = () => readRecord(path)?.nonce === nonce;
    const evaluation = evaluateLegacyColdCustody(teamDir, teamName, options.probe);
    if (evaluation.status === 'hold') {
      if (ownsPending()) rmSync(path);
      return hold(evaluation.reason);
    }
    if (!ownsPending()) return hold('record-busy');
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
    };
    const temporary = `${path}.${nonce}.tmp`;
    writeDurably(temporary, `${JSON.stringify(release, null, 2)}\n`, 'wx');
    renameSync(temporary, path);
    const directory = openSync(teamDir, 'r');
    try {
      fsyncSync(directory);
    } finally {
      closeSync(directory);
    }
    return release;
  } catch (error) {
    return hold(error instanceof Hold ? error.reason : 'record-invalid');
  }
}

/** Legacy Launch fence: a pending or released cold custody record hands the Team to the Host. */
export function hasLegacyColdCustodyFence(teamDir: string): boolean {
  try {
    return lstatExists(join(teamDir, LEGACY_COLD_CUSTODY_RELEASE_FILE));
  } catch {
    return true;
  }
}
