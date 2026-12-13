import { constants } from 'node:fs';
import { appendFile, open, writeFile } from 'node:fs/promises';
import path from 'node:path';

const maxBytes = 2 * 1024 * 1024;
const codes = new Set(['invalid', 'conflict', 'busy', 'held', 'unavailable']);
// Closed diagnostic projection of runtimeSourceRefusalSchema plus the default
// outcome, also used by the cold-dashboard reader. This preflight runs before
// dependencies are installed or Host dist exists.
const reasons = new Set(['unqualified-version', 'generation-change-unqualified',
  'native-version-mismatch', 'native-outcome-unknown', 'cleanup-unconfirmed',
  'source-changed', 'configuration-invalid', 'configuration-changed', 'unavailable']);

const nativePhases = new Set(['admission', 'start-admission', 'launch', 'config-poll',
  'config-witness', 'config-deadline', 'verify-config', 'catalog-action', 'final-current']);
const nativeCodes = new Set(['invalid-profile', 'unavailable', 'profile-changed', 'held',
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ENOENT', 'EACCES', 'ABORT_ERR',
  'transport_failure', 'http_failure', 'invalid_response', 'disposed', 'body_limit', 'media_type',
  'request_timeout', 'operation_deadline', 'body_byte_limit', 'json_depth_token_limit', 'json_list_limit']);

