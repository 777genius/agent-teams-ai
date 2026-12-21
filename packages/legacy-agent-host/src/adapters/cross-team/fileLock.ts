import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { verificationLockFence as testOriginalVerificationLockFence } from '../fs/verificationPass.js';

const STALE_TIMEOUT_MS = 30_000;
const ACQUIRE_TIMEOUT_MS = 5_000;
const RETRY_INTERVAL_MS = 20;
const RELEASE_ATTEMPTS = 3;
const RELEASE_RETRY_CODES = new Set(['EIO', 'EPERM', 'EACCES', 'EBUSY']);

export interface FileLockOptions {
  acquireTimeoutMs?: number;
  /** Compatibility only: expiry of legacy runtime directories, never PID owners. */
  staleTimeoutMs?: number;
  retryIntervalMs?: number;
  /** Hold ownership until physical completion; age alone cannot evict a live writer. */
  preventLiveOwnerTakeover?: boolean;
}

// Protocol must stay equivalent to agent-teams-controller/src/internal/fileLock.js.
// New gates are NEVER published empty. Private candidates may survive a crash but
// are not acquisition blockers. This is process-crash safety, not fsync durability.
function codeOf(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException).code;
}

function statOrMissing(name: string): fs.Stats | null {
  try {
    return fs.lstatSync(name);
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return null;
    throw error;
  }
}

function readOrMissing(name: string): string | null {
  try {
    return fs.readFileSync(name, 'utf8');
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return null;
    throw error;
  }
}

function unlinkOrMissing(name: string): void {
  try {
    fs.unlinkSync(name);
  } catch (error) {
    if (codeOf(error) !== 'ENOENT') throw error;
  }
}

function removeEmptyGate(gate: string): void {
  try {
    fs.rmdirSync(gate);
  } catch (error) {
    // A successor's nonempty gate must survive delayed cleanup of an old token.
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(codeOf(error) ?? '')) throw error;
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return codeOf(error) !== 'ESRCH';
  }
}

function parsePid(value: string): number | null {
  if (!/^[1-9][0-9]*$/.test(value)) return null;
  const pid = Number(value);
  return Number.isSafeInteger(pid) ? pid : null;
}

function writeComplete(name: string, content: string): void {
  const fd = fs.openSync(name, 'wx', 0o600);
  try {
    const bytes = Buffer.from(content, 'utf8');
    let offset = 0;
    while (offset < bytes.length) {
      const written = fs.writeSync(fd, bytes, offset, bytes.length - offset);
      if (written <= 0) throw new Error(`Unable to complete file lock candidate: ${name}`);
      offset += written;
    }
  } finally {
    fs.closeSync(fd);
  }
}

function recoverGate(gate: string): void {
  let entries: string[];
  try {
    entries = fs.readdirSync(gate);
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return;
    throw error;
  }
  if (entries.length === 0) {
    removeEmptyGate(gate);
    return;
  }
  if (entries.length !== 1) return; // Unknown state fails closed.
  const entry = entries[0];
  if (typeof entry !== 'string') return;
  // Same grammar as agent-teams-controller/src/internal/fileLock.js: UUID or
  // Windows-safe `strict-`/`strict:` + UUID. Dead strict gates must be reclaimable.
  const match = /^owner-([1-9][0-9]*)-((?:strict[-:])?[a-f0-9-]{36})$/.exec(entry);
  if (!match || typeof match[1] !== 'string' || typeof match[2] !== 'string') return;
  const pid = parsePid(match[1]);
  if (pid === null) return;
  const ownerPath = path.join(gate, entry);
  const stat = statOrMissing(ownerPath);
  if (!stat?.isFile()) return;
  if (readOrMissing(ownerPath) !== `file-lock-transition-v2\n${pid}\n${match[2]}\n`) return;
  if (isProcessAlive(pid)) return;
  // No claim on a claim: a delayed remover can address only this dead token.
  // Its rmdir cannot remove any nonempty successor, even after PID-probe pauses.
  unlinkOrMissing(ownerPath);
  removeEmptyGate(gate);
}

function acquireGate(gate: string, token: string): string | null {
  if (statOrMissing(gate)?.isDirectory()) {
    recoverGate(gate);
    return null;
  }
  const candidate = `${gate}.candidate-${process.pid}-${randomUUID()}`;
  const entry = `owner-${process.pid}-${token}`;
  fs.mkdirSync(candidate, { mode: 0o700 });
  let published = false;
  try {
    writeComplete(
      path.join(candidate, entry),
      `file-lock-transition-v2\n${process.pid}\n${token}\n`
    );
    try {
      fs.renameSync(candidate, gate);
      published = true;
      return entry;
    } catch (error) {
      const code = codeOf(error);
      // Windows reports EPERM for rename onto an occupied directory. Only an
      // observed destination directory qualifies; absent/other errors surface.
      // Windows may also reject rename onto an empty gate left by a dead releaser.
      const windowsOccupied =
        process.platform === 'win32' && code === 'EPERM' && statOrMissing(gate)?.isDirectory();
      if (code !== 'EEXIST' && code !== 'ENOTEMPTY' && !windowsOccupied) throw error;
      recoverGate(gate);
      return null;
    }
  } finally {
    if (!published) {
      unlinkOrMissing(path.join(candidate, entry));
      fs.rmdirSync(candidate);
    }
  }
}

