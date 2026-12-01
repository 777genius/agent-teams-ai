import { isDeepStrictEqual } from 'node:util';
import { RuntimeOwnerError } from './contracts.js';
import { normalizeBinding, runtimeDigest } from './identity.js';
import { normalizeOpenConfig } from './sessionState.js';
import { prepareSessionOpen } from './prepareSessionOpen.js';
import type { OpenConfig } from '@agent-teams/provider-session-contracts';
import type { CheckpointCoordinator } from './CheckpointCoordinator.js';
import type { CheckpointPayload, RestoreSessionRequest } from './checkpointContracts.js';
import type {
  RuntimeBinding, RuntimeOwnerOptions, RuntimePreparedOpen, RuntimeSessionRecord, RuntimeTransaction,
} from './contracts.js';

export interface RuntimeOpenOriginal {
  readonly record: RuntimeSessionRecord | null;
  readonly siblings: readonly RuntimeSessionRecord[];
  readonly checkpoint?: CheckpointPayload;
}

/** Detached full rows, not only the fields currently consulted by eligibility. */
export function captureRuntimeOpenOriginal(tx: RuntimeTransaction, checkpoint?: CheckpointPayload): RuntimeOpenOriginal {
  return structuredClone({
    record: tx.get() ?? null,
    siblings: [...tx.siblings()].sort((a, b) => runtimeDigest(a.binding).localeCompare(runtimeDigest(b.binding))),
    ...(checkpoint ? { checkpoint } : {}),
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
interface Pending {
  readonly binding: RuntimeBinding;
  readonly config: OpenConfig;
  readonly signature: unknown;
  original: RuntimeOpenOriginal;
  readonly waiters: Set<Waiter>;
  readonly completion: ReturnType<typeof Promise.withResolvers<RuntimeSessionRecord>>;
  readonly settled: Promise<void>;
  claimed: boolean;
  lost: boolean;
  assertCurrent(): void;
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
    private readonly options: Pick<RuntimeOwnerOptions,
      'store' | 'driverFactory' | 'profileId' | 'hostIncarnation' | 'authorize' | 'checkpoints'>,
    private readonly checkpoints: Pick<CheckpointCoordinator, 'prepareRestore' | 'readCheckpoint'>,
    private readonly owner: {
      empty(binding: RuntimeBinding): RuntimeSessionRecord;
      hasInFlight(binding: RuntimeBinding): boolean;
      allocate(binding: RuntimeBinding, config: OpenConfig, assertAuthority?: () => void,
        prepared?: RuntimePreparedOpen): Promise<RuntimeSessionRecord>;
    }
  ) {}

  open(input: { binding: RuntimeBinding; config: OpenConfig }, assertAuthority?: () => void,
    freshSource?: RuntimeBinding): Promise<RuntimeSessionRecord> {
    const binding = normalizeBinding(input.binding), config = normalizeOpenConfig(input.config);
    const fingerprint = runtimeDigest({ profileId: this.options.profileId, config });
    const source = freshSource && normalizeBinding(freshSource);
    return this.run(binding, config, { kind: 'open', config, source: source ?? null }, (readOnly, check) =>
      this.options.store.fenced(binding, tx => {
        check?.(tx);
        this.authorize(binding);
        const prepared = prepareSessionOpen({
          tx, binding, config, fingerprint, hostIncarnation: this.options.hostIncarnation,
          empty: () => this.owner.empty(binding), hasInFlight: this.owner.hasInFlight,
          ...(source ? { freshSource: source } : {}), ...(readOnly ? { readOnly: true } : {}),
        });
        return { ...prepared, config,
          ...(readOnly && prepared.allocate ? { original: captureRuntimeOpenOriginal(tx) } : {}) };
      }), assertAuthority);
  }

  restore(request: RestoreSessionRequest, assertAuthority?: () => void): Promise<RuntimeSessionRecord> {
    const selected = { sourceBinding: normalizeBinding(request.sourceBinding), reference: request.reference,
      binding: normalizeBinding(request.binding), config: normalizeOpenConfig(request.config) };
    const config = { ...selected.config, checkpointRef: selected.reference };
    return this.run(selected.binding, config, { kind: 'restore', request: selected },
      (readOnly, check) => this.checkpoints.prepareRestore(selected, {
        ...(readOnly ? { readOnly: true } : {}), ...(check ? { assertOriginal: check } : {}),
      }), assertAuthority);
  }

  /** Inside the original member fence: new outbox writes must not invalidate an
   * in-flight private preparation. Existing receipts and Stop remain independent. */
  isPreparing(binding: RuntimeBinding): boolean {
    const pending = this.pending.get(runtimeDigest(binding));
    return pending !== undefined && !pending.claimed && !pending.lost;
  }

  /** Caller must already hold the original member fence and current Stop authority. */
  retire(binding: RuntimeBinding): boolean {
    const key = runtimeDigest(binding), pending = this.pending.get(key);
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
    while (this.pending.size)
      await Promise.allSettled([...this.pending.values()].map(pending => pending.settled));
  }

  private run(binding: RuntimeBinding, config: OpenConfig, signature: unknown,
    operation: Operation, assertAuthority?: () => void): Promise<RuntimeSessionRecord> {
    if (this.sealed) throw new RuntimeOwnerError('hold');
    const prepare = this.options.driverFactory.prepareOpen;
    if (!prepare) {
      const plan = operation(false, () => assertAuthority?.());
      return plan.allocate ? this.owner.allocate(binding, config, assertAuthority) : Promise.resolve(plan.record);
    }
    const originalAllocation: ((mode?: unknown) => void) | undefined = assertAuthority;
    const waiter: Waiter = { original: assertAuthority, lost: false, assertAllocation: mode => {
      if (waiter.lost) throw new RuntimeOwnerError('hold');
      try {
        if (mode === undefined) assertAuthority?.();
        else originalAllocation?.(mode);
      } catch (error) { waiter.lost = true; throw error; }
    }, assertCurrent: () => {
      if (waiter.lost) throw new RuntimeOwnerError('hold');
      try { assertAuthority?.(); } catch (error) { waiter.lost = true; throw error; }
    } };
    const key = runtimeDigest(binding), existing = this.pending.get(key);
    if (existing && !existing.claimed) {
      this.options.store.fenced(binding, tx => {
        this.authorize(binding);
        waiter.assertCurrent();
        if (!isDeepStrictEqual(signature, existing.signature)) throw new RuntimeOwnerError('conflict');
        existing.waiters.add(waiter);
        this.check(existing, tx);
      });
      return this.join(existing, waiter);
    }
    const plan = operation(true, () => waiter.assertCurrent());
    if (!plan.allocate) return Promise.resolve(plan.record);
    if (!plan.original) throw new RuntimeOwnerError('hold');
    // One original per member; a competing generation cannot build an independent pending claim.
    if ([...this.pending.values()].some(row => !row.claimed && row.binding.backendId === binding.backendId &&
        row.binding.teamId === binding.teamId && row.binding.memberId === binding.memberId))
      throw new RuntimeOwnerError('hold');
    const settlement = Promise.withResolvers<void>();
    const pending: Pending = {
      binding, config, signature: structuredClone(signature), original: plan.original,
      waiters: new Set([waiter]), completion: Promise.withResolvers<RuntimeSessionRecord>(),
      settled: settlement.promise,
      claimed: false, lost: false,
      assertCurrent: () => this.options.store.fenced(binding, tx => this.check(pending, tx)),
    };
    this.pending.set(key, pending);
    const result = this.join(pending, waiter);
    const settle = () => {
      if (this.pending.get(key) === pending) this.pending.delete(key);
      settlement.resolve();
    };
    const complete = (prepared?: RuntimePreparedOpen) => {
      try { this.commit(pending, operation, prepared); } finally { settle(); }
    };
    try {
      pending.assertCurrent();
      const checkpoint = pending.original.checkpoint;
      const prepared = prepare.call(this.options.driverFactory, config, {
        binding: structuredClone(binding), assertCurrent: pending.assertCurrent,
        ...(checkpoint ? { checkpoint: {
          value: structuredClone(checkpoint.opaque),
          readCheckpoint: (reference: string, request: OpenConfig) => this.readCheckpoint(pending, reference, request),
        } } : {}),
      });
      if (prepared === undefined) complete();
      else void Promise.resolve(prepared).then(complete,
        error => { try { this.fail(pending, error); } finally { settle(); } });
    } catch (error) { this.fail(pending, error); settle(); }
    return result;
  }

  private join(pending: Pending, waiter: Waiter): Promise<RuntimeSessionRecord> {
    return pending.completion.promise.then(record => {
      // The allocation transition may legitimately end the original preparation guard.
      if (waiter.lost) throw new RuntimeOwnerError('hold');
      return record;
    });
  }

  private check(pending: Pending, tx: RuntimeTransaction): void {
    if (pending.lost || pending.claimed || this.pending.get(runtimeDigest(pending.binding)) !== pending)
      throw new RuntimeOwnerError('hold');
    try {
      this.authorize(pending.binding);
      const source = pending.original.checkpoint?.sourceBinding;
      if (source && !this.options.authorize(source, 'read')) throw new RuntimeOwnerError('forbidden');
      const next = captureRuntimeOpenOriginal(tx, this.checkpoint(pending));
      if (!isDeepStrictEqual(next, pending.original)) throw new RuntimeOwnerError('hold');
      let current = false;
      for (const waiter of pending.waiters) {
        try { waiter.assertCurrent(); current = true; }
        catch { /* This waiter's observed loss is sticky while another exact waiter may survive. */ }
      }
      if (!current) throw new RuntimeOwnerError('hold');
    } catch (error) { pending.lost = true; throw error; }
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
      const plan = operation(false, tx => {
        this.check(pending, tx);
        prepared?.assertCurrent();
        this.check(pending, tx);
      });
      pending.claimed = true;
      // Only the original checkpoint reader survives claim; prior rows must not become session-lifetime retention.
      pending.original = { record: null, siblings: [],
        ...(pending.original.checkpoint ? { checkpoint: pending.original.checkpoint } : {}) };
      const authority = (mode?: unknown) => {
        let current = false;
        for (const waiter of pending.waiters) {
          try {
            if (mode === undefined || pending.waiters.size !== 1) waiter.assertAllocation();
            else waiter.assertAllocation(mode);
            current = true;
          } catch { /* Original lost. */ }
        }
        if (!current) throw new RuntimeOwnerError('hold');
      };
      if (plan.allocate && pending.waiters.size === 1) {
        const [waiter] = pending.waiters;
        if (waiter?.original) allocationOriginals.set(authority, waiter.original);
      }
      pending.completion.resolve(plan.allocate
        ? this.owner.allocate(pending.binding, pending.config, authority, prepared) : plan.record);
    } catch (error) { this.fail(pending, error); }
  }

  private async readCheckpoint(pending: Pending, reference: string, request: OpenConfig): Promise<unknown> {
    const original = pending.original.checkpoint;
    if (!original || reference !== original.reference || !isDeepStrictEqual(request, pending.config))
      throw new RuntimeOwnerError('hold');
    if (!pending.claimed) {
      pending.assertCurrent();
      return structuredClone(original.opaque);
    }
    const assertOpening = () => this.options.store.fenced(pending.binding, tx => {
      this.authorize(pending.binding);
      this.checkpoint(pending);
      const record = tx.get();
      if (!record || record.sealed || record.phase !== 'opening' || record.custody !== 'unknown' ||
          record.hostIncarnation !== this.options.hostIncarnation ||
          !isDeepStrictEqual(record.config, pending.config)) throw new RuntimeOwnerError('hold');
    });
    assertOpening();
    const value = await this.checkpoints.readCheckpoint(reference, request);
    assertOpening();
    return value;
  }

  private fail(pending: Pending, error: unknown): void {
    pending.lost = true;
    pending.completion.reject(error);
  }

  private authorize(binding: RuntimeBinding): void {
    if (!this.options.authorize(binding, 'admit')) throw new RuntimeOwnerError('forbidden');
  }
}
