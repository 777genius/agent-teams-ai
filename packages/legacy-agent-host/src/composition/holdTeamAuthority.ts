import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { noteVerificationFailure } from '../adapters/fs/verificationPass.js';
import type { HostedTeam } from './MemberEntry.js';

/**
 * Run one synchronous Team-only check under one acquisition of this Team's authority lock
 * (TeamOwnerStore.holdAuthority): every Team fence of the namespace inside `check` joins the held
 * lock and stays a boundary of its own. `check` must never take a Runtime member lock (the lock
 * order is Runtime member -> Team), so it wraps only Team reads, never a Runtime check.
 */
export function holdTeamAuthority<T>(storageRoot: string, team: HostedTeam, check: () => T): T {
  let store: TeamOwnerStore;
  try {
    store = new TeamOwnerStore(storageRoot, team.definition.binding.teamName, {
      createNamespace: false,
    });
  } catch (error) {
    noteVerificationFailure(); // as the first Team fence of `check` would; holdAuthority notes its own
    throw error;
  }
  return store.holdAuthority(check);
}
