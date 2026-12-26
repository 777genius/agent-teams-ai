import { describe, expect, it } from 'vitest';

import {
  hostLaunchRunId,
  hostTeamRunId,
  matchesHostTeamRun,
  parseHostTeamRunId,
} from '../../../src/features/agent-backend/contracts/teamRunSelection';

const handleId = 'TEST-handle';
const admitted = {
  launchId: 'TEST-launch',
  rosterRevision: 'TEST-roster-admitted',
  admission: { commandId: 'TEST-start', sourceRosterRevision: 'TEST-roster-admitted' },
};
// A live member add (or a member action) moves only the current roster revision.
const afterLiveAdd = { ...admitted, rosterRevision: 'TEST-roster-live-add' };

describe('Host team run identity', () => {
  it('keeps one run across live roster changes of an admitted launch', () => {
    const issued = hostLaunchRunId(handleId, admitted);

    expect(issued).toBe(hostTeamRunId(handleId, 'TEST-launch', 'TEST-roster-admitted'));
    expect(hostLaunchRunId(handleId, afterLiveAdd)).toBe(issued);
    expect(matchesHostTeamRun(parseHostTeamRunId(issued), afterLiveAdd)).toBe(true);
  });

  it('falls back to the current roster revision without an admission', () => {
    const unadmitted = { launchId: admitted.launchId, rosterRevision: admitted.rosterRevision };
    const issued = hostLaunchRunId(handleId, unadmitted);

    expect(issued).toBe(hostTeamRunId(handleId, 'TEST-launch', 'TEST-roster-admitted'));
    expect(
      hostLaunchRunId(handleId, { ...unadmitted, rosterRevision: 'TEST-roster-next' })
    ).not.toBe(issued);
    expect(
      matchesHostTeamRun(parseHostTeamRunId(issued), {
        ...unadmitted,
        rosterRevision: 'TEST-roster-next',
      })
    ).toBe(false);
  });

  it('never shares a run between launches or admissions', () => {
    const issued = hostLaunchRunId(handleId, admitted);
    const relaunched = { ...admitted, launchId: 'TEST-relaunch' };
    const readmitted = {
      ...afterLiveAdd,
      admission: { commandId: 'TEST-restart', sourceRosterRevision: 'TEST-roster-live-add' },
    };

    expect(hostLaunchRunId(handleId, relaunched)).not.toBe(issued);
    expect(matchesHostTeamRun(parseHostTeamRunId(issued), relaunched)).toBe(false);
    expect(matchesHostTeamRun(parseHostTeamRunId(issued), readmitted)).toBe(false);
  });
});
