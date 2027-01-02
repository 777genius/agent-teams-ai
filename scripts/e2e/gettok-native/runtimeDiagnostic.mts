/** Passive diagnostics; never changes the joined outcome or native readiness. */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { constants, createReadStream, type Dirent, type Stats } from 'node:fs';
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  opendir,
  readFile,
  readdir,
  realpath,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { managementDigest } from '../../../packages/legacy-agent-host/src/management/identity.ts';
import { parseHostTeamRunId } from '../../../src/features/agent-backend/contracts/teamRunSelection.ts';
import { startMockUpstream } from '../gateway-provider/mockUpstream.ts';
import { stopOwnedGroup } from '../task-folders/shutdown.ts';
import { nativeLifecycleSummary } from './nativeLifecycle.mts';
import { retainDiagnosticEvidence } from './diagnosticEvidence.mts';
import { createHostPreparationTail } from './preparationDiagnostics.mts';
import { nativeDesktopInheritedEnvironment, nativeStagedOpenCodePath, repo } from './support.mts';
import type { DesktopFixture } from './support.mts';

const selectedModel = 'gateway-native-diagnostic/gpt-5.1';
const endpoints = ['/global/health', '/config', '/session/status'] as const;
const phases = ['preparing', 'published', 'stopping', 'dead', 'unknown'] as const;
type Phase = (typeof phases)[number];
type Json = Record<string, unknown>;
type DiagnosticCode =
  | 'owner_unverified'
  | 'receipt_invalid'
  | 'receipt_limit'
  | 'observation_deadline'
  | 'original_receipt_missing'
  | 'original_receipt_ambiguous'
  | 'binary_mismatch'
  | 'source_mismatch'
  | 'operation_failed';
class DiagnosticFault extends Error {
  readonly code: DiagnosticCode;
  constructor(code: DiagnosticCode) {
    super(code);
    this.code = code;
  }
}
function diagnosticDeadlineExpired(
  deadline?: number,
  signal?: AbortSignal,
  elapsedDeadline?: number
): boolean {
  return (
    signal?.aborted === true ||
    (deadline !== undefined && Date.now() >= deadline) ||
    (elapsedDeadline !== undefined && performance.now() >= elapsedDeadline)
  );
}
function checkDiagnosticDeadline(
  deadline?: number,
  signal?: AbortSignal,
  elapsedDeadline?: number
): void {
  if (diagnosticDeadlineExpired(deadline, signal, elapsedDeadline))
    throw new DiagnosticFault('observation_deadline');
}
const record = (value: unknown): Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
/** Parse only a stable bounded private receipt. Decode and syntax failures are content faults. */
function parsePrivateReceipt(bytes: Uint8Array): Json {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new DiagnosticFault('receipt_invalid');
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new DiagnosticFault('receipt_invalid');
  return value as Json;
}
/** Main's fixed queue-loss record is completeness evidence, never a retained log event. */
function isPersistentLogDrop(value: unknown): boolean {
  const row = record(value);
  return (
    row.v === 1 &&
    row.process === 'main' &&
    row.level === 'warn' &&
    row.namespace === 'PersistentAppLog' &&
    typeof row.message === 'string' &&
    /^Dropped [1-9][0-9]* log entries because the write queue was full$/.test(row.message)
  );
}
const pause = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
const safeNumber = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 300_000
    ? value
    : null;

async function readJson(
  filename: string,
  maximum = 262_144,
  privateOwner = false,
  checkCurrent: () => void = () => {}
): Promise<Json> {
  checkCurrent();
  const file = await open(
    filename,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    checkCurrent();
    const metadata = await file.stat();
    checkCurrent();
    if (!metadata.isFile() || metadata.nlink !== 1 || metadata.size > maximum)
      throw new DiagnosticFault('receipt_invalid');
    if (privateOwner && ((metadata.mode & 0o077) !== 0 || metadata.uid !== process.getuid?.()))
      throw new DiagnosticFault('receipt_invalid');
    const bytes = await file.readFile('utf8');
    checkCurrent();
    return record(JSON.parse(bytes));
  } finally {
    await file.close();
  }
}
export async function verifyFixtureDataRoot(
  dataRoot: string,
  deadline?: number,
  signal?: AbortSignal,
  elapsedDeadline?: number
): Promise<void> {
  checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
  const canonical = await realpath(dataRoot).catch((error: unknown) => {
    checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
    throw error;
  });
  const root = path.dirname(canonical);
  checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
  if (canonical !== dataRoot || path.basename(canonical) !== 'data')
    throw new DiagnosticFault('owner_unverified');
  for (const marker of ['.gettok-native-e2e-owner', '.gettok-native-runtime-diagnostic-owner']) {
    try {
      checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
      const file = await open(
        path.join(root, marker),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
      );
      let ownerMatches = false;
      try {
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        const metadata = await file.stat();
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        if (
          metadata.isFile() &&
          metadata.nlink === 1 &&
          metadata.size < 4096 &&
          (metadata.mode & 0o077) === 0 &&
          metadata.uid === process.getuid?.()
        ) {
          const bytes = Buffer.alloc(4096);
          let length = 0;
          while (length < bytes.length) {
            checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
            const { bytesRead } = await file.read(bytes, length, bytes.length - length, length);
            checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
            if (!bytesRead) break;
            length += bytesRead;
          }
          ownerMatches =
            length < bytes.length &&
            length === metadata.size &&
            bytes.subarray(0, length).equals(Buffer.from(root));
        }
      } finally {
        await file.close();
      }
      checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
      if (ownerMatches) return;
    } catch (error) {
      if (error instanceof DiagnosticFault && error.code === 'observation_deadline') throw error;
      checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
      /* Only an exact private fixture marker grants diagnostic scope. */
    }
  }
  checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
  throw new DiagnosticFault('owner_unverified');
}
interface NativeReference {
  baseUrl: string;
  nativePid: number;
  nativeBirth: string;
  custodianPid: number;
  custodianBirth: string;
}
interface NativeReceipt {
  phase: Phase;
  reference: NativeReference | null;
}
async function childDirectories(parent: string): Promise<string[]> {
  const entries = await readdir(parent, { withFileTypes: true }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  });
  if (entries.length > 64) throw new DiagnosticFault('receipt_limit');
  return entries
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
    .map((entry) => path.join(parent, entry.name));
}

