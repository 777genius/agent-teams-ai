import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { ManagementCommandError } from '../../management/commandRecords.js';
import type { ClaudeConfig } from '@agent-teams/provider-implementations/claude';
import type { RuntimeBinding } from '../../runtime/contracts.js';
import type { OpenCodeV2GraphPhase } from './OpenCodeV2EmbeddedGraph.js';
import type { OpenCodeCurrentnessPhase, OpenCodeCurrentnessStats } from './OpenCodeCurrentnessTiming.js';
import type { OpenCodeCatalogRepeatObservation } from './OpenCodeV2ModelSelection.js';

const prefix = 'legacy-agent-host: claude-close ';
let stderrObserved = false;
const safeId = (value: string): boolean => /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/.test(value);
const writeDiagnostic = (line: string): void => {
  if (!stderrObserved) {
    stderrObserved = true;
    process.stderr.on('error', () => { /* A diagnostic pipe cannot determine custody. */ });
  }
  process.stderr.write(line, () => { /* Async write failures are diagnostics only. */ });
};

const catalogRequestPhases = new Set(['queued', 'joined', 'started', 'returned']);
const nativeStartPhases = new Set(['v2-start-owned', 'v2-start-joined', 'v2-data-start', 'v2-data-end',
  'v2-config-start', 'v2-config-end', 'v2-server-start', 'v2-server-end', 'v2-post-start-current']);
export type OpenCodeCatalogPhase = 'queued' | 'joined' | 'started' | 'returned' | `v2-${MetadataReadStage}` |
  'v2-start-owned' | 'v2-start-joined' | 'v2-data-start' | 'v2-data-end' | 'v2-config-start' |
  'v2-config-end' | 'v2-server-start' | 'v2-server-end' | 'v2-post-start-current';
/** Only joins the original RPC to its existing catalog queue; never grants custody. */
export function createOpenCodeCatalogDiagnostic(requestId: unknown,
  input: { providerId?: string | undefined; includeModels?: boolean | undefined; runtimeOnly?: true | undefined },
  write: (line: string) => void = writeDiagnostic) {
  let identity: { requestIdHash: string; inputKind: string } | undefined;
  try {
    if (typeof requestId === 'string') identity = {
      requestIdHash: createHash('sha256').update(requestId, 'utf8').digest('hex'),
      inputKind: input.runtimeOnly === true ? 'runtime' : input.providerId !== undefined ? 'explicit-provider'
        : input.includeModels === true ? 'include-models' : 'directory',
    };
  } catch { /* A diagnostic construction failure cannot reject the catalog. */ }
  return (phase: OpenCodeCatalogPhase): void => {
    try {
      // Read stages are named only for include-models, the bounded request that stalls a cold Dashboard.
      const readPhase = nativeStartPhases.has(phase) ||
        (phase.startsWith('v2-') && metadataReadStages.has(phase.slice(3) as MetadataReadStage));
      if (identity && (catalogRequestPhases.has(phase) || (identity.inputKind === 'include-models' && readPhase)))
        write(`legacy-agent-host: opencode-catalog ${JSON.stringify({ ...identity, phase })}\n`);
    } catch { /* Observations never change the original queue or read outcome. */ }
  };
}

/** Captures identifiers once; neither current selectors nor provider error text enter stderr. */
export function createClaudeCloseDiagnostic(
  selected: RuntimeBinding,
  sessionRef: string,
  write: (line: string) => void = writeDiagnostic
): NonNullable<ClaudeConfig['observeClose']> {
  const binding = Object.freeze({ backendId: selected.backendId, teamId: selected.teamId,
    runId: selected.runId, memberId: selected.memberId, generation: selected.generation });
  const valid = [...Object.values(binding), sessionRef].every(safeId);
  let physicalConfirmed = false;
  let count = 0;
  return (observation) => {
    try {
      if (!valid || count >= 4) return;
      count++;
      if (observation.stage === 'custody') physicalConfirmed = observation.outcome === 'confirmed';
      const stage = `${observation.stage}-${observation.outcome}`;
      write(`${prefix}${JSON.stringify({ binding, sessionRef, stage, physicalConfirmed })}\n`);
    } catch { /* Logging never changes the existing close receipt or cleanup sequence. */ }
  };
}

