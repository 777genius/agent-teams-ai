import { describe, expect, it, vi } from 'vitest';

import {
  assertEscalatedStopConfirmed,
  assertOpenCodeRuntimeStopEffective,
  collectOpenCodeLaneRuntimePids,
  describeOpenCodeRuntimeStopResult,
  OpenCodeRuntimeStopUnconfirmedError,
  resolveOpenCodeRuntimeStopOutcome,
  sanitizeOpenCodeRuntimeStopDetail,
  summarizeOpenCodeRuntimeStopFailure,
} from '../TeamProvisioningOpenCodeRuntimeStopOutcome';

import type { PersistedTeamLaunchSnapshot, TeamForceStopResult } from '@shared/types';

function snapshot(
  members: Record<string, { laneId?: string; laneKind?: string; runtimePid?: number }>
): PersistedTeamLaunchSnapshot {
  return {
    members: Object.fromEntries(
      Object.entries(members).map(([name, member]) => [
        name,
        { name, providerId: 'opencode', ...member },
      ])
    ),
  } as unknown as PersistedTeamLaunchSnapshot;
}

describe('collectOpenCodeLaneRuntimePids', () => {
  it('collects the recorded pids of the members that belong to the lane', () => {
    const state = snapshot({
      Worker: { laneId: 'lane-a', runtimePid: 101 },
      Helper: { laneId: 'lane-a', runtimePid: 101 },
      Other: { laneId: 'lane-b', runtimePid: 202 },
    });

    expect(collectOpenCodeLaneRuntimePids(state, 'lane-a')).toEqual([101]);
    expect(collectOpenCodeLaneRuntimePids(state, 'lane-b')).toEqual([202]);
  });

  it('treats a member without a lane id as the primary lane', () => {
    const state = snapshot({ Lead: { runtimePid: 303 } });

    expect(collectOpenCodeLaneRuntimePids(state, 'primary')).toEqual([303]);
  });

  it('ignores a secondary member with no lane id and any unusable pid', () => {
    const state = snapshot({
      Nameless: { laneKind: 'secondary', runtimePid: 404 },
      NoPid: { laneId: 'lane-a' },
      ZeroPid: { laneId: 'lane-a', runtimePid: 0 },
    });

    expect(collectOpenCodeLaneRuntimePids(state, 'primary')).toEqual([]);
    expect(collectOpenCodeLaneRuntimePids(state, 'lane-a')).toEqual([]);
  });
});

describe('describeOpenCodeRuntimeStopResult', () => {
  it('preserves failed member diagnostics after stop outcome resolution', () => {
    expect(
      describeOpenCodeRuntimeStopResult({
        members: {
          alice: { stopped: false, diagnostics: ['host identity changed'] },
          bob: { stopped: true, diagnostics: ['already stopped'] },
          lead: { stopped: false },
        },
      })
    ).toBe('alice: host identity changed; lead: stop unconfirmed');
  });

  it('joins the diagnostics and warnings the orchestrator reported', () => {
    expect(
      describeOpenCodeRuntimeStopResult({
        diagnostics: ['session abort not confirmed', '  '],
        warnings: [' lease released ', 7],
      })
    ).toBe('session abort not confirmed; lease released');
  });

  it('describes a missing result as nothing rather than failing', () => {
    expect(describeOpenCodeRuntimeStopResult(null)).toBe('');
  });
});

