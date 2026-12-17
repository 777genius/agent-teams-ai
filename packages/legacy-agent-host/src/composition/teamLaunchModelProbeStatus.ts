import { TeamLaunchError } from '../team-launch/contracts.js';
import {
  teamModelProbeLegacyIdentity,
  teamModelProbeSelectionSchema,
} from './teamLaunchModelProbe.js';

import type { TeamProbeManagement } from './captureTeamProbePreparation.js';
import type { RuntimeTeamCoordinator } from './RuntimeTeamCoordinator.js';

/**
 * Lighter waiting read for a running Launch dialog model check.
 *
 * It binds the caller's exact selection to its original record with the same locator, operator read
 * authority and record check the full read starts with, then asks only whether the live owner still
 * runs that record. It prepares no private recipe, fingerprint or provider target, so it can never
 * return an outcome. `running: false` grants nothing: the caller reads the result through the full
 * current read, the only route that projects a terminal phase or evidence.
 */
export async function readTeamModelProbeStatus(options: {
  runtime: Pick<RuntimeTeamCoordinator, 'captureLaunchModelProbe'>;
  management: Pick<TeamProbeManagement, 'probes'>;
  teamId: string;
  commandId: string;
  payload: unknown;
}): Promise<{ commandId: string; running: boolean }> {
  const input = teamModelProbeSelectionSchema.parse(options.payload);
  const owner = options.management.probes;
  const cleanup = await options.runtime.captureLaunchModelProbe(options.teamId, input, 'cancel');
  if (cleanup.profile !== null) throw new TeamLaunchError('invalid', 'probe-cleanup');
  if (
    !('assertOperationAuthority' in cleanup) ||
    typeof cleanup.assertOperationAuthority !== 'function'
  )
    throw new TeamLaunchError('invalid', 'probe-authority');
  cleanup.assertOperationAuthority('read');
  const original = owner.readPreparationContextual(
    options.commandId,
    cleanup.context,
    teamModelProbeLegacyIdentity(owner, options.commandId, cleanup)
  );
  return {
    commandId: options.commandId,
    running: original !== null && owner.isRunningOriginal(original),
  };
}
