/** TEST-only passive diagnostics for the original source Host on the qualified Node/platform tuples. */
import { channel } from 'node:diagnostics_channel';
import { lstat, open, unlink } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import type { ChildProcess } from 'node:child_process';

const prefix = 'TEST_OPENCODE_V2_DIAGNOSTIC ';
const runtimeOpenPrefix = 'legacy-agent-host: runtime-open ';
const maximum = 256;
const maximumTraceBytes = 64 * 1024, maximumLineBytes = 512, reservedLineBytes = maximumLineBytes + 1;
const events = ['child-spawn', 'child-ready', 'child-failed', 'child-exit', 'child-output-limit',
  'child-input-ended', 'host-input-ended', 'request', 'request-send-headers', 'request-body-sent',
  'response', 'response-end', 'request-error', 'read-cut-failed', 'metadata-read-failed', 'host-probe-close-failed', 'driver-close-failed',
  'readiness-refused', 'read-snapshot-settled', 'v2-stop-initiated', 'trace-limit'] as const;
const routes = ['info', 'session-create', 'session-read', 'instructions', 'permissions', 'plugins',
  'mcp', 'log', 'prompt', 'provider-catalog', 'model-catalog', 'model-default', 'integration-read',
  'integration-connect', 'credential-remove', 'other-api'] as const;
const stages = ['input', 'executable', 'profile', 'graph', 'configuration', 'effect', 'runtime', 'scope', 'server', 'address', 'unknown'] as const;
const codes = ['ABORT_ERR', 'ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT',
  'UND_ERR_ABORTED', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'unknown'] as const;
const probeCloseCodes = [...codes, 'cleanup_unknown', 'authority_or_deadline', 'authority_mismatch',
  'transport_failure', 'http_failure', 'invalid_response', 'disposed'] as const;
const signals = ['SIGTERM', 'SIGKILL', 'SIGINT', 'SIGABRT', 'SIGSEGV', 'SIGBUS', 'unknown'] as const;
const contentEncodings = ['none', 'gzip', 'deflate', 'br', 'other'] as const;
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const choice = <T extends string>(value: unknown, allowed: readonly T[]): T | null =>
  typeof value === 'string' && allowed.includes(value as T) ? value as T : null;
const integer = (value: unknown, max = 3_600_000): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max ? value : null;

const readCutStages = ['before-session', 'before-log', 'messages', 'after-log', 'after-session', 'comparison'] as const;
const readCutReasons = ['deadline', 'cleanup_unknown', 'native_read_cleanup_unknown', 'invalid_native_read_response',
  'invalid_native_read_json', 'native_session_binding_mismatch', 'invalid_native_envelope', 'invalid_native_page',
  'invalid_native_model', 'invalid_native_position', 'invalid_native_identity', 'incomplete_native_log',
  'incomplete_native_transcript', 'native_cut_byte_budget', 'frame_limit', 'body_limit', 'transport_failure',
  'authority_mismatch', 'disposed', 'media_type', 'http_failure', 'unknown'] as const;
const readCutFinalReasons = [...readCutReasons, 'mutable_native_readback'] as const;

/** The private D channel carries only fixed data; never execute a diagnostic getter. */
function projectReadCutFailure(value: unknown) {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const own = (key: string): unknown => {
      const field = Object.getOwnPropertyDescriptor(value, key);
      return field && 'value' in field ? field.value : undefined;
    };
    const stage = choice(own('stage'), readCutStages), reason = choice(own('reason'), readCutReasons);
    const elapsedMs = integer(own('elapsedMs'), 60_000), deadlineExpired = own('deadlineExpired'), aborted = own('aborted');
    const finalField = Object.getOwnPropertyDescriptor(value, 'finalReason');
    const finalReason = finalField && 'value' in finalField ? choice(finalField.value, readCutFinalReasons) : null;
    if (!stage || !reason || elapsedMs === null || typeof deadlineExpired !== 'boolean' || typeof aborted !== 'boolean' ||
      finalField && !finalReason)
      return undefined;
    return { stage, reason, elapsedMs, deadlineExpired, aborted, ...(finalReason ? { finalReason } : {}) };
  } catch { return undefined; }
}

const metadataReadStages = ['admission', 'native-client', 'identity', 'plugins', 'permissions', 'mcp',
  'credential', 'directory', 'activation-wait', 'current', 'projection', 'dispose', 'result-current'] as const;
const metadataReadReasons = ['held', 'conflict', 'invalid', 'busy', 'deadline', 'cleanup_unknown',
  'transport_failure', 'authority_mismatch', 'disposed', 'http_failure', 'media_type', 'body_limit',
  'frame_limit', 'invalid_response', 'invalid_native_catalog', 'native_catalog_binding_mismatch',
  'capabilities_pending', 'unqualified_version', 'ABORT_ERR', 'unknown'] as const;

/** Original metadata read failure only; null abort observation is limited to pre-signal admission. */
function projectMetadataReadFailure(value: unknown) {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const own = (key: string): unknown => {
      const field = Object.getOwnPropertyDescriptor(value, key);
      return field && 'value' in field ? field.value as unknown : undefined;
    };
    const stage = choice(own('stage'), metadataReadStages), reason = choice(own('reason'), metadataReadReasons);
    const elapsedMs = integer(own('elapsedMs')), deadlineExpired = own('deadlineExpired'), aborted = own('aborted');
    if (!stage || !reason || elapsedMs === null || typeof deadlineExpired !== 'boolean' ||
        !(typeof aborted === 'boolean' || aborted === null && stage === 'admission')) return undefined;
    return { stage, reason, elapsedMs, deadlineExpired, aborted };
  } catch { return undefined; }
}

/** Existing D close failure only; the opaque binding identifies an observation, never a grant. */
function projectDriverCloseFailure(value: unknown) {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const own = (key: string): unknown => {
      const field = Object.getOwnPropertyDescriptor(value, key);
      return field && 'value' in field ? field.value : undefined;
    };
    const trustedBinding = own('trustedBinding');
    const stage = choice(own('stage'), ['original-work', 'protocol-dispose', 'confirm-stopped']);
    const outcome = choice(own('outcome'), ['threw', 'unconfirmed']);
    if (typeof trustedBinding !== 'string' || !/^[a-f0-9]{64}$/.test(trustedBinding) || !stage || !outcome)
      return undefined;
    return { trustedBinding, stage, outcome };
  } catch { return undefined; }
}

/** Host observation only: no raw D error, authority read or inferred final outcome. */
function projectHostProbeCloseFailure(value: unknown) {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const own = (key: string): unknown => {
      const field = Object.getOwnPropertyDescriptor(value, key);
      return field && 'value' in field ? field.value as unknown : undefined;
    };
    const probeDigest = own('probeDigest'), runState = choice(own('runState'), ['not-started', 'pending', 'true', 'false', 'threw']);
    const outcome = choice(own('outcome'), ['unobserved', 'succeeded', 'failed', 'cancelled', 'unknown']);
    const errorClass = choice(own('errorClass'), ['none', 'held', 'invalid', 'conflict', 'busy', 'unknown']);
    const stage = choice(own('stage'), ['request-drain', 'owner-client', 'driver-close', 'server-stop', 'namespace', 'close-result']);
    const reason = choice(own('reason'), ['unconfirmed', 'threw', 'identity']);
    if (typeof probeDigest !== 'string' || !/^[a-f0-9]{64}$/.test(probeDigest) ||
        !runState || !outcome || !errorClass || !stage || !reason) return undefined;
    // Optional opaque error metadata must never discard a valid original close observation.
    const runCodes: { runErrorCode?: string | null; runCauseCode?: string | null } = {};
    for (const key of ['runErrorCode', 'runCauseCode'] as const) {
      try {
        const field = Object.getOwnPropertyDescriptor(value, key);
        if (field) {
          const selected = choice('value' in field ? field.value : undefined, probeCloseCodes);
          runCodes[key] = selected === 'unknown' ? null : selected;
        }
      } catch { runCodes[key] = null; }
    }
    return { probeDigest, runState, outcome, errorClass, stage, reason, ...runCodes };
  } catch { return undefined; }
}

const runtimeOpenPhases = {
  factory: ['selection', 'authority', 'worktree', 'model-readiness', 'bindings', 'endpoint',
    'provider-prepare', 'provider-create', 'interactions', 'driver-open', 'driver-wrap'],
  runtime: ['authority', 'driver-open', 'session-ref', 'publish', 'observe', 'sealed-close',
    'readiness', 'readiness-publish'],
} as const;

