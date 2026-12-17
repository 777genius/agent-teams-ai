import { getProjectWorkspacePathKey, incrementTaskStatus } from '@renderer/utils/pathNormalize';
import { isTeamTaskDeleted } from '@shared/utils/teamTaskState';

import type { TaskStatusCounts } from '@renderer/utils/pathNormalize';
import type { GlobalTask, TeamSummary } from '@shared/types';

export interface ProjectTeamRow {
  team: TeamSummary;
  projectPath: string;
  executionTeamName?: string;
}

export interface IndexedProjectTask {
  task: GlobalTask;
  teamName: string;
  projectPath?: string;
}

const EMPTY_COUNTS: TaskStatusCounts = { pending: 0, inProgress: 0, completed: 0 };

export function uniqueProjectPaths(paths: Iterable<string | undefined>): string[] {
  const distinct = new Map<string, string>();
  for (const raw of paths) {
    const path = raw?.trim();
    if (path && !distinct.has(getProjectWorkspacePathKey(path))) {
      distinct.set(getProjectWorkspacePathKey(path), path);
    }
  }
  return [...distinct.values()];
}

/** Source paths recorded on tasks and verified project histories are the authorities. */
export function indexProjectTasks(
  tasks: readonly GlobalTask[],
  teams: readonly TeamSummary[]
): IndexedProjectTask[] {
  const owners = new Map(
    teams.flatMap((team) =>
      (team.projectHistoryContexts ?? []).map(
        (context) =>
          [
            context.executionTeamName,
            { teamName: team.teamName, projectPath: context.projectPath },
          ] as const
      )
    )
  );
  const seen = new Set<string>();
  const indexed: IndexedProjectTask[] = [];
  for (const task of tasks) {
    if (task.teamDeleted || isTeamTaskDeleted(task)) continue;
    const key = JSON.stringify([task.teamName, task.id]);
    if (seen.has(key)) continue;
    seen.add(key);
    const owner = owners.get(task.teamName);
    indexed.push({
      task,
      teamName: owner?.teamName ?? task.teamName,
      projectPath:
        owner?.projectPath ??
        (task.projectPathInferred ? undefined : task.projectPath?.trim() || undefined),
    });
  }
  return indexed;
}

export function countProjectsTasks(
  tasks: readonly IndexedProjectTask[]
): Map<string, TaskStatusCounts> {
  const counts = new Map<string, TaskStatusCounts>();
  for (const { task, projectPath } of tasks) {
    if (!projectPath) continue;
    const key = getProjectWorkspacePathKey(projectPath);
    counts.set(key, incrementTaskStatus(counts.get(key) ?? EMPTY_COUNTS, task));
  }
  return counts;
}

export function summarizeProjectScope(
  paths: readonly string[],
  index: readonly IndexedProjectTask[],
  teams: readonly TeamSummary[]
) {
  const keys = new Set(paths.map(getProjectWorkspacePathKey));
  const tasks = index.filter(
    ({ projectPath }) => projectPath && keys.has(getProjectWorkspacePathKey(projectPath))
  );
  const tasksByTeam = new Map<string, string[]>();
  for (const { teamName, projectPath } of tasks) {
    if (!projectPath) continue;
    const pathsForTeam = tasksByTeam.get(teamName) ?? [];
    pathsForTeam.push(projectPath);
    tasksByTeam.set(teamName, pathsForTeam);
  }
  const rows = teams.flatMap((team) =>
    listTeamProjects(team, tasksByTeam.get(team.teamName) ?? []).filter(({ projectPath }) =>
      keys.has(getProjectWorkspacePathKey(projectPath))
    )
  );
  const teamNames = new Set([...rows.map(({ team }) => team.teamName), ...tasksByTeam.keys()]);
  return {
    tasks,
    counts: tasks.reduce((counts, { task }) => incrementTaskStatus(counts, task), EMPTY_COUNTS),
    rows,
    sharedTasks: index.filter(
      ({ teamName, projectPath }) => !projectPath && teamNames.has(teamName)
    ),
  };
}

export function listTeamProjects(
  team: TeamSummary,
  taskPaths: readonly string[] = []
): ProjectTeamRow[] {
  const contexts = new Map(
    (team.projectHistoryContexts ?? []).map((context) => [
      getProjectWorkspacePathKey(context.projectPath),
      context,
    ])
  );
  return uniqueProjectPaths([
    ...[...contexts.values()].map(({ projectPath }) => projectPath),
    team.projectPath,
    ...(team.projectPathHistory ?? []),
    ...taskPaths,
  ]).map((projectPath) => ({
    team,
    projectPath,
    executionTeamName: contexts.get(getProjectWorkspacePathKey(projectPath))?.executionTeamName,
  }));
}
