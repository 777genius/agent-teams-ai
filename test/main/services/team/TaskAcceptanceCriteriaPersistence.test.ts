import { TeamTaskReader } from '@main/services/team/TeamTaskReader';
import { TeamTaskWriter } from '@main/services/team/TeamTaskWriter';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TaskAcceptanceCriterion, TeamTask } from '@shared/types';

// Never touch the real ~/.claude task store.
vi.mock('@main/utils/pathDecoder', () => ({
  getTasksBasePath: () => process.env.TV_TEST_TASKS_BASE as string,
}));

const TEAM = 'team-a';
const TASK_ID = 't1';

let tasksBase = '';

beforeEach(() => {
  tasksBase = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-acceptance-criteria-'));
  process.env.TV_TEST_TASKS_BASE = tasksBase;
  TeamTaskReader.invalidateAllTasksCache();
});

afterAll(() => {
  if (tasksBase) fs.rmSync(tasksBase, { recursive: true, force: true });
});

function taskFile(): string {
  return path.join(tasksBase, TEAM, `${TASK_ID}.json`);
}

function readTaskFile(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(taskFile(), 'utf8')) as Record<string, unknown>;
}

async function createTask(
  extra: Partial<TeamTask> = {},
  writer = new TeamTaskWriter()
): Promise<TeamTaskWriter> {
  await writer.createTask(TEAM, {
    id: TASK_ID,
    subject: 'Acceptance criteria task',
    description: 'Legacy description that must stay intact',
    status: 'pending',
    createdBy: 'user',
    comments: [
      { id: 'cm1', author: 'user', text: 'Existing comment', createdAt: '2026-12-07T09:00:00.000Z', type: 'regular' },
    ],
    ...extra,
  } as TeamTask);
  return writer;
}

async function readBack(): Promise<TeamTask> {
  TeamTaskReader.invalidateAllTasksCache();
  const tasks = await new TeamTaskReader().getTasks(TEAM);
  const task = tasks.find((candidate) => candidate.id === TASK_ID);
  if (!task) throw new Error('task missing after read');
  return task;
}

const CRITERIA: TaskAcceptanceCriterion[] = [
  { id: 'c1', text: 'Renders each criterion separately', status: 'verified' },
  {
    id: 'c2',
    text: 'Never claims independent verification',
    status: 'violated',
    provenance: { recordedBy: 'qa', evidenceReference: 'docs/evidence.md' },
  },
  { id: 'c3', text: 'Persists across reopen', status: 'needs_evidence' },
];

