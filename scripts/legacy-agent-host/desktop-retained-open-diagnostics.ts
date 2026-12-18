import { Buffer } from 'node:buffer';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { TextDecoder } from 'node:util';
import { LEGACY_EMPTY_WORK_SYNC_FAILURE_STAGES } from '../../src/features/agent-backend/main/infrastructure/stopped-import/legacyStoppedSourceDiagnosticContract.ts';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_LINE_BYTES = 64 * 1024;
const MAX_RECORDS = 8192;
const UNKNOWN_REASONS = [
  'not-correlated', 'missing-log', 'unreadable-log', 'unsafe-log', 'changed-log',
  'invalid-log', 'log-limit', 'record-absent', 'foreign-record', 'duplicate-record',
] as const;
type UnknownReason = (typeof UNKNOWN_REASONS)[number];

interface UnknownProjection {
  readonly status: 'diagnostic-unknown';
  readonly reason: UnknownReason;
}
interface LogInput { main: string; rotated?: string }
type ParsedLogRecord = Record<string, unknown> & { t: string; message: string };
interface FileIdentity {
  dev: bigint; ino: bigint; mode: bigint; nlink: bigint; uid: bigint; size: bigint;
  mtimeNs: bigint; ctimeNs: bigint;
  isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean;
}
interface OpenLog {
  stat(): Promise<FileIdentity>;
  read(buffer: Buffer): Promise<number>;
  close(): Promise<void>;
}
/** Finite filesystem seams only; these ports cannot reach an app, runtime or transport. */
export interface HistoryImportDiagnosticFiles {
  owner(): number | undefined;
  canonical(path: string): Promise<string>;
  named(path: string): Promise<FileIdentity>;
  open(path: string): Promise<OpenLog>;
}
const files: HistoryImportDiagnosticFiles = {
  owner: () => process.getuid?.(),
  canonical: realpath,
  named: path => lstat(path, { bigint: true }),
  async open(path) {
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    return {
      stat: () => handle.stat({ bigint: true }),
      read: async buffer => (await handle.read(buffer, 0, buffer.length, 0)).bytesRead,
      close: () => handle.close(),
    };
  },
};

const own = (value: unknown, key: string): unknown => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor && 'value' in descriptor ? descriptor.value : undefined;
};
const oneOf = <T extends readonly string[]>(value: unknown, values: T): value is T[number] =>
  typeof value === 'string' && values.includes(value);
const unknown = (reason: UnknownReason): UnknownProjection =>
  Object.freeze({ status: 'diagnostic-unknown', reason });
class LogRefusal extends Error {
  readonly reason: UnknownReason;
  constructor(reason: UnknownReason) { super(reason); this.reason = reason; }
}
const refuse: (reason: UnknownReason) => never = (reason) => { throw new LogRefusal(reason); };
const rejection = (error: unknown): UnknownProjection =>
  unknown(error instanceof LogRefusal ? error.reason : 'unreadable-log');
const same = (a: FileIdentity, b: FileIdentity) =>
  a.dev === b.dev && a.ino === b.ino && a.mode === b.mode && a.nlink === b.nlink &&
  a.uid === b.uid && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
const missing = (error: unknown) => own(error, 'code') === 'ENOENT';

function parse(value: string): unknown {
  try { return JSON.parse(value); } catch { return refuse('invalid-log'); }
}

function exactObject(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== keys.length ||
      keys.some(key => !Object.prototype.hasOwnProperty.call(value, key))) refuse('invalid-log');
  return value as Record<string, unknown>;
}

function* logRecords(input: LogInput): Generator<ParsedLogRecord> {
  const main = own(input, 'main'), rotated = own(input, 'rotated');
  if (typeof main !== 'string' || (rotated !== undefined && typeof rotated !== 'string')) refuse('invalid-log');
  const texts = rotated === undefined ? [main] : [rotated, main];
  let records = 0;
  for (const text of texts) {
    if (Buffer.byteLength(text) > MAX_FILE_BYTES) refuse('log-limit');
    if (text.length > 0 && !text.endsWith('\n')) refuse('invalid-log');
    const lines = text.length === 0 ? [] : text.slice(0, -1).split('\n');
    records += lines.length;
    if (records > MAX_RECORDS) refuse('log-limit');
    for (const line of lines) {
      if (!line || Buffer.byteLength(line) > MAX_LINE_BYTES) refuse('invalid-log');
      const record = exactObject(parse(line), [
        'v', 't', 'level', 'process', 'namespace', 'appVersion', 'platform', 'message',
      ]);
      if (JSON.stringify(record) !== line || record.v !== 1 ||
          typeof record.t !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(record.t) ||
          !Number.isFinite(Date.parse(record.t)) ||
          !oneOf(record.level, ['diagnostic', 'warn', 'error']) ||
          !oneOf(record.process, ['main', 'renderer']) ||
          typeof record.namespace !== 'string' || typeof record.appVersion !== 'string' ||
          !oneOf(record.platform, ['linux', 'darwin', 'win32', 'aix', 'freebsd', 'openbsd', 'sunos', 'android']) ||
          typeof record.message !== 'string') refuse('invalid-log');
      yield record as ParsedLogRecord;
    }
  }
}