export type ClaudeManagementStage = 'auth-cleanup' | 'host-metadata-guard' | 'host-metadata' | 'host-probe-guard' | 'host-probe'
  | 'host-probe-entry' | 'host-probe-current' | 'host-probe-result'
  | 'host-cleanup' | 'host-result-current' | 'probe-target' | 'probe-current' | 'probe-aborted'
  | 'probe-namespace-held' | 'probe-live' | 'probe-metadata-missing' | 'probe-metadata-wait' | 'probe-host' | 'probe-native'
  | 'host-probe-launch';
const managementStages = new Set<ClaudeManagementStage>(['auth-cleanup', 'host-metadata-guard', 'host-metadata', 'host-probe-guard', 'host-probe',
  'host-probe-entry', 'host-probe-current', 'host-probe-result', 'host-probe-launch',
  'host-cleanup', 'host-result-current', 'probe-target', 'probe-current', 'probe-aborted', 'probe-namespace-held',
  'probe-live', 'probe-metadata-missing', 'probe-metadata-wait', 'probe-host', 'probe-native']);
const managementCodes = new Set(['invalid', 'conflict', 'busy', 'held']);
const launchErrors = ['ENOENT', 'EACCES', 'EPERM', 'EINVAL', 'EBUSY', 'ENAMETOOLONG', 'EMFILE', 'UNKNOWN'] as const;
const launchStatuses: ReadonlyMap<number, string> = new Map([[0xc0000135, 'c0000135'], [0xc0000005, 'c0000005'],
  [0xc0000409, 'c0000409'], [0xc000013a, 'c000013a'], [0xc0000142, 'c0000142']]);
/** Closed launch observations of a model probe child: no path, argument, environment or stderr. */
export const claudeLaunchCodes: readonly string[] = Object.freeze([
  'claude.launch.command-mismatch', 'claude.launch.cwd-mismatch', 'claude.launch.refused',
  ...launchErrors.map(code => `claude.launch.error-${code}`), 'claude.launch.error-other',
  'claude.launch.exit-0', 'claude.launch.exit-1', 'claude.launch.exit-2', 'claude.launch.exit-signal',
  'claude.launch.exit-other', ...[...launchStatuses.values()].map(code => `claude.launch.exit-ntstatus-${code}`),
  'claude.launch.exit-ntstatus-other',
]);
/** The closed code of a spawn `error` event. */
export function claudeLaunchErrorCode(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null | undefined)?.code;
  return (launchErrors as readonly unknown[]).includes(code) ? `claude.launch.error-${code}` : 'claude.launch.error-other';
}
/** The closed code of an early child exit; Windows NTSTATUS exits keep only known loader/crash values. */
export function claudeLaunchExitCode(exitCode: number | null, signal: NodeJS.Signals | null): string {
  if (exitCode === null) return signal ? 'claude.launch.exit-signal' : 'claude.launch.exit-other';
  if (exitCode === 0 || exitCode === 1 || exitCode === 2) return `claude.launch.exit-${exitCode}`;
  const status = exitCode >>> 0, known = launchStatuses.get(status);
  if (known) return `claude.launch.exit-ntstatus-${known}`;
  return status >= 0xc0000000 ? 'claude.launch.exit-ntstatus-other' : 'claude.launch.exit-other';
}
const nativeCodes = new Set(['claude.probe.invalid-config', 'claude.probe.cancelled', 'claude.probe.timeout',
  'claude.probe.started', 'claude.probe.confirmed', 'claude.probe.refused',
  'claude.probe.refused.eof', 'claude.probe.refused.initialization-invalid',
  'claude.probe.refused.assistant-invalid',
  'claude.probe.refused.assistant-before-init',
  'claude.probe.refused.assistant-session',
  'claude.probe.refused.assistant-parent',
  'claude.probe.refused.assistant-model',
  'claude.probe.refused.assistant-content',
  'claude.probe.refused.assistant-content-block',
  'claude.probe.refused.assistant-api-authentication_failed',
  'claude.probe.refused.assistant-api-billing_error',
  'claude.probe.refused.assistant-api-rate_limit',
  'claude.probe.refused.assistant-api-invalid_request',
  'claude.probe.refused.assistant-api-server_error',
  'claude.probe.refused.assistant-api-unknown',
 'claude.probe.refused.result-invalid',
  'claude.probe.refused.forbidden-event', 'claude.probe.refused.authority-lost',
  'claude.probe.invalid-response', 'claude.probe.output-limit', 'claude.probe.unavailable', 'claude.probe.cleanup-unconfirmed',
  'claude.metadata.invalid-config', 'claude.metadata.cancelled', 'claude.metadata.timeout',
  'claude.metadata.invalid-response', 'claude.metadata.unavailable', 'claude.metadata.cleanup-unconfirmed', 'cleanup-unconfirmed',
  ...claudeLaunchCodes]);
