import { createHash } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { type BranchActivityEvent, collectWorktreeActivity } from './branchActivity';
import {
  emptySessionObservation,
  MAX_SESSIONS,
  redactSessionPreview,
  safeBranch,
} from './sessionSourceShared';

import type {
  LocalSessionCoverage,
  LocalSessionObservation,
  SessionMetadata,
} from './sessionSourceShared';
import type { RepositoryBoardSessionActivity } from '@pr-monitor/core';

const OPEN_CODE_MAX_MESSAGES = 3_000;

const SQLITE_MAX_BYTES = 64 * 1024 * 1024;
const OPEN_CODE_LOOKBACK_MS = 30.5 * 60 * 60 * 1_000;
const OPEN_CODE_RUNNING_MS = 2 * 60 * 1_000;

function tableColumns(
  database: DatabaseSync,
  table: 'sessions' | 'workspaces' | 'session_v2' | 'message' | 'workspace_pull_requests'
): Set<string> {
  return new Set(
    (database.prepare('PRAGMA table_info(' + table + ')').all() as Array<{ name?: unknown }>).map(
      (row) => (typeof row.name === 'string' ? row.name : '')
    )
  );
}

function hasColumns(actual: ReadonlySet<string>, required: readonly string[]): boolean {
  return required.every((column) => actual.has(column));
}

function optionalNonNegativeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function openCodeModel(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === 'object' && 'id' in parsed && typeof parsed.id === 'string')
      return parsed.id.slice(0, 120);
  } catch {
    return null;
  }
  return null;
}

/** Conductor is optional and read-only. It enriches only a registered Claude session
 * whose workspace directory and branch match the admitted worktree exactly.
 */
