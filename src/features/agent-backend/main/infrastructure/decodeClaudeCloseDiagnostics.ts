import { TextDecoder } from 'node:util';

import {
  isClaudeManagementCode,
  isClaudeManagementStage,
  isMetadataReadReason,
  isOpenCodeCatalogPhase,
} from './claudeManagementDiagnosticValues';
import { createHostPreparationTimingDecoder } from './decodeHostPreparationTiming';
import { createWindowsLaunchRefusalDecoder } from './decodeWindowsLaunchRefusal';

const prefix = 'legacy-agent-host: claude-close ';
const stages = new Set([
  'custody-confirmed',
  'custody-unconfirmed',
  'custody-error',
  'sdk-close-completed',
  'sdk-close-error',
  'sdk-read-completed',
  'sdk-read-error',
  'capture-close-completed',
  'capture-close-error',
]);
const runtimeOpenPrefix = 'legacy-agent-host: runtime-open ';
const runtimeOpenPhases = {
  factory: new Set([
    'selection',
    'authority',
    'worktree',
    'model-readiness',
    'bindings',
    'endpoint',
    'provider-prepare',
    'provider-create',
    'interactions',
    'driver-open',
    'driver-wrap',
  ]),
  runtime: new Set([
    'authority',
    'driver-open',
    'session-ref',
    'publish',
    'observe',
    'sealed-close',
    'readiness',
    'readiness-publish',
  ]),
};
const runtimeOpenCategories = new Set([
  'invalid',
  'conflict',
  'forbidden',
  'held',
  'busy',
  'aborted',
  'deadline',
  'unknown',
]);
export interface RuntimeOpenDiagnostic {
  readonly profileHash: string;
  readonly configurationHash: string;
  readonly source: 'factory' | 'runtime';
  readonly phase: string;
  readonly category: string;
  readonly observedAtMs: number;
}
const metadataPrefix = 'legacy-agent-host: opencode-metadata ';
const catalogPrefix = 'legacy-agent-host: opencode-catalog ';
const catalogInputKinds = new Set(['explicit-provider', 'include-models', 'directory', 'runtime']);
export interface OpenCodeCatalogDiagnostic {
  readonly requestIdHash: string;
  readonly inputKind: string;
  readonly phase: string;
}
const probePrefix = 'legacy-agent-host: opencode-probe ';
const probeClosePrefix = 'legacy-agent-host: opencode-probe-close-failed ';
const probeCloseRunStates = new Set(['not-started', 'pending', 'true', 'false', 'threw']);
const probeCloseOutcomes = new Set(['unobserved', 'succeeded', 'failed', 'cancelled', 'unknown']);
const probeCloseErrorClasses = new Set(['none', 'held', 'invalid', 'conflict', 'busy', 'unknown']);
const probeCloseStages = new Set([
  'request-drain',
  'owner-client',
  'driver-close',
  'server-stop',
  'namespace',
  'close-result',
]);
const probeCloseReasons = new Set(['unconfirmed', 'threw', 'identity']);
const probeCloseCodes = new Set([
  'ABORT_ERR',
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'ETIMEDOUT',
  'UND_ERR_ABORTED',
  'UND_ERR_SOCKET',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'cleanup_unknown',
  'authority_or_deadline',
  'authority_mismatch',
  'transport_failure',
  'http_failure',
  'invalid_response',
  'disposed',
]);
export interface OpenCodeProbeCloseDiagnostic {
  readonly profileHash: string;
  readonly commandHash: string;
  readonly probeDigest: string;
  readonly runState: string;
  readonly outcome: string;
  readonly errorClass: string;
  readonly stage: string;
  readonly reason: string;
  readonly runErrorCode?: string | null;
  readonly runCauseCode?: string | null;
}
const probePhases = new Set([
  'run',
  'graph-start',
  'graph-done',
  'native-launch',
  'native-ready',
  'graph-manifest-verified',
  'graph-inventory-indexed',
  'graph-census-returned',
  'graph-files-quarter',
  'graph-files-half',
  'graph-files-three-quarters',
  'graph-files-returned',
  'native-launch-returned',
  'native-endpoint-resolved',
  'startup-timer-aborted',
  'startup-parent-aborted',
  'startup-lifecycle-aborted',
  'startup-failed',
  'identity-start',
  'identity-request-start',
  'identity-custody-start',
  'identity-custody-returned',
  'identity-request-admitted',
  'catalog-1-request-start',
  'catalog-1-custody-start',
  'catalog-1-custody-returned',
  'catalog-1-request-admitted',
  'catalog-1-lease-released',
  'catalog-2-request-start',
  'catalog-2-custody-start',
  'catalog-2-custody-returned',
  'catalog-2-request-admitted',
  'catalog-2-lease-released',
  'catalog-3-request-start',
  'catalog-3-custody-start',
  'catalog-3-custody-returned',
  'catalog-3-request-admitted',
  'catalog-3-lease-released',
  'credential-catalog-start',
  'credential-catalog-returned',
  'credential-directory-start',
  'credential-directory-returned',
  'credential-connect-start',
  'credential-connect-returned',
  'credential-restore-start',
  'credential-restore-returned',
  'credential-dispose-start',
  'credential-dispose-returned',
  'credential-returned',
  'driver-readiness-session-start',
  'driver-readiness-session-settled',
  'driver-readiness-permissions-start',
  'driver-readiness-permissions-settled',
  'driver-readiness-plugins-start',
  'driver-readiness-plugins-settled',
  'driver-readiness-mcp-start',
  'driver-readiness-mcp-settled',
  'catalog-read-returned',
  'catalog-current-returned',
  'catalog-repeat',
  'attestation-observe-returned',
  'session-current-returned',
  'session-create-returned',
  'credential',
  'attestation',
  'attestation-returned',
  'session-create',
  'driver-open',
  'first-submit',
  'driver-open-returned',
  'first-submit-current-returned',
  'first-submit-returned',
]);
const submitFailureCodes = new Set([
  'invalid-config',
  'unavailable',
  'dependency-unavailable',
  'backpressure',
  'stale',
  'unsupported',
  'checkpoint-incompatible',
  'checkpoint-missing',
  'provider-failure',
  'output-limit',
  'unknown',
]);
const currentnessPhases = new Set([
  'identity-currentness-summary',
  'catalog-1-currentness-summary',
  'catalog-2-currentness-summary',
  'catalog-3-currentness-summary',
  'credential-catalog-currentness-summary',
  'credential-directory-currentness-summary',
  'credential-connect-currentness-summary',
  'driver-readiness-currentness-summary',
]);
export interface OpenCodeProbeDiagnostic {
  readonly profileHash: string;
  readonly commandHash: string;
  readonly probeDigest: string;
  readonly phase: string;
  readonly sequence: number;
  readonly elapsedMs: number;
  readonly currentCalls?: number;
  readonly currentElapsedMs?: number;
  readonly submitStatus?: 'ok' | 'refused' | 'unclassified';
  readonly submitCode?: string | null;
  readonly submitDelivery?: 'known-not-sent' | 'unobserved';
  readonly catalogProviderPresent?: boolean;
  readonly catalogModelPresent?: boolean;
}
interface OpenCodeMetadataIdentity {
  readonly profileHash: string;
  readonly mode: 'directory' | 'provider';
  readonly providerHash: string | null;
}
interface OpenCodeMetadataLifecycleDiagnostic extends OpenCodeMetadataIdentity {
  readonly pid: number;
  readonly startIdentity: string;
  readonly stage: 'ready' | 'released' | 'cleanup-unknown';
}
interface OpenCodeMetadataReadFailureDiagnostic extends OpenCodeMetadataIdentity {
  readonly pid?: never;
  readonly startIdentity?: never;
  readonly stage: 'read-failed';
  readonly readStage: string;
  readonly reason: string;
  readonly elapsedMs: number;
  readonly deadlineExpired: boolean;
  readonly aborted: boolean | null;
}
export type OpenCodeMetadataDiagnostic =
  | OpenCodeMetadataLifecycleDiagnostic
  | OpenCodeMetadataReadFailureDiagnostic
  | (OpenCodeMetadataIdentity & {
      readonly pid?: never;
      readonly startIdentity?: never;
      readonly stage: 'native-failed';
      readonly phase: string;
      readonly code: string | null;
      readonly status: number | null;
      readonly source: 'OpenCodeManagementHost' | 'readOpenCodeCatalog' | null;
      readonly line: number | null;
      readonly column: number | null;
    });
