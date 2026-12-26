import { managementValuesEqual } from '../management/identity.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { normalizeBinding, runtimeDigest } from '../runtime/identity.js';
import type { OwnerState } from '../team/ownerState.js';
import type { HostedTeam } from './MemberEntry.js';

/**
 * runtimeReleaseCensus.ts captures the original Team allocations a historical
 * release proof must cover. A recreated Desktop profile can omit initial runtime
 * slots while the Team still retains launch registrations and removed members.
 * Those omissions cannot turn the remaining resources into an empty inventory.
 *
 * The census reads the owner's current and removed delivery bindings under its
 * control grant. Its closing check rereads the census and requires every exact
 * generation and launch registration to appear in the physically checked release
 * inventory. A changed census refuses the proof before a later definition edit.
 */

/**
 * captureRuntimeReleaseCensus captures the original allocations before a release
 * proof and returns its closing coverage check. Call the check only after every
 * retained launch and Runtime session has independently proved released; its
 * sets describe those checked originals, never permission to omit a resource.
 * The closing check also rereads the owner publication and refuses a changed
 * census, so a profile omission or an intervening allocation cannot grant release.
 */
export function captureRuntimeReleaseCensus(options: {
  team: HostedTeam; // original Team owner
  principalId: string; // control grant principal
  assertCurrent(): void; // Host authority check
}): (bindings: ReadonlySet<string>, launches: ReadonlySet<string>) => void {
  /**
   * read captures owner allocation identities under the original control grant.
   * Missing, changing or unfinished owner publications refuse the census instead
   * of becoming an empty resource inventory.
   */
  const read = () => {
    options.assertCurrent();
    return options.team.owner.withLaunchAuthority(
      options.principalId,
      'control',
      (_revision, original) => {
        const state = original.read<OwnerState>('state.json');
        if (
          !state ||
          !state.ready ||
          state.rosterProjection ||
          state.lifecycle?.cleanupPending ||
          state.lifecycle?.deletedAt
        )
          throw new RuntimeOwnerError('hold');
        const bindings = [...state.members, ...(state.removedMembers ?? [])].flatMap((member) => {
          if (!member.delivery) return [];
          const binding = normalizeBinding(member.delivery);
          if (
            binding.backendId !== state.binding.backendId ||
            binding.teamId !== state.binding.teamId
          )
            throw new RuntimeOwnerError('hold');
          return [runtimeDigest(binding)];
        });
        return { bindings, captures: structuredClone(state.runtimeCaptures ?? []) };
      }
    );
  };
  const before = read();
  return (bindings, launches) => {
    // A newly published allocation or an original outside the checked history keeps custody unknown;
    // neither an empty current roster nor a recreated profile supplies the missing release proof.
    if (
      !managementValuesEqual(read(), before) ||
      before.bindings.some((binding) => !bindings.has(binding)) ||
      before.captures.some((capture) => !launches.has(capture.launchId))
    )
      throw new RuntimeOwnerError('hold');
    options.assertCurrent();
  };
}
