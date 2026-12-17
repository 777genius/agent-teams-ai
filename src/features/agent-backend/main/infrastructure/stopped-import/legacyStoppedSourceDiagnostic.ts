import { LEGACY_EMPTY_WORK_SYNC_FAILURE_STAGES } from './legacyStoppedSourceDiagnosticContract.js';

import type { LegacyStoppedSourceDiagnosticBoundary } from './legacyStoppedSourceDiagnosticContract.js';

export interface LegacyStoppedNativeCustodyFacts {
  readonly launchAbsent: boolean;
  readonly nativeIdentityEmpty: boolean;
  readonly originalReleasePresent: boolean;
  readonly firstBlockingArtifact: 'not-read' | 'work-sync' | 'other-native';
  readonly emptyWorkSyncStage?: (typeof LEGACY_EMPTY_WORK_SYNC_FAILURE_STAGES)[number];
}
interface SourceObservation {
  boundary: LegacyStoppedSourceDiagnosticBoundary;
  nativeCustody?: LegacyStoppedNativeCustodyFacts;
}
const boundaries = new WeakMap<object, Readonly<SourceObservation> | undefined>();

function nativeCustodyFacts(value: unknown): LegacyStoppedNativeCustodyFacts | undefined {
  try {
    if (!value || typeof value !== 'object') return;
    const own = (key: string): unknown => {
      const field = Object.getOwnPropertyDescriptor(value, key);
      return field && 'value' in field ? field.value : undefined;
    };
    const launchAbsent = own('launchAbsent');
    const nativeIdentityEmpty = own('nativeIdentityEmpty');
    const originalReleasePresent = own('originalReleasePresent');
    const firstBlockingArtifact = own('firstBlockingArtifact');
    const emptyWorkSyncStage = own(
      'emptyWorkSyncStage'
    ) as LegacyStoppedNativeCustodyFacts['emptyWorkSyncStage'];
    if (
      typeof launchAbsent !== 'boolean' ||
      typeof nativeIdentityEmpty !== 'boolean' ||
      typeof originalReleasePresent !== 'boolean' ||
      (firstBlockingArtifact !== 'not-read' &&
        firstBlockingArtifact !== 'work-sync' &&
        firstBlockingArtifact !== 'other-native') ||
      (emptyWorkSyncStage !== undefined &&
        (firstBlockingArtifact !== 'work-sync' ||
          !LEGACY_EMPTY_WORK_SYNC_FAILURE_STAGES.includes(emptyWorkSyncStage)))
    )
      return;
    return Object.freeze({
      launchAbsent,
      nativeIdentityEmpty,
      originalReleasePresent,
      firstBlockingArtifact,
      ...(emptyWorkSyncStage === undefined ? {} : { emptyWorkSyncStage }),
    });
  } catch {
    return;
  }
}

/** Private observation on the original error; never mutate a source or error record. */
export function rememberLegacyStoppedSourceBoundary(
  error: object,
  boundary: LegacyStoppedSourceDiagnosticBoundary,
  nativeCustody?: unknown
): void {
  try {
    // A reused error cannot identify one describe call. Keep it ambiguous thereafter,
    // including when two callers defer observing the same original rejection.
    const reused = boundaries.has(error);
    boundaries.set(error, undefined);
    if (reused) return;
    const facts = boundary === 'native-release' ? nativeCustodyFacts(nativeCustody) : undefined;
    boundaries.set(error, Object.freeze({ boundary, ...(facts ? { nativeCustody: facts } : {}) }));
  } catch {
    // Missing diagnostic data cannot replace the original refusal.
  }
}

export function readLegacyStoppedSourceBoundary(
  error: unknown
): LegacyStoppedSourceDiagnosticBoundary | undefined {
  return error && typeof error === 'object' ? boundaries.get(error)?.boundary : undefined;
}

export function readLegacyStoppedNativeCustody(
  error: unknown
): LegacyStoppedNativeCustodyFacts | undefined {
  return error && typeof error === 'object' ? boundaries.get(error)?.nativeCustody : undefined;
}
