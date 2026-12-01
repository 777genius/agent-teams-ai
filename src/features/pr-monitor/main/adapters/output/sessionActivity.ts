import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import { isParsedRealUserMessage, type ParsedMessage } from '@main/types/messages';
import type { Session as ProjectSession } from '@main/types/domain';
import { parseJsonlStream } from '@main/utils/jsonl';
import { checkMessagesOngoing } from '@main/utils/sessionStateDetection';
import { sanitizeDisplayContent } from '@shared/utils/contentSanitizer';
import { calculateMessageCost, getPricing } from '@shared/utils/pricing';

import {
  collectBranchActivity,
  collectWorktreeActivity,
  type BranchActivityEvent,
} from './branchActivity';

import type { RepositoryBoardSessionActivity } from '@pr-monitor/core';

const MAX_BYTES = 1024 * 1024;
const MAX_SESSIONS = 4;
const MAX_PREVIEW_CHARS = 280;
const MAX_RECENT_MESSAGES = 4;
const MAX_BRANCHES = 20;

type SessionSummary = Omit<RepositoryBoardSessionActivity, 'id' | 'worktreeId' | 'observedAt'>;

const SECRET_PATTERNS: readonly [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gi, '[redacted private key]'],
  [/\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{30,}|dckr_pat_[A-Za-z0-9_-]{20,}|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g, '[redacted]'],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/-]+=*/gi, '$1 [redacted]'],
  [/\b([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API[_-]?KEY|PRIVATE[_-]?KEY|ACCESS[_-]?KEY|CLIENT[_-]?SECRET|AUTHORIZATION)\b\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1[redacted]'],
  [/(https?:\/\/)[^/\s:@]+:[^@\s/]+@/gi, '$1[redacted]@'],
];

export function redactSessionPreview(value: string): string {
  let redacted = value;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    redacted = redacted.replace(pattern, replacement);
  }
  return redacted
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_PREVIEW_CHARS);
}

function isMainThreadMessage(message: ParsedMessage): boolean {
  return !message.isSidechain && !message.isMeta && !message.isSynthetic &&
    !message.isReplay && !message.isCompactSummary;
}

function messageText(message: ParsedMessage): string {
  const raw = typeof message.content === 'string'
    ? message.content
    : message.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n');
  return redactSessionPreview(sanitizeDisplayContent(raw));
}

function safeBranch(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const branch = value.trim();
  return branch.length > 0 && branch.length <= 200 && !/[\u0000-\u001f\u007f]/.test(branch)
    ? branch
    : null;
}

