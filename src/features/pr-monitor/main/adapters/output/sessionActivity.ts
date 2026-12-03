import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';

import { isTextContent } from '@main/types';
import { isParsedRealUserMessage, type ParsedMessage } from '@main/types/messages';
import { deduplicateByRequestId, parseJsonlStream } from '@main/utils/jsonl';
import { checkMessagesOngoing } from '@main/utils/sessionStateDetection';
import { sanitizeDisplayContent } from '@shared/utils/contentSanitizer';
import { calculateMessageCost, getPricing } from '@shared/utils/pricing';

import {
  type BranchActivityEvent,
  collectBranchActivity,
  collectWorktreeActivity,
} from './branchActivity';
import { observeOpenCodeSessions, readConductorSessionMetadata } from './externalSessionSources';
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
  SessionSummary,
} from './sessionSourceShared';
import type { RepositoryBoardSessionActivity } from '@pr-monitor/core';

export { observeOpenCodeSessions, readConductorSessionMetadata } from './externalSessionSources';
export type { LocalSessionCoverage, LocalSessionObservation } from './sessionSourceShared';
export { redactSessionPreview } from './sessionSourceShared';

const MAX_BYTES = 1024 * 1024;
const MAX_RECENT_MESSAGES = 12;
const MAX_BRANCHES = 20;

function toolForSessionPath(
  sessionPath: string,
  worktreeRoot: string,
  events: readonly BranchActivityEvent[],
  override?: RepositoryBoardSessionActivity['tool']
): RepositoryBoardSessionActivity['tool'] {
  if (override) return override;
  const contextPaths = [worktreeRoot, ...events.flatMap((event) => (event.cwd ? [event.cwd] : []))];
  if (
    contextPaths.some((value) =>
      path.normalize(value).toLowerCase().split(path.sep).includes('.bb-plugins')
    )
  )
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
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
}

function messageText(message: ParsedMessage): string {
  if (typeof message.content === 'string') return message.content.trim();
  return message.content
    .filter(isTextContent)
    .map((block) => block.text)
    .join('\n')
    .trim();
}

function folderFor(root: string, events: readonly BranchActivityEvent[]): string {
  const cwd = [...events]
    .reverse()
    .map((event) => event.cwd)
    .find((value): value is string => typeof value === 'string' && isWithinWorktree(root, value));
  const relative = cwd ? path.relative(root, path.resolve(cwd)) : '';
  const parts = relative
    .split(path.sep)
    .filter((part) => part && part !== '.' && part !== '..')
    .slice(-3);
  const folder = parts
    .join('/')
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '')
    .slice(0, 120);
  return (
    folder ||
    path
      .basename(root)
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .slice(0, 120) ||
    'Worktree'
  );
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
    const assistantActivity =
      message.type === 'assistant' && (message.toolCalls.length > 0 || message.content.length > 0);
    const userActivity =
      message.type === 'user' &&
      (isParsedRealUserMessage(message) || message.toolResults.length > 0);
    if (!assistantActivity && !userActivity) return [];
    const branch = safeBranch(message.gitBranch);
    return [
      {
        id: message.uuid,
        at: message.timestamp.getTime(),
        ...(typeof message.cwd === 'string' ? { cwd: message.cwd } : {}),
        ...(branch ? { branch } : {}),
      },
    ];
  });
}

/** Build a bounded, redacted summary from the admitted local transcript. */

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

const SHELL_COMMAND_SEPARATORS = new Set([';', '&', '|', '\n', '\r', '(', ')', '<', '>', '{', '}']);
const SHELL_COMMAND_PREFIXES = new Set(['env', 'command', 'exec', 'nohup', 'time', 'sudo']);
const NESTED_SHELLS = new Set(['sh', 'bash', 'zsh']);
const CONTEXT_CHANGING_COMMANDS = new Set([
  'cd',
  'pushd',
  'popd',
  'chdir',
  'set-location',
  'eval',
  'source',
  '.',
  'export',
  'unset',
]);
const CONTEXT_ENVIRONMENT =
  /^(?:GIT_(?:DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|NAMESPACE|CONFIG(?:_[A-Z0-9_]+)?|CEILING_DIRECTORIES|DISCOVERY_ACROSS_FILESYSTEM)|GH_REPO|GH_HOST|CDPATH|BASH_ENV|ENV)=/i;
const MAX_COMMAND_CHARS = 2_048;

/**
 * Only a single simple invocation can be attributed to the tool result. Compound
 * syntax, redirects and expansions can conceal execution or replace its exit status.
 * Quoted and escaped literal arguments remain inside their original word.
 */
