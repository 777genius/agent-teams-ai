import { hostTeamRunId } from '@features/agent-backend/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { notifyHostLaunchFinished } from '../../../src/renderer/store/team/hostLaunchNotifications';

import type { TeamLaunchDiagnosticItem, TeamProvisioningProgress } from '@shared/types';

const show = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@renderer/api', () => ({ api: { teams: { showMessageNotification: show } } }));

const member = (
  memberName: string,
  code: TeamLaunchDiagnosticItem['code'],
  attempt = '1'
): TeamLaunchDiagnosticItem => ({
  id: `host-launch:${memberName}:${attempt}`,
  memberName,
  code,
  label: code,
  severity: code === 'bootstrap_confirmed' ? 'info' : 'error',
  observedAt: '2026-12-26T10:00:00.000Z',
});
const progress = (
  state: TeamProvisioningProgress['state'],
  launchDiagnostics: TeamLaunchDiagnosticItem[],
  runId = hostTeamRunId('TEST-handle', 'TEST-launch', 'TEST-roster')
): TeamProvisioningProgress => ({
  runId,
  teamName: 'host-team:TEST-handle',
  state,
  message: state,
  startedAt: '2026-12-26T10:00:00.000Z',
  updatedAt: '2026-12-26T10:00:01.000Z',
  launchDiagnostics,
});

describe('Host launch notifications', () => {
  beforeEach(() => show.mockClear());

  it('notifies once a running launch finishes, and only for Host runs', () => {
    const joined = [member('lead', 'bootstrap_confirmed'), member('bob', 'bootstrap_confirmed')];
    notifyHostLaunchFinished(progress('ready', joined), undefined, {});
    notifyHostLaunchFinished(progress('ready', joined), 'ready', {});
    notifyHostLaunchFinished(progress('ready', joined, 'TEST-legacy-run'), 'assembling', {});
    expect(show).not.toHaveBeenCalled();
    notifyHostLaunchFinished(progress('ready', joined), 'assembling', {});
    expect(show).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ teamEventType: 'team_launched', suppressToast: false })
    );
  });

  it('names the members that failed, and tells a retried launch from the first one', () => {
    const failed = (attempt: string) => [
      member('lead', 'bootstrap_confirmed'),
      member('bob', 'bootstrap_stalled', attempt),
    ];
    notifyHostLaunchFinished(progress('ready', failed('1')), 'assembling', {});
    notifyHostLaunchFinished(progress('failed', failed('2')), 'verifying', {});
    const sent = show.mock.calls.map((call) => (call as unknown[])[0] as Record<string, string>);
    expect(sent.map((data) => data.teamEventType)).toEqual([
      'team_launch_incomplete',
      'team_launch_incomplete',
    ]);
    expect(sent[0].body).toBe('1/2 joined · failed: @bob');
    expect(sent[0].dedupeKey).not.toBe(sent[1].dedupeKey);
  });
});