describe('summarizeOpenCodeRuntimeStopFailure', () => {
  it('redacts bare containers and generic credentials before emitting a stop warning', () => {
    const summary = summarizeOpenCodeRuntimeStopFailure({
      diagnostics: [
        'abort failed: token={"value":"TEST_SECRET_OBJECT"} ' +
          'credentials="TEST_SECRET_CREDENTIAL" status=public cookie=session-TEST_SECRET_COOKIE',
      ],
    });
    expect(summary).not.toContain('TEST_SECRET');
    expect(summary).toContain('status=public');
    expect(summary).toContain('[redacted]');
    expect(sanitizeOpenCodeRuntimeStopDetail(summary)).toBe(summary);
  });

  it('removes every cookie pair from console-facing stop details', () => {
    const detail = sanitizeOpenCodeRuntimeStopDetail(
      'abort failed: Cookie: sid=TEST_SECRET; other=TEST_SECRET_SECOND\r\n folded=TEST_SECRET_THIRD'
    );
    expect(detail).toBe('abort failed: Cookie: [redacted]');
  });

  it.each([
    [
      JSON.stringify({
        token: { value: 'TEST_SECRET', nested: ['}"TEST_SECRET'] },
        status: 'public',
      }),
      true,
    ],
    ['{"token":["TEST_SECRET",{"nested":"TEST_SECRET"}],"status":"public"}', true],
    [
      JSON.stringify({ token: { value: 'TEST_SECRET' }, status: 'public' }).replaceAll('"', '\\"'),
      true,
    ],
    ['{"token":{"value":"TEST_SECRET"', false],
    ['{"token":["TEST_SECRET",{"nested":"TEST_SECRET"}', false],
    ['{"token":{"value":"TEST_SECRET"]},"status":"TEST_SECRET_TRAILING"}', false],
    ['{"token":{"value":"TEST_SECRET",BROKEN},"status":"TEST_SECRET_TRAILING"}', false],
    ['{"token":[redacted]TEST_SECRET,"status":"TEST_SECRET_TRAILING"}', false],
    ['{"token":[redacted] TEST_SECRET,"status":"TEST_SECRET_TRAILING"}', false],
    ['{"token":{}TEST_SECRET,"status":"TEST_SECRET_TRAILING"}', false],
    ['{"token":[] TEST_SECRET,"status":"TEST_SECRET_TRAILING"}', false],
    ['{"token":"TEST_SECRET"TEST_SECRET_TRAILING}', false],
  ])('redacts an entire structured credential from stop diagnostics: %s', (detail, valid) => {
    const summary = summarizeOpenCodeRuntimeStopFailure({
      diagnostics: [`abort failed: ${detail}`],
    });

    expect(summary).toContain('abort failed:');
    expect(summary).toContain('[redacted]');
    expect(summary).not.toContain('TEST_SECRET');
    if (valid) expect(summary).toContain('public');
    expect(sanitizeOpenCodeRuntimeStopDetail(summary)).toBe(summary);
  });

  it('redacts quoted credentials in stop results and exception details before bounding', () => {
    const detail =
      'abort failed: {"token":"TEST_SECRET_JSON"} AUTH_TOKEN="TEST_SECRET_ENV\nmore secret"';
    const summary = summarizeOpenCodeRuntimeStopFailure({
      members: { worker: { stopped: false, diagnostics: [detail] } },
    });

    expect(summary).toContain('worker: abort failed');
    expect(summary).not.toContain('TEST_SECRET');
    expect(summary).not.toContain('more secret');
    expect(summary).not.toContain('\n');
    expect(summary.length).toBeLessThanOrEqual(400);

    const exceptionDetail = sanitizeOpenCodeRuntimeStopDetail(
      `${'x'.repeat(160)} password="TEST_SECRET_PREFIX${'s'.repeat(4_000)}"`,
      200
    );
    expect(exceptionDetail).not.toContain('TEST_SECRET');
    expect(exceptionDetail.length).toBeLessThanOrEqual(200);
  });

  it('names the run-less reason when the adapter reported nothing', () => {
    expect(summarizeOpenCodeRuntimeStopFailure({ stopped: false, members: {} })).toBe(
      'no stop diagnostics returned'
    );
    expect(summarizeOpenCodeRuntimeStopFailure(null)).toBe('no stop diagnostics returned');
  });

  it('keeps the summary on one line and inside the size bound', () => {
    const summary = summarizeOpenCodeRuntimeStopFailure(
      { diagnostics: ['host gone\n  retry scheduled'] },
      40
    );
    expect(summary).not.toContain('\n');
    expect(summary.length).toBeLessThanOrEqual(40);

    const long = summarizeOpenCodeRuntimeStopFailure(
      { diagnostics: [`owner check failed: ${'x'.repeat(500)}`] },
      60
    );
    expect(long.length).toBe(60);
    expect(long.endsWith('…')).toBe(true);
  });

  it('redacts credential shaped values and strips control sequences from adapter text', () => {
    const summary = summarizeOpenCodeRuntimeStopFailure({
      diagnostics: [
        'AUTH_TOKEN=TEST_SECRET_VALUE bearer Authorization: Bearer SUPER_SECRET\r\nsecond line',
        'esc\u001b[31mRED\u001b[0m sep\u2028tail nul\u0000end',
      ],
    });

    expect(summary).not.toContain('TEST_SECRET_VALUE');
    expect(summary).not.toContain('SUPER_SECRET');
    expect(summary).not.toContain('\u001b');
    expect(summary).not.toContain('\r');
    expect(summary).not.toContain('\n');
    expect(summary).not.toContain('\u2028');
    expect(summary).not.toContain('\u0000');
    // Control bytes become separators; the readable part of the message survives.
    expect(summary).toContain('esc [31mRED [0m sep tail nul end');
  });
});

