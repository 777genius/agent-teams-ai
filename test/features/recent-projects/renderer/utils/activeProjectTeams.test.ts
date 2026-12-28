import { buildActiveTeamsByProject } from '@features/recent-projects/renderer/utils/activeProjectTeams';
import { describe, expect, it } from 'vitest';

import type { TeamSummary } from '@shared/types';

function makeTeamSummary(
  overrides: Partial<TeamSummary> & Pick<TeamSummary, 'teamName' | 'displayName'>
): TeamSummary {
  return {
    ...overrides,
    description: overrides.description ?? '',
    memberCount: overrides.memberCount ?? 0,
    taskCount: overrides.taskCount ?? 0,
    lastActivity: overrides.lastActivity ?? null,
    teamName: overrides.teamName,
    displayName: overrides.displayName,
  };
}

describe('buildActiveTeamsByProject', () => {
  it('keeps the first recently ready team visible before aliveList catches up', () => {
    const team = makeTeamSummary({
      teamName: 'ready-team',
      displayName: 'Ready',
      projectPath: '/TEST/ready',
    });
    const result = buildActiveTeamsByProject({
      teams: [team],
      aliveTeamNames: [],
      provisioningTeamNames: [],
      provisioningSnapshotByTeam: {},
      provisioningProgressForTeam: () =>
        ({
          state: 'ready',
          projectPath: '/TEST/ready',
          updatedAt: new Date().toISOString(),
        }) as never,
    });
    expect(result.get('/TEST/ready')).toEqual([team]);
    expect(
      buildActiveTeamsByProject({
        teams: [team],
        aliveTeamNames: [],
        provisioningTeamNames: [],
        provisioningSnapshotByTeam: {},
      }).size
    ).toBe(0);
  });

  it.each(['cancelled', 'disconnected'] as const)('does not list a %s team from a stale alive cache', (state) => {
    const team = makeTeamSummary({ teamName: 'demo', displayName: 'Demo', projectPath: '/TEST/project' });
    const result = buildActiveTeamsByProject({ teams: [team], aliveTeamNames: ['demo'],
      provisioningTeamNames: [], provisioningSnapshotByTeam: {},
      provisioningProgressForTeam: () => ({ state, projectPath: '/TEST/project', updatedAt: new Date().toISOString() }) as never });
    expect(result.size).toBe(0);
  });

  it('treats provisioning-active existing teams as active before aliveList catches up', () => {
    const lintai = makeTeamSummary({
      teamName: 'signal-ops-3',
      displayName: 'signal-ops-3',
      projectPath: '/Users/test/lintai',
    });

    const teamsByProject = buildActiveTeamsByProject({
      teams: [lintai],
      aliveTeamNames: [],
      provisioningTeamNames: ['signal-ops-3'],
      provisioningSnapshotByTeam: {},
    });

    expect(teamsByProject.get('/Users/test/lintai')).toEqual([lintai]);
  });

  it('includes synthetic provisioning snapshots for teams not yet present in team summaries', () => {
    const provisioningSnapshot = makeTeamSummary({
      teamName: 'northstar-team',
      displayName: 'Northstar Team',
      projectPath: '/Users/test/northstar',
    });

    const teamsByProject = buildActiveTeamsByProject({
      teams: [],
      aliveTeamNames: [],
      provisioningTeamNames: ['northstar-team'],
      provisioningSnapshotByTeam: {
        'northstar-team': provisioningSnapshot,
      },
    });

    expect(teamsByProject.get('/Users/test/northstar')).toEqual([provisioningSnapshot]);
  });
});