/** Private observations only: no raw IDs, paths, error strings, stderr or auth enter the sink. */
export function createClaudeManagementDiagnostic(
  selected: { profileId: string; configRevision: string; environment: Record<string, string> },
  commandId?: string,
  write: (line: string) => void = writeDiagnostic
): (stage: ClaudeManagementStage, error: unknown) => void {
  const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const identity = Object.freeze({ profileHash: hash([selected.profileId, selected.configRevision]),
    namespaceHash: hash([selected.environment.HOME, selected.environment.CLAUDE_CONFIG_DIR ?? null]),
    commandHash: commandId === undefined ? null : hash(commandId) });
  let count = 0;
  let terminalOverflow = 0;
  return (stage, error) => {
    try {
      if (!managementStages.has(stage)) return;
      const code = error instanceof ManagementCommandError && managementCodes.has(error.code)
        ? 'management.' + error.code
        : error instanceof Error && nativeCodes.has(error.message) ? error.message : 'unavailable';
      if (count >= 4) {
        // Detailed refusal observations cannot hide terminal cleanup failures.
        const terminal = stage === 'host-cleanup' ||
          (stage === 'host-probe' && code === 'claude.probe.cleanup-unconfirmed') ||
          (stage === 'host-metadata' && code === 'claude.metadata.cleanup-unconfirmed');
        if (!terminal || terminalOverflow >= 2) return;
        terminalOverflow++;
      }
      count++;
      write(`legacy-agent-host: claude-management ${JSON.stringify({ ...identity, stage, code })}\n`);
    } catch { /* Observations never change admission, model results or physical cleanup. */ }
  };
}

export type MetadataReadStage = 'admission' | 'native-client' | 'identity' | 'plugins' | 'permissions' | 'mcp'
  | 'credential' | 'directory' | 'activation-wait' | 'current' | 'projection' | 'dispose' | 'result-current';
export const metadataFailureReasons: ReadonlySet<string> = new Set(['held', 'conflict', 'invalid', 'busy', 'deadline', 'cleanup_unknown',
  'transport_failure', 'authority_mismatch', 'disposed', 'http_failure', 'media_type', 'body_limit',
  'frame_limit', 'invalid_response', 'invalid_native_catalog', 'native_catalog_binding_mismatch',
  'capabilities_pending', 'unqualified_version', 'ABORT_ERR']);
const metadataReadStages = new Set<MetadataReadStage>(['admission', 'native-client', 'identity',
  'plugins', 'permissions', 'mcp', 'credential', 'directory', 'activation-wait', 'current',
  'projection', 'dispose', 'result-current']);

