import { performance } from 'node:perf_hooks';
import { markRuntimeSourceTiming } from '../../diagnostics/runtimeSourceTiming.js';
import { CapturedProcess } from './CapturedProcess.js';
import { runtimeSourceVersionProfile } from './runtimeSourceVersionProfile.js';
import { RuntimeSourceAdmissionError } from '../../composition/runtimeSourceQualification.js';
import { ManagementCommandError } from '../../management/commandRecords.js';
import { reportUnexpectedHostHold } from '../../composition/reportUnexpectedHostHold.js';
import { managementValuesEqualToProven } from '../../management/identity.js';
import { runtimeSourceNativeIdentityMatches } from '../../composition/runtimeSourceGrantAuthority.js';
import {
  captureOpenCodeConfigurationSource,
  OpenCodeConfigurationError,
} from './OpenCodeConfigurationSource.js';
import type { CapturedOpenCodeConfigurationSource } from './OpenCodeConfigurationSource.js';
import {
  verifyRuntimeSourceCandidate,
  verifyRuntimeSourceExecutable,
} from '../../composition/verifyRuntimeSourceCandidate.js';
import type { CapturedProcessPort, CapturedProcessProfile } from './CapturedProcess.js';
import type {
  RuntimeSourceCandidate,
  RuntimeSourcePublication,
} from '../../composition/runtimeSourceContracts.js';
import type { ProviderManagementProfile } from '../../management/profile.js';
import type {
  RuntimeSourceNativeCheck,
  RuntimeSourceNativeIdentity,
} from '../../management/runtimeSourceVerification.js';
import type { RegisteredProcessRootSource } from '../../process/registeredProcessContracts.js';
import type { RuntimeSourceGrant } from '../../composition/runtimeSourceContracts.js';
import type { RuntimeSourceRecord } from '../profile/FileRuntimeSourceIndex.js';
import type {
  StoredManagementCommand,
  StoredRuntimeSourceCommand,
} from '../../management/commandRecords.js';
import type {
  PreparedRuntimeSourceSeed,
  PreparedRuntimeSourceCandidate,
} from '../../composition/PreparedRuntimeSourceSeed.js';
import type { ProtectedRuntimeSourceInput } from '../../composition/runtimeSourceContracts.js';

/** The persisted reason stays native-outcome-unknown; the Host diagnostic names which step refused. */
function unknownAt(site: string): RuntimeSourceAdmissionError {
  const error = new RuntimeSourceAdmissionError('native-outcome-unknown');
  reportUnexpectedHostHold(site, error);
  return error;
}

export interface PreparedRuntimeSourceNativeCheck {
  create(isCurrent: () => boolean): RuntimeSourceNativeCheck;
  assertCurrent(): void;
}

/** State belongs to RuntimeSourceIndex's existing checks map, never to this stateless helper. */
export interface RuntimeSourceCustody {
  commandId: string;
  grant: RuntimeSourceGrant;
  receipt: StoredRuntimeSourceCommand | undefined;
  record: RuntimeSourceRecord | undefined;
  family: RuntimeSourceRecord[];
  /** Issued by the same Index from the original installed authority, never a requested family ID. */
  familyId?: string;
  projectFamily?(records: RuntimeSourceRecord[]): RuntimeSourceRecord[];
  originalLost: boolean;
  operations: Set<Promise<void>>;
  check?: RuntimeSourceNativeCheck;
  nativePreparation?: PreparedRuntimeSourceNativeCheck;
  configuration?: CapturedOpenCodeConfigurationSource;
  sourceMaterial?: Readonly<{
    seed: PreparedRuntimeSourceSeed;
    candidate: PreparedRuntimeSourceCandidate;
    input: ProtectedRuntimeSourceInput;
  }>;
  predecessorMaterial?: Readonly<{ input: ProtectedRuntimeSourceInput; assertCurrent(): void }>;
  clean?: boolean;
  closing?: Promise<boolean>;
}

/** Current is a fresh private JSON/schema read; captured may retain caller aliases. */
function sameSourceValue(current: unknown, captured: unknown): boolean {
  return managementValuesEqualToProven(captured, current);
}