const nativeFailurePhases = new Set([
  'admission',
  'start-admission',
  'launch',
  'config-poll',
  'config-witness',
  'config-deadline',
  'verify-config',
  'catalog-action',
  'final-current',
]);
const nativeFailureCodes = new Set([
  'invalid-profile',
  'unavailable',
  'profile-changed',
  'held',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ENOENT',
  'EACCES',
  'ABORT_ERR',
  'transport_failure',
  'http_failure',
  'invalid_response',
  'disposed',
  'body_limit',
  'media_type',
  'request_timeout',
  'operation_deadline',
  'body_byte_limit',
  'json_depth_token_limit',
  'json_list_limit',
  'catalog_model_limit',
]);
const metadataReadStages = new Set([
  'admission',
  'native-client',
  'identity',
  'plugins',
  'permissions',
  'mcp',
  'credential',
  'directory',
  'activation-wait',
  'current',
  'projection',
  'dispose',
  'result-current',
]);
const managementPrefix = 'legacy-agent-host: claude-management ';
export interface ClaudeManagementDiagnostic {
  readonly profileHash: string;
  readonly namespaceHash: string;
  readonly commandHash: string | null;
  readonly stage: string;
  readonly code: string;
}
const hash = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const bindingKeys = ['backendId', 'teamId', 'runId', 'memberId', 'generation'] as const;
type Binding = Readonly<Record<(typeof bindingKeys)[number], string>>;
export interface ClaudeCloseDiagnostic {
  readonly binding: Binding;
  readonly sessionRef: string;
  readonly stage: string;
  readonly physicalConfirmed: boolean;
}
const exact = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));
const safeId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/.test(value);