function isWithinWorktree(root: string, cwd: string): boolean {
  if (!path.isAbsolute(cwd)) return false;
  const relative = path.relative(root, path.resolve(cwd));
  return relative === '' ||
    (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function folderFor(root: string, events: readonly BranchActivityEvent[]): string {
  const cwd = [...events].reverse().find((event) =>
    typeof event.cwd === 'string' && isWithinWorktree(root, event.cwd),
  )?.cwd;
  if (!cwd) return path.basename(root);
  const relative = path.relative(root, path.resolve(cwd));
  if (!relative) return path.basename(root);
  return relative
    .split(path.sep)
    .filter((part) => part && part !== '.' && part !== '..')
    .slice(-3)
    .join('/') || path.basename(root);
}

function toolForSessionPath(
  sessionPath: string,
  worktreeRoot: string,
  events: readonly BranchActivityEvent[],
  override?: RepositoryBoardSessionActivity['tool'],
): RepositoryBoardSessionActivity['tool'] {
  if (override) return override;
  const contextPaths = [worktreeRoot, ...events.flatMap((event) => event.cwd ? [event.cwd] : [])];
  if (contextPaths.some((value) => path.normalize(value).toLowerCase().split(path.sep).includes('.bb-plugins')))
    return 'bb';
  const segments = path.normalize(sessionPath).toLowerCase().split(path.sep);
  if (segments.includes('.claude')) return 'claude-code';
  if (segments.includes('opencode')) return 'opencode';
  if (segments.includes('conductor')) return 'conductor';
  return 'local-session';
}

function safeTokenCount(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function pendingToolUseIds(messages: readonly ParsedMessage[]): Set<string> {
  const pending = new Set<string>();
  for (const message of messages) {
    if (message.type === 'assistant') {
      for (const call of message.toolCalls) {
        if (typeof call.id === 'string' && call.id) pending.add(call.id);
      }
    } else if (message.type === 'user') {
      if (isParsedRealUserMessage(message) && message.toolResults.length === 0) pending.clear();
      for (const result of message.toolResults) {
        if (typeof result.toolUseId === 'string') pending.delete(result.toolUseId);
      }
    }
  }
  return pending;
}

function activityEvents(messages: readonly ParsedMessage[]): BranchActivityEvent[] {
  return messages.flatMap((message) => {
    if (!isMainThreadMessage(message)) return [];
    if (message.type === 'user' ? !isParsedRealUserMessage(message)
      : message.type !== 'assistant' || (!message.toolCalls.length && !message.content.length)) return [];
    return [{
      id: message.uuid,
      at: message.timestamp.getTime(),
      ...(typeof message.cwd === 'string' ? { cwd: message.cwd } : {}),
      ...(typeof message.gitBranch === 'string' ? { branch: message.gitBranch } : {}),
    }];
  });
}

/** Build a bounded, redacted summary from the admitted local transcript. */
type SessionMetadata = Pick<ProjectSession, 'id' | 'isOngoing' | 'model' | 'firstMessage' | 'contextConsumption'> &
  Partial<Pick<RepositoryBoardSessionActivity, 'tool' | 'title' | 'folder' | 'branch' | 'state' | 'costUsd' | 'tokens' | 'contextPct'>>;

export function summarizeSessionMessages(
  messages: readonly ParsedMessage[],
  worktreeRoot: string,
  sessionPath: string,
  fallbackBranch: string,
  now: number,
  metadata?: SessionMetadata,
): SessionSummary | null {
  const root = path.resolve(worktreeRoot);
  const mainMessages = messages
    .filter(isMainThreadMessage)
    .filter((message) => typeof message.cwd === 'string' && isWithinWorktree(root, message.cwd))
    .slice()
    .sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
  const events = activityEvents(mainMessages);
  const activity = collectWorktreeActivity(events, root, now);
  if (!activity.length) return null;

  const branches = [...new Set(events.map((event) => safeBranch(event.branch)).filter(
    (branch): branch is string => branch !== null,
  ))].slice(-MAX_BRANCHES);
  const branchActivity = Object.fromEntries(
    branches
      .map((branch) => [branch, collectBranchActivity(events, root, branch, now)] as const)
      .filter(([, intervals]) => intervals.length > 0),
  );

  const displayMessages = mainMessages.flatMap((message) => {
    if (message.type === 'user' && !isParsedRealUserMessage(message)) return [];
    if (message.type !== 'user' && message.type !== 'assistant') return [];
    const text = messageText(message);
    const at = message.timestamp.getTime();
    if (!text || !Number.isFinite(at)) return [];
    return [{
      role: message.type === 'user' ? 'user' as const : 'agent' as const,
      text,
      at: new Date(at).toISOString(),
    }];
  });
  const recent = displayMessages.slice(-MAX_RECENT_MESSAGES);
  const lastAssistant = [...displayMessages].reverse().find((message) => message.role === 'agent') ?? null;
  const firstUser = displayMessages.find((message) => message.role === 'user');
  const lastDisplay = displayMessages.at(-1);
  const assistantMessages = mainMessages.filter((message) => message.type === 'assistant');
  const lastAssistantMessage = assistantMessages.at(-1);
  // ProjectScanner owns the freshness-aware liveness decision; its isOngoing
  // expires after five minutes without a transcript write.
  const ongoing = metadata?.state
    ? metadata.state === 'running'
    : metadata?.isOngoing ?? checkMessagesOngoing(mainMessages);
  const pendingTools = pendingToolUseIds(mainMessages);
  const state: RepositoryBoardSessionActivity['state'] = metadata?.state ?? (ongoing
    ? 'running'
    : lastDisplay?.role === 'user'
      ? 'waiting'
      : lastDisplay?.role === 'agent'
        ? 'idle'
        : 'unknown');
  const activityState: RepositoryBoardSessionActivity['activityState'] = state === 'running'
    ? pendingTools.size > 0 ? 'tool' : 'talking'
    : null;

  const usageMessages = assistantMessages.filter((message) => message.usage);
  let tokenTotal = 0;
  let costTotal = 0;
  let costComplete = usageMessages.length > 0;
  for (const message of usageMessages) {
    const usage = message.usage!;
    const input = safeTokenCount(usage.input_tokens);
    const output = safeTokenCount(usage.output_tokens);
    const cacheRead = safeTokenCount(usage.cache_read_input_tokens);
    const cacheCreation = safeTokenCount(usage.cache_creation_input_tokens);
    tokenTotal += input + output + cacheRead + cacheCreation;
    const pricing = message.model ? getPricing(message.model) : null;
    if (!pricing || !message.model) {
      costComplete = false;
    } else {
      costTotal += calculateMessageCost(message.model, input, output, cacheRead, cacheCreation);
    }
  }
  const costUsd = costComplete && Number.isFinite(costTotal)
    ? Math.round(costTotal * 10_000) / 10_000
    : null;
  const tokens = usageMessages.length > 0 && Number.isSafeInteger(tokenTotal) ? tokenTotal : null;

  const contextMessage = [...usageMessages].reverse().find((message) => message.model);
  const contextPricing = contextMessage?.model ? getPricing(contextMessage.model) : null;
  const maxInputTokens = (contextPricing as unknown as { max_input_tokens?: unknown } | null)?.max_input_tokens;
  const contextUsage = contextMessage?.usage;
  const contextUsed = contextUsage
    ? safeTokenCount(contextUsage.input_tokens) +
      safeTokenCount(contextUsage.cache_read_input_tokens) +
      safeTokenCount(contextUsage.cache_creation_input_tokens)
    : 0;
  const observedContextPct = typeof maxInputTokens === 'number' && Number.isFinite(maxInputTokens) && maxInputTokens > 0
    ? Math.round(Math.min(100, (contextUsed / maxInputTokens) * 100) * 10) / 10
    : null;


  const latestBranch = [...events].reverse()
    .map((event) => safeBranch(event.branch))
    .find((branch): branch is string => branch !== null) ??
    safeBranch(metadata?.branch) ?? safeBranch(fallbackBranch);
  const observedTitle = metadata?.title ?? metadata?.firstMessage ??
    firstUser?.text ?? displayMessages[0]?.text ?? 'Local session';
  const computedCost = costComplete && Number.isFinite(costTotal)
    ? Math.round(costTotal * 10_000) / 10_000
    : null;
  const computedTokens = usageMessages.length > 0 && Number.isSafeInteger(tokenTotal) ? tokenTotal : null;
  const computedContextPct = observedContextPct ??
    (typeof metadata?.contextConsumption === 'number' && Number.isFinite(metadata.contextConsumption) &&
      metadata.contextConsumption > 0 && metadata.contextConsumption <= 1
      ? Math.round(metadata.contextConsumption * 1000) / 10
      : null);

  return {
    tool: toolForSessionPath(sessionPath, root, events, metadata?.tool),
    title: redactSessionPreview(sanitizeDisplayContent(observedTitle)).slice(0, 120),
    folder: metadata?.folder ?? folderFor(root, events),
    branch: latestBranch,
    state,
    model: (typeof lastAssistantMessage?.model === 'string' ? lastAssistantMessage.model : metadata?.model ?? null)?.slice(0, 120) ?? null,
    start: activity[0]![0],
    end: activity[activity.length - 1]![1],
    activity,
    branchActivity,
    lastWords: lastAssistant,
    recent,
    activityState,
    costUsd: metadata?.costUsd !== undefined ? metadata.costUsd : computedCost,
    tokens: metadata?.tokens !== undefined ? metadata.tokens : computedTokens,
    contextPct: metadata?.contextPct !== undefined ? metadata.contextPct : computedContextPct,
  };
}

/** Registered session IDs and storage resolution come from the existing project scanner.
 * Read a bounded, non-symlink regular file. Only redacted, bounded summaries cross this adapter.
 */
export async function observeRegisteredSessions(input: {
  worktree: { id: string; path: string; sessions: readonly string[] };
  branch: string;
  resolveSessionPath: (projectId: string, sessionId: string) => Promise<string | null>;
  sessionMetadata?: readonly SessionMetadata[];
  signal: AbortSignal;
}): Promise<RepositoryBoardSessionActivity[]> {
  const output: RepositoryBoardSessionActivity[] = [];
  const { worktree, signal, branch } = input;
  const root = await realpath(worktree.path);
  const metadataById = new Map((input.sessionMetadata ?? []).map((session) => [session.id, session]));
  const sessionIds = input.sessionMetadata !== undefined
    ? input.sessionMetadata.slice(0, MAX_SESSIONS).map((session) => session.id)
    : [...new Set(worktree.sessions)].slice(0, MAX_SESSIONS);
  for (const sessionId of sessionIds) {
    if (signal.aborted) break;
    if (!/^[a-z0-9_-]{1,128}$/i.test(sessionId)) continue;
    try {
      const resolved = await input.resolveSessionPath(worktree.id, sessionId);
      if (!resolved || !path.isAbsolute(resolved) || path.basename(resolved) !== sessionId + '.jsonl') continue;
      const before = await lstat(resolved);
      if (!before.isFile() || before.isSymbolicLink() || before.size < 1 || before.size > MAX_BYTES) continue;
      const handle = await open(resolved, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK));
      let data: Buffer;
      try {
        const opened = await handle.stat();
        if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size > MAX_BYTES) continue;
        data = Buffer.alloc(opened.size);
        let offset = 0;
        while (offset < data.length) {
          signal.throwIfAborted();
          const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
          if (!bytesRead) break;
          offset += bytesRead;
        }
        const after = await handle.stat();
        if (after.size !== opened.size || after.mtimeMs !== opened.mtimeMs || offset !== opened.size) continue;
        data = data.subarray(0, offset);
      } finally { await handle.close(); }
      signal.throwIfAborted();
      const { messages } = await parseJsonlStream(Readable.from([data]));
      signal.throwIfAborted();
      const now = Date.now();
      const summary = summarizeSessionMessages(messages, root, resolved, branch, now, metadataById.get(sessionId));
      if (summary) output.push({
        id: createHash('sha256').update(JSON.stringify([worktree.id, sessionId])).digest('hex'),
        worktreeId: worktree.id,
        ...summary,
        observedAt: new Date(now).toISOString(),
      });
    } catch {
      // Source missing, malformed or retired is unknown; never emit private transcript errors.
    }
  }
  return signal.aborted ? [] : output;
}