/** Fixed app-log files only; the original POSIX ownership and descriptor checks are shared unchanged. */
async function readOriginalLogFiles(rootPath: string, io: HistoryImportDiagnosticFiles): Promise<LogInput> {
  const profile = 'user-data';
  const uid = io.owner();
  if (!Number.isSafeInteger(uid) || Number(uid) < 0) refuse('unsafe-log');
  const directories = [rootPath, join(rootPath, profile), join(rootPath, profile, 'logs')];
  const parents: FileIdentity[] = [];
  for (const path of directories) {
    const value = await io.named(path);
    if (!value.isDirectory() || value.isSymbolicLink() || value.uid !== BigInt(uid!) ||
        await io.canonical(path) !== path) refuse('unsafe-log');
    parents.push(value);
  }
  const root = parents[0]!;
  if ((root.mode & 0o077n) !== 0n) refuse('unsafe-log');
  const loaded: { path: string; identity: FileIdentity | undefined; text: string | undefined }[] = [];
  for (const name of ['app-errors.1.ndjson', 'app-errors.ndjson']) {
    const path = join(directories[2]!, name);
    let named: FileIdentity;
    try { named = await io.named(path); }
    catch (error) {
      if (missing(error) && name === 'app-errors.1.ndjson') {
        loaded.push({ path, identity: undefined, text: undefined }); continue;
      }
      if (missing(error)) refuse('missing-log');
      throw error;
    }
    if (!named.isFile() || named.isSymbolicLink() || named.nlink !== 1n ||
        named.uid !== BigInt(uid!) || await io.canonical(path) !== path) refuse('unsafe-log');
    if (named.size < 0n || named.size > BigInt(MAX_FILE_BYTES)) refuse('log-limit');
    const handle = await io.open(path);
    let text: string;
    try {
      if (!same(named, await handle.stat())) refuse('changed-log');
      const buffer = Buffer.alloc(Number(named.size) + 1);
      const bytes = await handle.read(buffer);
      if (bytes !== Number(named.size) || !same(named, await handle.stat()) ||
          !same(named, await io.named(path))) refuse('changed-log');
      text = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, bytes));
    } finally { await handle.close(); }
    loaded.push({ path, identity: named, text });
  }
  // Include the interval between both reads; rotation/replacement never selects a last record.
  for (let index = 0; index < directories.length; index++)
    if (!same(parents[index]!, await io.named(directories[index]!))) refuse('changed-log');
  for (const item of loaded) {
    let now: FileIdentity | undefined;
    try { now = await io.named(item.path); } catch (error) { if (!missing(error)) throw error; }
    if (item.identity ? !now || !same(item.identity, now) : now !== undefined) refuse('changed-log');
  }
  return { main: loaded[1]!.text!, rotated: loaded[0]!.text };
}

