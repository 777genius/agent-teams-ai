import type { TeamLaunchStateReadResult } from '@main/services/team/TeamLaunchStateStore';
import type { ProvisioningRun } from '@main/services/team/provisioning/TeamProvisioningRunModel';
import {
  clearCancelledAggregateRestartState,
  clearPersistedAggregateLaunchStateIfOwned,
  resolveAggregatePrimaryRestartCandidate,
} from '@main/services/team/provisioning/OpenCodeAggregatePrimaryRestartPolicy';
import { describe, expect, it, vi } from 'vitest';

describe('OpenCodeAggregatePrimaryRestartPolicy', () => {
  it('cleans every cancelled restart run without letting cleanup failures mask cancellation', async () => {
    const operations: string[] = [];
    const launchError = new Error('launch cleanup failed');
    const primaryError = new Error('primary cleanup failed');
    const onLaunchClearError = vi.fn<(runId: string, error: unknown) => void>();

    await expect(
      clearCancelledAggregateRestartState({
        runId: 'run-current',
        restartLease: {
          teamName: 'team-a',
          runId: 'run-current',
          candidateRunId: 'run-candidate',
          memberName: 'alice',
          completion: Promise.resolve(),
          precedingLifecycleOperations: [],
          cancelRequested: true,
        },
        clearLaunchState: async (runId) => {
          operations.push(`launch:${runId}`);
          if (runId === 'run-current') throw launchError;
        },
        clearPrimaryLane: async (runId) => {
          operations.push(`primary:${runId}`);
          if (runId === 'run-current') throw primaryError;
        },
        onLaunchClearError,
      })
    ).resolves.toBeUndefined();

    expect(operations).toEqual([
      'launch:run-current',
      'primary:run-current',
      'launch:run-candidate',
      'primary:run-candidate',
    ]);
    expect(onLaunchClearError.mock.calls).toEqual([
      ['run-current', launchError],
      ['run-current', primaryError],
    ]);
  });
});

describe('secondary retry isolation', () => {
  const run = {
    runId: 'run-current',
    processKilled: false,
    cancelRequested: false,
    mixedSecondaryLanes: [{ member: { name: 'alice' } }, { member: { name: 'bob' } }],
  } as ProvisioningRun;
  it('routes a tracked failed secondary to member-only recovery without modifying siblings', () => {
    const before = structuredClone(run);
    expect(
      resolveAggregatePrimaryRestartCandidate({
        runtimeRun: { runId: run.runId, providerId: 'opencode' },
        run,
        memberName: 'alice',
        expectedSecondary: true,
      })
    ).toBeNull();
    expect(run).toEqual(before);
  });
  it.each([null, { ...run, mixedSecondaryLanes: [] }, { ...run, processKilled: true }])(
    'rejects stale secondary ownership before aggregate routing (%j)',
    (candidate) => {
      expect(() =>
        resolveAggregatePrimaryRestartCandidate({
          runtimeRun: { runId: run.runId, providerId: 'opencode' },
          run: candidate,
          memberName: 'alice',
          expectedSecondary: true,
        })
      ).toThrow('refusing aggregate primary restart');
    }
  );
  it('preserves primary member routing', () => {
    expect(
      resolveAggregatePrimaryRestartCandidate({
        runtimeRun: { runId: run.runId, providerId: 'opencode' },
        run,
        memberName: 'primary-member',
      })
    ).toEqual({ runId: run.runId, run });
  });
});

