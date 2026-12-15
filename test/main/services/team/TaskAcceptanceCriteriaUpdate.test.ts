import { withFileLock } from '@main/services/team/fileLock';
import { TeamDataService } from '@main/services/team/TeamDataService';
import { MAX_TASK_FILE_BYTES, TeamTaskReader } from '@main/services/team/TeamTaskReader';
import { TeamTaskWriter } from '@main/services/team/TeamTaskWriter';
import { getTeamsBasePath, setClaudeBasePathOverride } from '@main/utils/pathDecoder';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

import type { TaskAcceptanceCriterion, TeamTask } from '@shared/types';

const TEAM = 'team-criteria';
const TASK_ID = '12345678-1234-4234-8234-123456789012';
const DISPLAY_ID = '12345678';

let claudeRoot = '';

function teamDir(): string {
  return path.join(getTeamsBasePath(), TEAM);
}

function taskPath(taskId: string): string {
  return path.join(claudeRoot, 'tasks', TEAM, `${taskId}.json`);
}

function serializedBytes(task: unknown): number {
  return Buffer.byteLength(JSON.stringify(task, null, 2), 'utf8');
}

function seedTask(overrides: Partial<TeamTask> = {}, taskId: string = TASK_ID): TeamTask {
  const task = {
    id: taskId,
    subject: 'Criteria update task',
    description: 'seeded description',
    status: 'pending',
    createdBy: 'user',
    createdAt: '2026-12-10T09:00:00.000Z',
    updatedAt: '2026-12-10T09:00:00.000Z',
    comments: [],
    historyEvents: [],
    ...overrides,
  } as TeamTask;
  fs.mkdirSync(path.dirname(taskPath(taskId)), { recursive: true });
  fs.writeFileSync(taskPath(taskId), JSON.stringify(task, null, 2), 'utf8');
  return task;
}

function readRawTask(taskId: string = TASK_ID): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(taskPath(taskId), 'utf8')) as Record<string, unknown>;
}

async function readBack(taskId: string = TASK_ID): Promise<TeamTask | undefined> {
  TeamTaskReader.invalidateAllTasksCache();
  const tasks = await new TeamTaskReader().getTasks(TEAM);
  return tasks.find((candidate) => candidate.id === taskId);
}

const CRITERIA: TaskAcceptanceCriterion[] = [
  { id: 'c1', text: 'First recorded criterion', status: 'verified' },
  {
    id: 'c2',
    text: 'Second recorded criterion',
    status: 'needs_evidence',
    provenance: { recordedBy: 'qa', evidenceReference: 'docs/evidence.md' },
  },
];

beforeEach(async () => {
  claudeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-criteria-update-'));
  setClaudeBasePathOverride(claudeRoot);
  await fs.promises.mkdir(teamDir(), { recursive: true });
  TeamTaskReader.invalidateAllTasksCache();
});

afterEach(() => {
  TeamTaskReader.invalidateAllTasksCache();
});

afterAll(() => {
  setClaudeBasePathOverride(null);
  if (claudeRoot) fs.rmSync(claudeRoot, { recursive: true, force: true });
});

