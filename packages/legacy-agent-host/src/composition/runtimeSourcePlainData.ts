import { types } from 'node:util';
import { ManagementCommandError } from '../management/commandRecords.js';

function held(): never { throw new ManagementCommandError('held'); }

/** Classification form of {@link assertRuntimeSourcePlainData}: reading these values runs no caller code. */
export function isRuntimeSourcePlainData(...values: unknown[]): boolean {
  try {
    assertRuntimeSourcePlainData(...values);
    return true;
  } catch {
    return false;
  }
}

/** Pure data validation only: never invokes a raw accessor or Proxy trap, and issues no authority. */
export function assertRuntimeSourcePlainData(...values: unknown[]): void {
  const pending = [...values], seen = new Set<object>();
  while (pending.length) {
    const value = pending.pop();
    if (value === null || typeof value !== 'object') {
      if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') held();
      continue;
    }
    if (types.isProxy(value)) held();
    if (seen.has(value)) continue;
    const prototype: unknown = Object.getPrototypeOf(value);
    if (Array.isArray(value) ? prototype !== Array.prototype :
        prototype !== Object.prototype && prototype !== null) held();
    seen.add(value);
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== 'string') held();
      const field = Object.getOwnPropertyDescriptor(value, key);
      if (!field || !Object.hasOwn(field, 'value')) held();
      pending.push(field.value);
    }
  }
}
