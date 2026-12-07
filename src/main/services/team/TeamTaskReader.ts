import { yieldToEventLoop } from '@main/utils/asyncYield';
import { readFileUtf8WithTimeout } from '@main/utils/fsRead';
import { getTasksBasePath } from '@main/utils/pathDecoder';
import {
  isTaskCriterionVerificationStatus,
  type TaskAcceptanceCriterion,
  type TaskCriterionStatusProvenance,
} from '@shared/types/team';
import { createLogger } from '@shared/utils/logger';
import { getReviewStateFromTask } from '@shared/utils/reviewState';
import { deriveTaskDisplayId, normalizeTaskRefs } from '@shared/utils/taskIdentity';
import * as fs from 'fs';
import * as path from 'path';

import { estimateCachedValueBytes } from './cacheMemoryEstimate';
import { getTeamFsWorkerClient } from './TeamFsWorkerClient';
import { isValidMimeTypeString, unescapeLiteralNewlines } from './teamTaskFieldNormalization';
import {
  listTaskFileNames,
  prefetchTaskFileBatch,
  statTaskFiles,
  type TaskFileReadResult,
} from './teamTaskFileIo';
import { compactTeamTaskForSnapshot } from './teamTaskSnapshotCompaction';

import type {
  SourceMessageSnapshot,
  TaskAttachmentMeta,
  TaskComment,
  TaskHistoryEvent,
  TaskReviewInterval,
  TaskWorkInterval,
  TeamTask,
} from '@shared/types';

const logger = createLogger('Service:TeamTaskReader');
const MAX_TASK_FILE_BYTES = 2 * 1024 * 1024;
const ALL_TASKS_CACHE_TTL_MS = 30_000;
const TASK_FILE_CACHE_MAX_ENTRIES = 512;
const TASK_FILE_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const TASK_FILE_CACHE_MAX_ENTRY_BYTES = 3 * 1024 * 1024;
const TEAM_TASKS_CACHE_MAX_ENTRIES = 32;
const TEAM_TASKS_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const TEAM_TASKS_CACHE_MAX_ENTRY_BYTES = 16 * 1024 * 1024;
const ALL_TASKS_CACHE_MAX_BYTES = 16 * 1024 * 1024;

interface CachedAllTasks {
  value: (TeamTask & { teamName: string })[];
  expiresAt: number;
  estimatedBytes: number;
}

interface InFlightAllTasks {
  promise: Promise<(TeamTask & { teamName: string })[]>;
  generationAtStart: number;
}

interface TaskFileSignature {
  size: number;
  mtimeMs: number;
  ctimeMs: number;
  dev: number;
  ino: number;
}

interface CachedTaskFile {
  signature: TaskFileSignature;
  task: TeamTask | null;
  estimatedBytes: number;
}

interface CachedTeamTasks {
  signaturesByFile: Map<string, TaskFileSignature>;
  value: TeamTask[];
  estimatedBytes: number;
}

interface ScannedTaskFile {
  file: string;
  taskPath: string;
  signature: TaskFileSignature;
}

function cloneTasks<T>(tasks: readonly T[]): T[] {
  return structuredClone([...tasks]);
}

function buildTaskFileSignature(stat: fs.Stats): TaskFileSignature {
  return {
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    ctimeMs: stat.ctimeMs,
    dev: stat.dev,
    ino: stat.ino,
  };
}

function taskFileSignaturesEqual(a: TaskFileSignature, b: TaskFileSignature): boolean {
  return (
    a.size === b.size &&
    a.mtimeMs === b.mtimeMs &&
    a.ctimeMs === b.ctimeMs &&
    a.dev === b.dev &&
    a.ino === b.ino
  );
}

function readCriterionProvenance(value: unknown): TaskCriterionStatusProvenance | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const row = value as Record<string, unknown>;
  const provenance: TaskCriterionStatusProvenance = {};
  if (typeof row.recordedBy === 'string' && row.recordedBy.trim()) {
    provenance.recordedBy = row.recordedBy.trim();
  }
  if (typeof row.recordedAt === 'string' && row.recordedAt.trim()) {
    provenance.recordedAt = row.recordedAt.trim();
  }
  if (typeof row.evidenceReference === 'string' && row.evidenceReference.trim()) {
    provenance.evidenceReference = row.evidenceReference.trim();
  }
  return Object.keys(provenance).length > 0 ? provenance : undefined;
}

