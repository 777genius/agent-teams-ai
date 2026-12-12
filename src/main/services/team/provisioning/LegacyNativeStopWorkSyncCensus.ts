import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

import { readImportBytes } from '@agent-teams/legacy-agent-host/stopped-team-import';
import { decodeMemberWorkSyncStoredStatus } from '@agent-teams/legacy-agent-host/work-sync/storage/decodeMemberWorkSyncStoredStatus';
import {
  parseMemberWorkSyncTokenSecret,
  tokenSecretMatchesIdentity,
} from '@agent-teams/legacy-agent-host/work-sync/storage/memberWorkSyncTokenSecret';

import type { LegacyBackupIdentityMarker, LegacyNativeTarget } from './LegacyNativeStopCensus';
import type { Stats } from 'node:fs';

const MAX_BYTES = 1024 * 1024;
const MAX_ENTRIES = 1024;
const ROOT = '.member-work-sync';
const snapshotFields = [
  'statuses',
  'reportIntents',
  'outboxItems',
  'metricEvents',
  'filesToArchive',
];
type Row = Record<string, unknown>;
const refuse = (): never => {
  throw new Error('Unqualified native WorkSync inventory');
};
const parse = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return refuse();
  }
};
const record = (value: unknown): Row => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return refuse();
  return value as Row;
};
function closed(value: unknown, required: string[], optional: string[] = []): Row {
  const row = record(value),
    keys = new Set([...required, ...optional]);
  if (
    required.some((key) => !Object.hasOwn(row, key)) ||
    Object.keys(row).some((key) => !keys.has(key))
  )
    refuse();
  return row;
}
const array = (value: unknown): unknown[] => {
  if (!Array.isArray(value) || value.length > MAX_ENTRIES) return refuse();
  return value;
};
const text = (value: unknown): value is string =>
  typeof value === 'string' && !value.includes('\0');
const id = (value: unknown): value is string =>
  text(value) && value.length > 0 && value.trim() === value;
const timestamp = (value: unknown): boolean =>
  text(value) &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) &&
  Number.isFinite(Date.parse(value));
const count = (value: unknown): boolean =>
  Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= MAX_ENTRIES;
const strings = (value: unknown): void => {
  if (!array(value).every(text)) refuse();
};
const optional = (row: Row, key: string, check: (value: unknown) => boolean): void => {
  if (Object.hasOwn(row, key) && !check(row[key])) refuse();
};
const identity = (row: Row, target: LegacyNativeTarget): void => {
  if (row.teamName !== target.teamName || row.memberName !== target.leadName) refuse();
};

function status(value: unknown, target: LegacyNativeTarget, incarnation: string): void {
  const row = closed(
    value,
    ['teamName', 'memberName', 'state', 'agenda', 'statusRevision', 'evaluatedAt', 'diagnostics'],
    ['providerId', 'reportToken', 'reportTokenExpiresAt', 'shadow']
  );
  identity(row, target);
  // Empty caught-up history can remain after a drained Stop without another reconcile.
  // Reports, runtime admissions and recovery/receipt fields still need separate terminal proofs.
  if (
    (row.state !== 'inactive' && row.state !== 'caught_up') ||
    (row.providerId !== undefined && row.providerId !== 'anthropic')
  )
    refuse();
  const revision = closed(row.statusRevision, ['incarnation', 'lineageId', 'sequence', 'nonce']);
  if (revision.incarnation !== incarnation) refuse();
  const agenda = closed(
    row.agenda,
    ['teamName', 'memberName', 'generatedAt', 'fingerprint', 'items', 'diagnostics'],
    ['sourceRevision']
  );
  identity(agenda, target);
  strings(row.diagnostics);
  strings(agenda.diagnostics);
  if (
    row.state === 'caught_up' &&
    (array(agenda.items).length !== 0 ||
      row.shadow === undefined ||
      !array(row.diagnostics).includes('agenda_empty'))
  )
    refuse();
  for (const raw of array(agenda.items)) {
    const item = closed(
      raw,
      ['taskId', 'subject', 'kind', 'assignee', 'priority', 'reason', 'evidence'],
      ['displayId']
    );
    if (item.assignee !== target.leadName) refuse();
    const evidence = closed(
      item.evidence,
      ['status'],
      [
        'owner',
        'reviewer',
        'reviewState',
        'reviewCycleId',
        'reviewRequestEventId',
        'reviewRequestedAt',
        'reviewStartedEventId',
        'reviewStartedAt',
        'reviewStartedBy',
        'reviewObligation',
        'canBypassPhase2',
        'reviewDiagnostics',
        'needsClarification',
        'blockerTaskIds',
        'blockedByTaskIds',
        'historyEventIds',
      ]
    );
    for (const key of [
      'reviewDiagnostics',
      'blockerTaskIds',
      'blockedByTaskIds',
      'historyEventIds',
    ])
      if (evidence[key] !== undefined) strings(evidence[key]);
  }
  if (row.shadow !== undefined) {
    const shadow = closed(
      row.shadow,
      ['reconciledBy', 'wouldNudge', 'fingerprintChanged'],
      ['previousFingerprint', 'triggerReasons']
    );
    if (shadow.wouldNudge !== false) refuse();
    if (shadow.triggerReasons !== undefined) strings(shadow.triggerReasons);
  }
  // Reuse the original domain validators after closing every admitted object.
  decodeMemberWorkSyncStoredStatus(row, {
    teamName: target.teamName,
    memberName: target.leadName,
    incarnation,
  });
}

