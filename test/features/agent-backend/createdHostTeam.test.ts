// @vitest-environment node
import { READINESS_EPOCH_MAX_MS } from '@agent-teams/legacy-agent-host/management/readiness-epoch';
import { describe, expect, it, vi } from 'vitest';

import {
  createLaunchedHostTeam,
  prepareCreatedHostTeam,
} from '../../../src/features/agent-backend/main/application/createdHostTeam';
import { TeamCreationWorkspaceRefused } from '../../../src/features/agent-backend/contracts/creation';
import { createdTeamSelectionSignature } from '../../../src/shared/utils/createdTeamReadiness';
import { ForegroundModelChecks } from '../../../src/features/agent-backend/main/application/ForegroundModelChecks';
import { CapturedCreationAccounts } from '../../../src/features/agent-backend/main/composition/CapturedCreationAccounts';
import { prepareCreatedAccountTeam } from '../../../src/features/agent-backend/main/composition/prepareCreatedAccountTeam';

import type { CapturedTeamCreationPort } from '../../../src/features/agent-backend/main/application/createdHostTeam';
import type { TeamCreateRequest } from '../../../src/shared/types/team';

const draft: TeamCreateRequest = {
  teamName: 'test-created',
  cwd: '/TEST/workspace',
  providerId: 'anthropic',
  model: 'TEST-model',
  prompt: 'original prompt',
  members: [],
};
const snapshot = (ready: boolean) => ({
  preparationId: 'TEST-preparation',
  draftDigest: 'a'.repeat(64),
  ready,
  probes: [
    {
      memberName: 'team-lead',
      commandId: 'TEST-probe',
      model: 'TEST-model',
      phase: ready ? ('completed' as const) : ('running' as const),
      ok: ready,
      expiresAt: Date.now() + 60_000,
    },
  ],
});

