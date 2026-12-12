/**
 * nativeLifecycle.mts projects OpenCode logfmt into bounded lifecycle evidence.
 * Native errors can contain request headers, response bodies, and prompts, so
 * diagnostics select fixed error names and admission codes instead of copying
 * messages. Numeric HTTP status observations describe the failed request without
 * retaining its URL or payload. These observations help locate a failure and
 * never prove successful completion or authorize a runtime operation.
 *
 * Run and session identities become local ordinals so events can be correlated
 * within one receipt. Input, event counts, and identity maps remain bounded;
 * malformed records are omitted while truncation and ignored counts remain
 * visible to readers interpreting an incomplete log.
 */
type Fields = Record<string, string>;
// Only these fixed native error names and GetTok admission codes may enter receipts.
const errorClasses = [
  'AI_APICallError',
  'AI_RetryError',
  'AI_NoSuchModelError',
  'AI_UnsupportedFunctionalityError',
  'AI_InvalidPromptError',
  'AI_InvalidArgumentError',
  'AI_LoadAPIKeyError',
  'AI_UnsupportedModelVersionError',
  'AI_TypeValidationError',
  'ProviderModelNotFoundError',
  'ZodError',
  'APIError',
  'TypeError',
  'AbortError',
  'Error',
] as const;
const admissionCodes = [
  'NATIVE_CONNECTION_REQUIRED',
  'NATIVE_GRANT_UNAVAILABLE',
  'NATIVE_PROFILE_UNSUPPORTED',
  'NATIVE_PERIOD_UNAVAILABLE',
  'NATIVE_ALLOWANCE_UNAVAILABLE',
  'NATIVE_REQUEST_UNSUPPORTED',
  'USAGE_LIMIT_EXCEEDED',
  'native_subscription_allowance_exhausted',
] as const;
const labels = {
  'creating instance': 'instance_create',
  'reloading instance': 'instance_reload',
  'disposing instance': 'instance_dispose',
  'disposing all instances': 'instances_dispose_all',
  'llm runtime selected': 'llm_runtime_selected',
  'exiting loop': 'session_loop_exit_observed',
  cancel: 'session_cancel_requested',
  'stream error': 'llm_stream_error',
  'prompt_async failed': 'async_prompt_error',
  'MCP connection closed': 'mcp_connection_closed',
} as const;
type Milestone =
  | (typeof labels)[keyof typeof labels]
  | 'session_created_observed'
  | 'session_loop'
  | 'session_process'
  | 'session_process_error'
  | 'llm_stream_start';
interface Event {
  event: Milestone;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  run: number | null;
  session: number | null;
  runtime: 'native' | 'ai-sdk' | null;
  step: number | null;
  errorClass: (typeof errorClasses)[number] | null; // Fixed native error name.
  httpStatus: number | null; // Observed HTTP status code.
  admissionCode: (typeof admissionCodes)[number] | null; // Fixed GetTok refusal code.
  requestValuesBytes: number | null; // Serialized SDK request bytes.
  maxCompletionTokens: number | null; // SDK total completion limit.
  maxTokens: number | null; // SDK legacy output limit.
  toolCount: number | null; // SDK request tool count.
}

/**
 * asErrorRecord narrows parsed JSON to an ordinary record without accepting arrays.
 */
function asErrorRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * parseErrorRecord accepts only a complete JSON object from one bounded log field.
 */
function parseErrorRecord(value: string | undefined): Record<string, unknown> | null {
  if (!value) return null;
  try {
    return asErrorRecord(JSON.parse(value) as unknown);
  } catch {
    return null;
  }
}

/**
 * leadingErrorClass recognizes only an allowlisted error name at the start of a wrapper string.
 */
function leadingErrorClass(value: unknown): (typeof errorClasses)[number] | null {
  if (typeof value !== 'string') return null;
  const candidate = /^([A-Za-z][A-Za-z0-9_]*)(?::|\s|$)/.exec(value.trimStart())?.[1];
  return candidate !== undefined && (errorClasses as readonly string[]).includes(candidate)
    ? (candidate as (typeof errorClasses)[number])
    : null;
}

/**
 * nativeFailureFields extracts finite facts from structured errors and one fixed leading class.
 * Status, admission code and request measurements come only from structured fields; raw messages never enter the projection.
 */
function nativeFailureFields(data: Fields) {
  const root = data.level === 'ERROR' ? parseErrorRecord(data.error) : null;
  const flattened = data.level === 'ERROR' ? parseErrorRecord(data['error.error']) : null;
  const candidates = [
    asErrorRecord(root?.error),
    root,
    asErrorRecord(flattened?.error),
    flattened,
  ];
  const structured = candidates.find(
    (candidate) =>
      candidate !== null &&
      ['name', 'statusCode', 'status', 'requestBodyValues', 'responseBody'].some((key) =>
        Object.hasOwn(candidate, key)
      )
  ) ?? null;
  const responseBody = structured?.responseBody;
  const response =
    typeof responseBody === 'string'
      ? parseErrorRecord(responseBody)
      : asErrorRecord(responseBody);
  const responseError = asErrorRecord(response?.error);
  const name = structured?.name;
  const status = structured?.statusCode ?? structured?.status;
  const code = responseError?.code;
  const request = asErrorRecord(structured?.requestBodyValues);
  const httpStatus =
    typeof status === 'number' &&
    Number.isSafeInteger(status) &&
    status >= 100 &&
    status <= 599
      ? status
      : null;
  const errorClass =
    typeof name === 'string'
      ? (errorClasses as readonly string[]).includes(name)
        ? (name as (typeof errorClasses)[number])
        : null
      : data.level === 'ERROR'
        ? [root?.error, flattened?.error, data['error.error'], data.stack, data.error]
            .map(leadingErrorClass)
            .find((candidate) => candidate !== null) ?? null
        : null;
  const admissionCode =
    typeof code === 'string' && (admissionCodes as readonly string[]).includes(code)
      ? (code as (typeof admissionCodes)[number])
      : null;
  let requestValuesBytes: number | null = null;
  let maxCompletionTokens: number | null = null;
  let maxTokens: number | null = null;
  let toolCount: number | null = null;
  if (request) {
    requestValuesBytes = Buffer.byteLength(JSON.stringify(request), 'utf8');
    maxCompletionTokens =
      typeof request.max_completion_tokens === 'number' &&
      Number.isSafeInteger(request.max_completion_tokens)
        ? request.max_completion_tokens
        : null;
    maxTokens =
      typeof request.max_tokens === 'number' && Number.isSafeInteger(request.max_tokens)
        ? request.max_tokens
        : null;
    toolCount = Array.isArray(request.tools) ? request.tools.length : null;
  }
  return {
    errorClass,
    httpStatus,
    admissionCode,
    requestValuesBytes,
    maxCompletionTokens,
    maxTokens,
    toolCount,
  };
}

