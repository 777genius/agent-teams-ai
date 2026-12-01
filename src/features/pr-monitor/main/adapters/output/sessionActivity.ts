import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import { isTextContent } from '@main/types';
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
const MAX_PREVIEW_CHARS = 700;
const MAX_RECENT_MESSAGES = 12;
const MAX_BRANCHES = 20;
const OPEN_CODE_MAX_MESSAGES = 3_000;

export type LocalSessionCoverage = 'complete' | 'partial' | 'unavailable';
export interface LocalSessionObservation {
  readonly sessions: RepositoryBoardSessionActivity[];
  readonly coverage: LocalSessionCoverage;
}

const emptySessionObservation = (coverage: LocalSessionCoverage): LocalSessionObservation => ({
  sessions: [],
  coverage,
});

type SessionSummary = Omit<RepositoryBoardSessionActivity, 'id' | 'worktreeId' | 'observedAt'>;

const SECRET_PATTERNS: readonly [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gi, '[redacted private key]'],
  [/\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{30,}|dckr_pat_[A-Za-z0-9_-]{20,}|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g, '[redacted]'],
  [/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/-]+=*/gi, '[redacted authorization]'],
  [/\b([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API[_-]?KEY|PRIVATE[_-]?KEY|ACCESS[_-]?KEY|CLIENT[_-]?SECRET|AUTHORIZATION)\b\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1[redacted]'],
  [/(https?:\/\/)[^/\s:@]+:[^@\s/]+@/gi, '$1[redacted]@'],
];

export function redactSessionPreview(value: string): string {
  let redacted = value;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    redacted = redacted.replace(pattern, replacement);
  }
  return sanitizeDisplayContent(redacted)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_PREVIEW_CHARS);
}

function safeBranch(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const branch = value.trim();
  if (!branch || branch.length > 200 ||
      /[\s~^:?*\[\]\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(branch) ||
      branch.startsWith("/") || branch.endsWith("/") || branch.includes("//") ||
      branch.includes("..") || branch.includes("@{") || branch.endsWith(".") ||
      branch.split("/").some((part) => !part || part.startsWith(".") || part.endsWith(".lock")))
    return null;
  return branch;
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

function isMainThreadMessage(message: ParsedMessage): boolean {
  return !message.isSidechain && !message.agentId;
}

function isWithinWorktree(root: string, cwd: string): boolean {
  if (!path.isAbsolute(cwd)) return false;
  const relative = path.relative(root, path.resolve(cwd));
  return relative === '' ||
    (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function messageText(message: ParsedMessage): string {
  if (typeof message.content === 'string') return message.content.trim();
  return message.content.filter(isTextContent).map((block) => block.text).join('\n').trim();
}

function folderFor(root: string, events: readonly BranchActivityEvent[]): string {
  const cwd = [...events].reverse().map((event) => event.cwd)
    .find((value): value is string => typeof value === 'string' && isWithinWorktree(root, value));
  const relative = cwd ? path.relative(root, path.resolve(cwd)) : '';
  const parts = relative.split(path.sep).filter((part) => part && part !== '.' && part !== '..').slice(-3);
  const folder = parts.join('/')
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '')
    .slice(0, 120);
  return folder || path.basename(root).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 120) || 'Worktree';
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
    const assistantActivity = message.type === 'assistant' &&
      (message.toolCalls.length > 0 || message.content.length > 0);
    const userActivity = message.type === 'user' &&
      (isParsedRealUserMessage(message) || message.toolResults.length > 0);
    if (!assistantActivity && !userActivity) return [];
    const branch = safeBranch(message.gitBranch);
    return [{
      id: message.uuid,
      at: message.timestamp.getTime(),
      ...(typeof message.cwd === 'string' ? { cwd: message.cwd } : {}),
      ...(branch ? { branch } : {}),
    }];
  });
}

/** Build a bounded, redacted summary from the admitted local transcript. */

type SessionMetadata = Pick<ProjectSession, 'id' | 'isOngoing' | 'model' | 'firstMessage' | 'contextConsumption'> &
  Partial<Pick<RepositoryBoardSessionActivity,
    'tool' | 'title' | 'folder' | 'branch' | 'state' | 'costUsd' | 'tokens' | 'contextPct' | 'linkedPullRequestNumbers'
  >>;

