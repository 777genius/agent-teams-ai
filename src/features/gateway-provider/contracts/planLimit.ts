import type { RuntimePlanLimit, RuntimePlanLimitWindow } from '@shared/types/runtimePlanLimit';

/** Stable GetTok code for a confirmed exhausted paid allowance (HTTP 402). */
const GETTOK_ALLOWANCE_EXHAUSTED_CODE = 'native_subscription_allowance_exhausted';
/** 429 capacity refusal (outstanding work), not an exhausted plan: never offer an upgrade. */
const GETTOK_CAPACITY_REFUSAL_CODE = 'native_allowance_unavailable';
/** GetTok keeps this lowercase phrase in every exhaustion message. */
const USAGE_LIMIT_PHRASE = 'usage limit exceeded';

const MAX_SCAN_CHARS = 64 * 1024;
const MAX_JSON_CANDIDATES = 16;
const MAX_JSON_DEPTH = 6;
const MAX_CHILDREN = 32;
const MAX_URL_CHARS = 2048;
const MAX_PLAN_CHARS = 80;
const MAX_DETAIL_CHARS = 400;
/** Keeps the longest summary below the 500-char diagnostic bound so the link survives intact. */
const MAX_SUMMARY_LINK_CHARS = 280;

// Text patterns run on whitespace-collapsed text, so every quantified run is bounded.
const WINDOW_PHRASE = /\b(daily|weekly|monthly) usage limit exceeded\b/i;
/**
 * Our own summary, so an already normalized advisory parses back to the same facts.
 * Diagnostics written by earlier builds still start with "GetTok".
 */
const SUMMARY_PHRASE =
  /\b(?:Agent Teams AI|GetTok) (?:(.{1,80}?) )?plan: (?:(daily|weekly|monthly) )?usage limit exceeded\b/;
/** GetTok's message: "Your Lite plan reached its limit: ...". */
const GATEWAY_PLAN_PHRASE = /\bYour (.{1,80}?) plan reached its\b/;
const GETTOK_UPGRADE_PATH = '/subscriptions';
const GETTOK_UPGRADE_INTENT = 'upgrade';
const RESET_MARKER = /\bresets? (?:on|at) /i;
/** GetTok's "The paid period ends at ..." and our summary's "Paid period ends at ...". */
const PERIOD_END_MARKER = /\bpaid period ends (?:on|at) /i;
const RESET_TIMESTAMP = /^\d{4}-\d{2}-\d{2}(?:[T ][\d:.]{5,15})?(?:Z| ?UTC|[+-][\d:]{4,5})?/i;
const URL_PATTERN = /https?:\/\/[^\s"'<>\\)\]]+/gi;
const TRAILING_URL_PUNCTUATION = '.,;:!?';
const RUNTIME_ERROR_PREFIX =
  /^(?:Latest assistant message \S+ failed with )?(?:[A-Za-z][A-Za-z0-9_.]*Error ?[-:] ?)?/;

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Zero-width and bidi controls can disguise text and links. */
function isInvisibleFormatChar(code: number): boolean {
  return (
    (code >= 0x200b && code <= 0x200f) ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x2069) ||
    code === 0xfeff
  );
}

/** Provider text must not carry terminal escapes or other control bytes into the UI. */
function withoutControlChars(value: string): string {
  let result = '';
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (isInvisibleFormatChar(code)) continue;
    result += code < 0x20 || (code >= 0x7f && code <= 0x9f) ? ' ' : char;
  }
  return result;
}

function plainText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = withoutControlChars(value).replace(/\s+/g, ' ').trim();
  if (!text) return undefined;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** GetTok's message wording for each window; its text calls the paid period "monthly". */
const WINDOW_WORDING: Record<RuntimePlanLimitWindow, string> = {
  paid_period: 'monthly',
  weekly: 'weekly',
  daily: 'daily',
};