/** Validate the owning Index's originals without adopting any newly observed state. */
export function assertRuntimeSourceOriginal(
  entry: RuntimeSourceCustody,
  ports: {
    assertLease(): void;
    owns(): boolean;
    records(): RuntimeSourceRecord[];
    receipt(): StoredManagementCommand | undefined;
  }
): void {
  if (entry.originalLost) throw new ManagementCommandError('held');
  try {
    ports.assertLease();
    if (!ports.owns()) throw new ManagementCommandError('held');
    const records = ports.records();
    if (Object.hasOwn(entry.grant, 'sourceAuthority') && !entry.projectFamily)
      throw new ManagementCommandError('held');
    const family = entry.projectFamily
      ? entry.projectFamily(records)
      : records.filter((row) => row.grant.targetId === entry.grant.targetId);
    if (
      !sameSourceValue(ports.receipt() ?? null, entry.receipt ?? null) ||
      !sameSourceValue(
        records.find((row) => row.commandId === entry.commandId) ?? null,
        entry.record ?? null
      ) ||
      !sameSourceValue(
        entry.record ? family.slice(0, entry.family.length) : family,
        entry.family
      )
    )
      throw new ManagementCommandError('held');
  } catch (error) {
    entry.originalLost = true;
    throw error;
  }
}

/** A terminal refusal has no retained effect, but uncertain or published custody remains owned. */
export function canRetireRuntimeSourceCustody(entry: RuntimeSourceCustody): boolean {
  return !entry.originalLost &&
    entry.operations.size === 0 &&
    !entry.record &&
    (!entry.check || entry.clean === true) &&
    (!entry.receipt || (entry.receipt.phase === 'held' && !entry.receipt.resourceHeld));
}

/** Same Index-owned operation and settlement; this helper stores no state of its own. */
export function runRuntimeSourceCustodyOperation<T>(
  entry: RuntimeSourceCustody,
  run: () => Promise<T>,
  assertCurrent: () => void,
  retire: () => void
): Promise<T> {
  const settlement = Promise.withResolvers<void>();
  entry.operations.add(settlement.promise);
  const finish = () => {
    try {
      assertCurrent();
    } finally {
      entry.operations.delete(settlement.promise);
      try {
        retire();
      } finally {
        settlement.resolve();
      }
    }
  };
  let result: Promise<T>;
  try {
    result = run();
  } catch (error) {
    result = Promise.reject(error);
  }
  return result.then(
    (value) => {
      finish();
      return value;
    },
    (error) => {
      try {
        finish();
      } catch {
        /* Keep the original rejection and its retained negative custody. */
      }
      throw error;
    }
  );
}

/** A clean physical observation is final; an explicit later attempt may retry only this check. */
export function closeRuntimeSourceCheck(entry: RuntimeSourceCustody): Promise<boolean> {
  if (!entry.check || entry.clean === true) return Promise.resolve(true);
  if (entry.closing) return entry.closing;
  const done = Promise.withResolvers<boolean>();
  entry.closing = done.promise;
  let result: Promise<boolean>;
  try {
    result = entry.check.close();
  } catch {
    result = Promise.resolve(false);
  }
  void result
    .catch(() => false)
    .then((clean) => {
      entry.clean = clean;
      if (!clean && entry.closing === done.promise) delete entry.closing;
      done.resolve(clean);
    });
  return done.promise;
}

type SourceTransitions = {
  assertCurrent(cleanup?: boolean): void;
  write(next: StoredRuntimeSourceCommand, cleanup?: boolean): void;
  create(isCurrent: () => boolean): RuntimeSourceNativeCheck;
};