const MAX_LOCAL_EVENTS = 100;
const MAX_PENDING_COMMANDS = 10;
const SESSION_LOOKBACK_MS = 30.5 * 60 * 60 * 1_000;
const PENDING_COMMAND_TTL_MS = 10 * 60 * 1_000;

interface ClassifiedCommand {
  readonly kind: 'commit' | 'push' | 'gate';
  readonly label: string;
}

interface PendingCommand extends ClassifiedCommand {
  readonly at: number;
  readonly branch: string | null;
}

interface PendingBranch {
  readonly branch: string;
  readonly at: number;
  readonly cwd: string;
}

/** Tokenize only enough shell syntax to identify known branch-changing commands. */
function shellTokens(value: string): string[] {
  const tokens: string[] = [];
  let token = '';
  let quote: "'" | '"' | null = null;
  let escaped = false;
  for (const character of value) {
    if (escaped) {
      token += character;
      escaped = false;
    } else if (character === '\\' && quote !== "'") {
      escaped = true;
    } else if (quote) {
      if (character === quote) quote = null;
      else token += character;
    } else if (character === "'" || character === '"') {
      quote = character;
    } else if (/\s/.test(character)) {
      if (token) tokens.push(token);
      token = '';
    } else {
      token += character;
    }
  }
  if (escaped) token += '\\';
  if (token) tokens.push(token);
  return tokens;
}

function gitSubcommandIndex(tokens: readonly string[], gitIndex: number): number {
  let cursor = gitIndex + 1;
  while (cursor < tokens.length) {
    const token = tokens[cursor]!;
    if (token === '-C' || token === '-c' || token === '--git-dir' || token === '--work-tree') {
      cursor += 2;
      continue;
    }
    if (token.startsWith('-')) {
      cursor++;
      continue;
    }
    return cursor;
  }
  return -1;
}

function branchFromCommand(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const tokens = shellTokens(value.slice(0, 2_048));
  const branchAt = (index: number): string | null => {
    const value = tokens[index];
    if (!value) return null;
    const ref = value.startsWith('refs/heads/') ? value.slice('refs/heads/'.length) : value;
    return safeBranch(ref.includes(':') ? ref.slice(ref.lastIndexOf(':') + 1) : ref);
  };
  for (let index = 0; index < tokens.length; index++) {
    if (tokens[index] === 'git') {
      const commandIndex = gitSubcommandIndex(tokens, index);
      const command = tokens[commandIndex];
      if (command === 'checkout' || command === 'switch') {
        const flags = command === 'checkout' ? ['-b', '-B'] : ['-c', '-C'];
        const flag = tokens.slice(commandIndex + 1, commandIndex + 7)
          .findIndex((token) => flags.includes(token!));
        if (flag >= 0) return branchAt(commandIndex + 2 + flag);
      }
      if (command === 'worktree' && tokens[commandIndex + 1] === 'add') {
        const args = tokens.slice(commandIndex + 2);
        const flag = args.findIndex((token) => token === '-b' || token === '-B');
        if (flag >= 0) return branchAt(commandIndex + 3 + flag);
        const positional = args.filter((token) => !token.startsWith('-'));
        if (positional.length >= 2)
          return branchAt(commandIndex + 2 + args.lastIndexOf(positional.at(-1)!));
      }
      if (command === 'push') {
        const target = tokens.slice(commandIndex + 1)
          .find((token) => /^HEAD:(?:refs\/heads\/)?[^\s]+$/.test(token));
        if (target) return branchAt(tokens.indexOf(target, commandIndex + 1));
      }
    }
    if (tokens[index] === 'gh' && tokens[index + 1] === 'pr' && tokens[index + 2] === 'create') {
      const args = tokens.slice(index + 3);
      const flag = args.findIndex((token) => token === '--head' || token.startsWith('--head='));
      if (flag >= 0) {
        const value = args[flag] === '--head' ? args[flag + 1] : args[flag]?.slice('--head='.length);
        const branch = typeof value === 'string' && value.includes(':')
          ? value.slice(value.lastIndexOf(':') + 1)
          : value;
        return safeBranch(branch);
      }
    }
  }
  return null;
}
function classifyLocalCommand(value: unknown): ClassifiedCommand | null {
  if (typeof value !== 'string') return null;
  const command = value.trim().slice(0, 2_048);
  if (!command) return null;
  if (/\bgit\s+(?:-[^\s]+\s+)*commit\b/i.test(command)) return { kind: 'commit', label: 'git commit' };
  if (/\bgit\s+(?:-[^\s]+\s+)*push\b/i.test(command)) return { kind: 'push', label: 'git push' };
  if (
    /^\s*(?:env\s+)?(?:pnpm|npm|yarn|bun|mise|just|cargo|go|pytest|vitest|jest|npx|corepack)\b/i.test(command) &&
    /\b(?:test|tests|lint|typecheck|type-check|check|build|ci|pre-commit|mutation)\b/i.test(command)
  ) {
    return {
      kind: 'gate',
      label: /\b(?:test|tests|pytest|vitest|jest|cargo\s+test|go\s+test|mutation)\b/i.test(command)
        ? 'tests'
        : 'quality check',
    };
  }
  return null;
}

