/** Finite milestones from pinned OpenCode 1.19.5 logfmt; never raw log data. */
type Fields = Record<string, string>;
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
/** Missing milestones do not prove inactivity: the native logger batches writes. */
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
