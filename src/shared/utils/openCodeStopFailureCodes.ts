export const OPEN_CODE_STOP_FAILURE_CODES = [
  'opencode_stop_identity_changed',
  'opencode_stop_status_unconfirmed',
  'opencode_stop_abort_rejected',
  'opencode_stop_deadline',
  'opencode_stop_compensation_failed',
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

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

/** Finite diagnostics only: never forward native/provider message text. */
export function openCodeStopFailureCodes(diagnostics: unknown): string[] {
  const codes = stringList(diagnostics).flatMap((row) => {
    const code = /^(?:info:|warning:|error:|stop_failure_code:)([a-z_]+)(?::|$)/.exec(row)?.[1];
    if (!code) return [];
    return OPEN_CODE_STOP_FAILURE_CODES.some((known) => known === code) ? [code] : [];
  });
  return [...new Set(codes)];
}
