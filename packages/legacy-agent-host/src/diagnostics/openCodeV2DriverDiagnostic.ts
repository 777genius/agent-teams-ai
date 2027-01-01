import { channel } from 'node:diagnostics_channel';
import { writeHostDiagnosticLine } from './writeHostDiagnosticLine.js';

/** Closed reason vocabulary the pinned V2 driver publishes; anything else is dropped. */
const readCutReasons = new Set([
  'deadline',
  'cleanup_unknown',
  'native_read_cleanup_unknown',
  'invalid_native_read_response',
  'invalid_native_read_json',
  'native_session_binding_mismatch',
  'invalid_native_envelope',
  'invalid_native_page',
  'invalid_native_model',
  'invalid_native_position',
  'invalid_native_identity',
  'incomplete_native_log',
  'incomplete_native_transcript',
  'native_cut_byte_budget',
  'frame_limit',
  'body_limit',
  'transport_failure',
  'authority_mismatch',
  'disposed',
  'media_type',
  'http_failure',
  'mutable_native_readback',
  'unknown',
]);
const readCutStages = new Set([
  'before-session',
  'before-log',
  'messages',
  'comparison',
  'after-log',
  'after-session',
]);
const closeFailureStages = new Set(['original-work', 'protocol-dispose', 'confirm-stopped']);
const closeFailureOutcomes = new Set(['unconfirmed', 'threw']);
const MAX_LINES = 32;
let written = 0;

/**
 * A failed native cut read or close is what turns a V2 member's turn into `result: unknown`
 * without naming why. Only the closed stage/reason pair of the original failure is reported.
 */
export function reportOpenCodeV2ReadCutFailure(
  value: unknown,
  write: (line: string) => unknown = writeHostDiagnosticLine
): void {
  try {
    if (written >= MAX_LINES || !value || typeof value !== 'object') return;
    const row = value as {
      stage?: unknown;
      reason?: unknown;
      finalReason?: unknown;
      elapsedMs?: unknown;
      deadlineExpired?: unknown;
      aborted?: unknown;
    };
    const closed = (field: unknown) =>
      typeof field === 'string' && readCutReasons.has(field) ? field : 'unknown';
    if (typeof row.stage !== 'string' || !readCutStages.has(row.stage)) return;
    const elapsedMs =
      typeof row.elapsedMs === 'number' && Number.isFinite(row.elapsedMs)
        ? Math.max(0, Math.min(60_000, Math.round(row.elapsedMs)))
        : null;
    written += 1;
    write(
      `legacy-agent-host: opencode-v2-read-cut ${JSON.stringify({
        stage: row.stage,
        reason: closed(row.reason),
        finalReason: closed(row.finalReason),
        elapsedMs,
        deadlineExpired: row.deadlineExpired === true,
        aborted: row.aborted === true,
      })}\n`
    );
  } catch {
    /* A diagnostic sink failure never changes the original read fate. */
  }
}

export function reportOpenCodeV2DriverCloseFailure(
  value: unknown,
  write: (line: string) => unknown = writeHostDiagnosticLine
): void {
  try {
    if (written >= MAX_LINES || !value || typeof value !== 'object') return;
    const row = value as { stage?: unknown; outcome?: unknown };
    if (typeof row.stage !== 'string' || !closeFailureStages.has(row.stage)) return;
    if (typeof row.outcome !== 'string' || !closeFailureOutcomes.has(row.outcome)) return;
    written += 1;
    write(
      `legacy-agent-host: opencode-v2-driver-close ${JSON.stringify({
        stage: row.stage,
        outcome: row.outcome,
      })}\n`
    );
  } catch {
    /* A diagnostic sink failure never changes the original close receipt. */
  }
}

/** The V2 driver publishes these channels even when no consumer listens. */
export function subscribeOpenCodeV2DriverDiagnostics(): void {
  try {
    channel('agent-teams:opencode-v2:read-cut-failed').subscribe(reportOpenCodeV2ReadCutFailure);
    channel('agent-teams:opencode-v2:driver-close-failed').subscribe(
      reportOpenCodeV2DriverCloseFailure
    );
  } catch {
    /* Diagnostics stay optional. */
  }
}