/** Read only fixed native log paths beneath the exact private fixture marker. */
export async function observeNativeLifecycle(dataRoot: string) {
  const profiles: {
    profile: number;
    bytesRead: number;
    sourceTruncated: boolean;
    summary: ReturnType<typeof nativeLifecycleSummary>;
  }[] = [];
  let truncated = false;
  let expired = false;
  const deadline = Date.now() + 2000;
  const checkDeadline = () => {
    if (expired || Date.now() >= deadline) {
      expired = true;
      throw new DiagnosticFault('observation_deadline');
    }
  };
  const snapshot = (code: 'observed' | DiagnosticCode) => ({
    code,
    profiles: [...profiles],
    truncated: truncated || code === 'observation_deadline',
  });
  const capture = (async () => {
    try {
      await verifyFixtureDataRoot(dataRoot);
      checkDeadline();
      const roots = await childDirectories(path.join(dataRoot, 'opencode', 'profiles'));
      checkDeadline();
      truncated = roots.length > 8;
      const filenames = [
        path.join(dataRoot, 'opencode', 'log', 'opencode.log'),
        ...roots
          .sort()
          .slice(0, 8)
          .map((root) => path.join(root, 'data', 'opencode', 'log', 'opencode.log')),
      ];
      let budget = 2 * 1024 * 1024;
      for (const [profile, filename] of filenames.entries()) {
        checkDeadline();
        if (budget <= 0) {
          truncated = true;
          break;
        }
        try {
          if ((await realpath(filename)) !== filename) throw new DiagnosticFault('receipt_invalid');
          checkDeadline();
          const file = await open(
            filename,
            constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
          );
          try {
            checkDeadline();
            const metadata = await file.stat();
            checkDeadline();
            if (
              !metadata.isFile() ||
              metadata.nlink !== 1 ||
              metadata.uid !== process.getuid?.() ||
              !Number.isSafeInteger(metadata.size) ||
              metadata.size < 0
            )
              throw new DiagnosticFault('receipt_invalid');
            const length = Math.min(metadata.size, 524_288, budget);
            const offset = metadata.size - length;
            const buffer = Buffer.alloc(length);
            const { bytesRead } = await file.read(buffer, 0, length, offset);
            checkDeadline();
            budget -= bytesRead;
            let source = buffer.subarray(0, bytesRead).toString('utf8');
            const incompleteLastLine = source.length > 0 && !source.endsWith('\n');
            const previous = Buffer.alloc(1);
            const startsAtLineBoundary =
              offset === 0 ||
              ((await file.read(previous, 0, 1, offset - 1)).bytesRead === 1 &&
                previous[0] === 0x0a);
            if (offset > 0 && !startsAtLineBoundary) {
              const firstNewline = source.indexOf('\n');
              source = firstNewline < 0 ? '' : source.slice(firstNewline + 1);
            }
            if (incompleteLastLine)
              source = source.slice(0, Math.max(0, source.lastIndexOf('\n') + 1));
            profiles.push({
              profile,
              bytesRead,
              sourceTruncated: offset > 0 || bytesRead < length || incompleteLastLine,
              summary: nativeLifecycleSummary(source),
            });
          } finally {
            await file.close();
          }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
      }
      checkDeadline();
      return snapshot('observed');
    } catch (error) {
      return snapshot(error instanceof DiagnosticFault ? error.code : 'operation_failed');
    }
  })();
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      capture,
      new Promise<ReturnType<typeof snapshot>>((resolve) => {
        timer = setTimeout(
          () => {
            expired = true;
            resolve(snapshot('observation_deadline'));
          },
          Math.max(1, deadline - Date.now())
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
// Closed copies of the original Main decoder values; the native script has no TS module loader.
const hostNativeFailurePhases = new Set([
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
const hostNativeFailureCodes = new Set([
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
const hostProbePhases = new Set([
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
  'observe-first-event',
  'observe-text',
  'observe-result',
]);
const hostCurrentnessPhases = new Set([
  'identity-currentness-summary',
  'catalog-1-currentness-summary',
  'catalog-2-currentness-summary',
  'catalog-3-currentness-summary',
  'credential-catalog-currentness-summary',
  'credential-directory-currentness-summary',
  'credential-connect-currentness-summary',
  'driver-readiness-currentness-summary',
]);
const hostSubmitFailureCodes = new Set([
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
const hostProbeCloseRunStates = new Set(['not-started', 'pending', 'true', 'false', 'threw']);
const hostProbeCloseOutcomes = new Set([
  'unobserved',
  'succeeded',
  'failed',
  'cancelled',
  'unknown',
]);
const hostProbeCloseErrorClasses = new Set([
  'none',
  'held',
  'invalid',
  'conflict',
  'busy',
  'unknown',
]);
const hostProbeCloseStages = new Set([
  'request-drain',
  'owner-client',
  'driver-close',
  'server-stop',
  'namespace',
  'close-result',
]);
const hostProbeCloseReasons = new Set(['unconfirmed', 'threw', 'identity']);
const hostProbeCloseCodes = new Set([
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

/** Project only already decoded Main Host observations; never retain identities or text. */
export function projectOriginalHostProbeEvent(row: unknown): Json | undefined {
  const entry = record(row);
  if (
    entry.v !== 1 ||
    entry.process !== 'main' ||
    entry.level !== 'diagnostic' ||
    typeof entry.message !== 'string' ||
    Buffer.byteLength(entry.message) > 16_384
  )
    return;
  const close = entry.namespace === 'Host:OpenCodeProbeClose';
  const metadata = entry.namespace === 'Host:OpenCodeMetadata';
  const prefix = metadata
    ? 'OpenCode metadata stage '
    : close
      ? 'OpenCode probe close failure '
      : 'OpenCode probe phase ';
  if (
    (!metadata && !close && entry.namespace !== 'Host:OpenCodeProbe') ||
    !entry.message.startsWith(prefix)
  )
    return;
  let value: Json;
  try {
    value = record(JSON.parse(entry.message.slice(prefix.length)));
  } catch {
    return;
  }
  const integer = (v: unknown, min: number, max: number): v is number =>
    typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
  const closed = (v: unknown, values: ReadonlySet<string>) =>
    typeof v === 'string' && values.has(v);
  if (metadata) {
    const keys = [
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
      'hostPid',
    ];
    const hash = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
    if (
      Object.keys(value).length !== keys.length ||
      !keys.every((key) => Object.hasOwn(value, key)) ||
      value.stage !== 'native-failed' ||
      !hash(value.profileHash) ||
      !(value.mode === 'directory' || value.mode === 'provider') ||
      !(value.providerHash === null || hash(value.providerHash)) ||
      (value.mode === 'directory') !== (value.providerHash === null) ||
      !integer(value.hostPid, 2, Number.MAX_SAFE_INTEGER) ||
      !closed(value.phase, hostNativeFailurePhases) ||
      !(value.code === null || closed(value.code, hostNativeFailureCodes)) ||
      !(value.status === null || integer(value.status, 100, 599)) ||
      !(
        value.source === null ||
        value.source === 'OpenCodeManagementHost' ||
        value.source === 'readOpenCodeCatalog'
      ) ||
      ![value.line, value.column].every((v) => v === null || integer(v, 0, 9_999_999)) ||
      (value.line === null) !== (value.column === null) ||
      (value.source === null) !== (value.line === null && value.column === null)
    )
      return;
    return {
      kind: 'native-failed',
      phase: value.phase,
      code: value.code,
      status: value.status,
      source: value.source,
      line: value.line,
      column: value.column,
    };
  }
  const identity = ['profileHash', 'commandHash', 'probeDigest', 'hostPid'];
  if (
    !identity
      .slice(0, 3)
      .every(
        (key) => typeof value[key] === 'string' && /^[a-f0-9]{64}$/.test(value[key] as string)
      ) ||
    !integer(value.hostPid, 2, Number.MAX_SAFE_INTEGER)
  )
    return;
  const exact = (keys: string[]) =>
    Object.keys(value).length === identity.length + keys.length &&
    [...identity, ...keys].every((key) => Object.hasOwn(value, key));
  if (close) {
    const threw = value.runState === 'threw';
    if (
      !exact([
        'runState',
        'outcome',
        'errorClass',
        'stage',
        'reason',
        ...(threw ? ['runErrorCode', 'runCauseCode'] : []),
      ]) ||
      !closed(value.runState, hostProbeCloseRunStates) ||
      !closed(value.outcome, hostProbeCloseOutcomes) ||
      !closed(value.errorClass, hostProbeCloseErrorClasses) ||
      !closed(value.stage, hostProbeCloseStages) ||
      !closed(value.reason, hostProbeCloseReasons) ||
      (threw &&
        ![value.runErrorCode, value.runCauseCode].every(
          (v) => v === null || closed(v, hostProbeCloseCodes)
        ))
    )
      return;
    return {
      kind: 'close',
      runState: value.runState,
      outcome: value.outcome,
      errorClass: value.errorClass,
      stage: value.stage,
      reason: value.reason,
      ...(threw ? { runErrorCode: value.runErrorCode, runCauseCode: value.runCauseCode } : {}),
    };
  }
  const summary = closed(value.phase, hostCurrentnessPhases),
    submitted = value.phase === 'first-submit-returned';
  const catalog = Object.hasOwn(value, 'catalogProviderPresent');
  const extra = summary
    ? ['currentCalls', 'currentElapsedMs']
    : submitted
      ? ['submitStatus', 'submitCode', 'submitDelivery']
      : catalog
        ? ['catalogProviderPresent', 'catalogModelPresent']
        : [];
  if (
    !exact(['phase', 'sequence', 'elapsedMs', ...extra]) ||
    !(summary || closed(value.phase, hostProbePhases)) ||
    !integer(value.sequence, 1, hostProbePhases.size) ||
    !integer(value.elapsedMs, 0, 3_600_000) ||
    (summary &&
      (!integer(value.currentCalls, 0, 1_000_000) ||
        !integer(value.currentElapsedMs, 0, 3_600_000))) ||
    (submitted &&
      (!(
        value.submitStatus === 'ok' ||
        value.submitStatus === 'refused' ||
        value.submitStatus === 'unclassified'
      ) ||
        !(value.submitCode === null || closed(value.submitCode, hostSubmitFailureCodes)) ||
        !(value.submitDelivery === 'known-not-sent' || value.submitDelivery === 'unobserved') ||
        (value.submitStatus !== 'refused' &&
          (value.submitCode !== null || value.submitDelivery !== 'unobserved')))) ||
    (catalog &&
      (value.phase !== 'catalog-repeat' ||
        typeof value.catalogProviderPresent !== 'boolean' ||
        typeof value.catalogModelPresent !== 'boolean' ||
        (value.catalogProviderPresent && value.catalogModelPresent)))
  )
    return;
  return {
    kind: 'probe',
    phase: value.phase,
    sequence: value.sequence,
    elapsedMs: value.elapsedMs,
    ...(summary
      ? { currentCalls: value.currentCalls, currentElapsedMs: value.currentElapsedMs }
      : {}),
    ...(submitted
      ? {
          submitStatus: value.submitStatus,
          submitCode: value.submitCode,
          submitDelivery: value.submitDelivery,
        }
      : {}),
    ...(catalog
      ? {
          catalogProviderPresent: value.catalogProviderPresent,
          catalogModelPresent: value.catalogModelPresent,
        }
      : {}),
  };
}

/** Passive evidence from fixed files under the original private Desktop root. */
export async function observeOriginalHostProbeDiagnostics(
  dataRoot: string,
  deadline = Date.now() + 5_000,
  signal?: AbortSignal,
  elapsedDeadline?: number
) {
  const events: Json[] = [], files: { kind: string; state: string; bytesRead: number }[] = [];
  const identities = new Map<string, (Pick<Stats, 'dev' | 'ino'> & { bytesRead?: number }) | null>();
  const preparation = createHostPreparationTail();
  let sourceTruncated = false,
    eventsTruncated = false;
  const snapshot = (code: 'observed' | 'unknown' | DiagnosticCode) => ({
    diagnosticOnly: true,
    code,
    correlation: 'file-order-only',
    files: files.map((file) => ({ ...file })),
    sourceTruncated,
    eventsTruncated,
    events: [...events],
    preparation: preparation.snapshot(),
  });
  try {
    await verifyFixtureDataRoot(dataRoot, deadline, signal, elapsedDeadline);
    checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
    for (const [kind, name] of [['rotated', 'app-errors.1.ndjson'], ['current', 'app-errors.ndjson']] as const) {
      checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
      const source = { kind, state: 'unavailable', bytesRead: 0 };
      files.push(source);
      let file: Awaited<ReturnType<typeof open>> | undefined;
      const filename = path.join(path.dirname(dataRoot), 'user-data', 'logs', name);
      try {
        const before = await lstat(filename);
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        identities.set(filename, { dev: before.dev, ino: before.ino });
        if (!before.isFile() || before.nlink !== 1 || before.uid !== process.getuid?.() ||
            (await realpath(filename)) !== filename) throw new DiagnosticFault('receipt_invalid');
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        file = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        const stat = await file.stat();
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() ||
            stat.dev !== before.dev || stat.ino !== before.ino || !Number.isSafeInteger(stat.size) || stat.size < 0)
          throw new DiagnosticFault('receipt_invalid');
        if (stat.size > 2 * 1024 * 1024) {
          source.state = 'refused';
          sourceTruncated = true;
          continue;
        }
        const buffer = Buffer.alloc(stat.size);
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        source.bytesRead = bytesRead;
        const after = await lstat(filename);
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        const retained = await file.stat();
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        if (!after.isFile() || after.nlink !== 1 || after.uid !== stat.uid || retained.nlink !== 1 ||
            retained.uid !== stat.uid || after.dev !== stat.dev || after.ino !== stat.ino ||
            retained.dev !== stat.dev || retained.ino !== stat.ino || (await realpath(filename)) !== filename)
          throw new DiagnosticFault('receipt_invalid');
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        await verifyFixtureDataRoot(dataRoot, deadline, signal, elapsedDeadline);
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        source.state = 'read';
        identities.set(filename, { dev: stat.dev, ino: stat.ino, bytesRead });
        const lines = buffer.subarray(0, bytesRead).toString('utf8').split('\n');
        if (lines.pop()) sourceTruncated = true; // Never parse an unfinished last record.
        sourceTruncated ||= bytesRead < stat.size || after.size > bytesRead;
        for (const line of lines) {
          checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
          if (!line.trim()) continue;
          if (Buffer.byteLength(line) > 16_384) {
            sourceTruncated = true;
            continue;
          }
          try {
            const row: unknown = JSON.parse(line);
            if (isPersistentLogDrop(row)) sourceTruncated = true;
            preparation.accept(row);
            const event = projectOriginalHostProbeEvent(row);
            if (!event || Buffer.byteLength(JSON.stringify(event)) > 512) continue;
            events.push(event);
            if (events.length > 64) {
              events.shift();
              eventsTruncated = true;
            }
          } catch {
            /* An unrelated or malformed record provides no observation. */
          }
        }
      } catch (error) {
        if (error instanceof DiagnosticFault && error.code === 'observation_deadline') throw error;
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
        const absentAtSelection = missing && !identities.has(filename);
        if (absentAtSelection) identities.set(filename, null);
        // Rotation is optional, but a selected unreadable or lost file is incomplete.
        sourceTruncated ||= kind !== 'rotated' || !absentAtSelection;
        source.state = missing
          ? 'missing'
          : error instanceof DiagnosticFault
            ? 'refused'
            : 'unavailable';
      } finally {
        await file?.close().catch(() => {});
      }
    }
    // Per-file stability does not cover rotation between the two scans. Recheck each
    // selected name once, retaining partial evidence without retrying either read.
    for (const [filename, before] of identities) {
      checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
      try {
        const after = await lstat(filename);
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        if (
          before === null ||
          after.dev !== before.dev ||
          after.ino !== before.ino ||
          (before.bytesRead !== undefined && after.size !== before.bytesRead)
        )
          sourceTruncated = true;
      } catch (error) {
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        if (before !== null || (error as NodeJS.ErrnoException).code !== 'ENOENT')
          sourceTruncated = true;
      }
    }
    await verifyFixtureDataRoot(dataRoot, deadline, signal, elapsedDeadline);
    checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
    const result = snapshot(events.length || preparation.snapshot().events.length ? 'observed' : 'unknown');
    const size = Buffer.byteLength(JSON.stringify(result));
    checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
    if (size <= 192 * 1024) return result;
    events.length = 0;
    eventsTruncated = true;
    preparation.clear();
    return snapshot('receipt_limit');
  } catch (error) {
    eventsTruncated ||= events.length > 0;
    events.length = 0;
    preparation.clear();
    return snapshot(diagnosticDeadlineExpired(deadline, signal, elapsedDeadline)
      ? 'observation_deadline'
      : error instanceof DiagnosticFault ? error.code : 'operation_failed');
  }
}

/** Best-effort retention shares one original deadline for observation and its evidence write. */
export async function captureOriginalHostProbeDiagnostics(
  desktop: Pick<DesktopFixture, 'dirs' | 'evidence'>,
  phase: 'after-first-readiness' | 'after-failure',
  observe: typeof observeOriginalHostProbeDiagnostics = observeOriginalHostProbeDiagnostics
): Promise<void> {
  await retainDiagnosticEvidence(desktop, `runtime-host-probe-${phase}.json`, async (deadline, signal, elapsedDeadline) => ({
    phase: phase === 'after-failure' ? 'before-desktop-stop' : phase,
    observation: await observe(desktop.dirs.data, deadline, signal, elapsedDeadline),
  }));
}

/** Best-effort retention before the owned Desktop cleanup. */
export async function captureOriginalModelProbeReceipts(
  desktop: Pick<DesktopFixture, 'dirs' | 'evidence'>,
  observe: typeof observeOriginalModelProbeReceipts = observeOriginalModelProbeReceipts
): Promise<void> {
  await retainDiagnosticEvidence(desktop, 'runtime-model-probes-after-failure.json', async (deadline, signal, elapsedDeadline) => ({
    phase: 'before-desktop-stop',
    observation: await observe(desktop.dirs.data, deadline, signal, elapsedDeadline),
  }));
}

/** Failure-only projection of the existing private journal; never grants launch authority. */
export async function observeOriginalModelProbeReceipts(
  dataRoot: string,
  deadline?: number,
  signal?: AbortSignal,
  elapsedDeadline?: number
) {
  const records: Json[] = [];
  let unstableCount = 0;
  const snapshot = (code: 'observed' | 'unknown' | 'partial' | DiagnosticCode) => ({
    diagnosticOnly: true,
    correlation: 'per-record-snapshot',
    code,
    records,
    unstableCount,
  });
  try {
    await verifyFixtureDataRoot(dataRoot, deadline, signal, elapsedDeadline);
    checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
    const directory = path.join(
      path.dirname(dataRoot),
      'user-data',
      'agent-backend',
      'host',
      'store',
      'management-commands'
    );
    const original = await lstat(directory);
    checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
    if (
      !original.isDirectory() ||
      original.isSymbolicLink() ||
      original.uid !== process.getuid?.() ||
      (original.mode & 0o077) !== 0 ||
      (await realpath(directory)) !== directory
    )
      throw new DiagnosticFault('receipt_invalid');
    checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
    const entries: Dirent[] = [];
    const listing = await opendir(directory);
    try {
      for (;;) {
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        const entry = await listing.read();
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        if (!entry) break;
        entries.push(entry);
        if (entries.length > 128) throw new DiagnosticFault('receipt_limit');
      }
    } finally {
      await listing.close();
    }
    const privateFile = (stat: Stats) =>
      stat.isFile() && stat.uid === original.uid && (stat.mode & 0o077) === 0;
    let remaining = 8 * 1024 * 1024;
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
      if (entry.name.startsWith('.tmp-')) continue; // Uncommitted owner writes have no observation.
      if (!/^[a-f0-9]{64}\.json$/.test(entry.name) || !entry.isFile())
        throw new DiagnosticFault('receipt_invalid');
      const filename = path.join(directory, entry.name);
      let value: Json | undefined;
      let receiptSize = 0;
      for (let attempt = 0; attempt < 2; attempt++) {
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        const before = await lstat(filename);
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        if (!privateFile(before) || before.nlink !== 1 || (await realpath(filename)) !== filename)
          throw new DiagnosticFault('receipt_invalid');
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        if (
          !Number.isSafeInteger(before.size) ||
          before.size < 0 ||
          before.size > 4 * 1024 * 1024 + 65_536 ||
          before.size > remaining
        )
          throw new DiagnosticFault('receipt_limit');
        remaining -= before.size;
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        const file = await open(
          filename,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
        );
        try {
          checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
          const selected = await file.stat();
          checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
          if (
            !privateFile(selected) ||
            selected.dev !== before.dev ||
            (selected.nlink !== 0 && selected.nlink !== 1)
          )
            throw new DiagnosticFault('receipt_invalid');
          if (selected.ino !== before.ino || selected.nlink === 0) continue;
          const bytes = Buffer.alloc(before.size + 1);
          let length = 0;
          for (;;) {
            checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
            const read = await file.read(bytes, length, bytes.length - length, length);
            checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
            length += read.bytesRead;
            if (!read.bytesRead || length === bytes.length) break;
          }
          let after = await file.stat();
          checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
          const named = await lstat(filename);
          checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
          const canonical = (await realpath(filename)) === filename;
          checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
          const replacement =
            privateFile(named) &&
            named.nlink === 1 &&
            named.dev === before.dev &&
            named.ino !== before.ino &&
            canonical;
          // A rename can occur after the handle stat but before the path stat.
          if (replacement && after.nlink === 1) after = await file.stat();
          checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
          // The owner atomically replaces a private running receipt at completion.
          // Retry only that replacement, once, charging both reads to the same budget.
          if (
            length === before.size &&
            after.nlink === 0 &&
            after.dev === before.dev &&
            after.ino === before.ino &&
            after.size === before.size &&
            after.mtimeMs === before.mtimeMs &&
            after.uid === before.uid &&
            after.mode === before.mode &&
            replacement
          )
            continue;
          if (
            length !== before.size ||
            [after, named].some(
              (stat) =>
                !stat.isFile() ||
                stat.nlink !== 1 ||
                stat.dev !== before.dev ||
                stat.ino !== before.ino ||
                stat.size !== before.size ||
                stat.mtimeMs !== before.mtimeMs ||
                stat.ctimeMs !== before.ctimeMs ||
                stat.uid !== before.uid ||
                stat.mode !== before.mode
            ) ||
            !canonical
          )
            throw new DiagnosticFault('receipt_invalid');
          value = parsePrivateReceipt(bytes.subarray(0, length));
          receiptSize = before.size;
          break;
        } finally {
          await file.close();
        }
      }
      checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
      if (value === undefined) {
        unstableCount++;
        continue;
      }
      if (typeof value.kind !== 'string' || !value.kind)
        throw new DiagnosticFault('receipt_invalid');
      if (value.kind !== 'model.probe') continue;
      const { digest, ...body } = value;
      // Use the actual compiled Host contract. Native qualification builds this
      // exact Host before running the observer; no second receipt schema or raw
      // TypeScript runtime imports can silently weaken the stored record checks.
      const { storedModelProbeSchema } = await import(
        '../../../packages/legacy-agent-host/dist/management/commandIdentity.js'
      );
      checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
      if (
        receiptSize > 65_536 ||
        !storedModelProbeSchema.safeParse(body).success ||
        !Number.isSafeInteger(body.expiresAt) ||
        digest !== managementDigest(body) ||
        entry.name !== managementDigest(body.commandId) + '.json'
      )
        throw new DiagnosticFault('receipt_invalid');
      const decision = record(record(body.readiness).evidence).decision;
      records.push({
        commandId: body.commandId,
        providerId: body.providerId,
        modelId: body.modelId,
        phase: body.phase,
        // Historical stored outcome, not current authorization to reuse this receipt.
        ok: body.ok,
        expiresAt: body.expiresAt,
        resourceHeld: body.resourceHeld,
        ...(decision === undefined ? {} : { readinessDecision: decision }),
        ...(body.readinessRetired === true ? { readinessRetired: true } : {}),
      });
      if (records.length > 64 || Buffer.byteLength(JSON.stringify(records)) > 32_000)
        throw new DiagnosticFault('receipt_limit');
    }
    checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
    const after = await lstat(directory);
    checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
    if (
      after.dev !== original.dev ||
      after.ino !== original.ino ||
      !after.isDirectory() ||
      after.uid !== original.uid ||
      after.mode !== original.mode ||
      (await realpath(directory)) !== directory
    )
      throw new DiagnosticFault('receipt_invalid');
    checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
    await verifyFixtureDataRoot(dataRoot, deadline, signal, elapsedDeadline);
    checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
    return snapshot(unstableCount ? 'partial' : records.length ? 'observed' : 'unknown');
  } catch (error) {
    records.length = 0;
    unstableCount = 0;
    return snapshot(
      diagnosticDeadlineExpired(deadline, signal, elapsedDeadline)
        ? 'observation_deadline'
        : error instanceof DiagnosticFault
          ? error.code
          : (error as NodeJS.ErrnoException).code === 'ENOENT'
            ? 'original_receipt_missing'
            : 'operation_failed'
    );
  }
}

/** Last durable original only: active preparation and current readiness are not stored facts. */
export async function observeOriginalLaunchReceipt(
  dataRoot: string,
  runId: string,
  deadline?: number,
  signal?: AbortSignal,
  elapsedDeadline?: number
) {
  const snapshot = (code: 'observed' | DiagnosticCode, value: Json | null = null) => ({
    diagnosticOnly: true,
    correlation: 'original-run-durable-snapshot',
    capturedAt: new Date().toISOString(),
    code,
    record: value,
  });
  try {
    await verifyFixtureDataRoot(dataRoot, deadline, signal, elapsedDeadline);
    checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
    const selected = parseHostTeamRunId(runId);
    // TeamLaunchOwner uses SHA256 of JSON.stringify for both path and definition.
    const launchDigest = (value: string | Json) =>
      createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const root = path.dirname(dataRoot),
      backend = path.join(root, 'user-data', 'agent-backend');
    const store = path.join(backend, 'host', 'store'),
      teams = path.join(store, 'teams');
    const directories = new Map<string, Stats>();
    const invalid = (): never => {
      throw new DiagnosticFault('receipt_invalid');
    };
    const directory = async (name: string, privateRoot = false) => {
      checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
      const stat = await lstat(name);
      checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
      if (
        !stat.isDirectory() ||
        stat.isSymbolicLink() ||
        stat.uid !== process.getuid?.() ||
        (privateRoot && (stat.mode & 0o077) !== 0)
      )
        invalid();
      const canonical = await realpath(name);
      checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
      if (canonical !== name) invalid();
      directories.set(name, stat);
    };
    for (const name of [
      root,
      path.join(root, 'user-data'),
      backend,
      path.join(backend, 'bindings'),
      path.join(backend, 'host'),
      store,
      teams,
    ])
      await directory(name, name === root || name === store);
    const privateFile = (stat: Stats) =>
      stat.isFile() && stat.uid === process.getuid?.() && (stat.mode & 0o077) === 0;
    let remaining = 8 * 1024 * 1024;
    const read = async (filename: string, maximum: number): Promise<Json> => {
      for (let attempt = 0; attempt < 2; attempt++) {
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        const before = await lstat(filename);
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        if (!privateFile(before) || before.nlink !== 1) invalid();
        const originalPath = await realpath(filename);
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        if (originalPath !== filename) invalid();
        if (before.size > maximum || before.size > remaining)
          throw new DiagnosticFault('receipt_limit');
        remaining -= before.size;
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        const file = await open(
          filename,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
        );
        try {
          checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
          const opened = await file.stat();
          checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
          if (!privateFile(opened) || opened.dev !== before.dev || ![0, 1].includes(opened.nlink))
            invalid();
          if (opened.ino !== before.ino || opened.nlink === 0) continue;
          const bytes = Buffer.alloc(before.size + 1);
          let length = 0;
          for (;;) {
            checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
            const result = await file.read(bytes, length, bytes.length - length, length);
            checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
            length += result.bytesRead;
            if (!result.bytesRead || length === bytes.length) break;
          }
          checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
          let after = await file.stat();
          checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
          const named = await lstat(filename);
          checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
          const canonical = (await realpath(filename)) === filename;
          checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
          const replacement =
            privateFile(named) &&
            named.nlink === 1 &&
            named.dev === before.dev &&
            named.ino !== before.ino &&
            canonical;
          // A rename can occur after the handle stat but before the path stat.
          if (replacement && after.nlink === 1) {
            checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
            after = await file.stat();
            checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
          }
          // The existing writer renames a private file; charge both bounded reads if replaced.
          if (
            length === before.size &&
            after.nlink === 0 &&
            after.dev === before.dev &&
            after.ino === before.ino &&
            after.size === before.size &&
            after.mtimeMs === before.mtimeMs &&
            after.uid === before.uid &&
            after.mode === before.mode &&
            replacement
          )
            continue;
          if (
            length !== before.size ||
            !canonical ||
            [after, named].some(
              (stat) =>
                !privateFile(stat) ||
                stat.nlink !== 1 ||
                stat.dev !== before.dev ||
                stat.ino !== before.ino ||
                stat.size !== before.size ||
                stat.mtimeMs !== before.mtimeMs ||
                stat.ctimeMs !== before.ctimeMs
            )
          )
            invalid();
          return parsePrivateReceipt(bytes.subarray(0, length));
        } finally {
          await file.close();
        }
      }
      return invalid();
    };
    const binding = await read(
      path.join(
        backend,
        'bindings',
        createHash('sha256').update(selected.handleId).digest('hex') + '.json'
      ),
      16_384
    );
    checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
    const owner = record(binding.owner),
      scope = record(binding.scope);
    const keys = ['projectId', 'workspaceId', 'teamId', 'runId', 'memberId', 'generation'];
    const id = (value: unknown): value is string =>
      typeof value === 'string' &&
      value.length > 0 &&
      value.length <= 256 &&
      !/[\0\r\n]/u.test(value);
    if (
      binding.schemaVersion !== 1 ||
      binding.handleId !== selected.handleId ||
      owner.storageRoot !== store ||
      !id(owner.ownerId) ||
      Object.keys(scope).length !== keys.length ||
      keys.some((key) => !id(scope[key]))
    )
      invalid();
    const entries: Dirent[] = [];
    checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
    const teamDirectory = await opendir(teams);
    try {
      for (;;) {
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        const entry = await teamDirectory.read();
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        if (!entry) break;
        entries.push(entry);
        if (entries.length > 64) throw new DiagnosticFault('receipt_limit');
        if (
          !entry.isDirectory() ||
          entry.isSymbolicLink() ||
          !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(entry.name)
        )
          invalid();
      }
    } finally {
      await teamDirectory.close();
    }
    const list = (value: unknown, maximum = 16): Json[] => {
      if (!Array.isArray(value)) return invalid();
      if (value.length > maximum) throw new DiagnosticFault('receipt_limit');
      return value.map(record);
    };
    const time = (value: unknown) =>
      typeof value === 'number' &&
      Number.isSafeInteger(value) &&
      value >= 0 &&
      value <= 8_640_000_000_000_000;
    const names = [
      'team-lead',
      'metered',
      'ordinary',
      'exhaustion',
      'saved-added',
      'live-peer',
      'live-managed',
    ];
    const reasons = [
      'runtime-unconfigured',
      'preparing',
      'preparation-unsettled',
      'no-allocation',
      'observation-unavailable',
      'opening',
      'custody-unresolved',
      'explicit-stop',
      'stopped',
      'binding-mismatch',
      'retained-interaction-unavailable',
      'interaction-expired',
      'human-decision',
      'context-applied',
      'bootstrap-timeout',
      'dependency-unavailable',
      'context-unconfirmed',
      'preparation-unavailable',
      'launch-policy',
      'not-started',
    ];
    let retained: Json | null = null;
    for (const entry of entries) {
      checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
      const team = path.join(teams, entry.name),
        ownerDirectory = path.join(team, '.host-owner');
      let value: Json;
      try {
        for (const name of [team, ownerDirectory, path.join(ownerDirectory, 'launches')])
          await directory(name);
        value = await read(
          path.join(ownerDirectory, 'launches', launchDigest(selected.launchId) + '.json'),
          1024 * 1024
        );
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw error;
      }
      const definition = record(value.definition),
        rosterScope = record(definition.rosterScope);
      const preparation = value.preparation === undefined ? undefined : record(value.preparation);
      const admittedRoster = preparation
        ? preparation.sourceRosterRevision
        : value.startCommandId && value.sourceRosterRevision
          ? value.sourceRosterRevision
          : definition.rosterRevision;
      if (
        value.schemaVersion !== 1 ||
        value.fingerprint !== launchDigest(definition) ||
        definition.launchId !== selected.launchId ||
        admittedRoster !== selected.rosterRevision ||
        Object.keys(rosterScope).length !== keys.length ||
        keys.some((key) => rosterScope[key] !== scope[key])
      )
        throw new DiagnosticFault('source_mismatch');
      if (retained) throw new DiagnosticFault('original_receipt_ambiguous');
      if (
        (value.startCommandId !== undefined && !id(value.startCommandId)) ||
        (value.startedAtMs !== undefined && (!value.startCommandId || !time(value.startedAtMs)))
      )
        invalid();
      const expected = list(definition.members),
        members = list(value.members);
      const captured = list(record(definition.capture).members);
      // Bounded projection of published addition identities, not a second launch validator.
      const hash = (value: unknown): value is string =>
        typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
      const additionCommands = new Set<string>();
      const compensatedAdditions = new Set<string>();
      const addCaptured = async (member: Json, capture: Json, commandId: unknown, attemptId: string) => {
        const identity = record(capture.member), binding = record(member.binding);
        if (
          !id(commandId) || additionCommands.has(commandId) ||
          capture.schemaVersion !== 1 || capture.commandId !== commandId ||
          capture.launchId !== selected.launchId || !id(member.memberId) ||
          identity.memberId !== member.memberId || identity.role !== 'member' ||
          typeof identity.name !== 'string' || !names.includes(identity.name) ||
          member.skipped !== false || binding.backendId !== owner.ownerId ||
          binding.teamId !== scope.teamId || binding.runId !== selected.launchId ||
          binding.memberId !== member.memberId || !id(binding.generation) ||
          !expected.some(row => row.memberId === member.memberId) ||
          list(members.find(row => row.memberId === member.memberId)?.attempts, 65)[0]?.attemptId !== attemptId
        ) return invalid();
        const current = expected.find(row => row.memberId === member.memberId)!;
        if (launchDigest(record(current.binding)) !== launchDigest(binding)) {
          // A later selection must be present and validated by the original
          // Host owner. A rehashed current definition alone proves no successor.
          const targets = [
            ...list(value.restorations ?? [], 64).map(row => record(row.member)),
            ...list(value.memberActions ?? [], 64)
              .filter(row => row.phase === 'selected').map(row => record(row.selected)),
            ...list(value.liveMembership ?? [], 64)
              .filter(row => ['selected', 'removed', 'compensated'].includes(String(row.phase)))
              .map(row => record(row.selected)),
          ];
          if (!targets.some(target =>
            target.memberId === member.memberId &&
            launchDigest(record(target.binding)) === launchDigest(record(current.binding))
          )) return invalid();
          try {
            const { validateRestoreJournal } = await import(
              '../../../packages/legacy-agent-host/dist/team-launch/validateRestoreJournal.js'
            );
            checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
            validateRestoreJournal(value as unknown as Parameters<typeof validateRestoreJournal>[0]);
          } catch {
            checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
            return invalid();
          }
        }
        additionCommands.add(commandId);
        captured.push(identity);
        if (captured.length > 16) throw new DiagnosticFault('receipt_limit');
      };
      for (const addition of value.nativeAdditions === undefined ? [] : list(value.nativeAdditions)) {
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        const { fingerprint, ...input } = addition;
        const member = record(input.member), capture = record(input.capture);
        if (!hash(input.inputAuthority) || !hash(input.rosterRevision) ||
            capture.configurationRevision !== input.rosterRevision ||
            fingerprint !== launchDigest(input)) invalid();
        await addCaptured(member, capture, input.commandId,
          'native-add-' + launchDigest({ commandId: input.commandId, memberId: member.memberId }));
      }
      for (const row of value.liveMembership === undefined ? [] : list(value.liveMembership, 64)) {
        checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
        const intent = record(row.intent);
        // Restore/remove and uncommitted additions do not create a new captured member.
        if (intent.kind !== 'add' || intent.source !== null ||
            (row.phase !== 'selected' && row.phase !== 'compensated')) continue;
        const capture = record(row.capture), member = record(row.selected);
        if (intent.launchId !== selected.launchId || intent.previous !== null ||
            intent.memberId !== member.memberId || !id(intent.commandId) ||
            !hash(intent.requestDigest) || !hash(intent.expectedRevision) ||
            !hash(intent.sourceCaptureDigest) || !hash(row.rosterRevision) ||
            capture.requestDigest !== intent.requestDigest ||
            capture.expectedRevision !== intent.expectedRevision ||
            capture.sourceCaptureDigest !== intent.sourceCaptureDigest ||
            capture.previous !== null ||
            row.fingerprint !== launchDigest(intent) ||
            row.captureDigest !== launchDigest(capture)) invalid();
        await addCaptured(member, capture, intent.commandId, 'live-' + launchDigest(String(intent.commandId)));
        if (row.phase === 'compensated') compensatedAdditions.add(String(member.memberId));
      }
      for (const rows of [expected, members, captured])
        if (
          !rows.length ||
          rows.some((row) => !id(row.memberId)) ||
          new Set(rows.map((row) => row.memberId)).size !== rows.length
        )
          invalid();
      const activeCaptured = captured.filter(
        row => !compensatedAdditions.has(String(row.memberId))
      );
      if (
        expected.length !== members.length ||
        captured.length !== members.length ||
        new Set(activeCaptured.map(row => row.name)).size !== activeCaptured.length
      )
        invalid();
      const projected = members.map((member) => {
        const memberDefinition = expected.find((row) => row.memberId === member.memberId);
        const name = captured.find((row) => row.memberId === member.memberId)?.name;
        const source = record(memberDefinition?.binding),
          attempts = list(member.attempts, 65);
        if (
          !id(member.currentAttemptId) ||
          !memberDefinition ||
          typeof name !== 'string' ||
          !names.includes(name) ||
          attempts.some((row) => !id(row.attemptId)) ||
          new Set(attempts.map((row) => row.attemptId)).size !== attempts.length ||
          attempts.at(-1)?.attemptId !== member.currentAttemptId
        )
          return invalid();
        const attempt = attempts.at(-1)!;
        if (
          typeof attempt.status !== 'string' ||
          ![
            'not-started',
            'pending-bootstrap',
            'pending-human',
            'ready',
            'failed',
            'unknown',
            'skipped',
          ].includes(attempt.status) ||
          typeof attempt.hostIncarnation !== 'string' ||
          ![
            'claimed',
            'noAllocation',
            'nativeReady',
            'contextApplied',
            'everReady',
            'usable',
            'controlAvailable',
          ].every((key) => typeof attempt[key] === 'boolean') ||
          !time(attempt.startedAtMs) ||
          !time(attempt.deadlineMs) ||
          typeof attempt.reason !== 'string' ||
          attempt.reason.length > 128
        )
          invalid();
        if (memberDefinition.binding === null) {
          // The Host's initial failed/skipped projection may legitimately have no runtime binding.
          if (
            attempt.noAllocation !== true ||
            ![
              'claimed',
              'nativeReady',
              'contextApplied',
              'everReady',
              'usable',
              'controlAvailable',
            ].every((key) => attempt[key] === false) ||
            !(memberDefinition.skipped === true
              ? attempt.status === 'skipped' && attempt.reason === 'launch-policy'
              : memberDefinition.skipped === false &&
                attempt.status === 'failed' &&
                attempt.reason === 'runtime-unconfigured')
          )
            invalid();
        } else if (
          source.backendId !== owner.ownerId ||
          source.teamId !== scope.teamId ||
          source.runId !== selected.launchId ||
          source.memberId !== member.memberId ||
          !id(source.generation)
        )
          invalid();
        return {
          memberName: name,
          storedStatus: attempt.status,
          storedReason:
            typeof attempt.reason === 'string' && reasons.includes(attempt.reason)
              ? attempt.reason
              : null,
          claimed: attempt.claimed,
          noAllocation: attempt.noAllocation,
          nativeReady: attempt.nativeReady,
          contextApplied: attempt.contextApplied,
          usable: attempt.usable,
          startedAtMs: attempt.startedAtMs,
          deadlineMs: attempt.deadlineMs,
        };
      });
      const capturePhase = record(record(value.readiness).capture).phase;
      retained = {
        startRecorded: value.startCommandId !== undefined,
        startedAtMs: value.startedAtMs ?? null,
        // This bounded journal projection does not validate the owner's complete preparation graph.
        configurationPreparationPublished: preparation === undefined ? false : null,
        configurationPreparationFieldPresent: preparation !== undefined,
        storedCapturePhase:
          typeof capturePhase === 'string' &&
          ['capturing', 'captured', 'retired'].includes(capturePhase)
            ? capturePhase
            : null,
        members: projected,
      };
    }
    for (const [name, before] of directories) {
      checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
      const after = await lstat(name);
      checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
      if (
        !after.isDirectory() ||
        after.isSymbolicLink() ||
        after.dev !== before.dev ||
        after.ino !== before.ino ||
        after.uid !== before.uid ||
        after.mode !== before.mode
      )
        invalid();
      const canonical = await realpath(name);
      checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
      if (canonical !== name) invalid();
    }
    await verifyFixtureDataRoot(dataRoot, deadline, signal, elapsedDeadline);
    checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
    const result = snapshot(retained ? 'observed' : 'original_receipt_missing', retained);
    const size = Buffer.byteLength(JSON.stringify(result));
    checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
    if (size > 32_768) throw new DiagnosticFault('receipt_limit');
    return result;
  } catch (error) {
    return snapshot(
      diagnosticDeadlineExpired(deadline, signal, elapsedDeadline)
        ? 'observation_deadline'
        : error instanceof DiagnosticFault
          ? error.code
          : (error as NodeJS.ErrnoException).code === 'ENOENT'
            ? 'original_receipt_missing'
            : 'operation_failed'
    );
  }
}

async function nativeReceipts(
  dataRoot: string, deadline: number, signal: AbortSignal, elapsedDeadline: number
): Promise<NativeReceipt[]> {
  const checkCurrent = () => checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
  await verifyFixtureDataRoot(dataRoot, deadline, signal, elapsedDeadline);
  checkCurrent();
  const profiles = path.join(dataRoot, 'opencode', 'profiles'),
    receipts: NativeReceipt[] = [];
  const roots = await childDirectories(profiles);
  checkCurrent();
  for (const profile of roots) {
    checkCurrent();
    const hosts = await childDirectories(path.join(profile, 'host-authority'));
    checkCurrent();
    for (const host of hosts) {
      checkCurrent();
      if (receipts.length >= 64) throw new DiagnosticFault('receipt_limit');
      const filename = path.join(host, 'current-custody.json');
      try {
        const canonical = await realpath(filename);
        checkCurrent();
        if (canonical !== filename) throw new DiagnosticFault('receipt_invalid');
      } catch (error) {
        checkCurrent();
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        receipts.push({ phase: 'preparing', reference: null });
        continue;
      }
      const value = await readJson(filename, 262_144, true, checkCurrent);
      checkCurrent();
      const raw = record(value.reference);
      if (!phases.includes(value.phase as Phase) || value.profileRoot !== profile)
        throw new DiagnosticFault('receipt_invalid');
      let reference: NativeReference | null = null;
      if (value.reference !== null && value.reference !== undefined) {
        const url = typeof raw.baseUrl === 'string' ? new URL(raw.baseUrl) : null;
        if (
          !url ||
          url.protocol !== 'http:' ||
          url.hostname !== '127.0.0.1' ||
          !/^[1-9][0-9]{3,4}$/.test(url.port) ||
          Number(url.port) > 65535 ||
          url.pathname !== '/' ||
          url.search ||
          url.hash ||
          url.username ||
          url.password ||
          raw.profileRoot !== profile ||
          raw.platform !== 'linux' ||
          !Number.isSafeInteger(raw.nativePid) ||
          Number(raw.nativePid) <= 1 ||
          !Number.isSafeInteger(raw.custodianPid) ||
          Number(raw.custodianPid) <= 1 ||
          typeof raw.nativeBirth !== 'string' ||
          !/^[0-9]{1,20}$/.test(raw.nativeBirth) ||
          typeof raw.custodianBirth !== 'string' ||
          !/^[0-9]{1,20}$/.test(raw.custodianBirth)
        )
          throw new DiagnosticFault('receipt_invalid');
        // Deliberately do not copy or use the private authorization field.
        reference = {
          baseUrl: url.origin,
          nativePid: Number(raw.nativePid),
          nativeBirth: raw.nativeBirth,
          custodianPid: Number(raw.custodianPid),
          custodianBirth: raw.custodianBirth,
        };
      }
      receipts.push({ phase: value.phase as Phase, reference });
      if (receipts.length > 64) throw new DiagnosticFault('receipt_limit');
    }
  }
  return receipts;
}
async function sameLiveProcess(pid: number, birth: string): Promise<boolean> {
  try {
    const source = await readFile('/proc/' + pid + '/stat', 'utf8');
    const fields = source.slice(source.lastIndexOf(')') + 2).split(' ');
    if (!/^[0-9]+$/.test(fields[19] ?? '')) throw new DiagnosticFault('receipt_invalid');
    return fields[19] === birth && fields[0] !== 'Z' && fields[0] !== 'X';
  } catch (error) {
    if (['ENOENT', 'ESRCH'].includes((error as NodeJS.ErrnoException).code ?? '')) return false;
    throw new DiagnosticFault('receipt_invalid');
  }
}

const processStates = ['R', 'S', 'D', 'T', 't', 'Z', 'X', 'x', 'K', 'W', 'P', 'I'] as const;
const waitChannels = [
  '0',
  'ep_poll',
  'do_epoll_wait',
  'futex_wait_queue',
  'futex_wait_queue_me',
  'unix_stream_sendmsg',
  'pipe_write',
  'wait_woken',
  'hrtimer_nanosleep',
  'do_wait',
  'do_sys_poll',
] as const;
interface NativeProcessObservation {
  state: (typeof processStates)[number] | 'other';
  userTicks: number | null;
  systemTicks: number | null;
  threads: number | null;
  wait: (typeof waitChannels)[number] | 'other';
}
/** Project only fixed process facts; command names and arbitrary wait strings stay private. */
export function nativeProcessDiagnostic(
  stat: string,
  birth: string,
  wait: string
): NativeProcessObservation | null {
  if (stat.length > 4096 || !/^[0-9]+ \(/.test(stat) || !stat.includes(') ')) return null;
  const fields = stat
    .slice(stat.lastIndexOf(') ') + 2)
    .trim()
    .split(/\s+/);
  if (!/^[0-9]{1,20}$/.test(birth) || fields[19] !== birth) return null;
  const counter = (field: string | undefined) => {
    const value = typeof field === 'string' && /^[0-9]{1,20}$/.test(field) ? Number(field) : NaN;
    return Number.isSafeInteger(value) ? value : null;
  };
  const state = fields[0],
    channel = wait.trim();
  return {
    state: processStates.includes(state as (typeof processStates)[number])
      ? (state as (typeof processStates)[number])
      : 'other',
    userTicks: counter(fields[11]),
    systemTicks: counter(fields[12]),
    threads: counter(fields[17]),
    wait: waitChannels.includes(channel as (typeof waitChannels)[number])
      ? (channel as (typeof waitChannels)[number])
      : 'other',
  };
}
/** Retain this /proc directory across reads so PID reuse cannot redirect diagnostics. */
async function observeNativeProcess(
  pid: number,
  birth: string,
  deadline: number,
  signal: AbortSignal,
  elapsedDeadline: number
): Promise<NativeProcessObservation | null> {
  const checkCurrent = () => checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
  let directory: Awaited<ReturnType<typeof open>> | undefined;
  try {
    checkCurrent();
    directory = await open(
      '/proc/' + pid,
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW
    );
    checkCurrent();
    const owner = await directory.stat();
    checkCurrent();
    if (owner.uid !== process.getuid?.()) return null;
    const proc = '/proc/self/fd/' + directory.fd;
    const read = async (name: 'stat' | 'wchan', maximum: number) => {
      checkCurrent();
      const file = await open(proc + '/' + name, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        checkCurrent();
        const bytes = Buffer.alloc(maximum + 1);
        const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
        checkCurrent();
        if (bytesRead > maximum) throw new DiagnosticFault('receipt_invalid');
        return bytes.subarray(0, bytesRead).toString('utf8');
      } finally {
        await file.close();
      }
    };
    if (!nativeProcessDiagnostic(await read('stat', 4096), birth, '')) return null;
    const wait = await read('wchan', 128);
    const stat = await read('stat', 4096);
    checkCurrent();
    return nativeProcessDiagnostic(stat, birth, wait);
  } catch {
    // Unavailable process facts cannot change liveness, readiness or cleanup authority.
    return null;
  } finally {
    await directory?.close();
  }
}

interface EndpointObservation {
  endpoint: (typeof endpoints)[number];
  status: number | null;
  elapsedMs: number;
  code: 'unauthenticated_response' | 'timeout' | 'transport';
}
export interface NativeControlPlaneObservation {
  diagnosticOnly: true;
  authentication: 'none';
  phase: 'native-control-plane';
  code: 'observed' | DiagnosticCode;
  elapsedMs: number;
  omittedEndpointHosts: number;
  hosts: {
    phase: Phase;
    nativeAlive: boolean;
    custodianAlive: boolean;
    nativeAliveAfter: boolean;
    custodianAliveAfter: boolean;
    nativeProcess: NativeProcessObservation | null;
    custodianProcess: NativeProcessObservation | null;
    endpoints: EndpointObservation[];
  }[];
}
async function observeEndpoint(
  reference: NativeReference,
  endpoint: (typeof endpoints)[number],
  deadline: number,
  captureSignal: AbortSignal,
  elapsedDeadline: number
): Promise<EndpointObservation> {
  const start = Date.now();
  const remaining = Math.min(deadline - start, elapsedDeadline - performance.now());
  if (captureSignal.aborted || remaining <= 0)
    return { endpoint, status: null, elapsedMs: 0, code: 'timeout' };
  const signal = AbortSignal.any([
    captureSignal,
    AbortSignal.timeout(Math.max(1, Math.ceil(remaining))),
  ]);
  try {
    const response = await fetch(reference.baseUrl + endpoint, {
      redirect: 'error',
      credentials: 'omit',
      signal,
    });
    // 401 proves only listener/auth-middleware responsiveness. No private body
    // is parsed, and this request cannot substitute for a custody-checked read.
    void response.body?.cancel().catch(() => undefined);
    if (diagnosticDeadlineExpired(deadline, signal, elapsedDeadline))
      return { endpoint, status: null, elapsedMs: Date.now() - start, code: 'timeout' };
    return {
      endpoint,
      status: response.status,
      elapsedMs: Date.now() - start,
      code: 'unauthenticated_response',
    };
  } catch {
    return {
      endpoint,
      status: null,
      elapsedMs: Date.now() - start,
      code: diagnosticDeadlineExpired(deadline, signal, elapsedDeadline) ? 'timeout' : 'transport',
    };
  }
}
/** Only after actual failure; at most three hosts and five seconds, no private headers. */
export async function observeNativeControlPlane(
  dataRoot: string,
  budgetMs = 5000,
  captureSignal?: AbortSignal,
  captureElapsedDeadline?: number
): Promise<NativeControlPlaneObservation> {
  const start = Date.now(),
    startElapsed = performance.now(),
    deadline = start + budgetMs - 500;
  const controller = new AbortController();
  const signal = captureSignal
    ? AbortSignal.any([controller.signal, captureSignal])
    : controller.signal;
  const elapsedDeadline = Math.min(
    startElapsed + budgetMs - 500,
    captureElapsedDeadline ?? Number.POSITIVE_INFINITY
  );
  const finalElapsedDeadline = Math.min(
    startElapsed + budgetMs,
    captureElapsedDeadline ?? Number.POSITIVE_INFINITY
  );
  const checkCurrent = () => checkDiagnosticDeadline(deadline, signal, elapsedDeadline);
  const checkFinal = () => checkDiagnosticDeadline(start + budgetMs, signal, finalElapsedDeadline);
  let timer: NodeJS.Timeout | undefined;
  const base = {
    diagnosticOnly: true as const,
    authentication: 'none' as const,
    phase: 'native-control-plane' as const,
  };
  const observation = async (): Promise<NativeControlPlaneObservation> => {
    try {
      const receipts = await nativeReceipts(dataRoot, deadline, signal, elapsedDeadline);
      checkCurrent();
      const candidates = await Promise.all(
        receipts.map(async (receipt) => {
          const ref = receipt.reference;
          checkCurrent();
          const nativeAlive = !!ref && (await sameLiveProcess(ref.nativePid, ref.nativeBirth));
          checkCurrent();
          const custodianAlive =
            !!ref && (await sameLiveProcess(ref.custodianPid, ref.custodianBirth));
          return { receipt, nativeAlive, custodianAlive };
        })
      );
      checkCurrent();
      const active = candidates.filter(
        (candidate) =>
          candidate.receipt.phase === 'published' &&
          candidate.nativeAlive &&
          candidate.custodianAlive
      );
      const selected = new Set(active.slice(0, 3));
      const hosts = await Promise.all(
        candidates.map(async (candidate) => {
          const { receipt, nativeAlive, custodianAlive } = candidate,
            ref = receipt.reference;
          checkCurrent();
          const [nativeProcess, custodianProcess] =
            selected.has(candidate) && ref
              ? await Promise.all([
                  observeNativeProcess(ref.nativePid, ref.nativeBirth, deadline, signal, elapsedDeadline),
                  observeNativeProcess(ref.custodianPid, ref.custodianBirth, deadline, signal, elapsedDeadline),
                ])
              : [null, null];
          checkCurrent();
          const observed =
            selected.has(candidate) && ref
              ? await Promise.all(
                  endpoints.map((endpoint) =>
                    observeEndpoint(ref, endpoint, deadline, signal, elapsedDeadline)
                  )
                )
              : [];
          // A timed-out endpoint can still report its closed timeout observation.
          // The existing final 500ms reserve bounds the remaining liveness reads.
          checkFinal();
          const nativeAliveAfter = !!ref && (await sameLiveProcess(ref.nativePid, ref.nativeBirth));
          checkFinal();
          const custodianAliveAfter = !!ref && (await sameLiveProcess(ref.custodianPid, ref.custodianBirth));
          checkFinal();
          return {
            phase: receipt.phase,
            nativeAlive,
            custodianAlive,
            nativeAliveAfter,
            custodianAliveAfter,
            nativeProcess,
            custodianProcess,
            endpoints: observed,
          };
        })
      );
      checkFinal();
      return {
        ...base,
        code: 'observed',
        elapsedMs: Date.now() - start,
        omittedEndpointHosts: Math.max(0, active.length - 3),
        hosts,
      };
    } catch (error) {
      return {
        ...base,
        code: error instanceof DiagnosticFault ? error.code : 'receipt_invalid',
        elapsedMs: Date.now() - start,
        omittedEndpointHosts: 0,
        hosts: [],
      };
    }
  };
  try {
    return await Promise.race([
      observation(),
      new Promise<NativeControlPlaneObservation>((resolve) => {
        timer = setTimeout(
          () => {
            controller.abort();
            resolve({
              ...base,
              code: 'observation_deadline',
              elapsedMs: Date.now() - start,
              omittedEndpointHosts: 0,
              hosts: [],
            });
          },
          budgetMs
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    controller.abort();
  }
}
const runtimeStates = [
  'ready',
  'not_installed',
  'not_authenticated',
  'model_unavailable',
  'mcp_unavailable',
  'unknown_error',
] as const;
const authorityErrorPrefixes = [
  'OpenCode selected readiness authority changed during execution proof',
  'OpenCode selected readiness host/config/auth/project/MCP authority is unavailable',
] as const;
const authorityPhases = [
  'initial',
  'live_config',
  'app_mcp',
  'project_behavior',
  'profile_scope',
  'effective_agents',
  'authority_checks',
  'behavior_evidence',
] as const;
const authorityErrorClasses = [
  'TypeError',
  'RangeError',
  'SyntaxError',
  'Error',
  'non_error',
] as const;

/** Match the complete producer message; only fixed enum values leave this boundary. */
function authorityExceptionFields(value: unknown) {
  if (typeof value === 'string') {
    for (const prefix of authorityErrorPrefixes)
      for (const phase of authorityPhases)
        for (const errorClass of authorityErrorClasses)
          if (value === `${prefix} (exception:${phase}:${errorClass})`)
            return { authorityPhase: phase, authorityErrorClass: errorClass };
  }
  return { authorityPhase: null, authorityErrorClass: null };
}

function classifyRuntimeFailure(value: unknown): string {
  if (typeof value !== 'string') return 'unknown';
  if (
    /^OpenCode request timed out after [0-9]+ms for \/(?:session\/status|config|global\/health)$/.test(
      value
    )
  )
    return 'native_request_timeout';
  if (value.startsWith(authorityErrorPrefixes[0])) return 'post_probe_authority_unavailable';
  if (value.startsWith(authorityErrorPrefixes[1])) return 'pre_probe_authority_unavailable';
  if (
    [
      'native_custody_protocol',
      'native_custody_timeout',
      'native_custody_unavailable',
      'native_custody_helper_cleanup_unconfirmed',
    ].includes(value)
  )
    return value;
  return 'unknown';
}
/** Fixed projection; CLI snapshots, config, arbitrary strings and exceptions stay private. */
export function nativeRuntimeDiagnosticSummary(value: unknown) {
  const envelope = record(value),
    data = record(envelope.data),
    error = record(envelope.error);
  return {
    ok: envelope.ok === true,
    durationMs: safeNumber(envelope.durationMs),
    state: runtimeStates.includes(data.state as (typeof runtimeStates)[number])
      ? data.state
      : 'unknown',
    launchAllowed: data.launchAllowed === true,
    hostHealthy: data.hostHealthy === true,
    appMcpConnected: data.appMcpConnected === true,
    requiredToolsPresent: data.requiredToolsPresent === true,
    selectedModelMatched: data.modelId === selectedModel,
    errorCode: envelope.ok === false ? classifyRuntimeFailure(error.message) : null,
    ...authorityExceptionFields(envelope.ok === false ? error.message : null),
    missing: Array.isArray(data.missing)
      ? data.missing.slice(0, 8).map(classifyRuntimeFailure)
      : [],
  };
}

async function digestFile(filename: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}
/** Accept only the original fixture binary or the exact shared CI-staged binary. */
export async function nativeDiagnosticEngineBinary(
  temporaryRoot: string,
  original: string,
  binaryPath: string,
  expectedSha256: unknown
): Promise<string> {
  const binary = await realpath(binaryPath);
  if (
    (!binary.startsWith(original + path.sep) &&
      binary !== nativeStagedOpenCodePath(temporaryRoot)) ||
    (await digestFile(binary)) !== expectedSha256
  )
    throw new DiagnosticFault('binary_mismatch');
  return binary;
}
export async function failedJourneySource(temporaryRoot: string) {
  const candidates: string[] = [];
  const entries = await readdir(temporaryRoot, { withFileTypes: true });
  if (entries.length > 4096) throw new DiagnosticFault('receipt_limit');
  const fixtureEntries = entries.filter(
    (entry) =>
      entry.isDirectory() &&
      !entry.isSymbolicLink() &&
      entry.name.startsWith('gettok-native-desktop-')
  );
  if (fixtureEntries.length > 16) throw new DiagnosticFault('receipt_limit');
  {
    // The joined Go step's own failure output names the original fixture
    // independently of the bounded failed.json writer. Read only a fixed tail
    // of the existing qualification log and compare against enumerated roots.
    let log: Awaited<ReturnType<typeof open>> | undefined;
    try {
      log = await open(
        path.join(temporaryRoot, 'native-joined-qualification.log'),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
      );
      const stat = await log.stat();
      if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() ||
          !Number.isSafeInteger(stat.size) || stat.size < 0)
        throw new DiagnosticFault('owner_unverified');
      const bytes = Buffer.alloc(Math.min(stat.size, 256 * 1024));
      const offset = stat.size - bytes.length;
      let length = 0;
      while (length < bytes.length) {
        const read = await log.read(bytes, length, bytes.length - length, offset + length);
        if (!read.bytesRead) break;
        length += read.bytesRead;
      }
      const lines = bytes.subarray(0, length).toString('utf8').split('\n');
      if (offset > 0) {
        const preceding = Buffer.alloc(1);
        const { bytesRead } = await log.read(preceding, 0, 1, offset - 1);
        if (bytesRead !== 1 || preceding[0] !== 10) lines.shift();
      }
      for (const item of fixtureEntries) {
        const entry = path.join(temporaryRoot, item.name);
        const marker = 'Native GetTok joined Desktop scenario failed. Evidence: ' +
          path.join(entry, 'evidence');
        if (lines.some(line => line.trim().replace(/^Messages:\s*/, '') === marker))
          candidates.push(entry);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    } finally {
      await log?.close();
    }
  }
  if (!candidates.length) {
    for (const item of fixtureEntries) {
      const entry = path.join(temporaryRoot, item.name);
      try {
        if ((await readJson(path.join(entry, 'evidence', 'failed.json'))).passed === false)
          candidates.push(entry);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
  }
  if (!candidates.length) throw new DiagnosticFault('original_receipt_missing');
  if (candidates.length !== 1) throw new DiagnosticFault('original_receipt_ambiguous');
  const original = candidates[0];
  await verifyFixtureDataRoot(path.join(original, 'data'));
  const pins = await readJson(path.join(original, 'evidence', 'source-pins.json'));
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: repo,
    encoding: 'utf8',
    timeout: 5000,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  if (pins.sourceCommit !== revision) throw new DiagnosticFault('source_mismatch');
  if (pins.schemaVersion !== undefined || pins.backendMode !== undefined) {
    if (
      pins.schemaVersion !== 2 ||
      pins.backendMode !== 'normal-host' ||
      typeof pins.nativeArchiveSha256 !== 'string' ||
      pins.nativeArchiveSha256 !==
        (await digestFile(path.join(repo, 'vendor/gettok/get-tok-native-client-0.1.0.tgz'))) ||
      ['runtimeCli', 'runtimeBinarySha256', 'runtimeLock'].some((key) => Object.hasOwn(pins, key))
    )
      throw new DiagnosticFault('source_mismatch');
  }
  return { original, pins, revision };
}
async function failedJourneyPins(source: Awaited<ReturnType<typeof failedJourneySource>>) {
  const { original, pins, revision } = source;
  const engine = await readJson(path.join(original, 'evidence', 'opencode-runtime.json'));
  const privateEngine = await readJson(
    path.join(original, 'opencode-runtime-private.json'),
    16_384,
    true
  );
  const lock = await readJson(path.join(repo, 'runtime.lock.json'));
  if (
    pins.sourceCommit !== revision ||
    record(pins.runtimeLock).version !== '0.0.164' ||
    JSON.stringify(pins.runtimeLock) !== JSON.stringify(lock) ||
    engine.version !== '1.19.5' ||
    engine.installed !== true ||
    typeof pins.runtimeCli !== 'string' ||
    typeof privateEngine.binaryPath !== 'string' ||
    typeof privateEngine.binarySha256 !== 'string' ||
    engine.binarySha256 !== privateEngine.binarySha256
  )
    throw new DiagnosticFault('source_mismatch');
  const runtimeCli = await realpath(pins.runtimeCli);
  if ((await digestFile(runtimeCli)) !== pins.runtimeBinarySha256)
    throw new DiagnosticFault('binary_mismatch');
  const engineBinary = await nativeDiagnosticEngineBinary(
    path.dirname(original),
    original,
    privateEngine.binaryPath,
    privateEngine.binarySha256
  );
  return {
    runtimeCli,
    engineBinary,
    revision,
    runtimeSha256: pins.runtimeBinarySha256,
    engineSha256: engine.binarySha256,
  };
}

interface CliExit {
  exitCode: number | null;
  signal: 'SIGTERM' | 'SIGKILL' | 'other' | null;
  timedOut: boolean;
  groupExited: boolean;
  elapsedMs: number;
}
async function runOwnedCli(
  binary: string,
  env: NodeJS.ProcessEnv,
  cwd: string,
  input: string,
  output: string,
  milliseconds: number,
  signal?: AbortSignal
): Promise<CliExit> {
  const started = Date.now();
  const child = spawn(
    binary,
    ['runtime', 'opencode-command', '--json', '--input', input, '--output', output],
    { env, cwd, detached: true, stdio: 'ignore' }
  );
  let timedOut = false,
    groupExited = false;
  let watchdog: NodeJS.Timeout | undefined;
  let groupCleanup: Promise<boolean> | undefined;
  const cleanupGroup = () => {
    if (!child.pid) return Promise.resolve(false);
    groupCleanup ??= stopOwnedGroup(child.pid).then(
      () => true,
      () => false
    );
    return groupCleanup;
  };
  const stop = () => {
    timedOut = true;
    void cleanupGroup();
  };
  const terminal = new Promise<{ exitCode: number | null; signal: CliExit['signal'] }>(
    (resolve) => {
      child.once('error', () => resolve({ exitCode: null, signal: 'other' }));
      child.once('exit', (code, reason) =>
        resolve({
          exitCode: code,
          signal:
            reason === null || reason === 'SIGTERM' || reason === 'SIGKILL' ? reason : 'other',
        })
      );
    }
  );
  const timer = setTimeout(stop, milliseconds);
  signal?.addEventListener('abort', stop, { once: true });
  if (signal?.aborted) stop();
  try {
    const result = await Promise.race([
      terminal,
      new Promise<{ exitCode: null; signal: 'other' }>((resolve) => {
        watchdog = setTimeout(
          () => resolve({ exitCode: null, signal: 'other' }),
          milliseconds + 6000
        );
      }),
    ]);
    clearTimeout(timer);
    if (watchdog) clearTimeout(watchdog);
    signal?.removeEventListener('abort', stop);
    groupExited = await cleanupGroup();
    return { ...result, timedOut, groupExited, elapsedMs: Date.now() - started };
  } finally {
    if (timer) clearTimeout(timer);
    if (watchdog) clearTimeout(watchdog);
    signal?.removeEventListener('abort', stop);
  }
}

async function runRuntimeDiagnostic(temporaryRoot: string): Promise<void> {
  assert.equal(process.platform, 'linux');
  assert(path.isAbsolute(temporaryRoot));
  const root = await realpath(temporaryRoot);
  if (process.env.RUNNER_TEMP) assert.equal(root, await realpath(process.env.RUNNER_TEMP));
  const source = await failedJourneySource(root);
  const outputRoot = path.join(root, 'native-gettok-runtime-diagnostic');
  await mkdir(outputRoot, { mode: 0o700 });
  const evidence = path.join(outputRoot, 'evidence');
  await mkdir(evidence, { mode: 0o700 });
  if (source.pins.backendMode === 'normal-host') {
    await writeFile(
      path.join(evidence, 'runtime-diagnostic.json'),
      JSON.stringify(
        {
          schemaVersion: 1,
          diagnosticOnly: true,
          joinedOutcomeUnchanged: true,
          applicability: 'not-applicable-to-selected-host',
          reason: 'legacy-fork-diagnostic',
          sourceCommit: source.revision,
          nativeExecutionCount: 0,
          originalProfileReused: false,
        },
        null,
        2
      ) + '\n',
      { mode: 0o600 }
    );
    return;
  }
  const profile = await mkdtemp(path.join(outputRoot, 'profile-'));
  const names = ['home', 'data', 'cache', 'config', 'state', 'tmp', 'claude', 'project'] as const;
  const dirs = Object.fromEntries(names.map((name) => [name, path.join(profile, name)])) as Record<
    (typeof names)[number],
    string
  >;
  await Promise.all(Object.values(dirs).map((directory) => mkdir(directory, { mode: 0o700 })));
  await writeFile(path.join(profile, '.gettok-native-runtime-diagnostic-owner'), profile, {
    mode: 0o600,
  });
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once('SIGTERM', abort);
  const overall = setTimeout(abort, 150_000);
  let phase: 'setup' | 'readiness' = 'setup';
  let code: DiagnosticCode | null = null;
  let pins: Awaited<ReturnType<typeof failedJourneyPins>> | undefined;
  let upstream: Awaited<ReturnType<typeof startMockUpstream>> | undefined;
  let env: NodeJS.ProcessEnv | undefined;
  let result: ReturnType<typeof nativeRuntimeDiagnosticSummary> | null = null;
  let exit: CliExit | null = null,
    cleanupExit: CliExit | null = null;
  let monitorStopped = false,
    monitoring: Promise<void> | undefined;
  let ownershipReadFailed = false,
    cleanupOwnerAcknowledged = false;
  const retainedProcesses = new Map<string, { pid: number; birth: string }>();
  const captureOwnership = async () => {
    try {
      // Cleanup retains its own one-second ownership-read budget even after
      // the main diagnostic has been aborted.
      const budgetMs = 1000;
      for (const receipt of await nativeReceipts(
        dirs.data,
        Date.now() + budgetMs,
        AbortSignal.timeout(budgetMs),
        performance.now() + budgetMs
      )) {
        const ref = receipt.reference;
        if (ref)
          for (const [pid, birth] of [
            [ref.nativePid, ref.nativeBirth],
            [ref.custodianPid, ref.custodianBirth],
          ] as const)
            retainedProcesses.set(pid + ':' + birth, { pid, birth });
      }
    } catch {
      ownershipReadFailed = true;
    }
  };
  const observations: {
    elapsedFromCliStartMs: number;
    observation: NativeControlPlaneObservation;
  }[] = [];
  const started = Date.now();
  try {
    pins = await failedJourneyPins(source);
    upstream = await startMockUpstream({
      host: '127.0.0.1',
      usage: () => ({ input: 0, output: 0 }),
    });
    const credential = randomBytes(32).toString('hex');
    await mkdir(path.join(dirs.config, 'opencode'), { mode: 0o700 });
    await writeFile(path.join(dirs.project, 'README.md'), '# Disposable runtime diagnosis\n', {
      mode: 0o600,
    });
    await writeFile(
      path.join(dirs.config, 'opencode', 'opencode.json'),
      JSON.stringify({
        model: selectedModel,
        small_model: selectedModel,
        autoupdate: false,
        share: 'disabled',
        snapshot: true,
        provider: {
          'gateway-native-diagnostic': {
            npm: '@ai-sdk/openai-compatible',
            name: 'Synthetic diagnostic',
            options: { baseURL: upstream.baseUrl + '/v1', apiKey: credential },
            models: {
              'gpt-5.1': {
                name: 'Synthetic diagnostic',
                limit: { context: 131072, output: 8192 },
                tool_call: true,
              },
            },
          },
        },
      }),
      { mode: 0o600 }
    );
    const require = createRequire(import.meta.url);
    env = {
      ...nativeDesktopInheritedEnvironment(process.env),
      HOME: dirs.home,
      USERPROFILE: dirs.home,
      TMPDIR: dirs.tmp,
      TMP: dirs.tmp,
      TEMP: dirs.tmp,
      XDG_CONFIG_HOME: dirs.config,
      XDG_DATA_HOME: dirs.data,
      XDG_CACHE_HOME: dirs.cache,
      XDG_STATE_HOME: dirs.state,
      CLAUDE_CONFIG_DIR: dirs.claude,
      AGENT_TEAMS_MCP_CLAUDE_DIR: dirs.claude,
      CLAUDE_MULTIMODEL_DATA_HOME: dirs.data,
      CLAUDE_MULTIMODEL_CACHE_HOME: dirs.cache,
      NPM_CONFIG_CACHE: path.join(dirs.cache, 'npm'),
      NODE_BINARY: process.execPath,
      OPENCODE_BIN_PATH: pins.engineBinary,
      OPENCODE_DISABLE_CLAUDE_CODE: '1',
      CLAUDE_MULTIMODEL_AGENT_TEAMS_MCP_COMMAND: process.execPath,
      CLAUDE_MULTIMODEL_AGENT_TEAMS_MCP_ARGS_JSON: JSON.stringify([
        '--import',
        require.resolve('tsx'),
        path.join(repo, 'mcp-server/src/index.ts'),
        '--transport',
        'stdio',
        '--tool-profile',
        'full',
      ]),
    };
    const request = path.join(profile, 'readiness-input.json'),
      response = path.join(profile, 'readiness-output.json');
    await writeFile(
      request,
      JSON.stringify({
        schemaVersion: 1,
        requestId: randomUUID(),
        command: 'opencode.readiness',
        cwd: dirs.project,
        startedAt: new Date().toISOString(),
        timeoutMs: 120_000,
        body: { selectedModel, projectPath: dirs.project, requireExecutionProbe: true },
      }),
      { mode: 0o600 }
    );
    phase = 'readiness';
    const cliStarted = Date.now();
    monitoring = (async () => {
      while (!monitorStopped && !controller.signal.aborted && observations.length < 30) {
        await captureOwnership();
        // Never prewarm this profile: first require the real readiness owner
        // to dispatch its probe. HTTP observations remain unauthenticated.
        if (upstream!.calls.length)
          observations.push({
            elapsedFromCliStartMs: Date.now() - cliStarted,
            observation: await observeNativeControlPlane(dirs.data),
          });
        if (!monitorStopped) await pause(1000);
      }
    })();
    exit = await runOwnedCli(
      pins.runtimeCli,
      env,
      dirs.project,
      request,
      response,
      125_000,
      controller.signal
    );
    await captureOwnership();
    result = nativeRuntimeDiagnosticSummary(await readJson(response, 4 * 1024 * 1024));
  } catch (error) {
    code = error instanceof DiagnosticFault ? error.code : 'operation_failed';
  } finally {
    monitorStopped = true;
    await monitoring;
    const lifecycle = await observeNativeLifecycle(dirs.data);
    if (pins && env) {
      try {
        const request = path.join(profile, 'cleanup-input.json'),
          response = path.join(profile, 'cleanup-output.json');
        await writeFile(
          request,
          JSON.stringify({
            schemaVersion: 1,
            requestId: randomUUID(),
            command: 'opencode.cleanupHosts',
            cwd: dirs.project,
            startedAt: new Date().toISOString(),
            timeoutMs: 15_000,
            body: {
              mode: 'force',
              projectPath: dirs.project,
              reason: 'synthetic_native_diagnostic',
            },
          }),
          { mode: 0o600 }
        );
        cleanupExit = await runOwnedCli(
          pins.runtimeCli,
          env,
          dirs.project,
          request,
          response,
          20_000
        );
        cleanupOwnerAcknowledged = (await readJson(response, 4 * 1024 * 1024)).ok === true;
      } catch {
        code ??= 'operation_failed';
      }
    }
    const cleanupObservation = await observeNativeControlPlane(dirs.data);
    let retainedAlive: number | null = null;
    try {
      retainedAlive = (
        await Promise.all(
          [...retainedProcesses.values()].map((item) => sameLiveProcess(item.pid, item.birth))
        )
      ).filter(Boolean).length;
    } catch {
      ownershipReadFailed = true;
    }
    await upstream?.close();
    clearTimeout(overall);
    process.off('SIGTERM', abort);
    const cleanupComplete =
      (!exit || exit.groupExited) &&
      (!env || (cleanupExit?.groupExited === true && cleanupOwnerAcknowledged)) &&
      !ownershipReadFailed &&
      retainedAlive === 0 &&
      (!env || retainedProcesses.size > 0) &&
      cleanupObservation.code === 'observed' &&
      cleanupObservation.hosts.every(
        (host) =>
          !host.nativeAlive &&
          !host.custodianAlive &&
          !host.nativeAliveAfter &&
          !host.custodianAliveAfter &&
          !['unknown', 'preparing', 'stopping'].includes(host.phase)
      );
    await writeFile(
      path.join(evidence, 'runtime-diagnostic.json'),
      JSON.stringify(
        {
          schemaVersion: 1,
          diagnosticOnly: true,
          joinedOutcomeUnchanged: true,
          phase,
          code,
          elapsedMs: Date.now() - started,
          interrupted: controller.signal.aborted,
          sourceCommit: pins?.revision ?? null,
          runtimeVersion: '0.0.164',
          nativeVersion: '1.19.5',
          runtimeSha256: pins?.runtimeSha256 ?? null,
          nativeSha256: pins?.engineSha256 ?? null,
          originalProfileReused: false,
          requireExecutionProbe: true,
          profile: {
            funding: 'synthetic-direct',
            selectedModel,
            providerPackage: '@ai-sdk/openai-compatible',
            maximumOutputTokens: 8192,
          },
          exit,
          result,
          observations,
          lifecycle,
          upstreamRequestCount: upstream?.calls.length ?? 0,
          cleanup: {
            exit: cleanupExit,
            ownerAcknowledged: cleanupOwnerAcknowledged,
            complete: cleanupComplete,
            processesRetained: retainedProcesses.size,
            retainedAlive,
            ownershipReadFailed,
            observation: cleanupObservation,
          },
        },
        null,
        2
      ) + '\n',
      { mode: 0o600 }
    );
    if (
      code ||
      !exit ||
      exit.exitCode !== 0 ||
      exit.signal !== null ||
      exit.timedOut ||
      !result?.launchAllowed ||
      !cleanupComplete
    )
      process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await runRuntimeDiagnostic(process.argv[2] ?? '').catch(() => {
    console.error('NATIVE_RUNTIME_DIAGNOSTIC_SETUP_OR_CLEANUP_FAILED');
    process.exitCode = 1;
  });
}