export type OpenCodeNativeFailurePhase = 'admission' | 'start-admission' | 'launch' | 'config-poll'
  | 'config-witness' | 'config-deadline' | 'verify-config' | 'catalog-action' | 'final-current';
const nativeFailurePhases = new Set<OpenCodeNativeFailurePhase>(['admission', 'start-admission', 'launch',
  'config-poll', 'config-witness', 'config-deadline', 'verify-config', 'catalog-action', 'final-current']);
const nativeFailureCodes = new Set(['invalid-profile', 'unavailable', 'profile-changed', 'held',
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ENOENT', 'EACCES', 'ABORT_ERR',
  'transport_failure', 'http_failure', 'invalid_response', 'disposed', 'body_limit', 'media_type',
  'request_timeout', 'operation_deadline', 'body_byte_limit', 'json_depth_token_limit', 'json_list_limit',
  'catalog_model_limit']);
// Exact pinned opencode-protocol/OpenCodeBoundedHttpResponse literals; never forward their text.
const nativeFailureMessages = new Map([
  ['V1 terminal operation deadline expired', 'operation_deadline'],
  ['V1 terminal body byte budget exceeded', 'body_byte_limit'],
  ['V1 terminal JSON depth/token budget exceeded', 'json_depth_token_limit'],
  ['V1 terminal list count budget exceeded', 'json_list_limit'],
]);
/** This realm's own Error.stack accessor, shared by every native error and its subclasses. */
const nativeStackGetter = Object.getOwnPropertyDescriptor(new Error(), 'stack')?.get;
export interface OpenCodeNativeFailure {
  phase: OpenCodeNativeFailurePhase; code: string | null; status: number | null;
  source: 'OpenCodeManagementHost' | 'readOpenCodeCatalog' | null;
  line: number | null; column: number | null;
}
/** No getters, inherited fields, Proxy traps, messages or raw stack text cross this boundary. */
export function projectOpenCodeNativeFailure(phase: OpenCodeNativeFailurePhase, error: unknown): OpenCodeNativeFailure {
  const result: OpenCodeNativeFailure = { phase, code: null, status: null, source: null, line: null, column: null };
  try {
    if (!error || typeof error !== 'object' || types.isProxy(error)) return result;
    const own = (value: unknown, key: string): unknown => {
      if (!value || typeof value !== 'object' || types.isProxy(value)) return undefined;
      const field = Object.getOwnPropertyDescriptor(value, key);
      return field && Object.hasOwn(field, 'value') ? field.value : undefined;
    };
    const cause = own(error, 'cause');
    const code = [own(error, 'code'), own(cause, 'code')].find(value =>
      typeof value === 'string' && nativeFailureCodes.has(value));
    const status = own(error, 'status');
    let stack = own(error, 'stack');
    // Node 24 may expose Error.stack as an own native accessor rather than a data property.
    // Invoke only that shared accessor on an unproxied native error, so client-deadline
    // subclasses keep their frame; any other getter, including a subclass override, is skipped.
    if (stack === undefined && nativeStackGetter && types.isNativeError(error) &&
        Object.getOwnPropertyDescriptor(error, 'stack')?.get === nativeStackGetter) {
      stack = nativeStackGetter.call(error);
    }
    if (typeof code === 'string') result.code = code;
    if (typeof status === 'number' && Number.isSafeInteger(status) && status >= 100 && status <= 599) result.status = status;
    const message = own(error, 'message');
    if (result.code === null && typeof message === 'string' && message.length <= 256 &&
        !message.includes('\n') && !message.includes('\r')) {
      result.code = nativeFailureMessages.get(message) ?? null;
      // Pinned http-request timeout and HTTP failure envelopes, including only catalog routes.
      if (/^OpenCode request timed out after \d{1,7}ms for \/(?:config(?:\/providers)?|provider(?:\/auth)?)$/.test(message))
        result.code = 'request_timeout';
      const http = /^OpenCode request failed \(([1-5]\d{2}) [^\r\n()]{0,128}\)$/.exec(message);
      if (http) {
        result.code = 'http_failure';
        result.status ??= Number(http[1]);
      }
    }
    if (typeof stack === 'string' && stack.length <= 32_768) {
      const frame = stack.split('\n').slice(1, 33).map(line =>
        /(?:\/|\\)(OpenCodeManagementHost|readOpenCodeCatalog)\.(?:[cm]?js|ts):(\d{1,7}):(\d{1,7})\)?$/.exec(line)).find(Boolean);
      if (frame) {
        result.source = frame[1] as OpenCodeNativeFailure['source'];
        result.line = Number(frame[2]); result.column = Number(frame[3]);
      }
    }
  } catch { /* An observation cannot replace the original error. */ }
  return result;
}

