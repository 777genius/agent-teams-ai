import { createWindowsAllocationTiming } from './RetainedWindowsAllocation.js';
import type {
  Selection,
  Attachment,
  Allocation,
  LauncherMaterial,
  WindowsAllocationPhase,
  WindowsQualificationObservation,
} from './RetainedWindowsAllocation.js';
import { createHash, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';
import { deriveHostLauncherIdentity } from './readCapturedProfile.js';

import { decodeLaunch } from './codec.js';
import { createWindowsOwnedLaunchPort } from './windowsBroker.js';
import {
  HOST_CUSTODY_CHUNK_BYTES,
  HOST_CUSTODY_MAX_ALLOCATIONS,
  hostCustodyCleanup,
  hostLauncherPairSchema,
} from './hostCustody.js';
import { RetainedWindowsServices } from './RetainedWindowsServices.js';
import { isHostServiceCall } from './retainedServiceContracts.js';

import type { Readable } from 'node:stream';
import type {
  HostLauncherSourceSelection,
  RuntimeSourceProcessOrigin,
} from '../composition/runtimeSourceProcessOrigin.js';
import type {
  CapturedHostFingerprintIdentity,
  HostFingerprintIdentity,
} from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { OwnedLaunchPort, ResolvedLaunchSpec } from './contract.js';
import type {
  HostCustodyCall,
  HostCustodyHint,
  HostCustodyOwner,
  HostCustodyPort,
  HostCustodyResult,
  HostCustodyRequestContext,
  HostCustodySettlement,
  HostLauncherPair,
  HostLauncherSelectionPreparation,
} from './hostCustody.js';

// RetainedWindowsCustody.ts retains Main's original native process allocations
// across replaceable Host attachments. A Host receives capabilities rather than
// owning broker handles, launcher authority or physical cleanup. Allocation
// verifies the settled launcher, original source and prepared selection before
// creating any native port, so changed authority cannot enter staging.
//
// Main keeps admitted allocations and settlement callbacks until their physical
// outcome is known. Input sealing prevents new work without discarding original
// cleanup capabilities. Optional timing checkpoints report only completed guards
// and bounded elapsed durations; failures in the diagnostic sink cannot replace
// an authority refusal, authorize launch or alter native cleanup ownership.

function unavailable(): never {
  throw new Error('Original native custody unavailable');
}

/** Physical owner belongs to Main. A replaceable Host owns neither the broker nor its handles. */
export class RetainedWindowsCustody implements HostCustodyOwner {
  readonly mainEpoch = randomUUID();
  private readonly allocations = new Map<string, Allocation>();
  private attachment: Attachment | undefined;
  private staging: Allocation | undefined;
  private shuttingDown = false;
  private closing: Promise<boolean> | undefined;
  private pumping = false;
  private launcherMaterial: LauncherMaterial | undefined;
  private launcherLost = false;
  private materialDeadline: number | undefined;
  private readonly originalLauncherSource: unknown;

  constructor(
    private readonly options: {
      observeAllocation?(phase: WindowsAllocationPhase, elapsedMs: number): void;
      observeQualification?(...value: WindowsQualificationObservation): void;
      profileId: string;
      originalLauncherSource: unknown;
      fingerprintOwner: Readonly<Pick<HostFingerprintIdentity, 'ownerId' | 'profileId'>>;
      readFingerprintIdentity(): CapturedHostFingerprintIdentity;
      assertOriginal(): void;
      prepareLauncherSelection?(
        selection: HostLauncherSourceSelection,
        identity: CapturedHostFingerprintIdentity,
        context: HostCustodyRequestContext
      ): HostLauncherSelectionPreparation;
      assertPreparedSelection?(
        origin: RuntimeSourceProcessOrigin,
        identity: CapturedHostFingerprintIdentity
      ): void;
      sealPreparations?(): void;
      settlePreparations?(): Promise<HostCustodySettlement>;
      /** Captured before Host start; no renderer or caller-provided executable selection. */
      selectBroker(reference: string): Selection;
      /** Fresh selected source/broker/executable admission, before prepare and resume. */
      verifyLaunch(
        spec: ResolvedLaunchSpec,
        executableSha256: string,
        broker: Selection,
        admission: {
          capability: string;
          phase: 'prepare' | 'resume' | 'service';
          runtimeSourceOrigin?: RuntimeSourceProcessOrigin | undefined;
        }
      ): Promise<void>;
      /** Existing launch primitive dependency; production composition leaves this absent. */
      createPort?(selection: Selection): OwnedLaunchPort;
    }
  ) {
    this.originalLauncherSource = structuredClone(options.originalLauncherSource);
  }

  attach(context: Parameters<HostCustodyOwner['attach']>[0]): HostCustodyPort {
    if (
      this.shuttingDown ||
      context.signal.aborted ||
      context.profileId !== this.options.profileId ||
      context.binding.mainEpoch !== this.mainEpoch ||
      !isDeepStrictEqual(context.originalLauncherSource, this.originalLauncherSource) ||
      (this.attachment && (!this.attachment.signal.aborted || !this.attachment.exited))
    )
      unavailable();
    this.assertLauncherOriginal();
    const attached: Attachment = {
      binding: Object.freeze({ ...context.binding }),
      signal: context.signal,
      exited: false,
      inputSealed: false,
    };
    this.attachment = attached;
    void context.hostExited.then(() => {
      attached.exited = true;
    });
    context.signal.addEventListener(
      'abort',
      () => {
        attached.inputSealed = true;
        delete attached.observer;
        if (this.staging?.attachment === attached) this.dropStaging(this.staging);
        // No physical close/Stop here. The same Main retains every pending outcome and handle.
      },
      { once: true }
    );
    return {
      handle: (call, admission) => this.handle(attached, call, admission),
      onReadable: (observer) => {
        this.assertAttached(attached);
        if (attached.observer) unavailable();
        attached.observer = observer;
        for (const allocation of this.allocations.values()) this.markCurrent(allocation);
        this.pump();
        return () => {
          if (attached.observer === observer) delete attached.observer;
        };
      },
      resumeReadable: () => {
        if (this.attachment === attached) this.pump();
      },
      sealInput: () => {
        attached.inputSealed = true;
      },
    };
  }

  private assertAttached(attached: Attachment): void {
    if (this.attachment !== attached || attached.signal.aborted) unavailable();
  }

  private input(attached: Attachment, allocation?: Allocation): void {
    this.assertAttached(attached);
    if (
      attached.inputSealed ||
      this.shuttingDown ||
      (allocation &&
        (allocation.attachment !== attached ||
          allocation.released ||
          allocation.inputSealed ||
          (!allocation.running && performance.now() >= allocation.deadline)))
    )
      unavailable();
    if (allocation)
      this.assertLauncher(allocation.call.launcher, allocation.call.runtimeSourceOrigin);
  }

  /** assertLauncherOriginal refuses lost custody before source and fingerprint checks.
   * Optional observations report completed guards only and never replace their verdicts.
   */
  private assertLauncherOriginal(
    identity?: CapturedHostFingerprintIdentity,
    observe?: (phase: WindowsAllocationPhase) => void
  ): void {
    if (this.launcherLost) unavailable();
    try {
      const result: unknown = this.options.assertOriginal();
      if (result !== undefined) {
        void Promise.resolve(result).catch(() => {});
        unavailable();
      }
      observe?.('launcher-owner-returned');
      if (!isDeepStrictEqual(this.options.originalLauncherSource, this.originalLauncherSource))
        unavailable();
      observe?.('launcher-source-returned');
      identity?.assertCurrent();
      observe?.('launcher-identity-returned');
    } catch {
      this.launcherLost = true;
      unavailable();
    }
  }

  private material(identity: CapturedHostFingerprintIdentity): LauncherMaterial {
    this.assertLauncherOriginal(identity);
    const previous = this.launcherMaterial;
    if (previous) {
      this.assertLauncherOriginal(previous.identity);
      if (previous.identity.value !== identity.value) unavailable();
      if (!previous.settled || previous.value) return previous;
    }
    const result = Promise.resolve()
      .then(() =>
        deriveHostLauncherIdentity(this.originalLauncherSource, identity, () =>
          this.assertLauncherOriginal(identity)
        )
      )
      .then((value) => {
        this.assertLauncherOriginal(identity);
        if (this.launcherMaterial !== cell) unavailable();
        cell.value = value;
        return value;
      });
    const settlement = result
      .then(
        () => {},
        () => {}
      )
      .finally(() => {
        cell.settled = true;
      });
    const cell: LauncherMaterial = { identity, result, settlement, settled: false };
    this.launcherMaterial = cell; // Retain the actual callback before its first asynchronous turn.
    return cell;
  }

  /** assertLauncher verifies settled material and the selected original source.
   * Allocation checkpoints contain only closed phase labels; failed guards retain
   * their original refusal and cannot authorize native staging or process input.
   */
  private assertLauncher(
    raw: HostLauncherPair,
    origin?: RuntimeSourceProcessOrigin,
    observe?: (phase: WindowsAllocationPhase) => void
  ): void {
    const pair = hostLauncherPairSchema.parse(raw),
      cell = this.launcherMaterial;
    observe?.('launcher-pair-returned');
    if (!cell?.settled || !cell.value || !isDeepStrictEqual(pair, cell.value)) unavailable();
    observe?.('launcher-material-returned');
    this.assertLauncherOriginal(cell.identity, observe);
    if (origin) {
      const assert = this.options.assertPreparedSelection ?? unavailable();
      const result: unknown = assert(origin, cell.identity);
      if (result !== undefined) {
        void Promise.resolve(result).catch(() => {});
        unavailable();
      }
    }
    observe?.('launcher-selection-returned');
    this.assertLauncherOriginal(cell.identity);
    observe?.('launcher-final-returned');
  }

  private async qualify(
    attached: Attachment,
    call: Extract<HostCustodyCall, { operation: 'qualify-launcher' }>,
    context?: HostCustodyRequestContext
  ): Promise<HostCustodyResult> {
    let material: LauncherMaterial | undefined,
      selected: HostLauncherSelectionPreparation | undefined;
    let prepared = false;
    const startedAt = performance.now();
    let stage = 'admission',
      failure: unknown;
    const current = () => {
      this.input(attached);
      if (!context || !Number.isFinite(context.deadline) || performance.now() >= context.deadline)
        unavailable();
      const result: unknown = context.assertCurrent();
      if (result !== undefined) {
        void Promise.resolve(result).catch(() => {});
        unavailable();
      }
    };
    try {
      current();
      stage = 'header';
      if (
        call.header.ownerId !== this.options.fingerprintOwner.ownerId ||
        call.header.profileId !== this.options.fingerprintOwner.profileId ||
        (call.selection && !this.options.prepareLauncherSelection)
      )
        unavailable();
      const identity = this.options.readFingerprintIdentity();
      // A foreign request cannot poison the actual reader or a valid shared material cell.
      if (!isDeepStrictEqual(call.header, identity.value)) unavailable();
      this.assertLauncherOriginal(identity);
      current();
      stage = 'material';
      material = this.material(identity);
      stage = 'selection';
      if (call.selection)
        selected = this.options.prepareLauncherSelection!(call.selection, identity, context!);
      const results = await Promise.allSettled([
        material.result,
        ...(selected ? [selected.result] : []),
      ]);
      prepared = results.every((result) => result.status === 'fulfilled');
      stage = 'settled:' + results.map((result) => result.status).join(',');
      for (const result of results) if (result.status === 'rejected') failure ??= result.reason;
    } catch (error) {
      failure = error; // A closed unavailable result is emitted only after admitted work settles.
    }
    if (material) await material.settlement;
    if (selected) {
      const settled = await selected.settlement.catch(() => ({ confirmed: false }));
      if (!settled.confirmed) unavailable();
    }
    if (prepared && material?.value) {
      try {
        stage = 'final';
        current();
        this.assertLauncher(material.value);
        const result: unknown = selected?.assertCurrent();
        if (result !== undefined) {
          void Promise.resolve(result).catch(() => {});
          unavailable();
        }
        current();
        return {
          operation: call.operation,
          outcome: { state: 'prepared', launcher: material.value },
        };
      } catch (error) {
        failure = error; // Retirement denies adoption without disguising actual callback settlement.
      }
    }
    this.options.observeQualification?.(stage, startedAt, context?.deadline, failure);
    return { operation: call.operation, outcome: { state: 'unavailable' } };
  }

  private allocation(key: string): Allocation {
    const allocation = this.allocations.get(key);
    return allocation ?? unavailable();
  }

  private dropStaging(allocation: Allocation): void {
    delete allocation.bytes;
    if (this.staging === allocation) this.staging = undefined;
  }

  private mark(allocation: Allocation, stream: HostCustodyHint['stream']): void {
    if (allocation.released) return;
    allocation.dirty.add(stream);
    this.pump();
  }

  private markCurrent(allocation: Allocation): void {
    for (const stream of ['stdout', 'stderr'] as const) {
      const source = allocation.prepared?.[stream];
      if (source && (source.readableLength || source.readableEnded)) allocation.dirty.add(stream);
    }
    if (allocation.exit || allocation.transportFailed) allocation.dirty.add('state');
  }

  private pump(): void {
    const attached = this.attachment;
    if (this.pumping || !attached?.observer || attached.signal.aborted) return;
    this.pumping = true;
    try {
      for (const stream of ['state', 'stdout', 'stderr'] as const) {
        for (const allocation of this.allocations.values()) {
          // A successor can inspect/stop original scopes, but does not receive an orphaned SDK stream.
          if (
            allocation.attachment !== attached ||
            allocation.released ||
            !allocation.dirty.has(stream)
          )
            continue;
          if (!attached.observer({ capability: allocation.call.capability, stream })) return;
          allocation.dirty.delete(stream);
        }
      }
    } finally {
      this.pumping = false;
    }
  }

  private commit(allocation: Allocation): void {
    this.input(allocation.attachment, allocation);
    const bytes = allocation.bytes;
    if (
      !bytes ||
      allocation.loaded !== bytes.length ||
      createHash('sha256').update(bytes).digest('hex') !== allocation.call.launchSha256
    )
      unavailable();
    allocation.spec = decodeLaunch(bytes);
    this.dropStaging(allocation);
  }

  private async prepare(allocation: Allocation): Promise<void> {
    this.input(allocation.attachment, allocation);
    const spec = allocation.spec ?? unavailable();
    await this.options.verifyLaunch(spec, allocation.call.executableSha256, allocation.selection, {
      capability: allocation.call.capability,
      phase: 'prepare',
      runtimeSourceOrigin: allocation.call.runtimeSourceOrigin,
    });
    this.input(allocation.attachment, allocation);
    const result = await allocation.port.prepare(allocation.pending, spec);
    if (result.kind !== 'prepared') unavailable();
    allocation.prepared = result.process;
    if (allocation.selection.capability === 'service-scopes-v1') {
      if (!result.process.services) unavailable();
      allocation.services = new RetainedWindowsServices({
        source: {
          mainEpoch: this.mainEpoch,
          providerCapability: allocation.call.capability,
          providerGeneration: allocation.pending.owner.processGeneration,
          root: result.process.root,
        },
        owner: allocation.pending.owner,
        port: result.process.services,
        wholeProof: () =>
          allocation.wholeJobReceipt && allocation.prepared
            ? {
                mainEpoch: this.mainEpoch,
                capability: allocation.call.capability,
                generation: allocation.pending.owner.processGeneration,
                root: allocation.prepared.root,
                receipt: allocation.wholeJobReceipt,
                released: allocation.released,
              }
            : undefined,
      });
    }
    allocation.subscriptions.push(
      result.process.observeRootExit((exit) => {
        allocation.exit = Object.freeze({ ...exit });
        this.mark(allocation, 'state');
      }),
      result.process.observeTransportFailure(() => {
        allocation.transportFailed = true;
        this.mark(allocation, 'state');
      })
    );
    for (const stream of ['stdout', 'stderr'] as const) {
      const source = result.process[stream];
      const readable = () => this.mark(allocation, stream);
      const failed = () => {
        allocation.transportFailed = true;
        this.mark(allocation, 'state');
      };
      source.on('readable', readable).on('end', readable).on('error', failed);
      allocation.subscriptions.push(() => {
        source.off('readable', readable).off('end', readable).off('error', failed);
      });
    }
    this.markCurrent(allocation);
    this.pump();
    // A late preparation is still retained for Main cleanup, never admitted to resume/input.
    this.input(allocation.attachment, allocation);
  }

  private async handle(
    attached: Attachment,
    call: HostCustodyCall,
    context?: HostCustodyRequestContext
  ): Promise<HostCustodyResult> {
    if (call.operation === 'qualify-launcher') return this.qualify(attached, call, context);
    const observe =
      call.operation === 'allocate'
        ? createWindowsAllocationTiming(this.options.observeAllocation)
        : undefined;
    observe?.('entered');
    this.assertAttached(attached);
    observe?.('attachment-returned');
    if (!hostCustodyCleanup(call)) this.input(attached);
    observe?.('admission-returned');
    if (call.operation === 'allocate') {
      observe?.('launcher-started');
      this.assertLauncher(call.launcher, call.runtimeSourceOrigin, observe);
      observe?.('launcher-returned');
      this.trimReleased();
      if (
        !call.budgetMs ||
        this.staging ||
        this.allocations.has(call.capability) ||
        [...this.allocations.values()].filter((value) => !value.released).length >= 256 ||
        this.allocations.size >= HOST_CUSTODY_MAX_ALLOCATIONS
      )
        unavailable();
      const selection = Object.freeze({ ...this.options.selectBroker(call.brokerRef) });
      observe?.('broker-returned');
      const port =
        this.options.createPort?.(selection) ??
        createWindowsOwnedLaunchPort(
          selection.path,
          'job-membership',
          undefined,
          selection.capability ?? 'whole-job-v1'
        );
      observe?.('port-returned');
      const pending = port.allocate(Object.freeze({ ...call.owner }));
      observe?.('pending-returned');
      const allocation: Allocation = {
        call: structuredClone(call),
        attachment: attached,
        selection,
        port,
        pending,
        deadline: performance.now() + call.budgetMs,
        loaded: 0,
        running: false,
        inputSealed: false,
        transportFailed: false,
        released: false,
        timer: setTimeout(() => this.dropStaging(allocation), call.budgetMs),
        dirty: new Set(),
        subscriptions: [],
        stops: new Map(),
        receipts: new Map(),
      };
      this.allocations.set(call.capability, allocation); // Original pending retained before any async native work.
      allocation.bytes = Buffer.alloc(call.launchBytes);
      this.staging = allocation;
      observe?.('retained');
      return { operation: call.operation, state: 'allocated' };
    }
    const allocation = this.allocation(call.capability);
    if (!hostCustodyCleanup(call)) this.input(attached, allocation);
    if (isHostServiceCall(call)) {
      const services = allocation.services ?? unavailable();
      return services.handle(call, async () => {
        const current = () => {
          this.input(attached, allocation);
          if (
            !allocation.running ||
            allocation.exit ||
            allocation.transportFailed ||
            !allocation.spec
          )
            unavailable();
        };
        current();
        await this.options.verifyLaunch(
          allocation.spec!,
          allocation.call.executableSha256,
          allocation.selection,
          {
            capability: allocation.call.capability,
            phase: 'service',
            runtimeSourceOrigin: allocation.call.runtimeSourceOrigin,
          }
        );
        current();
      });
    }
    switch (call.operation) {
      case 'launch-chunk': {
        const bytes = Buffer.from(call.bytes, 'base64');
        if (
          this.staging !== allocation ||
          !allocation.bytes ||
          !bytes.length ||
          call.offset !== allocation.loaded ||
          allocation.loaded + bytes.length > allocation.bytes.length
        )
          unavailable();
        bytes.copy(allocation.bytes, allocation.loaded);
        allocation.loaded += bytes.length;
        return { operation: call.operation, offset: allocation.loaded };
      }
      case 'prepare':
        allocation.preparation ??= this.prepare(allocation);
        await allocation.preparation;
        this.input(attached, allocation);
        return { operation: call.operation, root: { ...allocation.prepared!.root } };
      case 'launch-commit':
        this.commit(allocation);
        return { operation: call.operation, state: 'committed' };
      case 'resume':
        if (!allocation.prepared || !allocation.spec) unavailable();
        allocation.resumption ??= allocation.prepared
          .resume(allocation.pending.owner, async () => {
            this.input(attached, allocation);
            await this.options.verifyLaunch(
              allocation.spec!,
              allocation.call.executableSha256,
              allocation.selection,
              {
                capability: allocation.call.capability,
                phase: 'resume',
                runtimeSourceOrigin: allocation.call.runtimeSourceOrigin,
              }
            );
            this.input(attached, allocation);
          })
          .then(() => {
            this.input(attached, allocation);
            allocation.running = true;
            clearTimeout(allocation.timer);
          });
        await allocation.resumption;
        this.input(attached, allocation);
        return { operation: call.operation, state: 'running' };
      case 'read': {
        if (allocation.attachment !== attached) unavailable();
        const source = allocation.prepared?.[call.stream];
        if (!source) unavailable();
        return this.read(source);
      }
      case 'write':
      case 'end': {
        if (!allocation.running || !allocation.prepared || allocation.exit) unavailable();
        // The launch deadline bounds preparation only, not the subsequent lifetime of an admitted SDK.
        const stdin = allocation.prepared.stdin;
        await new Promise<void>((resolve, reject) => {
          const completed = (error?: Error | null) => (error ? reject(error) : resolve());
          if (call.operation === 'write') stdin.write(Buffer.from(call.bytes, 'base64'), completed);
          else stdin.end(completed);
        });
        this.assertAttached(attached);
        return { operation: call.operation, state: 'completed' };
      }
      case 'observe':
        return {
          operation: call.operation,
          root: allocation.exit
            ? 'exited'
            : allocation.running && !allocation.transportFailed
              ? 'running'
              : 'unknown',
          ...(allocation.exit ? { exit: allocation.exit } : {}),
          transportFailed: allocation.transportFailed,
        };
      case 'stop': {
        allocation.inputSealed = true;
        this.dropStaging(allocation);
        let retained = allocation.stops.get(call.attemptRef);
        if (!retained) {
          if (allocation.stops.size >= 64) unavailable();
          retained = {
            outcome: allocation.pending.stop({
              expectedOwner: allocation.pending.owner,
              attemptId: call.attemptRef,
              mode: 'force',
              deadlineMs: performance.now() + call.budgetMs,
            }),
          };
          allocation.stops.set(call.attemptRef, retained);
        }
        const outcome = await retained.outcome;
        if (outcome.kind !== 'confirmed') return { operation: call.operation, state: 'unknown' };
        if (outcome.receipt.coverage === 'job-membership')
          allocation.wholeJobReceipt = outcome.receipt;
        if (!retained.receiptRef) {
          retained.receiptRef = randomUUID();
          allocation.receipts.set(retained.receiptRef, outcome.receipt);
        }
        return {
          operation: call.operation,
          state: 'confirmed',
          receiptRef: retained.receiptRef,
          receipt: outcome.receipt,
        };
      }
      case 'drain': {
        const outcome = await allocation.pending.drain(performance.now() + call.budgetMs);
        return { operation: call.operation, state: outcome.kind };
      }
      case 'release': {
        const receipt = allocation.receipts.get(call.receiptRef);
        if (!receipt) unavailable();
        if (!allocation.released) {
          await allocation.pending.release(receipt, 'job-membership');
          this.retire(allocation);
        }
        return { operation: call.operation, state: 'released' };
      }
    }
  }

  private read(source: Readable): HostCustodyResult {
    const value: unknown = source.read(
      Math.min(HOST_CUSTODY_CHUNK_BYTES, source.readableLength || HOST_CUSTODY_CHUNK_BYTES)
    );
    if (value !== null && !Buffer.isBuffer(value)) unavailable();
    return {
      operation: 'read',
      state: value ? 'data' : source.readableEnded ? 'eof' : 'empty',
      bytes: value ? (value as Buffer).toString('base64') : '',
      more: Boolean(value && source.readableLength),
    };
  }

  private retire(allocation: Allocation): void {
    allocation.released = true;
    allocation.dirty.clear();
    clearTimeout(allocation.timer);
    this.dropStaging(allocation);
    for (const unsubscribe of allocation.subscriptions.splice(0)) unsubscribe();
    this.trimReleased();
  }

  private trimReleased(): void {
    const terminal = [...this.allocations.values()].filter((value) => value.released);
    let excess = terminal.length - 64;
    for (const old of terminal) {
      if (excess <= 0) break;
      if (old.services && !old.services.retirable()) continue;
      this.allocations.delete(old.call.capability);
      excess--;
    }
  }

  private async settleMaterial(): Promise<boolean> {
    const cell = this.launcherMaterial;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const settled = Promise.all([
        cell?.settlement,
        this.options.settlePreparations?.() ?? { confirmed: true },
      ]).then(
        ([, selected]) =>
          selected.confirmed && this.launcherMaterial === cell && (!cell || cell.settled)
      );
      return await Promise.race([
        settled,
        new Promise<false>((resolve) => {
          timer = setTimeout(
            () => resolve(false),
            Math.max(0, this.materialDeadline! - performance.now())
          );
        }),
      ]);
    } catch {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Called by the original Main on Quit; independent of availability or identity of a replacement Host. */
  close(): Promise<boolean> {
    this.shuttingDown = true;
    this.materialDeadline ??= performance.now() + 13000;
    if (this.closing) return this.closing;
    let sealed = true;
    try {
      this.options.sealPreparations?.();
    } catch {
      sealed = false;
    }
    const attemptId = `main-owner-quit-${randomUUID()}`;
    const physical = Promise.all(
      [...this.allocations.values()].map(async (allocation) => {
        if (allocation.released) return true;
        try {
          const outcome = await allocation.pending.stop({
            expectedOwner: allocation.pending.owner,
            attemptId,
            mode: 'force',
            deadlineMs: performance.now() + 10000,
          });
          if (outcome.kind !== 'confirmed') return false;
          if (outcome.receipt.coverage === 'job-membership')
            allocation.wholeJobReceipt = outcome.receipt;
          await allocation.pending.drain(performance.now() + 3000);
          await allocation.pending.release(outcome.receipt, 'job-membership');
          this.retire(allocation);
          return true;
        } catch {
          return false;
        }
      })
    ).then((results) => results.every(Boolean));
    // Native Stop starts at its original phase; material observation never delays physical cleanup.
    this.closing = Promise.all([physical, this.settleMaterial()]).then(([physical, material]) => {
      const released = sealed && physical && material;
      if (!released) this.closing = undefined;
      return released;
    });
    return this.closing;
  }
}
