import { describe, expect, it } from 'vitest';

import { defaultGoalExtension, describeGoal, goalExtensionRequest } from './autonomousGoalView';

import type { AutonomousGoalStatus } from '@features/agent-backend/contracts';

const now = Date.parse('2026-11-27T12:00:00.000Z');
const goal: AutonomousGoalStatus = {
  goalId: 'TEST-goal',
  revision: 3,
  disposition: 'active',
  startedAt: '2026-11-27T08:00:00.000Z',
  deadlineAt: '2026-11-27T14:30:00.000Z',
  attemptLimit: 100,
  attemptsUsed: 4,
};

describe('autonomous goal extension', () => {
  it('starts from the current limits plus one step, within the shared bounds', () => {
    expect(defaultGoalExtension(goal, now)).toEqual({ durationHours: 7, maxAttempts: 200 });
    expect(
      defaultGoalExtension(
        { ...goal, deadlineAt: '2026-11-28T11:00:00.000Z', attemptLimit: 950 },
        now
      )
    ).toEqual({ durationHours: 24, maxAttempts: 1000 });
    expect(defaultGoalExtension({ ...goal, deadlineAt: '2026-11-27T11:00:00.000Z' }, now)).toEqual({
      durationHours: 4,
      maxAttempts: 200,
    });
  });

  it('never sends an extension that would not raise any limit', () => {
    expect(goalExtensionRequest(goal, { durationHours: 2, maxAttempts: 100 }, now)).toBeNull();
    expect(goalExtensionRequest(goal, { durationHours: 2, maxAttempts: 101 }, now)).toEqual({
      goalId: 'TEST-goal',
      expectedRevision: 3,
      action: 'extend',
      attemptLimit: 101,
    });
    expect(goalExtensionRequest(goal, { durationHours: 3, maxAttempts: 100 }, now)).toEqual({
      goalId: 'TEST-goal',
      expectedRevision: 3,
      action: 'extend',
      deadlineAt: '2026-11-27T15:00:00.000Z',
    });
  });
});

describe('autonomous goal display state', () => {
  it('shows a reached limit instead of ongoing work and allows Close, not Stop', () => {
    expect(describeGoal({ ...goal, reason: 'deadline-reached' })).toMatchObject({
      state: 'timeUp',
      canStop: false,
      canClose: true,
      canExtend: true,
    });
    expect(describeGoal(goal)).toMatchObject({ state: 'active', canStop: true, canClose: false });
  });

  it('keeps the concrete Host attention sentence when the reason is not a fixed code', () => {
    const detail = 'No verified progress after two recovery attempts: Continue task-12.';
    expect(describeGoal({ ...goal, reason: detail })).toMatchObject({
      state: 'active',
      reason: 'other',
      detail,
    });
    expect(describeGoal({ ...goal, reason: 'deadline-reached' })).toMatchObject({
      reason: 'deadlineReached',
      detail: null,
    });
    expect(describeGoal({ ...goal, reason: 'proposal-authority-changed' })).toMatchObject({
      reason: 'other',
      detail: null,
    });
  });

  it('allows Close for stopped and completed goals only', () => {
    expect(describeGoal({ ...goal, disposition: 'stopped' }).canClose).toBe(true);
    expect(describeGoal({ ...goal, disposition: 'finalizing' }).canClose).toBe(false);
    expect(describeGoal({ ...goal, disposition: 'accepted', published: false })).toMatchObject({
      state: 'publishing',
      canClose: false,
      canExtend: false,
    });
    expect(describeGoal({ ...goal, disposition: 'accepted', published: true })).toMatchObject({
      state: 'completed',
      canClose: true,
    });
  });
});