/** Catalog observation only; these captured facts never grant process or cleanup authority. */
export function createOpenCodeMetadataDiagnostic(
  selected: { profileId: string; configRevision: string },
  providerId?: string,
  write: (line: string) => void = writeDiagnostic
) {
  const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const identity = Object.freeze({ profileHash: hash([selected.profileId, selected.configRevision]),
    mode: providerId === undefined ? 'directory' : 'provider',
    providerHash: providerId === undefined ? null : hash(providerId) });
  let original: Readonly<{ pid: number; startIdentity: string }> | undefined;
  let closed = false;
  const emit = (stage: 'ready' | 'released' | 'cleanup-unknown') => {
    try {
      if (original) write(`legacy-agent-host: opencode-metadata ${JSON.stringify({ ...identity, ...original, stage })}\n`);
    } catch { /* Missing diagnostics cannot confirm custody or change the catalog result. */ }
  };
  return Object.freeze({
    nativeFailed(observation: OpenCodeNativeFailure): void {
      try {
        if (!nativeFailurePhases.has(observation.phase)) return;
        write('legacy-agent-host: opencode-metadata ' + JSON.stringify({ ...identity,
          stage: 'native-failed', ...observation }) + '\n');
      } catch { /* The original native failure remains authoritative. */ }
    },
    readFailed(observation: {
      stage: MetadataReadStage; reason: string; elapsedMs: number;
      deadlineExpired: boolean; aborted: boolean | null;
    }): void {
      try {
        const { stage, reason, elapsedMs, deadlineExpired, aborted } = observation;
        if (!metadataReadStages.has(stage) ||
            (reason !== 'unknown' && !metadataFailureReasons.has(reason)) ||
            !Number.isSafeInteger(elapsedMs) || elapsedMs < 0 || elapsedMs > 3_600_000 ||
            typeof deadlineExpired !== 'boolean' || !(aborted === null || typeof aborted === 'boolean')) return;
        write('legacy-agent-host: opencode-metadata ' + JSON.stringify({
          ...identity, stage: 'read-failed', readStage: stage, reason, elapsedMs, deadlineExpired, aborted,
        }) + '\n');
      } catch { /* The original read error and cleanup do not depend on this diagnostic sink. */ }
    },
    ready(value: { pid: number; startIdentity: string }): void {
      if (original || closed || !Number.isSafeInteger(value.pid) || value.pid <= 1 || !safeId(value.startIdentity)) return;
      original = Object.freeze({ pid: value.pid, startIdentity: value.startIdentity });
      emit('ready');
    },
    closed(confirmed: boolean): void {
      if (closed) return;
      closed = true;
      emit(confirmed ? 'released' : 'cleanup-unknown');
    },
  });
}

