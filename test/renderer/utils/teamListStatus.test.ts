import {
  isTeamListStatusRunning,
  resolveTeamStatus,
  resolveTeamStatusProjectPath,
} from '@renderer/utils/teamListStatus';
import { describe, expect, it } from 'vitest';

import type { TeamProvisioningProgress, TeamSummary } from '@shared/types';

function team(patch: Partial<TeamSummary> = {}): TeamSummary {
  return {
    teamName: 'atlas-hq-10',
    displayName: 'atlas-hq-10',
    description: '',
    color: 'blue',
    memberCount: 4,
    members: [],
    taskCount: 0,
    lastActivity: null,
    ...patch,
  } as TeamSummary;
}

function progress(
  state: TeamProvisioningProgress['state'],
  updatedAt: string
): TeamProvisioningProgress {
  return {
    runId: 'run-1',
    teamName: 'atlas-hq-10',
    state,
    message: state,
    startedAt: updatedAt,
    updatedAt,
  };
}

describe('team list status', () => {
  it('links the running status to project A when the team definition points to project B', () => {
    const summary = team({
      projectContextMode: 'per_project',
      projectPath: 'C:/TEST-B',
      projectHistoryContexts: [
        { executionTeamName: 'ptc-a', projectPath: 'C:/TEST-A' },
        { executionTeamName: 'ptc-b', projectPath: 'C:/TEST-B' },
      ],
    });
    const alive = ['ptc-a', summary.teamName];
    const status = resolveTeamStatus(summary, summary.teamName, alive, null, {
      [summary.teamName]: 'offline',
      'ptc-a': 'active',
    });
    expect(status).toBe('active');
    expect(resolveTeamStatusProjectPath(summary, status, alive, null)).toBe('C:/TEST-A');
    expect(
      resolveTeamStatusProjectPath(summary, 'provisioning', [], {
        ...progress('spawning', ''),
        projectPath: 'C:/TEST-B',
      })
    ).toBe('C:/TEST-B');
  });

  const nowMs = Date.parse('2026-04-28T20:00:00.000Z');

  it('treats active provisioning as launching even if the previous lead state was offline', () => {
    expect(
      resolveTeamStatus(
        team(),
        'atlas-hq-10',
        [],
        progress('assembling', '2026-04-28T19:59:59.000Z'),
        { 'atlas-hq-10': 'offline' },
        nowMs
      )
    ).toBe('provisioning');
  });

  it('keeps a recent ready launch running until aliveList catches up', () => {
    expect(
      resolveTeamStatus(
        team(),
        'atlas-hq-10',
        [],
        progress('ready', '2026-04-28T19:59:45.000Z'),
        {},
        nowMs
      )
    ).toBe('idle');
  });

  it('does not let optimistic ready override an explicit offline lead event', () => {
    expect(
      resolveTeamStatus(
        team(),
        'atlas-hq-10',
        [],
        progress('ready', '2026-04-28T19:59:45.000Z'),
        { 'atlas-hq-10': 'offline' },
        nowMs
      )
    ).toBe('offline');
  });

  it('does not let stale aliveList data override an explicit offline lead event', () => {
    expect(
      resolveTeamStatus(
        team(),
        'atlas-hq-10',
        ['atlas-hq-10'],
        null,
        { 'atlas-hq-10': 'offline' },
        nowMs
      )
    ).toBe('offline');
  });

  it('does not let stale aliveList data override stopped runtime progress', () => {
    expect(
      resolveTeamStatus(
        team(),
        'atlas-hq-10',
        ['atlas-hq-10'],
        progress('disconnected', '2026-04-28T19:59:45.000Z'),
        {},
        nowMs
      )
    ).toBe('offline');
  });

  it('expires optimistic ready state if aliveList still does not report the team alive', () => {
    expect(
      resolveTeamStatus(
        team(),
        'atlas-hq-10',
        [],
        progress('ready', '2026-04-28T19:58:00.000Z'),
        {},
        nowMs
      )
    ).toBe('offline');
  });

  it('does not mask partial launch failures as optimistic running', () => {
    expect(
      resolveTeamStatus(
        team({ partialLaunchFailure: true, teamLaunchState: 'partial_failure' }),
        'atlas-hq-10',
        [],
        progress('ready', '2026-04-28T19:59:45.000Z'),
        {},
        nowMs
      )
    ).toBe('partial_failure');
  });

  it('classifies running filter state consistently', () => {
    expect(isTeamListStatusRunning('idle')).toBe(true);
    expect(isTeamListStatusRunning('provisioning')).toBe(true);
    expect(isTeamListStatusRunning('offline')).toBe(false);
    expect(isTeamListStatusRunning('partial_failure')).toBe(false);
    expect(isTeamListStatusRunning('partial_pending')).toBe(false);
  });
});

