import type { TeamProviderId, TeamProvisioningSupportDiagnostic } from '@shared/types';

export type ProvisioningProviderCheckStatus = 'pending' | 'checking' | 'ready' | 'notes' | 'failed';
export type ProvisioningPrepareState = 'idle' | 'loading' | 'ready' | 'failed';

export interface ProvisioningProviderCheck {
  providerId: TeamProviderId;
  status: ProvisioningProviderCheckStatus;
  backendSummary?: string | null;
  details: string[];
  experimentalOverrideAvailable?: boolean;
  supportDiagnostics?: TeamProvisioningSupportDiagnostic[];
}

function sameItems<T>(left: readonly T[] | undefined, right: readonly T[] | undefined): boolean {
  return (
    left === right ||
    (left != null &&
      right != null &&
      left.length === right.length &&
      left.every((item, index) => item === right[index]))
  );
}

/** Preserve state identity when a repeated preflight produces the same visible checks. */
export function retainEqualProvisioningChecks(
  previous: ProvisioningProviderCheck[],
  next: ProvisioningProviderCheck[]
): ProvisioningProviderCheck[] {
  return previous.length === next.length &&
    previous.every((check, index) => {
      const other = next[index];
      return (
        other != null &&
        check.providerId === other.providerId &&
        check.status === other.status &&
        check.backendSummary === other.backendSummary &&
        check.experimentalOverrideAvailable === other.experimentalOverrideAvailable &&
        sameItems(check.details, other.details) &&
        sameItems(check.supportDiagnostics, other.supportDiagnostics)
      );
    })
    ? previous
    : next;
}

export function retainEqualProvisioningWarnings(previous: string[], next: string[]): string[] {
  return sameItems(previous, next) ? previous : next;
}

export function updateProviderCheck(
  checks: ProvisioningProviderCheck[],
  providerId: TeamProviderId,
  patch: Partial<ProvisioningProviderCheck>
): ProvisioningProviderCheck[] {
  return checks.map((check) => {
    if (check.providerId !== providerId) return check;
    const nextCheck = { ...check, ...patch };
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
