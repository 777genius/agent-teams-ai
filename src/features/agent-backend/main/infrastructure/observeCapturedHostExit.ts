import {
  HOST_CLOSED_DIAGNOSTIC_PREFIX as CLOSED_PREFIX,
  HOST_FATAL_DIAGNOSTIC_PREFIX as FATAL_PREFIX,
} from '@agent-teams/legacy-agent-host/contracts';
import { boundedDiagnosticString } from '@shared/utils/diagnosticsRedaction';
import { createLogger } from '@shared/utils/logger';
import { redactSensitiveText } from '@shared/utils/sensitiveTextRedaction';

const TAIL_LINES = 8;
const TAIL_LINE_CHARS = 300;
const PARTIAL_LINE_BYTES = 4096;
// Team/run/member identities stay out of the durable log, like the existing Host decoders.
const IDENTITY =
  /\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32,})\b/gi;

type Scalar = string | number | boolean;
type Fields = Record<string, Scalar | Scalar[] | Record<string, Scalar>>;

/** Only bounded scalar fields from the Host's own exit lines; never arbitrary nested data. */
function parseExitLine(text: string): Fields | undefined {
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const fields: Fields = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>).slice(0, 16)) {
      if (!/^[A-Za-z]{1,32}$/.test(key)) continue;
      const scalar = (item: unknown): Scalar | undefined =>
        typeof item === 'number' || typeof item === 'boolean'
          ? item
          : typeof item === 'string'
            ? boundedDiagnosticString(
                redactSensitiveText(item).replace(IDENTITY, '[redacted]'),
                128
              )
            : undefined;
      if (Array.isArray(raw)) {
        fields[key] = raw.slice(0, 8).flatMap((item) => scalar(item) ?? []);
      } else if (raw && typeof raw === 'object') {
        const nested: Record<string, Scalar> = {};
        for (const [name, item] of Object.entries(raw as Record<string, unknown>).slice(0, 16)) {
          const parsed = /^[A-Za-z]{1,32}$/.test(name) ? scalar(item) : undefined;
          if (parsed !== undefined) nested[name] = parsed;
        }
        fields[key] = nested;
      } else {
        const parsed = scalar(raw);
        if (parsed !== undefined) fields[key] = parsed;
      }
    }
    return fields;
  } catch {
    return undefined;
  }
}

export interface CapturedHostExitObserver {
  stderr(chunk: Buffer): void;
  /** First Desktop-side transport failure; a later Host exit is its consequence. */
  failed(code: string): void;
  shutdownRequested(): void;
  closed(code: number | null, signal: NodeJS.Signals | null, pid: number | undefined): void;
}

/**
 * Passive record of one captured Host's stderr and exit. Every exit reaches the durable log
 * with exit code/signal, the Host's own close/fatal reason and a bounded, redacted stderr tail.
 */
export function createCapturedHostExitObserver(
  logger: Pick<ReturnType<typeof createLogger>, 'diagnostic'> = createLogger('Host:Exit')
): CapturedHostExitObserver {
  let partial = '';
  let tail: string[] = [];
  let hostClose: Fields | undefined;
  let fatal: Fields | undefined;
  let desktopFailure: string | undefined;
  let shutdownRequested = false;
  let reported = false;
  const line = (text: string): void => {
    if (text.startsWith(CLOSED_PREFIX)) hostClose = parseExitLine(text.slice(CLOSED_PREFIX.length));
    else if (text.startsWith(FATAL_PREFIX)) fatal = parseExitLine(text.slice(FATAL_PREFIX.length));
    const bounded = boundedDiagnosticString(
      redactSensitiveText(text).replace(IDENTITY, '[redacted]'),
      TAIL_LINE_CHARS
    );
    if (bounded) tail = [...tail, bounded].slice(-TAIL_LINES);
  };
  return {
    stderr(chunk: Buffer): void {
      try {
        const lines = (partial + chunk.toString('utf8')).split('\n');
        partial = (lines.pop() ?? '').slice(-PARTIAL_LINE_BYTES);
        for (const text of lines) line(text);
      } catch {
        /* Diagnostics never determine command outcomes. */
      }
    },
    failed(code: string): void {
      // Stream closure after a requested shutdown is its consequence, not a failure.
      if (!shutdownRequested) desktopFailure ??= code;
    },
    shutdownRequested(): void {
      shutdownRequested = true;
    },
    closed(code: number | null, signal: NodeJS.Signals | null, pid: number | undefined): void {
      if (reported) return;
      reported = true;
      try {
        if (partial) line(partial);
        // Desktop-requested stop (graceful, or its own SIGTERM/SIGKILL escalation) is expected.
        const expected = shutdownRequested && desktopFailure === undefined && fatal === undefined;
        const fields = {
          pid,
          code,
          signal,
          ...(desktopFailure ? { desktopFailure } : {}),
          ...(hostClose ? { hostClose } : {}),
          ...(fatal ? { fatal } : {}),
          stderrTail: tail,
        };
        // Durable-only: a lost Host is recorded without console noise in owned TEST crashes.
        logger.diagnostic(
          expected ? 'Captured Host exited' : 'Captured Host exited unexpectedly',
          fields
        );
      } catch {
        /* Diagnostics never determine command outcomes. */
      }
    },
  };
}