export interface HistoryImportDiagnosticWindow {
  readonly startedAtMs: number;
  readonly failedAtMs: number;
  readonly platform: NodeJS.Platform;
}
interface HistoryNativeCustodyFacts {
  readonly launchAbsent: boolean;
  readonly nativeIdentityEmpty: boolean;
  readonly originalReleasePresent: boolean;
  readonly firstBlockingArtifact: 'not-read' | 'work-sync' | 'other-native';
  readonly emptyWorkSyncStage?: (typeof LEGACY_EMPTY_WORK_SYNC_FAILURE_STAGES)[number];
}
interface HistoryNativeCustodyProjection {
  readonly status: 'observed';
  readonly phase: 'prepare';
  readonly category: 'native-custody-unverified';
  readonly outcome: 'not-dispatched';
  readonly prepareBoundary?: (typeof importPrepareBoundaries)[number];
  readonly nativeCustody: HistoryNativeCustodyFacts;
}
interface HistoryDeliveryProjection {
  readonly status: 'observed';
  readonly phase: 'prepare';
  readonly category: 'delivery-unknown';
  readonly outcome: 'not-dispatched';
  readonly prepareBoundary?: (typeof importPrepareBoundaries)[number];
  readonly sourceBoundary: 'notification-facts' | 'delivery-outbox';
}
type HistoryObservedProjection = HistoryNativeCustodyProjection | HistoryDeliveryProjection;
type HistoryImportDiagnosticProjection = HistoryObservedProjection | UnknownProjection;
const importPrepareBoundaries = ['capture-inputs', 'initial-source-guard', 'initial-target-guard',
  'source-construction', 'source-fence-before-callback', 'source-describe', 'snapshot-export',
  'final-source-guard', 'final-target-guard', 'snapshot-staging'] as const;

function historyWindow(value: HistoryImportDiagnosticWindow | undefined): HistoryImportDiagnosticWindow | undefined {
  const startedAtMs = own(value, 'startedAtMs'), failedAtMs = own(value, 'failedAtMs'), platform = own(value, 'platform');
  if (typeof startedAtMs !== 'number' || !Number.isSafeInteger(startedAtMs) || startedAtMs < 0 ||
      typeof failedAtMs !== 'number' || !Number.isSafeInteger(failedAtMs) || failedAtMs < startedAtMs ||
      !oneOf(platform, ['linux', 'darwin', 'win32'] as const)) return;
  return { startedAtMs, failedAtMs, platform };
}

function projectHistoryPayload(parsed: unknown, message: string): HistoryObservedProjection {
  const boundary = own(parsed, 'prepareBoundary');
  const delivery = own(parsed, 'category') === 'delivery-unknown';
  const payload = exactObject(parsed, ['source', 'phase', 'category', 'outcome',
    ...(boundary === undefined ? [] : ['prepareBoundary']), delivery ? 'sourceBoundary' : 'nativeCustody']);
  if (JSON.stringify(payload) !== message ||
      payload.category !== (delivery ? 'delivery-unknown' : 'native-custody-unverified') ||
      payload.outcome !== 'not-dispatched' || boundary !== undefined && !oneOf(boundary, importPrepareBoundaries))
    refuse('invalid-log');
  if (delivery) {
    const sourceBoundary = payload.sourceBoundary;
    if (!oneOf(sourceBoundary, ['notification-facts', 'delivery-outbox'] as const)) refuse('invalid-log');
    return Object.freeze({ status: 'observed', phase: 'prepare', category: 'delivery-unknown',
      outcome: 'not-dispatched', ...(boundary === undefined ? {} : { prepareBoundary: boundary }),
      sourceBoundary });
  }
  const emptyWorkSyncStage = own(payload.nativeCustody, 'emptyWorkSyncStage');
  const facts = exactObject(payload.nativeCustody,
    ['launchAbsent', 'nativeIdentityEmpty', 'originalReleasePresent', 'firstBlockingArtifact',
      ...(emptyWorkSyncStage === undefined ? [] : ['emptyWorkSyncStage'])]);
  const { launchAbsent, nativeIdentityEmpty, originalReleasePresent, firstBlockingArtifact } = facts;
  if (typeof launchAbsent !== 'boolean' || typeof nativeIdentityEmpty !== 'boolean' ||
      typeof originalReleasePresent !== 'boolean' ||
      !oneOf(firstBlockingArtifact, ['not-read', 'work-sync', 'other-native'] as const) ||
      emptyWorkSyncStage !== undefined && (firstBlockingArtifact !== 'work-sync' ||
        !oneOf(emptyWorkSyncStage, LEGACY_EMPTY_WORK_SYNC_FAILURE_STAGES))) refuse('invalid-log');
  return Object.freeze({ status: 'observed', phase: 'prepare', category: 'native-custody-unverified',
    outcome: 'not-dispatched', ...(boundary === undefined ? {} : { prepareBoundary: boundary }),
    nativeCustody: Object.freeze({ launchAbsent, nativeIdentityEmpty, originalReleasePresent, firstBlockingArtifact,
      ...(emptyWorkSyncStage === undefined ? {} : { emptyWorkSyncStage }) }) });
}