/** Existing private stderr observation only; hashes and error payloads are not retained. */
function projectRuntimeOpenFailure(value: unknown) {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const own = (key: string): unknown => {
      const field = Object.getOwnPropertyDescriptor(value, key);
      return field && 'value' in field ? field.value : undefined;
    };
    const source = choice(own('source'), ['factory', 'runtime']);
    const phase = source && choice(own('phase'), runtimeOpenPhases[source]);
    const category = choice(own('category'), ['invalid', 'conflict', 'forbidden', 'held', 'busy',
      'aborted', 'deadline', 'unknown']);
    const observedAtMs = integer(own('observedAtMs'), Number.MAX_SAFE_INTEGER);
    if (!source || !phase || !category || observedAtMs === null) return undefined;
    return { source, phase, category, observedAtMs };
  } catch { return undefined; }
}

/** Observe the original consumer's first refusal without reading authority or invoking getters. */
function projectReadinessRefusal(value: unknown) {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const own = (key: string): unknown => {
      const field = Object.getOwnPropertyDescriptor(value, key);
      return field && 'value' in field ? field.value : undefined;
    };
    if (own('kind') !== 'consumer') return undefined;
    const phase = choice(own('phase'), ['initial-authority', 'read-consumer', 'identity', 'continuation',
      'requirements', 'cutoff', 'reference', 'equality', 'final-authority']);
    const reason = choice(own('reason'), ['held', 'threw']);
    const rawCutoff = own('cutoff'), rawObservedAt = own('observedAt');
    const cutoff = integer(rawCutoff, Number.MAX_SAFE_INTEGER);
    const observedAt = integer(rawObservedAt, Number.MAX_SAFE_INTEGER);
    if (!phase || !reason || !(rawCutoff === null && rawObservedAt === null ||
      cutoff !== null && observedAt !== null)) return undefined;
    return { kind: 'consumer' as const, phase, reason, cutoff, observedAt,
      expired: cutoff === null || observedAt === null ? null : observedAt >= cutoff };
  } catch { return undefined; }
}

/** Internal snapshot settlement has only finite scalar observations, never a native DTO or error. */
function projectReadSnapshotSettlement(value: unknown) {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const own = (key: string): unknown => {
      const field = Object.getOwnPropertyDescriptor(value, key);
      return field && 'value' in field ? field.value : undefined;
    };
    const outcome = choice(own('outcome'), ['succeeded', 'failed']);
    const stage = choice(own('stage'), ['initial-custody', 'client', 'callback', 'pending-reads', 'clone',
      'dispose', 'final-custody', 'result-current', 'complete']);
    const startedAtMs = integer(own('startedAtMs'), Number.MAX_SAFE_INTEGER),
      endedAtMs = integer(own('endedAtMs'), Number.MAX_SAFE_INTEGER),
      failedAt = own('failedAtMs'), failedAtMs = integer(failedAt, Number.MAX_SAFE_INTEGER),
      deadline = integer(own('deadline'), Number.MAX_SAFE_INTEGER),
      parentDeadline = integer(own('parentDeadline'), Number.MAX_SAFE_INTEGER),
      finalCustodyAt = own('finalCustodyStartedAtMs'),
      finalCustodyStartedAtMs = integer(finalCustodyAt, Number.MAX_SAFE_INTEGER),
      finalCustodyLeft = own('finalCustodyRemainingMs'), finalCustodyRemainingMs = integer(finalCustodyLeft, 30_000),
      requests = integer(own('requests'), 4096), pendingReads = integer(own('pendingReads'), 4096),
      deadlineExpired = own('deadlineExpired'), localAborted = own('localAborted'), parentAborted = own('parentAborted');
    if (!outcome || !stage || startedAtMs === null || endedAtMs === null || endedAtMs < startedAtMs ||
        !(failedAt === null || failedAtMs !== null && failedAtMs >= startedAtMs && failedAtMs <= endedAtMs) ||
        deadline === null || parentDeadline === null || deadline <= 0 || deadline > parentDeadline ||
        !(finalCustodyAt === null && finalCustodyLeft === null || finalCustodyStartedAtMs !== null &&
          finalCustodyRemainingMs !== null && finalCustodyStartedAtMs >= startedAtMs &&
          finalCustodyStartedAtMs <= (failedAtMs ?? endedAtMs) &&
          ['final-custody', 'result-current', 'complete'].includes(stage)) ||
        requests === null || pendingReads === null || typeof deadlineExpired !== 'boolean' ||
        typeof localAborted !== 'boolean' || typeof parentAborted !== 'boolean' ||
        (outcome === 'succeeded' ? stage !== 'complete' || failedAt !== null : stage === 'complete')) return undefined;
    return { outcome, stage, startedAtMs, endedAtMs, failedAtMs, deadline, parentDeadline,
      finalCustodyStartedAtMs, finalCustodyRemainingMs, deadlineExpired, localAborted, parentAborted, requests, pendingReads };
  } catch { return undefined; }
}

/** Original stop initiation only; no native error, identity or inferred completion. */
function projectV2StopInitiation(value: unknown) {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const own = (key: string): unknown => {
      const field = Object.getOwnPropertyDescriptor(value, key);
      return field && 'value' in field ? field.value : undefined;
    };
    const branch = choice(own('branch'), ['authority', 'probe-refused', 'native-confirm', 'submit',
      'observer-authority', 'observer-failed', 'observer-ended', 'observer-abandoned',
      'interaction', 'interrupt', 'readiness-control', 'driver-close', 'factory-open', 'seal', 'cleanup']);
    const clock = own('clock'), observedAtMs = integer(own('observedAtMs'), Number.MAX_SAFE_INTEGER);
    return branch && clock === 'host-monotonic' && observedAtMs !== null ? { branch, clock, observedAtMs } : undefined;
  } catch { return undefined; }
}

const originalProbePhases = ['run', 'graph-start', 'graph-done', 'native-launch',
  'graph-manifest-verified', 'graph-inventory-indexed', 'graph-census-returned',
  'graph-files-quarter', 'graph-files-half', 'graph-files-three-quarters', 'graph-files-returned',
  'native-launch-returned', 'native-endpoint-resolved', 'startup-timer-aborted',
  'startup-parent-aborted', 'startup-lifecycle-aborted', 'startup-failed',
  'identity-start', 'identity-request-start', 'identity-custody-start', 'identity-custody-returned', 'identity-request-admitted',
  'catalog-1-request-start', 'catalog-1-custody-start', 'catalog-1-custody-returned', 'catalog-1-request-admitted', 'catalog-1-lease-released',
  'catalog-2-request-start', 'catalog-2-custody-start', 'catalog-2-custody-returned', 'catalog-2-request-admitted', 'catalog-2-lease-released',
  'catalog-3-request-start', 'catalog-3-custody-start', 'catalog-3-custody-returned', 'catalog-3-request-admitted', 'catalog-3-lease-released',
  'credential-catalog-start', 'credential-catalog-returned', 'credential-directory-start', 'credential-directory-returned',
  'credential-connect-start', 'credential-connect-returned', 'credential-restore-start', 'credential-restore-returned',
  'credential-dispose-start', 'credential-dispose-returned', 'credential-returned',
  'driver-readiness-session-start', 'driver-readiness-session-settled',
  'driver-readiness-permissions-start', 'driver-readiness-permissions-settled',
  'driver-readiness-plugins-start', 'driver-readiness-plugins-settled',
  'driver-readiness-mcp-start', 'driver-readiness-mcp-settled',
  'catalog-read-returned', 'catalog-current-returned', 'catalog-repeat',
  'attestation-observe-returned', 'session-current-returned', 'session-create-returned',
  'native-ready', 'credential', 'attestation', 'attestation-returned', 'session-create', 'driver-open', 'first-submit',
  'driver-open-returned', 'first-submit-current-returned', 'first-submit-returned',
  'observe-first-event', 'observe-text', 'observe-result'] as const;
const originalProbePrefix = 'legacy-agent-host: opencode-probe ';
function projectOriginalProbePhase(value: Record<string, unknown>) {
  const phase = choice(value.phase, originalProbePhases);
  const sequence = integer(value.sequence, originalProbePhases.length), elapsedMs = integer(value.elapsedMs);
  if (!phase || sequence === null || sequence < 1 || elapsedMs === null) return null;
  const submitStatus = choice(value.submitStatus, ['ok', 'refused', 'unclassified']);
  const submitCode = choice(value.submitCode, ['invalid-config', 'unavailable', 'dependency-unavailable',
    'backpressure', 'stale', 'unsupported', 'checkpoint-incompatible', 'checkpoint-missing',
    'provider-failure', 'output-limit', 'unknown']);
  const submitDelivery = choice(value.submitDelivery, ['known-not-sent', 'unobserved']);
  return { phase, sequence, elapsedMs, ...(phase === 'first-submit-returned' ? {
    submitStatus: submitStatus ?? 'unclassified', submitCode,
    submitDelivery: submitDelivery ?? 'unobserved',
  } : {}) };
}

