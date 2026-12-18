import { isDeepStrictEqual } from 'node:util';
import { RuntimeOwnerError } from './contracts.js';
import { normalizeBinding, runtimeDigest } from './identity.js';
import { normalizeOpenConfig } from './sessionState.js';
import { prepareSessionOpen, openFreshRuntimeMemberSession } from './prepareSessionOpen.js';
import { registerMemberCheckWrap, runMemberCheck } from './memberCheckWrap.js';
import type { OpenConfig } from '@agent-teams/provider-session-contracts';
import type { CheckpointCoordinator } from './CheckpointCoordinator.js';
import type { CheckpointPayload, RestoreSessionRequest } from './checkpointContracts.js';
import type {
  RuntimeBinding,
  RuntimeOwnerOptions,
  RuntimePreparedOpen,
  RuntimeSessionRecord,
  RuntimeTransaction,
  RuntimeLaunchPreparationEvidence,
  RuntimePreparationSettlement,
} from './contracts.js';

export type RuntimeSessionPreparationRequest =
  | { kind: 'open'; binding: RuntimeBinding; config: OpenConfig; sourceBinding?: RuntimeBinding }
  | ({ kind: 'restore' } & RestoreSessionRequest);
export interface RuntimeSessionPreparationFlight {
  readonly result: Promise<RuntimeSessionPreparation>;
  readonly settlement: Promise<RuntimePreparationSettlement>;
  abandon(): void;
}