/** Extract safe labels and branch identities from paired tool calls/results; raw commands and output never cross IPC. */
function localCommandEvidence(
  messages: readonly ParsedMessage[],
  now: number,
  ongoing: boolean,
): {
  events: NonNullable<RepositoryBoardSessionActivity['events']>;
  commands: NonNullable<RepositoryBoardSessionActivity['commands']>;
  branchEvents: BranchActivityEvent[];
} {
  const lower = now - SESSION_LOOKBACK_MS;
  const pending = new Map<string, PendingCommand>();
  const pendingBranches = new Map<string, PendingBranch>();
  const events: NonNullable<RepositoryBoardSessionActivity['events']>[number][] = [];
  const branchEvents: BranchActivityEvent[] = [];
  for (const message of messages) {
    const at = message.timestamp.getTime();
    if (!Number.isFinite(at) || at < lower || at > now) continue;
    if (message.type === 'assistant') {
      for (const call of message.toolCalls) {
        if (!/^(?:bash|shell|terminal|run_command)$/i.test(call.name) || !call.id) continue;
        const rawCommand = call.input.command ?? call.input.cmd;
        const createdBranch = branchFromCommand(rawCommand);
        if (createdBranch && typeof message.cwd === 'string' && path.isAbsolute(message.cwd)) {
          pendingBranches.set(call.id, { branch: createdBranch, at, cwd: message.cwd });
        }
        const classified = classifyLocalCommand(rawCommand);
        if (classified) pending.set(call.id, { ...classified, at, branch: safeBranch(message.gitBranch) });
      }
    } else if (message.type === 'user') {
      for (const result of message.toolResults) {
        const branch = pendingBranches.get(result.toolUseId);
        if (branch) {
          pendingBranches.delete(result.toolUseId);
          if (!result.isError) branchEvents.push({
            id: 'branch:' + result.toolUseId,
            at: branch.at,
            branch: branch.branch,
            cwd: branch.cwd,
          });
        }
        const call = pending.get(result.toolUseId);
        if (!call) continue;
        pending.delete(result.toolUseId);
        const duration = at - call.at;
        if (duration < 0 || duration > SESSION_LOOKBACK_MS || !call.branch) continue;
        events.push({
          kind: call.kind,
          branch: call.branch,
          at: new Date(call.at).toISOString(),
          label: call.label,
          ok: !result.isError,
          durationMs: Math.min(duration, SESSION_LOOKBACK_MS),
        });
      }
    }
  }
  const commands = ongoing
    ? [...pending.values()]
        .filter((command) => command.branch !== null && now - command.at <= PENDING_COMMAND_TTL_MS)
        .slice(-MAX_PENDING_COMMANDS)
        .map((command) => ({
          command: command.label,
          branch: command.branch,
          startedAt: new Date(command.at).toISOString(),
        }))
    : [];
  return {
    events: events.sort((a, b) => a.at.localeCompare(b.at)).slice(-MAX_LOCAL_EVENTS),
    commands,
    branchEvents: branchEvents.sort((a, b) => a.at - b.at).slice(-MAX_LOCAL_EVENTS),
  };
}