/** Project again at the receipt boundary; native text/IDs/credentials are never retained. */
export function createPassiveNativeDiagnosticCapture(originalProbeCommandHash?: string) {
  const entries: Record<string, unknown>[] = [];
  const probeHash = typeof originalProbeCommandHash === 'string' && /^[a-f0-9]{64}$/.test(originalProbeCommandHash)
    ? originalProbeCommandHash : undefined;
  let lastOriginalProbe: ReturnType<typeof projectOriginalProbePhase> = null;
  let pending = '', ordinary = 0, bytes = 0, readObserved = false, metadataObserved = false,
    closeObserved = false, driverCloseObserved = false, readinessObserved = false, snapshotFailureObserved = false,
    runtimeOpenObserved = false, stopObserved = false, limitObserved = false, limited = false;
  // These counters belong to this one original capture, including all of its Host epochs.
  return {
    entries,
    get limited() { return limited; },
    get lastObservedOriginalProbe() { return lastOriginalProbe ? { ...lastOriginalProbe } : null; },
    accept(chunk: Buffer, epoch: number) {
      if (chunk.length + Buffer.byteLength(pending) > maximumTraceBytes) { pending = ''; limited = true; return; }
      pending += chunk.toString('utf8');
      for (let end = pending.indexOf('\n'); end >= 0; end = pending.indexOf('\n')) {
        const line = pending.slice(0, end); pending = pending.slice(end + 1);
        const runtimeOpen = line.startsWith(runtimeOpenPrefix), originalProbe = line.startsWith(originalProbePrefix);
        if ((!runtimeOpen && !originalProbe && !line.startsWith(prefix)) || Buffer.byteLength(line) > maximumLineBytes) continue;
        try {
          const value = record(JSON.parse(line.slice(originalProbe ? originalProbePrefix.length : runtimeOpen ? runtimeOpenPrefix.length : prefix.length)) as unknown);
          if (originalProbe) {
            const observed = epoch === 1 && probeHash && value.commandHash === probeHash ? projectOriginalProbePhase(value) : null;
            if (observed && (!lastOriginalProbe || observed.sequence > lastOriginalProbe.sequence &&
                observed.elapsedMs >= lastOriginalProbe.elapsedMs)) lastOriginalProbe = observed;
            continue;
          }
          const failedRuntimeOpen = runtimeOpen ? projectRuntimeOpenFailure(value) : undefined;
          const event = runtimeOpen ? (failedRuntimeOpen ? 'runtime-open-failed' : null) : choice(value.event, events);
          const atMs = integer(value.atMs);
          const stop = event === 'v2-stop-initiated' ? projectV2StopInitiation(value) : undefined;
          if (!event || !runtimeOpen && !stop && atMs === null) continue;
          const failedCut = event === 'read-cut-failed' ? projectReadCutFailure(value) : undefined;
          const failedMetadata = event === 'metadata-read-failed' ? projectMetadataReadFailure(value) : undefined;
          const failedClose = event === 'host-probe-close-failed' ? projectHostProbeCloseFailure(value) : undefined;
          const failedDriverClose = event === 'driver-close-failed' ? projectDriverCloseFailure(value) : undefined;
          const refusedReadiness = event === 'readiness-refused' ? projectReadinessRefusal(value) : undefined;
          const snapshot = event === 'read-snapshot-settled' ? projectReadSnapshotSettlement(value) : undefined;
          if (event === 'read-cut-failed' && !failedCut || event === 'metadata-read-failed' && !failedMetadata ||
              event === 'host-probe-close-failed' && !failedClose || event === 'driver-close-failed' && !failedDriverClose ||
              event === 'readiness-refused' && !refusedReadiness || event === 'read-snapshot-settled' && !snapshot ||
              event === 'v2-stop-initiated' && !stop) continue;
          const failure = failedMetadata ?? failedCut;
          const entry = stop ? { epoch, event, ...stop } : failedRuntimeOpen ? { epoch, event, ...failedRuntimeOpen }
            : failedDriverClose ? { epoch, event, atMs, ...failedDriverClose }
            : refusedReadiness ? { epoch, event, atMs, ...refusedReadiness }
            : snapshot ? { epoch, event, atMs, ...snapshot }
            : { epoch, event, atMs, child: integer(value.child, 5), request: integer(value.request, 4096),
            route: choice(value.route, routes), method: choice(value.method, ['GET', 'POST', 'PUT', 'DELETE']),
            durationMs: failure?.elapsedMs ?? integer(value.durationMs), status: integer(value.status, 599),
            contentEncoding: choice(value.contentEncoding, contentEncodings),
            stage: failedClose?.stage ?? failure?.stage ?? choice(value.stage, stages),
            code: failedClose?.reason ?? failure?.reason ?? choice(value.code, codes),
            exitCode: integer(value.exitCode, 255), signal: choice(value.signal, signals),
            ...(failure ? { deadlineExpired: failure.deadlineExpired, aborted: failure.aborted } : {}),
            ...(failedCut?.finalReason ? { finalReason: failedCut.finalReason } : {}),
            ...(failedClose ? { probeDigest: failedClose.probeDigest, runState: failedClose.runState,
              outcome: failedClose.outcome, errorClass: failedClose.errorClass,
              ...('runErrorCode' in failedClose ? { runErrorCode: failedClose.runErrorCode } : {}),
              ...('runCauseCode' in failedClose ? { runCauseCode: failedClose.runCauseCode } : {}) } : {}) };
          const size = Buffer.byteLength(JSON.stringify(entry)) + 1;
          if (size > reservedLineBytes) continue;
          const reserve = (readObserved ? 0 : reservedLineBytes) + (metadataObserved ? 0 : reservedLineBytes) +
            (closeObserved ? 0 : reservedLineBytes) + (readinessObserved ? 0 : reservedLineBytes) +
            (runtimeOpenObserved ? 0 : reservedLineBytes) + (driverCloseObserved ? 0 : reservedLineBytes) +
            (snapshotFailureObserved ? 0 : reservedLineBytes) + (stopObserved ? 0 : reservedLineBytes) +
            (limitObserved ? 0 : reservedLineBytes);
          if (stop) {
            if (stopObserved || bytes + size > maximumTraceBytes - reserve + reservedLineBytes) continue;
            stopObserved = true;
          } else if (snapshot?.outcome === 'failed') {
            if (snapshotFailureObserved || bytes + size > maximumTraceBytes - reserve + reservedLineBytes) continue;
            snapshotFailureObserved = true;
          } else if (failedRuntimeOpen) {
            if (runtimeOpenObserved || bytes + size > maximumTraceBytes - reserve + reservedLineBytes) continue;
            runtimeOpenObserved = true;
          } else if (failedDriverClose) {
            if (driverCloseObserved || bytes + size > maximumTraceBytes - reserve + reservedLineBytes) continue;
            driverCloseObserved = true;
          } else if (refusedReadiness) {
            if (readinessObserved || bytes + size > maximumTraceBytes - reserve + reservedLineBytes) continue;
            readinessObserved = true;
          } else if (failedClose) {
            if (closeObserved || bytes + size > maximumTraceBytes - reserve + reservedLineBytes) continue;
            closeObserved = true;
          } else if (failedMetadata) {
            if (metadataObserved || bytes + size > maximumTraceBytes - reserve + reservedLineBytes) continue;
            metadataObserved = true;
          } else if (failedCut) {
            if (readObserved || bytes + size > maximumTraceBytes - reserve + reservedLineBytes) continue;
            readObserved = true;
          } else if (event === 'trace-limit') {
            if (limitObserved || bytes + size > maximumTraceBytes - reserve + reservedLineBytes) continue;
            limitObserved = true; limited = true;
          } else {
            // Reserve all eight original observations within the original 257-row ceiling.
            if (ordinary >= maximum - 8 || bytes + size > maximumTraceBytes - reserve) { limited = true; continue; }
            ordinary++;
          }
          bytes += size;
          entries.push(entry);
        } catch { /* Other Host diagnostics are deliberately not retained. */ }
      }
    },
  };
}

const cpuCategories = ['configuration-read', 'credential-read', 'team-writer-authority',
  'custody-image', 'provider-transport', 'other', 'idle', 'v8-garbage-collector', 'v8-program',
  'runtime-source-publication'] as const;
