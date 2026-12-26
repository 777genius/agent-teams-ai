import { runTeamStopAction } from '@renderer/components/team/teamStopAction';
import { expect, it, vi } from 'vitest';

it('never probes a Team as stopped when a member is still starting', async () => {
  const processAlive = vi.fn(async () => false);
  const reportFailure = vi.fn();
  const outcome = await runTeamStopAction({
    teamName: 'TEST-team',
    stop: async () => {
      throw Object.assign(new Error('Stop again'), { code: 'launch-starting' });
    },
    processAlive,
    refresh: async () => undefined,
    setBusy: () => undefined,
    reportFailure,
    logError: () => undefined,
    logRefreshError: () => undefined,
  });
  expect(outcome).toBe('launch_starting');
  expect(processAlive).not.toHaveBeenCalled();
  expect(reportFailure).toHaveBeenCalledWith('launch_starting', 'Stop again');
});
