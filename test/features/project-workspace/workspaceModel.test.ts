import {
  countProjectsTasks,
  indexProjectTasks,
  listTeamProjects,
  summarizeProjectScope,
  uniqueProjectPaths,
} from '@features/project-workspace/renderer/workspaceModel';
import { describe, expect, it } from 'vitest';

import type { GlobalTask, TeamSummary } from '@shared/types';

const alpha = 'C:/TEST/alpha';
const beta = 'C:/TEST/beta';
const worktree = 'C:/TEST/alpha-worktree';

const team = (name: string, patch: Partial<TeamSummary> = {}): TeamSummary => ({
  teamName: name,
  displayName: name,
  description: '',
  memberCount: 1,
  taskCount: 0,
  lastActivity: null,
  ...patch,
});
const builders = team('builders', {
  projectContextMode: 'per_project',
  projectPath: beta,
  projectHistoryContexts: [
    { executionTeamName: 'ptc-a', projectPath: alpha },
    { executionTeamName: 'ptc-b', projectPath: beta },
  ],
});
const reviewers = team('reviewers', { projectContextMode: 'shared', projectPath: alpha });

const task = (teamName: string, id: string, patch: Partial<GlobalTask> = {}): GlobalTask =>
  ({
    teamName,
    teamDisplayName: teamName,
    id,
    subject: id,
    status: 'pending',
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
    ...patch,
  }) as GlobalTask;

describe('project workspace', () => {
  it('keeps one team’s two projects apart and combines both teams inside Alpha', () => {
    const alphaTask = task('ptc-a', 'same-id', { status: 'in_progress' });
    const betaTask = task('ptc-b', 'same-id', { projectPath: alpha, status: 'completed' });
    const sharedTask = task('reviewers', 'shared', {
      projectPath: alpha,
      projectPathInferred: true,
    });
    const reviewTask = task('reviewers', 'review', { projectPath: worktree });
    const duplicate = { ...reviewTask };
    const deleted = task('reviewers', 'deleted', { projectPath: worktree, teamDeleted: true });
    const teams = [builders, reviewers];
    const index = indexProjectTasks(
      [alphaTask, betaTask, sharedTask, reviewTask, duplicate, deleted],
      teams
    );
    const paths = uniqueProjectPaths([alpha, 'c:\\test\\ALPHA\\', worktree, worktree]);
    const projectA = summarizeProjectScope(paths, index, teams);
    const projectB = summarizeProjectScope([beta], index, teams);

    expect(projectA.tasks.map(({ task }) => task)).toEqual([alphaTask, reviewTask]);
    expect(projectA.sharedTasks.map(({ task }) => task)).toEqual([sharedTask]);
    expect(new Set(projectA.rows.map(({ team }) => team.teamName))).toEqual(
      new Set(['builders', 'reviewers'])
    );
    expect(projectB.tasks.map(({ task }) => task)).toEqual([betaTask]);
    expect(projectB.sharedTasks).toEqual([]);
    expect(projectA.counts).toEqual({ pending: 1, inProgress: 1, completed: 0 });
    expect(countProjectsTasks(index).get('c:/test/alpha')).toEqual({
      pending: 0,
      inProgress: 1,
      completed: 0,
    });
    expect(listTeamProjects(builders).map((row) => row.executionTeamName)).toEqual([
      'ptc-a',
      'ptc-b',
    ]);
  });

  it('keeps case-distinct POSIX paths and similarly prefixed folders separate', () => {
    const teams = [reviewers];
    const scoped = task('reviewers', 'only-alpha', { projectPath: '/Projects/Alpha/' });
    const lower = task('reviewers', 'lowercase', { projectPath: '/Projects/alpha' });
    const neighbor = task('reviewers', 'neighbor', { projectPath: '/Projects/Alpha-two' });
    const index = indexProjectTasks([scoped, lower, neighbor], teams);
    expect(
      summarizeProjectScope(['/Projects/Alpha'], index, teams).tasks.map((entry) => entry.task)
    ).toEqual([scoped]);
  });
});
