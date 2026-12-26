import { Readable } from 'node:stream';
import { encodeLaunch } from './codec.js';
import { matchesCapturedWindowsLauncher } from './capturedWindowsLauncher.js';
import { HOST_CUSTODY_CHUNK_BYTES } from './retainedServiceContracts.js';
export { createWindowsRemoteLaunchTiming } from './HostWindowsLaunchDiagnostic.js';
import type { NativeProcessProfile } from '../composition/nativeProcessProfile.js';
import type { RuntimeSourceProcessOrigin } from '../composition/runtimeSourceProcessOrigin.js';
import type { CapturedWindowsLauncher } from './capturedWindowsLauncher.js';
import type { HostWindowsLaunch, PreparedHostLauncher } from './HostWindowsLaunch.js';
import type { HostCustodyResult } from './retainedServiceContracts.js';
import type {
  Preparation,
  PreparedOwnedProcess,
  ProcessOwner,
  ResolvedLaunchSpec,
} from './contract.js';
import { createHash, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';

import {
  hostServiceCallSchema,
  serviceSource,
  windowsServiceCaptureSchema,
  windowsServiceIntentSchema,
} from './retainedServiceContracts.js';

import type { HostCustodyClient } from './hostCustody.js';
import type { PendingOwnedProcess } from './contract.js';
import type { RegistrarBinding } from '../process/registeredProcessContracts.js';
import type {
  HostServiceCall,
  WindowsRegisteredProcessPort,
  WindowsServiceCapture,
  WindowsServiceIntent,
  WindowsServiceOutcome,
  WindowsServiceSource,
} from './retainedServiceContracts.js';

interface LocalIntent {
  admit(): void;
  initial?: Promise<WindowsServiceOutcome>;
  deadline?: number;
  refused?: WindowsServiceOutcome;
}
const unknown: WindowsServiceOutcome = Object.freeze({ state: 'unknown' });
function unavailable(): never {
  throw new Error('Original retained process unavailable');
}
function frozenOutcome(value: WindowsServiceOutcome): WindowsServiceOutcome {
  const outcome = structuredClone(value);
  if ('capture' in outcome) {
    Object.freeze(outcome.capture.root);
    Object.freeze(outcome.capture.target);
    Object.freeze(outcome.capture.registrar);
    Object.freeze(outcome.capture);
  }
  return Object.freeze(outcome);
}
function frozenIntent(value: unknown): WindowsServiceIntent {
  const intent = windowsServiceIntentSchema.parse(value);
  Object.freeze(intent.root);
  if (intent.command.operation === 'capture') Object.freeze(intent.command.registrar);
  else {
    const capture = intent.command.capture;
    Object.freeze(capture.root);
    Object.freeze(capture.target);
    Object.freeze(capture.registrar);
    Object.freeze(capture);
  }
  Object.freeze(intent.command);
  return Object.freeze(intent);
}

/** Original Host intent references only. Main alone retains native pending objects and scope facts. */
export class HostWindowsServices implements WindowsRegisteredProcessPort {
  private readonly originals = new WeakMap<WindowsServiceIntent, LocalIntent>();

  constructor(
    private readonly options: {
      client(): HostCustodyClient;
      captureSource(original: PendingOwnedProcess): WindowsServiceSource;
    }
  ) {}

  private currentMain(source: WindowsServiceSource): void {
    if (this.options.client().originalBinding().mainEpoch !== source.mainEpoch) unavailable();
  }

  prepareCapture(
    original: PendingOwnedProcess,
    pid: number,
    registrar: RegistrarBinding
  ): WindowsServiceIntent {
    const source = this.options.captureSource(original);
    this.currentMain(source);
    const intent = frozenIntent({
      ...serviceSource(source),
      operationRef: randomUUID(),
      command: { operation: 'capture', pid, registrar },
    });
    this.originals.set(intent, {
      admit: () => {
        this.currentMain(intent);
        if (!isDeepStrictEqual(this.options.captureSource(original), serviceSource(intent)))
          unavailable();
      },
    });
    return intent;
  }

  prepareControl(value: WindowsServiceCapture, operation: 'stop' | 'settle'): WindowsServiceIntent {
    const capture = windowsServiceCaptureSchema.parse(value);
    this.currentMain(capture);
    const intent = frozenIntent({
      ...serviceSource(capture),
      operationRef: randomUUID(),
      command: { operation, capture },
    });
    this.originals.set(intent, { admit: () => this.currentMain(intent) });
    return intent;
  }

  run(intent: WindowsServiceIntent, deadline: number): Promise<WindowsServiceOutcome> {
    // A serialized or successor-Host intent may only be looked up, never dispatched anew.
    const original = this.originals.get(intent);
    if (!original) return Promise.resolve(unknown);
    if (original.initial) {
      if (original.deadline !== deadline) unavailable();
      return original.initial;
    }
    original.deadline = deadline;
    original.initial = this.request(
      () => {
        original.admit();
        return hostServiceCallSchema.parse({
          operation: `service-${intent.command.operation}`,
          capability: intent.providerCapability,
          intent,
          budgetMs: Math.max(0, Math.min(30000, Math.floor(deadline - performance.now()))),
        });
      },
      `service-${intent.command.operation}`,
      deadline,
      true
    ).then((result) => {
      const outcome = frozenOutcome(result);
      if (outcome.state === 'not-dispatched') original.refused = outcome;
      return outcome;
    });
    return original.initial;
  }

  lookup(value: WindowsServiceIntent, deadline: number): Promise<WindowsServiceOutcome> {
    const original = this.originals.get(value);
    if (original && !original.initial)
      return Promise.resolve({ state: 'not-dispatched', reason: 'admission' });
    if (original?.refused) return Promise.resolve(structuredClone(original.refused));
    const intent = windowsServiceIntentSchema.parse(value);
    return this.request(
      () => {
        this.currentMain(intent);
        return { operation: 'service-lookup', capability: intent.providerCapability, intent };
      },
      'service-lookup',
      deadline
    );
  }

  query(value: WindowsServiceCapture, deadline: number): Promise<WindowsServiceOutcome> {
    const capture = windowsServiceCaptureSchema.parse(value);
    return this.request(
      () => {
        this.currentMain(capture);
        return {
          operation: 'service-query',
          capability: capture.providerCapability,
          capture,
          budgetMs: Math.max(0, Math.min(30000, Math.floor(deadline - performance.now()))),
        };
      },
      'service-query',
      deadline
    );
  }

  private async request(
    build: () => HostServiceCall,
    operation: HostServiceCall['operation'],
    deadline: number,
    firstEffect = false
  ): Promise<WindowsServiceOutcome> {
    if (!Number.isFinite(deadline) || deadline <= performance.now())
      return firstEffect ? { state: 'not-dispatched', reason: 'deadline' } : unknown;
    try {
      const reply = await this.options.client().requestWhenReady(operation, build, deadline);
      if (reply.status === 'refused')
        return firstEffect ? { state: 'not-dispatched', reason: 'admission' } : unknown;
      if (
        reply.status !== 'completed' ||
        reply.value.operation !== operation ||
        !('outcome' in reply.value)
      )
        return unknown;
      return structuredClone(reply.value.outcome);
    } catch {
      return unknown;
    }
  }
}

export type LaunchPhase =
  | 'capture'
  | 'staging'
  | 'allocate'
  | 'launch-chunk'
  | 'launch-commit'
  | 'post-commit'
  | 'prepare'
  | 'post-prepare'
  | 'resume';
export type LaunchRefusal =
  | 'sealed'
  | 'current-false'
  | 'current-threw'
  | 'launch-deadline'
  | 'refused'
  | 'unknown'
  | 'result-mismatch'
  | 'preparation-failed';
export type LaunchCheckSite =
  | 'before-owner'
  | 'after-owner'
  | 'request-builder'
  | 'after-reply'
  | null;

export interface RemoteLaunchPreparation {
  readonly source: Pick<HostWindowsLaunch, 'request'>;
  readonly profile: NativeProcessProfile;
  readonly launcher: CapturedWindowsLauncher;
  readonly owner: ProcessOwner;
  readonly preparedLauncher: PreparedHostLauncher;
  readonly processOrigin: RuntimeSourceProcessOrigin | undefined;
  readonly key: string;
  readonly deadline: number;
  readonly process: PreparedOwnedProcess;
  phase(value: LaunchPhase): void;
  isQueued(): boolean;
  markQueued(): void;
  isDispatched(): boolean;
  markDispatched(value: boolean): void;
  isStaged(): boolean;
  markStaged(): void;
  readRoot(): PreparedOwnedProcess['root'] | undefined;
  captureRoot(value: PreparedOwnedProcess['root']): void;
  hasStateHint(): boolean;
  assertInput(preparing: boolean): void;
  refuse(reason: LaunchRefusal, deadlineExpired?: true | null, checkSite?: LaunchCheckSite): void;
  observeState(): Promise<void>;
  failed(): Preparation;
}
function remoteUnavailable(): never {
  throw new Error('Original Main custody unavailable');
}

export function windowsBrokerReference(
  broker: NonNullable<NativeProcessProfile['windowsBroker']>
): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        path: broker.path,
        sha256: broker.sha256,
        arch: broker.arch,
        protocol: broker.protocol,
        ...(broker.capability === undefined ? {} : { capability: broker.capability }),
      })
    )
    .digest('hex');
}
export class RemoteOutput extends Readable {
  private waiting = false;
  private demand = false;
  private hinted = false;