/** Private stderr is untrusted: discard everything except this bounded, fixed record shape. */
export function decodeClaudeCloseDiagnostics(
  retain: (value: ClaudeCloseDiagnostic) => void | Promise<void>,
  retainManagement?: (value: ClaudeManagementDiagnostic) => void | Promise<void>,
  retainMetadata?: (value: OpenCodeMetadataDiagnostic) => void | Promise<void>,
  retainProbe?: (value: OpenCodeProbeDiagnostic) => void | Promise<void>,
  retainRuntimeOpen?: (value: RuntimeOpenDiagnostic) => void | Promise<void>,
  retainProbeClose?: (value: OpenCodeProbeCloseDiagnostic) => void | Promise<void>,
  retainCatalog?: (value: OpenCodeCatalogDiagnostic) => void | Promise<void>,
  retainPreparation?: Parameters<typeof createHostPreparationTimingDecoder>[0],
  retainWindowsLaunch?: Parameters<typeof createWindowsLaunchRefusalDecoder>[0]
): (chunk: Buffer) => void {
  const preparation = createHostPreparationTimingDecoder(retainPreparation);
  const windowsLaunch = createWindowsLaunchRefusalDecoder(retainWindowsLaunch);
  let pending = Buffer.alloc(0);
  let discard = false;
  const emit = (line: Buffer): void => {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(line);
      if (preparation(text) || windowsLaunch(text)) return;
      if (text.startsWith(catalogPrefix)) {
        if (!retainCatalog || line.length + 1 > 256) return;
        const value: unknown = JSON.parse(text.slice(catalogPrefix.length));
        if (
          !exact(value, ['requestIdHash', 'inputKind', 'phase']) ||
          !hash(value.requestIdHash) ||
          typeof value.inputKind !== 'string' ||
          !catalogInputKinds.has(value.inputKind) ||
          typeof value.phase !== 'string' ||
          !isOpenCodeCatalogPhase(value.phase)
        )
          return;
        const diagnostic = Object.freeze({
          requestIdHash: value.requestIdHash,
          inputKind: value.inputKind,
          phase: value.phase,
        });
        void Promise.resolve(retainCatalog(diagnostic)).catch(() => {
          /* Never reject transport. */
        });
        return;
      }
      if (text.startsWith(runtimeOpenPrefix)) {
        if (!retainRuntimeOpen) return;
        const value: unknown = JSON.parse(text.slice(runtimeOpenPrefix.length));
        if (
          !exact(value, [
            'profileHash',
            'configurationHash',
            'source',
            'phase',
            'category',
            'observedAtMs',
          ]) ||
          !hash(value.profileHash) ||
          !hash(value.configurationHash) ||
          !(value.source === 'factory' || value.source === 'runtime') ||
          typeof value.phase !== 'string' ||
          !runtimeOpenPhases[value.source].has(value.phase) ||
          typeof value.category !== 'string' ||
          !runtimeOpenCategories.has(value.category) ||
          typeof value.observedAtMs !== 'number' ||
          !Number.isSafeInteger(value.observedAtMs) ||
          value.observedAtMs < 0
        )
          return;
        const diagnostic: RuntimeOpenDiagnostic = Object.freeze({
          profileHash: value.profileHash,
          configurationHash: value.configurationHash,
          source: value.source,
          phase: value.phase,
          category: value.category,
          observedAtMs: value.observedAtMs,
        });
        void Promise.resolve(retainRuntimeOpen(diagnostic)).catch(() => {
          /* Diagnostic loss cannot settle an original Runtime open or cleanup. */
        });
        return;
      }
      if (text.startsWith(probeClosePrefix)) {
        if (!retainProbeClose || line.length + 1 > 768) return;
        const value: unknown = JSON.parse(text.slice(probeClosePrefix.length));
        const keys = [
          'profileHash',
          'commandHash',
          'probeDigest',
          'runState',
          'outcome',
          'errorClass',
          'stage',
          'reason',
        ];
        if (!exact(value, keys) && !exact(value, [...keys, 'runErrorCode', 'runCauseCode'])) return;
        if (
          !hash(value.profileHash) ||
          !hash(value.commandHash) ||
          !hash(value.probeDigest) ||
          typeof value.runState !== 'string' ||
          !probeCloseRunStates.has(value.runState) ||
          typeof value.outcome !== 'string' ||
          !probeCloseOutcomes.has(value.outcome) ||
          typeof value.errorClass !== 'string' ||
          !probeCloseErrorClasses.has(value.errorClass) ||
          typeof value.stage !== 'string' ||
          !probeCloseStages.has(value.stage) ||
          typeof value.reason !== 'string' ||
          !probeCloseReasons.has(value.reason) ||
          (value.runState === 'threw') !== Object.hasOwn(value, 'runErrorCode')
        )
          return;
        const code = (field: unknown): field is string | null =>
          field === null || (typeof field === 'string' && probeCloseCodes.has(field));
        let runCodes: { runErrorCode: string | null; runCauseCode: string | null } | undefined;
        if (value.runState === 'threw') {
          if (!code(value.runErrorCode) || !code(value.runCauseCode)) return;
          runCodes = { runErrorCode: value.runErrorCode, runCauseCode: value.runCauseCode };
        }
        const diagnostic: OpenCodeProbeCloseDiagnostic = Object.freeze({
          profileHash: value.profileHash,
          commandHash: value.commandHash,
          probeDigest: value.probeDigest,
          runState: value.runState,
          outcome: value.outcome,
          errorClass: value.errorClass,
          stage: value.stage,
          reason: value.reason,
          ...runCodes,
        });
        void Promise.resolve(retainProbeClose(diagnostic)).catch(() => {
          /* Failure observations never settle original probe cleanup or release debt. */
        });
        return;
      }
      if (text.startsWith(probePrefix)) {
        if (!retainProbe) return;
        const value: unknown = JSON.parse(text.slice(probePrefix.length));
        const keys = [
          'profileHash',
          'commandHash',
          'probeDigest',
          'phase',
          'sequence',
          'elapsedMs',
        ];
        if (
          !exact(value, keys) &&
          !exact(value, [...keys, 'currentCalls', 'currentElapsedMs']) &&
          !exact(value, [...keys, 'submitStatus', 'submitCode', 'submitDelivery']) &&
          !exact(value, [...keys, 'catalogProviderPresent', 'catalogModelPresent'])
        )
          return;
        const summary = typeof value.phase === 'string' && currentnessPhases.has(value.phase);
        const submitted = value.phase === 'first-submit-returned';
        const catalogRepeat = Object.hasOwn(value, 'catalogProviderPresent');
        if (
          summary !== Object.hasOwn(value, 'currentCalls') ||
          submitted !== Object.hasOwn(value, 'submitStatus') ||
          !hash(value.profileHash) ||
          !hash(value.commandHash) ||
          !hash(value.probeDigest) ||
          typeof value.phase !== 'string' ||
          !(probePhases.has(value.phase) || summary) ||
          typeof value.sequence !== 'number' ||
          !Number.isSafeInteger(value.sequence) ||
          value.sequence < 1 ||
          value.sequence > probePhases.size ||
          typeof value.elapsedMs !== 'number' ||
          !Number.isSafeInteger(value.elapsedMs) ||
          value.elapsedMs < 0 ||
          value.elapsedMs > 3_600_000
        )
          return;
        if (
          summary &&
          (typeof value.currentCalls !== 'number' ||
            !Number.isSafeInteger(value.currentCalls) ||
            value.currentCalls < 0 ||
            value.currentCalls > 1_000_000 ||
            typeof value.currentElapsedMs !== 'number' ||
            !Number.isSafeInteger(value.currentElapsedMs) ||
            value.currentElapsedMs < 0 ||
            value.currentElapsedMs > 3_600_000)
        )
          return;
        if (
          submitted &&
          (!(
            value.submitStatus === 'ok' ||
            value.submitStatus === 'refused' ||
            value.submitStatus === 'unclassified'
          ) ||
            !(
              value.submitCode === null ||
              (typeof value.submitCode === 'string' && submitFailureCodes.has(value.submitCode))
            ) ||
            !(value.submitDelivery === 'known-not-sent' || value.submitDelivery === 'unobserved') ||
            (value.submitStatus !== 'refused' &&
              (value.submitCode !== null || value.submitDelivery !== 'unobserved')))
        )
          return;
        if (
          catalogRepeat &&
          (value.phase !== 'catalog-repeat' ||
            typeof value.catalogProviderPresent !== 'boolean' ||
            typeof value.catalogModelPresent !== 'boolean' ||
            (value.catalogProviderPresent && value.catalogModelPresent))
        )
          return;
        const diagnostic: OpenCodeProbeDiagnostic = Object.freeze({
          profileHash: value.profileHash,
          commandHash: value.commandHash,
          probeDigest: value.probeDigest,
          phase: value.phase,
          sequence: value.sequence,
          elapsedMs: value.elapsedMs,
          ...(summary
            ? {
                currentCalls: value.currentCalls as number,
                currentElapsedMs: value.currentElapsedMs as number,
              }
            : {}),
          ...(submitted
            ? {
                submitStatus: value.submitStatus as OpenCodeProbeDiagnostic['submitStatus'],
                submitCode: value.submitCode as string | null,
                submitDelivery: value.submitDelivery as OpenCodeProbeDiagnostic['submitDelivery'],
              }
            : {}),
          ...(catalogRepeat
            ? {
                catalogProviderPresent: value.catalogProviderPresent as boolean,
                catalogModelPresent: value.catalogModelPresent as boolean,
              }
            : {}),
        });
        void Promise.resolve(retainProbe(diagnostic)).catch(() => {
          /* Missing observations cannot settle the original probe or its cleanup. */
        });
        return;
      }
      if (text.startsWith(metadataPrefix)) {
        if (!retainMetadata) return;
        const value: unknown = JSON.parse(text.slice(metadataPrefix.length));
        if (
          exact(value, [
            'profileHash',
            'mode',
            'providerHash',
            'stage',
            'phase',
            'code',
            'status',
            'source',
            'line',
            'column',
          ]) &&
          value.stage === 'native-failed'
        ) {
          if (
            !hash(value.profileHash) ||
            !(value.mode === 'directory' || value.mode === 'provider') ||
            !(value.providerHash === null || hash(value.providerHash)) ||
            (value.mode === 'directory') !== (value.providerHash === null) ||
            typeof value.phase !== 'string' ||
            !nativeFailurePhases.has(value.phase) ||
            !(
              value.code === null ||
              (typeof value.code === 'string' && nativeFailureCodes.has(value.code))
            ) ||
            !(
              value.status === null ||
              (typeof value.status === 'number' &&
                Number.isSafeInteger(value.status) &&
                value.status >= 100 &&
                value.status <= 599)
            ) ||
            !(
              value.source === null ||
              value.source === 'OpenCodeManagementHost' ||
              value.source === 'readOpenCodeCatalog'
            ) ||
            ![value.line, value.column].every(
              (n) =>
                n === null ||
                (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 9_999_999)
            ) ||
            (value.line === null) !== (value.column === null) ||
            (value.source === null) !== (value.line === null && value.column === null)
          )
            return;
          const diagnostic: OpenCodeMetadataDiagnostic = Object.freeze({
            profileHash: value.profileHash,
            mode: value.mode,
            providerHash: value.providerHash,
            stage: 'native-failed',
            phase: value.phase,
            code: value.code,
            status: value.status,
            source: value.source,
            line: value.line as number | null,
            column: value.column as number | null,
          });
          void Promise.resolve(retainMetadata(diagnostic)).catch(() => {});
          return;
        }
        if (
          exact(value, [
            'profileHash',
            'mode',
            'providerHash',
            'stage',
            'readStage',
            'reason',
            'elapsedMs',
            'deadlineExpired',
            'aborted',
          ]) &&
          value.stage === 'read-failed'
        ) {
          if (
            !hash(value.profileHash) ||
            !(value.mode === 'directory' || value.mode === 'provider') ||
            !(value.providerHash === null || hash(value.providerHash)) ||
            (value.mode === 'directory') !== (value.providerHash === null) ||
            typeof value.readStage !== 'string' ||
            !metadataReadStages.has(value.readStage) ||
            typeof value.reason !== 'string' ||
            !isMetadataReadReason(value.reason) ||
            typeof value.elapsedMs !== 'number' ||
            !Number.isSafeInteger(value.elapsedMs) ||
            value.elapsedMs < 0 ||
            value.elapsedMs > 3_600_000 ||
            typeof value.deadlineExpired !== 'boolean' ||
            !(value.aborted === null || typeof value.aborted === 'boolean')
          )
            return;
          const diagnostic: OpenCodeMetadataDiagnostic = Object.freeze({
            profileHash: value.profileHash,
            mode: value.mode,
            providerHash: value.providerHash,
            stage: 'read-failed',
            readStage: value.readStage,
            reason: value.reason,
            elapsedMs: value.elapsedMs,
            deadlineExpired: value.deadlineExpired,
            aborted: value.aborted,
          });
          void Promise.resolve(retainMetadata(diagnostic)).catch(() => {
            /* Failure diagnostics never determine the original read or cleanup outcome. */
          });
          return;
        }
        if (
          !exact(value, ['profileHash', 'mode', 'providerHash', 'pid', 'startIdentity', 'stage']) ||
          !hash(value.profileHash) ||
          !(value.mode === 'directory' || value.mode === 'provider') ||
          !(value.providerHash === null || hash(value.providerHash)) ||
          (value.mode === 'directory') !== (value.providerHash === null) ||
          typeof value.pid !== 'number' ||
          !Number.isSafeInteger(value.pid) ||
          value.pid <= 1 ||
          !safeId(value.startIdentity) ||
          !(
            value.stage === 'ready' ||
            value.stage === 'released' ||
            value.stage === 'cleanup-unknown'
          )
        )
          return;
        const diagnostic: OpenCodeMetadataDiagnostic = Object.freeze({
          profileHash: value.profileHash,
          mode: value.mode,
          providerHash: value.providerHash,
          pid: value.pid,
          startIdentity: value.startIdentity,
          stage: value.stage,
        });
        void Promise.resolve(retainMetadata(diagnostic)).catch(() => {
          /* A private observation never changes transport or cleanup outcomes. */
        });
        return;
      }
      if (text.startsWith(managementPrefix)) {
        if (!retainManagement) return;
        const value: unknown = JSON.parse(text.slice(managementPrefix.length));
        if (
          !exact(value, ['profileHash', 'namespaceHash', 'commandHash', 'stage', 'code']) ||
          !hash(value.profileHash) ||
          !hash(value.namespaceHash) ||
          !(value.commandHash === null || hash(value.commandHash)) ||
          typeof value.stage !== 'string' ||
          !isClaudeManagementStage(value.stage) ||
          typeof value.code !== 'string' ||
          !isClaudeManagementCode(value.code)
        )
          return;
        const diagnostic = Object.freeze({
          profileHash: value.profileHash,
          namespaceHash: value.namespaceHash,
          commandHash: value.commandHash,
          stage: value.stage,
          code: value.code,
        });
        void Promise.resolve(retainManagement(diagnostic)).catch(() => {
          /* Never reject transport. */
        });
        return;
      }
      if (!text.startsWith(prefix)) return;
      const value: unknown = JSON.parse(text.slice(prefix.length));
      if (
        !exact(value, ['binding', 'sessionRef', 'stage', 'physicalConfirmed']) ||
        !exact(value.binding, bindingKeys) ||
        !Object.values(value.binding).every(safeId) ||
        !safeId(value.sessionRef) ||
        typeof value.stage !== 'string' ||
        !stages.has(value.stage) ||
        typeof value.physicalConfirmed !== 'boolean'
      )
        return;
      if (
        value.stage.startsWith('custody-') &&
        value.physicalConfirmed !== (value.stage === 'custody-confirmed')
      )
        return;
      const diagnostic = Object.freeze({
        binding: Object.freeze({ ...value.binding }) as Binding,
        sessionRef: value.sessionRef,
        stage: value.stage,
        physicalConfirmed: value.physicalConfirmed,
      });
      void Promise.resolve(retain(diagnostic)).catch(() => {
        /* Never reject transport. */
      });
    } catch {
      /* Malformed stderr and sink failures never determine command outcomes. */
    }
  };
  return (chunk) => {
    let offset = 0;
    while (offset < chunk.length) {
      const newline = chunk.indexOf(10, offset);
      const end = newline < 0 ? chunk.length : newline;
      if (!discard) {
        if (pending.length + end - offset > 8192) {
          pending = Buffer.alloc(0);
          discard = true;
        } else pending = Buffer.concat([pending, chunk.subarray(offset, end)]);
      }
      if (newline < 0) break;
      if (!discard) emit(pending);
      pending = Buffer.alloc(0);
      discard = false;
      offset = newline + 1;
    }
  };
}