export async function verifyRuntimeSourceNative(
  entry: RuntimeSourceCustody,
  seed: ProviderManagementProfile,
  candidate: RuntimeSourceCandidate,
  ports: SourceTransitions
): Promise<StoredRuntimeSourceCommand> {
  ports.assertCurrent();
  if (!entry.receipt) throw new ManagementCommandError('held');
  ports.write({ ...entry.receipt, phase: 'verifying', resourceHeld: true });
  let identity: RuntimeSourceNativeIdentity | undefined, failure: unknown;
  const current = () => {
    try {
      ports.assertCurrent();
      return true;
    } catch {
      return false;
    }
  };
  try {
    if (entry.check) throw new ManagementCommandError('held');
    entry.check = ports.create(current);
    entry.clean = false;
    ports.assertCurrent();
    identity = await entry.check.run();
    ports.assertCurrent();
  } catch (error) {
    failure = error;
  }
  const clean = await closeRuntimeSourceCheck(entry);
  ports.assertCurrent(true);
  const accepted =
    current() && clean && runtimeSourceNativeIdentityMatches(seed, candidate, identity);
  ports.assertCurrent(true);
  const receipt = entry.receipt;
  const next: StoredRuntimeSourceCommand = accepted
    ? { ...receipt, ...identity, phase: 'verified', resourceHeld: false }
    : {
        ...receipt,
        ...identity,
        phase: 'held',
        resourceHeld: !clean,
        reason: !clean
          ? 'cleanup-unconfirmed'
          : failure instanceof RuntimeSourceAdmissionError
            ? failure.reason
            : 'native-outcome-unknown',
      };
  ports.write(next, true);
  return next;
}

export async function settleRuntimeSourceCleanup(
  entry: RuntimeSourceCustody,
  seed: ProviderManagementProfile,
  candidate: RuntimeSourceCandidate,
  ports: Pick<SourceTransitions, 'assertCurrent' | 'write'>
): Promise<void> {
  if (!entry.check || !(await closeRuntimeSourceCheck(entry))) return;
  ports.assertCurrent();
  if (!entry.receipt) throw new ManagementCommandError('held');
  const { reason: _reason, ...released } = entry.receipt;
  ports.write(
    runtimeSourceNativeIdentityMatches(seed, candidate, entry.receipt)
      ? { ...released, phase: 'verified', resourceHeld: false }
      : { ...released, phase: 'held', resourceHeld: false, reason: 'native-outcome-unknown' }
  );
}

