import { normalizeBinding, runtimeDigest } from './identity.js';
import type { RuntimeActivityCoordinator } from './RuntimeActivityCoordinator.js';
import type { RuntimeBinding, RuntimeSessionRecord } from './contracts.js';

/**
 * A Stop that reaches a member while its native open is still pending finds no driver to close, so
 * the Runtime record stays held with unknown custody. The provider's own cleanup is the physical
 * proof that the process ended, but it never reaches that record and the open then fails with
 * `open-unknown`. This owner settles exactly that record, and only after the open attempt itself
 * has finished and a later cleanup confirmed again that nothing is left running.
 */
export class StoppedOpenRelease {
  private readonly attempts = new Map<string, Promise<void>>();
  private readonly following = new Set<Promise<unknown>>();
  /** Members a Stop reached while their open attempt was still running. */
  private readonly stopped = new Set<string>();

  constructor(
    private readonly activity: Pick<RuntimeActivityCoordinator, 'fenced'>,
    private readonly drivers: { has(key: string): boolean },
    private readonly options: { readonly hostIncarnation: string }
  ) {}

  /** Remembers the open attempt of this member until it has settled either way. */
  track(
    binding: RuntimeBinding,
    attempt: Promise<RuntimeSessionRecord>
  ): Promise<RuntimeSessionRecord> {
    const key = JSON.stringify(normalizeBinding(binding));
    const settled = attempt.then(
      () => undefined,
      () => undefined
    );
    this.stopped.delete(key); // A new attempt starts without any earlier Stop.
    this.attempts.set(key, settled);
    void settled.then(() => {
      if (this.attempts.get(key) === settled) this.attempts.delete(key);
    });
    return attempt;
  }

  /**
   * A Stop that finds no driver holds the record. Called inside the Runtime fence: an open attempt
   * still running at this moment is the one this Stop reached, even if its end comes first.
   */
  holdWithoutDriver(record: RuntimeSessionRecord, binding: RuntimeBinding): void {
    record.phase = 'held';
    record.custody = 'unknown';
    const key = JSON.stringify(normalizeBinding(binding));
    if (this.attempts.has(key)) this.stopped.add(key);
  }

  /**
   * Trusted composition only. `cleanup` must physically confirm that the provider process ended;
   * `assertWriter` runs right before the record is written, after every await.
   */
  async release(
    binding: RuntimeBinding,
    cleanup: () => Promise<boolean>,
    assertWriter?: () => void
  ): Promise<RuntimeSessionRecord | undefined> {
    binding = normalizeBinding(binding);
    const key = JSON.stringify(binding);
    const attempt = this.attempts.get(key);
    if (attempt) {
      this.stopped.add(key);
      // The Stop is not held for a provider that never ends its open; the release follows it and
      // closeRuntimeEntries waits for it through settle().
      const job = attempt
        .then(() => this.release(binding, cleanup, assertWriter))
        .catch(() => undefined);
      this.following.add(job);
      void job.then(() => this.following.delete(job));
      return undefined;
    }
    // An open that failed on its own, with no Stop in flight, keeps its unknown custody.
    if (!this.stopped.has(key)) return undefined;
    // Cheap check first: a provider is only asked to confirm for a record this can settle.
    if (!this.activity.fenced(binding, (tx) => this.settleable(tx.get(), binding)))
      return undefined;
    if (!(await cleanup())) return undefined;
    assertWriter?.();
    return this.activity.fenced(binding, (tx) => {
      const record = tx.get();
      if (!record || !this.settleable(record, binding)) return undefined;
      record.phase = 'closed';
      record.custody = 'released';
      record.diagnostic = 'open-refused';
      for (const input of record.inputs) if (input.phase === 'admitted') input.phase = 'cancelled';
      for (const interaction of record.interactions)
        if (interaction.phase === 'pending') interaction.phase = 'unknown';
      tx.put(record);
      this.stopped.delete(key);
      return record;
    });
  }

  private settleable(record: RuntimeSessionRecord | undefined, binding: RuntimeBinding): boolean {
    return (
      !!record &&
      record.hostIncarnation === this.options.hostIncarnation &&
      !this.drivers.has(JSON.stringify(binding)) &&
      !!record.sealed &&
      record.sessionRef === undefined &&
      !record.closeClaimed &&
      record.phase === 'held' &&
      record.custody === 'unknown' &&
      record.diagnostic === 'open-unknown'
    );
  }

  // Evidence left by a graceful Host dispose for the next Host start.
  /** Own record, held after its open failed on its own or at dispose, with no session or driver. */
  private heldOpen(record: RuntimeSessionRecord | undefined, binding: RuntimeBinding) {
    return (
      !!record &&
      record.sealed &&
      record.sessionRef === undefined &&
      !record.closeClaimed &&
      record.phase === 'held' &&
      record.custody === 'unknown' &&
      record.diagnostic === 'open-unknown' &&
      !this.drivers.has(JSON.stringify(normalizeBinding(binding)))
    );
  }

  /** `confirmed` is the provider's own physical confirmation that nothing is left running. */
  confirm(binding: RuntimeBinding, confirmed: boolean, assertWriter?: () => void): void {
    binding = normalizeBinding(binding);
    if (!confirmed) return;
    assertWriter?.();
    this.activity.fenced(binding, (tx) => {
      const record = tx.get();
      if (
        !record ||
        record.hostIncarnation !== this.options.hostIncarnation ||
        !this.heldOpen(record, binding)
      )
        return;
      record.cleanupConfirmed = {
        hostIncarnation: record.hostIncarnation,
        bindingDigest: runtimeDigest(binding),
      };
      tx.put(record);
    });
  }

  /** Releases this member's earlier generations that a confirmed dispose of another Host left held. */
  recover(binding: RuntimeBinding, assertWriter?: () => void): void {
    binding = normalizeBinding(binding);
    const bindings = this.activity.fenced(binding, (tx) => [
      binding,
      ...tx.siblings().map((record) => record.binding),
    ]);
    for (const target of bindings) {
      this.activity.fenced(target, (tx) => {
        const record = tx.get();
        if (
          !record ||
          record.hostIncarnation === this.options.hostIncarnation ||
          record.cleanupConfirmed?.hostIncarnation !== record.hostIncarnation ||
          record.cleanupConfirmed.bindingDigest !== runtimeDigest(normalizeBinding(target)) ||
          !this.heldOpen(record, target)
        )
          return;
        assertWriter?.();
        record.phase = 'closed';
        record.custody = 'released';
        record.diagnostic = 'open-refused'; // The retained evidence marks the recovery.
        for (const input of record.inputs)
          if (input.phase === 'admitted') input.phase = 'cancelled';
        for (const interaction of record.interactions)
          if (interaction.phase === 'pending') interaction.phase = 'unknown';
        tx.put(record);
      });
    }
  }

  /** Waits for every release that was left to follow its open attempt. */
  async settle(): Promise<void> {
    while (this.following.size) await Promise.allSettled([...this.following]);
  }
}