export type OpenCodeProbePhase = OpenCodeV2GraphPhase | OpenCodeCurrentnessPhase | 'run' | 'graph-start' | 'graph-done' | 'native-launch'
  | 'native-launch-returned' | 'native-endpoint-resolved' | 'startup-timer-aborted'
  | 'startup-parent-aborted' | 'startup-lifecycle-aborted' | 'startup-failed'
  | 'identity-start' | 'identity-request-start' | 'identity-custody-start' | 'identity-custody-returned' | 'identity-request-admitted'
  | `catalog-${1 | 2 | 3}-${'request-start' | 'custody-start' | 'custody-returned' | 'request-admitted' | 'lease-released'}`
  | `credential-${'catalog' | 'directory' | 'connect' | 'restore' | 'dispose'}-${'start' | 'returned'}`
  | `driver-readiness-${'session' | 'permissions' | 'plugins' | 'mcp'}-${'start' | 'settled'}`
  | 'credential-returned' | 'catalog-read-returned' | 'catalog-current-returned' | 'catalog-repeat'
  | 'attestation-observe-returned' | 'session-current-returned' | 'session-create-returned'
  | 'native-ready' | 'credential' | 'attestation' | 'attestation-returned' | 'session-create' | 'driver-open' | 'first-submit'
  | 'driver-open-returned' | 'first-submit-current-returned' | 'first-submit-returned';
const probePhases = new Set<OpenCodeProbePhase>(['run', 'graph-start', 'graph-done', 'native-launch',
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
  'driver-open-returned', 'first-submit-current-returned', 'first-submit-returned']);
const currentnessPhases = new Set<OpenCodeProbePhase>(['identity-currentness-summary',
  'catalog-1-currentness-summary', 'catalog-2-currentness-summary', 'catalog-3-currentness-summary',
  'credential-catalog-currentness-summary', 'credential-directory-currentness-summary', 'credential-connect-currentness-summary',
  'driver-readiness-currentness-summary']);

function currentnessStats(value: unknown): OpenCodeCurrentnessStats | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const fields = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(fields).length !== 2 || !Object.hasOwn(fields, 'currentCalls') ||
      !Object.hasOwn(fields, 'currentElapsedMs') || !fields.currentCalls || !fields.currentElapsedMs ||
      !('value' in fields.currentCalls) || !('value' in fields.currentElapsedMs)) return;
  const calls: unknown = fields.currentCalls.value, elapsed: unknown = fields.currentElapsedMs.value;
  if (typeof calls !== 'number' || !Number.isSafeInteger(calls) || calls < 0 || calls > 1_000_000 ||
      typeof elapsed !== 'number' || !Number.isSafeInteger(elapsed) || elapsed < 0 || elapsed > 3_600_000) return;
  return { currentCalls: calls, currentElapsedMs: elapsed };
}

const submitFailureCodes = new Set(['invalid-config', 'unavailable', 'dependency-unavailable', 'backpressure',
  'stale', 'unsupported', 'checkpoint-incompatible', 'checkpoint-missing', 'provider-failure', 'output-limit', 'unknown']);
interface ProbeSubmitSummary {
  readonly submitStatus: 'ok' | 'refused' | 'unclassified';
  readonly submitCode: string | null;
  readonly submitDelivery: 'known-not-sent' | 'unobserved';
}
function submitSummary(reply: unknown): ProbeSubmitSummary {
  const unobserved = { submitStatus: 'unclassified', submitCode: null, submitDelivery: 'unobserved' } as const;
  // Never reflect through a Proxy or inspect a success payload, even for diagnostics.
  if (!reply || typeof reply !== 'object' || types.isProxy(reply) || Array.isArray(reply)) return unobserved;
  const own = (key: string): unknown => {
    const field = Object.getOwnPropertyDescriptor(reply, key);
    return field && Object.hasOwn(field, 'value') ? field.value : undefined;
  };
  const ok = own('ok');
  if (ok === true) return { ...unobserved, submitStatus: 'ok' };
  if (ok !== false) return unobserved;
  const code = own('code'), delivery = own('delivery');
  return { submitStatus: 'refused', submitCode: typeof code === 'string' && submitFailureCodes.has(code) ? code : null,
    submitDelivery: delivery === 'known-not-sent' ? 'known-not-sent' : 'unobserved' };
}