/**
 * Tolerant read of persisted acceptance criteria. Unknown or malformed status values
 * degrade to 'not_assessed' — never to a verified state — and malformed entries are
 * dropped instead of failing the whole task read. Reading never rewrites the file.
 *
 * Entries sharing an identifier are all preserved: the IPC write path rejects
 * duplicate ids, so a duplicate can only arrive from another writer or a
 * hand-edited file, and silently keeping just the first would hide a recorded
 * requirement. Stored ids and texts are never rewritten here; the display layer
 * surfaces the identity conflict.
 */
function normalizeAcceptanceCriteria(value: unknown): TaskAcceptanceCriterion[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const criteria: TaskAcceptanceCriterion[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    const id = typeof row.id === 'string' ? row.id.trim() : '';
    const text = typeof row.text === 'string' ? row.text : '';
    if (!id || !text.trim()) continue;
    const provenance = readCriterionProvenance(row.provenance);
    criteria.push({
      id,
      text,
      status: isTaskCriterionVerificationStatus(row.status) ? row.status : 'not_assessed',
      ...(provenance ? { provenance } : {}),
    });
  }
  return criteria.length > 0 ? criteria : undefined;
}

export class TeamTaskReader {
  private static allTasksCache: CachedAllTasks | null = null;
  private static allTasksInFlight: InFlightAllTasks | null = null;
  private static allTasksGeneration = 0;
  private static taskFileCache = new Map<string, CachedTaskFile>();
  private static taskFileCacheBytes = 0;
  private static teamTasksCache = new Map<string, CachedTeamTasks>();
  private static teamTasksCacheBytes = 0;

  static invalidateAllTasksCache(): void {
    TeamTaskReader.allTasksCache = null;
    TeamTaskReader.taskFileCache.clear();
    TeamTaskReader.taskFileCacheBytes = 0;
    TeamTaskReader.teamTasksCache.clear();
    TeamTaskReader.teamTasksCacheBytes = 0;
    TeamTaskReader.allTasksGeneration += 1;
  }

  private static deleteCachedTaskFile(taskPath: string): void {
    const cached = TeamTaskReader.taskFileCache.get(taskPath);
    if (!cached) {
      return;
    }
    TeamTaskReader.taskFileCacheBytes = Math.max(
      0,
      TeamTaskReader.taskFileCacheBytes - cached.estimatedBytes
    );
    TeamTaskReader.taskFileCache.delete(taskPath);
  }

  private static evictOldestTaskFileCacheEntry(): boolean {
    const oldestKey = TeamTaskReader.taskFileCache.keys().next().value;
    if (oldestKey === undefined) {
      return false;
    }
    TeamTaskReader.deleteCachedTaskFile(oldestKey);
    return true;
  }

  private static trimTaskFileCache(): void {
    while (
      TeamTaskReader.taskFileCache.size > TASK_FILE_CACHE_MAX_ENTRIES ||
      TeamTaskReader.taskFileCacheBytes > TASK_FILE_CACHE_MAX_BYTES
    ) {
      if (!TeamTaskReader.evictOldestTaskFileCacheEntry()) {
        return;
      }
    }
  }

  private static deleteCachedTeamTasks(teamName: string): void {
    const cached = TeamTaskReader.teamTasksCache.get(teamName);
    if (!cached) {
      return;
    }
    TeamTaskReader.teamTasksCacheBytes = Math.max(
      0,
      TeamTaskReader.teamTasksCacheBytes - cached.estimatedBytes
    );
    TeamTaskReader.teamTasksCache.delete(teamName);
  }

  private static evictOldestTeamTasksCacheEntry(): boolean {
    const oldestKey = TeamTaskReader.teamTasksCache.keys().next().value;
    if (oldestKey === undefined) {
      return false;
    }
    TeamTaskReader.deleteCachedTeamTasks(oldestKey);
    return true;
  }

