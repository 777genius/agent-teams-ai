import { managementValuesEqual } from '../management/identity.js';
import type { HostedTeam } from './MemberEntry.js';

interface TeamView {
  definition: HostedTeam['definition'];
  capture?: unknown;
  configurationRevision?: unknown;
  launchId?: unknown;
  operatorPrincipalId?: unknown;
}

/** Host moves a member's delivery and launch policy itself, so neither identifies the Team. */
const view = (team: TeamView) => ({
  definition: {
    ...team.definition,
    members: team.definition.members.map(
      ({ delivery: _delivery, launchPolicy: _launchPolicy, ...member }) => member
    ),
  },
  capture: team.capture,
  configurationRevision: team.configurationRevision,
  launchId: team.launchId,
  operatorPrincipalId: team.operatorPrincipalId,
});

/**
 * A live-roster member's Team view is rebuilt on every inventory read, so object identity cannot
 * prove it is the same Team. Same owner, scope and published definition do.
 */
export function sameRuntimeTeam(entry: HostedTeam, team: HostedTeam, captured: TeamView): boolean {
  return (
    entry === team ||
    (entry.owner === team.owner && managementValuesEqual(view(entry), view(captured)))
  );
}
