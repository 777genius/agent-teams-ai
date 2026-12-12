import type { RuntimePlanLimit, RuntimePlanLimitWindow } from '@shared/types/runtimePlanLimit';

/** Stable GetTok code for a confirmed exhausted paid allowance (HTTP 402). */
export const GETTOK_ALLOWANCE_EXHAUSTED_CODE = 'native_subscription_allowance_exhausted';
/** Older servers only send the generic code; it counts only with GetTok wording. */
const GETTOK_LEGACY_LIMIT_CODE = 'usage_limit_exceeded';

const MAX_SCAN_CHARS = 64 * 1024;
const MAX_JSON_CANDIDATES = 16;
const MAX_JSON_DEPTH = 6;
const MAX_CHILDREN = 32;
const MAX_URL_CHARS = 2048;
const MAX_PLAN_CHARS = 80;
const MAX_DETAIL_CHARS = 400;

const WINDOW_PHRASE = /\b(daily|weekly|monthly)\s+usage\s+limit\s+exceeded\b/i;
const GETTOK_WORD = /\bget-?tok\b/i;
// "Your Lite plan reached..." (gateway message) and "GetTok Lite plan: ..." (our summary).
const PLAN_PHRASE = /\b(?:GetTok|Your)\s+([^\n:.;,]{1,60}?)\s+plan\b/;
const GETTOK_PLAN_PREFIX = /^GetTok\s+/i;
const GETTOK_UPGRADE_PATH = '/subscriptions';
const GETTOK_UPGRADE_INTENT = 'upgrade';
const RESET_MARKER = /\bresets?\s+(?:on|at)\s+/i;
const RESET_TIMESTAMP = /^\d{4}-\d{2}-\d{2}(?:[T ][\d:.]{5,15})?(?:Z|\s?UTC|[+-][\d:]{4,5})?/i;
const URL_PATTERN = /https?:\/\/[^\s"'<>\\)\]]+/gi;
const TRAILING_URL_PUNCTUATION = '.,;:!?';
const RUNTIME_ERROR_PREFIX =
  /^(?:Latest assistant message\s+\S+\s+failed with\s+)?(?:[A-Za-z][A-Za-z0-9_.]*Error\s*[-:]\s*)?/;

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Provider text must not carry terminal escapes or other control bytes into the UI. */
function withoutControlChars(value: string): string {
  let result = '';
  for (const char of value) {
    const code = char.charCodeAt(0);
    result += code < 0x20 || code === 0x7f ? ' ' : char;
  }
  return result;
}

function plainText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = withoutControlChars(value).replace(/\s+/g, ' ').trim();
  if (!text) return undefined;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function normalizeWindow(value: unknown): RuntimePlanLimitWindow | undefined {
  if (typeof value !== 'string') return undefined;
  const window = value.trim().toLowerCase();
  if (window === 'daily' || window === 'weekly' || window === 'monthly') return window;
  if (window === 'paid_period' || window === 'period') return 'monthly';
  return undefined;
}

function normalizeTimestamp(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 64) return undefined;
  const text = value.trim();
  const utcWords = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)\s*UTC$/i.exec(text);
  const candidate = utcWords ? `${utcWords[1]}T${utcWords[2]}Z` : text;
  if (!/^\d{4}-\d{2}-\d{2}/.test(candidate)) return undefined;
  const parsed = Date.parse(candidate);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
}