function metric(value: unknown, target: LegacyNativeTarget, emptyOnly: boolean): void {
  const row = closed(
    value,
    [
      'id',
      'teamName',
      'memberName',
      'kind',
      'state',
      'agendaFingerprint',
      'recordedAt',
      'actionableCount',
    ],
    ['providerId', 'previousFingerprint', 'triggerReasons']
  );
  identity(row, target);
  if (
    !id(row.id) ||
    !text(row.kind) ||
    !['status_evaluated', 'fingerprint_changed'].includes(row.kind) ||
    (row.state !== 'inactive' && !(row.state === 'caught_up' && row.actionableCount === 0)) ||
    (emptyOnly && row.actionableCount !== 0) ||
    !id(row.agendaFingerprint) ||
    !timestamp(row.recordedAt) ||
    !count(row.actionableCount)
  )
    refuse();
  optional(row, 'providerId', (value) => value === 'anthropic');
  optional(row, 'previousFingerprint', text);
  if (row.triggerReasons !== undefined) strings(row.triggerReasons);
}

function replica(value: unknown, target: LegacyNativeTarget, incarnation: string): boolean {
  const envelope = closed(value, [
    'schemaVersion',
    'state',
    'updatedAt',
    'incarnation',
    'snapshot',
  ]);
  if (
    envelope.schemaVersion !== 1 ||
    envelope.state !== 'clean' ||
    envelope.incarnation !== incarnation ||
    !timestamp(envelope.updatedAt)
  )
    refuse();
  const snapshot = closed(envelope.snapshot, snapshotFields);
  if (
    array(snapshot.reportIntents).length ||
    array(snapshot.outboxItems).length ||
    array(snapshot.filesToArchive).length
  )
    refuse();
  const statuses = array(snapshot.statuses);
  if (statuses.length !== 1) refuse();
  status(statuses[0], target, incarnation);
  const emptyOnly = record(statuses[0]).state === 'caught_up';
  const seen = new Set<string>();
  for (const raw of array(snapshot.metricEvents)) {
    metric(raw, target, emptyOnly);
    const key = record(raw).id as string;
    if (seen.has(key)) refuse();
    seen.add(key);
  }
  return emptyOnly;
}

/** The unprepared SQLite read path may publish this product-only empty snapshot. */
function emptyReplica(value: unknown): void {
  const envelope = closed(value, ['schemaVersion', 'state', 'updatedAt', 'snapshot']);
  if (envelope.schemaVersion !== 1 || envelope.state !== 'clean' || !timestamp(envelope.updatedAt))
    refuse();
  const snapshot = closed(envelope.snapshot, snapshotFields);
  if (snapshotFields.some((key) => array(snapshot[key]).length !== 0)) refuse();
}