  constructor(
    private readonly pull: () => Promise<Extract<HostCustodyResult, { operation: 'read' }>>
  ) {
    super({ highWaterMark: 64 * 1024 });
    this.on('error', () => {});
  }
  override _read(): void {
    this.demand = true;
    void this.pump();
  }
  ready(): void {
    this.hinted = true;
    void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.waiting || !this.demand || this.destroyed || this.readableEnded) return;
    this.waiting = true;
    try {
      do {
        this.hinted = false;
        const result = await this.pull();
        if (this.destroyed) return;
        if (result.state === 'eof') {
          this.demand = false;
          this.push(null);
          return;
        }
        if (result.state === 'empty') return;
        this.demand = this.push(Buffer.from(result.bytes, 'base64'));
        if (!result.more && !this.hinted) return;
      } while (this.demand);
    } catch {
      this.destroy(new Error('Original native output unavailable'));
    } finally {
      this.waiting = false;
      if (this.hinted && this.demand && !this.destroyed) void this.pump();
    }
  }
}

export function captureRemoteLaunchSpec(
  pending: RemoteLaunchPreparation,
  spec: ResolvedLaunchSpec
): ResolvedLaunchSpec {
  pending.phase('capture');
  pending.assertInput(true);
  if (pending.isQueued() || !matchesCapturedWindowsLauncher(pending.launcher, spec)) {
    pending.refuse('preparation-failed');
    remoteUnavailable();
  }
  pending.markQueued();
  return Object.freeze({ ...spec, environment: Object.freeze([...spec.environment]) });
}