type CpuCategory = typeof cpuCategories[number];
const cpuWriterFamilies = ['namespace-fence', 'team-state', 'team-state-validation',
  'launch-binding-read', 'launch-binding-current', 'launch-binding-clone', 'other-writer'] as const;
const cpuWriterCallers = ['node-timer', 'v2-request-admission', 'v2-request-password', 'v2-read-snapshot',
  'runtime-session-read', 'provider-attestation-wait', 'unclassified'] as const;
const cpuRuntimeSourceFamilies = ['prepared-identity', 'source-preparation', 'source-custody',
  'executable-qualification', 'publication-transition', 'physical-header', 'residual'] as const;
const cpuNamespaceFamilies = ['directoryPath', 'tree', 'controller-lock', 'residual'] as const;
const cpuControllerLockPhases = ['acquisition-publication', 'release', 'recovery', 'retry-wait',
  'unclassified-lock'] as const;
const cpuControllerLockFunctions = ['codeOf', 'statOrMissing', 'readOrMissing', 'unlinkOrMissing',
  'removeEmptyGate', 'isProcessAlive', 'parsePid', 'writeComplete', 'recoverGate', 'acquireGate',
  'readLockInfo', 'sameLock', 'recoverDataLock', 'releaseLock', 'tryAcquire', 'sleepSync',
  'resolveLockOptions', 'acquireFileLockSync'];
const cpuMethodRules = [
  { file: 'header', path: /\/adapters\/profile\/FileHostFingerprintIdentity\.[jt]s$/,
    names: { read: 'read', checkDirectory: 'directory', capture: 'capture', createInitial: 'create' } },
  { file: 'team', path: /\/adapters\/team\/TeamOwnerStore\.[jt]s$/,
    names: { fenced: 'fence', validateNamespace: 'namespace', directoryPath: 'directory',
      scanDirectoryTree: 'scan', productFingerprint: 'product' } },
  { file: 'lock', path: /\/agent-teams-controller\/(?:src|dist)\/internal\/fileLock\.js$/,
    names: { acquireFileLockSync: 'acquire', tryAcquire: 'attempt', acquireGate: 'gate', writeComplete: 'write',
      statOrMissing: 'stat', readOrMissing: 'read', unlinkOrMissing: 'unlink', removeEmptyGate: 'remove-gate',
      readLockInfo: 'identity', releaseLock: 'release', recoverGate: 'recover-gate',
      recoverDataLock: 'recover-data', sleepSync: 'wait', resolveLockOptions: 'options' } },
  { file: 'credential', path: /\/adapters\/providers\/OpenCodeV2CredentialScope\.[jt]s$/,
    names: { selected: 'select', read: 'read', check: 'check', checkRoots: 'roots',
      isCurrent: 'current', readKey: 'value' } },
  { file: 'session-credential', path: /\/adapters\/providers\/OpenCodeV2SessionCredential\.[jt]s$/,
    names: { check: 'check', assertBinding: 'binding', current: 'current' } },
  { file: 'source-family', path: /\/composition\/runtimeSourceGrantAuthority\.[jt]s$/,
    names: { familyFor: 'member', assertCurrent: 'current' } },
  { file: 'source-authority', path: /\/composition\/readProfile\.[jt]s$/,
    names: { readCurrent: 'read', '#assertOriginal': 'original', '#assertParent': 'parent' } },
] as const;
const cpuMethodLabels = [{ file: 'unknown', method: 'unknown' }, ...cpuMethodRules.flatMap(rule =>
  Object.values(rule.names).map(method => ({ file: rule.file, method })))];
/** Fixed method ancestry only; native descendants inherit it, never raw names or paths. */
function cpuMethod(frame: Record<string, unknown>): number | undefined {
  if (typeof frame.url !== 'string' || typeof frame.functionName !== 'string') return undefined;
  const path = frame.url.replaceAll('\\', '/');
  let offset = 1;
  for (const rule of cpuMethodRules) {
    const names = Object.keys(rule.names), index = names.indexOf(frame.functionName);
    if (rule.path.test(path)) return index < 0 ? undefined : offset + index;
    offset += names.length;
  }
  return undefined;
}
type CpuUnavailable = 'not-started' | 'host-not-exited' | 'missing' | 'stat-failed' | 'file-shape' |
  'empty-profile' | 'profile-over-limit' | 'open-failed' | 'read-failed' | 'incomplete-read' |
  'changed-file' | 'invalid-profile' | 'discard-failed';
const maximumCpuBytes = 16 * 1024 * 1024;
type CpuSamplingIntervalUs = 1000 | 10000 | 50000;
type CpuFileSize = {
  /** Exact within the read limit; a capped lower bound when fileOverLimit is true. */
  fileBytes?: number;
  fileOverLimit?: boolean;
};
type CpuTotals = { category: CpuCategory; exclusiveSamples: number; exclusiveSampledUs: number;
  inclusiveSamples: number; inclusiveSampledUs: number };
type CpuWriterTotals = { family: typeof cpuWriterFamilies[number]; exclusiveSamples: number;
  exclusiveSampledUs: number };
type CpuWriterCallerTotals = { caller: typeof cpuWriterCallers[number]; exclusiveSamples: number;
  exclusiveSampledUs: number; namespaceSamples: number; namespaceSampledUs: number };
type CpuNamespaceTotals = { family: typeof cpuNamespaceFamilies[number]; exclusiveSamples: number;
  exclusiveSampledUs: number };
type CpuControllerLockTotals = { phase: typeof cpuControllerLockPhases[number]; exclusiveSamples: number;
  exclusiveSampledUs: number };
type CpuRuntimeSourceTotals = { family: typeof cpuRuntimeSourceFamilies[number]; exclusiveSamples: number;
  exclusiveSampledUs: number; inclusiveSamples: number; inclusiveSampledUs: number };
type CpuMethodTotals = typeof cpuMethodLabels[number] & { exclusiveSamples: number; exclusiveSampledUs: number };
export type OriginalHostCpuProfile = CpuFileSize & ({ status: 'unavailable'; reason: CpuUnavailable; rawDiscarded: boolean;
  samplingIntervalUs?: CpuSamplingIntervalUs } | {
  status: 'available'; rawDiscarded: boolean; samplingIntervalUs: CpuSamplingIntervalUs; profileDurationUs: number;
  sampledUs: number; unsampledUs: number; nodeCount: number; sampleCount: number;
  attribution: 'nearest-allowlisted-stack-frame'; categories: CpuTotals[];
  /** Partition of the unchanged exclusive team-writer-authority totals, not additional sampled time. */
  teamWriterDetails: CpuWriterTotals[];
  /** Sampled caller ancestry, not invocation counts, request latency or a specific timer owner. */
  teamWriterCallers: { attribution: 'outermost-allowlisted-caller-on-sampled-stack'; rows: CpuWriterCallerTotals[] };
  /** Partition of namespace-fence only; descendant attribution, not isolated function self-time. */
  namespaceFenceDetails: CpuNamespaceTotals[];
  /** Partition of controller-lock only; sampled phase, not call counts or proof of contention. */
  controllerLockDetails: CpuControllerLockTotals[];
  /** Exclusive rows partition category 9. Inclusive rows span all categories and overlap: never sum them.
   * Header descendants in the writer category are visible only in inclusive source-owner rows. */
  runtimeSourceDetails: { attribution: 'closed-source-owner-families'; rows: CpuRuntimeSourceTotals[] };
  /** Partitions sampled time by nearest known method ancestry, not function self-time or invocation counts. */
  methodDetails: { attribution: 'nearest-allowlisted-method-on-sampled-stack'; rows: CpuMethodTotals[] };
});