  private static trimTeamTasksCache(): void {
    while (
      TeamTaskReader.teamTasksCache.size > TEAM_TASKS_CACHE_MAX_ENTRIES ||
      TeamTaskReader.teamTasksCacheBytes > TEAM_TASKS_CACHE_MAX_BYTES
    ) {
      if (!TeamTaskReader.evictOldestTeamTasksCacheEntry()) {
        return;
      }
    }
  }

  private static getCachedTaskFileSnapshot(
    taskPath: string,
    signature: TaskFileSignature
  ): TeamTask | null | undefined {
    const cached = TeamTaskReader.taskFileCache.get(taskPath);
    if (!cached) {
      return undefined;
    }
    if (!taskFileSignaturesEqual(cached.signature, signature)) {
      TeamTaskReader.deleteCachedTaskFile(taskPath);
      return undefined;
    }
    TeamTaskReader.taskFileCache.delete(taskPath);
    TeamTaskReader.taskFileCache.set(taskPath, cached);
    return cached.task;
  }

  private static setCachedTaskFile(
    taskPath: string,
    signature: TaskFileSignature,
    task: TeamTask | null
  ): void {
    const estimatedBytes = task ? estimateCachedValueBytes(task) : 0;
    TeamTaskReader.deleteCachedTaskFile(taskPath);
    if (estimatedBytes > TASK_FILE_CACHE_MAX_ENTRY_BYTES) {
      return;
    }
    TeamTaskReader.taskFileCache.set(taskPath, {
      signature,
      task,
      estimatedBytes,
    });
    TeamTaskReader.taskFileCacheBytes += estimatedBytes;
    TeamTaskReader.trimTaskFileCache();
  }

  private static getCachedTeamTasks(
    teamName: string,
    scannedFiles: readonly ScannedTaskFile[]
  ): readonly TeamTask[] | null {
    const cached = TeamTaskReader.teamTasksCache.get(teamName);
    if (cached?.signaturesByFile.size !== scannedFiles.length) {
      if (cached) {
        TeamTaskReader.deleteCachedTeamTasks(teamName);
      }
      return null;
    }

    for (const file of scannedFiles) {
      const cachedSignature = cached.signaturesByFile.get(file.file);
      if (!cachedSignature || !taskFileSignaturesEqual(cachedSignature, file.signature)) {
        TeamTaskReader.deleteCachedTeamTasks(teamName);
        return null;
      }
    }

    TeamTaskReader.teamTasksCache.delete(teamName);
    TeamTaskReader.teamTasksCache.set(teamName, cached);
    return cached.value;
  }

  private static setCachedTeamTasks(
    teamName: string,
    scannedFiles: readonly ScannedTaskFile[],
    tasks: TeamTask[]
  ): void {
    const estimatedBytes = estimateCachedValueBytes(tasks);
    TeamTaskReader.deleteCachedTeamTasks(teamName);
    if (estimatedBytes > TEAM_TASKS_CACHE_MAX_ENTRY_BYTES) {
      return;
    }
    TeamTaskReader.teamTasksCache.set(teamName, {
      signaturesByFile: new Map(scannedFiles.map((file) => [file.file, file.signature] as const)),
      value: tasks,
      estimatedBytes,
    });
    TeamTaskReader.teamTasksCacheBytes += estimatedBytes;
    TeamTaskReader.trimTeamTasksCache();
  }

  /**
   * Returns the next available numeric task ID by scanning ALL task files
   * (including _internal ones) to avoid ID collisions.
   */
  async getNextTaskId(teamName: string): Promise<string> {
    const tasksDir = path.join(getTasksBasePath(), teamName);

    let entries: string[];
    try {
      entries = await fs.promises.readdir(tasksDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return '1';
      }
      throw error;
    }

    let maxId = 0;
    for (const file of entries) {
      if (!file.endsWith('.json')) continue;
      const num = Number(file.replace('.json', ''));
      if (Number.isFinite(num) && num > maxId) {
        maxId = num;
      }
    }

    return String(maxId + 1);
  }

  async getTasks(teamName: string): Promise<TeamTask[]> {
    const tasks = await this.readTasksSnapshot(teamName, { compactForSnapshot: false });
    return cloneTasks(tasks);
  }

