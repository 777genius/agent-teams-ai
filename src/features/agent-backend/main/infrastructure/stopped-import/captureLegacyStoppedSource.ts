import { createHash } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { getAppDataPath, getTasksBasePath, getTeamsBasePath } from '@main/utils/pathDecoder';

import { LegacyStoppedImportHold } from './createLegacyStoppedTeamSource';

import type { CapturedLegacyStoppedSource } from './createLegacyStoppedTeamSource';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** Names the legacy roots in use now; Teams of another root never match it. */
export const legacyStoppedSourceOwnerId = (contextId: string): string =>
  hash([contextId, getTeamsBasePath(), getTasksBasePath(), getAppDataPath()]);
/** A profile root may itself be a symlink (offloaded storage); the import reads through its real directory. */
const resolveRoot = (path: string): string => {
  const missing: string[] = [];
  for (let current = path; ; current = dirname(current)) {
    try {
      return join(realpathSync(current), ...missing);
    } catch {
      if (dirname(current) === current) return path;
      missing.unshift(basename(current));
    }
  }
};
/** Existing local service roots only; capture immutable directory identity before the first await. */
export function captureLegacyStoppedSource(
  teamName: string,
  contextId: string,
  current: () => boolean
): CapturedLegacyStoppedSource {
  const teams = getTeamsBasePath(),
    tasks = getTasksBasePath(),
    app = getAppDataPath(),
    realTeams = resolveRoot(teams),
    realTasks = resolveRoot(tasks),
    realApp = resolveRoot(app),
    team = join(realTeams, teamName);
  const identity = () => {
    const stat = lstatSync(team);
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw new LegacyStoppedImportHold('source-unreadable');
    return [stat.dev, stat.ino, stat.birthtimeMs];
  };
  const original = identity(),
    sourceOwnerId = legacyStoppedSourceOwnerId(contextId);
  return {
    sourceOwnerId,
    sourceId: hash([sourceOwnerId, teamName, original]),
    teamName,
    contextId,
    roots: [
      { category: 'team', path: team, configuredPath: join(teams, teamName) },
      { category: 'tasks', path: join(realTasks, teamName), configuredPath: join(tasks, teamName) },
      {
        category: 'attachments',
        path: join(realApp, 'attachments', teamName),
        configuredPath: join(app, 'attachments', teamName),
      },
      {
        category: 'task-attachments',
        path: join(realApp, 'task-attachments', teamName),
        configuredPath: join(app, 'task-attachments', teamName),
      },
      // Retained review history/evidence are also covered by the exhaustive team-root census.
      {
        category: 'history',
        path: join(team, 'review-decisions'),
        configuredPath: join(teams, teamName, 'review-decisions'),
      },
      {
        category: 'evidence',
        path: join(team, 'members'),
        configuredPath: join(teams, teamName, 'members'),
      },
    ],
    isCurrent: () => {
      try {
        return (
          current() &&
          getTeamsBasePath() === teams &&
          getTasksBasePath() === tasks &&
          getAppDataPath() === app &&
          resolveRoot(teams) === realTeams &&
          resolveRoot(tasks) === realTasks &&
          resolveRoot(app) === realApp &&
          JSON.stringify(identity()) === JSON.stringify(original)
        );
      } catch {
        return false;
      }
    },
  };
}
