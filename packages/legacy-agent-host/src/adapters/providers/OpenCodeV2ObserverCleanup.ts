import { performance } from 'node:perf_hooks';

type StopBranch = 'authority' | 'probe-refused' | 'native-confirm' | 'submit' |
  'observer-authority' | 'observer-failed' | 'observer-ended' | 'observer-abandoned' |
  'interaction' | 'interrupt' | 'readiness-control' | 'driver-close' | 'factory-open' | 'seal' | 'cleanup';
const stopObservationEvent = 'agent-teams:opencode-v2:owner-stop-initiated';

/** The first initiating call only; the original synchronous body seals before observers run. */
export function observeOpenCodeV2Stop(stop: () => Promise<boolean>): (branch?: StopBranch) => Promise<boolean> {
  let observed = false;
  return (branch = 'native-confirm') => {
    const first = !observed;
    observed = true;
    const result = stop();
    if (first) {
      try {
        const observers = process.rawListeners(stopObservationEvent);
        if (observers.length) {
          const value = Object.freeze({ branch, clock: 'host-monotonic',
            observedAtMs: Math.floor(performance.now()) });
          for (const observer of observers) {
            try { void Promise.resolve(Reflect.apply(observer, process, [value])).catch(() => undefined); }
            catch { /* Observer failures cannot change the original stop. */ }
          }
        }
      } catch { /* Passive reporting cannot replace physical cleanup or its Promise. */ }
    }
    return result;
  };
}

/**
 * Guards abandonment of a single-claim native V2 EventFeed observer.
 * A native close failure cannot bypass generator finalization, and the
 * captured physical-stop confirmation remains authoritative.
 */
export function guardOpenCodeV2ObserverCleanup<Event>(
  stream: AsyncGenerator<Event, void, unknown>,
  closeNativeFeed: () => Promise<unknown>,
  finishOwned: () => Promise<boolean>,
): AsyncGenerator<Event, void, unknown> {
  const finalizeAfterClose = <Result>(finalize: () => Promise<Result> | Result) =>
    finalizeOpenCodeV2ObserverAfterClose(closeNativeFeed, finalize);

  // return() queues behind pending next() and may skip finally before the
  // first next(); wake the private feed and stop the owner first.
  const underlyingReturn = stream.return.bind(stream);
  stream.return = async () => {
    const stopping = finishOwned();
    try {
      await finalizeAfterClose(() => underlyingReturn(undefined));
    } finally {
      if (!await stopping) throw new Error('opencode.v2.owner-cleanup-unknown');
    }
    return { done: true as const, value: undefined };
  };

  const underlyingThrow = stream.throw.bind(stream);
  stream.throw = async (error) => {
    const stopping = finishOwned();
    try {
      return await finalizeAfterClose(() => underlyingThrow(error));
    } finally {
      if (!await stopping)
        throw new Error('opencode.v2.owner-cleanup-unknown', { cause: error });
    }
  };
  return stream;
}

/**
 * Finalize a private single-claim iterator even when closing its native feed
 * rejects. The first close error is retained unless physical cleanup itself
 * is UNKNOWN (which the caller must report as the stronger custody failure).
 */
export async function finalizeOpenCodeV2ObserverAfterClose<Result>(
  closeNativeFeed: () => Promise<unknown>,
  finalize: () => Promise<Result> | Result,
): Promise<Result> {
  let closeFailure: { error: unknown } | undefined;
  try {
    await closeNativeFeed();
  } catch (error) {
    closeFailure = { error };
  }
  try {
    return await finalize();
  } finally {
    if (closeFailure) throw closeFailure.error;
  }
}