function fields(line: string): Fields | null {
  if (line.length > 16_384) return null;
  const result: Fields = Object.create(null) as Fields;
  const token = /([A-Za-z0-9_.-]+)=("(?:[^"\\]|\\.)*"|[^\s"]+)/y;
  let offset = 0;
  while (offset < line.length) {
    token.lastIndex = offset;
    const match = token.exec(line);
    if (!match || Object.hasOwn(result, match[1])) return null;
    try {
      result[match[1]] = match[2].startsWith('"') ? (JSON.parse(match[2]) as string) : match[2];
    } catch {
      return null;
    }
    offset = token.lastIndex;
    if (offset < line.length && line[offset] !== ' ') return null;
    while (line[offset] === ' ') offset++;
  }
  return result;
}
const sessionIdentity = (value: string | undefined) =>
  typeof value === 'string' && /^ses_[A-Za-z0-9]{1,80}$/.test(value) ? value : null;
function milestone(data: Fields): Milestone | null {
  const label = data.message,
    hasSession = sessionIdentity(data['session.id']) !== null;
  if (
    label === 'created' &&
    sessionIdentity(data.id) &&
    /^\d{10,16}$/.test(data['time.created'] ?? '')
  )
    return 'session_created_observed';
  if (label === 'loop' && hasSession) return 'session_loop';
  if (label === 'process' && hasSession && /^msg_[A-Za-z0-9]{1,80}$/.test(data.messageID ?? ''))
    return data.level === 'ERROR' ? 'session_process_error' : 'session_process';
  if (label === 'stream' && hasSession && data.providerID && data.modelID)
    return 'llm_stream_start';
  if (['cancel', 'exiting loop'].includes(label) && !hasSession) return null;
  return Object.hasOwn(labels, label) ? labels[label as keyof typeof labels] : null;
}
/**
 * nativeLifecycleSummary returns finite milestones and error facts for an owned
 * native log. Missing milestones do not prove inactivity because the native
 * logger batches writes. Run and session ordinals correlate only records in
 * this summary; they cannot identify or control a process. Malformed lines and
 * records beyond the evidence bounds are omitted, with counts exposing the
 * resulting gaps. Error details remain diagnostic observations rather than
 * acceptance or completion evidence.
 */
export function nativeLifecycleSummary(source: string) {
  const events: Event[] = [];
  const runs = new Map<string, number>(),
    sessions = new Map<string, number>();
  const ordinal = (map: Map<string, number>, key: string | null | undefined) => {
    if (!key || key.length > 128) return null;
    if (!map.has(key) && map.size < 64) map.set(key, map.size + 1);
    return map.get(key) ?? null;
  };
  let ignoredLines = 0,
    limitReached = source.length > 524_288;
  const start = Math.max(0, source.length - 524_288);
  const boundedSource = source.slice(start);
  const startsAtLineBoundary = start === 0 || source[start - 1] === '\n';
  const lines = boundedSource.split('\n');
  if (!startsAtLineBoundary) lines.shift();
  for (const line of lines.slice(-4096)) {
    if (!line) continue;
    const data = fields(line),
      timestamp = data?.timestamp,
      level = data?.level;
    const event = data && milestone(data);
    if (
      !data ||
      !event ||
      !timestamp ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(timestamp) ||
      !Number.isFinite(Date.parse(timestamp)) ||
      new Date(timestamp).toISOString() !== timestamp ||
      !['INFO', 'WARN', 'ERROR'].includes(level ?? '')
    ) {
      ignoredLines++;
      continue;
    }
    if (events.length >= 256) {
      limitReached = true;
      events.shift();
    }
    const step = data.step && /^\d{1,6}$/.test(data.step) ? Number(data.step) : null;
    events.push({
      event,
      timestamp,
      level: level as Event['level'],
      run: ordinal(runs, data.run),
      session: ordinal(
        sessions,
        sessionIdentity(data['session.id']) ??
          (event === 'session_created_observed' ? sessionIdentity(data.id) : null)
      ),
      runtime:
        event === 'llm_runtime_selected' && ['native', 'ai-sdk'].includes(data['llm.runtime'])
          ? (data['llm.runtime'] as Event['runtime'])
          : null,
      step: event === 'session_loop' ? step : null,
      ...nativeFailureFields(data),
    });
  }
  return {
    diagnosticOnly: true,
    completionProven: false,
    events,
    ignoredLines,
    truncated: limitReached || lines.length > 4096,
  };
}
