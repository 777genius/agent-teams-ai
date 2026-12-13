// @vitest-environment node
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  captureLegacyStoppedSource,
  restoreHostScheduleTarget,
} from '@features/agent-backend/main';
import { createDesktopHostSchedules } from '@main/composition/createDesktopHostSchedules';
import { SmartScheduleDispatcher } from '@main/services/schedule/SmartScheduleDispatcher';
import { afterEach, expect, it, vi } from 'vitest';

import type { DesktopBackendFeature } from '@features/agent-backend/main';
import type { Schedule, ScheduleRun, TeamTask } from '@shared/types';
import type { IpcMainInvokeEvent } from 'electron';

const captured = vi.hoisted(() => ({
  root: '/TEST-not-configured',
  target: vi.fn(),
  family: vi.fn(),
  restore: vi.fn(),
  project: vi.fn(),
}));
vi.mock('@main/utils/pathDecoder', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/main/utils/pathDecoder')>()),
  getTeamsBasePath: () => join(captured.root, 'teams'),
  getTasksBasePath: () => join(captured.root, 'tasks'),
  getAppDataPath: () => join(captured.root, 'app'),
}));
vi.mock('@features/agent-backend/main', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../../../src/features/agent-backend/main')>();
  captured.family.mockImplementation(original.captureLegacyStoppedProjectFamily);
  return {
    ...original,
    captureHostScheduleTarget: captured.target,
    restoreHostScheduleTarget: captured.restore,
    captureHostProjectScheduleContext: captured.project,
    captureLegacyStoppedProjectFamily: captured.family,
  };
});
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  vi.clearAllMocks();
});

function fixture() {
  captured.root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-imported-schedule-')));
  roots.push(captured.root);
  const teamName = 'TEST-original-family',
    sourcePath = join(captured.root, 'teams', teamName);
  mkdirSync(sourcePath, { recursive: true });
  const contextId = 'TEST-context';
  const source = captureLegacyStoppedSource(teamName, contextId, () => true);
  const target = {
    kind: 'host' as const,
    contextId,
    handleId: 'TEST-original-handle',
    ownerResourceRef: 'TEST-original-owner',
    teamResourceRef: 'TEST-original-team',
  };
  captured.target.mockResolvedValue(target);
  const receipt = {
    commandId: 'TEST-original-import',
    phase: 'published',
    source: { sourceId: source.sourceId, snapshotDigest: 'a'.repeat(64) },
    record: { contextId, teamName, binding: { handleId: target.handleId } },
  };
  const list = vi.fn(async () => [receipt]);
  const feature = {
    captureStoppedImport: vi.fn(async () => ({ client: { list } })),
  } as unknown as DesktopBackendFeature;
  let selectedContext = contextId;
  const scope = {
    feature,
    selected: true,
    captureSelection: () => ({ contextId, isCurrent: () => selectedContext === contextId }),
    captureSender: () => selectedContext,
  };
  const host = createDesktopHostSchedules(() => scope);
  const schedule: Schedule = {
    id: 'TEST-original-schedule',
    teamName,
    executionMode: 'team',
    cronExpression: '0 9 * * 1-5',
    timezone: 'UTC',
    status: 'active',
    warmUpMinutes: 0,
    maxConsecutiveFailures: 3,
    consecutiveFailures: 0,
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
    launchConfig: { cwd: '/TEST/original-project', prompt: 'TEST original task' },
  };
  const capture = () => host.capture({} as IpcMainInvokeEvent, teamName, schedule);
  return {
    host,
    capture,
    feature,
    list,
    receipt,
    scope,
    schedule,
    target,
    source,
    sourcePath,
    replaceSource() {
      renameSync(sourcePath, `${sourcePath}-retired`);
      mkdirSync(sourcePath);
    },
    changeContext() {
      selectedContext = 'TEST-other-context';
    },
  };
}

