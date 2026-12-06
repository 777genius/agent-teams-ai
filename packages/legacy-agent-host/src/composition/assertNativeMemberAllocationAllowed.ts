import { NativeManagedModelAdmissionHold } from '../team/contracts.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';

/** Managed routes require the existing Desktop Gateway owner's source admission. */
export function assertNativeMemberAllocationAllowed(profile: RuntimeMemberProfile): void {
  // Inspect the compiled native provider, including an inherited qualified model.
  // Native member tools have no capability to pin or provision that recipient.
  if (profile.provider === 'opencode' && profile.nativeOptions.providerId.startsWith('gateway-'))
    throw new NativeManagedModelAdmissionHold();
}
