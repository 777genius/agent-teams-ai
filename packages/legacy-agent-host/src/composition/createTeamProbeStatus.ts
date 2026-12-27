import { TeamLaunchError } from '../team-launch/contracts.js';

import type { StoredModelProbe } from '../management/commandRecords.js';
import type { createTeamLaunchPreparationInputSchema } from '../team-registry/createLaunchContracts.js';
import type { TeamProbeManagement } from './captureTeamProbePreparation.js';

type CreationInput = ReturnType<typeof createTeamLaunchPreparationInputSchema.parse>;

/**
 * Lighter waiting read for one running Create model group, the Create twin of
 * `team.launch.probe.status`.
 *
 * It admits the caller's exact preparation input through the same owner, context and selection
 * binding the full read starts with, binds the polled command to one draft member's original
 * command, reads that original record once and asks only whether the live owner still runs that
 * unchanged row inside its lease. It recaptures no draft, source, profile, fingerprint or provider
 * target, so it can never carry a phase, outcome, digest or evidence. `running: false` grants
 * nothing: the caller reads the result through the full current read, the only route that projects
 * a terminal phase, readiness or the draft digest that submission later re-verifies.
 */
export function readCreateTeamProbeStatus(options: {
  probes: Pick<TeamProbeManagement['probes'], 'isRunningOriginal'>;
  commandId: string;
  input: CreationInput;
  probeCommand(preparationId: string, memberName: string): string;
  original(input: CreationInput, memberName: string): Readonly<StoredModelProbe> | null;
}): { commandId: string; running: boolean } {
  const { input, commandId } = options;
  const memberName = ['team-lead', ...input.draft.members.map((member) => member.name)].find(
    (name) => options.probeCommand(input.preparationId, name) === commandId
  );
  if (memberName === undefined) throw new TeamLaunchError('invalid', 'creation-probe-selection');
  const original = options.original(input, memberName);
  return {
    commandId,
    running: original !== null && options.probes.isRunningOriginal(original),
  };
}