it('explicit Update captures the original full schedule and existing published import without publishing or choosing another team', async () => {
  const f = fixture(),
    expected = structuredClone(f.schedule);
  f.list.mockImplementation(async () => {
    f.schedule.label = 'TEST caller mutation after capture';
    return [f.receipt];
  });
  const admission = await f.capture();
  expect(admission).toMatchObject({ target: f.target, stoppedImport: { original: expected } });
  expect(admission?.stoppedImport?.original).not.toBe(f.schedule);
  expect(admission?.isCurrent()).toBe(true);
  expect(captured.target).toHaveBeenCalledExactlyOnceWith(
    f.feature,
    'TEST-context',
    'host-team:TEST-original-handle',
    expect.objectContaining({ isCurrent: expect.any(Function) })
  );
});

it('a replacement source directory with the same legacy name cannot adopt its predecessor import', async () => {
  const f = fixture();
  f.replaceSource();
  await expect(f.capture()).rejects.toThrow('Original stopped import');
  expect(captured.target).not.toHaveBeenCalled();
});

it('source replacement during the original receipt await refuses before Host target capture', async () => {
  const f = fixture();
  f.list.mockImplementation(async () => {
    f.replaceSource();
    return [f.receipt];
  });
  await expect(f.capture()).rejects.toThrow('Original stopped import');
  expect(captured.target).not.toHaveBeenCalled();
});

it('a legacy schedule without its original source cannot adopt a same-name historical receipt', async () => {
  const f = fixture();
  rmSync(f.sourcePath, { recursive: true });
  await expect(f.capture()).rejects.toThrow('Original stopped source');
  expect(f.list).not.toHaveBeenCalled();
  expect(captured.target).not.toHaveBeenCalled();
});

it('held or ambiguous original imports do not acquire a different target', async () => {
  const f = fixture();
  f.list.mockResolvedValue([{ ...f.receipt, phase: 'held' }]);
  await expect(f.capture()).rejects.toThrow('Original stopped import');
  f.list.mockResolvedValue([f.receipt, { ...f.receipt, commandId: 'TEST-other-import' }]);
  await expect(f.capture()).rejects.toThrow('Original stopped import');
  expect(captured.target).not.toHaveBeenCalled();
});

it('the original foreground is required again after target discovery', async () => {
  const f = fixture();
  captured.target.mockImplementationOnce(async () => {
    f.changeContext();
    return f.target;
  });
  await expect(f.capture()).rejects.toThrow('Captured Host schedule context changed');
});

it('an original single-team import cannot silently replace a later captured source family on Update', async () => {
  const f = fixture();
  captured.family.mockResolvedValueOnce({
    entries: [
      {
        source: f.source,
        workContextId: 'TEST-retained-context',
        projectPath: '/TEST/original-project',
      },
    ],
    isCurrent: () => true,
  });
  await expect(f.capture()).rejects.toThrow(
    'Original single-team import cannot replace this project family'
  );
  expect(captured.target).not.toHaveBeenCalled();
});

function importedHistoryFixture() {
  const f = fixture();
  const published = {
    ...f.receipt,
    source: { ...f.receipt.source, sourceTeamName: f.schedule.teamName },
  };
  f.list.mockResolvedValue([published]);
  const schedule: Schedule = {
    ...f.schedule,
    teamName: `host-team:${f.target.handleId}`,
    hostTarget: f.target,
    taskFirst: true,
    launchConfig: { ...f.schedule.launchConfig, prompt: '' },
  };
  const previous: ScheduleRun = {
    id: 'TEST-original-run',
    scheduleId: schedule.id,
    teamName: f.schedule.teamName,
    linkedTaskId: 'TEST-original-task',
    status: 'completed',
    retryCount: 0,
    scheduledFor: schedule.createdAt,
    startedAt: schedule.createdAt,
  };
  const tasks: TeamTask[] = [
    { id: previous.linkedTaskId!, subject: 'TEST retained task', status: 'pending' },
  ];
  const isCurrent = vi.fn(() => true);
  const invoke = vi.fn<Awaited<ReturnType<typeof restoreHostScheduleTarget>>['invoke']>(
    async (request) => {
      if (request.operation !== 'team.snapshot')
        throw new Error('TEST unexpected effect or command lookup');
      return {
        ok: true,
        value: {
          teamName: schedule.teamName,
          revision: 'TEST-board',
          tasks,
          members: [],
          messages: [],
          kanbanState: { teamName: schedule.teamName, reviewers: [], tasks: {} },
          feed: { streamId: 'TEST-stream', sequence: 1, cursor: 'TEST-cursor' },
        },
      };
    }
  );
  const port = { target: f.target, isCurrent, invoke, prepareModels: vi.fn() };
  captured.restore.mockResolvedValue(port);
  captured.project.mockResolvedValue(undefined);
  const runs = [previous];
  const getPreviousRuns = vi.fn(async () => structuredClone(runs));
  const create = (runId?: string) => f.host.create({ schedule, runId, getPreviousRuns });
  return {
    ...f,
    schedule,
    previous,
    runs,
    tasks,
    published,
    isCurrent,
    invoke,
    port,
    getPreviousRuns,
    create,
  };
}