describe('resolveOpenCodeRuntimeStopOutcome', () => {
  it('accepts a confirmed stop without looking at any process', () => {
    const isRuntimeProcessAlive = vi.fn(() => true);

    const outcome = resolveOpenCodeRuntimeStopOutcome({
      result: { stopped: true },
      laneId: 'lane-a',
      previousLaunchState: snapshot({ Worker: { laneId: 'lane-a', runtimePid: 101 } }),
      isRuntimeProcessAlive,
    });

    expect(outcome).toEqual({ kind: 'stopped' });
    expect(isRuntimeProcessAlive).not.toHaveBeenCalled();
  });

  it('retains only fixed diagnostic codes on a still-unconfirmed Stop', () => {
    try {
      assertOpenCodeRuntimeStopEffective({
        result: {
          stopped: false,
          diagnostics: [
            'warning:opencode_stop_status_unconfirmed: SECRET',
            'error:provider_error: SECRET',
            'error:unrecognized_SECRET: SECRET',
          ],
        },
        laneId: 'primary',
        previousLaunchState: null,
        message: 'Stop failed',
        logWarning: vi.fn(),
      });
      expect.fail('Unconfirmed Stop must reject');
    } catch (error) {
      expect(error).toBeInstanceOf(OpenCodeRuntimeStopUnconfirmedError);
      expect((error as OpenCodeRuntimeStopUnconfirmedError).diagnosticCodes).toEqual([
        'opencode_stop_status_unconfirmed',
        'provider_error',
      ]);
    }
  });

  it('rejects an unconfirmed stop even when recorded hosts are gone', () => {
    const outcome = resolveOpenCodeRuntimeStopOutcome({
      result: { stopped: false, diagnostics: ['session abort not confirmed'] },
      laneId: 'lane-a',
      previousLaunchState: snapshot({ Worker: { laneId: 'lane-a', runtimePid: 101 } }),
      isRuntimeProcessAlive: () => false,
    });

    expect(outcome).toEqual({
      kind: 'failed',
      detail: 'session abort not confirmed',
      alivePids: [],
    });
  });

  it('keeps an unconfirmed stop a failure while a recorded host is alive', () => {
    const outcome = resolveOpenCodeRuntimeStopOutcome({
      result: { stopped: false },
      laneId: 'lane-a',
      previousLaunchState: snapshot({
        Worker: { laneId: 'lane-a', runtimePid: 101 },
        Helper: { laneId: 'lane-a', runtimePid: 102 },
      }),
      isRuntimeProcessAlive: (pid) => pid === 102,
    });

    expect(outcome).toEqual({ kind: 'failed', detail: '', alivePids: [102] });
  });

  it('keeps an unconfirmed stop a failure when the lane recorded no pid at all', () => {
    const outcome = resolveOpenCodeRuntimeStopOutcome({
      result: { stopped: false },
      laneId: 'lane-a',
      previousLaunchState: snapshot({ Other: { laneId: 'lane-b', runtimePid: 202 } }),
      isRuntimeProcessAlive: () => false,
    });

    expect(outcome).toEqual({ kind: 'failed', detail: '', alivePids: [] });
  });

  it.each([
    ['Bridge server capability snapshot mismatch'],
    ['OpenCode bridge capability snapshot mismatch'],
    ['OpenCode lifecycle command requires the exact persisted lane run and capability snapshot'],
    ['OpenCode lifecycle capability snapshot does not match the persisted lane manifest'],
  ])('rejects a snapshot-mismatch stop with no recorded host: %s', (detail) => {
    const outcome = resolveOpenCodeRuntimeStopOutcome({
      result: { stopped: false, diagnostics: [detail] },
      laneId: 'lane-a',
      previousLaunchState: snapshot({ Worker: { laneId: 'lane-a' } }),
      isRuntimeProcessAlive: () => false,
    });

    expect(outcome).toEqual({ kind: 'failed', detail, alivePids: [] });
  });

  it('still fails a snapshot-mismatch stop whose lane has a live recorded host', () => {
    const outcome = resolveOpenCodeRuntimeStopOutcome({
      result: {
        stopped: false,
        diagnostics: [
          'OpenCode lifecycle capability snapshot does not match the persisted lane manifest',
        ],
      },
      laneId: 'lane-a',
      previousLaunchState: snapshot({ Worker: { laneId: 'lane-a', runtimePid: 101 } }),
      isRuntimeProcessAlive: () => true,
    });

    expect(outcome).toEqual({
      kind: 'failed',
      detail: 'OpenCode lifecycle capability snapshot does not match the persisted lane manifest',
      alivePids: [101],
    });
  });

  it('still fails an unrelated stop failure that recorded no host pid', () => {
    const outcome = resolveOpenCodeRuntimeStopOutcome({
      result: { stopped: false, diagnostics: ['bridge lease acquire timed out'] },
      laneId: 'lane-a',
      previousLaunchState: snapshot({ Worker: { laneId: 'lane-a' } }),
      isRuntimeProcessAlive: () => false,
    });

    expect(outcome.kind).toBe('failed');
  });

  it('does not read an unreadable process as a live host', () => {
    const outcome = resolveOpenCodeRuntimeStopOutcome({
      result: { stopped: false },
      laneId: 'lane-a',
      previousLaunchState: snapshot({ Worker: { laneId: 'lane-a', runtimePid: 101 } }),
      isRuntimeProcessAlive: () => {
        throw new Error('EPERM');
      },
    });

    expect(outcome.kind).toBe('failed');
  });
});

