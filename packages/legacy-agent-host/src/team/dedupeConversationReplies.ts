import type { JsonValue } from '../contracts.js';

/** Session replies that the member also wrote to the user inbox arrive within seconds; keep slack for clock skew. */
export const CONVERSATION_REPLY_WINDOW_MS = 5 * 60_000;

interface ReplyKey {
  from: string;
  text: string;
  at: number;
}

const normalizeText = (value: string): string => value.trim().replace(/\r\n/gu, '\n').replace(/[ \t]+/gu, ' ');

function replyKey(value: JsonValue): ReplyKey | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { from, to, text, timestamp } = value as Record<string, JsonValue>;
  if (typeof from !== 'string' || to !== 'user' || typeof text !== 'string' || typeof timestamp !== 'string')
    return undefined;
  const at = Date.parse(timestamp);
  const normalized = normalizeText(text);
  return Number.isFinite(at) && normalized ? { from: from.trim().toLowerCase(), text: normalized, at } : undefined;
}

/**
 * Drops a session-derived reply to the user when the same author already has an inbox message with the same
 * text close in time. Each inbox message hides at most one session reply, so repeated identical replies and
 * replies with no inbox record (runtime delivery) are kept.
 */
export function dropReplyEchoes(product: readonly JsonValue[], conversation: readonly JsonValue[]): JsonValue[] {
  const pool = product.map(replyKey).filter((key): key is ReplyKey => key !== undefined);
  return conversation.filter(message => {
    const key = replyKey(message);
    if (!key) return true;
    const index = pool.findIndex(row => row.from === key.from && row.text === key.text &&
      Math.abs(row.at - key.at) <= CONVERSATION_REPLY_WINDOW_MS);
    if (index < 0) return true;
    pool.splice(index, 1);
    return false;
  });
}