describe('project runtime status regressions', () => {
  const summary = team({
    projectContextMode: 'per_project',
    projectPath: '/repo/B',
    projectHistoryContexts: [{ executionTeamName: 'ptc-a', projectPath: '/repo/A' }],
    teamLaunchState: 'partial_skipped',
  });

  it('keeps relaunch available for a restored partial launch without runtime observations', () => {
    const status = resolveTeamStatus(summary, summary.teamName, [], null, {});
    expect(status).toBe('partial_skipped');
    expect(resolveTeamStatusProjectPath(summary, status, [], null)).toBe('/repo/B');
  });

  it('attributes an accepted launch to its new project before the alive cache refreshes', () => {
    const current = { ...progress('spawning', ''), projectPath: '/repo/B' };
    const status = resolveTeamStatus(summary, summary.teamName, ['ptc-a'], current, {
      'ptc-a': 'active',
    });
    expect(status).toBe('provisioning');
    expect(resolveTeamStatusProjectPath(summary, status, ['ptc-a'], current)).toBe('/repo/B');
  });

  it('keeps terminal progress in a distinct POSIX project from stopping the live copy', () => {
    const caseSensitive = {
      ...summary,
      projectHistoryContexts: [{ executionTeamName: 'ptc-a', projectPath: '/repo/App' }],
    };
    const status = resolveTeamStatus(
      caseSensitive,
      summary.teamName,
      ['ptc-a'],
      { ...progress('cancelled', ''), projectPath: '/repo/app' },
      { 'ptc-a': 'active' }
    );
    expect(status).toBe('active');
  });
});

describe('ready launch project ownership', () => {
  const nowMs = Date.parse('2026-04-28T20:00:00.000Z');
  const current = { ...progress('ready', '2026-04-28T19:59:45.000Z'), projectPath: '/repo/B' };
  const previous = { executionTeamName: 'ptc-a', projectPath: '/repo/A' };
  const accepted = { executionTeamName: 'ptc-b', projectPath: '/repo/B' };

  it.each([
    {
      previousActivity: 'offline',
      acceptedActivity: 'active',
      registered: true,
      expected: 'active',
    },
    {
      previousActivity: 'offline',
      acceptedActivity: undefined,
      registered: true,
      expected: 'idle',
    },
    {
      previousActivity: undefined,
      acceptedActivity: undefined,
      registered: false,
      expected: 'idle',
    },
  ] as const)(
    'keeps the accepted project during a stale alive observation (%j)',
    ({ previousActivity, acceptedActivity, registered, expected }) => {
      const summary = team({
        projectContextMode: 'per_project',
        projectPath: '/repo/A',
        projectHistoryContexts: registered ? [previous, accepted] : [previous],
      });
      const status = resolveTeamStatus(
        summary,
        summary.teamName,
        ['ptc-a'],
        current,
        {
          [summary.teamName]: 'offline',
          'ptc-a': previousActivity,
          'ptc-b': acceptedActivity,
        },
        nowMs
      );
      expect(status).toBe(expected);
      expect(resolveTeamStatusProjectPath(summary, status, ['ptc-a'], current, nowMs)).toBe(
        '/repo/B'
      );
    }
  );

  it('returns to the alive-list owner when the ready grace expires', () => {
    const summary = team({
      projectContextMode: 'per_project',
      projectPath: '/repo/B',
      projectHistoryContexts: [previous, accepted],
    });
    const afterGrace = nowMs + 45_001;
    const status = resolveTeamStatus(
      summary,
      summary.teamName,
      ['ptc-a'],
      current,
      {
        'ptc-a': 'active',
        'ptc-b': 'offline',
      },
      afterGrace
    );
    expect(status).toBe('active');
    expect(resolveTeamStatusProjectPath(summary, status, ['ptc-a'], current, afterGrace)).toBe(
      '/repo/A'
    );
  });
});
