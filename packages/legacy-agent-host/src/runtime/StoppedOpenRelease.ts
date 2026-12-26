import { normalizeBinding } from './identity.js';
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

  constructor(
    private readonly activity: Pick<RuntimeActivityCoordinator, 'fenced'>,
    private readonly drivers: ReadonlyMap<string, unknown>,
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
    this.attempts.set(key, settled);
    void settled.then(() => {
      if (this.attempts.get(key) === settled) this.attempts.delete(key);
    });
    return attempt;
  }

  /** Trusted composition only. `cleanup` must physically confirm that the provider process ended. */
  async release(
    binding: RuntimeBinding,
    cleanup: () => Promise<boolean>
  ): Promise<RuntimeSessionRecord | undefined> {
    binding = normalizeBinding(binding);
    const attempt = this.attempts.get(JSON.stringify(binding));
    if (attempt) {
      // The Stop is not held for a provider that never ends its open; the release follows it.
      void attempt.then(() => this.release(binding, cleanup)).catch(() => undefined);
      return undefined;
    }
    if (!(await cleanup())) return undefined;
    return this.activity.fenced(binding, (tx) => {
      const record = tx.get();
      if (
        !record ||
        record.hostIncarnation !== this.options.hostIncarnation ||
        this.drivers.has(JSON.stringify(binding)) ||
        !record.sealed ||
        record.sessionRef !== undefined ||
        record.closeClaimed ||
        record.phase !== 'held' ||
        record.custody !== 'unknown' ||
        record.diagnostic !== 'open-unknown'
      )
        return undefined;
      record.phase = 'closed';
      record.custody = 'released';
      record.diagnostic = 'open-refused';
      for (const input of record.inputs) if (input.phase === 'admitted') input.phase = 'cancelled';
      for (const interaction of record.interactions)
        if (interaction.phase === 'pending') interaction.phase = 'unknown';
      tx.put(record);
      return record;
    });
  }
}