function catalogRepeatSummary(value: unknown): OpenCodeCatalogRepeatObservation | undefined {
  try {
    if (!value || typeof value !== 'object' || types.isProxy(value) || Array.isArray(value)) return;
    const fields = Object.getOwnPropertyDescriptors(value);
    if (Reflect.ownKeys(fields).length !== 2 || !Object.hasOwn(fields, 'catalogProviderPresent') ||
        !Object.hasOwn(fields, 'catalogModelPresent') || !fields.catalogProviderPresent || !fields.catalogModelPresent ||
        !('value' in fields.catalogProviderPresent) || !('value' in fields.catalogModelPresent)) return;
    const provider: unknown = fields.catalogProviderPresent.value, model: unknown = fields.catalogModelPresent.value;
    if (typeof provider !== 'boolean' || typeof model !== 'boolean' || (provider && model)) return;
    return { catalogProviderPresent: provider, catalogModelPresent: model };
  } catch { return; }
}

/** Bounded observations only; no provider acceptance, readiness, process identity or release authority. */
export function createOpenCodeProbeDiagnostic(
  selected: { profileId: string; configRevision: string },
  commandId: string,
  probeDigest: string,
  write: (line: string) => void = writeDiagnostic,
  now: () => number = () => performance.now()
): (phase: OpenCodeProbePhase, detail?: OpenCodeCurrentnessStats | OpenCodeCatalogRepeatObservation | { readonly ok: boolean }) => void {
  try {
    const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const identity = Object.freeze({ profileHash: hash([selected.profileId, selected.configRevision]),
      commandHash: hash(commandId), probeDigest });
    const valid = typeof probeDigest === 'string' && /^[a-f0-9]{64}$/.test(probeDigest);
    const observed = new Set<OpenCodeProbePhase>();
    const summaries = new Set<OpenCodeProbePhase>();
    let started: number | undefined, count = 0;
    return (phase, detail) => {
      try {
        if (currentnessPhases.has(phase)) {
          const stats = currentnessStats(detail);
          if (!valid || started === undefined || !stats || summaries.has(phase)) return;
          summaries.add(phase);
          const at = now(), elapsedMs = Math.round(at - started);
          if (!Number.isFinite(at) || at < 0 || !Number.isSafeInteger(elapsedMs) ||
              elapsedMs < 0 || elapsedMs > 3_600_000) return;
          // Reference the last original phase; summaries never consume its sequence slots.
          write('legacy-agent-host: opencode-probe ' + JSON.stringify({ ...identity,
            phase, sequence: count, elapsedMs, ...stats }) + '\n');
          return;
        }
        if (detail !== undefined && phase !== 'first-submit-returned' && phase !== 'catalog-repeat') return;
        if (!valid || count >= probePhases.size || !probePhases.has(phase) || observed.has(phase)) return;
        observed.add(phase); count++;
        if (count > 1 && started === undefined) return;
        const at = now();
        if (!Number.isFinite(at) || at < 0) return;
        started ??= at;
        const elapsedMs = Math.round(at - started);
        if (!Number.isSafeInteger(elapsedMs) || elapsedMs < 0 || elapsedMs > 3_600_000) return;
        write('legacy-agent-host: opencode-probe ' + JSON.stringify({ ...identity,
          phase, sequence: count, elapsedMs,
          ...(phase === 'catalog-repeat' ? catalogRepeatSummary(detail) : {}),
          ...(phase === 'first-submit-returned' ? submitSummary(detail) : {}) }) + '\n');
      } catch { /* Diagnostics cannot replace an original probe operation or error. */ }
    };
  } catch { return () => {}; }
}