function shellCommands(value: string): string[] | null {
  const words: string[] = [];
  let token = '';
  let started = false;
  let quote: "'" | '"' | null = null;
  let escaped = false;
  const endWord = (): void => {
    if (started) words.push(token);
    token = '';
    started = false;
  };
  for (const character of value.trim()) {
    if (escaped) {
      if (character === '\n' || character === '\r') return null;
      if (quote === '"' && !['\\', '"', '$', '`'].includes(character)) return null;
      token += character;
      escaped = false;
    } else if (character === '\\' && quote !== "'") {
      started = true;
      escaped = true;
    } else if (quote) {
      if (character === quote) quote = null;
      else if (quote === '"' && (character === '$' || character === '`')) return null;
      else token += character;
    } else if (character === "'" || character === '"') {
      started = true;
      quote = character;
    } else if (
      SHELL_COMMAND_SEPARATORS.has(character) ||
      character === '$' ||
      character === '`' ||
      (character === '#' && !started)
    ) {
      return null;
    } else if (/\s/.test(character)) {
      endWord();
    } else {
      started = true;
      token += character;
    }
  }
  if (escaped || quote !== null) return null;
  endWord();
  return words;
}

function executableName(word: string | undefined): string {
  return (word ?? '').replace(/^.*[\\/]/, '').replace(/\.exe$/i, '');
}

/**
 * Resolve simple executed commands only while the transcript's worktree and branch
 * remain attributable. Never guess a new working directory or Git context.
 */
function executedCommands(value: string, depth = 0): string[][] | null {
  if (value.length > MAX_COMMAND_CHARS) return null;
  const words = shellCommands(value);
  if (words === null) return null;
  let start = 0;
  while (start < words.length) {
    if (/^[A-Za-z_]\w*=/.test(words[start])) {
      if (CONTEXT_ENVIRONMENT.test(words[start])) return null;
      start++;
    } else if (SHELL_COMMAND_PREFIXES.has(words[start])) {
      start++;
      if (words[start]?.startsWith('-')) return null;
    } else break;
  }
  const argv = words.slice(start);
  const executable = executableName(argv[0]);
  if (CONTEXT_CHANGING_COMMANDS.has(executable.toLowerCase())) return null;
  if (executable === 'git' && (!hasKnownGitContext(argv) || isGitMutationPreview(argv)))
    return null;
  if (NESTED_SHELLS.has(executable)) {
    if (depth >= 2 || argv.length !== 3 || !['-c', '-lc'].includes(argv[1])) return null;
    return executedCommands(argv[2], depth + 1);
  }
  return argv.length ? [argv] : [];
}

