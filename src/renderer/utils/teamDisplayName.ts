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
