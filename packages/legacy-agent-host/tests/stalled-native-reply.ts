import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;

/**
 * A full collection, so an abort link that is only followed weakly is already lost. It first
 * yields a macrotask: a WeakRef target stays alive until the job that created it ends.
 */
export async function collectGarbage(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  gc();
  gc();
}

/**
 * A native OpenCode reply that only the call's own abort signal can end. `received` resolves
 * once the call is in flight and `aborted` once that signal has ended the stalled reply.
 */
export function stalledNativeReply() {
  const received = Promise.withResolvers<void>();
  const aborted = Promise.withResolvers<void>();
  return {
    received: received.promise,
    aborted: aborted.promise,
    reply(signal: AbortSignal): Promise<Response> {
      received.resolve();
      return new Promise((_resolve, reject) => {
        const end = () => {
          aborted.resolve();
          reject(signal.reason);
        };
        if (signal.aborted) end();
        else signal.addEventListener('abort', end, { once: true });
      });
    },
  };
}

/** Resolves with `promise`, or fails with `message` once `ms` passed without it. */
export async function within<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
