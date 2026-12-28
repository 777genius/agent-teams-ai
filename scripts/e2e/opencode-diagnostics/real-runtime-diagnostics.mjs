// real-runtime-diagnostics.mjs projects failure evidence from existing disposable Desktop profiles into closed diagnostic records. The readers bound file sizes and record counts, omit private joins and free-form output, and leave the original runtime result unchanged.
import { constants } from 'node:fs';
import { appendFile, open, writeFile } from 'node:fs/promises';
import path from 'node:path';

const maxBytes = 2 * 1024 * 1024;
const codes = new Set(['invalid', 'conflict', 'busy', 'held', 'unavailable']);
// Closed diagnostic projection of runtimeSourceRefusalSchema plus the default
// outcome, also used by the cold-dashboard reader. This preflight runs before
// dependencies are installed or Host dist exists.
const reasons = new Set([
  'unqualified-version',
  'generation-change-unqualified',
  'native-version-mismatch',
  'native-outcome-unknown',
  'cleanup-unconfirmed',
  'source-changed',
  'configuration-invalid',
  'configuration-changed',
  'unavailable',
]);

const nativePhases = new Set([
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
const nativeCodes = new Set([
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

/** Validate the existing Main records, then omit every identity and free-form field. */
function projectHostStage(row) {
  if (
    row?.v !== 1 ||
    row.process !== 'main' ||
    row.level !== 'diagnostic' ||
    typeof row.message !== 'string'
  )
    return;
  const catalog = row.namespace === 'Host:OpenCodeCatalog';
  const prefix = catalog ? 'OpenCode catalog request stage ' : 'OpenCode metadata stage ';
  if ((!catalog && row.namespace !== 'Host:OpenCodeMetadata') || !row.message.startsWith(prefix))
    return;
  const value = JSON.parse(row.message.slice(prefix.length));
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const keys = Object.keys(value).sort().join(',');
  const hash = (v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
  const hostPid = Number.isSafeInteger(value.hostPid) && value.hostPid > 1;
  if (catalog) {
    const main = value.phase === 'main-admitted';
    if (
      keys !== (main ? 'inputKind,phase,requestIdHash' : 'hostPid,inputKind,phase,requestIdHash') ||
      !hash(value.requestIdHash) ||
      !['directory', 'include-models', 'explicit-provider', 'runtime'].includes(value.inputKind) ||
      (!main &&
        (!hostPid ||
          (![
            'queued',
            'joined',
            'started',
            'returned',
            'capture-failed',
            'initialize-failed',
            'prepare-failed',
            'admission-failed',
            'prepare-source-failed',
            'prepare-target-profile-failed',
            'prepare-win-launcher-failed',
            'prepare-final-current-failed',
            'prepare-win-local-failed',
            'prepare-win-bridge-failed',
            'prepare-win-request-failed',
            'prepare-win-reply-refused',
            'prepare-win-reply-unknown',
            'prepare-win-reply-invalid',
            'prepare-win-reply-unavailable',
            'prepare-win-settlement-failed',
            'prepare-win-post-failed',
            'v1-read-failed',
            'v1-result-failed',
            'failure-truncated',
          ].includes(value.phase) &&
            !v2CatalogReadStage.test(value.phase))))
    )
      return;
    return { kind: 'catalog', phase: value.phase, inputKind: value.inputKind };
  }
  if (
    keys !== 'code,column,hostPid,line,mode,phase,profileHash,providerHash,source,stage,status' ||
    !hostPid ||
    !hash(value.profileHash) ||
    !['directory', 'provider'].includes(value.mode) ||
    !(value.providerHash === null || hash(value.providerHash)) ||
    (value.mode === 'directory') !== (value.providerHash === null) ||
    value.stage !== 'native-failed' ||
    !nativePhases.has(value.phase) ||
    !(value.code === null || nativeCodes.has(value.code)) ||
    !(
      value.status === null ||
      (Number.isSafeInteger(value.status) && value.status >= 100 && value.status <= 599)
    ) ||
    ![null, 'OpenCodeManagementHost', 'readOpenCodeCatalog'].includes(value.source) ||
    ![value.line, value.column].every(
      (n) => n === null || (Number.isSafeInteger(n) && n >= 0 && n <= 9_999_999)
    ) ||
    (value.line === null) !== (value.column === null) ||
    (value.source === null) !== (value.line === null && value.column === null)
  )
    return;
  return {
    kind: 'metadata',
    stage: 'native-failed',
    mode: value.mode,
    phase: value.phase,
    code: value.code,
    status: value.status,
    source: value.source,
    line: value.line,
    column: value.column,
  };
}

const qualificationStages = new Set(['admission', 'header', 'material', 'selection', 'final']);
for (const material of ['fulfilled', 'rejected']) {
  qualificationStages.add('settled:' + material);
  for (const selection of ['fulfilled', 'rejected'])
    qualificationStages.add('settled:' + material + ',' + selection);
}
const qualificationFrames = new Set([
  'prepareLauncherSelection',
  'captureRetainedRuntimeSourceOriginal',
  'originalGrant',
  'selectWindowsSourceOriginal',
  'prepareRetainedRuntimeSourceSelection',
  'applyWindowsEnvironmentSource',
  'captureWindowsLauncher',
  'materialCurrent',
  'preparing',
  'waiter',
  'readFingerprintIdentity',
  'assertLauncherOriginal',
  'assertLauncher',
  'material',
  'assertCurrent',
  'current',
  'parse',
]);
/** Closed Main qualify-launcher refusal: running guard, elapsed time, deadline state and closed frames. */
function projectWindowsQualification(row) {
  const prefix = 'Windows launcher qualification refusal ';
  if (
    row?.v !== 1 ||
    row.process !== 'main' ||
    row.level !== 'diagnostic' ||
    row.namespace !== 'Host:WindowsAllocation' ||
    typeof row.message !== 'string' ||
    !row.message.startsWith(prefix)
  )
    return;
  const v = JSON.parse(row.message.slice(prefix.length));
  if (
    v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.keys(v).sort().join(',') === 'deadlineExpired,elapsedMs,frames,stage' &&
    Array.isArray(v.frames) &&
    v.frames.length <= 6 &&
    v.frames.every((frame) => qualificationFrames.has(frame)) &&
    qualificationStages.has(v.stage) &&
    Number.isSafeInteger(v.elapsedMs) &&
    v.elapsedMs >= 0 &&
    v.elapsedMs <= 86_400_000 &&
    [true, false, null].includes(v.deadlineExpired)
  )
    return {
      stage: v.stage,
      elapsedMs: v.elapsedMs,
      deadlineExpired: v.deadlineExpired,
      frames: v.frames,
    };
}
/** Closed selection miss: counts, relation booleans and schema field names only. */
function projectWindowsSelectionMiss(v) {
  const count = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 256;
  const relation = (b) => b === true || b === false || b === null;
  return (
    v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    v.stage === 'selection' &&
    Object.keys(v).sort().join(',') ===
      'contextMatches,executableProfiles,indexMatches,matches,provider,providerProfiles,seedFields,seedMatches,selectionKind,sourceMatches,stage' &&
    ['claude', 'codex', 'opencode'].includes(v.provider) &&
    ['management-source', 'runtime-source'].includes(v.selectionKind) &&
    ['providerProfiles', 'executableProfiles', 'matches'].every((key) => count(v[key])) &&
    ['sourceMatches', 'indexMatches', 'contextMatches', 'seedMatches'].every((key) =>
      relation(v[key])
    ) &&
    Array.isArray(v.seedFields) &&
    v.seedFields.length <= 16 &&
    v.seedFields.every((key) => typeof key === 'string' && /^[A-Za-z]{1,32}$/.test(key))
  );
}
function parseWindowsSelectionMiss(row) {
  const prefix = 'Windows source selection refusal ';
  if (
    row?.v !== 1 ||
    row.process !== 'main' ||
    row.level !== 'diagnostic' ||
    row.namespace !== 'Host:WindowsSourceSelection' ||
    typeof row.message !== 'string' ||
    !row.message.startsWith(prefix)
  )
    return;
  const v = JSON.parse(row.message.slice(prefix.length));
  return projectWindowsSelectionMiss(v) ? v : undefined;
}

// Exact existing Main decoder values; collection remains dependency-free before build.
const claudeStages = new Set([
  'auth-cleanup',
  'host-metadata-guard',
  'host-metadata',
  'host-probe-guard',
  'host-probe',
  'host-probe-entry',
  'host-probe-current',
  'host-probe-result',
  'host-cleanup',
  'host-result-current',
  'probe-target',
  'probe-current',
  'probe-aborted',
  'probe-namespace-held',
  'probe-live',
  'probe-metadata-missing',
  'probe-metadata-wait',
  'probe-host',
  'probe-native',
  'host-probe-launch',
]);
const claudeCodes = new Set([
  'management.invalid',
  'management.conflict',
  'management.busy',
  'management.held',
  'claude.probe.invalid-config',
  'claude.probe.started',
  'claude.probe.confirmed',
  'claude.probe.refused',
  'claude.probe.refused.eof',
  'claude.probe.refused.initialization-invalid',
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
  'claude.probe.refused.forbidden-event',
  'claude.probe.refused.authority-lost',
  'claude.probe.cancelled',
  'claude.probe.timeout',
  'claude.probe.invalid-response',
  'claude.probe.output-limit',
  'claude.probe.unavailable',
  'claude.probe.cleanup-unconfirmed',
  'claude.metadata.invalid-config',
  'claude.metadata.cancelled',
  'claude.metadata.timeout',
  'claude.metadata.invalid-response',
  'claude.metadata.unavailable',
  'claude.metadata.cleanup-unconfirmed',
  'cleanup-unconfirmed',
  'unavailable',
  // Closed probe launch observations (legacy-agent-host createClaudeCloseDiagnostic.ts).
  'claude.launch.command-mismatch',
  'claude.launch.cwd-mismatch',
  'claude.launch.refused',
  'claude.launch.error-ENOENT',
  'claude.launch.error-EACCES',
  'claude.launch.error-EPERM',
  'claude.launch.error-EINVAL',
  'claude.launch.error-EBUSY',
  'claude.launch.error-ENAMETOOLONG',
  'claude.launch.error-EMFILE',
  'claude.launch.error-UNKNOWN',
  'claude.launch.error-other',
  'claude.launch.exit-0',
  'claude.launch.exit-1',
  'claude.launch.exit-2',
  'claude.launch.exit-signal',
  'claude.launch.exit-other',
  'claude.launch.exit-ntstatus-c0000135',
  'claude.launch.exit-ntstatus-c0000005',
  'claude.launch.exit-ntstatus-c0000409',
  'claude.launch.exit-ntstatus-c000013a',
  'claude.launch.exit-ntstatus-c0000142',
  'claude.launch.exit-ntstatus-other',
]);

/** Closed `claude.launch.*` codes of the last Host probe launch observations (at most 4), for the one-line stdout failure. */
export function projectClaudeLaunchCodes(receipt) {
  const rows = Array.isArray(receipt?.claudeStages) ? receipt.claudeStages : [];
  return rows
    .filter(
      (row) =>
        row !== null &&
        typeof row === 'object' &&
        row.stage === 'host-probe-launch' &&
        typeof row.code === 'string' &&
        row.code.startsWith('claude.launch.') &&
        claudeCodes.has(row.code)
    )
    .map((row) => row.code)
    .slice(-4);
}

/** Validate existing Claude records, then omit every private join hash. */
// Closed Create check vocabulary, kept in sync with src/main/composition/reportCreateCheckRefusal.ts.
const createCheckStages = new Set(['capture', 'draft', 'prepare', 'create', 'submit']);
const createCheckDetailReasons = new Set([
  'invalid',
  'conflict',
  'busy',
  'held',
  'hold',
  'unavailable',
  'invalid-binding',
  'binding-conflict',
  'budget-blocked',
  'shutting-down',
  'forbidden',
  'protocol-error',
  'transport-closed',
  'request-timeout',
  'capacity-exceeded',
  'remote-error',
  'remote-rejected',
]);
const createCheckDetailSites = new Set([
  'unknown',
  'sender-current',
  'registry',
  'capture-target',
  'host-client',
  'management-target',
  'source-refresh',
  'runtime-transport',
  'configured-draft',
  'model-preparation',
  'create-request',
  'creation-scope',
]);

function projectClaudeStage(row) {
  if (
    row?.v !== 1 ||
    row.process !== 'main' ||
    row.level !== 'diagnostic' ||
    row.namespace !== 'Host:ClaudeManagement' ||
    typeof row.message !== 'string' ||
    !row.message.startsWith('Claude management stage ')
  )
    return;
  const value = JSON.parse(row.message.slice('Claude management stage '.length));
  const hash = (v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(',') !== 'code,commandHash,namespaceHash,profileHash,stage' ||
    !hash(value.profileHash) ||
    !hash(value.namespaceHash) ||
    !(value.commandHash === null || hash(value.commandHash)) ||
    !claudeStages.has(value.stage) ||
    !claudeCodes.has(value.code)
  )
    return;
  return { stage: value.stage, code: value.code };
}

const hostStartupPhases = new Set([
  'profile-validation-start',
  'profile-validation-complete',
  'child-captured',
  'ready',
  'request-timeout',
  'request-admitted',
  'response-accepted',
  'owner-start',
  'owner-started',
  'read-start',
  'read-complete',
]);
const hostStartupKinds = new Set(['handshake', 'rpc', 'registry-list', 'retirement-read']);
const v2CatalogReadStage =
  /^v2-(?:admission|native-client|identity|plugins|permissions|mcp|credential|directory|activation-wait|current|projection|dispose|result-current)$/;
const hostPreparationStages = new Set([
  'entry',
  'initial-readiness',
  'profile',
  'target',
  'account',
  'file-key',
  'prepared',
  'management-start',
  'management-poll',
  'launcher-source',
  'launcher-qualify',
]);
const ms = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 86_400_000;

/** Closed Host request and preparation timing rows: names and numbers only (see
 * createCapturedHostDiagnostics.ts). A pending model check RPC has no response-accepted row. */
function projectHostTiming(row) {
  if (
    row?.v !== 1 ||
    row.process !== 'main' ||
    row.level !== 'diagnostic' ||
    typeof row.message !== 'string'
  )
    return;
  if (row.namespace === 'TEST:HostStartup' && row.message.startsWith('Host startup observation ')) {
    const v = JSON.parse(row.message.slice('Host startup observation '.length));
    const keys =
      v?.method === undefined
        ? 'elapsedMs,kind,observation,phase'
        : 'elapsedMs,kind,method,observation,phase';
    if (
      !v ||
      typeof v !== 'object' ||
      Object.keys(v).sort().join(',') !== keys ||
      !hostStartupPhases.has(v.phase) ||
      !hostStartupKinds.has(v.kind) ||
      !(
        v.method === undefined ||
        /^team\.launch\.(?:probe\.(?:read|start|cancel)|model\.configuration\.read)$/.test(v.method)
      ) ||
      !ms(v.observation) ||
      !ms(v.elapsedMs)
    )
      return;
    return {
      phase: v.phase,
      kind: v.kind,
      ...(v.method ? { method: v.method } : {}),
      observation: v.observation,
      elapsedMs: v.elapsedMs,
    };
  }
  if (row.namespace === 'Host:Preparation' && row.message.startsWith('Host preparation timing ')) {
    const v = JSON.parse(row.message.slice('Host preparation timing '.length));
    if (
      !v ||
      typeof v !== 'object' ||
      !hostPreparationStages.has(v.stage) ||
      !['enter', 'return'].includes(v.edge) ||
      !ms(v.ordinal) ||
      !ms(v.atMs) ||
      !ms(v.elapsedMs)
    )
      return;
    return {
      stage: v.stage,
      edge: v.edge,
      ordinal: v.ordinal,
      atMs: v.atMs,
      elapsedMs: v.elapsedMs,
    };
  }
}

const custodyOperations = new Set([
  'qualify-launcher',
  'allocate',
  'launch-chunk',
  'launch-commit',
  'prepare',
  'resume',
  'read',
  'write',
  'end',
  'observe',
  'stop',
  'release',
  'drain',
]);
const custodyOutcomes = new Set([
  'prepared',
  'unavailable',
  'allocated',
  'committed',
  'running',
  'data',
  'empty',
  'eof',
  'completed',
  'confirmed',
  'unknown',
  'released',
  'complete',
  'incomplete',
]);
const hostCloseReasons = new Set([
  'disposed',
  'input_eof',
  'input_error',
  'output_error',
  'signal',
  'frame_too_large',
  'invalid_utf8',
  'truncated_frame',
  'priority_overflow',
  'write_timeout',
]);
const transportCauses = new Set([
  'unencodable-frame',
  'priority-count',
  'priority-bytes',
  'reader-stalled',
  'stream-error',
]);
const desktopFailures =
  /^(?:transport-closed|request-timeout|protocol-error|profile-mismatch|capacity-exceeded|shutting-down)(?::write-stalled)?$/;
const selectionPhases = new Set([
  'assert-original',
  'descriptor-check',
  'claude-connection',
  'claude-connection-proof',
  'runtime-transport',
  'verify-file',
  'read-identity',
  'material-current',
  'preparing',
  'source',
  'base',
  'launcher',
]);
const integer = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 2 ** 40;
const callerFrame = /^(?:<other>|[A-Za-z_$][\w$.<>]{0,95})$/;
/** Closed sampled guard call sites: a known phase, plain function names and a sample count. */
function projectCallers(raw) {
  if (!Array.isArray(raw) || raw.length > 3) return;
  const callers = [];
  for (const value of raw) {
    if (
      !value ||
      Object.keys(value).sort().join(',') !== 'frames,phase,samples' ||
      !['assert-original', 'descriptor-check'].includes(value.phase) ||
      !Array.isArray(value.frames) ||
      value.frames.length > 12 ||
      !value.frames.every((frame) => typeof frame === 'string' && callerFrame.test(frame)) ||
      !integer(value.samples)
    )
      return;
    callers.push({ phase: value.phase, frames: [...value.frames], samples: value.samples });
  }
  return callers;
}
/** Closed phase totals keyed by a known phase label, or undefined when any entry is foreign. */
function projectPhases(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const phases = {};
  for (const [name, value] of Object.entries(raw)) {
    if (
      !selectionPhases.has(name) ||
      !value ||
      Object.keys(value).sort().join(',') !== 'asyncMs,count,syncMs' ||
      !integer(value.count) ||
      !ms(value.syncMs) ||
      !ms(value.asyncMs)
    )
      return;
    phases[name] = { count: value.count, syncMs: value.syncMs, asyncMs: value.asyncMs };
  }
  return phases;
}

/** Closed Main event-loop stall, Main custody operation timing and captured Host exit rows
 * (capturedHostMainTiming.ts, observeCapturedHostExit.ts): labels, numbers and the row time. */
function projectMainTiming(row) {
  if (row?.v !== 1 || row.process !== 'main' || row.level !== 'diagnostic') return;
  if (typeof row.message !== 'string' || typeof row.t !== 'string' || row.t.length > 32) return;
  const at = row.t;
  const parse = (prefix) =>
    row.message.startsWith(prefix) ? JSON.parse(row.message.slice(prefix.length)) : undefined;
  if (row.namespace === 'Host:MainTiming') {
    const stall = parse('Main event loop stall ');
    const stallPhases = projectPhases(stall?.phases);
    const stallCallers = projectCallers(stall?.callers);
    if (
      stall &&
      stallPhases &&
      stallCallers &&
      Object.keys(stall).sort().join(',') === 'blockedMs,callers,custody,phases,uptimeMs' &&
      ms(stall.blockedMs) &&
      integer(stall.uptimeMs) &&
      Array.isArray(stall.custody) &&
      stall.custody.length <= 8 &&
      stall.custody.every((value) => custodyOperations.has(value))
    )
      return {
        kind: 'stall',
        at,
        blockedMs: stall.blockedMs,
        uptimeMs: stall.uptimeMs,
        custody: stall.custody,
        phases: stallPhases,
        callers: stallCallers,
      };
    const selection = parse('Main launcher selection timing ');
    const phases = projectPhases(selection?.phases);
    if (
      selection &&
      phases &&
      Object.keys(selection).sort().join(',') === 'elapsedMs,phases,state' &&
      ['prepared', 'failed'].includes(selection.state) &&
      ms(selection.elapsedMs)
    )
      return {
        kind: 'selection',
        at,
        state: selection.state,
        elapsedMs: selection.elapsedMs,
        phases,
      };
    const overdue = parse('Main custody operation overdue ');
    if (
      overdue &&
      Object.keys(overdue).sort().join(',') === 'executedMs,operation,pendingPhases' &&
      custodyOperations.has(overdue.operation) &&
      ms(overdue.executedMs) &&
      Array.isArray(overdue.pendingPhases) &&
      overdue.pendingPhases.length <= 16 &&
      overdue.pendingPhases.every((name) => selectionPhases.has(name))
    )
      return {
        kind: 'overdue',
        at,
        operation: overdue.operation,
        executedMs: overdue.executedMs,
        pendingPhases: [...overdue.pendingPhases],
      };
    const timing = parse('Main custody operation timing ');
    if (
      timing &&
      custodyOperations.has(timing.operation) &&
      (timing.budgetMs === null || ms(timing.budgetMs)) &&
      ms(timing.executedMs) &&
      [true, false, null].includes(timing.lateForDeadline) &&
      ['completed', 'refused', 'unknown'].includes(timing.status) &&
      (timing.outcome === undefined || custodyOutcomes.has(timing.outcome)) &&
      Object.keys(timing).every((key) =>
        ['operation', 'budgetMs', 'executedMs', 'lateForDeadline', 'status', 'outcome'].includes(
          key
        )
      )
    )
      return {
        kind: 'custody',
        at,
        operation: timing.operation,
        budgetMs: timing.budgetMs,
        executedMs: timing.executedMs,
        lateForDeadline: timing.lateForDeadline,
        status: timing.status,
        ...(timing.outcome ? { outcome: timing.outcome } : {}),
      };
    return;
  }
  if (row.namespace !== 'Host:Exit') return;
  const exit = parse('Captured Host exited unexpectedly ') ?? parse('Captured Host exited ');
  if (!exit || typeof exit !== 'object' || Array.isArray(exit)) return;
  const close = exit.hostClose && typeof exit.hostClose === 'object' ? exit.hostClose : {};
  const transport = close.transport && typeof close.transport === 'object' ? close.transport : {};
  const fatal = exit.fatal && typeof exit.fatal === 'object' ? exit.fatal : {};
  return {
    kind: 'host-exit',
    at,
    expected: row.message.startsWith('Captured Host exited {'),
    code: Number.isSafeInteger(exit.code) ? exit.code : null,
    signal:
      typeof exit.signal === 'string' && /^SIG[A-Z0-9]{1,12}$/.test(exit.signal)
        ? exit.signal
        : null,
    desktopFailure: desktopFailures.test(exit.desktopFailure ?? '') ? exit.desktopFailure : null,
    hostClose: hostCloseReasons.has(close.reason) ? close.reason : null,
    hostUptimeMs: integer(close.uptimeMs) ? close.uptimeMs : null,
    transportCause: transportCauses.has(transport.cause) ? transport.cause : null,
    stalledMs: integer(transport.stalledMs) ? transport.stalledMs : null,
    frameBytes: integer(transport.frameBytes) ? transport.frameBytes : null,
    fatal: ['uncaughtException', 'unhandledRejection'].includes(fatal.kind) ? fatal.kind : null,
  };
}
function pushMainTiming(receipt, value) {
  receipt.mainTiming.push(value);
  if (receipt.mainTiming.length > 96) {
    receipt.mainTiming.shift();
    receipt.mainTimingTruncated = true;
  }
}

async function readDiagnosticLog(filePath) {
  let file;
  try {
    file = await open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > maxBytes) return { state: 'refused', lines: [] };
    const bytes = Buffer.alloc(maxBytes + 1);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    if (bytesRead > maxBytes) return { state: 'refused', lines: [] };
    return { state: 'read', lines: bytes.subarray(0, bytesRead).toString('utf8').split('\n') };
  } catch (error) {
    return { state: error?.code === 'ENOENT' ? 'missing' : 'unavailable', lines: [] };
  } finally {
    await file?.close().catch(() => {});
  }
}

/** Only recognized disposable TEST profiles may be read; `detailed` ones retain more closed rows. */
function recognizedProfile(userData) {
  const profile =
    typeof userData === 'string' &&
    path.isAbsolute(userData) &&
    path.basename(userData) === 'user-data'
      ? path.basename(path.dirname(userData))
      : '';
  const detailed =
    /^anthropic-compatible-status-state-[A-Za-z0-9]{6}$/.test(profile) ||
    /^project-team-desktop-[A-Za-z0-9]{6}$/.test(profile);
  return { detailed, original: detailed || /^TEST-oc-[A-Za-z0-9]{6}$/.test(profile) };
}

/** readCreateCheckDiagnostics projects existing error logs from recognized disposable TEST profiles.
 * Call it after failure and before cleanup; profile-wide records cannot identify
 * the failing request or establish launch, readiness, or cleanup success. */
const launchHoldToken = /^[a-z0-9][a-z0-9-]{0,63}$/;
const launchHoldName = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
const launchHoldPhrase = /^(?:The original |Original )?Host [A-Za-z ]{1,80}$/;
const launchHoldFrame = /^[A-Za-z_$][\w$.<>]{0,127}$/;
/** Closed fields of Main's launch hold observer only; anything else is dropped. */
function projectLaunchHold(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    typeof value.operation !== 'string' ||
    !/^[a-z][a-z.]{0,63}$/.test(value.operation)
  )
    return undefined;
  const nullable = (field, pattern) =>
    field === null ? null : typeof field === 'string' && pattern.test(field) ? field : undefined;
  if (value.source === 'host') {
    if (Object.keys(value).sort().join(',') !== 'operation,outcome,reason,source') return undefined;
    const reason = nullable(value.reason, launchHoldToken),
      outcome = nullable(value.outcome, launchHoldToken);
    return reason === undefined || outcome === undefined
      ? undefined
      : { operation: value.operation, source: 'host', reason, outcome };
  }
  if (
    !['routing', 'client', 'main'].includes(value.source) ||
    Object.keys(value).sort().join(',') !== 'code,frames,message,name,operation,outcome,source'
  )
    return undefined;
  const name = nullable(value.name, launchHoldName),
    code = nullable(value.code, launchHoldToken),
    outcome = nullable(value.outcome, launchHoldToken),
    message = nullable(value.message, launchHoldPhrase);
  if (
    name === undefined ||
    code === undefined ||
    outcome === undefined ||
    message === undefined ||
    !Array.isArray(value.frames) ||
    value.frames.length > 6 ||
    !value.frames.every((frame) => typeof frame === 'string' && launchHoldFrame.test(frame))
  )
    return undefined;
  return {
    operation: value.operation,
    source: value.source,
    name,
    code,
    outcome,
    message,
    frames: [...value.frames],
  };
}

export async function readCreateCheckDiagnostics(userData, { includeWindowsCustody = false } = {}) {
  const receipt = {
    schemaVersion: 1,
    observationOnly: true,
    files: [],
    checks: [],
    truncated: false,
  };
  try {
    const { detailed, original } = recognizedProfile(userData);
    const windowsCustody = original && includeWindowsCustody;
    if (detailed || windowsCustody) {
      receipt.mainTiming = [];
      receipt.mainTimingTruncated = false;
    }
    // Profile-wide observations cannot identify the last selected preflight request.
    if (detailed) {
      receipt.claudeStages = [];
      receipt.claudeStagesTruncated = false;
    }
    if (original) {
      receipt.createCheckDetails = [];
      receipt.createCheckDetailsTruncated = false;
      receipt.windowsLaunchRefusals = [];
      receipt.windowsLaunchRefusalsTruncated = false;
      receipt.runtimeOpenRefusals = [];
      receipt.runtimeOpenRefusalsTruncated = false;
    }
    // Opted-in Windows custody evidence also keeps the closed staging timings, so a launch whose
    // budget ran out shows where it waited between allocation and prepare.
    if (windowsCustody) {
      receipt.launchHolds = [];
      receipt.launchHoldsTruncated = false;
    }
    const stagingTimings = detailed || windowsCustody;
    if (stagingTimings) {
      receipt.windowsMainAllocationTimings = [];
      receipt.windowsMainAllocationTimingsTruncated = false;
      receipt.windowsPreallocationTimings = [];
      receipt.windowsPreallocationTimingsTruncated = false;
      receipt.hostRequests = [];
      receipt.hostRequestsTruncated = false;
      receipt.hostPreparation = [];
      receipt.hostPreparationTruncated = false;
    }
    if (detailed) {
      receipt.windowsSourceSelectionRefusals = [];
      receipt.windowsSourceSelectionRefusalsTruncated = false;
      receipt.windowsQualificationRefusals = [];
      receipt.windowsQualificationRefusalsTruncated = false;
    }

    for (const [kind, name] of [
      ['rotated', 'app-errors.1.ndjson'],
      ['current', 'app-errors.ndjson'],
    ]) {
      const read = original
        ? await readDiagnosticLog(path.join(userData, 'logs', name))
        : { state: 'refused', lines: [] };
      receipt.files.push({ kind, state: read.state });
      for (const line of read.lines) {
        if (line.length > 16_384) continue;
        try {
          const row = JSON.parse(line);
          if (
            original &&
            row?.v === 1 &&
            row.process === 'main' &&
            row.level === 'diagnostic' &&
            row.namespace === 'Host:RuntimeOpen' &&
            typeof row.message === 'string' &&
            row.message.startsWith('Runtime open refusal ')
          ) {
            const v = JSON.parse(row.message.slice('Runtime open refusal '.length));
            const phases = {
              factory: [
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
              ],
              runtime: [
                'authority',
                'driver-open',
                'session-ref',
                'publish',
                'observe',
                'sealed-close',
                'readiness',
                'readiness-publish',
              ],
            };
            if (
              v &&
              typeof v === 'object' &&
              !Array.isArray(v) &&
              [
                'category,configurationHash,hostPid,observedAtMs,phase,profileHash,source',
                'category,configurationHash,hostPid,observedAtMs,phase,profileHash,readinessPhase,readinessReason,source',
              ].includes(Object.keys(v).sort().join(',')) &&
              (v.readinessPhase === undefined ||
                ([
                  'initial-authority',
                  'read-consumer',
                  'identity',
                  'continuation',
                  'requirements',
                  'cutoff',
                  'reference',
                  'equality',
                  'final-authority',
                ].includes(v.readinessPhase) &&
                  ['held', 'threw'].includes(v.readinessReason))) &&
              Number.isSafeInteger(v.hostPid) &&
              v.hostPid > 0 &&
              Number.isSafeInteger(v.observedAtMs) &&
              v.observedAtMs >= 0 &&
              typeof v.profileHash === 'string' &&
              /^[0-9a-f]{64}$/.test(v.profileHash) &&
              typeof v.configurationHash === 'string' &&
              /^[0-9a-f]{64}$/.test(v.configurationHash) &&
              (v.source === 'factory' || v.source === 'runtime') &&
              phases[v.source].includes(v.phase) &&
              [
                'invalid',
                'conflict',
                'forbidden',
                'held',
                'busy',
                'aborted',
                'deadline',
                'unknown',
              ].includes(v.category)
            ) {
              receipt.runtimeOpenRefusals.push({
                source: v.source,
                phase: v.phase,
                category: v.category,
                ...(v.readinessPhase === undefined
                  ? {}
                  : { readinessPhase: v.readinessPhase, readinessReason: v.readinessReason }),
              });
              if (receipt.runtimeOpenRefusals.length > 64) {
                receipt.runtimeOpenRefusals.shift();
                receipt.runtimeOpenRefusalsTruncated = true;
              }
            }
            continue;
          }
          if (
            original &&
            row?.v === 1 &&
            row.process === 'main' &&
            row.level === 'diagnostic' &&
            row.namespace === 'Host:WindowsLaunch' &&
            typeof row.message === 'string' &&
            row.message.startsWith('Windows launch refusal ')
          ) {
            const v = JSON.parse(row.message.slice('Windows launch refusal '.length));
            const budget = v?.resumeBudgetMs;
            const keys =
              budget === undefined
                ? 'checkSite,deadlineExpired,dispatched,phase,reason,rootCaptured,staged'
                : 'checkSite,deadlineExpired,dispatched,phase,reason,resumeBudgetMs,rootCaptured,staged';
            if (
              v &&
              typeof v === 'object' &&
              !Array.isArray(v) &&
              Object.keys(v).sort().join(',') === keys &&
              (budget === undefined ||
                (v.phase === 'resume' &&
                  v.reason === 'launch-deadline' &&
                  v.deadlineExpired === true &&
                  v.checkSite === 'request-builder' &&
                  Array.isArray(budget) &&
                  budget.length === 3 &&
                  budget.every(
                    (ms) => Number.isSafeInteger(ms) && ms >= -86_400_000 && ms <= 20_000
                  ) &&
                  budget[0] >= budget[1] &&
                  budget[1] >= budget[2] &&
                  budget[2] <= 0)) &&
              [
                'capture',
                'staging',
                'allocate',
                'launch-chunk',
                'launch-commit',
                'post-commit',
                'prepare',
                'post-prepare',
                'resume',
              ].includes(v.phase) &&
              [
                'sealed',
                'current-false',
                'current-threw',
                'launch-deadline',
                'refused',
                'unknown',
                'result-mismatch',
                'preparation-failed',
              ].includes(v.reason) &&
              ['dispatched', 'staged', 'rootCaptured'].every(
                (key) => typeof v[key] === 'boolean'
              ) &&
              (v.deadlineExpired === true || v.deadlineExpired === null) &&
              (v.checkSite === null ||
                ['before-owner', 'after-owner', 'request-builder', 'after-reply'].includes(
                  v.checkSite
                ))
            ) {
              receipt.windowsLaunchRefusals.push(v);
              if (receipt.windowsLaunchRefusals.length > 64) {
                receipt.windowsLaunchRefusals.shift();
                receipt.windowsLaunchRefusalsTruncated = true;
              }
            }
            continue;
          }
          if (
            stagingTimings &&
            row?.v === 1 &&
            row.process === 'main' &&
            row.level === 'diagnostic' &&
            row.namespace === 'Host:WindowsLaunch' &&
            typeof row.message === 'string' &&
            row.message.startsWith('Windows preallocation timing ')
          ) {
            const v = JSON.parse(row.message.slice('Windows preallocation timing '.length));
            if (
              v &&
              typeof v === 'object' &&
              !Array.isArray(v) &&
              Object.keys(v).sort().join(',') === 'elapsedMs,phase' &&
              [
                'admitted',
                'broker-verified',
                'target-verified',
                'spec-created',
                'allocated',
                'prepare-entered',
                'prepare-verified',
                'process-prepared',
                'owner-installed',
                'remote-capture',
                'remote-staging',
                'remote-allocate',
                'remote-launch-chunk',
                'remote-launch-commit',
                'remote-post-commit',
                'remote-prepare',
                'remote-post-prepare',
              ].includes(v.phase) &&
              Number.isSafeInteger(v.elapsedMs) &&
              v.elapsedMs >= 0 &&
              v.elapsedMs <= 86_400_000
            ) {
              receipt.windowsPreallocationTimings.push(v);
              if (receipt.windowsPreallocationTimings.length > 64) {
                receipt.windowsPreallocationTimings.shift();
                receipt.windowsPreallocationTimingsTruncated = true;
              }
            }
            continue;
          }
          if (
            detailed &&
            row?.v === 1 &&
            row.process === 'main' &&
            row.level === 'diagnostic' &&
            row.namespace === 'Host:WindowsSourceSelection' &&
            typeof row.message === 'string' &&
            row.message.startsWith('Windows source selection refusal ')
          ) {
            const v = JSON.parse(row.message.slice('Windows source selection refusal '.length));
            const object = v && typeof v === 'object' && !Array.isArray(v);
            const guard =
              object &&
              v.stage === 'guard' &&
              [
                'checkSite,code,filterCounts,recipeCount,stage',
                'checkSite,code,coordinateMismatch,filterCounts,recipeCount,stage',
                'checkSite,code,coordinateMismatch,filterCounts,projectPathRelation,recipeCount,stage',
              ].includes(Object.keys(v).sort().join(',')) &&
              (v.coordinateMismatch === undefined ||
                [
                  'association',
                  'transport',
                  'project-path',
                  'management-selection',
                  'runtime-origin',
                  'runtime-selection',
                  'recipe-identity',
                  'base-identity',
                  'thrown',
                ].includes(v.coordinateMismatch)) &&
              (v.projectPathRelation === undefined ||
                ['folded-equal', 'different'].includes(v.projectPathRelation)) &&
              (v.filterCounts === null ||
                (Array.isArray(v.filterCounts) &&
                  v.filterCounts.length === 5 &&
                  v.filterCounts.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 512))) &&
              [
                'unknown',
                'protected-candidate',
                'host-header',
                'source-material',
                'prepared-references',
              ].includes(v.checkSite) &&
              ['held', 'unknown'].includes(v.code) &&
              (v.recipeCount === null ||
                (Number.isSafeInteger(v.recipeCount) &&
                  v.recipeCount >= 0 &&
                  v.recipeCount <= 512));
            const association =
              object &&
              v.stage === 'association' &&
              [
                'associationPresent,connectionMatches,inheritedTransportMatches,mismatch,originKind,provider,stage,transportMatches',
                'associationPresent,connectionMatches,inheritedTransportMatches,mismatch,originKind,projectPathRelation,provider,stage,transportMatches',
              ].includes(Object.keys(v).sort().join(',')) &&
              (v.projectPathRelation === undefined ||
                ['folded-equal', 'different'].includes(v.projectPathRelation)) &&
              (v.mismatch === null ||
                [
                  'association',
                  'transport',
                  'project-path',
                  'management-selection',
                  'runtime-origin',
                  'runtime-selection',
                  'recipe-identity',
                  'base-identity',
                  'thrown',
                ].includes(v.mismatch)) &&
              ['claude', 'codex', 'opencode'].includes(v.provider) &&
              ['management', 'runtime'].includes(v.originKind) &&
              [
                'associationPresent',
                'connectionMatches',
                'transportMatches',
                'inheritedTransportMatches',
              ].every((key) => typeof v[key] === 'boolean');
            if (guard || association || projectWindowsSelectionMiss(v)) {
              receipt.windowsSourceSelectionRefusals.push(v);
              if (receipt.windowsSourceSelectionRefusals.length > 16) {
                receipt.windowsSourceSelectionRefusals.shift();
                receipt.windowsSourceSelectionRefusalsTruncated = true;
              }
            }
            continue;
          }
          const main = detailed || windowsCustody ? projectMainTiming(row) : undefined;
          if (
            main &&
            (detailed ||
              ((main.kind === 'custody' || main.kind === 'overdue') &&
                ['allocate', 'prepare', 'resume'].includes(main.operation) &&
                /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(main.at)))
          ) {
            pushMainTiming(receipt, main);
            continue;
          }
          const qualification = detailed ? projectWindowsQualification(row) : undefined;
          if (qualification) {
            receipt.windowsQualificationRefusals.push(qualification);
            if (receipt.windowsQualificationRefusals.length > 16) {
              receipt.windowsQualificationRefusals.shift();
              receipt.windowsQualificationRefusalsTruncated = true;
            }
            continue;
          }
          if (
            stagingTimings &&
            row?.v === 1 &&
            row.process === 'main' &&
            row.level === 'diagnostic' &&
            row.namespace === 'Host:WindowsAllocation' &&
            typeof row.message === 'string' &&
            row.message.startsWith('Windows Main allocation timing ')
          ) {
            const v = JSON.parse(row.message.slice('Windows Main allocation timing '.length));
            if (
              v &&
              typeof v === 'object' &&
              !Array.isArray(v) &&
              Object.keys(v).sort().join(',') === 'elapsedMs,phase' &&
              [
                'entered',
                'attachment-returned',
                'admission-returned',
                'launcher-started',
                'launcher-pair-returned',
                'launcher-material-returned',
                'launcher-owner-returned',
                'launcher-source-returned',
                'launcher-identity-returned',
                'launcher-selection-returned',
                'launcher-final-returned',
                'launcher-returned',
                'broker-returned',
                'port-returned',
                'pending-returned',
                'retained',
              ].includes(v.phase) &&
              Number.isSafeInteger(v.elapsedMs) &&
              v.elapsedMs >= 0 &&
              v.elapsedMs <= 86_400_000
            ) {
              receipt.windowsMainAllocationTimings.push(v);
              if (receipt.windowsMainAllocationTimings.length > 64) {
                receipt.windowsMainAllocationTimings.shift();
                receipt.windowsMainAllocationTimingsTruncated = true;
              }
            }
            continue;
          }
          const host = stagingTimings ? projectHostTiming(row) : undefined;
          if (host) {
            const [list, flag] =
              'kind' in host
                ? ['hostRequests', 'hostRequestsTruncated']
                : ['hostPreparation', 'hostPreparationTruncated'];
            receipt[list].push(host);
            if (receipt[list].length > 96) {
              receipt[list].shift();
              receipt[flag] = true;
            }
            continue;
          }
          const claude = detailed ? projectClaudeStage(row) : undefined;
          if (claude) {
            receipt.claudeStages.push(claude);
            if (receipt.claudeStages.length > 64) {
              receipt.claudeStages.shift();
              receipt.claudeStagesTruncated = true;
            }
            continue;
          }
          if (
            windowsCustody &&
            row?.v === 1 &&
            row.process === 'main' &&
            row.level === 'diagnostic' &&
            row.namespace === 'Feature:AgentBackendLaunchHold' &&
            typeof row.message === 'string' &&
            row.message.startsWith('Launch operation held ')
          ) {
            // Closed hold class, code and throw-site names only (the packaged gate's strict projection).
            let value;
            try {
              value = projectLaunchHold(
                JSON.parse(row.message.slice('Launch operation held '.length))
              );
            } catch {
              value = undefined;
            }
            if (value) {
              receipt.launchHolds.push(value);
              if (receipt.launchHolds.length > 16) {
                receipt.launchHolds.shift();
                receipt.launchHoldsTruncated = true;
              }
            }
            continue;
          }
          if (
            original &&
            row?.v === 1 &&
            row.process === 'main' &&
            row.level === 'diagnostic' &&
            row.namespace === 'IPC:AgentBackend' &&
            typeof row.message === 'string' &&
            row.message.startsWith('Create check detail ')
          ) {
            const value = JSON.parse(row.message.slice('Create check detail '.length));
            if (
              value &&
              typeof value === 'object' &&
              !Array.isArray(value) &&
              Object.keys(value).sort().join(',') === 'elapsedMs,reason,site,stage' &&
              (value.elapsedMs === null ||
                (Number.isSafeInteger(value.elapsedMs) &&
                  value.elapsedMs >= 0 &&
                  value.elapsedMs <= 86_400_000)) &&
              createCheckStages.has(value.stage) &&
              createCheckDetailReasons.has(value.reason) &&
              createCheckDetailSites.has(value.site)
            ) {
              receipt.createCheckDetails.push({
                stage: value.stage,
                reason: value.reason,
                site: value.site,
                elapsedMs: value.elapsedMs,
              });
              if (receipt.createCheckDetails.length > 16) {
                receipt.createCheckDetails.shift();
                receipt.createCheckDetailsTruncated = true;
              }
            }
            continue;
          }
          if (
            row?.v !== 1 ||
            row.process !== 'main' ||
            row.level !== 'diagnostic' ||
            row.namespace !== 'IPC:AgentBackend' ||
            typeof row.message !== 'string' ||
            !row.message.startsWith('Create check ')
          )
            continue;
          const value = JSON.parse(row.message.slice('Create check '.length));
          if (
            !value ||
            typeof value !== 'object' ||
            Array.isArray(value) ||
            Object.keys(value).sort().join(',') !== 'reason,stage' ||
            !createCheckStages.has(value.stage) ||
            !['invalid', 'conflict', 'busy', 'held', 'hold', 'unavailable'].includes(value.reason)
          )
            continue;
          receipt.checks.push({ stage: value.stage, reason: value.reason });
          if (receipt.checks.length > 64) {
            receipt.checks.shift();
            receipt.truncated = true;
          }
        } catch {
          /* Malformed or unrelated content supplies no evidence. */
        }
      }
    }
  } catch {
    /* Observation must not replace the original failure or cleanup. */
  }
  return receipt;
}

/** readAppLogCensus counts the original app log rows of a recognized TEST profile without their text.
 * A row keeps its process, level, a name-shaped namespace and at most six leading plain words of
 * its message; paths, numbers, quotes, punctuation and everything after them are never retained. */
export async function readAppLogCensus(userData) {
  const receipt = {
    schemaVersion: 1,
    observationOnly: true,
    files: [],
    rows: [],
    truncated: false,
  };
  try {
    const { original } = recognizedProfile(userData);
    const rows = new Map();
    let first;
    for (const [kind, name] of [
      ['rotated', 'app-errors.1.ndjson'],
      ['current', 'app-errors.ndjson'],
    ]) {
      const read = original
        ? await readDiagnosticLog(path.join(userData, 'logs', name))
        : { state: 'refused', lines: [] };
      receipt.files.push({ kind, state: read.state });
      for (const line of read.lines) {
        let row;
        try {
          row = JSON.parse(line);
        } catch {
          continue;
        }
        if (
          row?.v !== 1 ||
          !['main', 'renderer'].includes(row.process) ||
          !['diagnostic', 'warn', 'error'].includes(row.level) ||
          typeof row.message !== 'string'
        )
          continue;
        const namespace =
          typeof row.namespace === 'string' && /^[A-Za-z][A-Za-z0-9:._-]{0,63}$/.test(row.namespace)
            ? row.namespace
            : '<other>';
        const words = [];
        for (const word of row.message.split(' ')) {
          if (words.length === 6 || !/^[A-Za-z][A-Za-z-]{0,23}$/.test(word)) break;
          words.push(word);
        }
        const label = words.join(' ') || '<other>';
        const at = Date.parse(row.t);
        if (Number.isFinite(at)) first ??= at;
        const offsetS = Number.isFinite(at) ? Math.round((at - first) / 1000) : null;
        const key = JSON.stringify([row.process, row.level, namespace, label]);
        const current = rows.get(key);
        if (current) {
          current.count++;
          current.lastS = offsetS ?? current.lastS;
        } else if (rows.size < 96) {
          const value = { process: row.process, level: row.level, namespace, label, count: 1 };
          rows.set(key, { ...value, firstS: offsetS, lastS: offsetS });
        } else receipt.truncated = true;
      }
    }
    receipt.rows = [...rows.values()];
  } catch {
    /* Observation must not replace the original failure or cleanup. */
  }
  return receipt;
}

/** Observe existing redacted Host outcomes only; never issue another provider request. */
export async function readManagementDiagnostics(root) {
  if (!path.isAbsolute(root) || !path.basename(root).startsWith('opencode-diagnostics-e2e-'))
    return;
  const receipt = {
    schemaVersion: 1,
    observationOnly: true,
    files: [],
    outcomes: [],
    truncated: false,
    hostStages: [],
    hostStagesTruncated: false,
    windowsQualificationRefusals: [],
    windowsSelectionMisses: [],
    windowsTruncated: false,
    mainTiming: [],
    mainTimingTruncated: false,
  };
  try {
    for (const [kind, name] of [
      ['rotated', 'app-errors.1.ndjson'],
      ['current', 'app-errors.ndjson'],
    ]) {
      const source = { kind, state: 'unavailable' };
      receipt.files.push(source);
      const { state, lines } = await readDiagnosticLog(path.join(root, 'user-data/logs', name));
      source.state = state;
      for (const line of lines) {
        if (line.length > 16_384) continue;
        try {
          const row = JSON.parse(line);
          const main = projectMainTiming(row);
          if (main) {
            pushMainTiming(receipt, main);
            continue;
          }
          const windows = [
            [projectWindowsQualification(row), receipt.windowsQualificationRefusals],
            [parseWindowsSelectionMiss(row), receipt.windowsSelectionMisses],
          ].find(([value]) => value);
          if (windows) {
            windows[1].push(windows[0]);
            if (windows[1].length > 16) {
              windows[1].shift();
              receipt.windowsTruncated = true;
            }
            continue;
          }
          const stage = projectHostStage(row);
          if (stage) {
            receipt.hostStages.push(stage);
            if (receipt.hostStages.length > 64) {
              receipt.hostStages.shift();
              receipt.hostStagesTruncated = true;
            }
          }
          if (
            row?.namespace !== 'RuntimeProvider:Management' ||
            row.level !== 'diagnostic' ||
            typeof row.message !== 'string' ||
            !row.message.startsWith('Management outcome ')
          )
            continue;
          const value = JSON.parse(row.message.slice('Management outcome '.length));
          if (
            !value ||
            Array.isArray(value) ||
            Object.keys(value).sort().join(',') !== 'code,operation,reason,stage' ||
            !['catalog', 'management'].includes(value.operation) ||
            value.stage !== 'outcome' ||
            !codes.has(value.code) ||
            !reasons.has(value.reason)
          )
            continue;
          receipt.outcomes.push({
            operation: value.operation,
            stage: 'outcome',
            code: value.code,
            reason: value.reason,
          });
          if (receipt.outcomes.length > 64) {
            receipt.outcomes.shift();
            receipt.truncated = true;
          }
        } catch {
          /* Malformed or unrelated records provide no evidence. */
        }
      }
    }
  } catch {
    /* Missing diagnostics cannot affect the original result. */
  }
  return receipt;
}

/** Retain the closed management projection next to the real-runtime verification output. */
export async function retainRealRuntimeManagementDiagnostics(root) {
  const receipt = await readManagementDiagnostics(root);
  if (!receipt) return;
  const serialized = JSON.stringify(receipt);
  try {
    await writeFile(path.join(root, 'real-runtime-management.json'), serialized + '\n');
    await appendFile(
      path.join(root, 'verify-real-connected.txt'),
      '\nE2E_RUNTIME_MANAGEMENT=' + serialized + '\n'
    );
  } catch {
    /* Preserve the original verification and cleanup outcomes. */
  }
  return receipt;
}