/** Structured `window` uses the status API names; message text uses `WINDOW_WORDING`. */
function normalizeWindow(value: unknown): RuntimePlanLimitWindow | undefined {
  if (typeof value !== 'string') return undefined;
  const window = value.trim().toLowerCase();
  if (window === 'paid_period' || window === 'weekly' || window === 'daily') return window;
  return window === 'monthly' ? 'paid_period' : undefined;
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

/** GetTok's cabinet link (`/subscriptions?intent=upgrade`) attributes a bare usage-limit message. */
function isGetTokUpgradeLink(value: string | undefined): boolean {
  if (!value) return false;
  const url = new URL(value);
  return (
    url.pathname === GETTOK_UPGRADE_PATH && url.searchParams.get('intent') === GETTOK_UPGRADE_INTENT
  );
}

/**
 * GetTok's cabinet link wins wherever it is; otherwise only a link that follows
 * "upgrade" wording. Any other URL (an API endpoint in a wrapper line, say) is
 * not an upgrade page, so main opens its own fallback page instead.
 */
function urlFromText(text: string): string | undefined {
  const urls = [...text.matchAll(URL_PATTERN)]
    .filter((match) => match[0].length <= MAX_URL_CHARS)
    .flatMap((match) => {
      const url = normalizeUrl(withoutTrailingPunctuation(match[0]));
      return url ? [{ url, index: match.index }] : [];
    });
  const cabinetLink = urls.find((candidate) => isGetTokUpgradeLink(candidate.url));
  if (cabinetLink) return cabinetLink.url;
  const upgradeIndex = text.toLowerCase().indexOf('upgrade');
  return upgradeIndex >= 0
    ? urls.find((candidate) => candidate.index > upgradeIndex)?.url
    : undefined;
}

function timestampAfter(text: string, pattern: RegExp): string | undefined {
  const marker = pattern.exec(text);
  if (!marker) return undefined;
  const start = marker.index + marker[0].length;
  return normalizeTimestamp(RESET_TIMESTAMP.exec(text.slice(start, start + 48))?.[0]);
}

function textDetail(text: string): string | undefined {
  if (text.includes('{')) return undefined;
  return plainText(text.trim().replace(RUNTIME_ERROR_PREFIX, ''), MAX_DETAIL_CHARS);
}

/**
 * Recognizes GetTok's exhausted-allowance error in whatever form survives the
 * runtime: the structured OpenAI-style body, only its human message (attributed
 * by the `/subscriptions?intent=upgrade` link), or our own summary. Returns null
 * for the 429 capacity refusal, for older servers' generic `USAGE_LIMIT_EXCEEDED`
 * and for other providers' quota errors.
 */
export function parseGetTokPlanLimitError(
  text: string | null | undefined
): RuntimePlanLimit | null {
  if (typeof text !== 'string' || !text) return null;
  const scan = text.length > MAX_SCAN_CHARS ? text.slice(0, MAX_SCAN_CHARS) : text;
  const flat = withoutControlChars(scan).replace(/\s+/g, ' ');
  const lower = flat.toLowerCase();
  const hasCode = lower.includes(GETTOK_ALLOWANCE_EXHAUSTED_CODE);
  if (
    !hasCode &&
    (!lower.includes(USAGE_LIMIT_PHRASE) || lower.includes(GETTOK_CAPACITY_REFUSAL_CODE))
  )
    return null;
  const summary = hasCode ? null : SUMMARY_PHRASE.exec(flat);
  const windowPhrase = WINDOW_PHRASE.exec(flat);
  const textUrl = urlFromText(flat);
  if (!hasCode && !summary && !(windowPhrase && isGetTokUpgradeLink(textUrl))) return null;

  const record = hasCode ? findStructuredError(scan) : null;
  const details = isRecord(record?.gettok) ? record.gettok : {};
  const plan = isRecord(details.plan) ? details.plan.name : undefined;
  const textPlan = summary ? summary[1] : GATEWAY_PLAN_PHRASE.exec(flat)?.[1];
  const planLimit: RuntimePlanLimit = { source: 'gettok' };
  const window =
    normalizeWindow(details.window) ?? normalizeWindow(windowPhrase?.[1] ?? summary?.[2]);
  const resetsAt = normalizeTimestamp(details.resets_at) ?? timestampAfter(flat, RESET_MARKER);
  const periodEndsAt =
    normalizeTimestamp(details.period_ends_at) ?? timestampAfter(flat, PERIOD_END_MARKER);
  const planName = plainText(plan, MAX_PLAN_CHARS) ?? plainText(textPlan, MAX_PLAN_CHARS);
  const upgradeUrl = normalizeUrl(details.upgrade_url) ?? textUrl;
  // Our own summary is not GetTok's wording, so it never fills "details".
  const detail =
    plainText(record?.message, MAX_DETAIL_CHARS) ?? (summary ? undefined : textDetail(flat));
  if (window) planLimit.window = window;
  if (resetsAt) planLimit.resetsAt = resetsAt;
  if (periodEndsAt) planLimit.periodEndsAt = periodEndsAt;
  if (planName) planLimit.planName = planName;
  if (upgradeUrl) planLimit.upgradeUrl = upgradeUrl;
  if (detail) planLimit.detail = detail;
  return planLimit;
}

function utcMinute(timestamp: string): string {
  return `${timestamp.slice(0, 16).replace('T', ' ')} UTC`;
}

/** The earliest known end of the block: a refill, otherwise the paid period end. */
function blockEndSentence(limit: RuntimePlanLimit): string {
  if (limit.resetsAt) return ` Resets at ${utcMinute(limit.resetsAt)}.`;
  if (limit.periodEndsAt) return ` Paid period ends at ${utcMinute(limit.periodEndsAt)}.`;
  return '';
}

/**
 * Deterministic English summary for diagnostics and member tooltips; the team
 * notice localizes its own copy. Runtime diagnostics travel as strings, so the
 * summary keeps the upgrade link and re-parses to the same window, plan, link
 * and block end (the reset, or the paid period end when no reset is known).
 * Tooltips pass `link: false`.
 */
export function formatGetTokPlanLimitSummary(
  limit: RuntimePlanLimit,
  options: { link?: boolean } = {}
): string {
  const plan = limit.planName ? `Agent Teams AI ${limit.planName} plan` : 'Agent Teams AI plan';
  const window = limit.window ? `${WINDOW_WORDING[limit.window]} ` : '';
  const link =
    options.link !== false && limit.upgradeUrl && limit.upgradeUrl.length <= MAX_SUMMARY_LINK_CHARS
      ? `: ${limit.upgradeUrl}`
      : '.';
  return `${plan}: ${window}usage limit exceeded.${blockEndSentence(limit)} Upgrade your Agent Teams AI subscription to continue${link}`;
}