/** Validate the existing Main records, then omit every identity and free-form field. */
function projectHostStage(row) {
  if (row?.v !== 1 || row.process !== 'main' || row.level !== 'diagnostic' ||
      typeof row.message !== 'string') return;
  const catalog = row.namespace === 'Host:OpenCodeCatalog';
  const prefix = catalog ? 'OpenCode catalog request stage ' : 'OpenCode metadata stage ';
  if ((!catalog && row.namespace !== 'Host:OpenCodeMetadata') || !row.message.startsWith(prefix)) return;
  const value = JSON.parse(row.message.slice(prefix.length));
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const keys = Object.keys(value).sort().join(',');
  const hash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
  const hostPid = Number.isSafeInteger(value.hostPid) && value.hostPid > 1;
  if (catalog) {
    const main = value.phase === 'main-admitted';
    if (keys !== (main ? 'inputKind,phase,requestIdHash' : 'hostPid,inputKind,phase,requestIdHash') ||
        !hash(value.requestIdHash) ||
        !['directory', 'include-models', 'explicit-provider'].includes(value.inputKind) ||
        (!main && (!hostPid || !['queued', 'started', 'returned',
          'capture-failed', 'initialize-failed', 'prepare-failed', 'admission-failed',
          'prepare-source-failed', 'prepare-target-profile-failed',
          'prepare-win-launcher-failed', 'prepare-final-current-failed',
          'prepare-win-local-failed', 'prepare-win-bridge-failed', 'prepare-win-request-failed',
          'prepare-win-reply-refused', 'prepare-win-reply-unknown', 'prepare-win-reply-invalid',
          'prepare-win-reply-unavailable', 'prepare-win-settlement-failed', 'prepare-win-post-failed',
          'v1-read-failed', 'v1-result-failed', 'failure-truncated'].includes(value.phase)))) return;
    return { kind: 'catalog', phase: value.phase, inputKind: value.inputKind };
  }
  if (keys !== 'code,column,hostPid,line,mode,phase,profileHash,providerHash,source,stage,status' ||
      !hostPid || !hash(value.profileHash) ||
      !['directory', 'provider'].includes(value.mode) ||
      !(value.providerHash === null || hash(value.providerHash)) ||
      (value.mode === 'directory') !== (value.providerHash === null) ||
      value.stage !== 'native-failed' || !nativePhases.has(value.phase) ||
      !(value.code === null || nativeCodes.has(value.code)) ||
      !(value.status === null || (Number.isSafeInteger(value.status) && value.status >= 100 && value.status <= 599)) ||
      ![null, 'OpenCodeManagementHost', 'readOpenCodeCatalog'].includes(value.source) ||
      ![value.line, value.column].every(n => n === null ||
        (Number.isSafeInteger(n) && n >= 0 && n <= 9_999_999)) ||
      (value.line === null) !== (value.column === null) ||
      (value.source === null) !== (value.line === null && value.column === null)) return;
  return { kind: 'metadata', stage: 'native-failed', mode: value.mode, phase: value.phase,
    code: value.code, status: value.status, source: value.source, line: value.line, column: value.column };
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

/** Failure-only evidence from this original TEST profile; absence is not an admission result. */
export async function readCreateCheckDiagnostics(userData) {
  const receipt = { schemaVersion: 1, observationOnly: true, files: [], checks: [], truncated: false };
  try {
    const original = typeof userData === 'string' && path.isAbsolute(userData) &&
      path.basename(userData) === 'user-data' && /^TEST-oc-[A-Za-z0-9]{6}$/.test(path.basename(path.dirname(userData)));
    for (const [kind, name] of [['rotated', 'app-errors.1.ndjson'], ['current', 'app-errors.ndjson']]) {
      const read = original ? await readDiagnosticLog(path.join(userData, 'logs', name)) : { state: 'refused', lines: [] };
      receipt.files.push({ kind, state: read.state });
      for (const line of read.lines) {
        if (line.length > 16_384) continue;
        try {
          const row = JSON.parse(line);
          if (row?.v !== 1 || row.process !== 'main' || row.level !== 'diagnostic' ||
              row.namespace !== 'IPC:AgentBackend' || typeof row.message !== 'string' ||
              !row.message.startsWith('Create check ')) continue;
          const value = JSON.parse(row.message.slice('Create check '.length));
          if (!value || typeof value !== 'object' || Array.isArray(value) ||
              Object.keys(value).sort().join(',') !== 'reason,stage' ||
              !['capture', 'draft', 'prepare'].includes(value.stage) ||
              !['invalid', 'conflict', 'busy', 'held', 'hold', 'unavailable'].includes(value.reason)) continue;
          receipt.checks.push({ stage: value.stage, reason: value.reason });
          if (receipt.checks.length > 64) { receipt.checks.shift(); receipt.truncated = true; }
        } catch { /* Malformed or unrelated content supplies no evidence. */ }
      }
    }
  } catch { /* Observation must not replace the original failure or cleanup. */ }
  return receipt;
}

/** Observe existing redacted Host outcomes only; never issue another provider request. */
export async function retainRealRuntimeManagementDiagnostics(root) {
  if (!path.isAbsolute(root) || !path.basename(root).startsWith('opencode-diagnostics-e2e-')) return;
  const receipt = { schemaVersion: 1, observationOnly: true, files: [], outcomes: [], truncated: false,
    hostStages: [], hostStagesTruncated: false };
  try {
    for (const [kind, name] of [
      ['rotated', 'app-errors.1.ndjson'], ['current', 'app-errors.ndjson'],
    ]) {
      const source = { kind, state: 'unavailable' };
      receipt.files.push(source);
      const { state, lines } = await readDiagnosticLog(path.join(root, 'user-data/logs', name));
      source.state = state;
      for (const line of lines) {
        if (line.length > 16_384) continue;
        try {
          const row = JSON.parse(line);
          const stage = projectHostStage(row);
          if (stage) {
            receipt.hostStages.push(stage);
            if (receipt.hostStages.length > 64) {
              receipt.hostStages.shift(); receipt.hostStagesTruncated = true;
            }
          }
          if (row?.namespace !== 'RuntimeProvider:Management' || row.level !== 'diagnostic' ||
              typeof row.message !== 'string' || !row.message.startsWith('Management outcome ')) continue;
          const value = JSON.parse(row.message.slice('Management outcome '.length));
          if (!value || Array.isArray(value) ||
              Object.keys(value).sort().join(',') !== 'code,operation,reason,stage' ||
              !['catalog', 'management'].includes(value.operation) || value.stage !== 'outcome' ||
              !codes.has(value.code) || !reasons.has(value.reason)) continue;
          receipt.outcomes.push({ operation: value.operation, stage: 'outcome', code: value.code, reason: value.reason });
          if (receipt.outcomes.length > 64) { receipt.outcomes.shift(); receipt.truncated = true; }
        } catch { /* Malformed or unrelated records provide no evidence. */ }
      }
    }
  } catch { /* Missing diagnostics cannot affect the original result. */ }
  const serialized = JSON.stringify(receipt);
  try {
    await writeFile(path.join(root, 'real-runtime-management.json'), serialized + '\n');
    await appendFile(path.join(root, 'verify-real-connected.txt'), '\nE2E_RUNTIME_MANAGEMENT=' + serialized + '\n');
  } catch { /* Preserve the original verification and cleanup outcomes. */ }
  return receipt;
}
