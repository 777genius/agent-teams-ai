import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';

import { isParsedRealUserMessage } from '@main/types/messages';
import { parseJsonlStream } from '@main/utils/jsonl';

import type { ParsedMessage } from '@main/types/messages';
import type { RepositoryBoardSessionActivity } from '@pr-monitor/core';

const MAX_BYTES = 1024 * 1024;
const MAX_SESSIONS = 4;
const MAX_INTERVALS = 300;
const BURST_GAP = 10 * 60_000;

type ActivityInput = Pick<ParsedMessage, 'timestamp' | 'type' | 'cwd' | 'gitBranch' | 'isSidechain' | 'isMeta' | 'isSynthetic' | 'isReplay' | 'content' | 'toolCalls' | 'uuid'>;

export function collectBranchActivity(messages: readonly ActivityInput[], worktreePath: string, branch: string, now: number): [string, string][] {
  const lower = now - 30 * 60 * 60_000;
  const intervals: [number, number][] = [];
  let current: [number, number] | undefined;
  const seen = new Set<string>();
  for (const message of messages.toSorted((a, b) => a.timestamp.getTime() - b.timestamp.getTime())) {
    const at = message.timestamp.getTime();
    if (!Number.isFinite(at) || at < lower || at > now || message.isSidechain || message.isMeta || message.isSynthetic || message.isReplay) continue;
    if (message.type !== 'assistant' && message.type !== 'user') continue;
    if (message.type === 'user' && !isParsedRealUserMessage(message as ParsedMessage)) continue;
    if (message.type === 'assistant' && !message.toolCalls.length && !message.content.length) continue;
    const key = JSON.stringify([message.uuid, at]);
    if (seen.has(key)) continue;
    seen.add(key);
    // Do not carry an earlier branch/cwd forward when the event lacks its own context.
    if (!message.cwd || !path.isAbsolute(message.cwd) || path.relative(worktreePath, path.resolve(message.cwd)) !== '' || message.gitBranch !== branch) {
      current = undefined;
      continue;
    }
    if (!current || at - current[1] > BURST_GAP) {
      current = [at, at];
      intervals.push(current);
    } else current[1] = at;
  }
  return intervals.slice(-MAX_INTERVALS).map(([a,b]) => [new Date(a).toISOString(), new Date(b).toISOString()]);
}

/** Registered session IDs and storage resolution come from the existing project scanner.
 * Read a bounded, non-symlink regular file. No content or raw paths leave this adapter.
 */
export async function observeRegisteredSessions(input: {
  worktree: { id: string; path: string; sessions: readonly string[] };
  branch: string;
  resolveSessionPath: (projectId: string, sessionId: string) => Promise<string | null>;
  signal: AbortSignal;
}): Promise<RepositoryBoardSessionActivity[]> {
  const output: RepositoryBoardSessionActivity[] = [];
  const { worktree, signal, branch } = input;
  const root = await realpath(worktree.path);
  for (const sessionId of [...new Set(worktree.sessions)].slice(0, MAX_SESSIONS)) {
    if (signal.aborted) break;
    if (!/^[a-z0-9_-]{1,128}$/i.test(sessionId)) continue;
    try {
      const resolved = await input.resolveSessionPath(worktree.id, sessionId);
      if (!resolved || !path.isAbsolute(resolved) || path.basename(resolved) !== sessionId + '.jsonl') continue;
      const before = await lstat(resolved);
      if (!before.isFile() || before.isSymbolicLink() || before.size < 1 || before.size > MAX_BYTES) continue;
      const handle = await open(resolved, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW));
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
        data = data.subarray(0, offset);
      } finally { await handle.close(); }
      signal.throwIfAborted();
      const { messages } = await parseJsonlStream(Readable.from([data]));
      signal.throwIfAborted();
      const now = Date.now();
      const intervals = collectBranchActivity(messages, root, branch, now);
      if (intervals.length) output.push({
        id: createHash('sha256').update(JSON.stringify([worktree.id, sessionId])).digest('hex'),
        worktreeId: worktree.id,
        branch,
        observedAt: new Date(now).toISOString(),
        intervals,
      });
    } catch {
      // Source missing, malformed or retired is unknown; never emit private transcript errors.
    }
  }
  return signal.aborted ? [] : output;
}
