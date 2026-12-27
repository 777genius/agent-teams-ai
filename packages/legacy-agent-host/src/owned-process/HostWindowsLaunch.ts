import { createWindowsLaunchRefusalDiagnostic } from './HostWindowsLaunchDiagnostic.js';
import { withCheckBracket } from '../adapters/fs/verificationPass.js';
import { createHash, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { Writable } from 'node:stream';
import { isDeepStrictEqual } from 'node:util';

import { sameOwner } from './contract.js';
import {
  assertProspectiveHostAllocation,
  hostLauncherPairSchema,
  HOST_CUSTODY_CHUNK_BYTES,
  HOST_CUSTODY_LAUNCH_MS,
} from './hostCustody.js';
import {
  HostWindowsServices,
  RemoteOutput,
  captureRemoteLaunchSpec,
  createWindowsRemoteLaunchTiming,
  stageRemoteLaunch,
  prepareRemoteLaunch,
  type LaunchPhase,
  type LaunchCheckSite,
  type RemoteLaunchPreparation,
} from './HostWindowsServices.js';
export { windowsBrokerReference } from './HostWindowsServices.js';
import { captureWindowsLauncher } from './capturedWindowsLauncher.js';
import {
  hostLauncherSourceSelectionSchema,
  runtimeSourceProcessOriginSchema,
} from '../composition/runtimeSourceProcessOrigin.js';

import type { NativeProcessProfile } from '../composition/nativeProcessProfile.js';
import type {
  HostLauncherSourceSelection,
  RuntimeSourceProcessOrigin,
} from '../composition/runtimeSourceProcessOrigin.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { WindowsLauncherPreparationPhase } from '../diagnostics/catalogFailure.js';
import type { CapturedWindowsLauncher } from './capturedWindowsLauncher.js';
import type {
  WindowsRegisteredProcessPort,
  WindowsServiceSource,
} from './retainedServiceContracts.js';
import type {
  HostCustodyCall,
  HostCustodyClient,
  HostCustodyHint,
  HostCustodyResult,
  HostCustodyDispatchObservation,
  HostCustodySettlement,
  HostLauncherPair,
} from './hostCustody.js';
import type {
  ControlDiagnostics,
  Coverage,
  OwnedLaunchPort,
  Preparation,
  PreparedOwnedProcess,
  ProcessOwner,
  ResolvedLaunchSpec,
  RootExit,
  StopRequest,
  TargetDrain,
  TreeOutcome,
  TreeReceipt,
} from './contract.js';

function unavailable(): never {
  throw new Error('Original Main custody unavailable');
}
const preparedLauncherIssuer = Symbol('prepared-host-launcher');
function assertVoid(guard: () => void): void {
  const result: unknown = guard();
  if (result !== undefined) {
    void Promise.resolve(result).catch(() => {});
    unavailable();
  }
}
/** Issued only by this actual bridge after its matching terminal qualification. */
export class PreparedHostLauncher {
  readonly launcher: Readonly<HostLauncherPair>;
  readonly #owner: HostWindowsLaunch;
  readonly #client: HostCustodyClient;
  readonly #header: CapturedHostFingerprintIdentity;
  readonly #selection: HostLauncherSourceSelection | undefined;
  readonly #assertOriginal: () => void;
  #lost = false;

  constructor(
    issuer: symbol,
    owner: HostWindowsLaunch,
    client: HostCustodyClient,
    header: CapturedHostFingerprintIdentity,
    launcher: HostLauncherPair,
    selection: HostLauncherSourceSelection | undefined,
    assertOriginal: () => void
  ) {
    if (issuer !== preparedLauncherIssuer) unavailable();
    this.#owner = owner;
    this.#client = client;
    this.#header = header;
    this.#selection = selection === undefined ? undefined : structuredClone(selection);
    this.#assertOriginal = assertOriginal;
    const pair = hostLauncherPairSchema.parse(launcher);
    this.launcher = Object.freeze({
      digest: pair.digest,
      identity: Object.freeze({
        version: pair.identity.version,
        fingerprintKdf: Object.freeze({ ...pair.identity.fingerprintKdf }),
      }),
    });
    this.assertCurrent = this.assertCurrent.bind(this);
    this.assertProcessOrigin = this.assertProcessOrigin.bind(this);
    Object.freeze(this);
    this.assertCurrent();
  }

  assertCurrent(): void {
    if (this.#lost) unavailable();
    try {
      this.#header.assertCurrent();
      assertVoid(this.#assertOriginal);
      this.#client.originalBinding();
      this.#header.assertCurrent();
    } catch {
      this.#lost = true;
      unavailable();
    }
  }

  /** Pure preclaim admission of the complete prospective allocation envelope. */
  assertProcessOrigin(raw?: RuntimeSourceProcessOrigin): void {
    const origin = raw === undefined ? undefined : runtimeSourceProcessOriginSchema.parse(raw);
    const selected = this.#selection;
    if ((selected === undefined) !== (origin === undefined)) unavailable();
    if (selected && origin) {
      if (selected.sourceId !== origin.sourceId || selected.revision !== origin.revision)
        unavailable();
      if (selected.kind === 'management-source') {
        if (
          origin.origin.kind !== 'management' ||
          selected.profileId !== origin.origin.profileId ||
          selected.configRevision !== origin.origin.configRevision
        )
          unavailable();
      } else if (
        origin.origin.kind !== 'runtime' ||
        !isDeepStrictEqual(selected.scope, origin.origin.scope) ||
        selected.memberId !== origin.origin.memberId ||
        selected.projectPath !== origin.origin.projectPath ||
        selected.scope.teamId !== origin.origin.teamId
      )
        unavailable();
      if (
        origin.origin.kind === 'runtime' &&
        origin.origin.baseIdentity &&
        !isDeepStrictEqual(
          origin.origin.baseIdentity.fingerprintKdf,
          this.#header.value.fingerprintKdf
        )
      )
        unavailable();
    }
    this.assertCurrent();
    assertProspectiveHostAllocation(this.#client.originalBinding(), this.launcher, origin);
    this.assertCurrent();
  }

  static require(
    owner: HostWindowsLaunch,
    value: PreparedHostLauncher | undefined,
    origin?: RuntimeSourceProcessOrigin
  ): PreparedHostLauncher {
    if (typeof value !== 'object' || value === null || !(#owner in value) || value.#owner !== owner)
      unavailable();
    value.assertProcessOrigin(origin);
    return value;
  }
}

export interface HostLauncherPreparation {
  readonly result: Promise<PreparedHostLauncher>;
  readonly settlement: Promise<HostCustodySettlement>;
  assertOriginal(): void;
}

const DRAIN_REPLY_RESERVE_MS = 100;
export interface RetainedWindowsLaunchPort extends OwnedLaunchPort {
  readonly registeredProcesses: WindowsRegisteredProcessPort;
  originalLauncher(profile: NativeProcessProfile): CapturedWindowsLauncher;
}

/** One private Host bridge; one readiness subscription and one bounded original preparation queue. */
export class HostWindowsLaunch {
  readonly registeredProcesses: WindowsRegisteredProcessPort;
  private readonly allocations = new Map<string, RemotePending>();
  private tail: Promise<void> = Promise.resolve();
  private queued = 0;
  private subscribed: HostCustodyClient | undefined;

  constructor(private readonly client: () => HostCustodyClient | undefined) {
    this.registeredProcesses = new HostWindowsServices({
      client: () => this.connected(),
      captureSource: (original) => {
        if (!(original instanceof RemotePending) || this.allocations.get(original.key) !== original)
          unavailable();
        return original.registrationSource(this.connected().originalBinding().mainEpoch);
      },
    });
  }

  private connected(): HostCustodyClient {
    const client = this.client() ?? unavailable();
    if (this.subscribed && this.subscribed !== client) unavailable();
    if (!this.subscribed) {
      this.subscribed = client;
      client.onReadable((hint) => this.allocations.get(hint.capability)?.readable(hint.stream));
    }
    return client;
  }

  prepareLauncher(input: {
    identity: CapturedHostFingerprintIdentity;
    selection?: HostLauncherSourceSelection;
    assertOriginal(): void;
    assertPreparing(): void;
    observePreparation?(phase: WindowsLauncherPreparationPhase): void;
    /** Actual parent epoch cutoff, converted once before the private queue. */
    parentDeadlineMs?: number;
  }): HostLauncherPreparation {
    const observe = (phase: WindowsLauncherPreparationPhase) => {
      try {
        input.observePreparation?.(phase);
      } catch {
        /* Observation cannot replace original preparation. */
      }
    };
    observe('prepare-win-local-failed');
    const now = performance.now(),
      epoch = Date.now();
    const deadline =
      input.parentDeadlineMs === undefined ? undefined : now + input.parentDeadlineMs - epoch;
    if (deadline !== undefined && !Number.isFinite(deadline)) unavailable();
    if (Object.hasOwn(input, 'selection') && input.selection === undefined) unavailable();
    const header = input.identity,
      assertOriginal = input.assertOriginal,
      assertPreparing = input.assertPreparing;
    const selection =
      input.selection === undefined
        ? undefined
        : hostLauncherSourceSelectionSchema.parse(structuredClone(input.selection));
    const stable = () => {
      header.assertCurrent();
      assertVoid(assertOriginal);
      header.assertCurrent();
    };
    const preparing = () => {
      stable();
      assertVoid(assertPreparing);
      if (deadline !== undefined && performance.now() >= deadline) unavailable();
      stable();
    };
    preparing();
    observe('prepare-win-bridge-failed');
    const client = this.connected(),
      capability = randomUUID();
    observe('prepare-win-request-failed');
    const flight = client.qualifyLauncher(() => {
      preparing();
      return {
        operation: 'qualify-launcher',
        capability,
        header: header.value,
        ...(selection === undefined ? {} : { selection }),
      };
    }, deadline);
    const result = flight.result.then(async (reply) => {
      if (reply.status !== 'completed') {
        observe(
          reply.status === 'refused' ? 'prepare-win-reply-refused' : 'prepare-win-reply-unknown'
        );
        return unavailable();
      }
      if (reply.value.operation !== 'qualify-launcher') {
        observe('prepare-win-reply-invalid');
        return unavailable();
      }
      if (reply.value.outcome.state !== 'prepared') {
        observe('prepare-win-reply-unavailable');
        return unavailable();
      }
      observe('prepare-win-settlement-failed');
      const settlement = await flight.settlement;
      if (!settlement.confirmed) unavailable();
      observe('prepare-win-post-failed');
      preparing();
      return new PreparedHostLauncher(
        preparedLauncherIssuer,
        this,
        client,
        header,
        reply.value.outcome.launcher,
        selection,
        stable
      );
    });
    return Object.freeze({ result, settlement: flight.settlement, assertOriginal: stable });
  }

  async request(
    operation: HostCustodyCall['operation'],
    build: (deadlineMs: number) => HostCustodyCall,
    deadline?: number,
    onRefusal?: (reason: 'refused' | 'unknown' | 'result-mismatch') => void,
    dispatch?: HostCustodyDispatchObservation
  ): Promise<HostCustodyResult> {
    const reply = await this.connected().requestWhenReady(operation, build, deadline, dispatch);
    if (reply.status !== 'completed' || reply.value.operation !== operation) {
      try {
        onRefusal?.(reply.status === 'completed' ? 'result-mismatch' : reply.status);
      } catch {
        /* Passive only. */
      }
      unavailable();
    }
    return reply.value;
  }

  port(
    profile: NativeProcessProfile,
    current: () => boolean,
    captureCurrent?: () => boolean,
    processOrigin?: RuntimeSourceProcessOrigin,
    preparedLauncher?: PreparedHostLauncher
  ): RetainedWindowsLaunchPort {
    const prepared = PreparedHostLauncher.require(this, preparedLauncher, processOrigin);
    const selected = structuredClone(profile);
    const origin =
      processOrigin === undefined
        ? undefined
        : runtimeSourceProcessOriginSchema.parse(structuredClone(processOrigin));
    if (!selected.windowsBroker) unavailable();
    const launcher = captureWindowsLauncher(selected);
    const originals = new WeakSet<RemotePending>();
    return {
      registeredProcesses: this.registeredProcesses,
      originalLauncher: (profile) => {
        if (
          profile.cwd !== selected.cwd ||
          !isDeepStrictEqual(profile.environment, selected.environment) ||
          !isDeepStrictEqual(profile.executable, selected.executable) ||
          !isDeepStrictEqual(profile.windowsBroker, selected.windowsBroker)
        )
          unavailable();
        return launcher;
      },
      allocate: (owner) => {
        prepared.assertProcessOrigin(origin);
        if (this.allocations.size >= 256) unavailable();
        const pending = new RemotePending(
          this,
          selected,
          launcher,
          Object.freeze({ ...owner }),
          current,
          prepared,
          captureCurrent,
          origin
        );
        this.allocations.set(pending.key, pending);
        originals.add(pending);
        return pending;
      },
      prepare: (pending, spec) => {
        if (!(pending instanceof RemotePending) || !originals.has(pending) || this.queued >= 256)
          unavailable();
        // Retain one immutable original spec per allocation; encode only during serial staging.
        const original = pending.captureSpec(spec);
        this.queued++;
        const staged = this.tail.then(() => pending.stage(original));
        this.tail = staged
          .then(
            () => {},
            () => {}
          )
          .finally(() => {
            this.queued--;
          });
        // The next member can stage after commit; native preparation is not globally serialized.
        return staged.then(
          () => pending.prepare(),
          () => pending.failed()
        );
      },
    };
  }

  retire(pending: RemotePending): void {
    if (this.allocations.get(pending.key) === pending) this.allocations.delete(pending.key);
  }
}

/** SDK-side reference only. The actual pending object/Job and genuine receipts stay in Main. */
class RemotePending implements PreparedOwnedProcess {
  readonly key = randomUUID();
  readonly stdin: Writable;
  readonly stdout: RemoteOutput;
  readonly stderr: RemoteOutput;
  private readonly preparation: RemoteLaunchPreparation;
  private readonly deadline = performance.now() + HOST_CUSTODY_LAUNCH_MS;
  private rootIdentity: PreparedOwnedProcess['root'] | undefined;
  private dispatched = false;
  private stageQueued = false;
  private staged = false;
  private phase: LaunchPhase = 'capture';
  private sealed = false;
  private resumed = false;
  private exit: RootExit | undefined;
  private failure = false;
  private readingState = false;
  private stateHint = false;
  private readonly exits = new Set<(exit: RootExit) => void>();
  private readonly failures = new Set<(reason: string) => void>();
  private readonly receipts = new WeakMap<TreeReceipt, string | null>();
  private readonly attempts = new Map<
    string,
    { request: StopRequest; result: Promise<TreeOutcome> }
  >();

  constructor(
    private readonly source: HostWindowsLaunch,
    private readonly profile: NativeProcessProfile,
    launcher: CapturedWindowsLauncher,
    readonly owner: ProcessOwner,
    private readonly current: () => boolean,
    private readonly preparedLauncher: PreparedHostLauncher,
    private readonly captureCurrent?: () => boolean,
    private readonly processOrigin?: RuntimeSourceProcessOrigin
  ) {
    const read = (stream: 'stdout' | 'stderr') => async () => {
      const value = await source.request('read', () => ({
        operation: 'read',
        capability: this.key,
        stream,
      }));
      return value.operation === 'read' ? value : unavailable();
    };
    this.stdout = new RemoteOutput(read('stdout'));
    this.stderr = new RemoteOutput(read('stderr'));
    this.stdin = new Writable({
      highWaterMark: 64 * 1024,
      write: (value: Buffer, _encoding, done) => {
        void this.write(value).then(
          () => done(),
          () => done(new Error('Original native input unavailable'))
        );
      },
      final: (done) => {
        void this.end().then(
          () => done(),
          () => done(new Error('Original native input unavailable'))
        );
      },
    });
    this.stdin.on('error', () => {});
    this.preparation = {
      source,
      profile,
      launcher,
      owner,
      preparedLauncher,
      processOrigin,
      key: this.key,
      deadline: this.deadline,
      process: this,
      phase: (value) => (this.phase = this.timing(this.phase, value)),
      isQueued: () => this.stageQueued,
      markQueued: () => {
        this.stageQueued = true;
      },
      isDispatched: () => this.dispatched,
      markDispatched: (value) => {
        this.dispatched = value;
      },
      isStaged: () => this.staged,
      markStaged: () => {
        this.staged = true;
      },
      readRoot: () => this.rootIdentity,
      captureRoot: (value) => {
        this.rootIdentity = value;
      },
      hasStateHint: () => this.stateHint,
      assertInput: (preparing) => this.assertInput(preparing),
      refuse: this.refuse,
      observeState: () => this.observeState(),
      failed: () => this.failed(),
    };
  }

  get root(): PreparedOwnedProcess['root'] {
    return this.rootIdentity ?? unavailable();
  }

  registrationSource(mainEpoch: string): WindowsServiceSource {
    // Pure Team-fenced intent must not call the launch guard, which may enter Runtime.
    if (
      this.sealed ||
      !this.captureCurrent?.() ||
      !this.resumed ||
      this.exit ||
      this.profile.windowsBroker?.capability !== 'service-scopes-v1'
    )
      unavailable();
    return {
      mainEpoch,
      providerCapability: this.key,
      providerGeneration: this.owner.processGeneration,
      root: { ...this.root },
    };
  }
  diagnostics(): ControlDiagnostics { return { writeCompleted: false }; } // No synchronous Main wire proof is asserted.
  abandonControl(expectedOwner: ProcessOwner): void {
    if (!sameOwner(expectedOwner, this.owner)) unavailable();
    this.sealed = true;
    throw new Error('Original Main retains physical cleanup');
  }

  private readonly timing = createWindowsRemoteLaunchTiming();
  private readonly refuse = createWindowsLaunchRefusalDiagnostic(() => ({
    capability: this.key,
    phase: this.phase,
    dispatched: this.dispatched,
    staged: this.staged,
    rootCaptured: this.rootIdentity !== undefined,
  }));
  private assertInput(
    preparing = false,
    checkSite: LaunchCheckSite = null,
    resumeChecks?: readonly [afterOwnerAt: number, builderEntryAt: number]
  ): void {
    if (this.sealed) {
      if (preparing) this.refuse('sealed', null, checkSite);
      unavailable();
    }
    let current: boolean;
    try {
      // One bracket for the whole guard, the prepared launcher's process origin check included.
      current = withCheckBracket(() => { const ok = this.current(); if (ok) this.preparedLauncher.assertProcessOrigin(this.processOrigin); return ok; });
    } catch (error) {
      if (preparing) this.refuse('current-threw', null, checkSite);
      throw error;
    }
    if (!current) {
      if (preparing) this.refuse('current-false', null, checkSite);
      unavailable();
    }
    const checkedAt = preparing ? performance.now() : undefined;
    if (checkedAt !== undefined && checkedAt >= this.deadline) {
      const resumeBudgetMs = resumeChecks
        ? [...resumeChecks, checkedAt].map((time) =>
            Math.max(-86_400_000, Math.ceil(this.deadline - time))
          )
        : undefined;
      this.refuse('launch-deadline', true, checkSite, resumeBudgetMs);
      unavailable();
    }
  }

  captureSpec(spec: ResolvedLaunchSpec): ResolvedLaunchSpec {
    return captureRemoteLaunchSpec(this.preparation, spec);
  }

  stage(spec: ResolvedLaunchSpec): Promise<void> {
    return stageRemoteLaunch(this.preparation, spec);
  }

  failed(): Preparation {
    this.refuse('preparation-failed');
    return {
      kind: 'failed',
      creation: this.dispatched ? 'uncertain' : 'known-not-created',
      reason: 'Original Main preparation unavailable',
      cleanup: this,
    };
  }

  prepare(): Promise<Preparation> {
    return prepareRemoteLaunch(this.preparation);
  }

  async resume(expectedOwner: ProcessOwner, installOwner: () => Promise<void>): Promise<void> {
    this.phase = 'resume';
    if (!sameOwner(expectedOwner, this.owner) || !this.rootIdentity || this.resumed) {
      this.refuse('preparation-failed');
      unavailable();
    }
    this.assertInput(true, 'before-owner');
    try {
      await installOwner();
    } catch (error) {
      this.refuse('preparation-failed');
      throw error;
    }
    this.assertInput(true, 'after-owner');
    const afterOwnerAt = performance.now();
    const result = await this.source.request(
      'resume',
      () => {
        this.assertInput(true, 'request-builder', [afterOwnerAt, performance.now()]);
        return { operation: 'resume', capability: this.key };
      },
      this.deadline,
      this.refuse
    );
    if (result.operation !== 'resume') {
      this.refuse('result-mismatch');
      unavailable();
    }
    this.assertInput(true, 'after-reply');
    this.resumed = true;
    this.readable('state');
  }

  private async write(bytes: Buffer): Promise<void> {
    if (!this.resumed || this.exit) unavailable();
    for (let offset = 0; offset < bytes.length; offset += HOST_CUSTODY_CHUNK_BYTES) {
      this.assertInput();
      await this.source.request('write', () => {
        this.assertInput();
        return {
          operation: 'write',
          capability: this.key,
          bytes: bytes.subarray(offset, offset + HOST_CUSTODY_CHUNK_BYTES).toString('base64'),
        };
      });
    }
    this.assertInput();
  }
  private async end(): Promise<void> {
    this.assertInput();
    if (!this.resumed) unavailable();
    await this.source.request('end', () => {
      this.assertInput();
      return { operation: 'end', capability: this.key };
    });
    this.assertInput();
  }

  observeRootExit(observer: (exit: RootExit) => void): () => void {
    this.exits.add(observer);
    if (this.exit) observer(this.exit);
    return () => {
      this.exits.delete(observer);
    };
  }
  observeTransportFailure(observer: (reason: string) => void): () => void {
    this.failures.add(observer);
    if (this.failure) observer('Original Main transport unavailable');
    return () => {
      this.failures.delete(observer);
    };
  }
  readable(stream: HostCustodyHint['stream']): void {
    if (stream !== 'state') {
      this[stream].ready();
      return;
    }
    this.stateHint = true;
    void this.observeState();
  }
  private async observeState(): Promise<void> {
    if (this.readingState || !this.rootIdentity) return;
    this.readingState = true;
    try {
      do {
        this.stateHint = false;
        const value = await this.source.request('observe', () => ({
          operation: 'observe',
          capability: this.key,
        }));
        if (value.operation !== 'observe') unavailable();
        if (value.exit && !this.exit) {
          if (value.exit.birth !== this.rootIdentity.birth) unavailable();
          this.exit = Object.freeze({ ...value.exit });
          for (const observer of this.exits) observer(this.exit);
        }
        if (value.transportFailed) unavailable();
      } while (this.stateHint);
    } catch {
      this.failure = true;
      for (const observer of this.failures) observer('Original Main transport unavailable');
    } finally {
      this.readingState = false;
    }
  }

  stop(request: StopRequest): Promise<TreeOutcome> {
    if (!sameOwner(request.expectedOwner, this.owner))
      return Promise.reject(new Error('Original owner mismatch'));
    this.sealed = true;
    const attempt = this.attempts.get(request.attemptId);
    if (attempt) {
      if (
        attempt.request.mode !== request.mode ||
        attempt.request.deadlineMs !== request.deadlineMs
      )
        return Promise.reject(new Error('Original attempt mismatch'));
      return attempt.result;
    }
    if (this.attempts.size >= 64) return Promise.reject(new Error('Original attempts exhausted'));
    const result = this.stopOriginal(request);
    this.attempts.set(request.attemptId, { request: Object.freeze({ ...request }), result });
    return result;
  }
  private async stopOriginal(request: StopRequest): Promise<TreeOutcome> {
    const unknown = (): TreeOutcome => ({
      kind: 'unknown',
      owner: this.owner,
      attemptId: request.attemptId,
      reason: 'Original Main Stop unconfirmed',
      creation: this.dispatched ? 'uncertain' : 'known-not-created',
      deadlineExpired: performance.now() >= request.deadlineMs,
    });
    if (request.mode !== 'force' || performance.now() >= request.deadlineMs) return unknown();
    if (!this.dispatched) {
      const receipt: TreeReceipt = Object.freeze({
        owner: this.owner,
        attemptId: request.attemptId,
        coverage: 'no-local-dispatch',
        rootExited: false,
        proofDigest: createHash('sha256').update(this.key).update(request.attemptId).digest('hex'),
      });
      this.receipts.set(receipt, null);
      return { kind: 'confirmed', receipt };
    }
    try {
      const value = await this.source.request(
        'stop',
        () => ({
          operation: 'stop',
          capability: this.key,
          attemptRef: request.attemptId,
          budgetMs: Math.max(
            0,
            Math.min(30000, Math.floor(request.deadlineMs - performance.now()))
          ),
        }),
        request.deadlineMs
      );
      if (
        value.operation !== 'stop' ||
        value.state !== 'confirmed' ||
        !value.receiptRef ||
        !value.receipt ||
        !sameOwner(value.receipt.owner, this.owner) ||
        value.receipt.attemptId !== request.attemptId ||
        performance.now() >= request.deadlineMs
      )
        return unknown();
      const receipt = Object.freeze({
        ...value.receipt,
        owner: Object.freeze({ ...value.receipt.owner }),
      });
      this.receipts.set(receipt, value.receiptRef);
      return { kind: 'confirmed', receipt };
    } catch {
      return unknown();
    }
  }

  async drain(deadlineMs: number): Promise<TargetDrain> {
    if (!this.dispatched) return { kind: 'complete' };
    const value = await this.source.request(
      'drain',
      (admittedDeadline) => ({
        operation: 'drain',
        capability: this.key,
        // Incomplete output still needs an ACK before the original Host deadline. Leave
        // room for that reply after queueing and the client's own timeout clamp.
        budgetMs: Math.max(
          0,
          Math.min(3000, Math.floor(admittedDeadline - performance.now()) - DRAIN_REPLY_RESERVE_MS)
        ),
      }),
      deadlineMs
    );
    return value.operation === 'drain' ? { kind: value.state } : unavailable();
  }
  async release(receipt: TreeReceipt, coverage: Coverage): Promise<void> {
    if (
      !this.receipts.has(receipt) ||
      !sameOwner(receipt.owner, this.owner) ||
      coverage !== 'job-membership'
    )
      unavailable();
    const reference = this.receipts.get(receipt);
    if (reference) {
      const value = await this.source.request('release', () => ({
        operation: 'release',
        capability: this.key,
        receiptRef: reference,
      }));
      if (value.operation !== 'release' || value.state !== 'released') unavailable();
    }
    this.source.retire(this);
  }
}