/** Shape check only. Main decides whether the origin is trusted before opening it. */
function normalizeUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > MAX_URL_CHARS) return undefined;
  if (/\s/.test(value) || withoutControlChars(value) !== value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    if (url.username || url.password) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

function findJsonObjectEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function isGetTokErrorRecord(value: JsonRecord): boolean {
  return (
    typeof value.code === 'string' && value.code.toLowerCase() === GETTOK_ALLOWANCE_EXHAUSTED_CODE
  );
}

function findErrorRecord(value: unknown, depth: number): JsonRecord | null {
  if (depth > MAX_JSON_DEPTH) return null;
  if (typeof value === 'string') {
    // A response body can be retained as a JSON string inside a diagnostic object.
    const trimmed = value.trim();
    return trimmed.startsWith('{') && trimmed.length <= MAX_SCAN_CHARS
      ? findErrorRecord(parseJson(trimmed), depth + 1)
      : null;
  }
  if (isRecord(value) && isGetTokErrorRecord(value)) return value;
  const children = Array.isArray(value) ? value : isRecord(value) ? Object.values(value) : [];
  for (const child of children.slice(0, MAX_CHILDREN)) {
    const found = findErrorRecord(child, depth + 1);
    if (found) return found;
  }
  return null;
}

function findStructuredError(text: string): JsonRecord | null {
  let candidates = 0;
  let start = text.indexOf('{');
  while (start >= 0 && candidates < MAX_JSON_CANDIDATES) {
    const end = findJsonObjectEnd(text, start);
    if (end < 0) return null;
    candidates += 1;
    const parsed = parseJson(text.slice(start, end + 1));
    const found = parsed === undefined ? null : findErrorRecord(parsed, 0);
    if (found) return found;
    start = text.indexOf('{', parsed === undefined ? start + 1 : end + 1);
  }
  return null;
}

function withoutTrailingPunctuation(value: string): string {
  let end = value.length;
  while (end > 0 && TRAILING_URL_PUNCTUATION.includes(value[end - 1])) end -= 1;
  return value.slice(0, end);
}

function urlFromText(text: string): string | undefined {
  const urls = [...text.matchAll(URL_PATTERN)]
    .filter((match) => match[0].length <= MAX_URL_CHARS)
    .map((match) => ({ url: withoutTrailingPunctuation(match[0]), index: match.index }));
  const upgradeIndex = text.toLowerCase().indexOf('upgrade');
  const preferred =
    upgradeIndex >= 0 ? urls.find((candidate) => candidate.index > upgradeIndex) : undefined;
  return normalizeUrl((preferred ?? urls[0])?.url);
}

function resetFromText(text: string): string | undefined {
  const marker = RESET_MARKER.exec(text);
  if (!marker) return undefined;
  const start = marker.index + marker[0].length;
  return normalizeTimestamp(RESET_TIMESTAMP.exec(text.slice(start, start + 48))?.[0]);
}

function textDetail(text: string): string | undefined {
  if (text.includes('{')) return undefined;
  return plainText(text.trim().replace(RUNTIME_ERROR_PREFIX, ''), MAX_DETAIL_CHARS);
}

function planFromText(text: string): string | undefined {
  return plainText(PLAN_PHRASE.exec(text)?.[1]?.replace(GETTOK_PLAN_PREFIX, ''), 60);
}

/** GetTok's cabinet link (`/subscriptions?intent=upgrade`) attributes a bare usage-limit message. */
function isGetTokUpgradeLink(value: string | undefined): boolean {
  if (!value) return false;
  const url = new URL(value);
  return (
    url.pathname === GETTOK_UPGRADE_PATH && url.searchParams.get('intent') === GETTOK_UPGRADE_INTENT
  );
}

/**
 * Recognizes GetTok's exhausted-allowance error in whatever form survives the
 * runtime: the structured OpenAI-style body, or only its human message. Returns
 * null for transient capacity refusals and for other providers' quota errors.
 */
export function parseGetTokPlanLimitError(
  text: string | null | undefined
): RuntimePlanLimit | null {
  if (typeof text !== 'string' || !text) return null;
  const scan = text.length > MAX_SCAN_CHARS ? text.slice(0, MAX_SCAN_CHARS) : text;
  const hasCode = scan.toLowerCase().includes(GETTOK_ALLOWANCE_EXHAUSTED_CODE);
  const windowPhrase = WINDOW_PHRASE.exec(scan);
  if (!hasCode && !windowPhrase) return null;
  const textUrl = urlFromText(scan);
  if (!hasCode && !GETTOK_WORD.test(scan) && !isGetTokUpgradeLink(textUrl)) return null;

  const record = hasCode ? findStructuredError(scan) : null;
  const details = isRecord(record?.gettok) ? record.gettok : {};
  const plan = isRecord(details.plan) ? details.plan.name : details.plan_name;
  const planLimit: RuntimePlanLimit = {
    source: 'gettok',
    code: hasCode ? GETTOK_ALLOWANCE_EXHAUSTED_CODE : GETTOK_LEGACY_LIMIT_CODE,
  };
  const window = normalizeWindow(details.reason) ?? normalizeWindow(windowPhrase?.[1]);
  const resetsAt = normalizeTimestamp(details.resets_at) ?? resetFromText(scan);
  const planName = plainText(plan, MAX_PLAN_CHARS) ?? planFromText(scan);
  const upgradeUrl = normalizeUrl(details.upgrade_url) ?? textUrl;
  const detail = plainText(record?.message, MAX_DETAIL_CHARS) ?? textDetail(scan);
  if (window) planLimit.window = window;
  if (resetsAt) planLimit.resetsAt = resetsAt;
  if (planName) planLimit.planName = planName;
  if (upgradeUrl) planLimit.upgradeUrl = upgradeUrl;
  if (detail) planLimit.detail = detail;
  return planLimit;
}

/**
 * Deterministic English summary for diagnostics and member tooltips; the team
 * notice localizes its own copy. It omits the provider link and re-parses to the
 * same window, plan and reset, so repeated classification stays stable.
 */
export function formatGetTokPlanLimitSummary(limit: RuntimePlanLimit): string {
  const plan = limit.planName ? `GetTok ${limit.planName} plan` : 'GetTok plan';
  const window = limit.window ? `${limit.window} ` : '';
  const reset = limit.resetsAt
    ? ` Resets at ${limit.resetsAt.slice(0, 16).replace('T', ' ')} UTC.`
    : '';
  return `${plan}: ${window}usage limit exceeded.${reset} Upgrade the plan in GetTok to continue.`;
}