describe('acceptance criteria update integrity (CR-3/CR-4/CR-5/CR-6)', () => {
  it('CR-6: applies subject and criteria together for a displayId reference without partial writes', async () => {
    seedTask();
    const service = new TeamDataService();

    await service.updateTaskFields(TEAM, DISPLAY_ID, {
      subject: 'Renamed via displayId',
      acceptanceCriteria: CRITERIA,
    });

    const raw = readRawTask();
    expect(raw.subject).toBe('Renamed via displayId');
    expect(raw.acceptanceCriteria).toEqual(CRITERIA);
    const task = await readBack();
    expect(task?.subject).toBe('Renamed via displayId');
    expect(task?.acceptanceCriteria?.map((criterion) => criterion.id)).toEqual(['c1', 'c2']);
  });

  it('CR-6: keeps the board unchanged when a displayId reference is ambiguous', async () => {
    const first = '12345678-1111-4111-8111-111111111111';
    const second = '12345678-2222-4222-8222-222222222222';
    seedTask({}, first);
    seedTask({}, second);
    const beforeFirst = fs.readFileSync(taskPath(first), 'utf8');
    const beforeSecond = fs.readFileSync(taskPath(second), 'utf8');
    const service = new TeamDataService();

    await expect(
      service.updateTaskFields(TEAM, DISPLAY_ID, {
        subject: 'Must not land anywhere',
        acceptanceCriteria: CRITERIA,
      })
    ).rejects.toThrow(/Ambiguous task reference/);

    expect(fs.readFileSync(taskPath(first), 'utf8')).toBe(beforeFirst);
    expect(fs.readFileSync(taskPath(second), 'utf8')).toBe(beforeSecond);
  });

  it('CR-6: rejects criteria for a missing task without creating files', async () => {
    const service = new TeamDataService();
    await expect(
      service.updateTaskFields(TEAM, 'ffffffff-ffff-4fff-8fff-ffffffffffff', {
        acceptanceCriteria: CRITERIA,
      })
    ).rejects.toThrow();
    expect(fs.existsSync(taskPath('ffffffff-ffff-4fff-8fff-ffffffffffff'))).toBe(false);
  });

  it('CR-6: does not let one team address another team task by id', async () => {
    seedTask();
    const before = fs.readFileSync(taskPath(TASK_ID), 'utf8');
    const service = new TeamDataService();

    await expect(
      service.updateTaskFields('other-team', TASK_ID, { acceptanceCriteria: CRITERIA })
    ).rejects.toThrow();
    expect(fs.readFileSync(taskPath(TASK_ID), 'utf8')).toBe(before);
  });

  it('CR-4: criteria-only updates reject deleted tasks and leave the file untouched', async () => {
    seedTask({ status: 'deleted', deletedAt: '2026-12-10T09:30:00.000Z' });
    const before = fs.readFileSync(taskPath(TASK_ID), 'utf8');
    const service = new TeamDataService();

    await expect(
      service.updateTaskFields(TEAM, TASK_ID, { acceptanceCriteria: CRITERIA })
    ).rejects.toThrow(/deleted/);
    expect(fs.readFileSync(taskPath(TASK_ID), 'utf8')).toBe(before);
  });

  it('CR-4: combined subject+criteria updates reject deleted tasks without partial writes', async () => {
    seedTask({ status: 'deleted', deletedAt: '2026-12-10T09:30:00.000Z' });
    const before = fs.readFileSync(taskPath(TASK_ID), 'utf8');
    const service = new TeamDataService();

    await expect(
      service.updateTaskFields(TEAM, DISPLAY_ID, {
        subject: 'Must not land',
        acceptanceCriteria: CRITERIA,
      })
    ).rejects.toThrow(/deleted/);
    expect(fs.readFileSync(taskPath(TASK_ID), 'utf8')).toBe(before);
  });

  it('CR-4: criteria updates remain permitted on active tasks', async () => {
    seedTask();
    const service = new TeamDataService();
    await service.updateTaskFields(TEAM, TASK_ID, { acceptanceCriteria: CRITERIA });
    expect(readRawTask().acceptanceCriteria).toEqual(CRITERIA);
  });

  it('CR-3: rejects a multibyte payload that passes character limits but exceeds the serialized byte budget', async () => {
    const base = seedTask({ description: '' });
    const euroText = '€'.repeat(4000);
    const criteria: TaskAcceptanceCriterion[] = [
      { id: 'big', text: euroText, status: 'verified' },
    ];
    // Pad the description (ASCII, 1 byte per char) so the criteria-only final
    // file would land exactly one byte over the reader cap.
    const unpadded = serializedBytes({ ...base, description: '', acceptanceCriteria: criteria });
    const pad = MAX_TASK_FILE_BYTES + 1 - unpadded;
    expect(pad).toBeGreaterThan(0);
    seedTask({ description: 'a'.repeat(pad) });
    const before = fs.readFileSync(taskPath(TASK_ID), 'utf8');
    const service = new TeamDataService();

    await expect(service.updateTaskFields(TEAM, TASK_ID, { acceptanceCriteria: criteria })).rejects.toThrow(
      /byte|too large|exceeds/i
    );

    // Nothing was mutated: the original file is intact and still readable.
    expect(fs.readFileSync(taskPath(TASK_ID), 'utf8')).toBe(before);
    const task = await readBack();
    expect(task).toBeDefined();
    expect(task?.description).toBe('a'.repeat(pad));
    expect(task?.acceptanceCriteria).toBeUndefined();
  });

  it('CR-3: accepts a payload landing exactly at the byte limit and keeps the task readable', async () => {
    const base = seedTask({ description: '' });
    const criteria: TaskAcceptanceCriterion[] = [
      { id: 'edge', text: '€'.repeat(1000), status: 'not_assessed' },
    ];
    const unpadded = serializedBytes({ ...base, description: '', acceptanceCriteria: criteria });
    const pad = MAX_TASK_FILE_BYTES - unpadded;
    expect(pad).toBeGreaterThan(0);
    seedTask({ description: 'a'.repeat(pad) });
    expect(serializedBytes({ ...readRawTask(), acceptanceCriteria: criteria })).toBe(
      MAX_TASK_FILE_BYTES
    );

    const service = new TeamDataService();
    await service.updateTaskFields(TEAM, TASK_ID, { acceptanceCriteria: criteria });

    expect(fs.statSync(taskPath(TASK_ID)).size).toBe(MAX_TASK_FILE_BYTES);
    const task = await readBack();
    expect(task?.acceptanceCriteria?.map((criterion) => criterion.id)).toEqual(['edge']);
  });

  it('CR-3: combined subject+criteria updates are byte-checked before any write', async () => {
    const base = seedTask({ description: '', displayId: undefined, reviewState: undefined });
    const criteria: TaskAcceptanceCriterion[] = [
      { id: 'combo', text: '€'.repeat(4000), status: 'violated' },
    ];
    // Final file = board-normalized task (displayId/reviewState/updatedAt) + subject + criteria.
    const prospective = {
      ...base,
      subject: 'Combined subject',
      displayId: DISPLAY_ID,
      reviewState: 'none',
      updatedAt: '2026-12-10T10:00:00.000Z',
      acceptanceCriteria: criteria,
    };
    const unpadded = serializedBytes(prospective);
    const pad = MAX_TASK_FILE_BYTES + 1 - unpadded;
    expect(pad).toBeGreaterThan(0);
    seedTask({ description: 'a'.repeat(pad), displayId: undefined, reviewState: undefined });
    const before = fs.readFileSync(taskPath(TASK_ID), 'utf8');
    const service = new TeamDataService();

    await expect(
      service.updateTaskFields(TEAM, TASK_ID, {
        subject: 'Combined subject',
        acceptanceCriteria: criteria,
      })
    ).rejects.toThrow(/byte|too large|exceeds/i);

    expect(fs.readFileSync(taskPath(TASK_ID), 'utf8')).toBe(before);
    const task = await readBack();
    expect(task?.subject).toBe('Criteria update task');
    expect(task?.acceptanceCriteria).toBeUndefined();
  });

  it('CR-5: criteria writes wait for the board lock instead of racing controller mutations', async () => {
    seedTask();
    const service = new TeamDataService();
    const boardLockScope = path.join(teamDir(), 'board-state');

    let releaseLock: (() => void) | undefined;
    const lockGate = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const lockHeld = withFileLock(boardLockScope, async () => {
      await lockGate;
    });

    try {
      const update = service.updateTaskFields(TEAM, TASK_ID, { acceptanceCriteria: CRITERIA });
      const settled = await Promise.race([
        update.then(
          () => 'settled' as const,
          () => 'settled' as const
        ),
        new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), 250)),
      ]);
      expect(settled).toBe('pending');
      expect(readRawTask().acceptanceCriteria).toBeUndefined();

      releaseLock?.();
      await lockHeld;
      await update;
    } finally {
      releaseLock?.();
      await lockHeld.catch(() => undefined);
    }

    expect(readRawTask().acceptanceCriteria).toEqual(CRITERIA);
  });

  it('CR-5: criteria and a later task start both survive (no lost status, history, or criteria)', async () => {
    seedTask();
    const service = new TeamDataService();

    await service.updateTaskFields(TEAM, TASK_ID, { acceptanceCriteria: CRITERIA });
    TeamTaskReader.invalidateAllTasksCache();
    await service.startTaskByUser(TEAM, TASK_ID);

    const task = await readBack();
    expect(task?.status).toBe('in_progress');
    expect(task?.acceptanceCriteria?.map((criterion) => criterion.id)).toEqual(['c1', 'c2']);
    expect(task?.historyEvents?.some((event) => event.type === 'status_changed')).toBe(true);
  });

  it('CR-5: a task start before a criteria update is not reverted by the criteria write', async () => {
    seedTask();
    const service = new TeamDataService();

    await service.startTaskByUser(TEAM, TASK_ID);
    TeamTaskReader.invalidateAllTasksCache();
    await service.updateTaskFields(TEAM, TASK_ID, { acceptanceCriteria: CRITERIA });

    const task = await readBack();
    expect(task?.status).toBe('in_progress');
    expect(task?.acceptanceCriteria?.map((criterion) => criterion.id)).toEqual(['c1', 'c2']);
    expect(task?.historyEvents?.some((event) => event.type === 'status_changed')).toBe(true);
  });

  it('CR-5: revalidates deleted state inside the board lock before writing criteria', async () => {
    seedTask();
    const service = new TeamDataService();
    const boardLockScope = path.join(teamDir(), 'board-state');

    let releaseLock: (() => void) | undefined;
    const lockGate = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const lockHeld = withFileLock(boardLockScope, async () => {
      await lockGate;
    });

    try {
      const update = service.updateTaskFields(TEAM, TASK_ID, { acceptanceCriteria: CRITERIA });
      const settled = await Promise.race([
        update.then(
          () => 'settled' as const,
          () => 'settled' as const
        ),
        new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), 250)),
      ]);
      expect(settled).toBe('pending');

      // Simulate a delete that linearized after the pre-lock checks but before
      // the criteria write acquired the lock. A real controller delete would
      // itself block on the held lock, so edit the file directly to model the
      // completed-delete file state the criteria phase would observe.
      const deletedRaw = {
        ...readRawTask(),
        status: 'deleted',
        deletedAt: '2026-12-10T09:45:00.000Z',
      };
      fs.writeFileSync(taskPath(TASK_ID), JSON.stringify(deletedRaw, null, 2), 'utf8');

      releaseLock?.();
      await lockHeld;
      await expect(update).rejects.toThrow(/deleted/);
    } finally {
      releaseLock?.();
      await lockHeld.catch(() => undefined);
    }

    expect(readRawTask().status).toBe('deleted');
    expect(readRawTask().acceptanceCriteria).toBeUndefined();
  });

  it('CR-5: simultaneous criteria updates serialize without corruption', async () => {
    seedTask();
    const service = new TeamDataService();
    const first: TaskAcceptanceCriterion[] = [
      { id: 'a', text: 'First writer criterion', status: 'verified' },
    ];
    const second: TaskAcceptanceCriterion[] = [
      { id: 'b', text: 'Second writer criterion', status: 'violated' },
    ];

    const results = await Promise.allSettled([
      service.updateTaskFields(TEAM, TASK_ID, { acceptanceCriteria: first }),
      service.updateTaskFields(TEAM, TASK_ID, { acceptanceCriteria: second }),
    ]);
    expect(results.every((result) => result.status === 'fulfilled')).toBe(true);

    // Last writer wins the whole field; the file is never torn or blended.
    const finalCriteria = readRawTask().acceptanceCriteria as TaskAcceptanceCriterion[];
    expect(finalCriteria).toHaveLength(1);
    expect(
      (finalCriteria[0].id === 'a' && finalCriteria[0].text === 'First writer criterion') ||
        (finalCriteria[0].id === 'b' && finalCriteria[0].text === 'Second writer criterion')
    ).toBe(true);
    const task = await readBack();
    expect(task?.acceptanceCriteria).toEqual(finalCriteria);
  });

  it('CR-5: a criteria-write failure after the board write surfaces and retry converges', async () => {
    seedTask();
    const service = new TeamDataService();
    const writerSpy = vi
      .spyOn(TeamTaskWriter.prototype, 'updateFields')
      .mockRejectedValueOnce(new Error('simulated criteria write failure'));
    try {
      await expect(
        service.updateTaskFields(TEAM, DISPLAY_ID, {
          subject: 'Board landed',
          acceptanceCriteria: CRITERIA,
        })
      ).rejects.toThrow('simulated criteria write failure');
    } finally {
      writerSpy.mockRestore();
    }

    // Documented two-phase behaviour: the board field landed, criteria did
    // not. The file remains valid and readable with the prior criteria state.
    const afterFailure = readRawTask();
    expect(afterFailure.subject).toBe('Board landed');
    expect(afterFailure.acceptanceCriteria).toBeUndefined();
    expect((await readBack())?.subject).toBe('Board landed');

    await service.updateTaskFields(TEAM, DISPLAY_ID, {
      subject: 'Board landed',
      acceptanceCriteria: CRITERIA,
    });
    const afterRetry = readRawTask();
    expect(afterRetry.subject).toBe('Board landed');
    expect(afterRetry.acceptanceCriteria).toEqual(CRITERIA);
  });

  it(
    'CR-5: criteria update and a cross-process task start preserve each other',
    async () => {
      seedTask();
      const service = new TeamDataService();
      const boardLockScope = path.join(teamDir(), 'board-state');

      const controllerEntry = path.join(REPO_ROOT, 'agent-teams-controller', 'src', 'index.js');
      const childScript = path.join(claudeRoot, 'start-task.cjs');
      fs.writeFileSync(
        childScript,
        [
          `const { createController } = require(${JSON.stringify(controllerEntry)});`,
          `const controller = createController({ teamName: ${JSON.stringify(TEAM)}, claudeDir: ${JSON.stringify(claudeRoot)} });`,
          `controller.taskBoard.startTask(${JSON.stringify(TASK_ID)}, 'user');`,
        ].join('\n'),
        'utf8'
      );

      let releaseLock: (() => void) | undefined;
      const lockGate = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      const lockHeld = withFileLock(boardLockScope, async () => {
        await lockGate;
      });

      try {
        const update = service.updateTaskFields(TEAM, TASK_ID, {
          acceptanceCriteria: CRITERIA,
        });
        const child = spawn(process.execPath, [childScript], {
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let childStderr = '';
        child.stderr.on('data', (chunk: Buffer) => {
          childStderr += chunk;
        });
        const childExit = new Promise<number | null>((resolve) => {
          child.on('exit', (code) => resolve(code));
        });

        await new Promise((resolve) => setTimeout(resolve, 400));
        expect(readRawTask().acceptanceCriteria).toBeUndefined();
        expect(readRawTask().status).toBe('pending');

        releaseLock?.();
        await lockHeld;
        await update;
        const exitCode = await childExit;
        expect(exitCode, childStderr).toBe(0);
      } finally {
        releaseLock?.();
        await lockHeld.catch(() => undefined);
      }

      const task = await readBack();
      expect(task?.status).toBe('in_progress');
      expect(task?.acceptanceCriteria?.map((criterion) => criterion.id)).toEqual(['c1', 'c2']);
      expect(task?.historyEvents?.some((event) => event.type === 'status_changed')).toBe(true);
    },
    20_000
  );
});