function gitSubcommandIndex(tokens: readonly string[], gitIndex: number): number {
  let cursor = gitIndex + 1;
  while (cursor < tokens.length) {
    const token = tokens[cursor];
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

/** The Git subcommand index of an executed command, or -1 when it does not run Git. */
function gitCommandIndex(tokens: readonly string[]): number {
  return executableName(tokens[0]) === 'git' ? gitSubcommandIndex(tokens, 0) : -1;
}

/** Git options that preserve the already-observed working directory and repository. */
function hasKnownGitContext(tokens: readonly string[]): boolean {
  const index = gitCommandIndex(tokens);
  if (index < 0) return false;
  for (let cursor = 1; cursor < index; cursor++) {
    const flag = tokens[cursor];
    if (flag === '-C' && tokens[cursor + 1] === '.') cursor++;
    else if (flag === '-c' && tokens[cursor + 1]?.startsWith('core.pager=')) cursor++;
    else if (flag !== '--no-pager' && flag !== '--paginate') return false;
  }
  return true;
}

/** Withhold mutation evidence if an argument could request a non-mutating preview. */
function isGitMutationPreview(tokens: readonly string[]): boolean {
  const index = gitCommandIndex(tokens);
  const command = tokens[index];
  if (command !== 'commit' && command !== 'push') return false;
  const previews =
    command === 'commit' ? ['--dry-run', '--short', '--porcelain', '--long'] : ['--dry-run'];
  // Conservatively withhold ambiguous operands rather than report a mutation that never ran.
  return tokens.slice(index + 1).some((arg) => {
    if (arg.startsWith('--'))
      return arg.length > 2 && previews.some((preview) => preview.startsWith(arg));
    return command === 'push' ? /^-[^-o]*n/.test(arg) : /^-[^-mFcCtuS]*z/.test(arg);
  });
}

function branchFromCommand(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const commands = executedCommands(value);
  if (commands === null) return null;
  for (const tokens of commands) {
    const branchAt = (index: number): string | null => {
      const value = tokens[index];
      if (!value) return null;
      const target = value.includes(':') ? value.slice(value.lastIndexOf(':') + 1) : value;
      return safeBranch(
        target.startsWith('refs/heads/') ? target.slice('refs/heads/'.length) : target
      );
    };
    const commandIndex = gitCommandIndex(tokens);
    if (commandIndex >= 0) {
      const command = tokens[commandIndex];
      if (command === 'checkout' || command === 'switch') {
        const flags = command === 'checkout' ? ['-b', '-B'] : ['-c', '-C'];
        const flag = tokens
          .slice(commandIndex + 1, commandIndex + 7)
          .findIndex((token) => flags.includes(token));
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
        const target = tokens
          .slice(commandIndex + 1)
          .find((token) => /^HEAD:(?:refs\/heads\/)?[^\s]+$/.test(token));
        if (target) return branchAt(tokens.indexOf(target, commandIndex + 1));
      }
    }
    if (executableName(tokens[0]) === 'gh' && tokens[1] === 'pr' && tokens[2] === 'create') {
      const args = tokens.slice(3);
      const flag = args.findIndex((token) => token === '--head' || token.startsWith('--head='));
      if (flag >= 0) {
        const value =
          args[flag] === '--head' ? args[flag + 1] : args[flag]?.slice('--head='.length);
        const branch =
          typeof value === 'string' && value.includes(':')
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
  const command = value.trim();
  if (!command) return null;
  const commands = executedCommands(command);
  if (commands === null) return null;
  const gitCommands = commands.map((tokens) => tokens[gitCommandIndex(tokens)]);
  if (gitCommands.includes('commit')) return { kind: 'commit', label: 'git commit' };
  if (gitCommands.includes('push')) return { kind: 'push', label: 'git push' };
  if (
    /^\s*(?:env\s+)?(?:pnpm|npm|yarn|bun|mise|just|cargo|go|pytest|vitest|jest|npx|corepack)\b/i.test(
      command
    ) &&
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
  ongoing: boolean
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
        if (classified)
          pending.set(call.id, { ...classified, at, branch: safeBranch(message.gitBranch) });
      }
    } else if (message.type === 'user') {
      for (const result of message.toolResults) {
        const branch = pendingBranches.get(result.toolUseId);
        if (branch) {
          pendingBranches.delete(result.toolUseId);
          if (!result.isError)
            branchEvents.push({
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
  metadata?: SessionMetadata
): SessionSummary | null {
  const root = path.resolve(worktreeRoot);
  const scopedMessages = messages
    .filter(
      (message) =>
        typeof message.cwd === 'string' &&
        isWithinWorktree(root, message.cwd) &&
        (!message.isSidechain || Boolean(message.agentId))
    )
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
    return [
      {
        role: message.type === 'user' ? ('user' as const) : ('agent' as const),
        text,
        at: new Date(at).toISOString(),
      },
    ];
  });
  const recent = displayMessages.slice(-MAX_RECENT_MESSAGES);
  const lastAssistant =
    [...displayMessages].reverse().find((message) => message.role === 'agent') ?? null;
  const firstUser = displayMessages.find((message) => message.role === 'user');
  const lastDisplay = displayMessages.at(-1);
  const assistantMessages = scopedMessages.filter((message) => message.type === 'assistant');
  const mainAssistantMessages = mainMessages.filter((message) => message.type === 'assistant');
  const lastAssistantMessage = mainAssistantMessages.at(-1);
  // ProjectScanner owns the freshness-aware liveness decision; its isOngoing
  // expires after five minutes without a transcript write.
  const ongoing = metadata?.state
    ? metadata.state === 'running'
    : (metadata?.isOngoing ?? checkMessagesOngoing(scopedMessages));
  const pendingTools = pendingToolUseIds(scopedMessages);
  const state: RepositoryBoardSessionActivity['state'] =
    metadata?.state ??
    (ongoing
      ? 'running'
      : lastDisplay?.role === 'user'
        ? 'waiting'
        : lastDisplay?.role === 'agent'
          ? 'idle'
          : 'unknown');
  const activityState: RepositoryBoardSessionActivity['activityState'] =
    state === 'running' ? (pendingTools.size > 0 ? 'tool' : 'talking') : null;
  const localEvidence = localCommandEvidence(scopedMessages, now, state === 'running');
  const events = [...transcriptEvents, ...localEvidence.branchEvents].sort((a, b) => a.at - b.at);
  const activity = collectWorktreeActivity(events, root, now);
  if (!activity.length) return null;
  const branches = [
    ...new Set(
      events
        .map((event) => safeBranch(event.branch))
        .filter((branch): branch is string => branch !== null)
    ),
  ].slice(-MAX_BRANCHES);
  const branchActivity = Object.fromEntries(
    branches
      .map((branch) => [branch, collectBranchActivity(events, root, branch, now)] as const)
      .filter(([, intervals]) => intervals.length > 0)
  );

  const usageMessages = deduplicateByRequestId(
    assistantMessages.filter((message) => message.usage)
  );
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
  // Subagents contribute to session totals but have independent context windows.
  const contextMessage = [...mainAssistantMessages]
    .reverse()
    .find((message) => message.usage && message.model);
  const contextPricing = contextMessage?.model ? getPricing(contextMessage.model) : null;
  const maxInputTokens = (contextPricing as unknown as { max_input_tokens?: unknown } | null)
    ?.max_input_tokens;
  const contextUsage = contextMessage?.usage;
  const contextUsed = contextUsage
    ? safeTokenCount(contextUsage.input_tokens) +
      safeTokenCount(contextUsage.cache_read_input_tokens) +
      safeTokenCount(contextUsage.cache_creation_input_tokens)
    : 0;
  const observedContextPct =
    typeof maxInputTokens === 'number' && Number.isFinite(maxInputTokens) && maxInputTokens > 0
      ? Math.round(Math.min(100, (contextUsed / maxInputTokens) * 100) * 10) / 10
      : null;

  const latestBranch =
    [...activityEvents(mainMessages)]
      .reverse()
      .map((event) => safeBranch(event.branch))
      .find((branch): branch is string => branch !== null) ??
    safeBranch(metadata?.branch) ??
    safeBranch(fallbackBranch);
  const observedTitle =
    metadata?.title ??
    metadata?.firstMessage ??
    firstUser?.text ??
    displayMessages[0]?.text ??
    'Local session';
  const computedCost =
    costComplete && Number.isFinite(costTotal) ? Math.round(costTotal * 10_000) / 10_000 : null;
  const computedTokens =
    usageMessages.length > 0 && Number.isSafeInteger(tokenTotal) ? tokenTotal : null;
  const computedContextPct =
    observedContextPct ??
    (typeof metadata?.contextConsumption === 'number' &&
    Number.isFinite(metadata.contextConsumption) &&
    metadata.contextConsumption > 0 &&
    metadata.contextConsumption <= 1
      ? Math.round(metadata.contextConsumption * 1000) / 10
      : null);

  return {
    tool: toolForSessionPath(sessionPath, root, events, metadata?.tool),
    title: redactSessionPreview(sanitizeDisplayContent(observedTitle)).slice(0, 120),
    folder: metadata?.folder ?? folderFor(root, events),
    branch: latestBranch,
    state,
    model:
      (typeof lastAssistantMessage?.model === 'string'
        ? lastAssistantMessage.model
        : (metadata?.model ?? null)
      )?.slice(0, 120) ?? null,
    start: activity[0][0],
    end: activity[activity.length - 1][1],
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
      ? {
          linkedPullRequestNumbers: [...new Set(metadata.linkedPullRequestNumbers)]
            .filter((number) => Number.isSafeInteger(number) && number > 0)
            .slice(0, 20),
        }
      : {}),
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
  const metadataById = new Map(
    (input.sessionMetadata ?? []).map((session) => [session.id, session])
  );
  const requestedIds =
    input.sessionMetadata !== undefined
      ? input.sessionMetadata.map((session) => session.id)
      : [...new Set(worktree.sessions)];
  let transcriptCoverage: LocalSessionCoverage =
    requestedIds.length > 0 ? 'complete' : 'unavailable';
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
      if (
        !resolved ||
        !path.isAbsolute(resolved) ||
        path.basename(resolved) !== sessionId + '.jsonl'
      ) {
        transcriptCoverage = 'partial';
        continue;
      }
      const before = await lstat(resolved);
      if (
        !before.isFile() ||
        before.isSymbolicLink() ||
        before.size < 1 ||
        before.size > MAX_BYTES
      ) {
        transcriptCoverage = 'partial';
        continue;
      }
      const handle = await open(
        resolved,
        constants.O_RDONLY |
          (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK)
      );
      let data: Buffer;
      try {
        const opened = await handle.stat();
        if (
          !opened.isFile() ||
          opened.dev !== before.dev ||
          opened.ino !== before.ino ||
          opened.size > MAX_BYTES
        ) {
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
        if (
          after.size !== opened.size ||
          after.mtimeMs !== opened.mtimeMs ||
          offset !== opened.size
        ) {
          transcriptCoverage = 'partial';
          continue;
        }
        data = data.subarray(0, offset);
      } finally {
        await handle.close();
      }
      signal.throwIfAborted();
      const { messages } = await parseJsonlStream(Readable.from([data]));
      signal.throwIfAborted();
      const now = Date.now();
      const summary = summarizeSessionMessages(messages, root, resolved, branch, now, {
        id: sessionId,
        ...metadataById.get(sessionId),
      });
      if (summary)
        output.push({
          id: createHash('sha256')
            .update(JSON.stringify([worktree.id, sessionId]))
            .digest('hex'),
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
