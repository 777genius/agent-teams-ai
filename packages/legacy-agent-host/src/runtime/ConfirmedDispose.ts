import { runtimeDigest, normalizeBinding } from './identity.js';
import type { RuntimeActivityCoordinator } from './RuntimeActivityCoordinator.js';
import type { RuntimeBinding, RuntimeSessionRecord } from './contracts.js';

/**
 * A graceful Host dispose that physically confirmed the provider's end still cannot release an
 * open that failed with unknown custody: that contract belongs to the dispose result. It leaves
 * durable evidence on the record instead, and the next Host to need that member resolves it.
 * The evidence names the incarnation that wrote it and the exact binding, so it cannot be moved to
 * another record or another Host's run.
 */
export class ConfirmedDispose {
  constructor(
    private readonly activity: Pick<RuntimeActivityCoordinator, 'fenced'>,
    private readonly drivers: { has(key: string): boolean },
    private readonly options: { readonly hostIncarnation: string }
  ) {}

  /** Own record, held after its open failed on its own or at dispose, with no session or driver. */
  private unresolved(record: RuntimeSessionRecord | undefined, binding: RuntimeBinding) {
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
        !this.unresolved(record, binding)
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
          !this.unresolved(record, target)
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
}
