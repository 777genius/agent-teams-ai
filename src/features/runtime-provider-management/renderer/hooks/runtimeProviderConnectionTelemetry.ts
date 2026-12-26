import {
  classifyAnalyticsError,
  elapsedMsSince,
  recordProviderConnectionEnd,
} from '@renderer/analytics/productAnalytics';

import { isProviderConnectCancellation } from './runtimeProviderManagementInternals';

import type {
  RuntimeProviderManagementRuntimeId,
  RuntimeProviderSetupMethodDto,
} from '../../contracts';
import type { AnalyticsProviderConnectionIntent } from '@renderer/analytics/productAnalytics';

/** Request-local telemetry shares its captured metadata and the hook's actual cancellation set. */
export function createRuntimeProviderConnectRecorder(
  input: Omit<
    Parameters<typeof recordRuntimeProviderConnectFailure>[0],
    'error' | 'previouslyCancelled'
  > & {
    readonly oauthOperationId: string | null;
    readonly cancelledOperationIds: ReadonlySet<string>;
    isScopeCurrent(): boolean;
  }
) {
  const { oauthOperationId, cancelledOperationIds, isScopeCurrent, ...telemetry } = input;
  const wasCancelled = () =>
    oauthOperationId !== null && cancelledOperationIds.has(oauthOperationId);
  const recordUnsuccessfulConnection = (error: unknown): boolean =>
    recordRuntimeProviderConnectFailure({
      ...telemetry,
      error,
      previouslyCancelled: wasCancelled(),
    });
  const recordOriginalCancellation = (error: unknown): void => {
    if (wasCancelled() && isScopeCurrent()) recordUnsuccessfulConnection(error);
  };
  const recordSuccessfulConnection = (verifiedModelId: string | null | undefined): void =>
    recordRuntimeProviderConnectSuccess({ ...telemetry, verifiedModelId });
  return { recordUnsuccessfulConnection, recordOriginalCancellation, recordSuccessfulConnection };
}

/** Preserve the existing cancellation classification and connection telemetry around the original request. */
export function recordRuntimeProviderConnectFailure(input: {
  readonly error: unknown;
  readonly runtime: RuntimeProviderManagementRuntimeId;
  readonly provider: string;
  readonly method: RuntimeProviderSetupMethodDto;
  readonly previouslyCancelled: boolean;
  readonly intent: AnalyticsProviderConnectionIntent;
  readonly startedAtMs: number;
}): boolean {
  const cancelled =
    input.method === 'oauth' &&
    (input.previouslyCancelled || isProviderConnectCancellation(input.error));
  recordProviderConnectionEnd({
    runtime: input.runtime,
    provider: input.provider,
    authMethod: input.method,
    connectionIntent: input.intent,
    outcome: cancelled ? 'cancelled' : 'failed',
    errorClass: cancelled
      ? 'none'
      : input.error == null
        ? 'unknown'
        : classifyAnalyticsError(input.error),
    durationMs: elapsedMsSince(input.startedAtMs),
  });
  return cancelled;
}

export function recordRuntimeProviderConnectSuccess(input: {
  readonly runtime: RuntimeProviderManagementRuntimeId;
  readonly provider: string;
  readonly method: RuntimeProviderSetupMethodDto;
  readonly intent: AnalyticsProviderConnectionIntent;
  readonly startedAtMs: number;
  readonly verifiedModelId: string | null | undefined;
}): void {
  recordProviderConnectionEnd({
    runtime: input.runtime,
    provider: input.provider,
    authMethod: input.method,
    connectionIntent: input.intent,
    outcome: input.verifiedModelId ? 'verified' : 'connected_unverified',
    errorClass: 'none',
    durationMs: elapsedMsSince(input.startedAtMs),
  });
}