/** Closed source families only. No frame name, source URL, path or stack leaves this projection. */
function cpuCategory(frame: Record<string, unknown>): number | undefined {
  if (typeof frame.url !== 'string' || frame.url.length > 16_384 ||
      typeof frame.functionName !== 'string' || frame.functionName.length > 16_384)
    throw new Error('Invalid TEST CPU frame');
  const path = frame.url.replaceAll('\\', '/');
  if (/\/(?:adapters\/providers\/(?:OpenCodeConfigurationSource|OpenCodeV2CapturedConfiguration)|composition\/openCodeSelectedProviderConfiguration)\.[jt]s$/.test(path)) return 0;
  if (/\/adapters\/providers\/OpenCodeV2(?:CredentialScope|SessionCredential|CredentialOperation)\.[jt]s$/.test(path)) return 1;
  if (/\/(?:composition\/(?:captureMemberProviderAuthority|teamRoster)|adapters\/profile\/ProfileWriterLease)\.[jt]s$/.test(path) ||
      /\/composition\/RuntimeTeamCoordinator\.[jt]s$/.test(path) && frame.functionName === 'assertCurrent') return 2;
  if (/\/(?:adapters\/providers\/(?:OpenCodeV2EmbeddedGraph|OpenCodeV2CustodyReadback|WindowsJobCustody)|process\/(?:readPackagedProcessArtifact|DarwinRegisteredProcess)|composition\/processCustody)\.[jt]s$/.test(path) ||
      /\/adapters\/providers\/OpenCodeV2EmbeddedMemberProvider\.[jt]s$/.test(path) && frame.functionName === 'attest') return 3;
  if (/\/features\/provider-session-implementation\/adapters\/opencode-protocol\/[^/]+\.js$/.test(path)) return 4;
  if (frame.functionName === '(idle)') return 6;
  // Exact URL-free VM frames only; program is unattributed execution, not request or wait time.
  if (path === '' && frame.functionName === '(garbage collector)') return 7;
  if (path === '' && frame.functionName === '(program)') return 8;
  if (/\/composition\/(?:RuntimeSourceIndex|RuntimeSourcePreparation|PreparedRuntimeSourceSeed|PreparedRuntimeSourceSeeds|createRuntimeSourceMethods|runtimeSourceConfiguration|runtimeSourceQualification|runtimeRecipe|verifyRuntimeSourceCandidate|runtimeSourceGrantAuthority)\.[jt]s$/.test(path) ||
      /\/adapters\/(?:profile\/FileRuntimeSourceIndex|providers\/RuntimeSourceNativeVersion)\.[jt]s$/.test(path)) return 9;
  return undefined;
}

/** Source-owner ancestry only; no frame name/path escapes and original category attribution is unchanged. */
function cpuRuntimeSourceFamily(frame: Record<string, unknown>): number | undefined {
  if (typeof frame.url !== 'string' || typeof frame.functionName !== 'string') return undefined;
  const path = frame.url.replaceAll('\\', '/'), name = frame.functionName;
  if (/\/composition\/PreparedRuntimeSourceSeed\.[jt]s$/.test(path)) return 0;
  if (/\/composition\/(?:RuntimeSourcePreparation|PreparedRuntimeSourceSeeds|verifyRuntimeSourceCandidate)\.[jt]s$/.test(path)) return 1;
  if (/\/composition\/(?:RuntimeSourceIndex|runtimeSourceGrantAuthority)\.[jt]s$/.test(path) ||
      /\/adapters\/(?:profile\/FileRuntimeSourceIndex|providers\/FileManagementCommandStore)\.[jt]s$/.test(path)) return 2;
  if (/\/composition\/runtimeSourceQualification\.[jt]s$/.test(path)) return 3;
  if (/\/composition\/(?:runtimeRecipe|createRuntimeSourceMethods|runtimeSourceConfiguration)\.[jt]s$/.test(path)) return 4;
  if (/\/adapters\/providers\/RuntimeSourceNativeVersion\.[jt]s$/.test(path))
    return ['assertRuntimeSourceOriginal', 'runRuntimeSourceCustodyOperation', 'canRetireRuntimeSourceCustody'].includes(name) ? 2 : 4;
  if (/\/adapters\/profile\/FileHostFingerprintIdentity\.[jt]s$/.test(path)) return 5;
  return undefined;
}

/** Exact source/function families within the original writer category; no additional raw fields escape. */
function cpuWriterFamily(frame: Record<string, unknown>): number | undefined {
  if (typeof frame.url !== 'string' || typeof frame.functionName !== 'string') return undefined;
  const path = frame.url.replaceAll('\\', '/'), name = frame.functionName;
  if (/\/adapters\/team\/TeamOwnerStore\.[jt]s$/.test(path) &&
      (name === 'fenced' || name === 'validateNamespace')) return 0;
  // state also includes the existing roster recovery; its residual is not pure validation CPU.
  if (/\/team\/TeamOwner\.[jt]s$/.test(path) && name === 'state') return 1;
  if (/\/team\/(?:TeamRuntimeRegistration|TeamRosterTransitions)\.[jt]s$/.test(path) && name === 'validate') return 2;
  if (/\/adapters\/team\/FileTeamRuntimeBindings\.[jt]s$/.test(path)) {
    if (name === 'read') return 3;
    if (name === 'current') return 4;
  }
  // This candidate is accepted only below the exact binding-current context during tree traversal.
  if (path === 'node:internal/worker/js_transferable' && name === 'structuredClone') return 5;
  return undefined;
}

/** Closed caller contexts only; missing async ancestry remains explicitly unclassified. */
function cpuWriterCaller(frame: Record<string, unknown>): number | undefined {
  if (typeof frame.url !== 'string' || typeof frame.functionName !== 'string') return undefined;
  const path = frame.url.replaceAll('\\', '/'), name = frame.functionName;
  if (path === 'node:internal/timers' && (name === 'processTimers' || name === 'listOnTimeout')) return 0;
  if (/\/adapters\/providers\/OpenCodeV2RequestAdmission\.[jt]s$/.test(path) && name === 'beforeRequest' ||
      /\/features\/provider-session-implementation\/adapters\/opencode-protocol\/v2-request-admission\.js$/.test(path) && name === 'acquire') return 1;
  if (/\/adapters\/providers\/OpenCodeV2(?:Embedded)?MemberProvider\.[jt]s$/.test(path) && name === 'readPassword' ||
      /\/features\/provider-session-implementation\/adapters\/opencode-protocol\/v2-execution-transport\.js$/.test(path) && name === 'requestHeaders') return 2;
  if (/\/adapters\/providers\/OpenCodeV2ReadOnlySnapshot\.[jt]s$/.test(path) &&
      ['read', 'attest', 'checkLease', 'beforeRequest', 'readPassword', 'fetchImpl'].includes(name)) return 3;
  if (/\/runtime\/RuntimeOwner\.[jt]s$/.test(path) && name === 'readSession') return 4;
  if (/\/adapters\/providers\/OpenCodeV2MemberProvider\.[jt]s$/.test(path) && name === 'waitForAttestation') return 5;
  return undefined;
}

/** Named controller paths only: staged numeric package identities remain residual. */
function cpuNamespaceFamily(frame: Record<string, unknown>): number | undefined {
  if (typeof frame.url !== 'string' || typeof frame.functionName !== 'string') return undefined;
  const path = frame.url.replaceAll('\\', '/'), name = frame.functionName;
  if (/\/adapters\/team\/TeamOwnerStore\.[jt]s$/.test(path)) {
    if (name === 'directoryPath') return 0;
    // The nested visit inherits this context; productFingerprint has an unrelated visit.
    if (name === 'tree' || name === 'scanDirectoryTree') return 1;
  }
  if (/\/agent-teams-controller\/(?:src|dist)\/internal\/fileLock\.js$/.test(path)) {
    // A protected callback is not lock work merely because this wrapper is its ancestor.
    if (name === 'withFileLockSync' || name === 'withFileLock') return 3;
    if (cpuControllerLockFunctions.includes(name)) return 2;
  }
  return undefined;
}

/** Shared helpers inherit their actual sampled phase; missing ancestry remains unclassified. */
function cpuControllerLockPhase(frame: Record<string, unknown>): number | undefined {
  if (typeof frame.url !== 'string' || typeof frame.functionName !== 'string') return undefined;
  const path = frame.url.replaceAll('\\', '/'), name = frame.functionName;
  if (!/\/agent-teams-controller\/(?:src|dist)\/internal\/fileLock\.js$/.test(path)) return undefined;
  if (['acquireFileLockSync', 'resolveLockOptions', 'tryAcquire', 'acquireGate', 'writeComplete'].includes(name)) return 0;
  if (name === 'releaseLock') return 1;
  if (name === 'recoverGate' || name === 'recoverDataLock') return 2;
  if (name === 'sleepSync') return 3;
  return undefined;
}

