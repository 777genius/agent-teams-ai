import { RuntimeOwnerError } from '../runtime/contracts.js';
import { runtimeDigest } from '../runtime/identity.js';
import { displayCurrent, inDisplayRead } from './displayReadCache.js';
import type { MemberEntry } from './MemberEntry.js';
import type { RuntimeSessionRecord } from '../runtime/contracts.js';
import type { CapturedProviderCurrent } from '../team/TeamOwner.js';

/** Original transition authority ends only at this exact target's allocation commit.
 * Target lifetime uses its own grant; retained callbacks never follow a mutable entry. */
export function captureMemberProviderAuthority(options: {
  entry: MemberEntry;
  request: MemberEntry['config'];
  profileId: string;
  hostIncarnation: string;
  assertAllocation?: () => void;
  /** Original writer lease, required by the production factory before sharing a Team fence. */
  assertWriter?(): void;
  /** Closed Team operation; a denied/corrupt source must throw, never return legacy applicability. */
  assertProviderAuthority?(onCurrent?: CapturedProviderCurrent): 'current' | 'roster-not-applicable';
  beforeTeamAuthority?: () => void;
  assertCurrent(): void;
  readRuntime(): { record: RuntimeSessionRecord | undefined; attached: boolean };
}) {
  const { entry, assertWriter, beforeTeamAuthority } = options;
  const original = {
    team: entry.team,
    binding: runtimeDigest(entry.binding),
    delivery: runtimeDigest(entry.delivery),
    profileJSON: JSON.stringify(entry.profile),
    config: runtimeDigest(entry.config),
    openConfig: runtimeDigest(options.request),
    principalId: entry.profile.principalId,
    fingerprint: runtimeDigest({ profileId: options.profileId, config: options.request }),
  };
  function assertOriginal() {
    if (
      entry.team !== original.team ||
      runtimeDigest(entry.binding) !== original.binding ||
      runtimeDigest(entry.delivery) !== original.delivery ||
      JSON.stringify(entry.profile) !== original.profileJSON ||
      runtimeDigest(entry.config) !== original.config ||
      entry.profile.principalId !== original.principalId
    )
      throw new RuntimeOwnerError('forbidden');
  }
  // No Runtime lookup here: called inside Runtime/Team fences as well as native callbacks.
  function assertCapturedCurrent() {
    options.assertCurrent();
    assertOriginal();
  }
  function checkCurrent() {
    assertCapturedCurrent();
    if (
      !entry.team.owner.authorizeMemberBinding(entry.binding, 'admit') ||
      !entry.team.owner.authorizeRuntimeAccess(original.principalId, entry.binding, 'control')
    )
      throw new RuntimeOwnerError('forbidden');
  }
  function assertCurrent(onCurrent?: CapturedProviderCurrent) {
    // Never enter a different Team's lock through a replaced mutable entry.
    assertOriginal();
    // A replaced store root must be refused before even publishing a lock there.
    assertWriter?.();
    beforeTeamAuthority?.();
    assertOriginal();
    if (assertWriter && options.assertProviderAuthority) {
      const authority = onCurrent ? options.assertProviderAuthority(onCurrent) : options.assertProviderAuthority();
      if (authority === 'current') return;
      if (authority !== 'roster-not-applicable') throw new RuntimeOwnerError('forbidden');
    }
    // Preserve the original direct writer composition; production fallback uses
    // the provider-only shared fence after its separate availability prelude.
    if (assertWriter && !beforeTeamAuthority) {
      original.team.owner.withLaunchAuthority(original.principalId, 'read', checkCurrent);
      return;
    }
    if (!beforeTeamAuthority) assertCapturedCurrent();
    if (!original.team.owner.authorizeRuntimeAccess(
      original.principalId, entry.binding, 'provider',
      beforeTeamAuthority ? assertCapturedCurrent : undefined
    )) throw new RuntimeOwnerError('forbidden');
  }
  function isCurrent() {
    if (inDisplayRead()) {
      // Readiness polled by a display read reuses this exact authority's recent full verdict.
      try {
        assertOriginal();
        assertWriter?.();
      } catch {
        return false;
      }
      return displayCurrent(original, 'member-provider', () => assertCurrent(),
        entry.endpointExpiresAtMs);
    }
    try {
      assertCurrent();
      return true;
    } catch {
      return false;
    }
  }
  function read() {
    assertCurrent();
    const state = options.readRuntime(),
      record = state.record;
    if (
      !record ||
      record.profileId !== options.profileId ||
      record.hostIncarnation !== options.hostIncarnation ||
      runtimeDigest(record.binding) !== original.binding ||
      runtimeDigest(record.config) !== original.openConfig ||
      record.openFingerprint !== original.fingerprint ||
      record.sealed
    )
      throw new RuntimeOwnerError('hold');
    return { record, attached: state.attached };
  }
  function assertAllocatedCurrent() {
    const { record, attached } = read();
    if (
      record.phase !== 'allocated' ||
      record.custody !== 'owned' ||
      !attached ||
      !record.sessionRef
    )
      throw new RuntimeOwnerError('hold');
  }
  function canAllocate() {
    try {
      const { record, attached } = read();
      if (
        record.phase === 'allocated' &&
        record.custody === 'owned' &&
        attached &&
        record.sessionRef
      ) {
        assertCurrent();
        return true;
      }
      if (
        record.phase !== 'opening' ||
        record.custody !== 'unknown' ||
        attached ||
        !options.assertAllocation
      )
        return false;
      options.assertAllocation();
      assertCurrent();
      return true;
    } catch {
      return false;
    }
  }
  return Object.freeze({ assertCurrent, isCurrent, canAllocate, assertAllocatedCurrent });
}