describe('failed aggregate predecessor publication retirement', () => {
  function fixture() {
    let current = true;
    let tracked = 'candidate';
    let persisted: string | null = 'original';
    const lease = {
      teamName: 'team-a',
      runId: 'original',
      candidateRunId: 'candidate',
      memberName: 'tom',
      completion: Promise.resolve(),
      precedingLifecycleOperations: [],
      cancelRequested: false,
    };
    const restarts = new Map([['team-a', lease]]);
    const lastWrittenRunIds = new Map([['team-a', 'original']]);
    const clear = vi.fn(async (_team: string, authorized?: () => boolean, expected?: string) => {
      if (authorized?.() && expected === persisted) persisted = null;
    });
    const readResult = vi.fn(async (): Promise<TeamLaunchStateReadResult> =>
      persisted === null
        ? ({ status: 'absent' } as const)
        : ({ status: 'unreadable', reason: 'retained' } as const)
    );
    const input: Parameters<typeof clearPersistedAggregateLaunchStateIfOwned>[0] = {
      teamName: 'team-a',
      expectedRunId: 'candidate',
      confirmedCancelledRestart: lease,
      retiredPredecessor: { publicationRunId: 'original', isCurrent: () => current },
      getTrackedRunId: () => tracked,
      lastWrittenRunIds,
      restarts,
      launchStateStore: { clear, read: vi.fn(async () => null), readResult },
      withLaunchStateLock: async (operation) => operation(),
      invalidateRuntimeSnapshotCaches: vi.fn(),
    };
    return {
      input,
      clear,
      readResult,
      lease,
      restarts,
      lastWrittenRunIds,
      replace: () => {
        persisted = 'replacement';
      },
      retire: () => {
        current = false;
      },
      trackForeign: () => {
        tracked = 'foreign';
      },
      persisted: () => persisted,
    };
  }

  it('clears the captured predecessor through the original durable comparison', async () => {
    const f = fixture();
    await clearPersistedAggregateLaunchStateIfOwned(f.input);
    expect(f.clear).toHaveBeenCalledWith('team-a', expect.any(Function), 'original');
    expect(f.persisted()).toBeNull();
    expect(f.lastWrittenRunIds.has('team-a')).toBe(false);
    expect(f.input.invalidateRuntimeSnapshotCaches).toHaveBeenCalledWith('team-a');
  });

  it('refuses an unrelated publication, replaced lease, foreign run or foreign writer', async () => {
    for (const change of [
      (f: ReturnType<typeof fixture>) => {
        f.input.retiredPredecessor!.publicationRunId = 'foreign';
      },
      (f: ReturnType<typeof fixture>) => f.restarts.set('team-a', { ...f.lease }),
      (f: ReturnType<typeof fixture>) => f.trackForeign(),
      (f: ReturnType<typeof fixture>) => f.lastWrittenRunIds.set('team-a', 'foreign'),
    ]) {
      const f = fixture();
      change(f);
      await clearPersistedAggregateLaunchStateIfOwned(f.input);
      expect(f.clear).not.toHaveBeenCalled();
      expect(f.persisted()).toBe('original');
    }
  });

  it('does not delete or invalidate a replacement durable publication', async () => {
    const f = fixture();
    f.replace();
    await clearPersistedAggregateLaunchStateIfOwned(f.input);
    expect(f.persisted()).toBe('replacement');
    expect(f.lastWrittenRunIds.get('team-a')).toBe('original');
    expect(f.input.invalidateRuntimeSnapshotCaches).not.toHaveBeenCalled();
  });

  it('rechecks current ownership inside the queued clear and retains debt on unreadable readback', async () => {
    const f = fixture();
    f.clear.mockImplementationOnce(async (_team, authorized, expected) => {
      f.retire();
      expect(authorized?.()).toBe(false);
      expect(expected).toBe('original');
    });
    await clearPersistedAggregateLaunchStateIfOwned(f.input);
    expect(f.persisted()).toBe('original');
    expect(f.lastWrittenRunIds.get('team-a')).toBe('original');
    expect(f.input.invalidateRuntimeSnapshotCaches).not.toHaveBeenCalled();

    const unreadable = fixture();
    unreadable.readResult.mockResolvedValueOnce({ status: 'unreadable', reason: 'retained' });
    await clearPersistedAggregateLaunchStateIfOwned(unreadable.input);
    expect(unreadable.lastWrittenRunIds.get('team-a')).toBe('original');
    expect(unreadable.input.invalidateRuntimeSnapshotCaches).not.toHaveBeenCalled();
  });
});