const auditSources = new Map([
  ['queue_enqueued', 'event_queue'],
  ['queue_coalesced', 'event_queue'],
  ['queue_reconciled', 'event_queue'],
  ['reconcile_started', 'reconciler'],
  ['agenda_loaded', 'reconciler'],
  ['team_inactive', 'reconciler'],
  ['decision_made', 'reconciler'],
]);
function audit(raw: string, target: LegacyNativeTarget, emptyOnly: boolean): void {
  if (raw && !raw.endsWith('\n')) refuse();
  const lines = raw ? raw.slice(0, -1).split('\n') : [];
  if (lines.length > MAX_ENTRIES) refuse();
  for (const line of lines) {
    const row = closed(
      parse(line),
      ['schemaVersion', 'timestamp', 'teamName', 'memberName', 'event', 'source'],
      [
        'agendaFingerprint',
        'state',
        'actionableCount',
        'reason',
        'triggerReasons',
        'providerId',
        'taskRefs',
        'diagnostics',
      ]
    );
    identity(row, target);
    if (
      row.schemaVersion !== 1 ||
      !timestamp(row.timestamp) ||
      !text(row.event) ||
      auditSources.get(row.event) !== row.source
    )
      refuse();
    if (row.event === 'decision_made') {
      closed(
        row,
        [
          'schemaVersion',
          'timestamp',
          'teamName',
          'memberName',
          'event',
          'source',
          'state',
          'agendaFingerprint',
          'actionableCount',
          'diagnostics',
        ],
        ['providerId', 'taskRefs']
      );
      if (
        row.state !== 'caught_up' ||
        row.actionableCount !== 0 ||
        !id(row.agendaFingerprint) ||
        !array(row.diagnostics).includes('agenda_empty') ||
        (row.taskRefs !== undefined && array(row.taskRefs).length !== 0)
      )
        refuse();
    } else optional(row, 'state', (value) => value === 'inactive');
    optional(row, 'providerId', (value) => value === 'anthropic');
    optional(row, 'actionableCount', (value) => count(value) && (!emptyOnly || value === 0));
    for (const key of ['agendaFingerprint', 'reason'])
      optional(row, key, (value) => id(value) && value.length <= 243);
    for (const key of ['triggerReasons', 'diagnostics'])
      if (row[key] !== undefined) {
        const values = array(row[key]);
        if (values.length > 20 || !values.every((value) => text(value) && value.length <= 243))
          refuse();
      }
    if (row.taskRefs !== undefined) {
      const refs = array(row.taskRefs);
      if (refs.length > 20) refuse();
      for (const rawRef of refs) {
        const ref = closed(rawRef, ['taskId'], ['displayId', 'teamName']);
        if (!id(ref.taskId) || ref.taskId.length > 243) refuse();
        optional(ref, 'displayId', (value) => text(value) && value.length <= 243);
        optional(ref, 'teamName', (value) => value === target.teamName);
      }
    }
  }
}

function same(left: Stats, right: Stats): boolean {
  return [
    'dev',
    'ino',
    'mode',
    'nlink',
    'uid',
    'gid',
    'size',
    'mtimeMs',
    'ctimeMs',
    'birthtimeMs',
  ].every((key) => left[key as keyof Stats] === right[key as keyof Stats]);
}
function directoryIdentity(value: Stats) {
  if (
    !Number.isSafeInteger(value.dev) ||
    !Number.isSafeInteger(value.ino) ||
    !Number.isFinite(value.birthtimeMs)
  )
    refuse();
  return { dev: value.dev, ino: value.ino, birthtimeMs: value.birthtimeMs };
}

export type LegacyEmptyWorkSyncFailureStage =
  | 'team-path'
  | 'work-sync-root'
  | 'work-sync-root-stat'
  | 'work-sync-root-identity'
  | 'work-sync-root-entries'
  | 'work-sync-root-shape'
  | 'work-sync-root-lstat'
  | 'work-sync-root-directory'
  | 'work-sync-root-symlink'
  | 'work-sync-root-canonical'
  | 'work-sync-root-readdir'
  | 'work-sync-root-entry-limit'
  | 'work-sync-root-count'
  | 'work-sync-root-empty'
  | 'work-sync-root-excess'
  | 'work-sync-root-name'
  | 'team-root'
  | 'member-tree'
  | 'replica-read'
  | 'replica-record'
  | 'directory-recheck'
  | 'file-recheck'
  | 'census-identity';
