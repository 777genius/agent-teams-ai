import { ManagementCommandError } from './commandRecords.js';
import { managementValuesEqual } from './identity.js';
import { PreparedManagementTarget } from './PreparedManagementTarget.js';
import type { ProviderManagementProfile } from './profile.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';

type Coordinates = { resourceId: string; directories: unknown };
type Waiter = { check(): void };
type Pending = {
  profile: ProviderManagementProfile;
  result: Promise<PreparedManagementTarget>;
  waiters: Set<Waiter>;
};

/** Prepared values are bounded by the coordinator's admitted profiles, never by request IDs. */
export class PreparedManagementTargets {
  private readonly prepared = new Map<string, PreparedManagementTarget>();
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly captureIdentity: () => CapturedHostFingerprintIdentity) {}

  current(profile: ProviderManagementProfile): PreparedManagementTarget {
    const original = this.prepared.get(profile.profileId);
    if (!original) throw new ManagementCommandError('held');
    original.assertMatches(profile);
    return original;
  }

  forSelection(profileId: string, configRevision: string): PreparedManagementTarget {
    const original = this.prepared.get(profileId);
    if (!original || original.target.configRevision !== configRevision)
      throw new ManagementCommandError('held');
    original.assertCurrent();
    return original;
  }

  async prepare(
    profile: ProviderManagementProfile,
    captureCoordinates: () => Coordinates,
    assertProfileCurrent: () => void,
    assertOperationCurrent: () => void
  ): Promise<PreparedManagementTarget> {
    let lost = false;
    const waiter: Waiter = { check: () => {
      if (lost) throw new ManagementCommandError('held');
      try { assertOperationCurrent(); } catch (error) { lost = true; throw error; }
    } };
    waiter.check();
    const ready = this.prepared.get(profile.profileId);
    if (ready) {
      ready.assertMatches(profile);
      waiter.check();
      return ready;
    }
    let pending = this.pending.get(profile.profileId);
    if (pending && !managementValuesEqual(pending.profile, profile))
      throw new ManagementCommandError('conflict');
    if (!pending) {
      assertProfileCurrent();
      const identity = this.captureIdentity();
      const originalCoordinates = structuredClone(captureCoordinates());
      const capturedProfile = structuredClone(profile);
      const lifetimeCurrent = () => {
        assertProfileCurrent();
        identity.assertCurrent();
        if (!managementValuesEqual(profile, capturedProfile) ||
            !managementValuesEqual(captureCoordinates(), originalCoordinates))
          throw new ManagementCommandError('held');
      };
      lifetimeCurrent();
      const waiters = new Set([waiter]);
      const preparationCurrent = () => {
        let live = false;
        for (const original of waiters) {
          try { original.check(); live = true; } catch { waiters.delete(original); }
        }
        if (!live) throw new ManagementCommandError('held');
      };
      const completion = Promise.withResolvers<PreparedManagementTarget>();
      pending = { profile: capturedProfile, result: completion.promise, waiters };
      this.pending.set(profile.profileId, pending);
      const originalPending = pending;
      void PreparedManagementTarget.create(capturedProfile, originalCoordinates,
        identity.value.fingerprintKdf, lifetimeCurrent, preparationCurrent).then(value => {
        value.assertCurrent();
        preparationCurrent();
        if (this.pending.get(profile.profileId) === originalPending)
          this.prepared.set(profile.profileId, value);
        completion.resolve(value);
      }).catch(error => { completion.reject(error); }).finally(() => {
        if (this.pending.get(profile.profileId) === originalPending)
          this.pending.delete(profile.profileId);
      });
    } else pending.waiters.add(waiter);
    try {
      const value = await pending.result;
      waiter.check();
      value.assertMatches(profile);
      return value;
    } finally {
      pending.waiters.delete(waiter);
    }
  }
}