interface LockInfo {
  stat: fs.Stats;
  content: string | null;
}

// Only owners whose protected work has ended can leave release custody here.
// A later acquisition may finish that exact cleanup; active owners never enter it.
const retainedReleases = new Map<string, { token: string; stat: fs.Stats }>();

function readLockInfo(lockPath: string): LockInfo | null {
  const stat = statOrMissing(lockPath);
  if (!stat) return null;
  return { stat, content: stat.isFile() ? readOrMissing(lockPath) : null };
}

function sameFile(left: fs.Stats, right: fs.Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.birthtimeMs === right.birthtimeMs;
}

function sameLock(left: LockInfo, right: LockInfo | null): boolean {
  return right !== null && sameFile(left.stat, right.stat) && left.content === right.content;
}

function recoverDataLock(lockPath: string, options: Required<FileLockOptions>): void {
  const observed = readLockInfo(lockPath);
  if (!observed) return;
  if (observed.stat.isDirectory()) {
    // BASELINE compatibility with proper-lockfile's empty directory protocol.
    // Its age policy does NOT protect indefinitely paused runtime holders.
    // Never extend this policy to anonymous regular locks or new PID gates.
    if (options.preventLiveOwnerTakeover) return;
    if (
      Date.now() - observed.stat.mtimeMs > options.staleTimeoutMs &&
      sameLock(observed, readLockInfo(lockPath))
    )
      removeEmptyGate(lockPath);
    return;
  }
  if (!observed.stat.isFile() || observed.content === null) return;
  // Accept complete legacy PID/time records as well as PID/time/token records.
  // A partial numeric prefix is not evidence of the initializer's full PID.
  const record = /^([1-9][0-9]*)\n[0-9]+\n(?:[^\n]+\n)?$/.exec(observed.content);
  const capturedPid = record?.[1];
  const pid = typeof capturedPid === 'string' ? parsePid(capturedPid) : null;
  // Anonymous/malformed legacy files remain explicitly unknown, even if old.
  if (pid === null || isProcessAlive(pid)) return;
  if (sameLock(observed, readLockInfo(lockPath))) unlinkOrMissing(lockPath);
}

function releaseLock(lockPath: string, token: string, owned: fs.Stats): void {
  for (let attempt = 1; ; attempt++) {
    try {
      const observed = readLockInfo(lockPath);
      const lines = observed?.content?.split('\n');
      // A failed unlink may have completed before reporting an error. Recheck
      // this exact token and file identity; never remove a successor on retry.
      if (
        observed?.stat.isFile() &&
        lines?.[0] === String(process.pid) &&
        lines[2] === token &&
        sameFile(owned, observed.stat) &&
        sameLock(observed, readLockInfo(lockPath))
      )
        unlinkOrMissing(lockPath);
      if (retainedReleases.get(lockPath)?.token === token) retainedReleases.delete(lockPath);
      return;
    } catch (error) {
      if (attempt >= RELEASE_ATTEMPTS || !RELEASE_RETRY_CODES.has(codeOf(error) ?? '')) {
        retainedReleases.set(lockPath, { token, stat: owned });
        throw error;
      }
      // Bound release recovery independently of wall-clock changes, including
      // for synchronous callers. Exhaustion still reports the original error.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RETRY_INTERVAL_MS);
    }
  }
}

function tryAcquire(
  lockPath: string,
  options: Required<FileLockOptions>,
  token: string
): fs.Stats | null {
  const retained = retainedReleases.get(lockPath);
  if (retained) releaseLock(lockPath, retained.token, retained.stat);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true, mode: 0o700 });
  const gate = `${lockPath}-transition-v2`;
  const entry = acquireGate(gate, token);
  if (entry === null) return null;
  let published: fs.Stats | null = null;
  try {
    try {
      recoverDataLock(lockPath, options);
      if (statOrMissing(lockPath)) return null;
      const candidate = `${lockPath}.candidate-${process.pid}-${randomUUID()}`;
      try {
        writeComplete(candidate, `${process.pid}\n${Date.now()}\n${token}\n`);
        const identity = fs.lstatSync(candidate);
        try {
          // Hard link is no-replace publication of complete bytes, including on
          // Windows. Unsupported filesystems fail; never fall back to canonical wx.
          fs.linkSync(candidate, lockPath);
          published = identity;
        } catch (error) {
          if (codeOf(error) !== 'EEXIST') throw error;
        }
      } finally {
        unlinkOrMissing(candidate);
      }
      return published;
    } finally {
      // All protected mutations have ended BEFORE making the gate empty.
      unlinkOrMissing(path.join(gate, entry));
      removeEmptyGate(gate);
    }
  } catch (error) {
    // A cleanup error after publication must not strand a live owner whose
    // callback was never entered. Release needs no gate: live PIDs cannot be stolen.
    if (published) releaseLock(lockPath, token, published);
    throw error;
  }
}

