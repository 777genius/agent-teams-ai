import { RuntimeOwnerError } from './contracts.js';

/** A synchronous wrapper around one member-fenced check (RuntimeOpenPreparationContext.wrapMemberCheck). */
export type RuntimeMemberCheckWrap = <T>(check: () => T) => T;

const wraps = new WeakMap<object, RuntimeMemberCheckWrap>();

/** One wrapper per pending admission, registered while its preparation runs. */
export function registerMemberCheckWrap(
  pending: { readonly preparationDone: boolean },
  wrap: RuntimeMemberCheckWrap
): void {
  if (pending.preparationDone || wraps.has(pending) || typeof wrap !== 'function')
    throw new RuntimeOwnerError('hold');
  wraps.set(pending, wrap);
}

/**
 * Runs `check` inside the member fence the caller already holds, through the registered wrapper
 * while preparation is pending. The wrapper therefore always starts after the member lock, so a
 * wrapper that holds the Team authority lock keeps the member -> Team lock order. Checks after
 * preparation (the claim, the opening and every closing check) run without it.
 */
export function runMemberCheck<T>(
  pending: { readonly preparationDone: boolean },
  check: () => T
): T {
  const wrap = pending.preparationDone ? undefined : wraps.get(pending);
  return wrap ? wrap(check) : check();
}
