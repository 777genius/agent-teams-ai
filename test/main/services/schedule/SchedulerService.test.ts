/**
 * SchedulerService tests — covers cron job lifecycle, warm-up, execution flow,
 * concurrency locks, auto-pause on consecutive failures, and recovery.
 */

import { hostTeamSelectionKey } from '@features/agent-backend/contracts';
import { randomUUID } from 'crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ExecutionRequest, ScheduledTaskResult } from '../../../../src/main/services/schedule/ScheduledTaskExecutor';
import type { ScheduleRepository } from '../../../../src/main/services/schedule/ScheduleRepository';
import type { WarmUpFn } from '../../../../src/main/services/schedule/SchedulerService';
import type { ScheduleTargetAdmission } from '@main/services/schedule/scheduledTeamTarget';
import type { ScheduleDispatcher } from '@main/services/schedule/SelectedScheduleDispatcher';
import type { Schedule, ScheduleChangeEvent, ScheduleRun } from '@shared/types';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('croner', () => {
  const jobs = new Map<string, { callback: () => void; paused: boolean; stopped: boolean }>();

  class MockCron {
    private id: string;
    private callback: () => void;
    private _paused: boolean;
    private _stopped = false;
    private _expression: string;
    private _timezone: string;

    constructor(
      expression: string,
      optsOrCallback: Record<string, unknown> | (() => void),
      maybeCallback?: () => void
    ) {
      this.id = randomUUID();
      this._expression = expression;

      if (typeof optsOrCallback === 'function') {
        this.callback = optsOrCallback;
        this._paused = false;
        this._timezone = 'UTC';
      } else {
        this.callback = maybeCallback!;
        this._paused = !!optsOrCallback.paused;
        this._timezone = (optsOrCallback.timezone as string) ?? 'UTC';
      }

      jobs.set(this.id, { callback: this.callback, paused: this._paused, stopped: this._stopped });
    }

    nextRun(): Date | null {
      if (this._stopped) return null;
      return new Date(Date.now() + 3600_000); // 1 hour from now
    }

    nextRuns(count: number): Date[] {
      if (this._stopped) return [];
      return Array.from({ length: count }, (_, i) =>
        new Date(Date.now() + (i + 1) * 3600_000)
      );
    }

    msToNext(): number | null {
      if (this._stopped || this._paused) return null;
      return 3600_000; // 1 hour
    }

    pause(): void {
      this._paused = true;
    }

    resume(): void {
      this._paused = false;
    }

    stop(): void {
      this._stopped = true;
      jobs.delete(this.id);
    }

    /** Test helper: simulate a cron tick */
    _trigger(): void {
      if (!this._stopped && !this._paused) {
        this.callback();
      }
    }
  }

  return { Cron: MockCron };
});

vi.mock('@main/utils/pathDecoder', () => ({
  getSchedulesBasePath: () => '/tmp/test-schedules',
}));

// ---------------------------------------------------------------------------
// Test Helpers
// ---------------------------------------------------------------------------

function createMockRepository(): ScheduleRepository {
  const schedules = new Map<string, Schedule>();
  const runs = new Map<string, ScheduleRun[]>();

  return {
    listSchedules: vi.fn(async () => [...schedules.values()]),
    getSchedule: vi.fn(async (id: string) => schedules.get(id) ?? null),
    getSchedulesByTeam: vi.fn(async (teamName: string) =>
      [...schedules.values()].filter((s) => s.teamName === teamName)
    ),
    saveSchedule: vi.fn(async (schedule: Schedule, options?: { mustExist: true }) => {
      if (options?.mustExist && !schedules.has(schedule.id)) throw new Error('Schedule no longer exists');
      schedules.set(schedule.id, schedule);
    }),
    updateSchedule: vi.fn(async (id: string, update: (current: Schedule) => Schedule | null) => {
      const current = schedules.get(id);
      const updated = current ? update(current) : null;
      if (updated) schedules.set(id, updated);
      return updated;
    }),
    deleteSchedule: vi.fn(async (id: string, onCommitted?: () => void | Promise<void>) => {
      schedules.delete(id);
      await onCommitted?.();
      runs.delete(id);
    }),
    listRuns: vi.fn(async (scheduleId: string) => runs.get(scheduleId) ?? []),
    getLatestRun: vi.fn(async (scheduleId: string) => {
      const r = runs.get(scheduleId);
      return r?.[0] ?? null;
    }),
    saveRun: vi.fn(async (run: ScheduleRun) => {
      const existing = runs.get(run.scheduleId) ?? [];
      const index = existing.findIndex((r) => r.id === run.id);
      if (index >= 0) {
        existing[index] = run;
      } else {
        existing.unshift(run);
      }
      runs.set(run.scheduleId, existing);
    }),
    pruneOldRuns: vi.fn(async () => 0),
    saveRunLogs: vi.fn(async () => undefined),
    getRunLogs: vi.fn(async () => ({ stdout: '', stderr: '' })),
  };
}

function createMockExecutor() {
  const executeFn = vi.fn<(req: ExecutionRequest) => Promise<ScheduledTaskResult>>();
  executeFn.mockResolvedValue({
    exitCode: 0,
    stdout: 'Task completed successfully',
    stderr: '',
    summary: 'Task completed successfully',
    durationMs: 1234,
  });

  return {
    execute: executeFn,
    cancel: vi.fn(() => true),
    cancelAll: vi.fn(),
    get activeCount() {
      return 0;
    },
  };
}