const sessionPreparationIssuer = Symbol('runtime-session-preparation');
/** Issued only by the same Runtime preparation owner; a structurally similar DTO cannot consume it. */
export class RuntimeSessionPreparation {
  readonly #request: RuntimeSessionPreparationRequest;
  readonly #assertCurrent: () => void;
  readonly #open: () => Promise<RuntimeSessionRecord>;
  constructor(
    issuer: typeof sessionPreparationIssuer,
    request: RuntimeSessionPreparationRequest,
    assertCurrent: () => void,
    open: () => Promise<RuntimeSessionRecord>
  ) {
    if (issuer !== sessionPreparationIssuer) throw new RuntimeOwnerError('hold');
    this.#request = structuredClone(request);
    this.#assertCurrent = assertCurrent;
    this.#open = open;
    Object.freeze(this);
  }
  assertCurrent(): void {
    this.#assertCurrent();
  }
  assertMatches(request: RuntimeSessionPreparationRequest): void {
    this.#assertCurrent();
    if (!isDeepStrictEqual(request, this.#request)) throw new RuntimeOwnerError('hold');
  }
  open(request?: RuntimeSessionPreparationRequest): Promise<RuntimeSessionRecord> {
    let selected: RuntimeSessionPreparationRequest | undefined, failure: { error: unknown } | undefined;
    try {
      // Detach caller accessors before the original guard; no input callback can run after it.
      selected = request === undefined ? undefined : structuredClone(request);
    } catch (error) { failure = { error }; }
    this.#assertCurrent();
    if (failure) throw failure.error;
    if (selected !== undefined && !isDeepStrictEqual(selected, this.#request))
      throw new RuntimeOwnerError('hold');
    return this.#open();
  }
}

interface Reservation {
  readonly request: RuntimeSessionPreparationRequest;
  readonly result: ReturnType<typeof Promise.withResolvers<RuntimeSessionPreparation>>;
  readonly settlement: ReturnType<typeof Promise.withResolvers<RuntimePreparationSettlement>>;
  readonly launch: RuntimeLaunchPreparationEvidence | undefined;
  pending?: Pending;
  abandoned: boolean;
}

export interface RuntimeOpenOriginal {
  readonly record: RuntimeSessionRecord | null;
  readonly siblings: readonly RuntimeSessionRecord[];
  readonly checkpoint?: CheckpointPayload;
}

/** Detached full rows, not only the fields currently consulted by eligibility. */
export function captureRuntimeOpenOriginal(
  tx: RuntimeTransaction,
  checkpoint?: CheckpointPayload
): RuntimeOpenOriginal {
  return structuredClone({
    record: tx.get() ?? null,
    siblings: [...tx.siblings()].sort((a, b) =>
      runtimeDigest(a.binding).localeCompare(runtimeDigest(b.binding))
    ),
    ...(checkpoint ? { checkpoint } : {}),
  });
}

/** Private handle keys retain only normalized coordinates; no durable identity changes. */
export function hasRuntimeMemberHandle(binding: RuntimeBinding, keys: readonly string[]): boolean {
  return keys.some((key) => {
    const original = normalizeBinding(JSON.parse(key) as RuntimeBinding);
    return (
      original.backendId === binding.backendId &&
      original.teamId === binding.teamId &&
      original.memberId === binding.memberId
    );
  });
}

interface OpenPlan {
  record: RuntimeSessionRecord;
  config: OpenConfig;
  allocate: boolean;
  original?: RuntimeOpenOriginal;
}
type Operation = (readOnly: boolean, assertOriginal?: (tx: RuntimeTransaction) => void) => OpenPlan;
interface Waiter {
  readonly original: (() => void) | undefined;
  lost: boolean;
  assertCurrent(): void;
  assertAllocation(mode?: unknown): void;
}
type LaunchAttemptPair = Parameters<RuntimeLaunchPreparationEvidence['assertAttempt']>;
type LaunchAttemptPhase = ReturnType<RuntimeLaunchPreparationEvidence['assertAttempt']>;

interface Pending {
  readonly binding: RuntimeBinding;
  readonly config: OpenConfig;
  readonly signature: unknown;
  original: RuntimeOpenOriginal;
  readonly waiters: Set<Waiter>;
  readonly completion: ReturnType<typeof Promise.withResolvers<RuntimeSessionRecord>>;
  readonly settled: Promise<void>;
  readonly reservation: Reservation | undefined;
  readonly dependencies: Set<Promise<RuntimePreparationSettlement>>;
  preparationDone: boolean;
  allocationDone: boolean;
  debt: boolean;
  claimed: boolean;
  lost: boolean;
  commitTransaction?: RuntimeTransaction;
  assertCurrent(): void;
  settle(): void;
}

// Function provenance only; the aggregate and its sticky waiter still perform every authority check.
const allocationOriginals = new WeakMap<() => void, () => void>();
export function readRuntimeAllocationOriginal(assertion: () => void): (() => void) | undefined {
  return allocationOriginals.get(assertion);
}

/** Preparation owns no native or durable opening claim. Stop retires it without joining crypto. */
export class RuntimeOpenPreparation {
  private readonly pending = new Map<string, Pending>();
  private sealed = false;

  constructor(
    private readonly options: Pick<
      RuntimeOwnerOptions,
      | 'store'
      | 'driverFactory'
      | 'profileId'
      | 'hostIncarnation'
      | 'authorize'
      | 'checkpoints'
      | 'events'
    >,
    private readonly checkpoints: Pick<CheckpointCoordinator, 'prepareRestore' | 'readCheckpoint'>,
    private readonly owner: {
      empty(binding: RuntimeBinding): RuntimeSessionRecord;
      hasInFlight(binding: RuntimeBinding): boolean;
      hasMemberHandle(binding: RuntimeBinding): boolean;
      allocate(
        binding: RuntimeBinding,
        config: OpenConfig,
        assertAuthority?: () => void,
        prepared?: RuntimePreparedOpen
      ): Promise<RuntimeSessionRecord>;
    }
  ) {}

  /** Aggregate preparation retains this owner's original pending value until explicit consumption. */
  prepareSession(
    input: RuntimeSessionPreparationRequest,
    assertAuthority?: () => void,
    launch?: RuntimeLaunchPreparationEvidence
  ): RuntimeSessionPreparationFlight {
    const reservation: Reservation = {
      request: structuredClone(input),
      result: Promise.withResolvers<RuntimeSessionPreparation>(),
      settlement: Promise.withResolvers<RuntimePreparationSettlement>(),
      launch,
      abandoned: false,
    };
    const fail = (error: unknown) => {
      reservation.result.reject(error);
      if (!reservation.pending) reservation.settlement.resolve({ confirmed: true });
    };
    try {
      launch?.assertCurrent();
      if (input.kind === 'open' && input.sourceBinding && typeof assertAuthority !== 'function')
        throw new RuntimeOwnerError('invalid');
      const work =
        input.kind === 'restore'
          ? this.restore(input, assertAuthority, reservation)
          : input.sourceBinding
            ? openFreshRuntimeMemberSession(
                (selected, authority, source) =>
                  this.open(selected, authority, source, reservation),
                { ...input, sourceBinding: input.sourceBinding },
                assertAuthority!
              )
            : this.open(input, assertAuthority, undefined, reservation);
      void work.catch(fail);
    } catch (error) {
      fail(error);
    }
    return Object.freeze({
      result: reservation.result.promise,
      settlement: reservation.settlement.promise,
      abandon: () => {
        reservation.abandoned = true;
        const pending = reservation.pending;
        if (pending && !pending.claimed) this.fail(pending, new RuntimeOwnerError('hold'));
      },
    });
  }

  open(
    input: { binding: RuntimeBinding; config: OpenConfig },
    assertAuthority?: () => void,
    freshSource?: RuntimeBinding,
    reservation?: Reservation
  ): Promise<RuntimeSessionRecord> {
    const binding = normalizeBinding(input.binding),
      config = normalizeOpenConfig(input.config);
    const fingerprint = runtimeDigest({ profileId: this.options.profileId, config });
    const source = freshSource && normalizeBinding(freshSource);
    return this.run(
      binding,
      config,
      { kind: 'open', config, source: source ?? null },
      (readOnly, check) =>
        this.options.store.fenced(binding, (tx) => {
          check?.(tx);
          this.authorize(binding);
          const prepared = prepareSessionOpen({
            tx,
            binding,
            config,
            fingerprint,
            hostIncarnation: this.options.hostIncarnation,
            empty: () => this.owner.empty(binding),
            hasInFlight: this.owner.hasInFlight,
            ...(source ? { freshSource: source } : {}),
            ...(readOnly ? { readOnly: true } : {}),
          });
          return {
            ...prepared,
            config,
            ...(readOnly && prepared.allocate ? { original: captureRuntimeOpenOriginal(tx) } : {}),
          };
        }),
      assertAuthority,
      reservation
    );
  }

  restore(
    request: RestoreSessionRequest,
    assertAuthority?: () => void,
    reservation?: Reservation
  ): Promise<RuntimeSessionRecord> {
    const selected = {
      sourceBinding: normalizeBinding(request.sourceBinding),
      reference: request.reference,
      binding: normalizeBinding(request.binding),
      config: normalizeOpenConfig(request.config),
    };
    const config = { ...selected.config, checkpointRef: selected.reference };
    return this.run(
      selected.binding,
      config,
      { kind: 'restore', request: selected },
      (readOnly, check) =>
        this.checkpoints.prepareRestore(selected, {
          ...(readOnly ? { readOnly: true } : {}),
          ...(check ? { assertOriginal: check } : {}),
        }),
      assertAuthority,
      reservation
    );
  }

  /** Inside the original member fence: new outbox writes must not invalidate an
   * in-flight private preparation. Existing receipts and Stop remain independent. */
  isPreparing(binding: RuntimeBinding): boolean {
    const pending = this.pending.get(runtimeDigest(binding));
    return pending !== undefined && !pending.claimed && !pending.lost;
  }

  /** Caller holds the original member fence. This inspects existing ownership without retiring it. */
  assertMemberReleased(binding: RuntimeBinding, tx: RuntimeTransaction): void {
    const held = (): never => {
      throw new RuntimeOwnerError('hold');
    };
    const same = (original: RuntimeBinding) =>
      original.backendId === binding.backendId &&
      original.teamId === binding.teamId &&
      original.memberId === binding.memberId;
    const assertHandles = () => {
      // A rejected public waiter does not settle its original callback or native opener.
      if (
        [...this.pending.values()].some((row) => same(row.binding)) ||
        this.owner.hasMemberHandle(binding)
      )
        held();
    };
    assertHandles();
    const events = this.options.events;
    if (
      typeof events?.hasRetainedActivity !== 'function' ||
      typeof events.readActivity !== 'function'
    )
      held();
    const original = captureRuntimeOpenOriginal(tx),
      rows = [...original.siblings];
    const exact = rows.find((row) => isDeepStrictEqual(normalizeBinding(row.binding), binding));
    if (original.record) {
      if (
        !isDeepStrictEqual(normalizeBinding(original.record.binding), binding) ||
        (exact && !isDeepStrictEqual(exact, original.record))
      )
        held();
      if (!exact) rows.push(original.record);
    } else if (
      exact ||
      events!.hasRetainedActivity!(binding) !== false ||
      events!.readActivity(binding) !== undefined
    )
      held();
    const seen = new Set<string>();
    for (const record of rows) {
      const selected = normalizeBinding(record.binding),
        key = JSON.stringify(selected);
      if (
        !same(selected) ||
        seen.has(key) ||
        record.profileId !== this.options.profileId ||
        !['unopened', 'closed'].includes(record.phase) ||
        record.custody !== 'released' ||
        record.nativeReady ||
        (record.phase === 'closed' && !record.sealed) ||
        record.control ||
        (record.phase === 'unopened' &&
          (record.config !== null ||
            record.openFingerprint !== null ||
            record.sessionRef !== undefined ||
            record.closeClaimed)) ||
        record.inputs.some(
          (input) => !['terminal', 'cancelled', 'rejected', 'not-sent'].includes(input.phase)
        ) ||
        record.interactions.some((interaction) => interaction.phase !== 'resolved') ||
        record.checkpoints?.some((checkpoint) => checkpoint.status === 'capturing')
      )
        held();
      seen.add(key);
      const retained = events!.hasRetainedActivity!(selected),
        activity = events!.readActivity(selected);
      if (
        typeof retained !== 'boolean' ||
        retained !== (activity !== undefined) ||
        (activity &&
          (!isDeepStrictEqual(normalizeBinding(activity.binding), selected) ||
            activity.sequence !== (record.activitySequence ?? 0))) ||
        (record.activitySequence && (!retained || !activity))
      )
        held();
    }
    assertHandles();
    if (!isDeepStrictEqual(captureRuntimeOpenOriginal(tx), original)) held();
  }

  /** Caller must already hold the original member fence and current Stop authority. */
  retire(binding: RuntimeBinding): boolean {
    const key = runtimeDigest(binding),
      pending = this.pending.get(key);
    if (!pending || pending.claimed) return false;
    this.fail(pending, new RuntimeOwnerError('hold'));
    return true;
  }

  sealPreparations(): void {
    this.sealed = true;
    for (const pending of this.pending.values())
      if (!pending.claimed) this.fail(pending, new RuntimeOwnerError('hold'));
  }

  async settlePreparations(): Promise<void> {
    while (this.pending.size) {
      const originals = [...this.pending.values()];
      await Promise.allSettled(originals.map((pending) => pending.settled));
      if (
        originals.some(
          (pending) => pending.debt && this.pending.get(runtimeDigest(pending.binding)) === pending
        )
      )
        throw new RuntimeOwnerError('hold');
    }
  }

  private run(
    binding: RuntimeBinding,
    config: OpenConfig,
    signature: unknown,
    operation: Operation,
    assertAuthority?: () => void,
    reservation?: Reservation
  ): Promise<RuntimeSessionRecord> {
    if (this.sealed) throw new RuntimeOwnerError('hold');
    const prepare = this.options.driverFactory.prepareOpen;
    const originalAllocation: ((mode?: unknown) => void) | undefined = assertAuthority;
    const waiter: Waiter = {
      original: assertAuthority,
      lost: false,
      assertAllocation: (mode) => {
        if (waiter.lost) throw new RuntimeOwnerError('hold');
        try {
          if (mode === undefined) assertAuthority?.();
          else originalAllocation?.(mode);
        } catch (error) {
          waiter.lost = true;
          throw error;
        }
      },
      assertCurrent: () => {
        if (waiter.lost) throw new RuntimeOwnerError('hold');
        try {
          assertAuthority?.();
        } catch (error) {
          waiter.lost = true;
          throw error;
        }
      },
    };
    const key = runtimeDigest(binding),
      existing = this.pending.get(key);
    if (existing && !existing.claimed) {
      // An ordinary open cannot consume an aggregate's unclaimed, privately retained preparation.
      if (reservation || existing.reservation) throw new RuntimeOwnerError('hold');
      this.options.store.fenced(binding, (tx) => {
        this.authorize(binding);
        waiter.assertCurrent();
        if (!isDeepStrictEqual(signature, existing.signature))
          throw new RuntimeOwnerError('conflict');
        existing.waiters.add(waiter);
        this.check(existing, tx);
      });
      return this.join(existing, waiter);
    }
    const plan = operation(true, () => waiter.assertCurrent());
    if (!plan.allocate) {
      if (reservation) {
        const original = structuredClone(plan.record);
        const assertOriginal = () => {
          if (reservation.abandoned) throw new RuntimeOwnerError('hold');
          reservation.launch?.assertCurrent();
          waiter.assertCurrent();
          const current = operation(true, () => waiter.assertCurrent());
          if (current.allocate || !isDeepStrictEqual(current.record, original))
            throw new RuntimeOwnerError('hold');
        };
        assertOriginal();
        reservation.result.resolve(
          new RuntimeSessionPreparation(
            sessionPreparationIssuer,
            reservation.request,
            assertOriginal,
            () => {
              reservation.launch?.assertClaimed();
              return Promise.resolve(structuredClone(original));
            }
          )
        );
        reservation.settlement.resolve({ confirmed: true });
      }
      return Promise.resolve(plan.record);
    }
    if (!plan.original) throw new RuntimeOwnerError('hold');
    // One original per member; a competing generation cannot build an independent pending claim.
    if (
      [...this.pending.values()].some(
        (row) =>
          row.binding.backendId === binding.backendId &&
          row.binding.teamId === binding.teamId &&
          row.binding.memberId === binding.memberId
      )
    )
      throw new RuntimeOwnerError('hold');
    const settlement = Promise.withResolvers<void>();
    const pending: Pending = {
      binding,
      config,
      signature: structuredClone(signature),
      original: plan.original,
      waiters: new Set([waiter]),
      completion: Promise.withResolvers<RuntimeSessionRecord>(),
      settled: settlement.promise,
      reservation,
      dependencies: new Set(),
      preparationDone: false,
      allocationDone: false,
      debt: false,
      claimed: false,
      lost: false,
      assertCurrent: () => {
        this.assertPending(pending);
      },
      settle: () => {
        if (!pending.preparationDone || (pending.claimed && !pending.allocationDone)) return;
        if (pending.debt) {
          settlement.resolve();
          return;
        }
        if (!pending.lost && !pending.claimed) return;
        if (this.pending.get(key) === pending) this.pending.delete(key);
        settlement.resolve();
      },
    };
    this.pending.set(key, pending);
    if (reservation) reservation.pending = pending;
    void pending.completion.promise.catch(() => {});
    const result = this.join(pending, waiter);
    const consume = (prepared?: RuntimePreparedOpen) => {
      reservation?.launch?.assertClaimed();
      this.commit(pending, operation, prepared);
      if (pending.claimed)
        void pending.completion.promise.then(
          () => {
            pending.allocationDone = true;
            pending.settle();
          },
          () => {
            pending.allocationDone = true;
            pending.settle();
          }
        );
      else pending.settle();
      return result;
    };
    const complete = (prepared: RuntimePreparedOpen | undefined, error?: { value: unknown }) => {
      const finish = (confirmed: boolean) => {
        pending.preparationDone = true;
        pending.debt = !confirmed;
        reservation?.settlement.resolve({ confirmed });
        if (!confirmed || error) this.fail(pending, error?.value ?? new RuntimeOwnerError('hold'));
        if (pending.lost) {
          pending.settle();
          return;
        }
        if (!reservation) {
          consume(prepared);
          return;
        }
        const assertOriginal = () => {
          pending.assertCurrent();
          prepared?.assertCurrent();
          pending.assertCurrent();
        };
        try {
          assertOriginal();
          reservation.result.resolve(
            new RuntimeSessionPreparation(
              sessionPreparationIssuer,
              reservation.request,
              assertOriginal,
              () => consume(prepared)
            )
          );
        } catch (failure) {
          this.fail(pending, failure);
        }
      };
      if (!pending.dependencies.size) finish(true);
      else
        void Promise.allSettled([...pending.dependencies]).then((values) =>
          finish(
            values.every((value) => value.status === 'fulfilled' && value.value?.confirmed === true)
          )
        );
    };
    try {
      pending.assertCurrent();
      const checkpoint = pending.original.checkpoint;
      const prepared = prepare?.call(this.options.driverFactory, config, {
        binding: structuredClone(binding),
        assertCurrent: pending.assertCurrent,
        wrapMemberCheck: (wrap) => registerMemberCheckWrap(pending, wrap),
        retainSettlement: (dependency) => {
          if (pending.preparationDone) throw new RuntimeOwnerError('hold');
          pending.dependencies.add(dependency);
          void dependency.catch(() => {});
        },
        ...(reservation?.launch
          ? {
              launch: reservation.launch,
              assertLaunchAttempt: (...attempt: LaunchAttemptPair) => {
                const phase = this.assertPending(pending, attempt);
                if (phase === undefined) throw new RuntimeOwnerError('hold');
                return phase;
              },
            }
          : {}),
        ...(checkpoint
          ? {
              checkpoint: {
                value: structuredClone(checkpoint.opaque),
                readCheckpoint: (reference: string, request: OpenConfig) =>
                  this.readCheckpoint(pending, reference, request),
              },
            }
          : {}),
      });
      if (prepared === undefined) complete(undefined);
      else
        void Promise.resolve(prepared).then(complete, (error) => {
          this.fail(pending, error);
          complete(undefined, { value: error });
        });
    } catch (error) {
      this.fail(pending, error);
      complete(undefined, { value: error });
    }
    return result;
  }

  private join(pending: Pending, waiter: Waiter): Promise<RuntimeSessionRecord> {
    return pending.completion.promise.then((record) => {
      // The allocation transition may legitimately end the original preparation guard.
      if (waiter.lost) throw new RuntimeOwnerError('hold');
      return record;
    });
  }

  private assertPending(
    pending: Pending,
    attempt?: LaunchAttemptPair
  ): LaunchAttemptPhase | undefined {
    if (pending.commitTransaction) return this.check(pending, pending.commitTransaction, attempt);
    return this.options.store.fenced(pending.binding, (tx) =>
      runMemberCheck(pending, () => this.check(pending, tx, attempt))
    );
  }

  private check(
    pending: Pending,
    tx: RuntimeTransaction,
    attempt?: LaunchAttemptPair
  ): LaunchAttemptPhase | undefined {
    if (
      pending.lost ||
      pending.claimed ||
      this.pending.get(runtimeDigest(pending.binding)) !== pending
    )
      throw new RuntimeOwnerError('hold');
    try {
      this.authorize(pending.binding);
      if (pending.reservation?.abandoned) throw new RuntimeOwnerError('hold');
      const launch = pending.reservation?.launch;
      let phase: LaunchAttemptPhase | undefined;
      if (attempt) {
        if (!launch) throw new RuntimeOwnerError('hold');
        // assertAttempt includes the full original Launch guard. Use it instead of
        // asserting that same Launch again before checking the Runtime journal.
        phase = launch.assertAttempt(...attempt);
      } else launch?.assertCurrent();
      const source = pending.original.checkpoint?.sourceBinding;
      if (source && !this.options.authorize(source, 'read'))
        throw new RuntimeOwnerError('forbidden');
      const next = captureRuntimeOpenOriginal(tx, this.checkpoint(pending));
      if (!isDeepStrictEqual(next, pending.original)) throw new RuntimeOwnerError('hold');
      let current = false;
      for (const waiter of pending.waiters) {
        try {
          waiter.assertCurrent();
          current = true;
        } catch {
          /* This waiter's observed loss is sticky while another exact waiter may survive. */
        }
      }
      if (!current) throw new RuntimeOwnerError('hold');
      return phase;
    } catch (error) {
      pending.lost = true;
      throw error;
    }
  }

  private checkpoint(pending: Pending): CheckpointPayload | undefined {
    const original = pending.original.checkpoint;
    if (!original) return undefined;
    const current = this.options.checkpoints?.readCheckpointPayload(original.reference);
    if (!isDeepStrictEqual(current, original)) throw new RuntimeOwnerError('hold');
    return current;
  }

  private commit(pending: Pending, operation: Operation, prepared?: RuntimePreparedOpen): void {
    try {
      const plan = operation(false, (tx) => {
        this.check(pending, tx);
        // A provider may recheck its original preclaim context inside this same member fence.
        pending.commitTransaction = tx;
        try {
          prepared?.assertCurrent();
        } finally {
          delete pending.commitTransaction;
        }
        this.check(pending, tx);
      });
      pending.claimed = true;
      // Only the original checkpoint reader survives claim; prior rows must not become session-lifetime retention.
      pending.original = {
        record: null,
        siblings: [],
        ...(pending.original.checkpoint ? { checkpoint: pending.original.checkpoint } : {}),
      };
      const authority = (mode?: unknown) => {
        let current = false;
        for (const waiter of pending.waiters) {
          try {
            if (mode === undefined || pending.waiters.size !== 1) waiter.assertAllocation();
            else waiter.assertAllocation(mode);
            current = true;
          } catch {
            /* Original lost. */
          }
        }
        if (!current) throw new RuntimeOwnerError('hold');
      };
      if (plan.allocate && pending.waiters.size === 1) {
        const [waiter] = pending.waiters;
        if (waiter?.original) allocationOriginals.set(authority, waiter.original);
      }
      pending.completion.resolve(
        plan.allocate
          ? this.owner.allocate(pending.binding, pending.config, authority, prepared)
          : plan.record
      );
    } catch (error) {
      this.fail(pending, error);
    }
  }

  private async readCheckpoint(
    pending: Pending,
    reference: string,
    request: OpenConfig
  ): Promise<unknown> {
    const original = pending.original.checkpoint;
    if (
      !original ||
      reference !== original.reference ||
      !isDeepStrictEqual(request, pending.config)
    )
      throw new RuntimeOwnerError('hold');
    if (!pending.claimed) {
      pending.assertCurrent();
      return structuredClone(original.opaque);
    }
    const assertOpening = () =>
      this.options.store.fenced(pending.binding, (tx) => {
        this.authorize(pending.binding);
        this.checkpoint(pending);
        const record = tx.get();
        if (
          !record ||
          record.sealed ||
          record.phase !== 'opening' ||
          record.custody !== 'unknown' ||
          record.hostIncarnation !== this.options.hostIncarnation ||
          !isDeepStrictEqual(record.config, pending.config)
        )
          throw new RuntimeOwnerError('hold');
      });
    assertOpening();
    const value = await this.checkpoints.readCheckpoint(reference, request);
    assertOpening();
    return value;
  }

  private fail(pending: Pending, error: unknown): void {
    pending.lost = true;
    pending.completion.reject(error);
    pending.reservation?.result.reject(error);
    pending.settle();
  }

  private authorize(binding: RuntimeBinding): void {
    if (!this.options.authorize(binding, 'admit')) throw new RuntimeOwnerError('forbidden');
  }
}