describe('assertOpenCodeRuntimeStopEffective', () => {
  it('preserves finite failed-member causes through the escalated Stop boundary', () => {
    let rejected: unknown;
    try {
      assertOpenCodeRuntimeStopEffective({
        result: {
          stopped: false,
          diagnostics: ['error:opencode_stop_status_read_failed:TEST_SECRET_EXCEPTION'],
          warnings: ['opencode_stop_deadline', 'private warning TEST_SECRET_WARNING'],
          members: {
            worker: {
              stopped: false,
              diagnostics: [
                'error:opencode_stop_abort_rejected:private detail TEST_SECRET_MEMBER',
                'error:opencode_stop_deadline:duplicate',
                'unrecognized private detail TEST_SECRET_UNKNOWN',
              ],
            },
            stoppedWorker: {
              stopped: true,
              diagnostics: ['error:opencode_stop_identity_changed:historical diagnostic'],
            },
          },
        },
        laneId: 'lane-a',
        previousLaunchState: snapshot({ Worker: { laneId: 'lane-a', runtimePid: 101 } }),
        message: 'OpenCode secondary lane lane-a did not confirm stop',
        logWarning: vi.fn(),
        isRuntimeProcessAlive: () => true,
      });
    } catch (error) {
      rejected = error;
    }
    expect(rejected).toBeInstanceOf(OpenCodeRuntimeStopUnconfirmedError);
    const failure = rejected as OpenCodeRuntimeStopUnconfirmedError;
    expect(failure.diagnosticCodes).toEqual([
      'opencode_stop_status_read_failed',
      'opencode_stop_deadline',
      'opencode_stop_abort_rejected',
    ]);
    const escalation = () =>
      assertEscalatedStopConfirmed({
        stopOutcome: 'stop_failed',
        cleanupOutcome: 'completed',
        killedRuntimePids: [],
        clearedPendingDeliveries: 0,
        diagnostics: failure.diagnosticCodes.map((code) => `stop_failure_code:${code}`),
      });
    expect(escalation).toThrow(
      'team_stop_unconfirmed:stop_failed:opencode_stop_status_read_failed,opencode_stop_deadline,opencode_stop_abort_rejected'
    );
    try {
      escalation();
    } catch (error) {
      expect((error as Error).message).not.toContain('TEST_SECRET');
    }
  });

  it('returns quietly for a confirmed stop', () => {
    const logWarning = vi.fn();

    const outcome = assertOpenCodeRuntimeStopEffective({
      result: { stopped: true },
      laneId: 'lane-a',
      previousLaunchState: null,
      message: 'OpenCode lane lane-a did not confirm stop',
      logWarning,
      isRuntimeProcessAlive: () => false,
    });

    expect(outcome.kind).toBe('stopped');
    expect(logWarning).not.toHaveBeenCalled();
  });

  it('rejects false outcomes without treating missing hosts as historical Stop evidence', () => {
    const logWarning = vi.fn();
    expect(() =>
      assertOpenCodeRuntimeStopEffective({
        result: { stopped: false, diagnostics: ['session abort not confirmed'] },
        laneId: 'lane-a',
        previousLaunchState: snapshot({ Worker: { laneId: 'lane-a', runtimePid: 101 } }),
        message: 'unconfirmed',
        logWarning,
        isRuntimeProcessAlive: () => false,
      })
    ).toThrow('unconfirmed: session abort not confirmed');
    expect(logWarning).not.toHaveBeenCalled();
  });

  it('throws with the live pid when a recorded host survived the stop', () => {
    expect(() =>
      assertOpenCodeRuntimeStopEffective({
        result: { stopped: false, warnings: ['lease still held'] },
        laneId: 'lane-a',
        previousLaunchState: snapshot({ Worker: { laneId: 'lane-a', runtimePid: 101 } }),
        message: 'OpenCode lane lane-a did not confirm stop',
        logWarning: vi.fn(),
        isRuntimeProcessAlive: () => true,
      })
    ).toThrow(
      'OpenCode lane lane-a did not confirm stop: lease still held (host process still alive: pid 101)'
    );
  });

  it('throws and says so when there is no recorded pid to verify against', () => {
    expect(() =>
      assertOpenCodeRuntimeStopEffective({
        result: { stopped: false },
        laneId: 'lane-a',
        previousLaunchState: null,
        message: 'OpenCode lane lane-a did not confirm stop',
        logWarning: vi.fn(),
        isRuntimeProcessAlive: () => false,
      })
    ).toThrow(
      'OpenCode lane lane-a did not confirm stop (no live host process available for verification)'
    );
  });
});

