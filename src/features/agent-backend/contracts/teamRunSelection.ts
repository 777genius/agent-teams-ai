/** Bounded application run selection, including its encoded original identity tuple. */
export const HOST_TEAM_RUN_ID_MAX_LENGTH = 16_384;

const prefix = 'host-run:';
const valid = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && !value.includes('\0');

/** Application identities only; no owner roots or native session/process selectors. */
export function hostTeamRunId(handleId: string, launchId: string, rosterRevision: string): string {
  if (![handleId, launchId, rosterRevision].every(valid)) throw new Error('Invalid Host run');
  return prefix + encodeURIComponent(JSON.stringify([handleId, launchId, rosterRevision]));
}

/** Launch facts that select one Host run; `rosterRevision` is the launch's current roster. */
export interface HostTeamRunLaunch {
  launchId: string;
  rosterRevision: string;
  admission?: { sourceRosterRevision: string };
}

/**
 * A run is the roster the launch was admitted with. Live membership changes and member
 * actions move the current roster revision but keep the run; unadmitted launches fall back.
 */
const hostTeamRunRosterRevision = (launch: HostTeamRunLaunch): string =>
  launch.admission?.sourceRosterRevision ?? launch.rosterRevision;

/** The only way to build a run ID from a launch view. */
export const hostLaunchRunId = (handleId: string, launch: HostTeamRunLaunch): string =>
  hostTeamRunId(handleId, launch.launchId, hostTeamRunRosterRevision(launch));

/** Whether a launch view still observes the selected run (not whether its roster is unchanged). */
export const matchesHostTeamRun = (
  run: Pick<ReturnType<typeof parseHostTeamRunId>, 'launchId' | 'rosterRevision'>,
  launch: HostTeamRunLaunch
): boolean =>
  run.launchId === launch.launchId && run.rosterRevision === hostTeamRunRosterRevision(launch);

/** Reserve malformed selections too, so they never fall through to a legacy run. */
export const isHostTeamRunId = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith(prefix);

export function parseHostTeamRunId(value: string): {
  handleId: string;
  launchId: string;
  rosterRevision: string;
} {
  if (!isHostTeamRunId(value) || value.length > HOST_TEAM_RUN_ID_MAX_LENGTH)
    throw new Error('Invalid Host run');
  const tuple: unknown = JSON.parse(decodeURIComponent(value.slice(prefix.length)));
  if (!Array.isArray(tuple) || tuple.length !== 3 || !tuple.every(valid))
    throw new Error('Invalid Host run');
  const [handleId, launchId, rosterRevision] = tuple as [string, string, string];
  if (hostTeamRunId(handleId, launchId, rosterRevision) !== value)
    throw new Error('Invalid Host run');
  return { handleId, launchId, rosterRevision };
}
