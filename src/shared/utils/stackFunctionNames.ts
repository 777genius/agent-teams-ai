/** Only V8's original stack accessor may format an error; a foreign getter is never invoked. */
const nativeStackGetter = Object.getOwnPropertyDescriptor(new Error(), 'stack')?.get;
const MAX_STACK_LENGTH = 16_384;
const FRAME = /^\s*at (?:async )?([A-Za-z_$][\w.$<>]{0,95})\s*(?:\(|$)/;

/**
 * Function names from an error's stack frames, at most `limit`, for diagnostics that must never
 * carry messages or paths. Reads only an own string stack or V8's native stack accessor, so no
 * foreign getter runs, and ignores a stack longer than 16 KiB. Anonymous and unparsed frames are
 * skipped. Never throws.
 */
export function readStackFunctionNames(error: unknown, limit: number): string[] {
  try {
    if (error === null || typeof error !== 'object') return [];
    const descriptor = Object.getOwnPropertyDescriptor(error, 'stack');
    const stack: unknown =
      typeof descriptor?.value === 'string'
        ? descriptor.value
        : descriptor?.get !== undefined && descriptor.get === nativeStackGetter
          ? Reflect.apply(descriptor.get, error, [])
          : undefined;
    if (typeof stack !== 'string' || stack.length > MAX_STACK_LENGTH) return [];
    const names: string[] = [];
    for (const line of stack.split('\n').slice(1)) {
      if (names.length >= limit) break;
      const name = FRAME.exec(line)?.[1];
      if (name) names.push(name);
    }
    return names;
  } catch {
    // A stack formatter cannot replace the caller's original error handling.
    return [];
  }
}
