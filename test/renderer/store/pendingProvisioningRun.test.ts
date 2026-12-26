import { hostTeamRunId, hostTeamSelectionKey } from '@features/agent-backend/contracts';
import { describe, expect, it } from 'vitest';

import {
  addPendingProvisioningRun,
  beginHostResumeHold,
  endHostResumeHold,
  holdFailedResumeProgress,
  presentResumingMembers,
  stopHostResume,
  stopHostResumeRun,
  removePendingProvisioningRun,
} from '../../../src/renderer/store/team/pendingProvisioningRun';

import type { MemberSpawnStatusesSnapshot, TeamProvisioningProgress } from '@shared/types';

const progress = (state: TeamProvisioningProgress['state']): TeamProvisioningProgress => ({
  runId: 'TEST-run',
  teamName: 'TEST-team',
  state,
  message: state,
  startedAt: '2026-12-25T10:00:00.000Z',
  updatedAt: '2026-12-25T10:00:01.000Z',
});

describe('pending provisioning run', () => {
  it('drops the card only while it is still the current one', () => {
    const empty = { provisioningRuns: {}, currentProvisioningRunIdByTeam: {} };
    const added = addPendingProvisioningRun(empty, 'TEST-team', 'pending:TEST-team:1', 'now');
    expect(added.currentProvisioningRunIdByTeam['TEST-team']).toBe('pending:TEST-team:1');
    expect(removePendingProvisioningRun(added, 'TEST-team', 'pending:TEST-team:1')).toEqual({
      provisioningRuns: {},
      currentProvisioningRunIdByTeam: {},
    });
    const replaced = { ...added, currentProvisioningRunIdByTeam: { 'TEST-team': 'TEST-run' } };
    expect(removePendingProvisioningRun(replaced, 'TEST-team', 'pending:TEST-team:1')).toEqual({});
  });

  it('writes the fallback back when nothing real replaced the card', () => {
    const empty = { provisioningRuns: {}, currentProvisioningRunIdByTeam: {} };
    const added = addPendingProvisioningRun(empty, 'TEST-team', 'pending:TEST-team:3', 'now');
    const back = removePendingProvisioningRun(
      added,
      'TEST-team',
      'pending:TEST-team:3',
      progress('failed')
    );
    expect(back.currentProvisioningRunIdByTeam).toEqual({ 'TEST-team': 'TEST-run' });
    expect(back.provisioningRuns?.['TEST-run']?.state).toBe('failed');
  });

  it('lets a resume supersede a failed run of the same id, and keeps any other run', () => {
    const at = (state: TeamProvisioningProgress['state']) => ({
      provisioningRuns: { 'TEST-run': progress(state) },
      currentProvisioningRunIdByTeam: { 'TEST-team': 'TEST-run' },
    });
    const card = 'pending:TEST-team:2';
    expect(
      addPendingProvisioningRun(at('failed'), 'TEST-team', card, 'now').provisioningRuns['TEST-run']
    ).toBeUndefined();
    expect(
      addPendingProvisioningRun(at('assembling'), 'TEST-team', card, 'now').provisioningRuns[
        'TEST-run'
      ]
    ).toBeDefined();
  });

  it('holds failures of a resume in flight and gives back only one that still stands', () => {
    expect(holdFailedResumeProgress(progress('failed'))).toBe(false);
    const first = beginHostResumeHold('TEST-team');
    expect(holdFailedResumeProgress(progress('failed'))).toBe(true);
    expect(holdFailedResumeProgress(progress('assembling'))).toBe(false);
    endHostResumeHold(first);
    expect(first).toMatchObject({ runId: 'TEST-run', held: undefined });
    const second = beginHostResumeHold('TEST-team');
    expect(holdFailedResumeProgress(progress('failed'))).toBe(true);
    endHostResumeHold(second);
    expect(second.held?.state).toBe('failed');
    expect(holdFailedResumeProgress(progress('failed'))).toBe(false);
  });

  it('shows members a resume has not brought back yet as starting until it ends', () => {
    const updatedAt = '2026-12-25T10:00:01.000Z';
    const snapshot: MemberSpawnStatusesSnapshot = {
      runId: 'TEST-run',
      statuses: {
        alice: { status: 'online', launchState: 'confirmed_alive', updatedAt },
        bob: { status: 'offline', launchState: 'stopped', updatedAt },
        carol: {
          status: 'error',
          launchState: 'failed_to_start',
          error: 'runtime-lost',
          updatedAt,
        },
      },
    };
    const hold = beginHostResumeHold('TEST-team', undefined, 'TEST-run');
    const shown = presentResumingMembers('TEST-team', snapshot).statuses;
    expect(shown.alice).toBe(snapshot.statuses.alice);
    expect([shown.bob, shown.carol]).toEqual([
      { status: 'spawning', launchState: 'starting', updatedAt },
      { status: 'spawning', launchState: 'starting', updatedAt },
    ]);
    endHostResumeHold(hold);
    expect(presentResumingMembers('TEST-team', snapshot)).toBe(snapshot);
  });

  it('never revives a stopped resume that is still running while a newer one begins and ends', () => {
    const stopped = beginHostResumeHold('TEST-team', undefined, 'TEST-run');
    stopHostResume('TEST-team');
    expect(stopped.stopped).toBe(true);
    const newer = beginHostResumeHold('TEST-team', undefined, 'TEST-run');
    expect([stopped.stopped, newer.stopped]).toEqual([true, false]);
    // The old one ending does not end the newer one, nor the other way round.
    endHostResumeHold(stopped);
    expect(holdFailedResumeProgress(progress('failed'))).toBe(true);
    const third = beginHostResumeHold('TEST-team', undefined, 'TEST-run');
    expect(newer.stopped).toBe(true);
    endHostResumeHold(third);
    expect(newer.stopped).toBe(true);
    endHostResumeHold(newer);
  });

  it('finds the resume behind a cancelled run or its card', () => {
    const team = hostTeamSelectionKey('TEST-handle');
    const run = hostTeamRunId('TEST-handle', 'TEST-launch', 'TEST-roster');
    const byRun = beginHostResumeHold(team, undefined, run);
    expect(stopHostResumeRun(run)).toBe(run);
    expect(byRun.stopped).toBe(true);
    endHostResumeHold(byRun);
    const byCard = beginHostResumeHold(team, undefined, run);
    expect(stopHostResumeRun(`pending:${team}:resume-1`)).toBe(run);
    expect(byCard.stopped).toBe(true);
    endHostResumeHold(byCard);
  });
});