export async function readConductorSessionMetadata(
  sessionIds: readonly string[],
  worktreeRoot: string,
  branch: string,
  registered: ReadonlyMap<string, SessionMetadata>,
  options: { databasePath?: string; platform?: NodeJS.Platform } = {}
): Promise<Map<string, Partial<SessionMetadata>>> {
  const result = new Map<string, Partial<SessionMetadata>>();
  if ((options.platform ?? process.platform) !== 'darwin' || sessionIds.length === 0) return result;
  const databasePath =
    options.databasePath ??
    path.join(os.homedir(), 'Library', 'Application Support', 'com.conductor.app', 'conductor.db');
  let database: DatabaseSync | undefined;
  try {
    const before = await lstat(databasePath);
    if (
      !before.isFile() ||
      before.isSymbolicLink() ||
      before.size <= 0 ||
      before.size > SQLITE_MAX_BYTES
    )
      return result;
    const parent = await realpath(path.dirname(databasePath));
    const resolved = await realpath(databasePath);
    if (resolved !== path.join(parent, path.basename(databasePath))) return result;
    database = new DatabaseSync(resolved, { readOnly: true });
    const sessions = tableColumns(database, 'sessions');
    const workspaces = tableColumns(database, 'workspaces');
    if (
      !hasColumns(sessions, [
        'id',
        'title',
        'claude_session_id',
        'status',
        'model',
        'estimated_cost_usd',
        'total_tokens',
        'context_used_percent',
        'workspace_id',
      ]) ||
      !hasColumns(workspaces, ['id', 'directory_name', 'branch'])
    )
      return result;

    const ids = [...new Set(sessionIds)].slice(0, MAX_SESSIONS);
    const placeholders = ids.map(() => '?').join(',');
    const rows = database
      .prepare(
        'SELECT s.claude_session_id AS claude_session_id, s.title AS title, s.status AS status, ' +
          's.model AS model, s.estimated_cost_usd AS cost_usd, s.total_tokens AS total_tokens, ' +
          's.context_used_percent AS context_pct, w.id AS workspace_id, ' +
          'w.directory_name AS directory_name, w.branch AS branch ' +
          'FROM sessions s JOIN workspaces w ON w.id = s.workspace_id ' +
          'WHERE s.claude_session_id IN (' +
          placeholders +
          ') LIMIT ?'
      )
      .all(...ids, MAX_SESSIONS * 20) as Array<Record<string, unknown>>;
    const linksByWorkspace = new Map<string, number[]>();
    const linkColumns = tableColumns(database, 'workspace_pull_requests');
    const workspaceIds = [
      ...new Set(
        rows.flatMap((row) => (typeof row.workspace_id === 'string' ? [row.workspace_id] : []))
      ),
    ].slice(0, MAX_SESSIONS);
    if (
      hasColumns(linkColumns, ['workspace_id', 'number', 'unlinked_at']) &&
      workspaceIds.length > 0
    ) {
      const placeholders = workspaceIds.map(() => '?').join(',');
      const links = database
        .prepare(
          'SELECT workspace_id, number FROM workspace_pull_requests ' +
            'WHERE unlinked_at IS NULL AND workspace_id IN (' +
            placeholders +
            ') LIMIT ?'
        )
        .all(...workspaceIds, MAX_SESSIONS * 20) as Array<Record<string, unknown>>;
      for (const link of links) {
        const workspaceId = typeof link.workspace_id === 'string' ? link.workspace_id : '';
        const number = optionalNonNegativeNumber(link.number);
        if (
          !workspaceIds.includes(workspaceId) ||
          number === null ||
          !Number.isSafeInteger(number) ||
          number < 1
        )
          continue;
        const values = linksByWorkspace.get(workspaceId) ?? [];
        if (values.length < 20 && !values.includes(number)) values.push(number);
        linksByWorkspace.set(workspaceId, values);
      }
    }
    const grouped = new Map<string, Array<Record<string, unknown>>>();
    for (const row of rows) {
      const id = typeof row.claude_session_id === 'string' ? row.claude_session_id : '';
      const directoryName =
        typeof row.directory_name === 'string'
          ? path.basename(row.directory_name.replaceAll('\\', '/'))
          : '';
      if (
        !ids.includes(id) ||
        row.branch !== branch ||
        directoryName !== path.basename(worktreeRoot)
      )
        continue;
      const values = grouped.get(id) ?? [];
      values.push(row);
      grouped.set(id, values);
    }
    for (const [id, matches] of grouped) {
      if (matches.length !== 1) continue;
      const row = matches[0]!;
      const base = registered.get(id);
      const status = typeof row.status === 'string' ? row.status.toLowerCase() : '';
      const state: RepositoryBoardSessionActivity['state'] =
        status === 'working'
          ? base?.isOngoing === true
            ? 'running'
            : 'unknown'
          : status === 'needs_user' || status === 'waiting_for_user'
            ? 'waiting'
            : status === 'idle' || status === 'completed' || status === 'stopped'
              ? 'idle'
              : 'unknown';
      const title = typeof row.title === 'string' ? redactSessionPreview(row.title) : undefined;
      const model =
        typeof row.model === 'string' && row.model.trim()
          ? row.model.trim().slice(0, 120)
          : undefined;
      const folderName =
        typeof row.directory_name === 'string' && row.directory_name.trim()
          ? path
              .basename(row.directory_name.replaceAll('\\', '/'))
              .replace(/[\\u0000-\\u001f\\u007f]/g, '')
              .slice(0, 120)
          : '';
      const folder = folderName || path.basename(worktreeRoot);
      const costUsd = optionalNonNegativeNumber(row.cost_usd);
      const tokens = optionalNonNegativeNumber(row.total_tokens);
      const contextPct = optionalNonNegativeNumber(row.context_pct);
      result.set(id, {
        tool: 'conductor',
        ...(title ? { title } : {}),
        ...(folder ? { folder } : {}),
        branch,
        state,
        ...(model ? { model } : {}),
        costUsd,
        tokens: tokens !== null && Number.isSafeInteger(tokens) ? tokens : null,
        contextPct: contextPct !== null && contextPct <= 100 ? contextPct : null,
        linkedPullRequestNumbers:
          linksByWorkspace.get(typeof row.workspace_id === 'string' ? row.workspace_id : '') ?? [],
      });
    }
  } catch {
    // Missing, locked, unsupported or upgraded Conductor databases are unavailable, not empty evidence.
  } finally {
    database?.close();
  }
  return result;
}

/** Read-only OpenCode session summaries, strictly scoped to the exact registered worktree path. */
interface SqliteSidecarSnapshot {
  readonly valid: boolean;
  readonly stat: Awaited<ReturnType<typeof lstat>> | null;
}

async function sqliteSidecarSnapshot(file: string): Promise<SqliteSidecarSnapshot> {
  try {
    const info = await lstat(file);
    return {
      valid: info.isFile() && !info.isSymbolicLink() && info.size <= SQLITE_MAX_BYTES,
      stat: info,
    };
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? { valid: true, stat: null }
      : { valid: false, stat: null };
  }
}

