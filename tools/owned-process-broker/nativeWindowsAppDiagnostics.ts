/** TEST-only projection of the original packaged Main's durable Host diagnostics. */
import { Buffer } from 'node:buffer';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

import { decodeClaudeCloseDiagnostics } from '../../src/features/agent-backend/main/infrastructure/decodeClaudeCloseDiagnostics';

import type { RuntimeOpenDiagnostic } from '../../src/features/agent-backend/main/infrastructure/decodeClaudeCloseDiagnostics';
import type { HostPreparationTiming } from '../../src/features/agent-backend/main/infrastructure/decodeHostPreparationTiming';
import type { WindowsLaunchRefusalDiagnostic, WindowsPreallocationTimingDiagnostic } from '../../src/features/agent-backend/main/infrastructure/decodeWindowsLaunchRefusal';

type Source = 'rotated' | 'current';
type ClosedObservation =
  | { kind: 'runtime-open'; value: Pick<RuntimeOpenDiagnostic, 'source' | 'phase' | 'category' | 'observedAtMs'> }
  | { kind: 'preparation'; value: HostPreparationTiming }
  | { kind: 'windows-launch'; value: WindowsLaunchRefusalDiagnostic | WindowsPreallocationTimingDiagnostic };
interface FileObservation {
  source: Source;
  status: 'observed' | 'missing' | 'unavailable' | 'limit' | 'deadline';
  bytes: number;
  rows: number;
}
export interface NativeWindowsAppDiagnostics {
  status: 'observed' | 'incomplete' | 'unavailable';
  files: FileObservation[];
  records: (ClosedObservation & { source: Source; loggedAtMs: number })[];
  overflow: number;
  truncated: boolean;
}
const maximumFileBytes = 2 * 1024 * 1024;
const maximumRows = 4096;
const maximumRecords = 128;
const limit = new Error('Diagnostic input limit');
const unavailable = new Error('Diagnostic input unavailable');
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function readOriginalLog(path: string, check: () => void): Buffer {
  check();
  const before = lstatSync(path);
  if (!before.isFile() || before.isSymbolicLink() || realpathSync.native(path) !== path)
    throw unavailable;
  if (before.size > maximumFileBytes) throw limit;
  check();
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const original = fstatSync(fd);
    if (!original.isFile() || original.dev !== before.dev || original.ino !== before.ino ||
        original.size !== before.size) throw unavailable;
    const bytes = Buffer.alloc(original.size);
    let offset = 0;
    while (offset < bytes.length) {
      check();
      const count = readSync(fd, bytes, offset, Math.min(65536, bytes.length - offset), offset);
      if (count <= 0) throw unavailable;
      offset += count;
    }
    check();
    const after = fstatSync(fd);
    if (after.dev !== original.dev || after.ino !== original.ino || after.size !== original.size)
      throw unavailable;
    return bytes;
  } finally {
    closeSync(fd);
  }
}