function projectHistory(input: LogInput, window: HistoryImportDiagnosticWindow): HistoryImportDiagnosticProjection {
  let selected: HistoryObservedProjection | undefined;
  for (const record of logRecords(input)) {
    if (record.namespace !== 'StoppedTeamImport') continue;
    const at = Date.parse(record.t);
    if (new Date(at).toISOString() !== record.t) refuse('invalid-log');
    if (at < window.startedAtMs || at > window.failedAtMs) continue;
    if (record.level !== 'diagnostic' || record.process !== 'main' || record.platform !== window.platform)
      refuse('foreign-record');
    const prefix = 'Stopped Team import refusal ';
    if (!record.message.startsWith(prefix)) refuse('invalid-log');
    const message = record.message.slice(prefix.length), parsed = parse(message);
    if (own(parsed, 'source') !== 'application' || own(parsed, 'phase') !== 'prepare') continue;
    if (selected) refuse('duplicate-record');
    selected = projectHistoryPayload(parsed, message);
  }
  return selected ?? unknown('record-absent');
}

/** Fixed original stderr snapshot only; receipt/producer time is not Main PID or import-intent binding. */
export function projectHistoryImportOutput(input: { text: string; overflow: boolean },
  window: HistoryImportDiagnosticWindow | undefined): HistoryImportDiagnosticProjection {
  try {
    const captured = historyWindow(window);
    if (!captured) return unknown('not-correlated');
    const text = own(input, 'text'), overflow = own(input, 'overflow');
    if (typeof text !== 'string' || typeof overflow !== 'boolean') refuse('invalid-log');
    if (overflow || Buffer.byteLength(text) > MAX_FILE_BYTES) refuse('log-limit');
    const output = text, prefix = 'TEST_STOPPED_IMPORT_NATIVE_CUSTODY ';
    let start = 0, records = 0, selected: HistoryObservedProjection | undefined;
    while (start < output.length) {
      const end = output.indexOf('\n', start), line = output.slice(start, end < 0 ? undefined : end);
      start = end < 0 ? output.length : end + 1;
      if (!line.startsWith(prefix)) continue;
      if (end < 0) refuse('invalid-log');
      if (line.length > prefix.length + 1024 || ++records > 33) refuse('log-limit');
      const message = line.slice(prefix.length), parsed = parse(message), truncated = own(parsed, 'truncated');
      const envelope = exactObject(parsed, ['schemaVersion', 'atMs',
        ...(truncated === undefined ? ['observation'] : ['truncated'])]);
      if (JSON.stringify(envelope) !== message || envelope.schemaVersion !== 1 ||
          typeof envelope.atMs !== 'number' || !Number.isSafeInteger(envelope.atMs) || envelope.atMs < 0 ||
          truncated !== undefined && truncated !== true) refuse('invalid-log');
      if (Number(envelope.atMs) < captured.startedAtMs || Number(envelope.atMs) > captured.failedAtMs) continue;
      if (truncated) refuse('log-limit');
      if (own(envelope.observation, 'source') !== 'application' || own(envelope.observation, 'phase') !== 'prepare')
        refuse('foreign-record');
      if (selected) refuse('duplicate-record');
      selected = projectHistoryPayload(envelope.observation, JSON.stringify(envelope.observation));
    }
    return selected ?? unknown('record-absent');
  } catch (error) { return rejection(error); }
}

/** Original profile/time-window evidence only; no Main PID or import-intent correlation is available. */
export function projectHistoryImportDiagnostics(input: LogInput,
  window: HistoryImportDiagnosticWindow | undefined): HistoryImportDiagnosticProjection {
  try {
    const captured = historyWindow(window);
    if (!captured) return unknown('not-correlated');
    if (captured.platform === 'win32') return unknown('unsafe-log');
    return projectHistory(input, captured);
  } catch (error) { return rejection(error); }
}

/** Failure-only read of the original History profile; never follow a later app or retry a log read. */
export async function readHistoryImportDiagnostic(input: {
  root: string | undefined; window: HistoryImportDiagnosticWindow | undefined;
}, io: HistoryImportDiagnosticFiles = files): Promise<HistoryImportDiagnosticProjection> {
  try {
    const captured = historyWindow(input.window);
    if (!captured || typeof input.root !== 'string' || !isAbsolute(input.root)) return unknown('not-correlated');
    if (captured.platform === 'win32') return unknown('unsafe-log');
    return projectHistory(await readOriginalLogFiles(input.root, io), captured);
  } catch (error) { return rejection(error); }
}