function projectCpuProfile(raw: unknown, samplingIntervalUs: CpuSamplingIntervalUs): OriginalHostCpuProfile {
  const invalid = (): never => { throw new Error('Invalid TEST CPU profile'); };
  const value = record(raw), start = integer(value.startTime, Number.MAX_SAFE_INTEGER),
    end = integer(value.endTime, Number.MAX_SAFE_INTEGER);
  if (start === null || end === null || end <= start || end - start > 3_600_000_000 ||
      !Array.isArray(value.nodes) || value.nodes.length < 1 || value.nodes.length > 100_000 ||
      !Array.isArray(value.samples) || !Array.isArray(value.timeDeltas) ||
      value.samples.length < 1 || value.samples.length > 1_000_000 ||
      value.samples.length !== value.timeDeltas.length) return invalid();
  const duration = end - start;
  const nodes = new Map<number, { category: number | undefined; writerFamily: number | undefined;
    namespaceFamily: number | undefined; controllerLockPhase: number | undefined;
    writerCaller: number | undefined; sourceFamily: number | undefined; method: number | undefined; children: number[] }>();
  for (const rawNode of value.nodes) {
    const node = record(rawNode), id = integer(node.id, 1_000_000);
    if (id === null || id < 1 || nodes.has(id) ||
        node.children !== undefined && !Array.isArray(node.children)) return invalid();
    const children: number[] = [];
    for (const child of (node.children ?? []) as unknown[]) {
      const selected = integer(child, 1_000_000);
      if (selected === null || selected < 1) return invalid();
      children.push(selected);
    }
    const callFrame = record(node.callFrame);
    nodes.set(id, { category: cpuCategory(callFrame), writerFamily: cpuWriterFamily(callFrame),
      namespaceFamily: cpuNamespaceFamily(callFrame), controllerLockPhase: cpuControllerLockPhase(callFrame),
      writerCaller: cpuWriterCaller(callFrame), sourceFamily: cpuRuntimeSourceFamily(callFrame),
      method: cpuMethod(callFrame), children });
  }
  const first = integer(record(value.nodes[0]).id, 1_000_000)!;
  type StackAttribution = { exclusive: number; inclusive: number; writerFamily: number;
    namespaceFamily: number; controllerLockPhase: number; writerCaller: number | undefined;
    sourceFamily: number; sourceInclusive: number; method: number };
  const frames = new Map<number, StackAttribution>();
  const pending: (StackAttribution & { id: number })[] = [
    { id: first, exclusive: 5, inclusive: 0, writerFamily: 6, namespaceFamily: 3,
      controllerLockPhase: 4, writerCaller: undefined, sourceFamily: 6, sourceInclusive: 0, method: 0 },
  ];
  while (pending.length) {
    const current = pending.pop()!, node = nodes.get(current.id);
    if (!node || frames.has(current.id)) return invalid(); // One connected, acyclic original stack tree.
    const exclusive = node.category ?? current.exclusive;
    const inclusive = current.inclusive | (node.category === undefined ? 0 : 1 << node.category);
    const writerFamily = node.writerFamily === 5
      ? (current.writerFamily === 4 ? 5 : current.writerFamily)
      : node.writerFamily ?? current.writerFamily;
    const namespaceFamily = exclusive === 2 && writerFamily === 0
      ? node.writerFamily === 0 ? 3 : node.namespaceFamily ??
        (current.exclusive === 2 && current.writerFamily === 0 ? current.namespaceFamily : 3)
      : 3;
    const controllerLockPhase = namespaceFamily === 2
      ? node.controllerLockPhase ?? (current.exclusive === 2 && current.writerFamily === 0 &&
        current.namespaceFamily === 2 ? current.controllerLockPhase : 4)
      : 4;
    const writerCaller = current.writerCaller ?? node.writerCaller;
    const sourceFamily = node.sourceFamily ?? current.sourceFamily;
    const sourceInclusive = current.sourceInclusive | (node.sourceFamily === undefined ? 0 : 1 << node.sourceFamily);
    const attribution = { exclusive, inclusive, writerFamily, namespaceFamily, controllerLockPhase, writerCaller,
      sourceFamily, sourceInclusive, method: node.method ?? current.method };
    frames.set(current.id, attribution);
    for (const id of node.children) pending.push({ id, ...attribution });
  }
  if (frames.size !== nodes.size) return invalid();
  const categories: CpuTotals[] = cpuCategories.map(category => ({ category,
    exclusiveSamples: 0, exclusiveSampledUs: 0, inclusiveSamples: 0, inclusiveSampledUs: 0 }));
  const teamWriterDetails: CpuWriterTotals[] = cpuWriterFamilies.map(family => ({ family,
    exclusiveSamples: 0, exclusiveSampledUs: 0 }));
  const callerRows: CpuWriterCallerTotals[] = cpuWriterCallers.map(caller => ({ caller,
    exclusiveSamples: 0, exclusiveSampledUs: 0, namespaceSamples: 0, namespaceSampledUs: 0 }));
  const namespaceFenceDetails: CpuNamespaceTotals[] = cpuNamespaceFamilies.map(family => ({ family,
    exclusiveSamples: 0, exclusiveSampledUs: 0 }));
  const controllerLockDetails: CpuControllerLockTotals[] = cpuControllerLockPhases.map(phase => ({ phase,
    exclusiveSamples: 0, exclusiveSampledUs: 0 }));
  const sourceRows: CpuRuntimeSourceTotals[] = cpuRuntimeSourceFamilies.map(family => ({ family,
    exclusiveSamples: 0, exclusiveSampledUs: 0, inclusiveSamples: 0, inclusiveSampledUs: 0 }));
  const methodRows: CpuMethodTotals[] = cpuMethodLabels.map(label => ({ ...label,
    exclusiveSamples: 0, exclusiveSampledUs: 0 }));
  let sampledUs = 0;
  for (let index = 0; index < value.samples.length; index++) {
    const id = integer(value.samples[index], 1_000_000), delta = integer(value.timeDeltas[index], duration);
    const frame = id === null ? undefined : frames.get(id);
    if (!frame || delta === null || sampledUs + delta > duration) return invalid();
    sampledUs += delta;
    const exclusive = categories[frame.exclusive]!;
    exclusive.exclusiveSamples++; exclusive.exclusiveSampledUs += delta;
    const method = methodRows[frame.method]!;
    method.exclusiveSamples++; method.exclusiveSampledUs += delta;
    if (frame.exclusive === 9) {
      const source = sourceRows[frame.sourceFamily]!;
      source.exclusiveSamples++; source.exclusiveSampledUs += delta;
    }
    // One hit per owning family on the entire sampled stack, including writer/configuration descendants.
    const sourceInclusive = frame.sourceInclusive | (frame.exclusive === 9 ? 1 << frame.sourceFamily : 0);
    for (let family = 0; family < sourceRows.length; family++) if (sourceInclusive & 1 << family) {
      sourceRows[family]!.inclusiveSamples++; sourceRows[family]!.inclusiveSampledUs += delta;
    }
    if (frame.exclusive === 2) {
      const detail = teamWriterDetails[frame.writerFamily]!;
      detail.exclusiveSamples++; detail.exclusiveSampledUs += delta;
      const caller = callerRows[frame.writerCaller ?? 6]!;
      caller.exclusiveSamples++; caller.exclusiveSampledUs += delta;
      if (frame.writerFamily === 0) { caller.namespaceSamples++; caller.namespaceSampledUs += delta; }
      if (frame.writerFamily === 0) {
        const namespace = namespaceFenceDetails[frame.namespaceFamily]!;
        namespace.exclusiveSamples++; namespace.exclusiveSampledUs += delta;
        if (frame.namespaceFamily === 2) {
          const phase = controllerLockDetails[frame.controllerLockPhase]!;
          phase.exclusiveSamples++; phase.exclusiveSampledUs += delta;
        }
      }
    }
    // A category is counted at most once per stack. Inclusive columns overlap; never sum them.
    const inclusive = frame.inclusive | 1 << frame.exclusive;
    for (let category = 0; category < categories.length; category++) if (inclusive & 1 << category) {
      categories[category]!.inclusiveSamples++; categories[category]!.inclusiveSampledUs += delta;
    }
  }
  return { status: 'available', rawDiscarded: false, samplingIntervalUs,
    profileDurationUs: duration, sampledUs, unsampledUs: duration - sampledUs,
    nodeCount: nodes.size, sampleCount: value.samples.length,
    attribution: 'nearest-allowlisted-stack-frame', categories, teamWriterDetails, namespaceFenceDetails,
    controllerLockDetails,
    methodDetails: { attribution: 'nearest-allowlisted-method-on-sampled-stack', rows: methodRows },
    runtimeSourceDetails: { attribution: 'closed-source-owner-families', rows: sourceRows },
    teamWriterCallers: { attribution: 'outermost-allowlisted-caller-on-sampled-stack', rows: callerRows } };
}

/** Existing closed CPU totals only. Rows are [fixed label, sampled count, sampled microseconds].
 * Source-owner rows are inclusive and may overlap; no row is an invocation count or self-time. */
