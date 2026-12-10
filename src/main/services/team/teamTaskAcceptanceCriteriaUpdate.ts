import { getTasksBasePath, getTeamsBasePath } from '@main/utils/pathDecoder';
import { normalizeReviewState } from '@shared/utils/reviewState';
import { deriveTaskDisplayId } from '@shared/utils/taskIdentity';
import * as fs from 'fs';
import * as path from 'path';

import { withFileLock } from './fileLock';
import {
  assertTaskGroupChatAssociation,
  type TaskGroupChatCatalog,
} from './taskGroupChatAssociation';
import { MAX_TASK_FILE_BYTES } from './TeamTaskReader';
import { TeamTaskWriter } from './TeamTaskWriter';

import type { TaskAcceptanceCriterion, TaskFieldUpdates, TeamTask } from '@shared/types';

/** Minimal board surface needed to apply field updates with recorded criteria. */
export interface TaskBoardFieldUpdater {
  resolveTaskId(taskRef: string): string;
  getTask(taskId: string): unknown;
  updateTaskFields(taskId: string, fields: TaskFieldUpdates): unknown;
}

type BoardFieldUpdates = Omit<TaskFieldUpdates, 'acceptanceCriteria'>;

// Any real `updatedAt` stamp is an ISO string of exactly this length, so the
// placeholder models the board-written file size without depending on the clock.
const BOARD_UPDATED_AT_PLACEHOLDER = '1970-01-01T00:00:00.000Z';

function assertWithinTaskFileByteLimit(task: Record<string, unknown>): void {
  const bytes = Buffer.byteLength(JSON.stringify(task, null, 2), 'utf8');
  if (bytes > MAX_TASK_FILE_BYTES) {
    throw new Error(
      `Task file would exceed the ${MAX_TASK_FILE_BYTES} byte limit (${bytes} bytes)`
    );
  }
}

/**
 * Models the exact object the controller board write persists (spread of the
 * raw file, plain field assignments, `normalizeTask` display/review
 * normalization, fresh `updatedAt`) plus the criteria replacement, so the
 * byte budget can be enforced before anything is written.
 */
function buildProspectiveTask(
  rawTask: Record<string, unknown>,
  canonicalId: string,
  boardFields: BoardFieldUpdates,
  acceptanceCriteria: TaskAcceptanceCriterion[],
  boardWriteApplies: boolean
): Record<string, unknown> {
  const prospective: Record<string, unknown> = { ...rawTask };
  if (boardWriteApplies) {
    if (boardFields.groupChatId === null) {
      delete prospective.groupChatId;
    } else if (typeof boardFields.groupChatId === 'string') {
      prospective.groupChatId = boardFields.groupChatId;
    }
    if (boardFields.subject !== undefined) {
      prospective.subject = boardFields.subject;
    }
    if (boardFields.description !== undefined) {
      prospective.description = boardFields.description;
    }
    prospective.displayId =
      typeof rawTask.displayId === 'string' && rawTask.displayId.trim()
        ? rawTask.displayId.trim()
        : deriveTaskDisplayId(canonicalId);
    prospective.reviewState = normalizeReviewState(prospective.reviewState);
    prospective.updatedAt = BOARD_UPDATED_AT_PLACEHOLDER;
  }
  if (acceptanceCriteria.length === 0) {
    delete prospective.acceptanceCriteria;
  } else {
    prospective.acceptanceCriteria = acceptanceCriteria;
  }
  return prospective;
}

export async function updateTaskFieldsWithAcceptanceCriteria(args: {
  taskBoard: TaskBoardFieldUpdater;
  teamName: string;
  taskId: string;
  fields: TaskFieldUpdates;
  groupChatCatalog: TaskGroupChatCatalog | null;
}): Promise<void> {
  const { taskBoard, teamName, taskId, fields, groupChatCatalog } = args;
  const { acceptanceCriteria, ...boardFields } = fields;

  if (acceptanceCriteria === undefined) {
    // Board-only path: the controller resolves references and guards deleted
    // tasks atomically under the board lock (unchanged behaviour).
    if (fields.groupChatId !== undefined && fields.groupChatId !== null) {
      await assertTaskGroupChatAssociation(
        teamName,
        fields.groupChatId,
        (taskBoard.getTask(taskId) as TeamTask).groupChatId,
        groupChatCatalog
      );
    }
    if (Object.keys(boardFields).length > 0) {
      taskBoard.updateTaskFields(taskId, boardFields);
    }
    return;
  }

  // Criteria path: canonicalize first so a display-id reference cannot split
  // the update across the board write and the criteria write, and reject
  // deleted tasks before anything is written.
  const canonicalId = taskBoard.resolveTaskId(taskId);
  const currentTask = taskBoard.getTask(canonicalId) as TeamTask | null;
  if (!currentTask) {
    throw new Error(`Task not found: ${taskId}`);
  }
  if (currentTask.status === 'deleted') {
    throw new Error(`Task ${canonicalId} is deleted and cannot be updated`);
  }
  if (fields.groupChatId !== undefined && fields.groupChatId !== null) {
    await assertTaskGroupChatAssociation(
      teamName,
      fields.groupChatId,
      currentTask.groupChatId,
      groupChatCatalog
    );
  }

  const boardWriteApplies = Object.keys(boardFields).length > 0;
  const taskFilePath = path.join(getTasksBasePath(), teamName, `${canonicalId}.json`);
  const rawTask = JSON.parse(await fs.promises.readFile(taskFilePath, 'utf8')) as Record<
    string,
    unknown
  >;
  assertWithinTaskFileByteLimit(
    buildProspectiveTask(rawTask, canonicalId, boardFields, acceptanceCriteria, boardWriteApplies)
  );

  if (boardWriteApplies) {
    taskBoard.updateTaskFields(canonicalId, boardFields);
  }
  // Serialize the criteria read-modify-write with board-lock holders. The
  // board write above stays outside this lock: the controller takes the same
  // lock itself, so nesting would deadlock.
  const boardLockScope = path.join(getTeamsBasePath(), teamName, 'board-state');
  await withFileLock(boardLockScope, async () => {
    // Revalidate against the freshest file inside the lock: the task may have
    // been deleted, or grown past the byte budget, by a board-lock holder
    // since the checks above ran.
    const freshRawTask = JSON.parse(await fs.promises.readFile(taskFilePath, 'utf8')) as Record<
      string,
      unknown
    >;
    if (typeof freshRawTask.status === 'string' && freshRawTask.status.trim() === 'deleted') {
      throw new Error(`Task ${canonicalId} is deleted and cannot be updated`);
    }
    assertWithinTaskFileByteLimit(
      buildProspectiveTask(freshRawTask, canonicalId, {}, acceptanceCriteria, false)
    );
    await new TeamTaskWriter().updateFields(teamName, canonicalId, { acceptanceCriteria });
  });
}