describe('acceptance criteria persistence through the existing task store', () => {
  it('round-trips criteria and their statuses across a fresh reader (reopen)', async () => {
    const writer = await createTask();
    await writer.updateFields(TEAM, TASK_ID, { acceptanceCriteria: CRITERIA });

    const task = await readBack();
    expect(task.acceptanceCriteria).toHaveLength(3);
    expect(task.acceptanceCriteria?.map((criterion) => criterion.id)).toEqual(['c1', 'c2', 'c3']);
    expect(task.acceptanceCriteria?.map((criterion) => criterion.text)).toEqual([
      'Renders each criterion separately',
      'Never claims independent verification',
      'Persists across reopen',
    ]);
    expect(task.acceptanceCriteria?.map((criterion) => criterion.status)).toEqual([
      'verified',
      'violated',
      'needs_evidence',
    ]);
    expect(task.acceptanceCriteria?.[1].provenance).toEqual({
      recordedBy: 'qa',
      evidenceReference: 'docs/evidence.md',
    });
    expect(task.acceptanceCriteria?.[0].provenance).toBeUndefined();
  });

  it('keeps unrelated task state untouched (workflow status, history, description, comments)', async () => {
    const writer = await createTask();
    const before = readTaskFile();
    await writer.updateFields(TEAM, TASK_ID, { acceptanceCriteria: CRITERIA });
    const after = readTaskFile();

    expect(after.status).toBe('pending');
    expect(after.reviewState).toBe(before.reviewState);
    expect(after.description).toBe('Legacy description that must stay intact');
    expect((after.historyEvents as unknown[]).length).toBe(
      (before.historyEvents as unknown[]).length
    );
    expect((after.comments as unknown[]).length).toBe(1);

    const task = await readBack();
    expect(task.status).toBe('pending');
    expect(task.description).toBe('Legacy description that must stay intact');
    expect(task.comments?.[0].text).toBe('Existing comment');
  });

  it('clears criteria when an empty list is written', async () => {
    const writer = await createTask();
    await writer.updateFields(TEAM, TASK_ID, { acceptanceCriteria: CRITERIA });
    expect(readTaskFile().acceptanceCriteria).toHaveLength(3);

    await writer.updateFields(TEAM, TASK_ID, { acceptanceCriteria: [] });
    expect('acceptanceCriteria' in readTaskFile()).toBe(false);
    expect((await readBack()).acceptanceCriteria).toBeUndefined();
  });

  it('degrades an invalid persisted status to not_assessed instead of failing the read', async () => {
    await createTask();
    const raw = readTaskFile();
    raw.acceptanceCriteria = [
      { id: 'c1', text: 'Unknown state', status: 'probably_ok' },
      { id: 'c2', text: 'Wrong case', status: 'VERIFIED' },
      { id: 'c3', text: 'Missing status' },
    ];
    fs.writeFileSync(taskFile(), JSON.stringify(raw, null, 2));

    const task = await readBack();
    expect(task.acceptanceCriteria).toHaveLength(3);
    expect(task.acceptanceCriteria?.every((criterion) => criterion.status === 'not_assessed')).toBe(
      true
    );
  });

  it('keeps legacy tasks without structured criteria readable and unchanged', async () => {
    await createTask();
    const before = readTaskFile();
    const task = await readBack();

    expect(task.acceptanceCriteria).toBeUndefined();
    expect(task.description).toBe('Legacy description that must stay intact');
    expect(task.status).toBe('pending');
    expect(readTaskFile()).toEqual(before);
  });

  it('tolerates malformed criteria entries without crashing the task read', async () => {
    await createTask();
    const raw = readTaskFile();
    raw.acceptanceCriteria = [
      null,
      'not-an-object',
      { id: '', text: 'no id', status: 'verified' },
      { id: 'ok', text: '', status: 'verified' },
      { id: 'kept', text: 'Survivor', status: 'verified' },
    ];
    fs.writeFileSync(taskFile(), JSON.stringify(raw, null, 2));

    const task = await readBack();
    expect(task.acceptanceCriteria).toHaveLength(1);
    expect(task.acceptanceCriteria?.[0]).toMatchObject({ id: 'kept', status: 'verified' });
  });

  it('keeps both recorded criteria when persisted ids collide, without rewriting the file', async () => {
    await createTask();
    const raw = readTaskFile();
    raw.acceptanceCriteria = [
      { id: 'ac-1', text: 'Check login validation', status: 'not_assessed' },
      { id: 'ac-1', text: 'Check error handling', status: 'needs_evidence' },
    ];
    fs.writeFileSync(taskFile(), JSON.stringify(raw, null, 2));
    const before = fs.readFileSync(taskFile(), 'utf8');

    const task = await readBack();

    expect(task.acceptanceCriteria).toHaveLength(2);
    expect(task.acceptanceCriteria?.map((criterion) => criterion.text)).toEqual([
      'Check login validation',
      'Check error handling',
    ]);
    // Recorded ids stay exactly as stored; nothing is renamed to make the pair unique.
    expect(task.acceptanceCriteria?.map((criterion) => criterion.id)).toEqual(['ac-1', 'ac-1']);
    expect(task.acceptanceCriteria?.map((criterion) => criterion.status)).toEqual([
      'not_assessed',
      'needs_evidence',
    ]);
    // Reading never rewrites persisted task data.
    expect(fs.readFileSync(taskFile(), 'utf8')).toBe(before);
  });

  it('keeps duplicate identifiers readable alongside malformed entries', async () => {
    await createTask();
    const raw = readTaskFile();
    raw.acceptanceCriteria = [
      null,
      { id: 'dup', text: 'first kept', status: 'not_assessed' },
      { id: '', text: 'no id', status: 'verified' },
      { id: 'dup', text: 'second kept', status: 'violated' },
    ];
    fs.writeFileSync(taskFile(), JSON.stringify(raw, null, 2));

    const task = await readBack();

    expect(task.acceptanceCriteria).toHaveLength(2);
    expect(task.acceptanceCriteria?.map((criterion) => criterion.text)).toEqual([
      'first kept',
      'second kept',
    ]);
    expect(task.acceptanceCriteria?.map((criterion) => criterion.status)).toEqual([
      'not_assessed',
      'violated',
    ]);
  });

  it('leaves unique recorded identifiers exactly as recorded', async () => {
    const writer = await createTask();
    await writer.updateFields(TEAM, TASK_ID, { acceptanceCriteria: CRITERIA });

    const task = await readBack();
    expect(task.acceptanceCriteria).toHaveLength(CRITERIA.length);
    expect(task.acceptanceCriteria?.map((criterion) => criterion.id)).toEqual(
      CRITERIA.map((criterion) => criterion.id)
    );
    expect(task.acceptanceCriteria?.map((criterion) => criterion.text)).toEqual(
      CRITERIA.map((criterion) => criterion.text)
    );
  });

  it('preserves recorded criteria when other task fields are updated afterwards', async () => {
    const writer = await createTask();
    await writer.updateFields(TEAM, TASK_ID, { acceptanceCriteria: CRITERIA });
    await writer.updateFields(TEAM, TASK_ID, { subject: 'Renamed subject' });

    const task = await readBack();
    expect(task.subject).toBe('Renamed subject');
    expect(task.acceptanceCriteria?.map((criterion) => criterion.id)).toEqual(['c1', 'c2', 'c3']);
  });
});
