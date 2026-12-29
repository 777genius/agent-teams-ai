import { TeamOwnerError } from '../team/contracts.js';
import { rejectedChange } from './restoreMemberSession.js';
import { assertCapturedRosterCurrent } from './teamRoster.js';
import type { CheckpointAvailability } from '../runtime/checkpointContracts.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { MemberEntry, RuntimeMemberObservation } from './MemberEntry.js';

/** Safe, current app selection only. Native backing remains unverified until explicit restore. */
export function readMemberCheckpoints(
  entry: MemberEntry | RuntimeMemberObservation,
  runtime: Pick<RuntimeOwner, 'readCheckpoints' | 'readSession'>
): CheckpointAvailability & { memberId: string } {
  const unavailable = (reason: CheckpointAvailability['reason']) => ({
    memberId: entry.profile.memberId,
    sourceGeneration: entry.binding.generation,
    status: 'unavailable' as const,
    reason,
    nativeBacking: 'unverified' as const,
    checkpoints: [],
  });
  try {
    assertCapturedRosterCurrent(entry.team);
  } catch (error) {
    if (error instanceof TeamOwnerError && error.code === 'hold')
      return unavailable('configuration-changed');
    throw error;
  }
  if (runtime.readSession(entry.binding).attached) return unavailable('custody-unreleased');
  if (!Number.isSafeInteger(entry.profile.generation + 1))
    return unavailable('generation-conflict');
  if (rejectedChange(entry, runtime)) {
    // The change itself has nothing to continue; offer the exact checkpoint it started from.
    const { restore, restoreSource } = entry.selection!;
    const configRevision = restoreSource?.configRevision ?? entry.config.configRevision;
    const original = runtime.readCheckpoints(restore!.sourceBinding, {
      ...entry.config, configRevision, generation: entry.profile.generation + 1,
    });
    const checkpoints = original.checkpoints.filter((row) => row.reference === restore!.reference);
    if (!checkpoints.length) return unavailable('checkpoint-unavailable');
    return { ...original, memberId: entry.profile.memberId, sourceGeneration: entry.binding.generation,
      status: checkpoints[0]!.status, reason: checkpoints[0]!.reason, checkpoints };
  }
  return {
    memberId: entry.profile.memberId,
    ...runtime.readCheckpoints(entry.binding, {
      ...entry.config,
      generation: entry.profile.generation + 1,
    }),
  };
}
