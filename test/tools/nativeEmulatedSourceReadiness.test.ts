import { describe, expect, it } from 'vitest';

import { captureEmulatedSourceReadinessObservation } from '../../tools/owned-process-broker/nativeEmulatedSourceReadiness';

const binding = { runId: 'TEST-launch', memberId: 'alice-id' };
const definition = {
  launchId: 'TEST-launch',
  rosterRevision: 'TEST-roster',
  members: [{ memberId: 'alice-id', binding, timeoutMs: 120_000 }],
};
const member = (attempt: Record<string, unknown>) => ({ memberId: 'alice-id', binding, attempt });
const base = { attemptId: 'TEST-attempt', hostIncarnation: 'TEST-host' };
const startedAtMs = Date.now() - 1000;
const started = (attempt: Record<string, unknown>) => ({
  launchId: 'TEST-launch',
  rosterRevision: 'TEST-roster',
  admission: { commandId: 'TEST-command', sourceRosterRevision: 'TEST-roster' },
  members: [member({ ...base, startedAtMs, deadlineMs: startedAtMs + 120_000, ...attempt })],
});
const observe = (attempt: Record<string, unknown>) =>
  captureEmulatedSourceReadinessObservation('codex', 60_000, {
    definition,
    commandId: 'TEST-command',
    selected: {
      launchId: 'TEST-launch',
      rosterRevision: 'TEST-roster',
      members: [member({ ...base, claimed: false })],
    },
    started: started(attempt),
  });

describe('captureEmulatedSourceReadinessObservation (codex)', () => {
  it('accepts a claimed attempt and a Windows custody attempt still preparing', () => {
    expect(observe({ claimed: true })).toMatchObject({ attemptId: 'TEST-attempt' });
    expect(observe({ claimed: false, reason: 'preparing', noAllocation: true })?.ceilingMs).toBe(
      120_000
    );
  });

  it('refuses an unclaimed attempt that is not an admitted preparation', () => {
    expect(() => observe({ claimed: false, reason: 'opening', noAllocation: false })).toThrow(
      /readiness attempt/
    );
    expect(() => observe({ claimed: false, reason: 'preparing', noAllocation: false })).toThrow(
      /readiness attempt/
    );
  });
});