function sleepSync(ms: number): void {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    // Synchronous callers need the same cross-process lock as controller writes.
  }
}

function resolveLockOptions(options: FileLockOptions): Required<FileLockOptions> {
  return {
    acquireTimeoutMs: options.acquireTimeoutMs ?? ACQUIRE_TIMEOUT_MS,
    staleTimeoutMs: options.staleTimeoutMs ?? STALE_TIMEOUT_MS,
    retryIntervalMs: options.retryIntervalMs ?? RETRY_INTERVAL_MS,
    preventLiveOwnerTakeover: options.preventLiveOwnerTakeover ?? false,
  };
}

let testLockRows = 0;
let testLockOverflow = false;
function testLockTiming(start: bigint, attempts: number, outcome: string): void {
  if (process.platform !== 'win32') return;
  if (testLockRows >= 128) {
    if (!testLockOverflow) {
      testLockOverflow = true;
      try { process.stderr.write('legacy-agent-host: windows-preallocation ' + JSON.stringify({ phase: 'probe-lock-overflow-cross', elapsedMs: Number(process.hrtime.bigint() / 1000000n) }) + '\n', () => {}); } catch {}
    }
    return;
  }
  try {
    const end = process.hrtime.bigint(), ms = Number((end - start) / 1_000_000n);
    if (attempts <= 1 && ms < 100) return;
    testLockRows++;
    const phase = `probe-lock-cross-${outcome}-${Math.min(attempts, 9999)}-${Math.min(ms, 60000)}`;
    process.stderr.write('legacy-agent-host: windows-preallocation ' + JSON.stringify({ phase, elapsedMs: Number(end / 1_000_000n) }) + '\n', () => {});
  } catch {}
}

export function withFileLockSync<T>(
  filePath: string,
  fn: () => T,
  options: FileLockOptions = {}
): T {
  const resolvedOptions = resolveLockOptions(options);
  const lockPath = `${filePath}.lock`;
  const deadline = Date.now() + resolvedOptions.acquireTimeoutMs;
  const token = resolvedOptions.preventLiveOwnerTakeover ? `strict-${randomUUID()}` : randomUUID();
  let owned: fs.Stats | null;
  const testStart = process.hrtime.bigint();
  let testAttempts = 0, testOutcome = 'error';
  try {
    while ((testAttempts++, !(owned = tryAcquire(lockPath, resolvedOptions, token)))) {
      if (Date.now() >= deadline) {
        testOutcome = 'timeout';
        throw new Error(`File lock timeout: ${filePath}`);
      }
      sleepSync(Math.min(resolvedOptions.retryIntervalMs, Math.max(0, deadline - Date.now())));
    }
    testOutcome = 'acquired';
  } finally { testLockTiming(testStart, testAttempts, testOutcome); }

  try {
    // A lock fence is a verification boundary: no outer pass observation is reused inside.
    return verificationLockFence(fn);
  } finally {
    releaseLock(lockPath, token, owned);
  }
}

export async function withFileLock<T>(
  filePath: string,
  fn: () => Promise<T>,
  options: FileLockOptions = {}
): Promise<T> {
  const resolvedOptions = resolveLockOptions(options);
  const lockPath = `${filePath}.lock`;
  const deadline = Date.now() + resolvedOptions.acquireTimeoutMs;
  const token = resolvedOptions.preventLiveOwnerTakeover ? `strict-${randomUUID()}` : randomUUID();
  let owned: fs.Stats | null;
  while (!(owned = tryAcquire(lockPath, resolvedOptions, token))) {
    if (Date.now() >= deadline) {
      throw new Error(`File lock timeout: ${filePath}`);
    }
    await new Promise((resolve) => setTimeout(resolve, resolvedOptions.retryIntervalMs));
  }

  try {
    return await fn();
  } finally {
    releaseLock(lockPath, token, owned);
  }
}

// TEST-only fixed category; identical original fence and checks.
function verificationLockFence<T>(run: () => T): T { return testOriginalVerificationLockFence(run, 'x'); }