export async function stageRemoteLaunch(
  pending: RemoteLaunchPreparation,
  spec: ResolvedLaunchSpec
): Promise<void> {
  pending.phase('staging');
  // The allocate frame's own full check below runs before anything is built or sent; until then
  // this step only reads flags and encodes the captured spec, so no earlier check is repeated.
  if (pending.isDispatched()) {
    pending.refuse('preparation-failed');
    remoteUnavailable();
  }
  const bytes = encodeLaunch(spec);
  const launchSha256 = createHash('sha256').update(bytes).digest('hex');
  pending.phase('allocate');
  await pending.source.request(
    'allocate',
    () => {
      // beforeSend runs the full check synchronously after this pure builder, before the send.
      return {
        operation: 'allocate',
        capability: pending.key,
        owner: pending.owner,
        brokerRef: windowsBrokerReference(pending.profile.windowsBroker!),
        executableSha256: pending.launcher.executable.sha256,
        launcher: pending.preparedLauncher.launcher,
        ...(pending.processOrigin
          ? { runtimeSourceOrigin: structuredClone(pending.processOrigin) }
          : {}),
        launchSha256,
        launchBytes: bytes.length,
        budgetMs: Math.max(0, Math.floor(pending.deadline - performance.now())),
      };
    },
    pending.deadline,
    pending.refuse,
    {
      beforeSend: () => {
        pending.assertInput(true);
        pending.markDispatched(true); // Complete frame admission precedes a potentially effective send.
      },
      notSent: () => {
        pending.markDispatched(false);
      },
    }
  );
  for (let offset = 0; offset < bytes.length; offset += HOST_CUSTODY_CHUNK_BYTES) {
    pending.phase('launch-chunk');
    // The chunk builder's full check precedes its send (synchronously, or after the queue).
    const chunk = bytes.subarray(offset, offset + HOST_CUSTODY_CHUNK_BYTES);
    const result = await pending.source.request(
      'launch-chunk',
      () => {
        pending.assertInput(true);
        return {
          operation: 'launch-chunk',
          capability: pending.key,
          offset,
          bytes: chunk.toString('base64'),
        };
      },
      pending.deadline,
      pending.refuse
    );
    if (result.operation !== 'launch-chunk' || result.offset !== offset + chunk.length) {
      pending.refuse('result-mismatch');
      remoteUnavailable();
    }
  }
  pending.phase('launch-commit');
  // The commit builder's full check is the closing check before the irreversible commit.
  await pending.source.request(
    'launch-commit',
    () => {
      pending.assertInput(true);
      return { operation: 'launch-commit', capability: pending.key };
    },
    pending.deadline,
    pending.refuse
  );
  pending.phase('post-commit');
  pending.assertInput(true);
  pending.markStaged();
}

export async function prepareRemoteLaunch(pending: RemoteLaunchPreparation): Promise<Preparation> {
  pending.phase('prepare');
  try {
    // The prepare builder's full check precedes its send; this step only reads flags.
    if (!pending.isStaged() || pending.readRoot()) remoteUnavailable();
    const prepared = await pending.source.request(
      'prepare',
      () => {
        pending.assertInput(true);
        return { operation: 'prepare', capability: pending.key };
      },
      pending.deadline,
      pending.refuse
    );
    if (prepared.operation !== 'prepare') {
      pending.refuse('result-mismatch');
      remoteUnavailable();
    }
    pending.captureRoot(Object.freeze({ ...prepared.root }));
    if (pending.hasStateHint()) void pending.observeState();
    pending.phase('post-prepare');
    pending.assertInput(true);
    return { kind: 'prepared', process: pending.process };
  } catch {
    return pending.failed();
  }
}
