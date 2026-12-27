import type { TeamSummary } from '@shared/types';

/**
 * User-facing team label. Host teams use technical ids (`host-team:<uuid>`) as
 * `teamName`, so UI text must prefer the display name and fall back to the id
 * only when no summary is known yet.
 */
export function resolveTeamDisplayName(
  teamName: string,
  ...candidates: readonly (string | null | undefined)[]
): string {
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (trimmed) return trimmed;
  }
  return teamName;
}

/** Use the owner-observed name for Create validation, including after a stopped legacy import. */
export function resolveTeamCreateName(
  team: Pick<TeamSummary, 'teamName' | 'budgetTeamName'>
): string {
  return team.budgetTeamName ?? team.teamName;
}