function makeSchedule(overrides?: Partial<Schedule>): Schedule {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    teamName: 'test-team',
    label: 'Test Schedule',
    cronExpression: '0 9 * * 1-5',
    timezone: 'UTC',
    status: 'active',
    warmUpMinutes: 15,
    maxConsecutiveFailures: 3,
    consecutiveFailures: 0,
    maxTurns: 50,
    createdAt: now,
    updatedAt: now,
    launchConfig: {
      cwd: '/tmp/test-project',
      prompt: 'Run tests and report results',
    },
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('SchedulerService', () => {
  let repo: ScheduleRepository;
  let executor: ReturnType<typeof createMockExecutor>;
  let warmUpFn: ReturnType<typeof vi.fn<WarmUpFn>>;
  let events: ScheduleChangeEvent[];

  // Dynamic import to apply mocks
  let SchedulerService: typeof import('../../../../src/main/services/schedule/SchedulerService').SchedulerService;

  beforeEach(async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });

    repo = createMockRepository();
    executor = createMockExecutor();
    warmUpFn = vi.fn<WarmUpFn>().mockResolvedValue({ ready: true, message: 'ready' });
    events = [];

    const mod = await import('../../../../src/main/services/schedule/SchedulerService');
    SchedulerService = mod.SchedulerService;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function createService() {
    const service = new SchedulerService(
      repo,
      executor as unknown as ConstructorParameters<typeof SchedulerService>[1],
      warmUpFn
    );
    service.setChangeEmitter((event) => events.push(event));
    return service;
  }

  it('blocks project aliases at create and manual launch admission and says why', async () => {
    const service = new SchedulerService(
      repo, executor as never, warmUpFn, undefined,
      async (name) => name.startsWith('ptc-')
        ? { allowed: false, reason: 'Schedule the team itself, not its project copy' }
        : { allowed: true }
    );
    await expect(service.createSchedule({
      teamName: 'ptc-project-a',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project-a', prompt: 'must never dispatch' },
    })).rejects.toThrow('Schedule the team itself, not its project copy');
    expect(repo.saveSchedule).not.toHaveBeenCalled();

    const previous = makeSchedule({ teamName: 'ptc-project-a' });
    await repo.saveSchedule(previous);
    await expect(service.triggerNow(previous.id)).rejects.toThrow('project copy');
    await expect(service.resumeSchedule(previous.id)).rejects.toThrow('project copy');
    expect(executor.execute).not.toHaveBeenCalled();
  });

  it('keeps a generic reason for an admission that only says no', async () => {
    const service = new SchedulerService(
      repo, executor as never, warmUpFn, undefined, async () => false
    );
    await expect(service.createSchedule({
      teamName: 'any-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project-a', prompt: 'must never dispatch' },
    })).rejects.toThrow('Scheduling is unavailable for this team');
  });

  it('asks the admission about the project folder when a schedule is created or edited', async () => {
    const admit = vi.fn(async (_team: string, change?: { cwd?: string }) =>
      change?.cwd === '/tmp/gone'
        ? { allowed: false as const, reason: 'The project folder does not exist' }
        : { allowed: true as const }
    );
    const service = new SchedulerService(repo, executor as never, warmUpFn, undefined, admit);
    const input = {
      teamName: 'builders',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project-a', prompt: 'go' },
    };
    const created = await service.createSchedule(input);
    expect(admit).toHaveBeenCalledWith('builders', { cwd: '/tmp/project-a' });

    await expect(
      service.createSchedule({ ...input, launchConfig: { cwd: '/tmp/gone', prompt: 'go' } })
    ).rejects.toThrow('The project folder does not exist');
    await expect(
      service.updateSchedule(created.id, { launchConfig: { cwd: '/tmp/gone', prompt: 'go' } })
    ).rejects.toThrow('The project folder does not exist');
    expect((await repo.getSchedule(created.id))?.launchConfig.cwd).toBe('/tmp/project-a');
    // An edit also tells the admission which folder the schedule has now (a project can not move).
    expect(admit).toHaveBeenCalledWith('builders', { cwd: '/tmp/gone', from: '/tmp/project-a' });
    await service.updateSchedule(created.id, { label: 'no folder named' });
    expect(admit).toHaveBeenLastCalledWith('builders', { cwd: undefined, from: '/tmp/project-a' });
    await service.stop();
  });

  it('records a team refused at fire time as a skipped run with the reason, never executing it', async () => {
    let calls = 0;
    // Allowed at the manual trigger, refused when the run itself is admitted (state changed in between).
    const service = new SchedulerService(
      repo, executor as never, warmUpFn, undefined,
      async () => (++calls === 1
        ? { allowed: true }
        : { allowed: false, reason: 'Team metadata is unreadable' })
    );
    service.setChangeEmitter((event) => events.push(event));
    const schedule = makeSchedule({ teamName: 'builders' });
    await repo.saveSchedule(schedule);
    await service.triggerNow(schedule.id);
    await vi.advanceTimersByTimeAsync(500);

    const runs = await repo.listRuns(schedule.id);
    expect(runs[0]?.status).toBe('skipped');
    expect(runs[0]?.summary).toContain('Team metadata is unreadable');
    expect(executor.execute).not.toHaveBeenCalled();
    expect(events.some((e) => e.type === 'run-failed')).toBe(false);
    await service.stop();
  });

  // --- Lifecycle ---

  it('start() loads schedules and creates cron jobs for active ones', async () => {
    const active = makeSchedule({ status: 'active' });
    const paused = makeSchedule({ status: 'paused' });
    await repo.saveSchedule(active);
    await repo.saveSchedule(paused);

    const service = createService();
    await service.start();

    // listSchedules should be called
    expect(repo.listSchedules).toHaveBeenCalled();

    await service.stop();
  });

  it('reloads persisted valid cron jobs after a scheduler restart', async () => {
    const first = createService();
    const schedule = await first.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });
    await first.stop();

    const restarted = createService();
    await restarted.start();
    const jobs = (restarted as unknown as { cronJobs: Map<string, unknown> }).cronJobs;
    expect(jobs.has(schedule.id)).toBe(true);
    expect(await restarted.getSchedule(schedule.id)).toEqual(schedule);
    await restarted.stop();
  });

  it('ignores a malformed historic timezone without blocking other active jobs', async () => {
    const valid = makeSchedule({ cronExpression: '0 9 * * *' });
    const invalid = makeSchedule({ timezone: 'Mars/Olympus' });
    await repo.saveSchedule(valid);
    await repo.saveSchedule(invalid);

    const service = createService();
    await service.start();
    const jobs = (service as unknown as { cronJobs: Map<string, unknown> }).cronJobs;
    expect(jobs.has(valid.id)).toBe(true);
    expect(jobs.has(invalid.id)).toBe(false);
    expect((await service.getSchedule(invalid.id))?.status).toBe('active');
    // Invalid historic data is reported, without aborting the valid cron jobs.
    expect(vi.mocked(console.error).mock.calls.map((args) => args.map(String).join(' ')))
      .toEqual([expect.stringContaining('Failed to create cron job')]);
    vi.mocked(console.error).mockClear();
    await service.stop();
  });

  it('stop() cancels all active executions and clears state', async () => {
    const service = createService();
    await service.start();
    await service.stop();

    expect(executor.cancelAll).toHaveBeenCalled();
  });

  // --- CRUD ---

  it('does not create an active record with an unknown timezone', async () => {
    const service = createService();
    await expect(service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'Mars/Olympus',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    })).rejects.toThrow('Invalid schedule timezone');

    expect(repo.saveSchedule).not.toHaveBeenCalled();
    expect(events).toHaveLength(0);
    await service.stop();
  });

  it('normalizes padded timing before persisting creation and edits', async () => {
    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: ' 0 9 * * * ',
      timezone: ' UTC ',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });
    expect(schedule.cronExpression).toBe('0 9 * * *');
    expect(schedule.timezone).toBe('UTC');
    const updated = await service.updateSchedule(schedule.id, {
      cronExpression: ' 0 10 * * * ',
      timezone: ' Europe/Chisinau ',
    });
    expect(updated.cronExpression).toBe('0 10 * * *');
    expect(updated.timezone).toBe('Europe/Chisinau');
    await service.stop();
  });

  it('keeps the timer and record intact when persistence rejects a valid edit', async () => {
    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });
    const removeJob = vi.spyOn(service as unknown as {
      removeCronJob(id: string): void
    }, 'removeCronJob');
    vi.mocked(repo.saveSchedule).mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(service.updateSchedule(schedule.id, { cronExpression: '0 10 * * *' }))
      .rejects.toThrow('storage unavailable');
    expect(await service.getSchedule(schedule.id)).toEqual(schedule);
    expect(removeJob).not.toHaveBeenCalled();
    await service.stop();
  });

  it('keeps the previously active record unchanged when a timing edit fails', async () => {
    const service = createService();
    const previous = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });
    const saveCount = vi.mocked(repo.saveSchedule).mock.calls.length;

    await expect(service.updateSchedule(previous.id, {
      label: 'should not persist',
      timezone: 'Not/A_Real_Timezone',
    })).rejects.toThrow('Invalid schedule timezone');

    expect(vi.mocked(repo.saveSchedule).mock.calls).toHaveLength(saveCount);
    expect(await service.getSchedule(previous.id)).toEqual(previous);
    await service.stop();
  });

  it('does not resume a paused historic schedule with invalid timing', async () => {
    const service = createService();
    const historic = makeSchedule({ status: 'paused', timezone: 'Invalid/Timezone' });
    await repo.saveSchedule(historic);
    const savedCount = vi.mocked(repo.saveSchedule).mock.calls.length;
    const removeJob = vi.spyOn(service as unknown as {
      removeCronJob(id: string): void
    }, 'removeCronJob');

    await expect(service.resumeSchedule(historic.id)).rejects.toThrow('Invalid schedule timezone');
    expect(vi.mocked(repo.saveSchedule).mock.calls).toHaveLength(savedCount);
    expect(await repo.getSchedule(historic.id)).toEqual(historic);
    expect(removeJob).not.toHaveBeenCalled();
    await service.stop();
  });

  it('keeps a paused schedule intact if resume persistence fails', async () => {
    const service = createService();
    const paused = makeSchedule({ status: 'paused' });
    await repo.saveSchedule(paused);
    const removeJob = vi.spyOn(service as unknown as {
      removeCronJob(id: string): void
    }, 'removeCronJob');
    vi.mocked(repo.saveSchedule).mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(service.resumeSchedule(paused.id)).rejects.toThrow('storage unavailable');
    expect(await repo.getSchedule(paused.id)).toEqual(paused);
    expect(removeJob).not.toHaveBeenCalled();
    await service.stop();
  });

  it('keeps a live schedule running if pause persistence fails', async () => {
    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });
    const jobs = (service as unknown as {
      cronJobs: Map<string, { pause(): void }>;
    }).cronJobs;
    const liveJob = jobs.get(schedule.id);
    expect(liveJob).toBeDefined();
    const pauseJob = vi.spyOn(liveJob!, 'pause');
    vi.mocked(repo.saveSchedule).mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(service.pauseSchedule(schedule.id)).rejects.toThrow('storage unavailable');
    expect(await repo.getSchedule(schedule.id)).toEqual(schedule);
    expect(pauseJob).not.toHaveBeenCalled();
    expect(jobs.get(schedule.id)).toBe(liveJob);
    await service.stop();
  });

  it('keeps a live schedule intact if deletion persistence fails', async () => {
    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });
    const removeJob = vi.spyOn(service as unknown as {
      removeCronJob(id: string): void;
    }, 'removeCronJob');
    vi.mocked(repo.deleteSchedule).mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(service.deleteSchedule(schedule.id)).rejects.toThrow('storage unavailable');
    expect(await repo.getSchedule(schedule.id)).toEqual(schedule);
    expect(removeJob).not.toHaveBeenCalled();
    await service.stop();
  });

  it('does not persist an active schedule when initial creation persistence fails', async () => {
    const service = createService();
    vi.mocked(repo.saveSchedule).mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    })).rejects.toThrow('storage unavailable');
    expect(await repo.listSchedules()).toHaveLength(0);
    expect((service as unknown as { cronJobs: Map<string, unknown> }).cronJobs.size).toBe(0);
    await service.stop();
  });

  it('createSchedule() saves and emits change event', async () => {
    const service = createService();

    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });

    expect(schedule.id).toBeTruthy();
    expect(schedule.teamName).toBe('my-team');
    expect(schedule.status).toBe('active');
    expect(schedule.warmUpMinutes).toBe(15);
    expect(schedule.maxTurns).toBe(50);
    expect(schedule.nextRunAt).toBeTruthy();
    expect(repo.saveSchedule).toHaveBeenCalled();
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('schedule-updated');

    await service.stop();
  });

  it('disables legacy warm-up when a schedule switches to smart execution', async () => {
    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      warmUpMinutes: 15,
      launchConfig: { cwd: '/tmp/project', prompt: 'review task' },
    });
    await service.updateSchedule(schedule.id, { executionMode: 'team' });
    await vi.advanceTimersByTimeAsync(46 * 60_000);
    expect(warmUpFn).not.toHaveBeenCalled();
    await service.stop();
  });

  it('updateSchedule() persists changes and emits event', async () => {
    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });

    const updated = await service.updateSchedule(schedule.id, {
      label: 'New Label',
      maxTurns: 100,
    });

    expect(updated.label).toBe('New Label');
    expect(updated.maxTurns).toBe(100);
    expect(events.length).toBeGreaterThanOrEqual(2);

    const budget = await service.updateSchedule(schedule.id, { maxBudgetUsd: 0 });
    expect(budget.maxBudgetUsd).toBe(0);
    const cleared = await service.updateSchedule(schedule.id, { maxBudgetUsd: null });
    expect(cleared.maxBudgetUsd).toBeUndefined();
    expect(cleared.maxTurns).toBe(100);

    await service.stop();
  });

  describe('explicit stopped-import schedule update', () => {
    async function fixture() {
      const original = makeSchedule({ teamName: 'TEST-stopped-source', status: 'paused',
        warmUpMinutes: 0, lastRunAt: '2026-01-02T00:00:00.000Z' });
      await repo.saveSchedule(original);
      const admission: ScheduleTargetAdmission = {
        target: { kind: 'host', handleId: 'TEST-original-handle', contextId: 'TEST-project',
          ownerResourceRef: 'TEST-original-owner', teamResourceRef: 'TEST-original-team' },
        stoppedImport: { original: structuredClone(original) },
        isCurrent: vi.fn(() => true),
      };
      const dispatcher: ScheduleDispatcher = {
        supportsHost: true, assertCanSchedule: vi.fn(async () => {}),
        dispatch: vi.fn(async () => ({ kind: 'skipped' as const, summary: 'TEST unused' })),
      };
      const allow = vi.fn(async () => true);
      const service = new SchedulerService(repo, executor, warmUpFn, dispatcher, allow);
      service.setChangeEmitter((event) => events.push(event));
      return { original, admission, dispatcher, allow, service };
    }

    it('retains the same record and history while deriving its target only from Main admission', async () => {
      const f = await fixture();
      const history: ScheduleRun = { id: 'TEST-original-history', scheduleId: f.original.id,
        teamName: f.original.teamName, status: 'completed', retryCount: 0,
        scheduledFor: f.original.createdAt, startedAt: f.original.createdAt };
      await repo.saveRun(history);
      const patch = { label: 'TEST reviewed schedule', teamName: 'TEST-foreign',
        hostTarget: { ...f.admission.target, handleId: 'TEST-foreign-handle' } };
      const updated = await f.service.updateSchedule(f.original.id, patch, f.admission);
      expect(updated).toEqual({ ...f.original, label: patch.label, maxBudgetUsd: undefined,
        teamName: hostTeamSelectionKey(f.admission.target.handleId),
        hostTarget: f.admission.target, updatedAt: expect.any(String) });
      expect(await repo.getSchedule(f.original.id)).toEqual(updated);
      expect(await repo.listRuns(f.original.id)).toEqual([history]);
      expect(f.allow).toHaveBeenCalledWith(updated.teamName, { from: f.original.launchConfig.cwd });
      expect(f.dispatcher.dispatch).not.toHaveBeenCalled();
      expect(executor.execute).not.toHaveBeenCalled();
      await f.service.stop();
    });

    it('keeps ordinary legacy Update unchanged and refuses a Host target without stopped-import proof', async () => {
      const f = await fixture();
      const ordinary = await f.service.updateSchedule(f.original.id, { label: 'TEST ordinary' });
      expect(ordinary.teamName).toBe(f.original.teamName);
      expect(ordinary.hostTarget).toBeUndefined();
      await expect(f.service.updateSchedule(f.original.id, {}, {
        target: f.admission.target, isCurrent: f.admission.isCurrent,
      })).rejects.toThrow('require owner-aware scheduling');
      expect(await repo.getSchedule(f.original.id)).toEqual(ordinary);
      await f.service.stop();
    });

    it('refuses a stale full snapshot before admission even when id, name and timestamp match', async () => {
      const f = await fixture();
      const changed = { ...f.original, launchConfig: { ...f.original.launchConfig,
        allowedTools: ['TEST-new-tool'] } };
      await repo.saveSchedule(changed);
      await expect(f.service.updateSchedule(f.original.id, {}, f.admission))
        .rejects.toThrow('Scheduled team context changed');
      expect(f.allow).not.toHaveBeenCalled();
      expect(await repo.getSchedule(f.original.id)).toEqual(changed);
      await f.service.stop();
    });

    it('does not use a stopped-import proof to replace an existing Host owner', async () => {
      const f = await fixture();
      const existing = { ...f.original, teamName: hostTeamSelectionKey('TEST-existing-handle'),
        hostTarget: { ...f.admission.target, handleId: 'TEST-existing-handle' } };
      await repo.saveSchedule(existing);
      const admission = { ...f.admission, stoppedImport: { original: structuredClone(existing) } };
      await expect(f.service.updateSchedule(existing.id, {}, admission))
        .rejects.toThrow('Scheduled team context changed');
      expect(await repo.getSchedule(existing.id)).toEqual(existing);
      await f.service.stop();
    });

    it.each(['metadata', 'deleted', 'revoked'] as const)(
      'rechecks the original record and authority after awaited admission: %s', async (change) => {
        const f = await fixture();
        const changed = { ...f.original, launchConfig: { ...f.original.launchConfig,
          prompt: 'TEST concurrent saved prompt' } };
        vi.mocked(f.dispatcher.assertCanSchedule).mockImplementationOnce(async () => {
          if (change === 'metadata') await repo.saveSchedule(changed);
          else if (change === 'deleted') await repo.deleteSchedule(f.original.id);
          else vi.mocked(f.admission.isCurrent).mockReturnValue(false);
        });
        await expect(f.service.updateSchedule(f.original.id, {}, f.admission)).rejects.toThrow(
          change === 'deleted' ? 'Schedule no longer exists' : 'Scheduled team context changed'
        );
        expect(await repo.getSchedule(f.original.id)).toEqual(
          change === 'deleted' ? null : change === 'metadata' ? changed : f.original
        );
        expect(events).toEqual([]);
        await f.service.stop();
      }
    );

    it.each(['before-admission', 'during-admission'] as const)(
      'preserves an active original occurrence %s instead of rebinding it', async (when) => {
        const f = await fixture();
        executor.execute.mockImplementation(() => new Promise(() => {}));
        let active: ScheduleRun | undefined;
        if (when === 'before-admission') active = await f.service.triggerNow(f.original.id);
        else f.allow.mockImplementationOnce(async () => {
          active = await f.service.triggerNow(f.original.id);
          return true;
        });
        await expect(f.service.updateSchedule(f.original.id, {}, f.admission))
          .rejects.toThrow('Scheduled team context changed');
        expect(active?.teamName).toBe(f.original.teamName);
        expect(await repo.getSchedule(f.original.id)).toEqual(f.original);
        expect((await repo.listRuns(f.original.id)).map(run => run.id)).toContain(active!.id);
        expect(events.filter(event => event.type === 'schedule-updated')).toEqual([]);
        await f.service.stop();
      }
    );

    it('checks currentness again inside the original metadata write fence', async () => {
      const f = await fixture();
      const update = vi.mocked(repo.updateSchedule).getMockImplementation()!;
      vi.mocked(repo.updateSchedule).mockImplementationOnce(async (id, change) => {
        vi.mocked(f.admission.isCurrent).mockReturnValue(false);
        return update(id, change);
      });
      await expect(f.service.updateSchedule(f.original.id, {}, f.admission))
        .rejects.toThrow('Scheduled team context changed');
      expect(await repo.getSchedule(f.original.id)).toEqual(f.original);
      expect(events).toEqual([]);
      await f.service.stop();
    });
  });

  it('deleteSchedule() removes schedule and emits event', async () => {
    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });

    await service.deleteSchedule(schedule.id);

    expect(repo.deleteSchedule).toHaveBeenCalledWith(schedule.id, expect.any(Function));
    // executor.cancel not called when no active run exists for this schedule
    expect(executor.cancel).not.toHaveBeenCalled();
    const deleteEvent = events.find((e) => e.detail === 'deleted');
    expect(deleteEvent).toBeTruthy();

    await service.stop();
  });

  it('pauseSchedule() sets status to paused', async () => {
    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });

    await service.pauseSchedule(schedule.id);

    const saved = await service.getSchedule(schedule.id);
    expect(saved?.status).toBe('paused');
    const pauseEvent = events.find((e) => e.type === 'schedule-paused');
    expect(pauseEvent).toBeTruthy();

    await service.stop();
  });

  it('resumeSchedule() resets failures and sets status to active', async () => {
    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });

    await service.pauseSchedule(schedule.id);
    await service.resumeSchedule(schedule.id);

    const saved = await service.getSchedule(schedule.id);
    expect(saved?.status).toBe('active');
    expect(saved?.consecutiveFailures).toBe(0);

    await service.stop();
  });

  // --- Trigger Now ---

  it('triggerNow() creates a run and starts execution', async () => {
    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });

    const run = await service.triggerNow(schedule.id);

    expect(run.status).toBe('running');
    expect(run.scheduleId).toBe(schedule.id);
    expect(repo.saveRun).toHaveBeenCalled();

    // Let the background execution complete
    await vi.advanceTimersByTimeAsync(100);

    expect(executor.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: run.id,
        config: schedule.launchConfig,
        maxTurns: 50,
      })
    );

    await service.stop();
  });

  it('triggerNow() rejects if run already active for same schedule', async () => {
    executor.execute.mockImplementation(
      () => new Promise(() => {}) // never resolves
    );

    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });

    await service.triggerNow(schedule.id);
    await vi.advanceTimersByTimeAsync(50);

    await expect(service.triggerNow(schedule.id)).rejects.toThrow('already has an active run');

    await service.stop();
  });

  it('triggerNow() rejects if cwd is locked by another schedule', async () => {
    executor.execute.mockImplementation(
      () => new Promise(() => {}) // never resolves
    );

    const service = createService();
    const schedule1 = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/shared-project', prompt: 'job 1' },
    });
    const schedule2 = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 10 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/shared-project', prompt: 'job 2' },
    });

    await service.triggerNow(schedule1.id);
    await vi.advanceTimersByTimeAsync(50);

    await expect(service.triggerNow(schedule2.id)).rejects.toThrow('locked by another schedule');

    await service.stop();
  });

  // --- Execution result ---

  it('successful execution emits run-completed and resets failures', async () => {
    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });

    await service.triggerNow(schedule.id);
    await vi.advanceTimersByTimeAsync(500);

    const completedEvent = events.find((e) => e.type === 'run-completed');
    expect(completedEvent).toMatchObject({
      runId: expect.any(String),
      runStatus: 'completed',
    });

    await service.stop();
  });

  it('failed execution increments consecutive failures', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    executor.execute.mockResolvedValue({
      exitCode: 1,
      stdout: '',
      stderr: 'Something went wrong',
      summary: '',
      durationMs: 500,
    });

    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });

    await service.triggerNow(schedule.id);

    // Advance through retries (each retry has EXECUTION_RETRY_DELAY_MS = 90s)
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(100_000);
    }

    // Should have retry attempts
    expect(executor.execute).toHaveBeenCalledTimes(3); // initial + 2 retries

    const failEvent = events.find((e) => e.type === 'run-failed');
    expect(failEvent).toMatchObject({
      runId: expect.any(String),
      runStatus: 'failed',
    });

    warnSpy.mockRestore();
    await service.stop();
  });

  // --- Recovery ---

  it('start() marks interrupted runs as failed_interrupted', async () => {
    // Seed a "running" run before start
    const schedule = makeSchedule();
    await repo.saveSchedule(schedule);
    await repo.saveRun({
      id: randomUUID(),
      scheduleId: schedule.id,
      teamName: schedule.teamName,
      status: 'running',
      scheduledFor: new Date().toISOString(),
      startedAt: new Date().toISOString(),
      retryCount: 0,
    });

    const service = createService();
    await service.start();

    // Check that the run was marked as failed_interrupted
    const runs = await repo.listRuns(schedule.id);
    expect(runs[0].status).toBe('failed_interrupted');
    expect(runs[0].error).toBe('Interrupted by app restart');

    await service.stop();
  });

  // --- reloadForClaudeRootChange ---

  it('reloadForClaudeRootChange() stops and restarts', async () => {
    const service = createService();
    await service.start();
    await service.reloadForClaudeRootChange();

    // cancelAll called at least once during stop
    expect(executor.cancelAll).toHaveBeenCalled();

    await service.stop();
  });

  // --- Warm-Up ---

  it('warm-up is triggered before scheduled run', async () => {
    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      warmUpMinutes: 15,
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });

    // Mock Cron returns msToNext() = 3600000 (1 hour)
    // warmUpMinutes = 15 → warmUpDelayMs = 3600000 - 900000 = 2700000 (45 min)
    expect(warmUpFn).not.toHaveBeenCalled();

    // Advance to just before warm-up should fire (45 min - 1s)
    await vi.advanceTimersByTimeAsync(2_699_000);
    expect(warmUpFn).not.toHaveBeenCalled();

    // Advance 1 more second — warm-up fires
    await vi.advanceTimersByTimeAsync(1_000);
    expect(warmUpFn).toHaveBeenCalledWith(schedule.launchConfig.cwd);

    await service.stop();
  });

  it('warm-up retries on failure up to 3 times', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    warmUpFn
      .mockResolvedValueOnce({ ready: false, message: 'not ready' })
      .mockResolvedValueOnce({ ready: false, message: 'still not ready' })
      .mockResolvedValueOnce({ ready: true, message: 'ready' });

    const service = createService();
    await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      warmUpMinutes: 15,
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });

    // Fire warm-up timer
    await vi.advanceTimersByTimeAsync(2_700_000);
    expect(warmUpFn).toHaveBeenCalledTimes(1);

    // First retry after 60s
    await vi.advanceTimersByTimeAsync(60_000);
    expect(warmUpFn).toHaveBeenCalledTimes(2);

    // Second retry after another 60s
    await vi.advanceTimersByTimeAsync(60_000);
    expect(warmUpFn).toHaveBeenCalledTimes(3);

    warnSpy.mockRestore();
    await service.stop();
  });

  it('warm-up is skipped when warmUpMinutes <= 0', async () => {
    const service = createService();
    await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      warmUpMinutes: 0,
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });

    // Even after a long time, warm-up never fires
    await vi.advanceTimersByTimeAsync(7_200_000);
    expect(warmUpFn).not.toHaveBeenCalled();

    await service.stop();
  });

  // --- Auto-Pause on Consecutive Failures ---

  it('does not pause a live cron when automatic pause persistence fails', async () => {
    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });
    const failing = { ...schedule, consecutiveFailures: 2, maxConsecutiveFailures: 3 };
    await repo.saveSchedule(failing);
    const cron = (service as unknown as {
      cronJobs: Map<string, { pause(): void }>;
    }).cronJobs.get(schedule.id);
    expect(cron).toBeDefined();
    const pauseSpy = vi.spyOn(cron!, 'pause');
    vi.mocked(repo.updateSchedule).mockImplementationOnce(async (_id, update) => {
      update(failing);
      throw new Error('storage unavailable');
    });

    const subject = service as unknown as {
      incrementConsecutiveFailures(input: Schedule): Promise<void>;
    };
    await expect(subject.incrementConsecutiveFailures(failing))
      .rejects.toThrow('storage unavailable');
    expect(await repo.getSchedule(schedule.id)).toEqual(failing);
    expect(pauseSpy).not.toHaveBeenCalled();
    expect(vi.mocked(console.warn).mock.calls.map((args) => args.map(String).join(' ')))
      .toEqual([expect.stringContaining('Auto-pausing after 3 consecutive failures')]);
    vi.mocked(console.warn).mockClear();
    await service.stop();
  });

  it('auto-pauses schedule after maxConsecutiveFailures via retries', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    // Executor always returns failure (non-zero exit code)
    executor.execute.mockResolvedValue({
      exitCode: 1,
      stdout: '',
      stderr: 'persistent failure',
      summary: '',
      durationMs: 100,
    });

    // Start with consecutiveFailures = 2, threshold = 3
    // After the retry chain exhausts (initial + 2 retries), incrementConsecutiveFailures
    // bumps to 3 → auto-pause.
    const schedule = makeSchedule({
      consecutiveFailures: 2,
      maxConsecutiveFailures: 3,
    });
    await repo.saveSchedule(schedule);

    const service = createService();
    await service.triggerNow(schedule.id);

    // Advance past all retry delays (2 × 90s = 180s)
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(100_000);
    }

    // Verify all 3 attempts executed
    expect(executor.execute).toHaveBeenCalledTimes(3);

    const saved = await repo.getSchedule(schedule.id);
    expect(saved?.status).toBe('paused');
    expect(saved?.consecutiveFailures).toBeGreaterThanOrEqual(3);

    // Verify auto-pause event was emitted
    const pauseEvent = events.find(
      (e) => e.type === 'schedule-paused' && e.detail?.includes('auto-paused')
    );
    expect(pauseEvent).toBeTruthy();

    warnSpy.mockRestore();
    await service.stop();
  });

  // --- Delete While Running ---

  it('deleteSchedule() cancels the original run at commit and refuses delayed admission', async () => {
    executor.execute.mockImplementation(
      () => new Promise(() => {}) // never resolves
    );

    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });

    const run = await service.triggerNow(schedule.id);
    await vi.advanceTimersByTimeAsync(50);

    const remove = vi.mocked(repo.deleteSchedule).getMockImplementation()!;
    let committed!: () => void;
    const commit = new Promise<void>((resolve) => { committed = resolve; });
    let finishCleanup!: () => void;
    const cleanup = new Promise<void>((resolve) => { finishCleanup = resolve; });
    vi.mocked(repo.deleteSchedule).mockImplementationOnce(async (id, onCommitted) => {
      await remove(id, onCommitted);
      committed();
      await cleanup;
    });
    const deletion = service.deleteSchedule(schedule.id);
    await commit;
    expect(executor.cancel).toHaveBeenCalledWith(run.id);
    expect(await repo.getSchedule(schedule.id)).toBeNull();
    finishCleanup();
    await deletion;

    for (const delayed of ['read', 'persist'] as const) {
      const candidate = await service.createSchedule({
        teamName: 'my-team', cronExpression: '0 9 * * *', timezone: 'UTC',
        launchConfig: { cwd: '/tmp/project', prompt: `TEST delayed ${delayed}` },
      });
      let entered!: () => void;
      const pending = new Promise<void>((resolve) => { entered = resolve; });
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const save = vi.mocked(repo.saveRun).getMockImplementation()!;
      if (delayed === 'read') {
        vi.mocked(repo.getSchedule).mockImplementationOnce(async () => {
          entered();
          await held;
          return candidate;
        });
      } else {
        vi.mocked(repo.saveRun).mockImplementationOnce(async (value) => {
          entered();
          await held;
          await save(value);
        });
      }
      const refused = expect(service.triggerNow(candidate.id)).rejects.toThrow('before dispatch');
      await pending;
      const savedCount = vi.mocked(repo.saveRun).mock.calls.length;
      await service.deleteSchedule(candidate.id);
      release();
      await refused;
      expect(repo.saveRun).toHaveBeenCalledTimes(savedCount);
      expect(executor.execute).toHaveBeenCalledOnce();
    }

    // Neither delayed operation leaves a CWD lock behind.
    const next = await service.createSchedule({
      teamName: 'my-team', cronExpression: '0 9 * * *', timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'TEST next independent schedule' },
    });
    await service.triggerNow(next.id);
    expect(executor.execute).toHaveBeenCalledTimes(2);

    await service.stop();
  });

  // --- Stop During Retry ---

  it('stop() during retry delay prevents retry from executing', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    executor.execute.mockResolvedValue({
      exitCode: 1,
      stdout: '',
      stderr: 'fail',
      summary: '',
      durationMs: 100,
    });

    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });

    await service.triggerNow(schedule.id);

    // Let the first execution complete and enter retry delay
    await vi.advanceTimersByTimeAsync(1_000);
    expect(executor.execute).toHaveBeenCalledTimes(1);

    // Stop service while retry timer is pending (90s delay)
    await service.stop();

    // Advance past the retry delay — retry should NOT fire
    await vi.advanceTimersByTimeAsync(100_000);
    expect(executor.execute).toHaveBeenCalledTimes(1);

    warnSpy.mockRestore();
  });

  // --- Lock Ownership Check ---

  it('finally block does not release locks owned by a different run', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    let callCount = 0;
    executor.execute.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return {
          exitCode: 1, stdout: '', stderr: 'fail first',
          summary: '', durationMs: 100,
        };
      }
      // Second call (retry) takes a while
      return new Promise((resolve) => {
        setTimeout(() => resolve({
          exitCode: 0, stdout: 'ok', stderr: '',
          summary: 'ok', durationMs: 200,
        }), 500);
      });
    });

    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });

    await service.triggerNow(schedule.id);

    // Advance through first failure + retry delay + retry execution
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(100_000);
    }

    // Service should complete without errors (no lock race crash)
    expect(executor.execute).toHaveBeenCalledTimes(2);

    warnSpy.mockRestore();
    await service.stop();
  });

  // --- Cron Update Reschedule ---

  it('updateSchedule() recreates cron job when expression changes', async () => {
    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });

    const updated = await service.updateSchedule(schedule.id, {
      cronExpression: '0 18 * * *',
    });

    // nextRunAt should be recomputed
    expect(updated.nextRunAt).toBeTruthy();
    expect(updated.cronExpression).toBe('0 18 * * *');

    await service.stop();
  });

  it('updateSchedule() recreates cron job when timezone changes', async () => {
    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });

    const updated = await service.updateSchedule(schedule.id, {
      timezone: 'America/New_York',
    });

    expect(updated.timezone).toBe('America/New_York');
    expect(updated.nextRunAt).toBeTruthy();

    await service.stop();
  });

  // --- Timestamp Updates ---

  it('successful run updates lastRunAt and nextRunAt on schedule', async () => {
    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'do stuff' },
    });

    // Before trigger, no lastRunAt
    expect(schedule.lastRunAt).toBeUndefined();

    await service.triggerNow(schedule.id);
    await vi.advanceTimersByTimeAsync(500);

    const saved = await service.getSchedule(schedule.id);
    expect(saved?.lastRunAt).toBeTruthy();
    expect(saved?.nextRunAt).toBeTruthy();

    await service.stop();
  });
  // --- Smart scheduling regression: existing JSON schedules remain one-shot ---

  it('keeps a legacy schedule one-shot after a normal edit', async () => {
    const service = createService();
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'legacy task' },
    });
    expect(schedule.executionMode).toBeUndefined();

    await service.updateSchedule(schedule.id, { label: 'Updated label' });
    expect((await repo.getSchedule(schedule.id))?.executionMode).toBeUndefined();

    await service.triggerNow(schedule.id);
    await vi.advanceTimersByTimeAsync(100);
    const runs = await repo.listRuns(schedule.id);
    expect(executor.execute).toHaveBeenCalledOnce();
    expect(runs[0]?.status).toBe('completed');
    await service.stop();
  });

  it('records smart dispatch without claiming task completion or starting the legacy CLI', async () => {
    const dispatcher = {
      assertCanSchedule: vi.fn(async () => undefined),
      dispatch: vi.fn(async () => ({ kind: 'dispatched' as const, summary: 'Task created' })),
    };
    const service = new SchedulerService(repo, executor, warmUpFn, dispatcher as never);
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      executionMode: 'agent',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'new task' },
    });

    const run = await service.triggerNow(schedule.id);
    await vi.advanceTimersByTimeAsync(100);
    const runs = await repo.listRuns(schedule.id);
    expect(runs[0]).toMatchObject({ id: run.id, status: 'dispatched', summary: 'Task created' });
    expect(executor.execute).not.toHaveBeenCalled();
    expect(dispatcher.dispatch).toHaveBeenCalledOnce();
    expect(warmUpFn).not.toHaveBeenCalled();
    await service.stop();
  });

  it('records a safely skipped smart tick with a visible reason', async () => {
    const dispatcher = {
      assertCanSchedule: vi.fn(async () => undefined),
      dispatch: vi.fn(async () => ({ kind: 'skipped' as const, summary: 'Target not ready' })),
    };
    const service = new SchedulerService(repo, executor, warmUpFn, dispatcher as never);
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      executionMode: 'team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'check PRs' },
    });
    await service.triggerNow(schedule.id);
    await vi.advanceTimersByTimeAsync(100);
    const runs = await repo.listRuns(schedule.id);
    expect(runs[0]).toMatchObject({ status: 'skipped', summary: 'Target not ready' });
    expect(executor.execute).not.toHaveBeenCalled();
    await service.stop();
  });

  it('does not auto-retry a smart dispatch with an uncertain side effect', async () => {
    const dispatcher = {
      assertCanSchedule: vi.fn(async () => undefined),
      dispatch: vi.fn(async () => { throw new Error('delivery unknown'); }),
    };
    const service = new SchedulerService(repo, executor, warmUpFn, dispatcher as never);
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      executionMode: 'team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'check PRs' },
    });
    await service.triggerNow(schedule.id);
    await vi.advanceTimersByTimeAsync(100);
    const runs = await repo.listRuns(schedule.id);
    expect(runs[0]).toMatchObject({ status: 'failed', error: 'delivery unknown', retryCount: 0 });
    expect(dispatcher.dispatch).toHaveBeenCalledOnce();
    expect(executor.execute).not.toHaveBeenCalled();
    await service.stop();
  });

  it('allows cancellation to observe durable deletion without holding the mutation queue', async () => {
    let finish!: () => void;
    const dispatcher = {
      assertCanSchedule: vi.fn(async () => undefined),
      dispatch: vi.fn(() => new Promise((resolve) => {
        finish = () => resolve({ kind: 'skipped', summary: 'TEST cancelled' });
      })),
      cancel: vi.fn(async (_runId: string) => undefined),
    };
    const service = new SchedulerService(repo, executor, warmUpFn, dispatcher as never);
    const schedule = await service.createSchedule({
      teamName: 'TEST-team',
      executionMode: 'team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/TEST-schedule-delete', prompt: 'TEST cleanup' },
    });
    const run = await service.triggerNow(schedule.id);
    await vi.advanceTimersByTimeAsync(50);
    dispatcher.cancel.mockImplementation(async () => {
      expect(await repo.getSchedule(schedule.id)).toBeNull();
      await expect(service.pauseSchedule(schedule.id)).rejects.toThrow('Schedule not found');
      finish();
    });
    await service.deleteSchedule(schedule.id);
    await vi.advanceTimersByTimeAsync(50);
    expect(dispatcher.cancel).toHaveBeenCalledWith(run.id);
    expect(await repo.getSchedule(schedule.id)).toBeNull();
    await service.stop();
  });

  it('keeps a pause made while a smart run was executing when that run then fails', async () => {
    let finish!: () => void;
    const dispatcher = {
      assertCanSchedule: vi.fn(async () => undefined),
      dispatch: vi.fn(
        () =>
          new Promise((_, reject) => {
            finish = () => reject(new Error('delivery unknown'));
          })
      ),
    };
    const service = new SchedulerService(repo, executor, warmUpFn, dispatcher as never);
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      executionMode: 'team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'check PRs' },
    });
    await service.triggerNow(schedule.id);
    await vi.advanceTimersByTimeAsync(50);
    await service.pauseSchedule(schedule.id);
    expect((await repo.getSchedule(schedule.id))?.status).toBe('paused');
    finish();
    await vi.advanceTimersByTimeAsync(100);
    const saved = await repo.getSchedule(schedule.id);
    expect(saved?.status).toBe('paused');
    expect(saved?.consecutiveFailures).toBe(1);
    await service.stop();
  });

  it('keeps an edit made while a smart run was executing when that run then fails', async () => {
    let finish!: () => void;
    const dispatcher = {
      assertCanSchedule: vi.fn(async () => undefined),
      dispatch: vi.fn(
        () =>
          new Promise((_, reject) => {
            finish = () => reject(new Error('delivery unknown'));
          })
      ),
    };
    const service = new SchedulerService(repo, executor, warmUpFn, dispatcher as never);
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      executionMode: 'team',
      label: 'before',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'check PRs' },
    });
    await service.triggerNow(schedule.id);
    await vi.advanceTimersByTimeAsync(50);
    await service.updateSchedule(schedule.id, { label: 'after', cronExpression: '0 10 * * *' });
    finish();
    await vi.advanceTimersByTimeAsync(100);
    const saved = await repo.getSchedule(schedule.id);
    expect(saved?.label).toBe('after');
    expect(saved?.cronExpression).toBe('0 10 * * *');
    expect(saved?.consecutiveFailures).toBe(1);
    await service.stop();
  });

  it('keeps a pause made while a run was executing when that run then succeeds', async () => {
    let finish!: () => void;
    executor.execute.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({ exitCode: 0, stdout: '', stderr: '', summary: 'ok', durationMs: 5 });
        })
    );
    const schedule = makeSchedule({ consecutiveFailures: 2 });
    await repo.saveSchedule(schedule);
    const service = createService();
    await service.triggerNow(schedule.id);
    await vi.advanceTimersByTimeAsync(50);
    await service.pauseSchedule(schedule.id);
    finish();
    await vi.advanceTimersByTimeAsync(100);
    const saved = await repo.getSchedule(schedule.id);
    expect(saved?.status).toBe('paused');
    expect(saved?.consecutiveFailures).toBe(0);
    await service.stop();
  });

  it('does not save a deleted schedule again when its smart run then fails', async () => {
    let finish!: () => void;
    const dispatcher = {
      assertCanSchedule: vi.fn(async () => undefined),
      dispatch: vi.fn(
        () =>
          new Promise((_, reject) => {
            finish = () => reject(new Error('delivery unknown'));
          })
      ),
    };
    const service = new SchedulerService(repo, executor, warmUpFn, dispatcher as never);
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      executionMode: 'team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'check PRs' },
    });
    await service.triggerNow(schedule.id);
    await vi.advanceTimersByTimeAsync(50);
    await service.deleteSchedule(schedule.id);
    finish();
    await vi.advanceTimersByTimeAsync(100);
    expect(await repo.getSchedule(schedule.id)).toBeNull();
    await service.stop();
  });

  it('rejects a resume queued behind a finalizing run after the scheduler stops', async () => {
    let finish!: () => void;
    const dispatcher = {
      assertCanSchedule: vi.fn(async () => undefined),
      dispatch: vi.fn(
        () =>
          new Promise((_, reject) => {
            finish = () => reject(new Error('delivery unknown'));
          })
      ),
    };
    const service = new SchedulerService(repo, executor, warmUpFn, dispatcher as never);
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      executionMode: 'team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'check PRs' },
    });
    await service.triggerNow(schedule.id);
    await vi.advanceTimersByTimeAsync(50);
    await service.pauseSchedule(schedule.id);

    // Hold the run's failure-counter save so the resume waits behind it.
    const update = vi.mocked(repo.updateSchedule).getMockImplementation()!;
    let releaseCounterSave!: () => void;
    const counterSaveGate = new Promise<void>((resolve) => (releaseCounterSave = resolve));
    let counterSaveHeld = false;
    vi.mocked(repo.updateSchedule).mockImplementation(async (id, change) => {
      const fresh = await repo.getSchedule(id);
      const updated = fresh ? change(fresh) : null;
      if (!counterSaveHeld && updated?.consecutiveFailures === 1) {
        counterSaveHeld = true;
        await counterSaveGate;
      }
      return update(id, () => updated);
    });

    finish();
    await vi.advanceTimersByTimeAsync(10);
    expect(counterSaveHeld).toBe(true);
    let resumeSettled = false;
    const resuming = service.resumeSchedule(schedule.id).then(
      () => {
        resumeSettled = true;
        return null;
      },
      (error: unknown) => {
        resumeSettled = true;
        return error;
      }
    );
    const stopping = service.stop();
    await vi.advanceTimersByTimeAsync(10);
    expect(resumeSettled).toBe(false);
    releaseCounterSave();
    expect(await resuming).toMatchObject({ message: 'Scheduler context changed' });
    await stopping;
    await vi.advanceTimersByTimeAsync(100);

    expect(await repo.getSchedule(schedule.id)).toMatchObject({
      status: 'paused',
      consecutiveFailures: 1,
    });
    expect((service as unknown as { cronJobs: Map<string, unknown> }).cronJobs.size).toBe(0);
  });

  it('keeps a pause that lands between the failure counter read and its save', async () => {
    let finish!: () => void;
    const dispatcher = {
      assertCanSchedule: vi.fn(async () => undefined),
      dispatch: vi.fn(
        () =>
          new Promise((_, reject) => {
            finish = () => reject(new Error('delivery unknown'));
          })
      ),
    };
    const service = new SchedulerService(repo, executor, warmUpFn, dispatcher as never);
    const schedule = await service.createSchedule({
      teamName: 'my-team',
      executionMode: 'team',
      cronExpression: '0 9 * * *',
      timezone: 'UTC',
      launchConfig: { cwd: '/tmp/project', prompt: 'check PRs' },
    });
    await service.triggerNow(schedule.id);
    await vi.advanceTimersByTimeAsync(50);

    // Hold the run's failure-counter save after it has read the schedule.
    const update = vi.mocked(repo.updateSchedule).getMockImplementation()!;
    let releaseCounterSave!: () => void;
    const counterSaveGate = new Promise<void>((resolve) => (releaseCounterSave = resolve));
    let counterSaveHeld = false;
    vi.mocked(repo.updateSchedule).mockImplementation(async (id, change) => {
      const fresh = await repo.getSchedule(id);
      const updated = fresh ? change(fresh) : null;
      if (!counterSaveHeld && updated?.consecutiveFailures === 1) {
        counterSaveHeld = true;
        await counterSaveGate;
      }
      return update(id, () => updated);
    });

    finish();
    await vi.advanceTimersByTimeAsync(10);
    expect(counterSaveHeld).toBe(true);
    let pauseSettled = false;
    const pausing = service.pauseSchedule(schedule.id).then(() => { pauseSettled = true; });
    await vi.advanceTimersByTimeAsync(10);
    expect(pauseSettled).toBe(false);
    expect((await repo.getSchedule(schedule.id))?.status).toBe('active');
    releaseCounterSave();
    await pausing;
    await vi.advanceTimersByTimeAsync(100);

    const saved = await repo.getSchedule(schedule.id);
    expect(saved?.status).toBe('paused');
    expect(saved?.consecutiveFailures).toBe(1);
    await service.stop();
  });
});
