import { captureNativeOpenCodeProviderOrigin } from '../adapters/providers/NativeOpenCodeProviderOrigin.js';
import { NativeManagedModelAdmissionHold } from '../team/contracts.js';
import { isManagedOpenCodeGatewayProviderId } from './managedOpenCodeProviderId.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';

export type NativeMemberAllocationGuard = (current?: RuntimeMemberProfile) => void;

/** Managed/unknown routes need Gateway admission; a same-shaped ordinary source keeps its exact guard. */
export function assertNativeMemberAllocationAllowed(
  profile: RuntimeMemberProfile
): NativeMemberAllocationGuard {
  if (
    profile.provider !== 'opencode' ||
    !isManagedOpenCodeGatewayProviderId(profile.nativeOptions.providerId)
  )
    return () => {};
  try {
    const original = captureNativeOpenCodeProviderOrigin(profile);
    let lost = false;
    return (current = profile) => {
      try {
        if (lost || current.provider !== 'opencode') throw new NativeManagedModelAdmissionHold();
        original(current);
      } catch {
        lost = true;
        throw new NativeManagedModelAdmissionHold();
      }
    };
  } catch {
    throw new NativeManagedModelAdmissionHold();
  }
}
