import type {
  CapturedTeamReadiness,
  CreatedTeamReadiness,
  TeamProviderId,
  TeamProvisioningSupportDiagnostic,
} from '@shared/types';

export type ProvisioningProviderCheckStatus = 'pending' | 'checking' | 'ready' | 'notes' | 'failed';
export type ProvisioningPrepareState = 'idle' | 'loading' | 'ready' | 'failed';

export interface ProvisioningProviderCheck {
  createdTeamReadiness?: CreatedTeamReadiness;
  createdTeamDraftSignature?: string;
  capturedTeamReadiness?: CapturedTeamReadiness;
  capturedTeamDraftSignature?: string;
  providerId: TeamProviderId;
  status: ProvisioningProviderCheckStatus;
  backendSummary?: string | null;
  details: string[];
  experimentalOverrideAvailable?: boolean;
  supportDiagnostics?: TeamProvisioningSupportDiagnostic[];
  /** A ready result being re-verified, e.g. after its Host proof lapsed. Cleared by its outcome. */
  refreshing?: boolean;
  /** Epoch ms of the last status change and how long the previous 'checking' phase lasted (debug DOM only). */
  statusSince?: number;
  lastCheckMs?: number;
}

export function updateProviderCheck(
  checks: ProvisioningProviderCheck[],
  providerId: TeamProviderId,
  patch: Partial<ProvisioningProviderCheck>
): ProvisioningProviderCheck[] {
  return checks.map((check) => {
    if (check.providerId !== providerId) return check;
    const nextCheck = { ...check, ...patch };
    if (patch.status !== undefined && patch.status !== check.status) {
      const now = Date.now();
      if (check.status === 'checking' && check.statusSince !== undefined) {
        nextCheck.lastCheckMs = now - check.statusSince;
      }
      nextCheck.statusSince = now;
    }
    if (Object.hasOwn(patch, 'status') && !Object.hasOwn(patch, 'createdTeamReadiness')) {
      delete nextCheck.createdTeamReadiness;
      delete nextCheck.createdTeamDraftSignature;
    }
    if (Object.hasOwn(patch, 'status') && !Object.hasOwn(patch, 'capturedTeamReadiness')) {
      delete nextCheck.capturedTeamReadiness;
      delete nextCheck.capturedTeamDraftSignature;
    }
    // Progress that stays ready keeps re-verifying; any other status or a final result ends it.
    if (
      Object.hasOwn(patch, 'status') &&
      !Object.hasOwn(patch, 'refreshing') &&
      (patch.status !== 'ready' ||
        Object.hasOwn(patch, 'capturedTeamReadiness') ||
        Object.hasOwn(patch, 'createdTeamReadiness'))
    ) {
      delete nextCheck.refreshing;
    }
    if (Object.hasOwn(patch, 'status') && !Object.hasOwn(patch, 'experimentalOverrideAvailable')) {
      delete nextCheck.experimentalOverrideAvailable;
    }
    return nextCheck;
  });
}

export function failIncompleteProviderChecks(
  checks: ProvisioningProviderCheck[],
  detail: string
): ProvisioningProviderCheck[] {
  return checks.map((check) => {
    if (check.status === 'ready' || check.status === 'notes' || check.status === 'failed') {
      return check;
    }
    const nextCheck = {
      ...check,
      status: 'failed' as const,
      details: check.details.length > 0 ? check.details : [detail],
    };
    delete nextCheck.experimentalOverrideAvailable;
    delete nextCheck.capturedTeamReadiness;
    delete nextCheck.capturedTeamDraftSignature;
    delete nextCheck.createdTeamReadiness;
    delete nextCheck.createdTeamDraftSignature;
    return nextCheck;
  });
}

export function alignProvisioningChecks(
  existingChecks: ProvisioningProviderCheck[],
  providerIds: TeamProviderId[]
): ProvisioningProviderCheck[] {
  const existingByProviderId = new Map(
    existingChecks.map((check) => [check.providerId, check] as const)
  );
  return providerIds.map(
    (providerId) =>
      existingByProviderId.get(providerId) ?? {
        providerId,
        status: 'pending',
        backendSummary: null,
        details: [],
      }
  );
}

/**
 * True when every launch blocker belongs to a ready check that is only being re-verified:
 * the lapsed proof blocks submission, but nothing has failed, so the form stays neutral.
 */
export function isProviderAuthorityRefreshing(
  blockers: readonly { providerId: TeamProviderId }[],
  checks: readonly ProvisioningProviderCheck[]
): boolean {
  return (
    blockers.length > 0 &&
    blockers.every(
      (blocker) =>
        checks.find((check) => check.providerId === blocker.providerId)?.refreshing === true
    )
  );
}
