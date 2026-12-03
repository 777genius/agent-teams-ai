import { sanitizeDisplayContent } from '@shared/utils/contentSanitizer';

import type { Session as ProjectSession } from '@main/types/domain';
import type { RepositoryBoardSessionActivity } from '@pr-monitor/core';

export const MAX_SESSIONS = 4;
const MAX_PREVIEW_CHARS = 700;

export type LocalSessionCoverage = 'complete' | 'partial' | 'unavailable';
export interface LocalSessionObservation {
  readonly sessions: RepositoryBoardSessionActivity[];
  readonly coverage: LocalSessionCoverage;
}

export const emptySessionObservation = (
  coverage: LocalSessionCoverage
): LocalSessionObservation => ({
  sessions: [],
  coverage,
});

export type SessionSummary = Omit<
  RepositoryBoardSessionActivity,
  'id' | 'worktreeId' | 'observedAt'
>;

const SECRET_PATTERNS: readonly [RegExp, string][] = [
  [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gi,
    '[redacted private key]',
  ],
  [
    /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,})\b/g,
    '[redacted]',
  ],
  [
    /\b(?:npm_[A-Za-z0-9]{30,}|dckr_pat_[A-Za-z0-9_-]{20,}|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,})\b/g,
    '[redacted]',
  ],
  [/\b(?:xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})\b/g, '[redacted]'],
  [
    /\b(?:(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g,
    '[redacted]',
  ],
  [/\b(?:Bearer|Basic)\s+[a-z0-9._~+/-]+=*/gi, '[redacted authorization]'],
  [/(https?:\/\/)[^/\s:@]+:[^@\s/]+@/gi, '$1[redacted]@'],
];

function redactSecretAssignments(value: string): string {
  const sensitiveKey =
    /(?:TOKEN|SECRET|PASSWORD|PASSWD|API[_-]?KEY|PRIVATE[_-]?KEY|ACCESS[_-]?KEY|AUTHORIZATION)$/i;
  const parts: string[] = [];
  let copiedThrough = 0;
  for (const match of value.matchAll(
    /(?:"([A-Z0-9_-]+)"|'([A-Z0-9_-]+)'|\b([A-Z0-9_-]+))\s*[:=]\s*/gi
  )) {
    const key = match[1] ?? match[2] ?? match[3];
    if (match.index < copiedThrough || key === undefined || !sensitiveKey.test(key)) continue;
    const valueStart = match.index + match[0].length;
    const quote = value[valueStart];
    let valueEnd = valueStart;
    if (quote === '"' || quote === "'") {
      valueEnd++;
      while (valueEnd < value.length) {
        const character = value[valueEnd++];
        if (character === '\\') valueEnd++;
        else if (character === quote) break;
      }
      valueEnd = Math.min(valueEnd, value.length);
    } else {
      // Provider-specific redactions may already have inserted a complete marker.
      const assigned = /^(?:\[redacted(?: private key| authorization)?\]|[^\s,;}\]])+/.exec(
        value.slice(valueStart)
      );
      if (assigned) valueEnd += assigned[0].length;
    }
    if (valueEnd === valueStart) continue;
    parts.push(value.slice(copiedThrough, valueStart), '[redacted]');
    copiedThrough = valueEnd;
  }
  return parts.length ? parts.join('') + value.slice(copiedThrough) : value;
}

export function redactSessionPreview(value: string): string {
  let redacted = value;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    redacted = redacted.replace(pattern, replacement);
  }
  return sanitizeDisplayContent(redactSecretAssignments(redacted))
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_PREVIEW_CHARS);
}

export function safeBranch(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const branch = value.trim();
  if (
    !branch ||
    branch.length > 200 ||
    /\s/.test(branch) ||
    /[~^:?*\[\]\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(branch) ||
    branch.startsWith('/') ||
    branch.endsWith('/') ||
    branch.includes('//') ||
    branch.includes('..') ||
    branch.includes('@{') ||
    branch.endsWith('.') ||
    branch.split('/').some((part) => !part || part.startsWith('.') || part.endsWith('.lock'))
  )
    return null;
  return branch;
}

export type SessionMetadata = Pick<
  ProjectSession,
  'id' | 'isOngoing' | 'model' | 'firstMessage' | 'contextConsumption'
> &
  Partial<
    Pick<
      RepositoryBoardSessionActivity,
      | 'tool'
      | 'title'
      | 'folder'
      | 'branch'
      | 'state'
      | 'costUsd'
      | 'tokens'
      | 'contextPct'
      | 'linkedPullRequestNumbers'
    >
  >;
