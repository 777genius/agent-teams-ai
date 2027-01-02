import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { readlink } from 'node:fs/promises';
import path from 'node:path';
import { pause } from './packaged-default-cdp.ts';
import {
  ownedTree,
  processes,
  sameIdentity,
  windowsProcessesAsync,
// @ts-expect-error Existing shared JavaScript process-identity helpers have no declarations.
} from '../opencode-diagnostics/platform.mjs';

export interface ProcessIdentity {
  pid: number;
  parent: number;
  birth: string;
  executable?: string;
}
/**
 * A missed natural quit names what still blocks retirement: the root exit state and the
 * last owned census as pid, parent and executable basename. Paths and arguments stay out.
 */
function retirementFailure(
  message: string,
  child: ChildProcess,
  remaining: ProcessIdentity[] | undefined
) {
  const census = remaining?.slice(0, 16).map(({ pid, parent, executable }) => ({
    pid,
    parent,
    executable: executable ? path.win32.basename(executable) : null,
  }));
  return `${message} ${JSON.stringify({
    rootExitCode: child.exitCode,
    rootSignal: child.signalCode,
    remaining: remaining?.length ?? null,
    census: census ?? null,
  })}`;
}
/** Inventory failure grants fallback authority only over our own spawned handle. */
export async function stopUnregisteredApp(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()));
  const force = setTimeout(() => child.kill('SIGKILL'), 5000);
  let timeout: NodeJS.Timeout | undefined;
  try {
    child.kill('SIGTERM');
    await Promise.race([
      closed,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(
          () => reject(new Error('Owned app handle did not close after inventory failure')),
          10_000
        );
      }),
    ]);
  } finally {
    clearTimeout(force);
    clearTimeout(timeout);
  }
}
type AsyncProcessCensus = (
  requiredPids: number[],
  signal: AbortSignal
) => Promise<ProcessIdentity[]>;
export class DefaultProcessLedger {
  readonly observed = new Map<string, ProcessIdentity>();
  readonly roots: ProcessIdentity[] = [];
  readonly commands: {
    executable: string;
    args: string[];
    pid?: number;
    exitCode?: number | null;
    signal?: string | null;
    stdout?: string;
    stderr?: string;
  }[] = [];
  private timer?: NodeJS.Timeout;
  private timerCensus?: AbortController;
  private samplingError?: unknown;
  private failureCleanupDeadline?: number;
  private readonly readProcesses: (requiredPids?: number[]) => ProcessIdentity[];
  private readonly killProcess: (pid: number, signal: NodeJS.Signals) => boolean;
  private readonly readProcessesAsync?: AsyncProcessCensus;
  constructor(
    readProcesses: (requiredPids?: number[]) => ProcessIdentity[] = processes,
    killProcess: (pid: number, signal: NodeJS.Signals) => boolean = process.kill,
    // A Windows census starts PowerShell; the 1 Hz timer must not block the harness event loop.
    readProcessesAsync: AsyncProcessCensus | undefined = readProcesses === processes &&
    process.platform === 'win32'
      ? windowsProcessesAsync
      : undefined
  ) {
    this.readProcesses = readProcesses;
    this.killProcess = killProcess;
    this.readProcessesAsync = readProcessesAsync;
  }
  private key(p: ProcessIdentity) {
    return `${p.pid}:${p.birth}`;
  }
  async register(child: ChildProcess) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const identity = this.readProcesses().find((p) => p.pid === child.pid);
      if (identity) {
        this.roots.push(identity);
        this.observed.set(this.key(identity), identity);
        this.sample();
        return identity;
      }
      assert(child.exitCode === null, 'Owned process exited before identity capture');
      await pause(100);
    }
    throw new Error('Owned process identity unavailable');
  }
  private requiredPids() {
    return [...new Set([...this.observed.values()].map((p) => p.pid))];
  }
  sample() {
    return this.sampleObserved(this.requiredPids());
  }
  private sampleObserved(requiredPids: number[]) {
    return this.observe(this.readProcesses(requiredPids));
  }
  /** Ownership only grows by exact pid+birth, so an older snapshot cannot remove or misattribute. */
  private observe(snapshot: ProcessIdentity[]) {
    for (const root of [...this.roots, ...this.observed.values()]) {
      if (!snapshot.some((p) => this.key(p) === this.key(root))) continue;
      for (const p of ownedTree(snapshot, root) as ProcessIdentity[])
        this.observed.set(this.key(p), p);
    }
    return snapshot.filter((p) => this.observed.has(this.key(p)));
  }
  start() {
    const readAsync = this.readProcessesAsync;
    if (readAsync) {
      // At most one census in flight; stop() kills it and ignores its late result.
      const census = new AbortController();
      let inFlight = false;
      this.timerCensus = census;
      this.timer = setInterval(() => {
        if (inFlight) return;
        inFlight = true;
        readAsync(this.requiredPids(), census.signal)
          .then(
            (snapshot) => {
              if (!census.signal.aborted) this.observe(snapshot);
            },
            (error: unknown) => {
              if (!census.signal.aborted) this.samplingError = error;
            }
          )
          .finally(() => {
            inFlight = false;
          });
      }, 1000);
      return;
    }
    this.timer = setInterval(() => {
      try {
        this.sample();
      } catch (error) {
        this.samplingError = error;
      }
    }, 1000);
  }
  async runtimeQuiet(appExecutable: string, originalHost?: ProcessIdentity) {
    const current = this.sample();
    if (originalHost) {
      const host = current.find((entry) => entry.pid === originalHost.pid);
      assert(
        host &&
          originalHost.executable &&
          host.birth === originalHost.birth &&
          host.parent === originalHost.parent &&
          host.executable === originalHost.executable &&
          this.roots.some(
            (root) =>
              root.pid === originalHost.parent &&
              current.some((entry) => this.key(entry) === this.key(root))
          ),
        'The original packaged Host must remain in its original app tree'
      );
    }
    const active = [];
    for (const identity of current) {
      // The persistent Host is an observed owner, not an unfinished provider turn.
      // Its descendants remain work, and final Quit below still requires its retirement.
      if (originalHost && identity.pid === originalHost.pid) continue;
      // Windows attaches a console host to the console-subsystem Host for the Host's whole life.
      if (
        originalHost &&
        process.platform === 'win32' &&
        identity.parent === originalHost.pid &&
        /[\\/]conhost\.exe$/i.test(identity.executable ?? '')
      )
        continue;
      let executable = identity.executable;
      if (!executable && process.platform === 'linux') {
        executable = await readlink(`/proc/${identity.pid}/exe`).catch(() => undefined);
      }
      if (executable && executable.toLowerCase() === appExecutable.toLowerCase()) continue;
      // A process may have exited after the snapshot. Unknown live children fail closed.
      if (this.readProcesses([identity.pid]).some((p) => this.key(p) === this.key(identity)))
        active.push({ ...identity, executable });
    }
    return active;
  }
  async command(
    executable: string,
    args: string[],
    env: NodeJS.ProcessEnv,
    cwd: string,
    timeout = 30_000
  ) {
    const entry: (typeof this.commands)[number] = { executable, args };
    this.commands.push(entry);
    const child = spawn(executable, args, {
      env,
      cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    entry.pid = child.pid;
    let stdout = '',
      stderr = '';
    child.stdout.on('data', (chunk) => {
      if (stdout.length < 1_048_576) stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 1_048_576) stderr += String(chunk);
    });
    const completion = new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => {
        entry.exitCode = code;
        entry.signal = signal;
        resolve();
      });
    });
    // Very short --version commands can exit before OS inventory sees them;
    // ChildProcess still supplies their exact PID, close event and exit status.
    const identity = this.readProcesses().find((p) => p.pid === child.pid);
    if (identity) {
      this.roots.push(identity);
      this.observed.set(this.key(identity), identity);
    }
    this.sample();
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error(`Bundled command timed out after ${timeout}ms`));
      }, timeout);
    });
    try {
      await Promise.race([completion, deadline]);
    } finally {
      clearTimeout(timer);
      entry.stdout = stdout;
      entry.stderr = stderr;
    }
    assert.equal(entry.exitCode, 0, `Bounded bundled command failed: ${stderr}`);
    assert.equal(entry.signal, null);
    return { stdout, stderr, pid: child.pid };
  }
  async quitNaturally<T>(child: ChildProcess, requestQuit: () => Promise<T>, timeoutMs = 45_000) {
    assert(
      Number.isSafeInteger(timeoutMs) && timeoutMs > 0,
      'Positive native quit budget required'
    );
    const deadline = Date.now() + timeoutMs;
    const before = this.sample();
    assert(
      this.roots.some(
        (root) =>
          root.pid === child.pid && before.some((entry) => this.key(entry) === this.key(root))
      ),
      'Native quit requires the original live owned app root'
    );
    assert.equal(child.exitCode, null, 'Native app exited before the quit request');
    assert.equal(child.signalCode, null, 'Native app was signalled before the quit request');
    assert(Date.now() < deadline, 'Native app quit observation exceeded its deadline');
    let requestTimer: NodeJS.Timeout | undefined;
    const requestDeadline = new Promise<never>((_resolve, reject) => {
      requestTimer = setTimeout(
        () => reject(new Error('Native app quit request exceeded its deadline')),
        Math.max(0, deadline - Date.now())
      );
    });
    let request: T;
    try {
      request = await Promise.race([
        Promise.resolve().then(() => {
          assert(Date.now() < deadline, 'Native app quit request exceeded its deadline');
          return requestQuit();
        }),
        requestDeadline,
      ]);
    } finally {
      clearTimeout(requestTimer);
    }
    let remaining: ProcessIdentity[] | undefined;
    for (;;) {
      if (Date.now() >= deadline)
        assert.fail(
          retirementFailure(
            'Native app did not retire naturally before its deadline',
            child,
            remaining
          )
        );
      const current = this.sample();
      remaining = current;
      if (Date.now() >= deadline)
        assert.fail(
          retirementFailure('Native app quit census exceeded its deadline', child, current)
        );
      if (current.length === 0 && (child.exitCode !== null || child.signalCode !== null)) {
        assert.equal(child.exitCode, 0, 'Native app root did not exit successfully');
        assert.equal(child.signalCode, null, 'Native app root exited through a signal');
        // Qualification only observes retirement. Failure cleanup remains the caller's job.
        const quiet = await this.stop({ requireQuiet: true });
        assert(Date.now() < deadline, 'Native app final quiet census exceeded its deadline');
        return { ...quiet, request, exitCode: child.exitCode, signal: child.signalCode };
      }
      await pause(Math.max(1, Math.min(100, deadline - Date.now())));
    }
  }
  async stop({ requireQuiet = false }: { requireQuiet?: boolean } = {}) {
    if (this.timer) clearInterval(this.timer);
    this.timerCensus?.abort();
    if (requireQuiet) {
      const current = this.sample();
      // Qualification may only observe natural retirement. Ordinary failure
      // cleanup below is never allowed to manufacture a successful final census.
      assert.equal(current.length, 0, 'Owned processes did not settle naturally');
      assert(!this.samplingError, `Process inventory failed: ${this.samplingError}`);
      return { remaining: current, observed: [...this.observed.values()], commands: this.commands };
    }
    let current = this.cleanupSample();
    const rootKeys = new Set(this.roots.map((p) => this.key(p)));
    // First ask each owned app root to stop; descendants may then exit normally.
    for (const p of current.filter((p) => rootKeys.has(this.key(p)))) this.signal(p);
    for (let attempt = 0; attempt < 10 && current.length; attempt++) {
      this.checkCleanupDeadline();
      await pause(300);
      current = this.cleanupSample();
    }
    for (const p of current.reverse()) this.signal(p, 'SIGKILL');
    for (let attempt = 0; attempt < 20 && current.length; attempt++) {
      this.checkCleanupDeadline();
      await pause(300);
      current = this.cleanupSample();
    }
    this.checkCleanupDeadline();
    assert.equal(current.length, 0, 'Owned packaged/runtime processes remain after cleanup');
    assert(!this.samplingError, `Process inventory failed: ${this.samplingError}`);
    return { remaining: current, observed: [...this.observed.values()], commands: this.commands };
  }
  private checkCleanupDeadline() {
    if (this.samplingError === undefined) return;
    const now = Date.now();
    // Start one failure-only budget; an in-flight Windows census is capped at 30s.
    this.failureCleanupDeadline ??= now + 10_000;
    if (now >= this.failureCleanupDeadline) throw this.samplingError;
  }
  private cleanupSample() {
    this.checkCleanupDeadline();
    try {
      try {
        return this.sample();
      } catch (error) {
        // A captured PID with an unreadable birth must fail qualification, but
        // cannot prevent cleanup of other independently verified identities.
        this.samplingError ??= error;
        this.checkCleanupDeadline();
        return this.sampleObserved([]);
      }
    } finally {
      this.checkCleanupDeadline();
    }
  }
  private signal(expected: ProcessIdentity, signal: NodeJS.Signals = 'SIGTERM') {
    this.checkCleanupDeadline();
    try {
      const current = this.readProcesses([expected.pid]).find((p) => p.pid === expected.pid);
      this.checkCleanupDeadline();
      if (!current) return;
      sameIdentity(expected, current);
      this.killProcess(expected.pid, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') this.samplingError ??= error;
    } finally {
      this.checkCleanupDeadline();
    }
  }
}