describe('assertEscalatedStopConfirmed', () => {
  const finished: TeamForceStopResult = {
    stopOutcome: 'stopped',
    cleanupOutcome: 'completed',
    killedRuntimePids: [],
    clearedPendingDeliveries: 0,
    diagnostics: [],
  };

  it('accepts the runtime-already-down outcome as the finished stop it is', () => {
    // A team with no owned OpenCode lane ids whose recorded hosts exit before
    // the orchestrator acknowledges: the flow deliberately returns this after
    // its force cleanup and both entry points describe it as having finished
    // the stop, so it must not read as an unconfirmed stop failure.
    expect(() =>
      assertEscalatedStopConfirmed({
        ...finished,
        stopOutcome: 'runtime_already_down',
        cleanupOutcome: 'incomplete',
        diagnostics: [
          'Runtime hosts were gone 12ms into the stop; finished without waiting for the orchestrator acknowledgement',
        ],
      })
    ).not.toThrow();
  });

  it('still rejects an unconfirmed stop and a stop with incomplete cleanup', () => {
    expect(() => assertEscalatedStopConfirmed({ ...finished, stopOutcome: 'timed_out' })).toThrow(
      'team_stop_unconfirmed:timed_out'
    );
    expect(() => assertEscalatedStopConfirmed({ ...finished, stopOutcome: 'stop_failed' })).toThrow(
      'team_stop_unconfirmed:stop_failed'
    );
    expect(() =>
      assertEscalatedStopConfirmed({ ...finished, cleanupOutcome: 'incomplete' })
    ).toThrow('team_stop_unconfirmed:stopped');
  });
});