  async getTasksProjectionSnapshot(teamName: string): Promise<readonly TeamTask[]> {
    return this.readTasksSnapshot(teamName, { compactForSnapshot: true });
  }

  private async readTasksSnapshot(
    teamName: string,
    options: { compactForSnapshot: boolean }
  ): Promise<readonly TeamTask[]> {
    const tasksDir = path.join(getTasksBasePath(), teamName);

    let entries: string[];
    try {
      entries = await fs.promises.readdir(tasksDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw error;
    }

    const scannedFiles: ScannedTaskFile[] = [];
    let canCacheTeamSnapshot = true;
    const taskFiles = listTaskFileNames(entries);
    const stats = await statTaskFiles(taskFiles.map((file) => path.join(tasksDir, file)));
    for (const [statIndex, file] of taskFiles.entries()) {
      const taskPath = path.join(tasksDir, file);
      try {
        const statResult = stats[statIndex];
        if ('error' in statResult) throw statResult.error;
        const fileStat = statResult.stat;
        if (!fileStat.isFile() || fileStat.size > MAX_TASK_FILE_BYTES) {
          logger.debug(`Skipping suspicious task file: ${taskPath}`);
          TeamTaskReader.deleteCachedTaskFile(taskPath);
          TeamTaskReader.deleteCachedTeamTasks(teamName);
          canCacheTeamSnapshot = false;
          continue;
        }
        scannedFiles.push({
          file,
          taskPath,
          signature: buildTaskFileSignature(fileStat),
        });
      } catch {
        TeamTaskReader.deleteCachedTaskFile(taskPath);
        TeamTaskReader.deleteCachedTeamTasks(teamName);
        canCacheTeamSnapshot = false;
        logger.debug(`Skipping invalid task file: ${taskPath}`);
      }
    }

    const canUseProjectionCache = options.compactForSnapshot;
    const cachedTeamTasks = canUseProjectionCache
      ? TeamTaskReader.getCachedTeamTasks(teamName, scannedFiles)
      : null;
    if (cachedTeamTasks) {
      return cachedTeamTasks;
    }

    const tasks: TeamTask[] = [];
    let processed = 0;
    const prefetched = new Map<string, TaskFileReadResult>();
    const isCached = ({ taskPath, signature }: ScannedTaskFile): boolean =>
      canUseProjectionCache &&
      TeamTaskReader.getCachedTaskFileSnapshot(taskPath, signature) !== undefined;
    for (const [index, scannedFile] of scannedFiles.entries()) {
      const { taskPath, signature } = scannedFile;
      await prefetchTaskFileBatch(scannedFiles, index, isCached, prefetched);
      try {
        const cachedTask = canUseProjectionCache
          ? TeamTaskReader.getCachedTaskFileSnapshot(taskPath, signature)
          : undefined;
        if (cachedTask !== undefined) {
          if (cachedTask) {
            tasks.push(cachedTask);
          }
          continue;
        }
        const read = prefetched.get(taskPath);
        prefetched.delete(taskPath);
        if (read && 'error' in read) throw read.error;
        const raw = read ? read.raw : await readFileUtf8WithTimeout(taskPath, 5_000);
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        // Skip internal CLI tracking entries (spawned subagent bookkeeping)
        const metadata = parsed.metadata as Record<string, unknown> | undefined;
        if (metadata?._internal === true) {
          if (canUseProjectionCache) {
            TeamTaskReader.setCachedTaskFile(taskPath, signature, null);
          }
          continue;
        }
        const subject = typeof parsed.subject === 'string' ? parsed.subject : '';
        const createdAt = typeof parsed.createdAt === 'string' ? parsed.createdAt : undefined;
        let updatedAt: string | undefined;
        try {
          updatedAt = new Date(signature.mtimeMs).toISOString();
        } catch {
          /* leave undefined */
        }

        // `satisfies Record<keyof TeamTask, unknown>` ensures compile-time
        // safety: if a field is added to TeamTask but not mapped here,
        // TypeScript will error. This prevents silently dropping new fields.
        const historyEvents: TaskHistoryEvent[] | undefined = Array.isArray(parsed.historyEvents)
          ? (parsed.historyEvents as unknown[])
              .filter(
                (e): e is Record<string, unknown> =>
                  Boolean(e) &&
                  typeof e === 'object' &&
                  typeof (e as Record<string, unknown>).id === 'string' &&
                  typeof (e as Record<string, unknown>).timestamp === 'string' &&
                  typeof (e as Record<string, unknown>).type === 'string'
              )
              .map((e) => e as unknown as TaskHistoryEvent)
          : undefined;
        const workIntervals: TaskWorkInterval[] | undefined = Array.isArray(parsed.workIntervals)
          ? (parsed.workIntervals as unknown[])
              .filter(
                (i): i is { startedAt: string; completedAt?: string } =>
                  Boolean(i) &&
                  typeof i === 'object' &&
                  typeof (i as Record<string, unknown>).startedAt === 'string' &&
                  ((i as Record<string, unknown>).completedAt === undefined ||
                    typeof (i as Record<string, unknown>).completedAt === 'string')
              )
              .map((i) => ({
                startedAt: i.startedAt,
                completedAt: i.completedAt,
              }))
          : undefined;
        const reviewIntervals: TaskReviewInterval[] | undefined = Array.isArray(
          parsed.reviewIntervals
        )
          ? (parsed.reviewIntervals as unknown[])
              .filter(
                (i): i is { reviewer: string; startedAt: string; completedAt?: string } =>
                  Boolean(i) &&
                  typeof i === 'object' &&
                  typeof (i as Record<string, unknown>).reviewer === 'string' &&
                  typeof (i as Record<string, unknown>).startedAt === 'string' &&
                  ((i as Record<string, unknown>).completedAt === undefined ||
                    typeof (i as Record<string, unknown>).completedAt === 'string')
              )
              .map((i) => ({
                reviewer: i.reviewer,
                startedAt: i.startedAt,
                completedAt: i.completedAt,
              }))
          : undefined;
        const status = (['pending', 'in_progress', 'completed', 'deleted'] as const).includes(
          parsed.status as TeamTask['status']
        )
          ? (parsed.status as TeamTask['status'])
          : 'pending';
        let task: TeamTask = {
          id:
            typeof parsed.id === 'string' || typeof parsed.id === 'number' ? String(parsed.id) : '',
          displayId:
            typeof parsed.displayId === 'string' && parsed.displayId.trim().length > 0
              ? parsed.displayId.trim()
              : deriveTaskDisplayId(
                  typeof parsed.id === 'string' || typeof parsed.id === 'number'
                    ? String(parsed.id)
                    : ''
                ),
          subject,
          description:
            typeof parsed.description === 'string'
              ? unescapeLiteralNewlines(parsed.description)
              : undefined,
          descriptionTaskRefs: normalizeTaskRefs(parsed.descriptionTaskRefs),
          groupChatId: typeof parsed.groupChatId === 'string' ? parsed.groupChatId : undefined,
          activeForm: typeof parsed.activeForm === 'string' ? parsed.activeForm : undefined,
          prompt: typeof parsed.prompt === 'string' ? parsed.prompt : undefined,
          promptTaskRefs: normalizeTaskRefs(parsed.promptTaskRefs),
          owner: typeof parsed.owner === 'string' ? parsed.owner : undefined,
          createdBy: typeof parsed.createdBy === 'string' ? parsed.createdBy : undefined,
          status,
          workIntervals,
          reviewIntervals,
          historyEvents,
          blocks: Array.isArray(parsed.blocks)
            ? (parsed.blocks as unknown[]).filter((id): id is string => typeof id === 'string')
            : undefined,
          blockedBy: Array.isArray(parsed.blockedBy)
            ? (parsed.blockedBy as unknown[]).filter((id): id is string => typeof id === 'string')
            : undefined,
          related: Array.isArray(parsed.related)
            ? (parsed.related as unknown[]).filter((id): id is string => typeof id === 'string')
            : undefined,
          createdAt,
          updatedAt,
          projectPath: typeof parsed.projectPath === 'string' ? parsed.projectPath : undefined,
          comments: Array.isArray(parsed.comments)
            ? (parsed.comments as TaskComment[])
                .filter(
                  (c) =>
                    c &&
                    typeof c === 'object' &&
                    typeof c.id === 'string' &&
                    typeof c.author === 'string' &&
                    typeof c.text === 'string' &&
                    typeof c.createdAt === 'string'
                )
                .map((c) => ({
                  ...c,
                  text: unescapeLiteralNewlines(c.text),
                  type: (['regular', 'review_request', 'review_approved'] as const).includes(c.type)
                    ? c.type
                    : ('regular' as const),
                  taskRefs: normalizeTaskRefs((c as unknown as Record<string, unknown>).taskRefs),
                  attachments: Array.isArray(c.attachments)
                    ? (() => {
                        const filtered = (c.attachments as unknown[])
                          .filter((a): a is TaskAttachmentMeta => {
                            if (!a || typeof a !== 'object') return false;
                            const row = a as Record<string, unknown>;
                            const size = row.size;
                            return (
                              typeof row.id === 'string' &&
                              typeof row.filename === 'string' &&
                              typeof row.mimeType === 'string' &&
                              isValidMimeTypeString(row.mimeType) &&
                              typeof size === 'number' &&
                              Number.isFinite(size) &&
                              size >= 0 &&
                              typeof row.addedAt === 'string'
                            );
                          })
                          .map((a) => ({
                            id: a.id,
                            filename: a.filename,
                            mimeType: String(a.mimeType).trim(),
                            size: a.size,
                            addedAt: a.addedAt,
                            ...('filePath' in a && typeof a.filePath === 'string'
                              ? { filePath: a.filePath }
                              : {}),
                          }));
                        return filtered.length > 0 ? filtered : undefined;
                      })()
                    : undefined,
                }))
            : undefined,
          needsClarification: (['lead', 'user'] as const).includes(
            parsed.needsClarification as 'lead' | 'user'
          )
            ? (parsed.needsClarification as 'lead' | 'user')
            : undefined,
          clarificationRequestedAt:
            typeof parsed.clarificationRequestedAt === 'string' &&
            Number.isFinite(Date.parse(parsed.clarificationRequestedAt))
              ? parsed.clarificationRequestedAt
              : undefined,
          clarificationRequestId:
            typeof parsed.clarificationRequestId === 'string' &&
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
              parsed.clarificationRequestId
            )
              ? parsed.clarificationRequestId
              : undefined,
          deletedAt: undefined, // deleted tasks are filtered out below
          attachments: Array.isArray(parsed.attachments)
            ? (parsed.attachments as unknown[])
                .filter((a): a is TaskAttachmentMeta => {
                  if (!a || typeof a !== 'object') return false;
                  const row = a as Record<string, unknown>;
                  const size = row.size;
                  return (
                    typeof row.id === 'string' &&
                    typeof row.filename === 'string' &&
                    typeof row.mimeType === 'string' &&
                    isValidMimeTypeString(row.mimeType) &&
                    typeof size === 'number' &&
                    Number.isFinite(size) &&
                    size >= 0 &&
                    typeof row.addedAt === 'string'
                  );
                })
                .map((a) => ({
                  id: a.id,
                  filename: a.filename,
                  mimeType: String(a.mimeType).trim(),
                  size: a.size,
                  addedAt: a.addedAt,
                  ...(a.filePath != null && typeof a.filePath === 'string'
                    ? { filePath: a.filePath }
                    : {}),
                }))
            : undefined,
          reviewState: getReviewStateFromTask({
            historyEvents,
            reviewState: parsed.reviewState as TeamTask['reviewState'],
            status,
          }),
          sourceMessageId:
            typeof parsed.sourceMessageId === 'string' && parsed.sourceMessageId.trim()
              ? parsed.sourceMessageId.trim()
              : undefined,
          sourceMessage:
            parsed.sourceMessage &&
            typeof parsed.sourceMessage === 'object' &&
            typeof (parsed.sourceMessage as Record<string, unknown>).text === 'string' &&
            typeof (parsed.sourceMessage as Record<string, unknown>).from === 'string' &&
            typeof (parsed.sourceMessage as Record<string, unknown>).timestamp === 'string'
              ? (parsed.sourceMessage as SourceMessageSnapshot)
              : undefined,
          acceptanceCriteria: normalizeAcceptanceCriteria(parsed.acceptanceCriteria),
        } satisfies Record<keyof TeamTask, unknown>;
        if (task.status === 'deleted') {
          if (canUseProjectionCache) {
            TeamTaskReader.setCachedTaskFile(taskPath, signature, null);
          }
          continue;
        }
        if (options.compactForSnapshot) {
          task = compactTeamTaskForSnapshot(task);
        }
        if (canUseProjectionCache) {
          TeamTaskReader.setCachedTaskFile(taskPath, signature, task);
        }
        tasks.push(task);
      } catch {
        if (canUseProjectionCache) {
          TeamTaskReader.deleteCachedTaskFile(taskPath);
          TeamTaskReader.deleteCachedTeamTasks(teamName);
        }
        canCacheTeamSnapshot = false;
        logger.debug(`Skipping invalid task file: ${taskPath}`);
      }
      processed++;
      if (processed % 50 === 0) {
        await yieldToEventLoop();
      }
    }

    // Sort by display ID first for stable human-facing ordering, then canonical id.
    tasks.sort((a, b) => {
      const aLabel = a.displayId ?? a.id;
      const bLabel = b.displayId ?? b.id;
      const aIsNumeric = /^\d+$/.test(aLabel);
      const bIsNumeric = /^\d+$/.test(bLabel);
      if (aIsNumeric && bIsNumeric) return Number(aLabel) - Number(bLabel);
      if (aIsNumeric) return -1;
      if (bIsNumeric) return 1;
      const byDisplay = aLabel.localeCompare(bLabel, undefined, {
        numeric: true,
        sensitivity: 'base',
      });
      if (byDisplay !== 0) return byDisplay;
      return a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: 'base' });
    });

    if (canUseProjectionCache && canCacheTeamSnapshot) {
      TeamTaskReader.setCachedTeamTasks(teamName, scannedFiles, tasks);
    }

    return tasks;
  }

  async getDeletedTasks(teamName: string): Promise<TeamTask[]> {
    const tasksDir = path.join(getTasksBasePath(), teamName);

    let entries: string[];
    try {
      entries = await fs.promises.readdir(tasksDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw error;
    }

    const tasks: TeamTask[] = [];
    let processed = 0;
    for (const file of entries) {
      if (
        !file.endsWith('.json') ||
        file.startsWith('.') ||
        file === '.lock' ||
        file === '.highwatermark'
      ) {
        continue;
      }

      const taskPath = path.join(tasksDir, file);
      try {
        const fileStat = await fs.promises.stat(taskPath);
        if (!fileStat.isFile() || fileStat.size > MAX_TASK_FILE_BYTES) {
          logger.debug(`Skipping suspicious task file: ${taskPath}`);
          continue;
        }
        const raw = await readFileUtf8WithTimeout(taskPath, 5_000);
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        // Skip internal CLI tracking entries
        const metadata = parsed.metadata as Record<string, unknown> | undefined;
        if (metadata?._internal === true) {
          continue;
        }
        if (parsed.status !== 'deleted') {
          continue;
        }

        const subject = typeof parsed.subject === 'string' ? parsed.subject : '';

        const task: TeamTask = {
          id:
            typeof parsed.id === 'string' || typeof parsed.id === 'number' ? String(parsed.id) : '',
          displayId:
            typeof parsed.displayId === 'string' && parsed.displayId.trim().length > 0
              ? parsed.displayId.trim()
              : deriveTaskDisplayId(
                  typeof parsed.id === 'string' || typeof parsed.id === 'number'
                    ? String(parsed.id)
                    : ''
                ),
          subject,
          description:
            typeof parsed.description === 'string'
              ? unescapeLiteralNewlines(parsed.description)
              : undefined,
          owner: typeof parsed.owner === 'string' ? parsed.owner : undefined,
          status: 'deleted',
          deletedAt: typeof parsed.deletedAt === 'string' ? parsed.deletedAt : undefined,
          createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : undefined,
          reviewState: getReviewStateFromTask({
            reviewState: parsed.reviewState as TeamTask['reviewState'],
            status: 'deleted',
          }),
        };

        tasks.push(task);
      } catch {
        logger.debug(`Skipping invalid task file: ${taskPath}`);
      }
      processed++;
      if (processed % 50 === 0) {
        await yieldToEventLoop();
      }
    }

    return tasks;
  }

  async getAllTasks(): Promise<(TeamTask & { teamName: string })[]> {
    const tasks = await this.getAllTasksProjectionSnapshot();
    return cloneTasks(tasks);
  }

  async getAllTasksProjectionSnapshot(): Promise<readonly (TeamTask & { teamName: string })[]> {
    const startedAt = Date.now();
    const cached = TeamTaskReader.allTasksCache;
    if (cached && cached.expiresAt > Date.now()) {
      const ms = Date.now() - startedAt;
      if (ms >= 1500) {
        logger.warn(`[getAllTasks] cache read slow ms=${ms} tasks=${cached.value.length}`);
      }
      return cached.value;
    }

    if (TeamTaskReader.allTasksInFlight?.generationAtStart === TeamTaskReader.allTasksGeneration) {
      const waitedAt = Date.now();
      const tasks = await TeamTaskReader.allTasksInFlight.promise;
      const ms = Date.now() - startedAt;
      if (ms >= 1500) {
        logger.warn(
          `[getAllTasks] in-flight wait slow ms=${ms} waitMs=${Date.now() - waitedAt} tasks=${tasks.length}`
        );
      }
      return tasks;
    }

    const request = this.readAllTasksUncached();
    const generationAtStart = TeamTaskReader.allTasksGeneration;
    TeamTaskReader.allTasksInFlight = {
      promise: request,
      generationAtStart,
    };
    try {
      const tasks = await request;
      if (TeamTaskReader.allTasksGeneration === generationAtStart) {
        const estimatedBytes = estimateCachedValueBytes(tasks);
        TeamTaskReader.allTasksCache =
          estimatedBytes <= ALL_TASKS_CACHE_MAX_BYTES
            ? {
                value: tasks,
                expiresAt: Date.now() + ALL_TASKS_CACHE_TTL_MS,
                estimatedBytes,
              }
            : null;
      }
      const ms = Date.now() - startedAt;
      if (ms >= 1500) {
        logger.warn(`[getAllTasks] total slow ms=${ms} tasks=${tasks.length}`);
      }
      return tasks;
    } finally {
      if (TeamTaskReader.allTasksInFlight?.promise === request) {
        TeamTaskReader.allTasksInFlight = null;
      }
    }
  }

  private async readAllTasksUncached(): Promise<(TeamTask & { teamName: string })[]> {
    const worker = getTeamFsWorkerClient();
    if (worker.isAvailable()) {
      const startedAt = Date.now();
      try {
        const { tasks, diag } = await worker.getAllTasks({
          maxTaskBytes: MAX_TASK_FILE_BYTES,
        });
        const ms = Date.now() - startedAt;
        const skipReasons =
          diag && typeof diag === 'object' ? (diag as Record<string, unknown>).skipReasons : null;
        if (skipReasons && typeof skipReasons === 'object') {
          const bad =
            Number((skipReasons as Record<string, unknown>).task_parse_failed ?? 0) +
            Number((skipReasons as Record<string, unknown>).task_read_timeout ?? 0);
          if (bad > 0) {
            logger.warn(`[getAllTasks] worker skipped broken task files count=${bad}`);
          }
        }
        if (ms >= 2000) {
          logger.warn(`[getAllTasks] worker slow ms=${ms} diag=${JSON.stringify(diag)}`);
        }
        return tasks;
      } catch (error) {
        logger.warn(
          `[getAllTasks] worker failed: ${error instanceof Error ? error.message : String(error)}`
        );
        // fall back
      }
    }

    const tasksBase = getTasksBasePath();

    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(tasksBase, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw error;
    }

    const result: (TeamTask & { teamName: string })[] = [];
    let dirCount = 0;
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      try {
        const tasks = await this.getTasksProjectionSnapshot(entry.name);
        for (const task of tasks) {
          result.push({ ...task, teamName: entry.name });
        }
      } catch {
        logger.debug(`Skipping tasks dir: ${entry.name}`);
      }
      dirCount++;
      if (dirCount % 2 === 0) {
        // Yield periodically to keep the main process responsive in worst-case directories.
        await yieldToEventLoop();
      }
    }

    return result;
  }
}