describe('captured Create application boundary', () => {
  it('awaits superseded native cleanup, skips intermediate drafts and deduplicates the latest pending check', async () => {
    const checks = new ForegroundModelChecks(),
      effects: string[] = [];
    let releaseOld!: () => void;
    const oldClosing = new Promise<void>((resolve) => {
      releaseOld = resolve;
    });
    const old = checks.run('original', async (current) => {
      effects.push('old admitted');
      await oldClosing;
      expect(current()).toBe(false);
      effects.push('old cleanup complete');
      return { ready: false, message: 'cancelled' };
    });
    const middle = checks.run('intermediate', async () => {
      effects.push('unexpected intermediate admission');
      return { ready: true, message: 'unexpected' };
    });
    const newest = checks.run('latest', async (current) => {
      expect(current()).toBe(true);
      effects.push('latest admitted');
      return { ready: true, message: 'latest' };
    });
    expect(
      checks.run('latest', async () => {
        throw new Error('duplicate admission');
      })
    ).toBe(newest);
    expect(effects).toEqual(['old admitted']);
    releaseOld();
    await old;
    await middle;
    expect((await newest).ready).toBe(true);
    expect(effects).toEqual(['old admitted', 'old cleanup complete', 'latest admitted']);
  });
  it('checks the whole immutable draft without creating Team state and cancels the original probe after context loss', async () => {
    let current = true;
    const calls: string[] = [];
    const target: CapturedTeamCreationPort = {
      prepare: vi.fn(async (action, input) => {
        calls.push(action);
        expect(input.draft.savedSettings.prompt).toBe('original prompt');
        return snapshot(false);
      }),
      status: vi.fn(async () => true),
      submit: vi.fn(async () => {
        throw new Error('unexpected Create effect');
      }),
    };
    const request = structuredClone(draft);
    const checking = prepareCreatedHostTeam({
      target,
      contextId: 'local',
      preparationId: 'TEST-preparation',
      draft: request,
      guard: { isCurrent: () => current },
      wait: async () => {
        current = false;
      },
    });
    request.prompt = 'late mutation';
    await expect(checking).rejects.toThrow();
    expect(calls).toEqual(['prepare', 'probe.cancel']);
    expect(target.submit).not.toHaveBeenCalled();
  });
  it('polls only the light status while the original group runs and reads in full once it stops', async () => {
    const calls: string[] = [];
    let polls = 0;
    const target: CapturedTeamCreationPort = {
      prepare: vi.fn(async (action) => {
        calls.push(action);
        return snapshot(action === 'probe.read');
      }),
      status: vi.fn(async (probeCommandId, input) => {
        expect(probeCommandId).toBe('TEST-probe');
        expect(input.preparationId).toBe('TEST-preparation');
        calls.push('status');
        return ++polls < 25;
      }),
      submit: vi.fn(),
    };
    const checked = await prepareCreatedHostTeam({
      target,
      contextId: 'local',
      preparationId: 'TEST-preparation',
      draft,
      guard: { isCurrent: () => true },
      wait: async () => {},
    });
    expect(checked.ready).toBe(true);
    // 25 waiting polls cost one full verified read, not 25.
    expect(calls.filter((call) => call === 'status')).toHaveLength(25);
    expect(calls.filter((call) => call !== 'status')).toEqual(['prepare', 'probe.read', 'probe.cancel']);
  });
  it('explains a missing project folder instead of reporting a hold', async () => {
    const target: CapturedTeamCreationPort = {
      prepare: vi.fn(async (action) => {
        if (action === 'prepare') throw new TeamCreationWorkspaceRefused(true);
        return snapshot(false);
      }),
      status: vi.fn(),
      submit: vi.fn(),
    };
    const checked = await prepareCreatedHostTeam({
      target,
      contextId: 'local',
      preparationId: 'TEST-preparation',
      draft,
      guard: { isCurrent: () => true },
      wait: async () => {},
    });
    expect(checked).toEqual({
      ready: false,
      message: 'Project folder does not exist. Create it first.',
    });
  });
  it('shows the real path of a symlinked project folder', async () => {
    const target: CapturedTeamCreationPort = {
      prepare: vi.fn(async () => {
        throw new TeamCreationWorkspaceRefused(false, '/TEST/real/workspace');
      }),
      status: vi.fn(),
      submit: vi.fn(),
    };
    const checked = await prepareCreatedHostTeam({
      target,
      contextId: 'local',
      preparationId: 'TEST-preparation',
      draft,
      guard: { isCurrent: () => true },
      wait: async () => {},
    });
    expect(checked).toEqual({
      ready: false,
      message: 'Project folder must be given by its real path: /TEST/real/workspace',
    });
  });
  it('treats a failed or unknown status as "read in full now", never as an outcome', async () => {
    for (const status of [
      async () => {
        throw new Error('TEST status unavailable');
      },
      async () => 'running' as unknown as boolean,
    ]) {
      const calls: string[] = [];
      const target: CapturedTeamCreationPort = {
        prepare: vi.fn(async (action) => {
          calls.push(action);
          return snapshot(action === 'probe.read');
        }),
        status: vi.fn(async () => {
          calls.push('status');
          return status();
        }),
        submit: vi.fn(),
      };
      const checked = await prepareCreatedHostTeam({
        target,
        contextId: 'local',
        preparationId: 'TEST-preparation',
        draft,
        guard: { isCurrent: () => true },
        wait: async () => {},
      });
      expect(checked.ready).toBe(true);
      expect(calls).toEqual(['prepare', 'status', 'probe.read', 'probe.cancel']);
    }
  });
  it('stops waiting on a status that always answers "running" at the original group deadline', async () => {
    vi.useFakeTimers({ toFake: ['performance', 'Date'] });
    try {
      const startedAt = performance.now();
      const calls: string[] = [];
      const target: CapturedTeamCreationPort = {
        prepare: vi.fn(async (action) => {
          calls.push(action);
          return snapshot(false);
        }),
        status: vi.fn(async () => true),
        submit: vi.fn(),
      };
      const checked = await prepareCreatedHostTeam({
        target,
        contextId: 'local',
        preparationId: 'TEST-preparation',
        draft,
        guard: { isCurrent: () => true },
        wait: async () => {
          vi.advanceTimersByTime(5_000);
          if (performance.now() - startedAt > 2 * READINESS_EPOCH_MAX_MS)
            throw new Error('TEST waiting outlived every deadline');
        },
      });
      expect(checked).toMatchObject({ ready: false, message: expect.stringContaining('timed out') });
      // The group request budget ends the wait, not the sanity cap of the whole flow.
      expect(performance.now() - startedAt).toBeLessThanOrEqual(READINESS_EPOCH_MAX_MS + 5_000);
      expect(calls).toEqual(['prepare', 'probe.read', 'probe.cancel']);
    } finally {
      vi.useRealTimers();
    }
  });
  it('returns finite scoped proof only for the completed original draft and refuses edited submit before effects', async () => {
    const target: CapturedTeamCreationPort = {
      prepare: vi.fn(async (action) => snapshot(action !== 'prepare')),
      status: vi.fn(async () => false),
      submit: vi.fn(async () => {
        throw new Error('unexpected Create effect');
      }),
    };
    const checked = await prepareCreatedHostTeam({
      target,
      contextId: 'local',
      preparationId: 'TEST-preparation',
      draft,
      guard: { isCurrent: () => true },
      wait: async () => {},
    });
    expect(checked.ready).toBe(true);
    expect(checked.createdTeamReadiness).toMatchObject({
      preparationId: 'TEST-preparation',
      selectionSignature: createdTeamSelectionSignature(draft),
      draftDigest: 'a'.repeat(64),
    });
    await expect(
      createLaunchedHostTeam({
        target,
        contextId: 'local',
        guard: { isCurrent: () => true },
        request: {
          ...draft,
          prompt: 'different product intent',
          command: { commandId: 'TEST-create', idempotencyKey: 'TEST-create' },
          createdTeamReadiness: checked.createdTeamReadiness,
        },
      })
    ).rejects.toThrow();
    expect(target.submit).not.toHaveBeenCalled();
    expect(JSON.stringify(checked)).not.toContain('profileId');
  });
  it('runs one Host check for the Claude and Codex rows of a mixed form and Create accepts that proof', async () => {
    const mixed: TeamCreateRequest = {
      ...draft,
      members: [{ name: 'cx', providerId: 'codex' }] as TeamCreateRequest['members'],
    };
    const calls: string[] = [];
    const target: CapturedTeamCreationPort = {
      prepare: vi.fn(async (action) => {
        calls.push(action);
        return snapshot(action !== 'prepare');
      }),
      status: vi.fn(async () => false),
      submit: vi.fn(async () => {
        throw new Error('TEST submitted');
      }),
    };
    const shared = {
      checks: new ForegroundModelChecks(),
      accounts: new CapturedCreationAccounts(async () => undefined),
      capture: async () => target,
      contextId: 'local',
      preparationId: 'TEST-preparation',
      guard: { isCurrent: () => true },
    };
    // The dialog checks each provider row with its own copy of the same form.
    const [claude, codex] = await Promise.all([
      prepareCreatedAccountTeam({ ...shared, draft: structuredClone(mixed) }),
      prepareCreatedAccountTeam({ ...shared, draft: structuredClone(mixed) }),
    ]);
    expect(codex).toEqual(claude);
    expect(claude.createdTeamReadiness?.selectionSignature).toBe(
      createdTeamSelectionSignature(mixed)
    );
    expect(calls).toEqual(['prepare', 'probe.read', 'probe.cancel']);
    await expect(
      createLaunchedHostTeam({
        target,
        contextId: 'local',
        guard: { isCurrent: () => true },
        request: {
          ...structuredClone(mixed),
          command: { commandId: 'TEST-create', idempotencyKey: 'TEST-create' },
          createdTeamReadiness: claude.createdTeamReadiness,
        },
      })
    ).rejects.toThrow('TEST submitted');
    expect(target.submit).toHaveBeenCalledTimes(1);
    // Create submits the very draft input the preflight prepared, under the same preparation.
    expect(vi.mocked(target.submit).mock.calls[0]?.[1]).toEqual(
      vi.mocked(target.prepare).mock.calls[0]?.[1]
    );
  });
  it('gives every provider group a request budget up to the readiness epoch so three slow groups outlast the old 100 s clock', async () => {
    vi.useFakeTimers({ toFake: ['performance', 'Date'] });
    try {
      const groups = ['team-lead', 'alice', 'bob'];
      let started = 0;
      let startedAt = 0;
      const budgets: number[] = [];
      const view = () => ({
        preparationId: 'TEST-preparation',
        draftDigest: 'a'.repeat(64),
        ready: started === groups.length && performance.now() - startedAt >= 80_000,
        probes: groups.map((memberName, index) => {
          const done =
            index < started - 1 || (index === started - 1 && performance.now() - startedAt >= 80_000);
          return {
            memberName,
            commandId: `TEST-probe-${index}`,
            model: 'TEST-model',
            phase: index >= started ? ('not-started' as const) : done ? ('completed' as const) : ('running' as const),
            ok: done,
            expiresAt: Date.now() + 180_000,
          };
        }),
      });
      const target: CapturedTeamCreationPort = {
        prepare: vi.fn(async (action, _input, readiness) => {
          if (action === 'prepare') {
            started += 1;
            startedAt = performance.now();
            if (readiness) budgets.push(readiness.remainingMs());
          }
          return view();
        }),
        // A running group reports "still running" until its own 80 s check completes.
        status: vi.fn(async () => performance.now() - startedAt < 80_000),
        submit: vi.fn(),
      };
      const request = structuredClone(draft);
      request.members = [
        { name: 'alice', providerId: 'opencode', model: 'x/TEST' },
      ] as TeamCreateRequest['members'];
      const checked = await prepareCreatedHostTeam({
        target,
        contextId: 'local',
        preparationId: 'TEST-preparation',
        draft: request,
        guard: { isCurrent: () => true },
        wait: async () => {
          vi.advanceTimersByTime(5_000);
        },
      });
      // 3 groups x 80 s = 240 s of flow: it timed out at the old 90-100 s clock.
      expect(checked.ready).toBe(true);
      expect(started).toBe(3);
      expect(budgets).toHaveLength(3);
      for (const budget of budgets) {
        expect(budget).toBeLessThanOrEqual(READINESS_EPOCH_MAX_MS);
        expect(budget).toBeGreaterThan(READINESS_EPOCH_MAX_MS - 10_000);
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