it('task-first imported history reads the original task on admission and cold occurrences without rewriting its run', async () => {
  const f = importedHistoryFixture();
  f.runs.push({ ...f.previous, id: 'TEST-original-skipped-run', status: 'skipped' });
  const original = structuredClone(f.runs);
  await f.create(); // Edit/Save admission reads before it can arm the schedule.
  expect(f.invoke).toHaveBeenCalledOnce();
  rmSync(f.sourcePath, { recursive: true });
  const dispatch = async () =>
    new SmartScheduleDispatcher(await f.create('TEST-next-run')).dispatch(
      f.schedule,
      'TEST-next-run',
      () => false
    );
  await expect(dispatch()).resolves.toMatchObject({
    kind: 'skipped',
    taskId: f.previous.linkedTaskId,
    summary: expect.stringContaining('still active'),
  });
  f.tasks[0]!.status = 'completed';
  await expect(dispatch()).resolves.toEqual({
    kind: 'skipped',
    summary: 'Scheduled instructions are empty; no action was submitted',
  });
  f.tasks.splice(0);
  await expect(dispatch()).resolves.toEqual({
    kind: 'skipped',
    summary: 'Scheduled instructions are empty; no action was submitted',
  });
  expect(f.runs).toEqual(original);
  expect(f.previous.hostTarget).toBeUndefined();
  expect(f.invoke.mock.calls.every(([request]) => request.operation === 'team.snapshot')).toBe(
    true
  );
});

it('original Main run.id remains the task identity when its historical linkedTaskId is absent', async () => {
  const f = importedHistoryFixture();
  delete f.previous.linkedTaskId;
  f.tasks[0]!.id = f.previous.id;
  const runtime = await f.create('TEST-next-run');
  await expect(
    new SmartScheduleDispatcher(runtime).dispatch(f.schedule, 'TEST-next-run', () => false)
  ).resolves.toMatchObject({ kind: 'skipped', taskId: f.previous.id });
});

it.each([
  'missing-source',
  'foreign-source',
  'held',
  'ambiguous',
  'foreign-context',
  'foreign-handle',
  'foreign-schedule',
  'pending-command',
  'foreign-project',
] as const)('refuses unproven legacy history before admission: %s', async (change) => {
  const f = importedHistoryFixture();
  if (change === 'missing-source') f.list.mockResolvedValue([f.receipt]);
  if (change === 'foreign-source') f.published.source.sourceTeamName = 'TEST-another-source';
  if (change === 'held') f.published.phase = 'held';
  if (change === 'ambiguous') f.list.mockResolvedValue([f.published, f.published]);
  if (change === 'foreign-context') f.published.record.contextId = 'TEST-other-context';
  if (change === 'foreign-handle') f.published.record.binding.handleId = 'TEST-other-handle';
  if (change === 'foreign-schedule') f.previous.scheduleId = 'TEST-another-schedule';
  if (change === 'pending-command') f.previous.pendingTaskCommandId = 'TEST-unmapped-command';
  if (change === 'foreign-project') f.previous.executionTeamName = 'TEST-other-board';
  await expect(f.create()).rejects.toThrow(/import|history/i);
  expect(f.invoke).not.toHaveBeenCalled();
});

