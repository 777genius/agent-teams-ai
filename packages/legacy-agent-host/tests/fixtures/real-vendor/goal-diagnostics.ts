import { redactDiagnosticAssignments } from '../../../dist/diagnostics/redactDiagnosticAssignments.js';
import { sanitizeRuntimeDiagnosticText } from '../../../dist/diagnostics/runtimeDiagnosticText.js';
import { validateCommandEntry } from '../../../dist/team/commandEntries.js';
import { GOAL_PROPOSAL_HOLD_REASONS } from '../../../dist/team/goalProposalHold.js';

import type { RuntimeActivityRecord } from '../../../dist/runtime/activityContracts.js';
import type { TeamCommandEntry } from '../../../dist/team/commandEntries.js';

const TRANSPORT_KEYS = [
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY',
  'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy',
  'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS',
] as const;

/** Goal TEST only: copy existing transport settings, including intentional empty values. */
export function goalTransportEnvironment(source: Readonly<Record<string, string | undefined>>) {
  const selected: Record<string, string> = {};
  for (const key of TRANSPORT_KEYS) {
    const value = source[key];
    if (Object.hasOwn(source, key) && typeof value === 'string') selected[key] = value;
  }
  return selected;
}

export const GOAL_DIAGNOSTIC_LIMITS = Object.freeze({
  sourceEvents: 256, events: 32, sourceTextBytes: 32 * 1024, text: 1024, bytes: 16 * 1024,
});
const privateKey = (key: string) => /api[_-]?key|auth|token|secret|password|credential|cookie|private[_-]?key/i.test(key);
const REPORT_CODES = new Set([
  'accepted', 'team_runtime_inactive', 'member_runtime_inactive', 'superseded', 'goal_wait_unavailable',
  'reserved_or_invalid_member', 'identity_mismatch', 'member_inactive', 'stale_fingerprint',
  'identity_untrusted', 'invalid_report_token', 'foreign_task_id',
  'caught_up_rejected_actionable_items_exist', 'still_working_rejected_agenda_empty',
  'blocked_without_evidence', 'report_lease_expired',
]);
const identifier = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 256
  ? sanitizeRuntimeDiagnosticText(value, 256) : undefined;
// Native/MCP tool names only (for example mcp__team__task_create, apply_patch); never arguments.
const TOOL_NAME = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/u;
const toolName = (value: unknown) => typeof value === 'string' && TOOL_NAME.test(value) ? value : undefined;
// Closed Team MCP refusal codes and receipt phases emitted by the Host itself.
const TOOL_CODES = new Set(['invalid', 'conflict', 'forbidden', 'hold', 'busy', 'unsupported', 'output-limit', 'internal']);
const TOOL_PHASES = new Set(['prepared', 'applying', 'completed', 'rejected', 'held']);
const HOLD_REASONS: ReadonlySet<string> = new Set(GOAL_PROPOSAL_HOLD_REASONS);
const plainObject = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

/** Project only a Host-owned closed-list outcome from one tool result; result text never leaves. */
function toolOutcome(content: unknown): { code?: string; reason?: string; phase?: string } {
  let value = content;
  for (let depth = 0; depth < 4; depth++) {
    if (typeof value === 'string') {
      if (Buffer.byteLength(value) > GOAL_DIAGNOSTIC_LIMITS.sourceTextBytes) return {};
      try { value = JSON.parse(value); } catch { return {}; }
    } else if (Array.isArray(value)) {
      const first = plainObject(value[0]);
      value = first?.type === 'text' ? first.text : undefined;
    } else {
      const row = plainObject(value);
      if (!row) return {};
      if (row.structuredContent !== undefined) value = row.structuredContent;
      else if (row.content !== undefined && row.error === undefined && row.phase === undefined) value = row.content;
      else {
        const { code, reason } = plainObject(row.error) ?? {};
        const phase = typeof row.phase === 'string' ? row.phase : plainObject(row.result)?.phase;
        return {
          ...(typeof code === 'string' && TOOL_CODES.has(code) ? { code } : {}),
          ...(code === 'hold' && typeof reason === 'string' && HOLD_REASONS.has(reason) ? { reason } : {}),
          ...(typeof phase === 'string' && TOOL_PHASES.has(phase) ? { phase } : {}),
        };
      }
    }
  }
  return {};
}

const GOAL_PROPOSAL_LINE = 'legacy-agent-host: goal-proposal ';
const GOAL_PROPOSAL_REASONS_RETAINED = 64;

/**
 * Closed hold reasons from the Host's own goal-proposal stderr lines, in order.
 * No other Host diagnostic text is copied; a hold without a proposal reason is 'unspecified'.
 */
export function goalProposalHoldDiagnostics(hostStderr: string) {
  let holds = 0;
  const reasons: string[] = [];
  for (const line of hostStderr.split('\n')) {
    if (!line.startsWith(GOAL_PROPOSAL_LINE)) continue;
    let row: Record<string, unknown> | undefined;
    try { row = plainObject(JSON.parse(line.slice(GOAL_PROPOSAL_LINE.length))); } catch { row = undefined; }
    if (row?.outcome !== 'hold') continue;
    holds++;
    if (reasons.length < GOAL_PROPOSAL_REASONS_RETAINED)
      reasons.push(row.reason === undefined ? 'unspecified'
        : typeof row.reason === 'string' && HOLD_REASONS.has(row.reason) ? row.reason : 'unknown');
  }
  return { holds, reasons, truncated: holds > reasons.length };
}