export function projectOriginalHostCpuFailure(profile: OriginalHostCpuProfile) {
  if (profile.status !== 'available') return null;
  try {
    type Row = readonly [string, number, number];
    const top = (rows: Row[]) => {
      if (rows.some(row => integer(row[1], 1_000_000) === null ||
          integer(row[2], 3_600_000_000) === null)) throw new Error('Invalid closed TEST CPU totals');
      const nonzero = rows.filter(row => row[1] > 0).sort((a, b) => b[2] - a[2]);
      return { rows: nonzero.slice(0, 3), omitted: Math.max(0, nonzero.length - 3) };
    };
    if (integer(profile.sampleCount, 1_000_000) === null ||
        integer(profile.sampledUs, 3_600_000_000) === null ||
        integer(profile.profileDurationUs, 3_600_000_000) === null ||
        ![1000, 10000, 50000].includes(profile.samplingIntervalUs) ||
        typeof profile.rawDiscarded !== 'boolean') return null;
    const categories = top(cpuCategories.map((label, index): Row => {
      const row = profile.categories[index]!;
      return [label, row.exclusiveSamples, row.exclusiveSampledUs];
    }));
    const sourceOwners = top(cpuRuntimeSourceFamilies.map((label, index): Row => {
      const row = profile.runtimeSourceDetails.rows[index]!;
      return [label, row.inclusiveSamples, row.inclusiveSampledUs];
    }));
    const methods = top(cpuMethodLabels.map(({ file, method }, index): Row => {
      const row = profile.methodDetails.rows[index]!;
      return [file + '.' + method, row.exclusiveSamples, row.exclusiveSampledUs];
    }));
    return { samplingIntervalUs: profile.samplingIntervalUs, profileDurationUs: profile.profileDurationUs,
      sampleCount: profile.sampleCount, sampledUs: profile.sampledUs, rawDiscarded: profile.rawDiscarded,
      attribution: 'sampled-stack-ancestry' as const, categories, sourceOwners, methods };
  } catch { return null; }
}

/** Read after the original process exits. This measures sampled Host stacks, not Bun CPU or request latency. */
export async function readOriginalHostCpuProfile(
  path: string | undefined, originalExited: boolean, samplingIntervalUs: CpuSamplingIntervalUs = 1000
): Promise<OriginalHostCpuProfile> {
  if (!path) return { status: 'unavailable', reason: 'not-started', rawDiscarded: true };
  if (!originalExited) return { status: 'unavailable', reason: 'host-not-exited', rawDiscarded: false, samplingIntervalUs };
  let result: OriginalHostCpuProfile = { status: 'unavailable', reason: 'stat-failed', rawDiscarded: false };
  let reason: CpuUnavailable = 'stat-failed';
  const fileSize: CpuFileSize = {};
  try {
    const before = await lstat(path);
    reason = 'file-shape';
    if (!Number.isSafeInteger(before.size) || before.size < 0) throw new Error('Invalid TEST CPU size');
    fileSize.fileBytes = Math.min(before.size, maximumCpuBytes + 1);
    fileSize.fileOverLimit = before.size > maximumCpuBytes;
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1) throw new Error('Invalid TEST CPU file');
    reason = 'empty-profile';
    if (before.size === 0) throw new Error('Empty TEST CPU file');
    reason = 'profile-over-limit';
    if (fileSize.fileOverLimit) throw new Error('Oversized TEST CPU file');
    const same = (after: typeof before) => after.isFile() && after.nlink === 1 &&
      after.dev === before.dev && after.ino === before.ino && after.size === before.size &&
      after.mtimeMs === before.mtimeMs && after.ctimeMs === before.ctimeMs;
    reason = 'open-failed';
    const handle = await open(path, 'r');
    let bytes: Buffer;
    let closeFailure: { error: unknown } | undefined;
    try {
      reason = 'changed-file';
      if (!same(await handle.stat())) throw new Error('Changed TEST CPU file');
      reason = 'read-failed';
      bytes = Buffer.alloc(before.size);
      let offset = 0;
      while (offset < bytes.length) {
        reason = 'read-failed';
        const read = await handle.read(bytes, offset, bytes.length - offset, offset);
        reason = 'incomplete-read';
        if (!read.bytesRead) throw new Error('Incomplete TEST CPU file');
        offset += read.bytesRead;
      }
      reason = 'changed-file';
      if (!same(await handle.stat()) || !same(await lstat(path))) throw new Error('Changed TEST CPU file');
    } finally { await handle.close().catch((error: unknown) => { closeFailure = { error }; }); }
    if (closeFailure) { reason = 'read-failed'; throw closeFailure.error; }
    reason = 'invalid-profile';
    result = projectCpuProfile(JSON.parse(bytes.toString('utf8')) as unknown, samplingIntervalUs);
  } catch (error) {
    result = { status: 'unavailable', reason: reason === 'stat-failed' && record(error).code === 'ENOENT'
      ? 'missing' : reason, rawDiscarded: false };
  }
  try { await unlink(path); result.rawDiscarded = true; }
  catch (error) {
    if (record(error).code === 'ENOENT') result.rawDiscarded = true;
    else result = { status: 'unavailable', reason: 'discard-failed', rawDiscarded: false };
  }
  return { ...result, ...fileSize, samplingIntervalUs };
}

/** Classify the pinned Undici Buffer-pair shape; no raw header value is retained. */
function responseContentEncoding(headers: unknown): typeof contentEncodings[number] {
  if (!Array.isArray(headers) || headers.length > 256 || headers.length % 2 !== 0) return 'other';
  let selected: typeof contentEncodings[number] = 'none';
  for (let index = 0; index < headers.length; index += 2) {
    const name = headers[index], value = headers[index + 1];
    if (!Buffer.isBuffer(name)) return 'other';
    if (name.length !== 16 || name.toString('ascii').toLowerCase() !== 'content-encoding') continue;
    if (selected !== 'none' || !Buffer.isBuffer(value) || value.length > 32) return 'other';
    selected = choice(value.toString('ascii').trim().toLowerCase(), ['gzip', 'deflate', 'br']) ?? 'other';
  }
  return selected;
}