export function summarizeSessionMessages(
  messages: readonly ParsedMessage[],
  worktreeRoot: string,
  sessionPath: string,
  fallbackBranch: string,
  now: number,
  metadata?: SessionMetadata,
): SessionSummary | null {
  const root = path.resolve(worktreeRoot);
  const scopedMessages = messages
    .filter((message) => typeof message.cwd === 'string' && isWithinWorktree(root, message.cwd))
    .slice()
    .sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
  const mainMessages = scopedMessages.filter(isMainThreadMessage);
  const transcriptEvents = activityEvents(scopedMessages);
  const initialActivity = collectWorktreeActivity(transcriptEvents, root, now);
  if (!initialActivity.length) return null;

  const displayMessages = mainMessages.flatMap((message) => {
    if (message.type === 'user' && !isParsedRealUserMessage(message)) return [];
    if (message.type !== 'user' && message.type !== 'assistant') return [];
    const text = redactSessionPreview(messageText(message));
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
  const assistantMessages = scopedMessages.filter((message) => message.type === 'assistant');
  const mainAssistantMessages = mainMessages.filter((message) => message.type === 'assistant');
  const lastAssistantMessage = mainAssistantMessages.at(-1);
  // ProjectScanner owns the freshness-aware liveness decision; its isOngoing
  // expires after five minutes without a transcript write.
  const ongoing = metadata?.state
    ? metadata.state === 'running'
    : metadata?.isOngoing ?? checkMessagesOngoing(scopedMessages);
  const pendingTools = pendingToolUseIds(scopedMessages);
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
  const localEvidence = localCommandEvidence(scopedMessages, now, state === 'running');
  const events = [...transcriptEvents, ...localEvidence.branchEvents]
    .sort((a, b) => a.at - b.at);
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
    events: localEvidence.events,
    commands: localEvidence.commands,
    costUsd: metadata?.costUsd != null ? metadata.costUsd : computedCost,
    tokens: metadata?.tokens != null ? metadata.tokens : computedTokens,
    contextPct: metadata?.contextPct != null ? metadata.contextPct : computedContextPct,
    ...(metadata?.linkedPullRequestNumbers
      ? { linkedPullRequestNumbers: [...new Set(metadata.linkedPullRequestNumbers)]
          .filter((number) => Number.isSafeInteger(number) && number > 0)
          .slice(0, 20) }
      : {}),
  };
}

/** Registered session IDs and storage resolution come from the existing project scanner.
 * Read a bounded, non-symlink regular file. Only redacted, bounded summaries cross this adapter.
 */

const SQLITE_MAX_BYTES = 64 * 1024 * 1024;
const OPEN_CODE_LOOKBACK_MS = 30.5 * 60 * 60 * 1_000;
const OPEN_CODE_RUNNING_MS = 2 * 60 * 1_000;

function tableColumns(
  database: DatabaseSync,
  table: 'sessions' | 'workspaces' | 'session_v2' | 'message' | 'workspace_pull_requests',
): Set<string> {
  return new Set(
    (database.prepare('PRAGMA table_info(' + table + ')').all() as Array<{ name?: unknown }>)
      .map((row) => typeof row.name === 'string' ? row.name : ''),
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
  options: { databasePath?: string; platform?: NodeJS.Platform } = {},
): Promise<Map<string, Partial<SessionMetadata>>> {
  const result = new Map<string, Partial<SessionMetadata>>();
  if ((options.platform ?? process.platform) !== 'darwin' || sessionIds.length === 0) return result;
  const databasePath = options.databasePath ??
    path.join(os.homedir(), 'Library', 'Application Support', 'com.conductor.app', 'conductor.db');
  let database: DatabaseSync | undefined;
  try {
    const before = await lstat(databasePath);
    if (!before.isFile() || before.isSymbolicLink() || before.size <= 0 || before.size > SQLITE_MAX_BYTES) return result;
    const parent = await realpath(path.dirname(databasePath));
    const resolved = await realpath(databasePath);
    if (resolved !== path.join(parent, path.basename(databasePath))) return result;
    database = new DatabaseSync(resolved, { readOnly: true });
    const sessions = tableColumns(database, 'sessions');
    const workspaces = tableColumns(database, 'workspaces');
    if (!hasColumns(sessions, [
      'id', 'title', 'claude_session_id', 'status', 'model', 'estimated_cost_usd',
      'total_tokens', 'context_used_percent', 'workspace_id',
    ]) || !hasColumns(workspaces, ['id', 'directory_name', 'branch'])) return result;

    const ids = [...new Set(sessionIds)].slice(0, MAX_SESSIONS);
    const placeholders = ids.map(() => '?').join(',');
    const rows = database.prepare(
      'SELECT s.claude_session_id AS claude_session_id, s.title AS title, s.status AS status, ' +
      's.model AS model, s.estimated_cost_usd AS cost_usd, s.total_tokens AS total_tokens, ' +
      's.context_used_percent AS context_pct, w.id AS workspace_id, ' +
      'w.directory_name AS directory_name, w.branch AS branch ' +
      'FROM sessions s JOIN workspaces w ON w.id = s.workspace_id ' +
      'WHERE s.claude_session_id IN (' + placeholders + ') LIMIT ?',
    ).all(...ids, MAX_SESSIONS * 20) as Array<Record<string, unknown>>;
    const linksByWorkspace = new Map<string, number[]>();
    const linkColumns = tableColumns(database, 'workspace_pull_requests');
    const workspaceIds = [...new Set(rows.flatMap((row) =>
      typeof row.workspace_id === 'string' ? [row.workspace_id] : []))].slice(0, MAX_SESSIONS);
    if (hasColumns(linkColumns, ['workspace_id', 'number', 'unlinked_at']) && workspaceIds.length > 0) {
      const placeholders = workspaceIds.map(() => '?').join(',');
      const links = database.prepare(
        'SELECT workspace_id, number FROM workspace_pull_requests ' +
        'WHERE unlinked_at IS NULL AND workspace_id IN (' + placeholders + ') LIMIT ?',
      ).all(...workspaceIds, MAX_SESSIONS * 20) as Array<Record<string, unknown>>;
      for (const link of links) {
        const workspaceId = typeof link.workspace_id === 'string' ? link.workspace_id : '';
        const number = optionalNonNegativeNumber(link.number);
        if (!workspaceIds.includes(workspaceId) || number === null || !Number.isSafeInteger(number) || number < 1) continue;
        const values = linksByWorkspace.get(workspaceId) ?? [];
        if (values.length < 20 && !values.includes(number)) values.push(number);
        linksByWorkspace.set(workspaceId, values);
      }
    }
    const grouped = new Map<string, Array<Record<string, unknown>>>();
    for (const row of rows) {
      const id = typeof row.claude_session_id === 'string' ? row.claude_session_id : '';
      const directoryName = typeof row.directory_name === 'string'
        ? path.basename(row.directory_name.replaceAll('\\', '/'))
        : '';
      if (!ids.includes(id) || row.branch !== branch || directoryName !== path.basename(worktreeRoot)) continue;
      const values = grouped.get(id) ?? [];
      values.push(row);
      grouped.set(id, values);
    }
    for (const [id, matches] of grouped) {
      if (matches.length !== 1) continue;
      const row = matches[0]!;
      const base = registered.get(id);
      const status = typeof row.status === 'string' ? row.status.toLowerCase() : '';
      const state: RepositoryBoardSessionActivity['state'] = status === 'working'
        ? base?.isOngoing === true ? 'running' : 'unknown'
        : status === 'needs_user' || status === 'waiting_for_user' ? 'waiting'
          : status === 'idle' || status === 'completed' || status === 'stopped' ? 'idle' : 'unknown';
      const title = typeof row.title === 'string' ? redactSessionPreview(row.title) : undefined;
      const model = typeof row.model === 'string' && row.model.trim() ? row.model.trim().slice(0, 120) : undefined;
      const folderName = typeof row.directory_name === 'string' && row.directory_name.trim()
        ? path.basename(row.directory_name.replaceAll('\\', '/')).replace(/[\\u0000-\\u001f\\u007f]/g, '').slice(0, 120)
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
        linkedPullRequestNumbers: linksByWorkspace.get(
          typeof row.workspace_id === 'string' ? row.workspace_id : '',
        ) ?? [],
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
  after: Awaited<ReturnType<typeof lstat>> | null,
): boolean {
  if (before === null || after === null) return before === after;
  return before.dev === after.dev && before.ino === after.ino &&
    before.size === after.size && before.mtimeMs === after.mtimeMs;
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
  const defaultDataHome = process.platform === 'darwin'
    ? path.join(os.homedir(), 'Library', 'Application Support')
    : process.platform === 'win32'
      ? appDataHome && path.isAbsolute(appDataHome)
        ? appDataHome
        : path.join(os.homedir(), 'AppData', 'Roaming')
      : path.join(os.homedir(), '.local', 'share');
  const configuredHome = input.dataHome ??
    (xdgHome && path.isAbsolute(xdgHome) ? xdgHome : defaultDataHome);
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
        (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'unavailable' : 'partial',
      );
    }
    if (!before.isFile() || before.isSymbolicLink() || before.size <= 0 || before.size > SQLITE_MAX_BYTES)
      return emptySessionObservation('partial');
    const resolved = await realpath(databasePath);
    if (resolved !== path.join(dataHome, 'opencode', 'opencode.db'))
      return emptySessionObservation('partial');
    const walBefore = await sqliteSidecarSnapshot(resolved + '-wal');
    const shmBefore = await sqliteSidecarSnapshot(resolved + '-shm');
    if (!walBefore.valid || !shmBefore.valid) return emptySessionObservation('partial');

    database = new DatabaseSync(resolved, { readOnly: true });
    const columns = tableColumns(database, 'session_v2');
    if (!hasColumns(columns, [
      'id', 'title', 'directory', 'model', 'time_created', 'time_updated', 'time_busy',
      'cost', 'tokens_input', 'tokens_output', 'parent_id', 'time_archived',
    ])) return emptySessionObservation('partial');

    const now = input.now?.() ?? Date.now();
    if (!Number.isFinite(now)) return emptySessionObservation('partial');
    let coverage: LocalSessionCoverage = 'complete';
    const rows = database.prepare(
      'SELECT id, title, directory, model, time_created, time_updated, time_busy, cost, tokens_input, tokens_output ' +
      'FROM session_v2 WHERE directory = ? AND time_updated >= ? AND parent_id IS NULL AND tokens_input > 0 ' +
      'AND time_archived IS NULL ORDER BY time_updated DESC LIMIT ?',
    ).all(root, now - OPEN_CODE_LOOKBACK_MS, MAX_SESSIONS + 1) as Array<Record<string, unknown>>;
    if (rows.length > MAX_SESSIONS) coverage = 'partial';
    const selectedRows = rows.slice(0, MAX_SESSIONS);
    const messageEvents = new Map<string, BranchActivityEvent[]>();
    const messageColumns = tableColumns(database, 'message');
    if (hasColumns(messageColumns, ['id', 'session_id', 'time_created'])) {
      const readMessages = database.prepare(
        'SELECT id, time_created FROM message WHERE session_id = ? AND time_created >= ? ' +
        'ORDER BY time_created DESC LIMIT ?',
      );
      for (const row of selectedRows) {
        const sessionId = typeof row.id === 'string' ? row.id : '';
        if (!sessionId) {
          coverage = 'partial';
          continue;
        }
        const messages = readMessages.all(
          sessionId, now - OPEN_CODE_LOOKBACK_MS, OPEN_CODE_MAX_MESSAGES + 1,
        ) as Array<Record<string, unknown>>;
        if (messages.length > OPEN_CODE_MAX_MESSAGES) coverage = 'partial';
        const events = messages.slice(0, OPEN_CODE_MAX_MESSAGES).flatMap((message): BranchActivityEvent[] => {
          const at = typeof message.time_created === 'number' ? message.time_created : NaN;
          if (!Number.isFinite(at) || at > now || at < now - OPEN_CODE_LOOKBACK_MS) {
            coverage = 'partial';
            return [];
          }
          return [{
            id: typeof message.id === 'string' ? message.id : String(at),
            at,
            cwd: root,
          }];
        }).reverse();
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
      if (!Number.isFinite(created) || !Number.isFinite(updated) || updated < created || updated > now) {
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
        ? now - updated <= OPEN_CODE_RUNNING_MS ? 'running' : 'unknown'
        : 'idle';
      const inputTokens = optionalNonNegativeNumber(row.tokens_input);
      const outputTokens = optionalNonNegativeNumber(row.tokens_output);
      const tokenTotal = inputTokens === null || outputTokens === null ? null : inputTokens + outputTokens;
      const costUsd = optionalNonNegativeNumber(row.cost);
      const title = typeof row.title === 'string' ? redactSessionPreview(row.title) : 'OpenCode session';
      sessions.push({
        id: createHash('sha256').update(JSON.stringify([input.worktree.id, 'opencode', sessionId])).digest('hex'),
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
    if (!after || !sameSqliteSnapshot(before, after) || !walAfter.valid || !shmAfter.valid ||
        !sameSqliteSnapshot(walBefore.stat, walAfter.stat))
      return emptySessionObservation('partial');
    return { sessions, coverage };
  } catch {
    return emptySessionObservation(databasePresent ? 'partial' : 'unavailable');
  } finally {
    database?.close();
  }
}

export async function observeRegisteredSessions(input: {
  worktree: { id: string; path: string; sessions: readonly string[] };
  branch: string;
  resolveSessionPath: (projectId: string, sessionId: string) => Promise<string | null>;
  sessionMetadata?: readonly SessionMetadata[];
  signal: AbortSignal;
}): Promise<LocalSessionObservation> {
  const output: RepositoryBoardSessionActivity[] = [];
  const { worktree, signal, branch } = input;
  if (signal.aborted) return emptySessionObservation('unavailable');
  let root: string;
  try {
    root = await realpath(worktree.path);
  } catch {
    return emptySessionObservation('partial');
  }
  const metadataById = new Map((input.sessionMetadata ?? []).map((session) => [session.id, session]));
  const requestedIds = input.sessionMetadata !== undefined
    ? input.sessionMetadata.map((session) => session.id)
    : [...new Set(worktree.sessions)];
  let transcriptCoverage: LocalSessionCoverage = requestedIds.length > 0 ? 'complete' : 'unavailable';
  if (requestedIds.length > MAX_SESSIONS) transcriptCoverage = 'partial';
  const sessionIds = requestedIds.slice(0, MAX_SESSIONS);
  const conductor = await readConductorSessionMetadata(sessionIds, root, branch, metadataById);
  for (const [id, enrichment] of conductor)
    metadataById.set(id, { ...(metadataById.get(id) ?? { id }), ...enrichment });
  for (const sessionId of sessionIds) {
    if (signal.aborted) return emptySessionObservation('unavailable');
    if (!/^[a-z0-9_-]{1,128}$/i.test(sessionId)) {
      transcriptCoverage = 'partial';
      continue;
    }
    try {
      const resolved = await input.resolveSessionPath(worktree.id, sessionId);
      if (!resolved || !path.isAbsolute(resolved) || path.basename(resolved) !== sessionId + '.jsonl') {
        transcriptCoverage = 'partial';
        continue;
      }
      const before = await lstat(resolved);
      if (!before.isFile() || before.isSymbolicLink() || before.size < 1 || before.size > MAX_BYTES) {
        transcriptCoverage = 'partial';
        continue;
      }
      const handle = await open(resolved, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK));
      let data: Buffer;
      try {
        const opened = await handle.stat();
        if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size > MAX_BYTES) {
          transcriptCoverage = 'partial';
          continue;
        }
        data = Buffer.alloc(opened.size);
        let offset = 0;
        while (offset < data.length) {
          signal.throwIfAborted();
          const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
          if (!bytesRead) break;
          offset += bytesRead;
        }
        const after = await handle.stat();
        if (after.size !== opened.size || after.mtimeMs !== opened.mtimeMs || offset !== opened.size) {
          transcriptCoverage = 'partial';
          continue;
        }
        data = data.subarray(0, offset);
      } finally { await handle.close(); }
      signal.throwIfAborted();
      const { messages } = await parseJsonlStream(Readable.from([data]));
      signal.throwIfAborted();
      const now = Date.now();
      const summary = summarizeSessionMessages(
        messages,
        root,
        resolved,
        branch,
        now,
        { id: sessionId, ...metadataById.get(sessionId) },
      );
      if (summary) output.push({
        id: createHash('sha256').update(JSON.stringify([worktree.id, sessionId])).digest('hex'),
        worktreeId: worktree.id,
        ...summary,
        observedAt: new Date(now).toISOString(),
      });
    } catch {
      // Source missing, malformed or retired is partial evidence, never a false empty session list.
      transcriptCoverage = 'partial';
    }
  }
  if (signal.aborted) return emptySessionObservation('unavailable');
  const openCode = await observeOpenCodeSessions({ worktree, branch, signal });
  if (openCode.coverage === 'partial') transcriptCoverage = 'partial';
  else if (openCode.coverage === 'complete' && transcriptCoverage === 'unavailable')
    transcriptCoverage = 'complete';
  return {
    sessions: [...output, ...openCode.sessions].slice(0, MAX_SESSIONS * 2),
    coverage: transcriptCoverage,
  };
}