function workSyncDiagnostics(entry: Extract<TeamCommandEntry, { family: 'work-sync' }>) {
  const result = entry.operation === 'report' && entry.phase === 'completed' && entry.result &&
    typeof entry.result === 'object' && !Array.isArray(entry.result) ? entry.result : undefined;
  return {
    sourceInputId: identifier(entry.nativeInput.original.inputId),
    sourceOperationRef: identifier(entry.nativeInput.original.operationRef),
    sourceMemberId: identifier(entry.nativeInput.team.source.memberId),
    ...(typeof result?.accepted === 'boolean' ? { accepted: result.accepted } : {}),
    ...(result?.code === undefined ? {} : {
      code: typeof result.code === 'string' && REPORT_CODES.has(result.code) ? result.code : 'unknown',
    }),
  };
}

/** The original directory contains multiple command families, including Work Sync status/report. */
export function goalTeamCommandDiagnostics(originals: readonly TeamCommandEntry[]) {
  const entries = originals.map(validateCommandEntry);
  return {
    commandCount: entries.length,
    commands: entries.slice(0, 128).map(entry => ({
      commandId: entry.commandId,
      phase: entry.phase,
      ...('family' in entry ? {
        family: entry.family,
        ...(entry.family === 'work-sync' || entry.family === 'process' || entry.family === 'lifecycle'
          ? { operation: entry.operation } : {}),
        ...(entry.family === 'review' ? { method: entry.method } : {}),
        ...(entry.family === 'work-sync' ? workSyncDiagnostics(entry) : {}),
      } : {
        family: 'product', operation: entry.command.operation,
        inputId: entry.effects.deliveryId, memberId: entry.deliveryBinding?.memberId,
      }),
    })),
    truncated: entries.length > 128,
  };
}

/** Read after original Host cleanup under its existing Runtime fence; never a native request. */
export function goalRuntimeDiagnostics(
  record: Pick<RuntimeActivityRecord, 'sequence' | 'events'> | undefined,
  heldPrivateValues: readonly string[] = [],
) {
  if (!record) return { status: 'absent' as const, truncated: false, events: [] };
  const limits = GOAL_DIAGNOSTIC_LIMITS;
  let truncated = record.events.length > limits.sourceEvents || (record.events[0]?.sequence ?? 1) > 1;
  const text = (value: unknown, limit: number = limits.text): string | undefined => {
    if (typeof value !== 'string') return undefined;
    if (Buffer.byteLength(value) > limits.sourceTextBytes) {
      truncated = true;
      return '[oversized diagnostic omitted]';
    }
    // Native stderr was already sanitized by its owner. Mask held transport values
    // and use the existing assignment parser again before clipping the public receipt.
    let selected = value;
    for (const secret of heldPrivateValues) if (secret) selected = selected.replaceAll(secret, '[redacted]');
    const safe = sanitizeRuntimeDiagnosticText(redactDiagnosticAssignments(selected, privateKey), limits.sourceTextBytes);
    if (safe && safe.length > limit) truncated = true;
    return sanitizeRuntimeDiagnosticText(safe, limit);
  };
  const events: Record<string, unknown>[] = [];
  let bytes = 512; // Reserve the small receipt envelope as well as event separators.
  for (let index = record.events.length - 1; index >= Math.max(0, record.events.length - limits.sourceEvents); index--) {
    const event = record.events[index]!, source = event.data;
    let data: Record<string, unknown>;
    if (source.kind === 'process-output' && source.stream === 'stderr')
      data = { kind: source.kind, stream: 'stderr', text: text(source.text) };
    else if (source.kind === 'diagnostic') data = { kind: source.kind, code: text(source.code, 128) };
    else if (source.kind === 'result') data = { kind: source.kind, code: text(source.code, 128),
      outcome: typeof source.outcome === 'string' && ['succeeded', 'failed', 'cancelled', 'unknown'].includes(source.outcome)
        ? source.outcome : undefined };
    else if (source.kind === 'gap') data = { kind: source.kind, reason: text(source.reason, 128) };
    else if (source.kind === 'tool' && toolName(source.name))
      data = { kind: source.kind, toolRef: identifier(source.toolRef), name: source.name };
    else if (source.kind === 'tool-result' && typeof source.isError === 'boolean')
      data = { kind: source.kind, toolRef: identifier(source.toolRef), isError: source.isError, ...toolOutcome(source.content) };
    else if (source.kind === 'interaction' && ['permission', 'question'].includes(String(plainObject(source.request)?.kind))) {
      const request = plainObject(source.request)!;
      data = { kind: source.kind, requestKind: request.kind,
        ...(request.kind === 'permission' && toolName(request.tool) ? { tool: request.tool } : {}) };
    }
    else continue; // Never copy model text, tool arguments/results, interaction input or arbitrary configuration.
    const selected = { sequence: event.sequence, observedAt: text(event.observedAt, 128),
      inputId: text(event.inputId, 128), operationRef: text(event.operationRef, 128), data };
    const size = Buffer.byteLength(JSON.stringify(selected)) + 1;
    if (events.length === limits.events || bytes + size > limits.bytes) { truncated = true; break; }
    events.unshift(selected);
    bytes += size;
  }
  return { status: 'available' as const, sequence: record.sequence,
    retainedFrom: record.events[0]?.sequence, truncated, events };
}