it('an unavailable imported board prevents admission and exact history/currentness remain required after awaits', async () => {
  const f = importedHistoryFixture();
  f.invoke.mockRejectedValueOnce(new Error('TEST original board unavailable'));
  await expect(f.create()).rejects.toThrow('TEST original board unavailable');
  const runtime = await f.create('TEST-next-run');
  await expect(
    runtime.resolvePreviousTask(f.schedule.teamName, {
      ...f.previous,
      linkedTaskId: 'TEST-other-task',
    })
  ).rejects.toThrow('verified imported task history');
  await expect(
    runtime.resolvePreviousTask(f.schedule.teamName, {
      ...f.previous,
      hostTarget: { ...f.target, ownerResourceRef: 'TEST-other-owner' },
    })
  ).rejects.toThrow('another captured team');
  const read = f.invoke.getMockImplementation()!;
  f.invoke.mockImplementation(async (...args) => {
    const result = await read(...args);
    f.isCurrent.mockReturnValue(false);
    return result;
  });
  await expect(runtime.resolvePreviousTask(f.schedule.teamName, f.previous)).rejects.toThrow(
    'unavailable'
  );
});

it('scope changes during receipt reads cannot map retained history', async () => {
  const f = importedHistoryFixture();
  f.list.mockImplementation(async () => {
    f.isCurrent.mockReturnValue(false);
    return [f.published];
  });
  await expect(f.create()).rejects.toThrow('unavailable');
  expect(f.invoke).not.toHaveBeenCalled();
});

it('validates every retained row before the shared admission board read', async () => {
  const f = importedHistoryFixture();
  f.runs.push({ ...f.previous, id: 'TEST-other-run', teamName: 'TEST-other-source' });
  await expect(f.create()).rejects.toThrow('verified imported task history');
  expect(f.invoke).not.toHaveBeenCalled();
});

it('per-project history uses only the matching retained child and its original execution name', async () => {
  const f = importedHistoryFixture();
  const childTarget = {
    ...f.target,
    handleId: 'TEST-project-handle',
    teamResourceRef: 'TEST-project-team',
  };
  const childPort = { ...f.port, target: childTarget };
  const relation = {
    logicalTeamId: 'TEST-logical-id',
    logicalHandleId: f.target.handleId,
    workContextId: 'TEST-work-context',
    projectKey: 'a'.repeat(64),
    projectPath: f.schedule.launchConfig.cwd,
  };
  const child = {
    record: {
      ...f.published.record,
      teamName: 'TEST-renamed-child',
      binding: { handleId: childTarget.handleId },
      projectContext: relation,
    },
    source: {
      sourceId: 'TEST-child-source',
      snapshotDigest: 'b'.repeat(64),
      sourceTeamName: 'TEST-original-copy',
    },
  };
  const receipt = {
    ...f.published,
    record: {
      ...f.published.record,
      teamId: relation.logicalTeamId,
      projectContextMode: 'per_project',
    },
    family: [child],
  };
  f.list.mockResolvedValue([receipt]);
  f.previous.executionTeamName = child.source.sourceTeamName;
  Object.assign(f.feature, {
    listBindings: () => ({
      state: 'ready',
      bindings: [
        {
          handle: { handleId: childTarget.handleId },
          ownerResourceRef: childTarget.ownerResourceRef,
          teamResourceRef: childTarget.teamResourceRef,
          projectContext: relation,
        },
      ],
    }),
  });
  const prepare = vi.fn();
  captured.project.mockResolvedValue({
    projectPath: relation.projectPath,
    prepare,
    resolve: async () => ({
      target: childPort,
      selection: `host-team:${childTarget.handleId}`,
      projectPath: relation.projectPath,
    }),
  });
  await f.create();
  const runtime = await f.create('TEST-next-run');
  await expect(
    new SmartScheduleDispatcher(runtime).dispatch(f.schedule, 'TEST-next-run', () => false)
  ).resolves.toMatchObject({
    kind: 'skipped',
    taskId: f.previous.linkedTaskId,
    executionTeamName: `host-team:${childTarget.handleId}`,
  });
  expect(prepare).not.toHaveBeenCalled();
  f.previous.executionTeamName = child.record.teamName;
  await expect(f.create()).rejects.toThrow('verified imported task history');
  f.previous.executionTeamName = child.source.sourceTeamName;
  child.record.projectContext = { ...relation, workContextId: 'TEST-other-context' };
  await expect(f.create()).rejects.toThrow('project import history');
});