const emptyWorkSyncFailures = new WeakMap<object, LegacyEmptyWorkSyncFailureStage | undefined>();

/** Private observation only; absent or reused errors do not identify a failed stage. */
export function readLegacyEmptyWorkSyncFailureStage(
  error: unknown
): LegacyEmptyWorkSyncFailureStage | undefined {
  return error && typeof error === 'object' ? emptyWorkSyncFailures.get(error) : undefined;
}

/** A cold SQLite read owns no native obligation; retain its exact empty physical cut. */
export function readLegacyEmptyWorkSyncCensus(teamDir: string): unknown {
  let stage: LegacyEmptyWorkSyncFailureStage = 'team-path';
  try {
    if (realpathSync(teamDir) !== teamDir) return refuse();
    const directories = new Map<string, { stat: Stats; names: string[] }>();
    const files = new Map<string, Stats>();
    let entries = 0;
    const directory = (relative: string): string[] => {
      const root = stage === 'work-sync-root';
      const path = join(teamDir, relative);
      if (root) stage = 'work-sync-root-lstat';
      const stat = lstatSync(path);
      if (root) stage = 'work-sync-root-directory';
      if (!stat.isDirectory()) refuse();
      if (root) stage = 'work-sync-root-symlink';
      if (stat.isSymbolicLink()) refuse();
      if (root) stage = 'work-sync-root-canonical';
      if (realpathSync(path) !== path) refuse();
      if (root) stage = 'work-sync-root-readdir';
      const names = readdirSync(path).sort();
      entries += names.length;
      if (root) stage = 'work-sync-root-entry-limit';
      if (entries > MAX_ENTRIES) refuse();
      directories.set(relative, { stat, names });
      return names;
    };
    const walkMembers = (relative: string, depth = 0): void => {
      if (depth > 48) refuse();
      for (const name of directory(relative)) {
        const child = `${relative}/${name}`,
          stat = lstatSync(join(teamDir, child));
        if (
          name.toLowerCase().startsWith(ROOT) ||
          stat.isSymbolicLink() ||
          (!stat.isDirectory() && !stat.isFile()) ||
          (stat.isFile() && stat.nlink !== 1)
        )
          refuse();
        if (stat.isDirectory()) walkMembers(child, depth + 1);
        else files.set(child, stat);
      }
    };
    // Reject an unrelated shape before taking another census of the team root.
    stage = 'work-sync-root';
    const names = directory(ROOT);
    stage = 'work-sync-root-count';
    if (names.length !== 1) {
      stage = names.length === 0 ? 'work-sync-root-empty' : 'work-sync-root-excess';
      refuse();
    }
    stage = 'work-sync-root-name';
    if (names[0] !== 'sqlite-fallback-replica.json') refuse();
    stage = 'team-root';
    const roots = directory('');
    if (
      !roots.includes(ROOT) ||
      roots.some((name) => name.toLowerCase().startsWith(ROOT) && name !== ROOT)
    )
      refuse();
    stage = 'member-tree';
    if (roots.includes('members')) walkMembers('members');
    stage = 'replica-read';
    const relative = `${ROOT}/sqlite-fallback-replica.json`,
      path = join(teamDir, relative),
      before = lstatSync(path),
      bytes = readImportBytes(path, MAX_BYTES),
      after = lstatSync(path);
    if (!same(before, after)) refuse();
    stage = 'replica-record';
    emptyReplica(parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
    files.set(relative, after);
    stage = 'directory-recheck';
    for (const [name, cut] of directories) {
      const current = join(teamDir, name);
      if (
        !same(cut.stat, lstatSync(current)) ||
        realpathSync(current) !== current ||
        JSON.stringify(readdirSync(current).sort()) !== JSON.stringify(cut.names)
      )
        refuse();
    }
    stage = 'file-recheck';
    for (const [name, stat] of files) if (!same(stat, lstatSync(join(teamDir, name)))) refuse();
    stage = 'census-identity';
    return {
      version: 1,
      kind: 'empty-replica',
      directories: [...directories].map(([name, cut]) => ({
        path: name,
        ...directoryIdentity(cut.stat),
      })),
      file: {
        path: relative,
        ...directoryIdentity(after),
        size: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      },
    };
  } catch (error) {
    try {
      if (error && typeof error === 'object') {
        const reused = emptyWorkSyncFailures.has(error);
        emptyWorkSyncFailures.set(error, reused ? undefined : stage);
      }
    } catch {
      // Observation failure cannot replace the original refusal.
    }
    throw error;
  }
}

/** Runtime v0.0.161's headless solo lead publishes GROUP-only readiness here,
 * not a WorkSync continuation owner. Accept only that original inert record
 * under the caller's independent process-release and drain requirements. */
function retiredGroupCapability(value: unknown, target: LegacyNativeTarget): Row {
  const row = closed(value, [
    'schemaVersion',
    'teamName',
    'memberName',
    'processorReady',
    'groupChatProtocolVersion',
    'groupReactionProtocolVersion',
    'bootstrapRunId',
    'runtimeRunId',
    'pid',
    'groupRunKey',
    'runKey',
    'publishedAt',
  ]);
  identity(row, target);
  const runKey = `${target.runId}:${target.rootPid}`;
  if (
    row.schemaVersion !== 1 ||
    row.processorReady !== true ||
    row.groupChatProtocolVersion !== 1 ||
    row.groupReactionProtocolVersion !== 1 ||
    row.bootstrapRunId !== target.runId ||
    row.runtimeRunId !== target.runId ||
    row.pid !== target.rootPid ||
    row.groupRunKey !== runKey ||
    row.runKey !== runKey ||
    !timestamp(row.publishedAt)
  )
    refuse();
  return row;
}

/** Content classification only. The caller separately owns quiescence and the original native release. */
export function readLegacyNativeWorkSyncCensus(
  teamDir: string,
  target: LegacyNativeTarget,
  marker: LegacyBackupIdentityMarker
): unknown | null {
  if (realpathSync(teamDir) !== teamDir || !id(target.leadName)) return refuse();
  const key = encodeURIComponent(target.leadName.trim().toLowerCase());
  if (!key || key === '.' || key === '..') return refuse();
  const leadPath = `members/${key}`,
    journalDir = `${leadPath}/${ROOT}`,
    admissionDir = `${journalDir}/runtime-admission`;
  const directoryCuts = new Map<string, { stat: Stats; names: string[] }>();
  const fileCuts = new Map<string, Stats>();
  let entries = 0,
    journalFound = false,
    groupCapabilityFound = false;
  const directory = (relative: string): string[] => {
    const path = join(teamDir, relative),
      stat = lstatSync(path);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return refuse();
    const names = readdirSync(path).sort();
    entries += names.length;
    if (entries > MAX_ENTRIES) return refuse();
    directoryCuts.set(relative, { stat, names });
    return names;
  };
  const regularFile = (relative: string): void => {
    const stat = lstatSync(join(teamDir, relative));
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) refuse();
  };
  const exactFiles = (relative: string, expected: string[], alternative?: string[]): string[] => {
    const names = directory(relative);
    if (
      JSON.stringify(names) !== JSON.stringify([...expected].sort()) &&
      (!alternative || JSON.stringify(names) !== JSON.stringify([...alternative].sort()))
    )
      refuse();
    for (const name of names) regularFile(`${relative}/${name}`);
    return names;
  };
  const walkMembers = (relative: string, depth = 0): void => {
    if (depth > 48) refuse();
    for (const name of directory(relative)) {
      const child = `${relative}/${name}`,
        stat = lstatSync(join(teamDir, child));
      if (
        stat.isSymbolicLink() ||
        (!stat.isDirectory() && !stat.isFile()) ||
        (stat.isFile() && stat.nlink !== 1)
      )
        refuse();
      if (name.toLowerCase().startsWith(ROOT)) {
        if (child !== journalDir || name !== ROOT) return refuse();
        const names = directory(child);
        if (
          names[0] !== 'journal.jsonl' ||
          (names.length !== 1 && !(names.length === 2 && names[1] === 'runtime-admission'))
        )
          refuse();
        regularFile(`${child}/journal.jsonl`);
        if (names.length === 2) {
          exactFiles(admissionDir, ['capability.json']);
          groupCapabilityFound = true;
        }
        journalFound = true;
      } else if (stat.isDirectory()) walkMembers(child, depth + 1);
    }
  };
  const roots = directory('');
  if (roots.some((name) => name.toLowerCase().startsWith(ROOT) && name !== ROOT)) refuse();
  const rootFound = roots.includes(ROOT);
  const rootFiles = rootFound
    ? exactFiles(
        ROOT,
        marker.present
          ? ['report-token-secret.json', 'sqlite-fallback-replica.json']
          : ['sqlite-fallback-replica.json'],
        marker.present ? ['sqlite-fallback-replica.json'] : undefined
      )
    : [];
  if (roots.includes('members')) walkMembers('members');
  const close = (): void => {
    for (const [relative, cut] of directoryCuts) {
      const path = join(teamDir, relative);
      if (
        !same(cut.stat, lstatSync(path)) ||
        JSON.stringify(readdirSync(path).sort()) !== JSON.stringify(cut.names)
      )
        refuse();
    }
    for (const [relative, stat] of fileCuts)
      if (!same(stat, lstatSync(join(teamDir, relative)))) refuse();
  };
  if (!rootFound && !journalFound) {
    close();
    return null;
  }
  const read = (relative: string): string => {
    const path = join(teamDir, relative),
      before = lstatSync(path);
    const bytes = readImportBytes(path, MAX_BYTES),
      after = lstatSync(path);
    if (!same(before, after)) return refuse();
    fileCuts.set(relative, after);
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  };
  if (rootFound && !journalFound && rootFiles.length === 1) {
    // An existing archive marker does not give an empty SQLite read a token owner.
    // The caller still binds that marker's exact presence/value in its native digest.
    emptyReplica(parse(read(`${ROOT}/sqlite-fallback-replica.json`)));
    close();
    // Presence and directory ownership remain in the cut; an empty snapshot
    // grants neither a report-token owner nor native/recovery authority.
    return {
      version: 1,
      kind: 'empty-replica',
      teamName: target.teamName,
      leadName: target.leadName,
      directories: ['', ROOT].map((path) => ({
        path,
        ...directoryIdentity(directoryCuts.get(path)?.stat ?? refuse()),
      })),
      files: [`${ROOT}/sqlite-fallback-replica.json`],
    };
  }
  if (!rootFound || !journalFound || !marker.present) return refuse();
  const secretRaw = read(`${ROOT}/report-token-secret.json`);
  closed(parse(secretRaw), ['schemaVersion', 'secret', 'teamName', 'incarnation']);
  const secret = parseMemberWorkSyncTokenSecret(secretRaw);
  if (!tokenSecretMatchesIdentity(secret, { teamName: target.teamName, incarnation: marker.value }))
    refuse();
  const emptyOnly = replica(
    parse(read(`${ROOT}/sqlite-fallback-replica.json`)),
    target,
    marker.value
  );
  audit(read(`${journalDir}/journal.jsonl`), target, emptyOnly);
  const groupCapability = groupCapabilityFound
    ? retiredGroupCapability(parse(read(`${admissionDir}/capability.json`)), target)
    : null;
  close();
  // Mutable product data are revalidated above, never mistaken for native identity.
  // Presence and original directories/secret remain part of the native census cut.
  return {
    version: 1,
    teamName: target.teamName,
    leadName: target.leadName,
    incarnation: marker.value,
    secretHash: createHash('sha256').update(secret.secret).digest('hex'),
    directories: [
      '',
      ROOT,
      'members',
      leadPath,
      journalDir,
      ...(groupCapability ? [admissionDir] : []),
    ].map((path) => ({
      path,
      ...directoryIdentity(directoryCuts.get(path)?.stat ?? refuse()),
    })),
    files: [
      `${ROOT}/report-token-secret.json`,
      `${ROOT}/sqlite-fallback-replica.json`,
      `${journalDir}/journal.jsonl`,
      ...(groupCapability ? [`${admissionDir}/capability.json`] : []),
    ],
    ...(groupCapability ? { groupCapability } : {}),
  };
}
