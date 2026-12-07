import {
  emptyInflightEstimateLog,
  INFLIGHT_ACCURACY_ALGORITHM,
  trackInflightAccuracy,
} from '@pr-monitor/core';

import type { ProductionTargetConfig } from '../../contracts';
import type {
  ObservedBoardSnapshot,
  ProjectionObservation,
} from '../../contracts/observedAccuracy';
import type {
  InflightAccuracy,
  InflightAccuracyFrame,
  InflightEstimateLog,
  RepositoryBoardSnapshot,
} from '@pr-monitor/core';

export interface AccuracyAccess {
  readonly signal: AbortSignal;
  readonly current: () => boolean;
}
export interface AccuracyPersistence {
  read(key: string, access: AccuracyAccess): Promise<InflightEstimateLog | null>;
  write(key: string, log: InflightEstimateLog, access: AccuracyAccess): Promise<void>;
  remove(key: string): Promise<void>;
}
export interface AccuracySession {
  publish(
    board: RepositoryBoardSnapshot,
    target: ProductionTargetConfig | null,
    access: AccuracyAccess
  ): Promise<ObservedBoardSnapshot>;
  observe(
    observation: ProjectionObservation,
    access: AccuracyAccess
  ): Promise<InflightAccuracy | null>;
  invalidate(): void;
  forget(repositoryId?: string): Promise<void>;
}

function assertCurrent(access: AccuracyAccess) {
  if (access.signal.aborted || !access.current()) throw new Error('Board observation retired.');
}

/** Only this lease's published immutable generation may acknowledge displayed estimates. */
export function createAccuracySession(options: {
  scope: string;
  persistence: AccuracyPersistence;
  identity: (text: string) => string;
  generation: () => string;
  now: () => number;
}): AccuracySession {
  let frame: InflightAccuracyFrame | null = null;
  let frameAbort = new AbortController();
  let log = emptyInflightEstimateLog();
  let key: string | null = null;
  let writes: Promise<unknown> = Promise.resolve();
  const serial = <T>(operation: () => Promise<T>): Promise<T> => {
    const pending = writes.then(operation, operation);
    writes = pending.catch(() => undefined);
    return pending;
  };
  const invalidate = () => {
    frame = null;
    frameAbort.abort();
  };
  async function apply(
    next: InflightAccuracyFrame,
    access: AccuracyAccess,
    observation?: ProjectionObservation
  ) {
    assertCurrent(access);
    if (frame !== next) return null;
    const guarded = {
      signal: AbortSignal.any([access.signal, frameAbort.signal]),
      current: () => access.current() && frame === next,
    };
    const nextKey = options.identity(JSON.stringify([options.scope, next.board.repositoryId]));
    if (key !== nextKey) {
      const loaded = await options.persistence.read(nextKey, guarded).catch(() => null);
      assertCurrent(guarded);
      key = nextKey;
      log = loaded ?? emptyInflightEstimateLog();
    }
    const result = trackInflightAccuracy(log, next, options.now(), observation);
    const changed =
      JSON.stringify([log.open, log.scored, log.sampled]) !==
      JSON.stringify([result.log.open, result.log.scored, result.log.sampled]);
    if (changed) {
      try {
        await options.persistence.write(nextKey, result.log, guarded);
      } catch {
        key = null;
        assertCurrent(guarded);
        return null;
      }
    }
    try {
      assertCurrent(guarded);
    } catch (error) {
      // Atomic publication may have committed before this frame was retired.
      // Reload that durable log instead of overwriting it from an older in-memory copy.
      key = null;
      throw error;
    }
    log = result.log;
    return result.accuracy;
  }
  return {
    publish(board, target, access) {
      assertCurrent(access);
      invalidate();
      frameAbort = new AbortController();
      const next: InflightAccuracyFrame = {
        board: structuredClone(board),
        generation: options.generation(),
        effectiveAt: Date.parse(board.generatedAt),
        algorithm: INFLIGHT_ACCURACY_ALGORITHM,
        target: target
          ? { key: options.identity(JSON.stringify(target)), environment: target.environment }
          : null,
      };
      frame = next;
      return serial(async () => {
        const accuracy = await apply(next, access);
        assertCurrent(access);
        if (frame !== next) throw new Error('Board observation superseded.');
        return {
          ...structuredClone(next.board),
          projection: {
            generation: next.generation,
            effectiveAt: next.effectiveAt,
            algorithm: next.algorithm,
            accuracy: accuracy ?? { live: null, checks: null },
          },
        };
      });
    },
    observe(observation, access) {
      const currentFrame = frame;
      if (
        !currentFrame ||
        observation.generation !== currentFrame.generation ||
        observation.algorithm !== currentFrame.algorithm ||
        observation.effectiveAt !== currentFrame.effectiveAt
      )
        return Promise.resolve(null);
      return serial(() => apply(currentFrame, access, observation));
    },
    invalidate,
    async forget(repositoryId) {
      invalidate();
      const previous =
        key ??
        (repositoryId ? options.identity(JSON.stringify([options.scope, repositoryId])) : null);
      key = null;
      log = emptyInflightEstimateLog();
      if (previous) await options.persistence.remove(previous);
    },
  };
}
