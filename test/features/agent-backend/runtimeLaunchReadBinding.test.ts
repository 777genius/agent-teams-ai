import { describe, expect, it, vi } from 'vitest';

import { createRuntimeTeamLaunch } from '../../../packages/legacy-agent-host/src/composition/createRuntimeTeamLaunch';
import { runtimeDigest } from '../../../packages/legacy-agent-host/src/runtime/identity';
import { emptySession } from '../../../packages/legacy-agent-host/src/runtime/sessionState';
import { projectLaunchRecord } from '../../../packages/legacy-agent-host/src/team-launch/projectLaunchRestorations';

import type { RuntimeMemberObservation } from '../../../packages/legacy-agent-host/src/composition/MemberEntry';
import type {
  RuntimeLaunchPort,
  TeamLaunchRecord,
} from '../../../packages/legacy-agent-host/src/team-launch/contracts';

const captured = vi.hoisted(() => ({ runtime: undefined as RuntimeLaunchPort | undefined }));
vi.mock('../../../packages/legacy-agent-host/src/composition/TeamLaunchComposition', () => ({
  createCapturedTeamLaunch: vi.fn(),
  memberInitialInstructions: vi.fn(),
  publishPreparedInitialMembers: vi.fn(),
  reopenCapturedTeamLaunch: (input: { runtime: RuntimeLaunchPort }) => {
    captured.runtime = input.runtime;
    return {};
  },
}));

describe('exact current Host launch observation', () => {
  it.each([true, false])(
    'selects the restored cold generation, with explicit Stop witness=%s',
    (explicitStop) => {
      const binding = {
        backendId: 'TEST-host',
        teamId: 'TEST-team',
        runId: 'TEST-run',
        memberId: 'TEST-member',
        generation: 'TEST-original',
      };
      const restored = { ...binding, generation: 'TEST-restored' };
      const oldRecord = emptySession(binding, 'TEST-profile', 'TEST-host');
      const record = emptySession(restored, 'TEST-profile', 'TEST-host');
      for (const row of [oldRecord, record]) {
        row.phase = 'closed';
        row.custody = 'released';
        row.closeClaimed = true;
        row.config = { configRevision: 'TEST-config' } as typeof row.config;
      }
      if (explicitStop)
        record.explicitStop = { commandId: 'TEST-stop', bindingDigest: runtimeDigest(restored) };
      const observations = [binding, restored].map((selected) => ({
        profile: { memberId: binding.memberId },
        binding: selected,
        assertOriginal: vi.fn(),
      })) as unknown as RuntimeMemberObservation[];
      const readCapturedSession = vi.fn((selected: typeof binding) => ({
        record: selected.generation === restored.generation ? record : oldRecord,
        attached: false,
      }));
      createRuntimeTeamLaunch({
        original: true,
        root: '/TEST-owned',
        team: {},
        entries: [],
        runtime: { readCapturedSession },
        readObservations: () => observations,
        assertOriginal() {},
        principalId: 'TEST-owner',
        hostIncarnation: 'TEST-cold',
        isCurrent: () => true,
        isSealed: () => false,
        assertWriter() {},
        onProgress() {},
        trackOpening: (pending: unknown) => pending,
      } as unknown as Parameters<typeof createRuntimeTeamLaunch>[0]);
      const attempt = {
        attemptId: 'TEST-restore',
        claimed: true,
        everReady: true,
        status: 'ready',
        reason: 'context-applied',
        nativeReady: true,
        usable: true,
        controlAvailable: true,
        noAllocation: false,
      };
      const launch = {
        definition: {
          members: [
            {
              memberId: binding.memberId,
              binding: {
                generation: restored.generation,
                memberId: restored.memberId,
                runId: restored.runId,
                teamId: restored.teamId,
                backendId: restored.backendId,
              },
              configRevision: 'TEST-config',
              configurationDigest: 'a'.repeat(64),
              contextDigest: 'b'.repeat(64),
              skipped: false,
            },
          ],
        },
        members: [
          { memberId: binding.memberId, attempts: [attempt], currentAttemptId: attempt.attemptId },
        ],
      } as unknown as TeamLaunchRecord;
      projectLaunchRecord.call(
        {
          options: { runtime: captured.runtime },
          active: new Map(),
          current: () => attempt,
          now: () => 1000,
        } as unknown as ThisParameterType<typeof projectLaunchRecord>,
        launch
      );
      expect(readCapturedSession).toHaveBeenCalledExactlyOnceWith(restored);
      expect(attempt.reason).toBe(explicitStop ? 'explicit-stop' : 'stopped');
      expect(attempt.status).toBe('failed');
      expect(observations[0].assertOriginal).not.toHaveBeenCalled();
      expect(observations[1].assertOriginal).toHaveBeenCalledTimes(2);
    }
  );
});
