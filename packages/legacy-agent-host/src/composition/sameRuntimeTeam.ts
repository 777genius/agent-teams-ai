import { managementValuesEqual } from '../management/identity.js';
import type { HostedTeam } from './MemberEntry.js';

/**
 * A live-roster member's Team view is rebuilt on every inventory read, so object identity cannot
 * prove it is the same Team. Same owner, scope and published definition do.
 */
export function sameRuntimeTeam(
  entry: HostedTeam,
  team: HostedTeam,
  captured: { definition: unknown; capture: unknown; configurationRevision: unknown }
): boolean {
  return (
    entry === team ||
    (entry.owner === team.owner &&
      managementValuesEqual(
        {
          definition: entry.definition,
          capture: entry.capture,
          configurationRevision: entry.configurationRevision,
        },
        {
          definition: captured.definition,
          capture: captured.capture,
          configurationRevision: captured.configurationRevision,
        }
      ))
  );
}
