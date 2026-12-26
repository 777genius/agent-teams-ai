import { describe, expect, it } from 'vitest';

import { hostTeamRunId } from '../../../src/features/agent-backend/contracts';

import {
  isActiveProvisioningState,
  isTerminalProvisioningState,
  shouldIgnoreProgressRegression,
  shouldIgnoreProvisioningProgressRegression,
} from '../../../src/renderer/store/team/teamProvisioningStateRules';

import type { TeamProvisioningProgress } from '../../../src/shared/types';

type ProgressState = TeamProvisioningProgress['state'];

const activeStates: ProgressState[] = [
  'validating',
  'spawning',
  'configuring',
  'assembling',
  'finalizing',
  'verifying',
];

const terminalStates: ProgressState[] = ['ready', 'failed', 'disconnected', 'cancelled'];

describe('teamProvisioningStateRules', () => {
  it('classifies active provisioning states', () => {
    for (const state of activeStates) {
      expect(isActiveProvisioningState(state), state).toBe(true);
      expect(isTerminalProvisioningState(state), state).toBe(false);
    }
  });

  it('classifies terminal provisioning states', () => {
    for (const state of terminalStates) {
      expect(isTerminalProvisioningState(state), state).toBe(true);
      expect(isActiveProvisioningState(state), state).toBe(false);
    }
  });

  it('allows active state progressions and regressions to be processed', () => {
    expect(shouldIgnoreProvisioningProgressRegression('spawning', 'validating')).toBe(false);
    expect(shouldIgnoreProvisioningProgressRegression('validating', 'spawning')).toBe(false);
    expect(shouldIgnoreProvisioningProgressRegression('verifying', 'ready')).toBe(false);
  });

  it('prevents ready from regressing except to disconnected', () => {
    expect(shouldIgnoreProvisioningProgressRegression('ready', 'validating')).toBe(true);
    expect(shouldIgnoreProvisioningProgressRegression('ready', 'failed')).toBe(true);
    expect(shouldIgnoreProvisioningProgressRegression('ready', 'cancelled')).toBe(true);
    expect(shouldIgnoreProvisioningProgressRegression('ready', 'ready')).toBe(false);
    expect(shouldIgnoreProvisioningProgressRegression('ready', 'disconnected')).toBe(false);
  });

  it('locks failed, cancelled, and disconnected to their current terminal state', () => {
    expect(shouldIgnoreProvisioningProgressRegression('failed', 'failed')).toBe(false);
    expect(shouldIgnoreProvisioningProgressRegression('failed', 'ready')).toBe(true);
    expect(shouldIgnoreProvisioningProgressRegression('cancelled', 'cancelled')).toBe(false);
    expect(shouldIgnoreProvisioningProgressRegression('cancelled', 'spawning')).toBe(true);
    expect(shouldIgnoreProvisioningProgressRegression('disconnected', 'disconnected')).toBe(false);
    expect(shouldIgnoreProvisioningProgressRegression('disconnected', 'ready')).toBe(true);
  });
});

describe('a retried Host run that keeps its id', () => {
  const hostRun = hostTeamRunId('TEST-handle', 'TEST-launch', 'TEST-revision');
  const progress = (
    state: ProgressState,
    second: number,
    runId = hostRun
  ): TeamProvisioningProgress => ({
    runId,
    teamName: 'TEST-team',
    state,
    message: state,
    startedAt: '2026-12-25T10:00:00.000Z',
    updatedAt: `2026-12-25T10:00:${String(second).padStart(2, '0')}.000Z`,
  });

  it('lets strictly newer progress move on from failed', () => {
    expect(shouldIgnoreProgressRegression(progress('failed', 5), progress('assembling', 6))).toBe(
      false
    );
    expect(shouldIgnoreProgressRegression(progress('failed', 5), progress('ready', 6))).toBe(false);
    // Retrying a member of a launch that finished with errors starts it again; a clean one is final.
    const withErrors = { ...progress('ready', 5), messageSeverity: 'warning' as const };
    expect(shouldIgnoreProgressRegression(withErrors, progress('assembling', 6))).toBe(false);
    expect(shouldIgnoreProgressRegression(withErrors, progress('assembling', 4))).toBe(true);
    expect(shouldIgnoreProgressRegression(progress('ready', 5), progress('assembling', 6))).toBe(
      true
    );
    // A member may fail after others were stopped.
    expect(shouldIgnoreProgressRegression(progress('disconnected', 5), progress('failed', 6))).toBe(
      false
    );
  });

  it('never lets older or equal progress replace a failure, nor a failure replace ready', () => {
    expect(shouldIgnoreProgressRegression(progress('failed', 5), progress('ready', 5))).toBe(true);
    expect(shouldIgnoreProgressRegression(progress('failed', 5), progress('ready', 4))).toBe(true);
    expect(shouldIgnoreProgressRegression(progress('ready', 5), progress('failed', 6))).toBe(true);
  });

  it('lets newer progress leave disconnected, but not older progress', () => {
    const ignores = shouldIgnoreProgressRegression;
    expect(ignores(progress('disconnected', 5), progress('ready', 6))).toBe(false);
    expect(ignores(progress('disconnected', 5), progress('failed', 6))).toBe(false);
    expect(ignores(progress('disconnected', 5), progress('ready', 5))).toBe(true);
    // failed -> disconnected -> ready, and ready -> disconnected -> an older failure
    expect(ignores(progress('failed', 5), progress('disconnected', 6))).toBe(false);
    expect(ignores(progress('ready', 5), progress('disconnected', 6))).toBe(false);
    expect(ignores(progress('disconnected', 6), progress('failed', 4))).toBe(true);
  });

  it('keeps the legacy rule for non-Host runs', () => {
    expect(
      shouldIgnoreProgressRegression(
        progress('failed', 5, 'TEST-legacy'),
        progress('ready', 6, 'TEST-legacy')
      )
    ).toBe(true);
  });
});
