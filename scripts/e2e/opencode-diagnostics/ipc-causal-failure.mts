import type { OpenCodeStopHandshakeMessageFamily } from '../../../src/shared/types/openCodeStopHandshakeFailure.ts';
import type { NativeCausalFailure } from '../opencode-native-team-port.ts';

export function projectIpcCausalFailure(value: unknown): NativeCausalFailure | null {
  const row = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  let candidate = value;
  let returnedDispatch = false;
  if (typeof value === 'string') {
    // Exact production diagnostic template; never classify a code embedded in raw text.
    const returned =
      value.length <= 1024
        ? /^error:(runtime_not_ready): OpenCode message bridge failed: ([A-Za-z_][A-Za-z0-9_]*)(?::([a-z_]+):([0-9]{1,10}))?(?: @native:([A-Za-z][A-Za-z0-9_]*))?$/.exec(
            value
          )
        : null;
    if (returned && (returned[4] === undefined || Number(returned[4]) <= 0xffffffff)) {
      returnedDispatch = true;
      candidate = {
        phase: 'dispatch',
        bridgeFailure: {
          kind: returned[1],
          sdkCode: returned[2],
          nativeOperation: returned[5],
          ...(returned[3] !== undefined ? { nativeStage: returned[3] } : {}),
          ...(returned[4] !== undefined ? { nativeErrno: Number(returned[4]) } : {}),
        },
      };
    } else {
      const marker = '\nOPENCODE_STOP_CAUSE_V1=';
      const index = value.lastIndexOf(marker);
      if (
        index < 0 ||
        !['team_stop_unconfirmed:', 'opencode_message_delivery_exception:'].some((prefix) =>
          value.slice(0, index).startsWith(prefix)
        )
      )
        return null;
      const encoded = value.slice(index + marker.length);
      if (encoded.length > 2048 || /[\r\n]/.test(encoded)) return null;
      try {
        candidate = JSON.parse(encoded);
      } catch {
        return null;
      }
    }
  }
  const input = row(candidate);
  const phases = [
    'manifest',
    'binding',
    'stop_ledger_lookup',
    'stop_recovery',
    'handshake',
    'handshake_validation',
    'lease_acquire',
    'stop_target',
    'ledger_begin',
    'dispatch',
    'failure_persistence',
    'result_validation',
    'stop_result_validation',
    'ledger_complete',
    'lease_release',
    'unclassified',
  ];
  const phase = phases.find((phase) => phase === input.phase);
  if (!phase) return null;
  const errno = (value: unknown) =>
    [
      'EACCES',
      'EPERM',
      'ENOENT',
      'ENOSPC',
      'EIO',
      'EROFS',
      'EEXIST',
      'ENOTDIR',
      'EISDIR',
      'EMFILE',
      'ENFILE',
      'EBUSY',
      'EINVAL',
      'ETIMEDOUT',
      'ECONNRESET',
      'ECONNREFUSED',
      'EPIPE',
      'ABORT_ERR',
      'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
    ].find((code) => code === value) ?? null;
  const own = (value: unknown, key: string): unknown => {
    try {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
    } catch {
      return undefined;
    }
  };
  const bridgeFailure = own(input, 'bridgeFailure');
  returnedDispatch ||= phase === 'dispatch' && bridgeFailure !== undefined;
  const handshake = returnedDispatch ? bridgeFailure : own(input, 'handshakeFailure');
  const handshakeKind = own(handshake, 'kind'),
    handshakeCode = own(handshake, 'sdkCode');
  const handshakeOperation = own(handshake, 'nativeOperation');
  const handshakeErrnoRaw = own(handshake, 'nativeErrno');
  const handshakeErrno =
    typeof handshakeErrnoRaw === 'number' &&
    Number.isInteger(handshakeErrnoRaw) &&
    handshakeErrnoRaw >= 0 &&
    handshakeErrnoRaw <= 0xffffffff
      ? handshakeErrnoRaw
      : undefined;
  const handshakeLockCode = (['ELOCKED', 'ECOMPROMISED'] as const).find(
    (value) => value === own(handshake, 'lockCode')
  );
  const handshakeLockCategory = (['registry', 'profile', 'startup', 'unknown'] as const).find(
    (value) => value === own(handshake, 'lockCategory')
  );
  const handshakeShape = (['code', 'lock_operation', 'unclassified'] as const).find(
    (value) => value === own(handshake, 'messageShape')
  );
  const handshakeFamily = (
    [
      'stop_authority_mismatch',
      'empty_lane_mismatch',
      'lane_authority_unavailable',
      'capability_snapshot_required',
      'run_authority_conflict',
      'run_authority_unavailable',
      'lifecycle_identifiers_required',
      'run_identity_required',
      'lane_scope_unavailable',
      'lane_scope_ambiguous',
      'lane_project_mismatch',
      'host_authority_ambiguous',
      'process_authority_ambiguous',
      'delivery_lane_stopped',
      'delivery_authority_required',
      'delivery_session_changed',
      'observation_launch_unavailable',
      'precondition_mismatch',
      'strict_launch_evidence',
      'strict_launch_model',
      'runtime_process_changed',
      'lock_operation',
      'lifecycle_rejection',
      'unclassified',
    ] as const satisfies readonly OpenCodeStopHandshakeMessageFamily[]
  ).find((value) => value === own(handshake, 'messageFamily'));
  const handshakeDigestRaw = own(handshake, 'messageDigest');
  const handshakeDigest =
    typeof handshakeDigestRaw === 'string' && /^[a-f0-9]{12}$/.test(handshakeDigestRaw)
      ? handshakeDigestRaw
      : undefined;
  const handshakeStageRaw = own(handshake, 'nativeStage');
  const nativeStage =
    typeof handshakeStageRaw === 'string' && /^[a-z_]{2,90}$/.test(handshakeStageRaw)
      ? handshakeStageRaw
      : undefined;
  const kind = [
    'unsupported_schema',
    'unsupported_command',
    'invalid_input',
    'runtime_not_ready',
    'provider_error',
    'timeout',
    'transport_watchdog_timeout',
    'contract_violation',
    'internal_error',
  ].find((value) => value === handshakeKind);
  const sdkCode = [
    'cleanup_unknown',
    'execution_cancelled',
    'execution_containment_dll_identity',
    'execution_containment_filesystem_denied',
    'execution_containment_helper_closed',
    'execution_containment_helper_failed',
    'execution_containment_helper_identity',
    'execution_containment_launcher_denied',
    'execution_containment_pipe_denied',
    'execution_containment_platform_pending',
    'execution_containment_profile_denied',
    'execution_containment_unavailable',
    'execution_containment_unqualified',
    'execution_identity_unknown',
    'execution_invalid_response',
    'execution_native_command_unknown',
    'execution_native_stdio_owner_unknown',
    'execution_native_timeout',
    'execution_native_unknown',
    'execution_owner_alias',
    'execution_owner_archive_identity_mismatch',
    'execution_owner_archive_path_mismatch',
    'execution_owner_archive_reopen_identity_mismatch',
    'execution_owner_archive_unknown',
    'execution_owner_local_volume_required',
    'execution_owner_metadata_budget',
    'execution_owner_metadata_changed',
    'execution_owner_metadata_invalid',
    'execution_owner_metadata_missing',
    'execution_owner_metadata_purpose_invalid',
    'execution_owner_not_private',
    'execution_owner_ntfs_required',
    'execution_owner_path_invalid',
    'execution_owner_prepared_invalid',
    'execution_owner_prepared_purpose_invalid',
    'execution_owner_read_only',
    'execution_owner_unknown',
    'execution_owner_write_through_pending',
    'execution_path_alias',
    'execution_probe',
    'execution_profile_changed',
    'execution_selected_auth_changed',
    'member_authority_ambiguous',
    'operation_timeout',
    'original_session_changed',
    'run_control_accept_timeout',
    'run_control_accept_unknown',
    'run_control_changed',
    'run_control_cleanup_unknown',
    'run_control_client_budget_exhausted',
    'run_control_config_budget',
    'run_control_config_identity',
    'run_control_connect_busy_timeout_expired',
    'run_control_connect_idle_expired',
    'run_control_connect_no_listener_expired',
    'run_control_connect_unknown',
    'run_control_connection_limit',
    'run_control_disconnected',
    'run_control_endpoint_changed',
    'run_control_foreign',
    'run_control_frame_invalid',
    'run_control_frame_oversize',
    'run_control_frame_too_large',
    'run_control_frame_utf8',
    'run_control_held_identity',
    'run_control_held_inputs',
    'run_control_hmac_unknown',
    'run_control_image_changed',
    'run_control_image_hash',
    'run_control_invalid',
    'run_control_listen_unknown',
    'run_control_native_pending',
    'run_control_native_unknown',
    'run_control_owner_identity',
    'run_control_package_peer_identity',
    'run_control_parent_birth',
    'run_control_parent_join',
    'run_control_path_alias',
    'run_control_peer_identity',
    'run_control_pipe_name',
    'run_control_pipe_security',
    'run_control_process_identity',
    'run_control_pump_failed',
    'run_control_pump_unknown',
    'run_control_read_unknown',
    'run_control_selection_budget',
    'run_control_selection_changed',
    'run_control_selection_missing',
    'run_control_timeout',
    'run_control_write_partial',
    'run_control_write_unknown',
    'run_controller_config_unknown',
    'run_controller_inbox_unknown',
    'run_deadline_expired',
    'run_identity_conflict',
    'run_identity_missing',
    'run_original_behavior_changed',
    'run_original_member_missing',
    'run_original_qualification_missing',
    'run_owner_stale',
    'run_owner_unknown',
    'run_process_appcontainer',
    'run_process_changed',
    'run_process_unknown',
    'run_selected_model_changed',
    'run_state_absent',
    'run_state_acl_unknown',
    'run_state_challenge_changed',
    'run_state_challenge_unknown',
    'run_state_directory',
    'run_state_endpoint_changed',
    'run_state_endpoint_missing',
    'run_state_held_inputs',
    'run_state_identity_changed',
    'run_state_missing',
    'run_state_record_absent',
    'run_state_record_changed',
    'run_state_record_collision',
    'run_state_record_encoding',
    'run_state_record_name',
    'run_state_record_read',
    'run_state_record_rename',
    'run_state_record_size',
    'run_state_record_temporary',
    'run_state_record_unknown',
    'run_state_record_write',
    'run_state_start_changed',
    'run_state_unknown',
    'run_state_wall_deadline_expired',
    'run_status_unknown',
    'run_stopped_or_unknown',
    // Literal guards from V2TeamBridge, V2DeliveryJournal and V2ExecutionContracts.
    ...(returnedDispatch
      ? [
          'cancelled',
          'delivery_identity_conflict',
          'delivery_journal_unknown',
          'delivery_lock_foreign',
          'delivery_root_invalid',
          'delivery_submission_changed',
          'execution_contract_invalid',
          'invalid_file_part',
          'invalid_model',
          'invalid_operation',
          'invalid_operation_deadline',
          'missing_deliveryAttemptId',
          'missing_laneId',
          'missing_memberName',
          'missing_messageId',
          'missing_runId',
          'missing_teamId',
          'missing_text',
          'original_input_conflict',
          'original_input_unknown',
          'permission_observation_unknown',
          'run_already_owned',
          'run_binding_conflict',
          'run_operation_unknown',
          'run_readiness_changed',
          'run_readiness_unknown',
          'run_source_unqualified',
          'stop_original_target_changed',
          'store_unknown',
          'timeout',
          'transcript_authority_conflict',
          'unsupported_v1_input',
          'visible_reply_conflict',
        ]
      : []),
  ].find((value) => value === handshakeCode);
  const nativeOperation = sdkCode
    ? [
        'assertLive',
        'identity',
        'launch',
        'ownerArchive',
        'ownerAssertDirectory',
        'ownerCloseDirectory',
        'ownerCreatePreparedDatabase',
        'ownerInspectProfileConfig',
        'ownerOpenDirectory',
        'ownerPreparePrivateDirectory',
        'ownerReadMetadata',
        'ownerReadRecord',
        'ownerSelectConfig',
        'ownerValidateSelectedProfile',
        'ownerWriteExclusive',
        'ownerWriteMetadata',
        'ownerWritePreparedAuth',
        'ownerWritePreparedConfig',
        'retire',
        'runStateAcquire',
        'runStateClose',
        'runStateDiscover',
        'runStateListen',
        'runStateOwnerRetired',
        'runStatePoisonConnection',
        'runStateProcessIdentity',
        'runStateReadControllerInbox',
        'runStateReadRecord',
        'runStateReadStop',
        'runStateRequest',
        'runStateReserve',
        'runStateRespond',
        'runStateSelect',
        'runStateValidateEndpoint',
        'runStateWriteRecord',
        'selfImageCustody',
        'send',
      ].find((value) => value === handshakeOperation)
    : undefined;
  if (
    returnedDispatch &&
    (!kind || !sdkCode || (handshakeOperation !== undefined && !nativeOperation))
  )
    return null;
  const frame = row(input.sourceFrame);
  const source = [
    'OpenCodeStateChangingBridgeCommandService.ts',
    'OpenCodeBridgeCommandClient.ts',
    'OpenCodeBridgeHandshakeClient.ts',
    'OpenCodeBridgeCommandLedgerStore.ts',
    'OpenCodeLifecycleManifestBinding.ts',
    'OpenCodeRuntimeStopProtocol.ts',
    'OpenCodeStopOutcomeRecovery.ts',
  ].find((source) => source === frame.source);
  return {
    phase,
    errno: errno(input.errno),
    ...(returnedDispatch && kind && sdkCode
      ? {
          bridgeFailure: {
            kind,
            sdkCode,
            ...(nativeOperation ? { nativeOperation } : {}),
            ...(nativeStage ? { nativeStage } : {}),
            ...(handshakeErrno !== undefined ? { nativeErrno: handshakeErrno } : {}),
          },
        }
      : kind
        ? {
            handshakeFailure: {
              kind,
              ...(sdkCode ? { sdkCode } : {}),
              ...(nativeOperation ? { nativeOperation } : {}),
              ...(nativeStage ? { nativeStage } : {}),
              ...(handshakeErrno !== undefined ? { nativeErrno: handshakeErrno } : {}),
              ...(handshakeLockCode ? { lockCode: handshakeLockCode } : {}),
              ...(handshakeLockCategory ? { lockCategory: handshakeLockCategory } : {}),
              ...(handshakeShape ? { messageShape: handshakeShape } : {}),
              ...(handshakeFamily ? { messageFamily: handshakeFamily } : {}),
              ...(handshakeDigest ? { messageDigest: handshakeDigest } : {}),
            },
          }
        : {}),
    ...(Object.hasOwn(input, 'cleanupErrno') ? { cleanupErrno: errno(input.cleanupErrno) } : {}),
    reason:
      [
        'OpenCode lifecycle command requires the exact persisted lane run and capability snapshot',
        'OpenCode lifecycle command requires a persisted lane capability snapshot',
        'OpenCode lifecycle capability snapshot does not match the persisted lane manifest',
        'Bridge handshake client identity mismatch',
        'Bridge server capability snapshot mismatch',
        'Bridge server active run mismatch',
        'Bridge server runtime manifest high watermark is stale',
        'Bridge handshake identity hash mismatch',
        'OpenCode lifecycle command body does not match its persisted lane identity',
        'Invalid OpenCode Stop domain result; exact-target reconciliation required',
        'Invalid durable Stop result; reconciliation required',
        'Stop binding mismatch; reconciliation required',
        'Stop receipt target/runtime mismatch; reconciliation required',
        'Invalid original Stop identity; reconciliation unknown',
        'Stop reconciliation unknown: original session set missing',
        'Ambiguous original Stop session set',
        'Invalid original Stop capability/behavior identity',
        'Bridge handshake protocol version mismatch',
        'Unsupported Stop recovery capability/version; reconciliation unknown',
        'Stop target changed before dispatch; reconciliation required',
        'OpenCode bridge command outcome must be reconciled before retry',
        'OpenCode bridge command already started',
        'OpenCode bridge command completed concurrently; retry recovery',
        'OpenCode bridge command already completed; recover through commandStatus',
        'Invalid Stop recovery object; reconciliation required',
        'Unsupported Stop recovery contract version',
        'Stop observation session-set token mismatch',
        'Stop recovery requires a validated success envelope',
        'OpenCode Stop requires authoritative exact-target reconciliation; no durable outcome',
        'OpenCode Stop recovery target or outcome mismatch; reconciliation required',
        'Stop receipt envelope identity mismatch; reconciliation required',
        'OpenCode bridge idempotency key reused with different payload',
        'OpenCode bridge command lease was not created',
      ].find((reason) => reason === input.reason) ?? null,
    sourceFrame:
      source &&
      Number.isSafeInteger(frame.line) &&
      Number(frame.line) >= 1 &&
      Number(frame.line) <= 9_999_999 &&
      Number.isSafeInteger(frame.column) &&
      Number(frame.column) >= 1 &&
      Number(frame.column) <= 99_999
        ? { source, line: Number(frame.line), column: Number(frame.column) }
        : null,
  };
}