/** The same original fd guards stay open through the Index-owned synchronous transition. */
export async function qualifyRuntimeSourcePublication(
  entry: RuntimeSourceCustody,
  seed: ProviderManagementProfile,
  candidate: RuntimeSourceCandidate,
  ports: SourceTransitions & { assertReleased(): void },
  finalize: (assertQualifiedCurrent: () => void) => RuntimeSourcePublication
): Promise<RuntimeSourcePublication> {
  let receipt = entry.receipt;
  if (!receipt) throw new ManagementCommandError('held');
  const assertCurrent = () => ports.assertCurrent();
  const indexed = entry.record !== undefined && Object.hasOwn(entry.record, 'sourceIdentity');
  if (
    indexed &&
    (receipt.resourceHeld ||
      receipt.phase === 'verifying' ||
      (candidate.nativeCli && !runtimeSourceNativeIdentityMatches(seed, candidate, receipt)))
  )
    return { commandId: entry.commandId, phase: 'held', reason: 'native-outcome-unknown' };
  markRuntimeSourceTiming(entry, 'candidate-verification', 'entered');
  try {
    const configuration = await verifyRuntimeSourceCandidate(seed, candidate, assertCurrent, entry.configuration);
    if (configuration) entry.configuration = configuration;
    else delete entry.configuration;
    markRuntimeSourceTiming(entry, 'candidate-verification', 'completed');
  } catch (error) {
    markRuntimeSourceTiming(entry, 'candidate-verification', 'failed');
    if (receipt.resourceHeld || !['prepared', 'verified'].includes(receipt.phase)) throw error;
    ports.assertCurrent(true);
    const reason = error instanceof OpenCodeConfigurationError ? error.reason : 'source-changed';
    ports.write({ ...entry.receipt!, phase: 'held', resourceHeld: false, reason }, true);
    throw new RuntimeSourceAdmissionError(reason);
  }
  // A cold qualification has no prior carrier in its base material guard. Keep the
  // completed capture outside that guard's closure so it cannot refer to itself.
  const configuration = entry.configuration;
  const qualifiedCurrent = (cleanup = false) => {
    ports.assertCurrent(cleanup);
    if (!cleanup && configuration && !configuration.isCurrent())
      throw new OpenCodeConfigurationError('configuration-changed');
  };
  const qualifiedPorts: SourceTransitions = {
    ...ports,
    assertCurrent: qualifiedCurrent,
    create: (current) => { qualifiedCurrent(); return ports.create(current); },
  };
  if (!indexed && candidate.nativeCli && receipt.phase !== 'verified') {
    ports.assertReleased();
    receipt = await verifyRuntimeSourceNative(entry, seed, candidate, qualifiedPorts);
  }
  if (!indexed && receipt.phase === 'held')
    return {
      commandId: entry.commandId,
      phase: 'held',
      ...(receipt.reason ? { reason: receipt.reason } : {}),
    };
  qualifiedCurrent();
  const checks: Awaited<ReturnType<typeof verifyRuntimeSourceExecutable>>[] = [];
  markRuntimeSourceTiming(entry, 'publication-recheck', 'entered');
  try {
    checks.push(await verifyRuntimeSourceExecutable(candidate.executable, qualifiedCurrent));
    if (candidate.nativeCli)
      checks.push(
        await verifyRuntimeSourceExecutable(candidate.nativeCli.executable, qualifiedCurrent)
      );
    for (const check of checks) check.assertCurrent();
    if (candidate.openCodeConfiguration)
      captureOpenCodeConfigurationSource(seed, candidate.openCodeConfiguration, undefined,
        undefined, undefined, configuration?.prepared);
    markRuntimeSourceTiming(entry, 'publication-recheck', 'completed');
  } catch (error) {
    markRuntimeSourceTiming(entry, 'publication-recheck', 'failed');
    for (const check of checks) check.close();
    ports.assertCurrent(true);
    const reason = error instanceof OpenCodeConfigurationError ? error.reason : 'source-changed';
    ports.write({ ...entry.receipt!, phase: 'held', resourceHeld: false, reason }, true);
    throw new RuntimeSourceAdmissionError(reason);
  }
  try {
    // No await or Promise handoff separates the final physical checks from this transition.
    qualifiedCurrent();
    return finalize(qualifiedCurrent);
  } finally {
    for (const check of checks) check.close();
  }
}

export function parseRuntimeSourceNativeVersion(
  provider: ProviderManagementProfile['provider'],
  raw: string
): string {
  let value = raw.trim();
  if (provider === 'codex') {
    if (!value.startsWith('codex-cli '))
      throw new RuntimeSourceAdmissionError('native-version-mismatch');
    value = value.slice('codex-cli '.length);
  } else if (provider === 'claude')
    value = value.replace(/ \(Claude Code\)$/, '').replace(/^v/, '');
  else value = value.replace(/^opencode v(?=2\.)/, '').replace(/^v/, '');
  if (!/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(value))
    throw new RuntimeSourceAdmissionError('native-version-mismatch');
  return value;
}

/**
 * At most two owned, noninteractive --version children under one existing source receipt.
 * Each seed/candidate executable inherits CapturedProcess's original-path contract A,
 * bound to its own copied path and sha256. Version output or allocation cancellation
 * does not release that contract: retain each original process until close confirms
 * cleanup, while any other original scope consuming the source remains covered.
 */
export class RuntimeSourceNativeVersion implements RuntimeSourceNativeCheck {
  private readonly processes = new Set<CapturedProcessPort>();
  private readonly abort = new AbortController();
  private used = false;
  private deadline = 0;
  private closing: Promise<boolean> | undefined;

  constructor(
    private readonly seed: ProviderManagementProfile,
    private readonly candidate: RuntimeSourceCandidate,
    private readonly isCurrent: () => boolean,
    private readonly processCustody?: RegisteredProcessRootSource,
    private readonly createProcess = (
      profile: CapturedProcessProfile,
      current: () => boolean,
      custody?: RegisteredProcessRootSource
    ): CapturedProcessPort => new CapturedProcess(profile, current, custody)
  ) {}

