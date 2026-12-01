import type {
  InflightAccuracy,
  InflightAccuracyGeneration,
  InflightDisplayedProjection,
  RepositoryBoardSnapshot,
} from '@pr-monitor/core';

export interface BoardProjection extends InflightAccuracyGeneration {
  readonly accuracy: InflightAccuracy;
}

/** A host descriptor binds the original DTO to one immutable, authorized projection. */
export interface ObservedBoardSnapshot extends RepositoryBoardSnapshot {
  readonly projection?: BoardProjection;
}

export interface ProjectionObservation extends InflightDisplayedProjection {
  readonly contextId: string;
  readonly projectId: string;
}

export function isProjectionObservation(value: unknown): value is ProjectionObservation {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.generation === 'string' &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(item.generation) &&
    typeof item.algorithm === 'string' &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(item.algorithm) &&
    typeof item.effectiveAt === 'number' &&
    Number.isSafeInteger(item.effectiveAt) &&
    item.effectiveAt > 0 &&
    typeof item.displayedAt === 'number' &&
    Number.isSafeInteger(item.displayedAt) &&
    item.displayedAt >= item.effectiveAt &&
    Array.isArray(item.prs) &&
    item.prs.length <= 1000 &&
    item.prs.every((number) => Number.isSafeInteger(number) && Number(number) > 0) &&
    new Set(item.prs).size === item.prs.length
  );
}
