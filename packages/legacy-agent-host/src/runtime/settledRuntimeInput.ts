import type { RuntimeInput, RuntimeSessionRecord } from './contracts.js';

/** Durable Runtime-owned disposition; claimed or uncertain work remains cleanup debt. */
export function settledRuntimeInput(input: Pick<RuntimeInput, 'phase'>): boolean {
  return input.phase === 'terminal' || input.phase === 'not-sent' ||
    input.phase === 'cancelled' || input.phase === 'rejected';
}

/** The native session never received this input. */
export function unsentRuntimeInput(input: Pick<RuntimeInput, 'phase'>): boolean {
  return settledRuntimeInput(input) && input.phase !== 'terminal';
}

/** No work of this record can still run. A sealed close confirmed by its own driver owns
 * nothing, so work it interrupted keeps its honest unknown outcome as history, not custody. */
export function settledRuntimeWork(record: RuntimeSessionRecord): boolean {
  const closed = record.phase === 'closed' && record.sealed && record.custody === 'released';
  const settled = (phase: string, done: boolean) => done || (closed && phase === 'unknown');
  return (!record.control || settled(record.control.phase, false)) &&
    record.inputs.every((input) => settled(input.phase, settledRuntimeInput(input))) &&
    record.interactions.every((item) => settled(item.phase, item.phase === 'resolved'));
}