const probeCloseRunStates = new Set(['not-started', 'pending', 'true', 'false', 'threw']);
const probeCloseOutcomes = new Set(['unobserved', 'succeeded', 'failed', 'cancelled', 'unknown']);
const probeCloseErrorClasses = new Set(['none', 'held', 'invalid', 'conflict', 'busy', 'unknown']);
const probeCloseStages = new Set(['request-drain', 'owner-client', 'driver-close', 'server-stop', 'namespace', 'close-result']);
const probeCloseReasons = new Set(['unconfirmed', 'threw', 'identity']);
const probeCloseCodes = new Set(['ABORT_ERR', 'ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT',
  'UND_ERR_ABORTED', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
  'cleanup_unknown', 'authority_or_deadline', 'authority_mismatch', 'transport_failure',
  'http_failure', 'invalid_response', 'disposed']);

/** One already captured failed-close observation; no clock, authority read or error unwrapping. */
export function createOpenCodeProbeCloseDiagnostic(
  selected: { profileId: string; configRevision: string },
  commandId: string,
  probeDigest: string,
  write: (line: string) => void = writeDiagnostic
): (observation: unknown) => void {
  try {
    const profile = Object.getOwnPropertyDescriptor(selected, 'profileId');
    const revision = Object.getOwnPropertyDescriptor(selected, 'configRevision');
    if (!profile || !('value' in profile) || !revision || !('value' in revision) ||
        ![profile.value, revision.value, commandId].every(value => typeof value === 'string' && value.length > 0 && value.length <= 256) ||
        typeof probeDigest !== 'string' || !/^[a-f0-9]{64}$/.test(probeDigest)) return () => {};
    const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const identity = Object.freeze({ profileHash: hash([profile.value, revision.value]),
      commandHash: hash(commandId), probeDigest });
    let emitted = false;
    return observation => {
      try {
        if (emitted || !observation || typeof observation !== 'object' || Array.isArray(observation)) return;
        const fields = Object.getOwnPropertyDescriptors(observation);
        const read = (key: string): unknown => {
          const field = fields[key]; return field && 'value' in field ? field.value : undefined;
        };
        const runState = read('runState'), outcome = read('outcome'), errorClass = read('errorClass');
        const stage = read('stage'), reason = read('reason');
        const keys = ['probeDigest', 'runState', 'outcome', 'errorClass', 'stage', 'reason',
          ...(runState === 'threw' ? ['runErrorCode', 'runCauseCode'] : [])];
        if (Reflect.ownKeys(fields).length !== keys.length || keys.some(key => {
          const field = fields[key]; return !Object.hasOwn(fields, key) || !field || !('value' in field);
        }) ||
            read('probeDigest') !== probeDigest ||
            typeof runState !== 'string' || !probeCloseRunStates.has(runState) ||
            typeof outcome !== 'string' || !probeCloseOutcomes.has(outcome) ||
            typeof errorClass !== 'string' || !probeCloseErrorClasses.has(errorClass) ||
            typeof stage !== 'string' || !probeCloseStages.has(stage) ||
            typeof reason !== 'string' || !probeCloseReasons.has(reason)) return;
        const runErrorCode = read('runErrorCode'), runCauseCode = read('runCauseCode');
        if (runState === 'threw' && ![runErrorCode, runCauseCode].every(value =>
          value === null || typeof value === 'string' && probeCloseCodes.has(value))) return;
        const line = 'legacy-agent-host: opencode-probe-close-failed ' + JSON.stringify({
          ...identity, runState, outcome, errorClass, stage, reason,
          ...(runState === 'threw' ? { runErrorCode, runCauseCode } : {}),
        }) + '\n';
        if (Buffer.byteLength(line) > 768) return;
        emitted = true; // A lost sink write cannot select a later failure instead.
        write(line);
      } catch { /* Private observation cannot alter the original failed close or channel. */ }
    };
  } catch { return () => {}; }
}