function projectLine(line: string, retain: (row: ClosedObservation, loggedAtMs: number) => void): void {
  const row: unknown = JSON.parse(line);
  if (!object(row) || row.v !== 1 || row.level !== 'diagnostic' || row.process !== 'main' ||
      typeof row.t !== 'string' || typeof row.message !== 'string') return;
  const loggedAtMs = Date.parse(row.t);
  if (!Number.isSafeInteger(loggedAtMs) || loggedAtMs < 0) return;
  const message = row.message;
  const selected = ([
    ['Host:RuntimeOpen', 'Runtime open refusal ', 'legacy-agent-host: runtime-open '],
    ['Host:Preparation', 'Host preparation timing ', 'legacy-agent-host: preparation-timing '],
    ['Host:WindowsLaunch', 'Windows launch refusal ', 'legacy-agent-host: windows-launch-refusal '],
    ['Host:WindowsLaunch', 'Windows preallocation timing ', 'legacy-agent-host: windows-preallocation '],
  ] as const).find(([namespace, prefix]) => row.namespace === namespace && message.startsWith(prefix));
  if (!selected) return;
  const value: unknown = JSON.parse(message.slice(selected[1].length));
  if (!object(value)) return;
  if (row.namespace !== 'Host:WindowsLaunch') {
    if (!Number.isSafeInteger(value.hostPid) || Number(value.hostPid) <= 1) return;
    delete value.hostPid;
  }
  // Reuse the same exact-field decoders as Main. No raw message, path, PID or hash is retained.
  const decode = decodeClaudeCloseDiagnostics(
    () => { /* Other diagnostic families are excluded. */ }, undefined, undefined, undefined,
    observation => { retain({ kind: 'runtime-open', value: {
      source: observation.source, phase: observation.phase, category: observation.category,
      observedAtMs: observation.observedAtMs,
    } }, loggedAtMs); },
    undefined, undefined,
    observation => { retain({ kind: 'preparation', value: observation }, loggedAtMs); },
    observation => { retain({ kind: 'windows-launch', value: observation }, loggedAtMs); },
  );
  decode(Buffer.from(selected[2] + JSON.stringify(value) + '\n'));
}

function projectBytes(bytes: Buffer, file: FileObservation, result: NativeWindowsAppDiagnostics,
  check: () => void): void {
  file.bytes = bytes.length;
  const lines = bytes.toString('utf8').split('\n');
  if (lines.pop() !== '') result.truncated = true;
  if (lines.length > maximumRows) result.truncated = true;
  for (const line of lines.slice(-maximumRows)) {
    check();
    file.rows++;
    if (Buffer.byteLength(line) > 16384) { result.truncated = true; continue; }
    try {
      projectLine(line, (row, loggedAtMs) => {
        if (result.records.length === maximumRecords) {
          result.records.shift(); result.overflow++; result.truncated = true;
        }
        result.records.push({ ...row, source: file.source, loggedAtMs });
      });
    } catch { /* A partial or unrelated log row is not a Host observation. */ }
  }
}
function fileFailure(error: unknown, expired: boolean): FileObservation['status'] {
  if (expired) return 'deadline';
  if (error === limit) return 'limit';
  if (object(error) && error.code === 'ENOENT') return 'missing';
  return 'unavailable';
}

/** Read only after original cleanup, within its remaining deadline; all failures stay diagnostic. */
export function collectNativeWindowsAppDiagnostics(
  userData: string,
  deadlineMs: number,
  now: () => number = () => performance.now()
): NativeWindowsAppDiagnostics {
  const result: NativeWindowsAppDiagnostics = {
    status: 'unavailable', files: [], records: [], overflow: 0, truncated: false,
  };
  let expired = false;
  try {
    const start = now(), deadline = Math.min(deadlineMs, start + 1000);
    if (!Number.isFinite(start) || !Number.isFinite(deadline)) return result;
    const check = () => {
      const current = now();
      if (!Number.isFinite(current) || current < start) throw unavailable;
      if (current >= deadline) { expired = true; throw unavailable; }
    };
    check();
    const directory = join(userData, 'logs');
    if (realpathSync.native(userData) !== userData || realpathSync.native(directory) !== directory)
      return result;
    const sources: [Source, string][] = [
      ['rotated', 'app-errors.1.ndjson'], ['current', 'app-errors.ndjson'],
    ];
    for (const [source, name] of sources) {
      const file: FileObservation = { source, status: 'unavailable', bytes: 0, rows: 0 };
      result.files.push(file);
      try {
        const bytes = readOriginalLog(join(directory, name), check);
        projectBytes(bytes, file, result, check);
        file.status = 'observed';
      } catch (error) {
        file.status = fileFailure(error, expired);
        if (file.status !== 'missing') result.truncated = true;
      }
      if (expired) break;
    }
    if (result.truncated) result.status = 'incomplete';
    else if (result.files.some(file => file.status === 'observed')) result.status = 'observed';
  } catch { result.status = 'unavailable'; }
  return result;
}