function observeOriginalHost(): void {
  const started = performance.now();
  let ordinary = 0, emittedBytes = 0, children = 0, requests = 0, readObserved = false,
    metadataObserved = false, closeObserved = false, driverCloseObserved = false, readinessObserved = false,
    snapshotFailureObserved = false, stopObserved = false, limited = false;
  const elapsed = () => Math.max(0, Math.round(performance.now() - started));
  const line = (value: Record<string, unknown>) => prefix + JSON.stringify(
    value.event === 'v2-stop-initiated' ? value : { atMs: elapsed(), ...value }) + '\n';
  const write = (value: string) => { emittedBytes += Buffer.byteLength(value); process.stderr.write(value); };
  const emit = (value: Record<string, unknown>) => {
    const frame = line(value), size = Buffer.byteLength(frame);
    if (size > reservedLineBytes) return;
    const reserve = (readObserved ? 0 : reservedLineBytes) + (metadataObserved ? 0 : reservedLineBytes) +
      (closeObserved ? 0 : reservedLineBytes) + (readinessObserved ? 0 : reservedLineBytes) +
      (driverCloseObserved ? 0 : reservedLineBytes) + (snapshotFailureObserved ? 0 : reservedLineBytes) +
      (stopObserved ? 0 : reservedLineBytes) + (limited ? 0 : reservedLineBytes);
    if (value.event === 'v2-stop-initiated') {
      if (stopObserved || emittedBytes + size > maximumTraceBytes - reserve + reservedLineBytes) return;
      stopObserved = true; write(frame); return;
    }
    if (value.event === 'read-snapshot-settled' && value.outcome === 'failed') {
      if (snapshotFailureObserved || emittedBytes + size > maximumTraceBytes - reserve + reservedLineBytes) return;
      snapshotFailureObserved = true; write(frame); return;
    }
    if (value.event === 'readiness-refused') {
      if (readinessObserved || emittedBytes + size > maximumTraceBytes - reserve + reservedLineBytes) return;
      readinessObserved = true; write(frame); return;
    }
    if (value.event === 'driver-close-failed') {
      if (driverCloseObserved || emittedBytes + size > maximumTraceBytes - reserve + reservedLineBytes) return;
      driverCloseObserved = true; write(frame); return;
    }
    if (value.event === 'host-probe-close-failed') {
      if (closeObserved || emittedBytes + size > maximumTraceBytes - reserve + reservedLineBytes) return;
      closeObserved = true; write(frame); return;
    }
    if (value.event === 'metadata-read-failed') {
      if (metadataObserved || emittedBytes + size > maximumTraceBytes - reserve + reservedLineBytes) return;
      metadataObserved = true; write(frame); return;
    }
    if (value.event === 'read-cut-failed') {
      if (readObserved || emittedBytes + size > maximumTraceBytes - reserve + reservedLineBytes) return;
      readObserved = true; write(frame); return;
    }
    if (limited) return;
    if (ordinary >= maximum - 7 || emittedBytes + size > maximumTraceBytes - reserve) {
      limited = true; write(line({ event: 'trace-limit' })); return;
    }
    ordinary++; write(frame);
  };
  process.stdin.once('end', () => emit({ event: 'host-input-ended' }));
  const snapshotEvent = 'agent-teams:opencode-v2:read-snapshot-settled';
  const stopEvent = 'agent-teams:opencode-v2:owner-stop-initiated';
  const onSnapshot = (message: unknown) => {
    try {
      const snapshot = projectReadSnapshotSettlement(message);
      if (snapshot) emit({ event: 'read-snapshot-settled', ...snapshot });
    } catch { /* Passive observation cannot replace the original snapshot or cleanup. */ }
  };
  const onStop = (message: unknown) => {
    try { const stop = projectV2StopInitiation(message); if (stop) emit({ event: 'v2-stop-initiated', ...stop }); }
    catch { /* Passive observation cannot change the original stop. */ }
  };
  try {
    process.on(snapshotEvent, onSnapshot);
    process.on(stopEvent, onStop);
    process.once('exit', () => {
      try { process.off(snapshotEvent, onSnapshot); process.off(stopEvent, onStop); } catch { /* Passive exit cleanup only. */ }
    });
  } catch { /* Unavailable TEST observation must not affect the original Host. */ }
  channel('agent-teams:opencode-v2:read-cut-failed').subscribe(message => {
    try {
      const failure = projectReadCutFailure(message);
      if (failure) emit({ event: 'read-cut-failed', ...failure });
    } catch { /* A passive TEST subscriber cannot replace native failure/cleanup. */ }
  });
  channel('agent-teams:opencode-v2:metadata-read-failed').subscribe(message => {
    try {
      const failure = projectMetadataReadFailure(message);
      if (failure) emit({ event: 'metadata-read-failed', ...failure });
    } catch { /* A passive TEST subscriber cannot replace original metadata failure/cleanup. */ }
  });
  channel('agent-teams:opencode-v2:driver-close-failed').subscribe(message => {
    try {
      const failure = projectDriverCloseFailure(message);
      if (failure) emit({ event: 'driver-close-failed', ...failure });
    } catch { /* Passive observation cannot change original driver cleanup. */ }
  });
  channel('agent-teams:opencode-v2:host-probe-close-failed').subscribe(message => {
    try {
      const failure = projectHostProbeCloseFailure(message);
      if (failure) emit({ event: 'host-probe-close-failed', ...failure });
    } catch { /* A passive TEST observation cannot change the original close result. */ }
  });
  channel('agent-teams.legacy-host.first-refusal').subscribe(message => {
    try {
      const failure = projectReadinessRefusal(message);
      if (failure) emit({ event: 'readiness-refused', ...failure });
    } catch { /* A passive TEST observation cannot replace the original refusal. */ }
  });
  const childEntry = fileURLToPath(new URL('../../../dist/adapters/providers/OpenCodeV2EmbeddedChild.js', import.meta.url));
  channel('child_process').subscribe(message => {
    const child = record(message).process as ChildProcess | undefined;
    child?.once('spawn', () => {
      if (child.spawnargs.at(-1) !== childEntry || children >= 5) return;
      const selected = ++children;
      emit({ event: 'child-spawn', child: selected });
      child.stdin?.once('finish', () => emit({ event: 'child-input-ended', child: selected }));
      let output = '', bytes = 0;
      const observe = (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 64 * 1024) { child.stdout?.off('data', observe); emit({ event: 'child-output-limit', child: selected }); return; }
        output += chunk.toString('utf8');
        for (let end = output.indexOf('\n'); end >= 0; end = output.indexOf('\n')) {
          const line = output.slice(0, end); output = output.slice(end + 1);
          try {
            const value = record(JSON.parse(line) as unknown);
            if (value.type === 'ready' && value.pid === child.pid && value.version === '2.1.4')
              emit({ event: 'child-ready', child: selected });
            else if (value.type === 'failed') emit({ event: 'child-failed', child: selected, stage: choice(value.stage, stages) ?? 'unknown' });
          } catch { /* No raw engine output is retained. */ }
        }
      };
      child.stdout?.on('data', observe);
      child.once('exit', (exitCode, signal) => emit({ event: 'child-exit', child: selected,
        exitCode, signal: signal === null ? null : choice(signal, signals) ?? 'unknown' }));
      child.once('close', () => { child.stdout?.off('data', observe); output = ''; });
    });
  });
  const pending = new WeakMap<object, { request: number; route: string; method: string; started: number;
    sendHeadersObserved: boolean; bodySentObserved: boolean }>();
  channel('undici:request:create').subscribe(message => {
    const request = record(record(message).request);
    if (requests >= 4096 || typeof request.origin !== 'string' || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(request.origin) ||
        typeof request.path !== 'string' || !request.path.startsWith('/api/')) return;
    const path = request.path.split('?')[0]!;
    const route = path === '/api/info' ? 'info' : path === '/api/session' ? 'session-create'
      : path === '/api/permission/saved' ? 'permissions' : path === '/api/plugin' ? 'plugins'
      : path === '/api/mcp' ? 'mcp' : /\/instructions?(?:\/|$)/.test(path) ? 'instructions'
      : path === '/api/provider' ? 'provider-catalog' : path === '/api/model' ? 'model-catalog'
      : path === '/api/model/default' ? 'model-default'
      : /^\/api\/integration\/[^/]+\/connect\/key$/.test(path) ? 'integration-connect'
      : /^\/api\/integration\/[^/]+$/.test(path) ? 'integration-read'
      : /^\/api\/credential\/[^/]+$/.test(path) ? 'credential-remove'
      : /\/log$/.test(path) ? 'log' : /\/prompt$/.test(path) ? 'prompt'
      : /^\/api\/session\/[^/]+$/.test(path) ? 'session-read' : 'other-api';
    const method = choice(request.method, ['GET', 'POST', 'PUT', 'DELETE']);
    if (!method) return;
    const value = { request: ++requests, route, method, started: performance.now(),
      sendHeadersObserved: false, bodySentObserved: false };
    pending.set(request, value); emit({ event: 'request', request: value.request, route, method });
  });
  // Exact Node24.21 writer phases only; neither proves server ingress or native acceptance.
  // Restrict extra events to the two metadata seams, retaining the original total trace budget.
  for (const [name, event, marker] of [
    ['undici:client:sendHeaders', 'request-send-headers', 'sendHeadersObserved'],
    ['undici:request:bodySent', 'request-body-sent', 'bodySentObserved'],
  ] as const) channel(name).subscribe(message => {
    const value = pending.get(record(record(message).request));
    if (!value || value.route !== 'plugins' && value.route !== 'model-catalog' || value[marker]) return;
    value[marker] = true;
    emit({ event, request: value.request, route: value.route, method: value.method,
      durationMs: Math.max(0, Math.round(performance.now() - value.started)) });
  });
  // Headers alone do not show when a finite native log or instruction body finishes arriving.
  // Observe only these trailers: no native bytes, header values or new requests.
  channel('undici:request:trailers').subscribe(message => {
    const value = pending.get(record(record(message).request));
    if (!value || value.route !== 'log' && value.route !== 'instructions') return;
    emit({ event: 'response-end', request: value.request, route: value.route, method: value.method,
      durationMs: Math.max(0, Math.round(performance.now() - value.started)) });
  });
  for (const [name, event] of [['undici:request:headers', 'response'], ['undici:request:error', 'request-error']] as const)
    channel(name).subscribe(message => {
      const row = record(message), value = pending.get(record(row.request));
      if (!value) return;
      emit({ event, request: value.request, route: value.route, method: value.method,
        durationMs: Math.max(0, Math.round(performance.now() - value.started)),
        ...(event === 'response' ? { status: integer(record(row.response).statusCode, 599),
          contentEncoding: responseContentEncoding(record(row.response).headers) }
          : { code: choice(record(row.error).code, codes) ?? 'unknown' }) });
    });
}

// Importing the receipt projection in the parent does not activate an observer.
if ((process.platform === 'linux' && process.arch === 'x64' ||
      (process.platform === 'darwin' || process.platform === 'win32') &&
      (process.arch === 'arm64' || process.arch === 'x64')) && process.version === 'v24.21.0' &&
    process.execArgv.some((argument, index, args) => argument === '--import' &&
      (args[index + 1] === import.meta.url || args[index + 1] === fileURLToPath(import.meta.url))))
  observeOriginalHost();