  async run(): Promise<RuntimeSourceNativeIdentity> {
    const cli = this.candidate.nativeCli;
    if (this.used || this.abort.signal.aborted || !cli || !this.isCurrent())
      throw new RuntimeSourceAdmissionError('native-outcome-unknown');
    this.used = true;
    // Match the existing installer native acquisition budget; both Claude reads share this deadline.
    this.deadline = performance.now() + (process.platform === 'darwin' ? 60_000 : 30_000);
    const identity: RuntimeSourceNativeIdentity = { nativeVersion: cli.version };
    if (this.seed.provider === 'claude' && cli.executable.sha256 !== this.seed.executable.sha256) {
      identity.seedNativeVersion = await this.read(this.seed.executable);
      if (identity.seedNativeVersion !== cli.version)
        throw new RuntimeSourceAdmissionError('unqualified-version');
    }
    if ((await this.read(cli.executable)) !== cli.version)
      throw new RuntimeSourceAdmissionError('native-version-mismatch');
    return identity;
  }

  private async read(executable: { path: string; sha256: string }): Promise<string> {
    if (this.abort.signal.aborted || !this.isCurrent())
      throw unknownAt('runtimeSource.native.before');
    const remaining = this.deadline - performance.now();
    if (remaining <= 0) throw unknownAt('runtimeSource.native.budget');
    const process = this.createProcess(
      runtimeSourceVersionProfile(this.seed, executable),
      () => !this.abort.signal.aborted && this.isCurrent(),
      this.processCustody
    );
    this.processes.add(process);
    const timer = setTimeout(() => this.abort.abort(), remaining);
    try {
      const child = process.launch({
        command: executable.path,
        args: ['--version'],
        cwd: this.seed.cwd,
        signal: this.abort.signal,
      });
      const raw = await new Promise<string>((resolve, reject) => {
        let output = '',
          bytes = 0,
          settled = false;
        const finish = (error?: unknown) => {
          if (settled) return;
          settled = true;
          this.abort.signal.removeEventListener('abort', aborted);
          if (error) reject(error);
          else resolve(output);
        };
        const aborted = () => finish(unknownAt(bytes > 4096 ? 'runtimeSource.native.output' : 'runtimeSource.native.aborted'));
        this.abort.signal.addEventListener('abort', aborted, { once: true });
        const chunk = (value: Buffer | string, stdout: boolean) => {
          if (settled) return;
          bytes += Buffer.byteLength(value);
          if (bytes > 4096) {
            this.abort.abort();
            return;
          }
          if (stdout) output += value.toString();
        };
        child.stdout.on('data', (value: Buffer | string) => chunk(value, true));
        child.stderr.on('data', (value: Buffer | string) => chunk(value, false));
        child.once('error', () => finish(unknownAt('runtimeSource.native.spawn')));
        child.once('close', (code: number | null) =>
          finish(code === 0 ? undefined : unknownAt(code === null ? 'runtimeSource.native.signal' : 'runtimeSource.native.exit'))
        );
        // A --version child may print and exit before its unused stdin closes (EPIPE on a hosted
        // Windows broker pipe). That cannot change the version; stdout and the exit code decide.
        child.stdin.on('error', () => undefined);
        child.stdin.end();
        if (this.abort.signal.aborted) aborted();
      });
      if (!this.isCurrent()) throw unknownAt('runtimeSource.native.after');
      return parseRuntimeSourceNativeVersion(this.seed.provider, raw);
    } finally {
      clearTimeout(timer);
    }
  }

  close(): Promise<boolean> {
    if (!this.closing) {
      this.abort.abort();
      const closing = Promise.all(
        [...this.processes].map(async (process) => {
          process.seal();
          try {
            return await process.confirmStopped();
          } catch {
            return false;
          }
        })
      ).then((values) => values.every(Boolean));
      this.closing = closing;
      void closing.then((clean) => {
        if (!clean && this.closing === closing) this.closing = undefined;
      });
    }
    return this.closing;
  }
}