function sameSqliteSnapshot(
  before: Awaited<ReturnType<typeof lstat>> | null,
  after: Awaited<ReturnType<typeof lstat>> | null
): boolean {
  if (before === null || after === null) return before === after;
  return (
    before.dev === after.dev &&
    before.ino === after.ino &&
    before.size === after.size &&
    before.mtimeMs === after.mtimeMs
  );
}

/** Read-only OpenCode session summaries, strictly scoped to the exact registered worktree path. */
export async function observeOpenCodeSessions(input: {
  worktree: { id: string; path: string };
  branch: string;
  signal: AbortSignal;
  dataHome?: string;
  now?: () => number;
}): Promise<LocalSessionObservation> {
  if (input.signal.aborted) return emptySessionObservation('unavailable');
  const xdgHome = process.env.XDG_DATA_HOME?.trim();
  const appDataHome = process.env.APPDATA?.trim();
  const defaultDataHome =
    process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support')
      : process.platform === 'win32'
        ? appDataHome && path.isAbsolute(appDataHome)
          ? appDataHome
          : path.join(os.homedir(), 'AppData', 'Roaming')
        : path.join(os.homedir(), '.local', 'share');
  const configuredHome =
    input.dataHome ?? (xdgHome && path.isAbsolute(xdgHome) ? xdgHome : defaultDataHome);
  if (!path.isAbsolute(configuredHome)) return emptySessionObservation('unavailable');
  const databasePath = path.join(configuredHome, 'opencode', 'opencode.db');
  let database: DatabaseSync | undefined;
  let databasePresent = false;
  try {
    const root = await realpath(input.worktree.path);
    const dataHome = await realpath(configuredHome);
    let before: Awaited<ReturnType<typeof lstat>>;
    try {
      before = await lstat(databasePath);
      databasePresent = true;
    } catch (error) {
      return emptySessionObservation(
        (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'unavailable' : 'partial'
      );
    }
    if (
      !before.isFile() ||
      before.isSymbolicLink() ||
      before.size <= 0 ||
      before.size > SQLITE_MAX_BYTES
    )
      return emptySessionObservation('partial');
    const resolved = await realpath(databasePath);
    if (resolved !== path.join(dataHome, 'opencode', 'opencode.db'))
      return emptySessionObservation('partial');
    const walBefore = await sqliteSidecarSnapshot(resolved + '-wal');
    const shmBefore = await sqliteSidecarSnapshot(resolved + '-shm');
    if (!walBefore.valid || !shmBefore.valid) return emptySessionObservation('partial');

    database = new DatabaseSync(resolved, { readOnly: true });
    const columns = tableColumns(database, 'session_v2');
    if (
      !hasColumns(columns, [
        'id',
        'title',
        'directory',
        'model',
        'time_created',
        'time_updated',
        'time_busy',
        'cost',
        'tokens_input',
        'tokens_output',
        'parent_id',
        'time_archived',
      ])
    )
      return emptySessionObservation('partial');

    const now = input.now?.() ?? Date.now();
    if (!Number.isFinite(now)) return emptySessionObservation('partial');
    let coverage: LocalSessionCoverage = 'complete';
    const rows = database
      .prepare(
        'SELECT id, title, directory, model, time_created, time_updated, time_busy, cost, tokens_input, tokens_output ' +
          'FROM session_v2 WHERE directory = ? AND time_updated >= ? AND parent_id IS NULL AND tokens_input > 0 ' +
          'AND time_archived IS NULL ORDER BY time_updated DESC LIMIT ?'
      )
      .all(root, now - OPEN_CODE_LOOKBACK_MS, MAX_SESSIONS + 1) as Array<Record<string, unknown>>;
    if (rows.length > MAX_SESSIONS) coverage = 'partial';
    const selectedRows = rows.slice(0, MAX_SESSIONS);
    const messageEvents = new Map<string, BranchActivityEvent[]>();
    const messageColumns = tableColumns(database, 'message');
    if (hasColumns(messageColumns, ['id', 'session_id', 'time_created'])) {
      const readMessages = database.prepare(
        'SELECT id, time_created FROM message WHERE session_id = ? AND time_created >= ? ' +
          'ORDER BY time_created DESC LIMIT ?'
      );
      for (const row of selectedRows) {
        const sessionId = typeof row.id === 'string' ? row.id : '';
        if (!sessionId) {
          coverage = 'partial';
          continue;
        }
        const messages = readMessages.all(
          sessionId,
          now - OPEN_CODE_LOOKBACK_MS,
          OPEN_CODE_MAX_MESSAGES + 1
        ) as Array<Record<string, unknown>>;
        if (messages.length > OPEN_CODE_MAX_MESSAGES) coverage = 'partial';
        const events = messages
          .slice(0, OPEN_CODE_MAX_MESSAGES)
          .flatMap((message): BranchActivityEvent[] => {
            const at = typeof message.time_created === 'number' ? message.time_created : NaN;
            if (!Number.isFinite(at) || at > now || at < now - OPEN_CODE_LOOKBACK_MS) {
              coverage = 'partial';
              return [];
            }
            return [
              {
                id: typeof message.id === 'string' ? message.id : String(at),
                at,
                cwd: root,
              },
            ];
          })
          .reverse();
        messageEvents.set(sessionId, events);
      }
    } else {
      // A migrated or locked message table is not proof of an empty activity history.
      coverage = 'partial';
    }

    const sessions: RepositoryBoardSessionActivity[] = [];
    const branch = safeBranch(input.branch);
    for (const row of selectedRows) {
      const sessionId = typeof row.id === 'string' ? row.id : '';
      if (!/^ses_[A-Za-z0-9_-]{1,128}$/.test(sessionId)) {
        coverage = 'partial';
        continue;
      }
      const created = typeof row.time_created === 'number' ? row.time_created : NaN;
      const updated = typeof row.time_updated === 'number' ? row.time_updated : NaN;
      if (
        !Number.isFinite(created) ||
        !Number.isFinite(updated) ||
        updated < created ||
        updated > now
      ) {
        coverage = 'partial';
        continue;
      }
      const fallbackStart = new Date(created).toISOString();
      const fallbackEnd = new Date(updated).toISOString();
      const events = messageEvents.get(sessionId) ?? [];
      const observedActivity = collectWorktreeActivity(events, root, now);
      const activity: Array<readonly [string, string]> = observedActivity.length
        ? observedActivity
        : [[fallbackStart, fallbackEnd]];
      const busy = Boolean(row.time_busy);
      const state: RepositoryBoardSessionActivity['state'] = busy
        ? now - updated <= OPEN_CODE_RUNNING_MS
          ? 'running'
          : 'unknown'
        : 'idle';
      const inputTokens = optionalNonNegativeNumber(row.tokens_input);
      const outputTokens = optionalNonNegativeNumber(row.tokens_output);
      const tokenTotal =
        inputTokens === null || outputTokens === null ? null : inputTokens + outputTokens;
      const costUsd = optionalNonNegativeNumber(row.cost);
      const title =
        typeof row.title === 'string' ? redactSessionPreview(row.title) : 'OpenCode session';
      sessions.push({
        id: createHash('sha256')
          .update(JSON.stringify([input.worktree.id, 'opencode', sessionId]))
          .digest('hex'),
        worktreeId: input.worktree.id,
        tool: 'opencode',
        title: title || 'OpenCode session',
        folder: path.basename(root),
        branch,
        state,
        model: openCodeModel(row.model),
        start: activity[0]![0],
        end: activity[activity.length - 1]![1],
        activity,
        // OpenCode's session_v2/message schema does not provide a verified per-message branch.
        branchActivity: {},
        events: [],
        commands: [],
        lastWords: null,
        recent: [],
        activityState: null,
        costUsd,
        tokens: tokenTotal !== null && Number.isSafeInteger(tokenTotal) ? tokenTotal : null,
        contextPct: null,
        observedAt: new Date(now).toISOString(),
      });
    }

    database.close();
    database = undefined;
    if (input.signal.aborted) return emptySessionObservation('unavailable');
    const after = await lstat(databasePath).catch(() => null);
    const walAfter = await sqliteSidecarSnapshot(resolved + '-wal');
    const shmAfter = await sqliteSidecarSnapshot(resolved + '-shm');
    if (
      !after ||
      !sameSqliteSnapshot(before, after) ||
      !walAfter.valid ||
      !shmAfter.valid ||
      !sameSqliteSnapshot(walBefore.stat, walAfter.stat)
    )
      return emptySessionObservation('partial');
    return { sessions, coverage };
  } catch {
    return emptySessionObservation(databasePresent ? 'partial' : 'unavailable');
  } finally {
    database?.close();
  }
}
