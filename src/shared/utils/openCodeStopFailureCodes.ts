export const OPEN_CODE_STOP_FAILURE_CODES = [
  'opencode_stop_identity_changed',
  'opencode_stop_status_unconfirmed',
  'opencode_stop_abort_rejected',
  'opencode_stop_deadline',
  'opencode_stop_compensation_failed',
  'opencode_stop_session_read_failed',
  'opencode_stop_observer_connect_failed',
  'opencode_stop_abort_failed',
  'opencode_stop_status_read_failed',
  'opencode_stop_idle_wait_failed',
  'opencode_stop_lease_release_failed',
  'opencode_stop_terminal_cas_failed',
  'opencode_stop_observer_dispose_failed',
  'opencode_stop_native_custody_unavailable',
  'opencode_stop_native_custody_cancelled',
  'opencode_stop_native_custody_reconnect_refused',
  'opencode_stop_native_custody_response_failed',
  'opencode_stop_request_failed',
  'opencode_stop_abort_request_timeout',
  'opencode_stop_status_request_timeout',
  'opencode_stop_event_http_error',
  'opencode_stop_event_connect_failed',
  'opencode_stop_event_stream_unavailable',
  'opencode_stop_session_ownership_changed',
  'opencode_stop_host_ownership_unavailable',
  'opencode_stop_host_process_ownership_unavailable',
  'opencode_stop_host_ownership_changed',
  'opencode_stop_lease_release_unavailable',
  'opencode_stop_lease_release_unconfirmed',
  'unsupported_schema',
  'unsupported_command',
  'invalid_input',
  'runtime_not_ready',
  'provider_error',
  'timeout',
  'transport_watchdog_timeout',
  'contract_violation',
  'internal_error',
  'team_process_exit_unconfirmed',
  'primary_lane_ownership_mismatch',
  'provisioning_cancel_stop_unconfirmed',
  'prompt_delivery_ledger_error',
  'runtime_adapter_unavailable',
  'lane_ownership_changed_after_stop',
  'secondary_lane_stop_unconfirmed',
  'runtime_stop_unconfirmed',
  'regular_stop_rejected_unknown',
  'persistent_runtime_stop_unconfirmed_pane_kill_failed',
  'persistent_runtime_stop_unconfirmed_process_table_unreadable',
  'persistent_runtime_stop_unconfirmed_live_agent_processes',
] as const;

type StopFailureCode = (typeof OPEN_CODE_STOP_FAILURE_CODES)[number];

const nativeCustodyCodes = new Map<string, StopFailureCode>([
  ['native_custody_unavailable', 'opencode_stop_native_custody_unavailable'],
  ['native_custody_cancelled', 'opencode_stop_native_custody_cancelled'],
  ['native_custody_reconnect_refused', 'opencode_stop_native_custody_reconnect_refused'],
  ['native_custody_response_failed', 'opencode_stop_native_custody_response_failed'],
]);

// Exact messages from the pinned native Stop path, never message-derived code names.
const nativeStopCodes = new Map<string, StopFailureCode>([
  ...nativeCustodyCodes,
  ['OpenCode cleanup session ownership changed', 'opencode_stop_session_ownership_changed'],
  [
    'OpenCode cleanup requires persistent host ownership',
    'opencode_stop_host_ownership_unavailable',
  ],
  ['OpenCode cleanup host ownership is unavailable', 'opencode_stop_host_ownership_unavailable'],
  [
    'OpenCode cleanup host process ownership is unavailable',
    'opencode_stop_host_process_ownership_unavailable',
  ],
  [
    'OpenCode cleanup host ownership changed during process inspection',
    'opencode_stop_host_ownership_changed',
  ],
  [
    'OpenCode OAuth stop session identity changed before lease release',
    'opencode_stop_session_ownership_changed',
  ],
  [
    'OpenCode confirmed stop requires persistent lease release',
    'opencode_stop_lease_release_unavailable',
  ],
  [
    'OpenCode confirmed stop could not prove persistent lease release',
    'opencode_stop_lease_release_unconfirmed',
  ],
  [
    'OpenCode SSE endpoint /event returned no stream body',
    'opencode_stop_event_stream_unavailable',
  ],
  [
    'OpenCode SSE endpoint /event did not return text/event-stream',
    'opencode_stop_event_stream_unavailable',
  ],
]);

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

/** Finite diagnostics only: never forward native/provider message text. */
export function openCodeStopFailureCodes(diagnostics: unknown): string[] {
  const codes = stringList(diagnostics).flatMap((row) => {
    const code =
      /^(?:info:|warning:|error:|stop_failure_code:)([a-z_]+)(?::|$)/.exec(
        row.slice(0, 128)
      )?.[1] ?? row;
    if (OPEN_CODE_STOP_FAILURE_CODES.some((known) => known === code)) return [code];
    if (row.length > 4096 || /[\p{Cc}\u2028\u2029]/u.test(row)) return [];
    const nativeCode = nativeStopCodes.get(row);
    if (nativeCode) return [nativeCode];
    if (/^OpenCode request failed \([1-5][0-9]{2}\)$/.test(row))
      return ['opencode_stop_request_failed'];
    if (/^OpenCode request timed out after \d+ms for \/session\/[^/?#\s]+\/abort$/.test(row))
      return ['opencode_stop_abort_request_timeout'];
    if (/^OpenCode request timed out after \d+ms for \/session\/status$/.test(row))
      return ['opencode_stop_status_request_timeout'];
    if (/^OpenCode SSE endpoint \/event returned [1-5][0-9]{2} .*$/.test(row))
      return ['opencode_stop_event_http_error'];
    const eventFailure = /^OpenCode SSE failed to connect to \/event - (.+)$/.exec(row);
    if (eventFailure) {
      const custodyCode = nativeCustodyCodes.get(eventFailure[1]);
      return custodyCode
        ? ['opencode_stop_event_connect_failed', custodyCode]
        : ['opencode_stop_event_connect_failed'];
    }
    return [];
  });
  return [...new Set(codes)];
}
