import { createHash } from 'node:crypto';
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { readImportBytes } from '@agent-teams/legacy-agent-host/stopped-team-import';

import {
  isLegacyNativeIdentityKey,
  isLegacySavedTeamProductRecords,
} from '../LegacySavedTeamNativeIdentity';

import { readLegacyNativeWorkSyncCensus } from './LegacyNativeStopWorkSyncCensus';
const nativeName =
  /^(launch-|bootstrap-|stop-|runtime-|opencode-|\.opencode-runtime|\.member-work-sync|\.bootstrap)/;
const publicationFiles = new Set([
  'launch-state.json',
  'launch-summary.json',
  'launch-stopped.json',
  'launch-freshness.json',
]);
type Row = Record<string, unknown>;
const configKeys = new Set([
  'name',
  'description',
  'createdAt',
  'leadAgentId',
  'leadSessionId',
  'sessionHistory',
  'language',
  'projectPath',
  'projectPathHistory',
  'members',
  '_backupIdentityId',
]);
const memberKeys = new Set([
  'name',
  'agentId',
  'agentType',
  'role',
  'workflow',
  'isolation',
  'providerId',
  'provider',
  'providerBackendId',
  'model',
  'effort',
  'fastMode',
  'color',
  'cwd',
  'joinedAt',
  'mcpPolicy',
  'isActive',
  'backendType',
  'subscriptions',
]);
export interface LegacyNativeTarget {
  teamName: string;
  runId: string;
  leadName: string;
  sessionId: string;
  rootPid: number;
}
export interface LegacyNativeCensus {
  directory: { dev: number; ino: number; birthtimeMs: number };
  nativeDigest: string;
}

export type LegacyBackupIdentityMarker = Readonly<
  { present: false } | { present: true; value: string }
>;

/** Private capture only: preserve exact presence/value; never normalize source metadata. */
export function readLegacyBackupIdentityMarker(config: Row): LegacyBackupIdentityMarker {
  if (!Object.prototype.hasOwnProperty.call(config, '_backupIdentityId'))
    return Object.freeze({ present: false });
  const value = config._backupIdentityId;
  if (typeof value !== 'string' || !value || value !== value.trim())
    throw new Error('Invalid native backup identity');
  return Object.freeze({ present: true, value });
}

export function nativeReleaseDigest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
export function nativeRecord(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid native custody record');
  return value as Row;
}
export function readNativeRecord(path: string, maxBytes = 1024 * 1024): Row {
  return nativeRecord(
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readImportBytes(path, maxBytes)))
  );
}

function present(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '';
}
function validateNativeValue(key: string, value: unknown, target: LegacyNativeTarget): void {
  if (!present(value)) return;
  if (/^runId$/i.test(key) && value === target.runId) return;
  if (
    /^sessionHistory$/i.test(key) &&
    Array.isArray(value) &&
    value.every((session) => session === target.sessionId)
  )
    return;
  if (/^(pid|runtimePid|backendPid|processId)$/i.test(key) && value === target.rootPid) return;
  if (
    /^(sessionId|leadSessionId|runtimeSessionId|nativeSessionId)$/i.test(key) &&
    value === target.sessionId
  )
    return;
  if (/^(agentId|leadAgentId)$/i.test(key) && value === `${target.leadName}@${target.teamName}`)
    return;
  throw new Error('Native inventory is not covered by the owned solo CLI');
}
function nativeProjection(value: unknown, target: LegacyNativeTarget, depth = 0): unknown {
  if (depth > 48) throw new Error('Native custody nesting exceeds bound');
  if (Array.isArray(value)) return value.map((item) => nativeProjection(item, target, depth + 1));
  if (!value || typeof value !== 'object') return null;
  const result: Row = {};
  for (const key of Object.keys(value).sort()) {
    const item = (value as Row)[key];
    if (isLegacyNativeIdentityKey(key)) {
      validateNativeValue(key, item, target);
      if (present(item)) result[key] = item;
    } else if (key === 'bootstrapRunId' || key === 'publicationRunId') {
      if (present(item) && item !== target.runId) throw new Error('Native run identity changed');
      if (present(item)) result[key] = item;
    } else if (item && typeof item === 'object') {
      result[key] = nativeProjection(item, target, depth + 1);
    }
  }
  return result;
}

const bootstrapStateName = 'bootstrap-state.json';
const bootstrapJournalName = 'bootstrap-journal.jsonl';
const bootstrapStateKeys = [
  'version',
  'runId',
  'requestHash',
  'teamName',
  'mode',
  'ownerPid',
  'ownerStartedAt',
  'phase',
  'phaseEnteredAt',
  'startedAt',
  'updatedAt',
  'realTaskSubmissionState',
  'members',
  'terminal',
];
function hasExactBootstrapKeys(value: Row, keys: readonly string[]): boolean {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
  );
}
function isBootstrapTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Only the completed solo Create branch; metadata never substitutes for process release. */
function readCompletedSoloBootstrap(
  teamDir: string,
  target: LegacyNativeTarget
): { state: Row; journal: Row[] } {
  const state = readNativeRecord(join(teamDir, bootstrapStateName));
  const terminal = nativeRecord(state.terminal);
  if (
    !hasExactBootstrapKeys(state, bootstrapStateKeys) ||
    !hasExactBootstrapKeys(terminal, ['status', 'finishedAt']) ||
    state.version !== 1 ||
    state.runId !== target.runId ||
    state.teamName !== target.teamName ||
    state.ownerPid !== target.rootPid ||
    state.mode !== 'create' ||
    state.phase !== 'completed' ||
    state.realTaskSubmissionState !== 'submitted' ||
    !Array.isArray(state.members) ||
    state.members.length !== 0 ||
    typeof state.requestHash !== 'string' ||
    !/^[a-f0-9]{64}$/.test(state.requestHash) ||
    terminal.status !== 'completed' ||
    !isBootstrapTimestamp(state.ownerStartedAt) ||
    !isBootstrapTimestamp(state.startedAt) ||
    !isBootstrapTimestamp(state.phaseEnteredAt) ||
    !isBootstrapTimestamp(state.updatedAt) ||
    !isBootstrapTimestamp(terminal.finishedAt) ||
    state.startedAt !== state.ownerStartedAt ||
    // The pinned producer can supply finishedAt before entering the terminal phase.
    state.phaseEnteredAt < terminal.finishedAt ||
    terminal.finishedAt < state.startedAt ||
    state.updatedAt < state.phaseEnteredAt
  )
    throw new Error('Unqualified native artifact inventory');

  const expected: readonly Row[] = [
    { type: 'phase', phase: 'validating_spec' },
    { type: 'phase', phase: 'loading_existing_state' },
    { type: 'phase', phase: 'acquiring_bootstrap_lock' },
    { type: 'lock', action: 'acquired', ownerPid: target.rootPid },
    { type: 'phase', phase: 'creating_team' },
    { type: 'phase', phase: 'spawning_members' },
    { type: 'phase', phase: 'auditing_truth' },
    { type: 'lock', action: 'released', ownerPid: target.rootPid },
    { type: 'terminal', status: 'completed' },
    {
      type: 'real_task',
      state: 'unknown',
      detail: 'runtime is preparing the first real user task',
    },
    { type: 'real_task', state: 'submitted', detail: 'runtime queued the first real user task' },
  ];
  const text = new TextDecoder('utf-8', { fatal: true }).decode(
    readImportBytes(join(teamDir, bootstrapJournalName), 1024 * 1024)
  );
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (lines.length !== expected.length) throw new Error('Unqualified native artifact inventory');
  const journal = lines.map((line) => nativeRecord(JSON.parse(line)));
  let previousTimestamp = state.startedAt;
  for (const [index, variant] of expected.entries()) {
    const event = journal[index];
    if (
      !event ||
      !hasExactBootstrapKeys(event, ['ts', 'runId', ...Object.keys(variant)]) ||
      event.runId !== target.runId ||
      !isBootstrapTimestamp(event.ts) ||
      event.ts < previousTimestamp ||
      Object.entries(variant).some(([key, value]) => event[key] !== value)
    )
      throw new Error('Unqualified native artifact inventory');
    previousTimestamp = event.ts;
  }
  if (
    journal[0]?.ts !== state.startedAt ||
    journal[8]?.ts !== state.phaseEnteredAt ||
    journal.at(-1)?.ts !== state.updatedAt
  )
    throw new Error('Unqualified native artifact inventory');
  return { state, journal };
}

/** Bounded private native files are evidence only; none is repaired or executed. */
function assertQualifiedArtifacts(
  teamDir: string,
  target: LegacyNativeTarget,
  workSync: 'qualified' | 'absent' | 'pending'
): { state: Row; journal: Row[] } | null {
  const names = readdirSync(teamDir).sort();
  if (names.length > 1024) throw new Error('Native Team census exceeds bound');
  const hasState = names.includes(bootstrapStateName);
  if (hasState !== names.includes(bootstrapJournalName))
    throw new Error('Unqualified native artifact inventory');
  for (const name of names) {
    if (name === '.member-work-sync' && workSync !== 'absent') {
      const directory = lstatSync(join(teamDir, name));
      if (!directory.isDirectory() || directory.isSymbolicLink())
        throw new Error('Invalid native WorkSync directory');
      continue;
    }
    if (hasState && (name === bootstrapStateName || name === bootstrapJournalName)) continue;
    if (nativeName.test(name) && !publicationFiles.has(name))
      throw new Error('Unqualified native artifact inventory');
  }
  return hasState ? readCompletedSoloBootstrap(teamDir, target) : null;
}

const launchSelectionKeys = new Set([
  'providerId',
  'providerBackendId',
  'billingMode',
  'selectedModel',
  'selectedModelKind',
  'resolvedLaunchModel',
  'catalogId',
  'catalogSource',
  'catalogFetchedAt',
  'selectedEffort',
  'resolvedEffort',
  'selectedFastMode',
  'resolvedFastMode',
  'fastResolutionReason',
]);
function productMetadata(teamName: string, meta: Row): boolean {
  const { launchIdentity, ...saved } = meta;
  if (launchIdentity !== undefined) {
    const selection = nativeRecord(launchIdentity);
    if (
      selection.providerId !== 'anthropic' ||
      !['default', 'explicit'].includes(String(selection.selectedModelKind)) ||
      !Object.entries(selection).every(
        ([key, value]) =>
          launchSelectionKeys.has(key) &&
          (value === null || typeof value === 'boolean' || typeof value === 'string')
      )
    )
      return false;
  }
  return isLegacySavedTeamProductRecords(teamName, {
    config: null,
    meta: saved,
    roster: { version: 1, members: [] },
  });
}

export function readLegacyNativeCensus(
  teamDir: string,
  target: LegacyNativeTarget,
  expectedMarker?: LegacyBackupIdentityMarker,
  workSync: 'qualified' | 'absent' | 'pending' = 'qualified'
): LegacyNativeCensus {
  const directory = lstatSync(teamDir);
  if (!directory.isDirectory() || directory.isSymbolicLink())
    throw new Error('Native Team directory changed');
  const config = readNativeRecord(join(teamDir, 'config.json'), 10 * 1024 * 1024);
  const marker = readLegacyBackupIdentityMarker(config);
  if (
    expectedMarker &&
    (marker.present !== expectedMarker.present ||
      (marker.present && expectedMarker.present && marker.value !== expectedMarker.value))
  )
    throw new Error('Native backup identity changed');
  const roster = readNativeRecord(join(teamDir, 'members.meta.json'), 20 * 1024 * 1024);
  const meta = readNativeRecord(join(teamDir, 'team.meta.json'));
  if (
    config.name !== target.teamName ||
    Object.keys(config).some((key) => !configKeys.has(key)) ||
    (config.sessionHistory !== undefined && !Array.isArray(config.sessionHistory)) ||
    (config.language !== undefined && typeof config.language !== 'string') ||
    (config.projectPathHistory !== undefined &&
      (!Array.isArray(config.projectPathHistory) ||
        !config.projectPathHistory.every((path) => typeof path === 'string'))) ||
    !Array.isArray(config.members) ||
    config.members.length !== 1 ||
    meta.version !== 1 ||
    !productMetadata(target.teamName, meta) ||
    !Array.isArray(roster.members) ||
    roster.version !== 1
  )
    throw new Error('Incomplete solo native inventory');
  const lead = nativeRecord(config.members[0]);
  if (
    lead.name !== target.leadName ||
    lead.agentType !== 'team-lead' ||
    (present(lead.providerId) && lead.providerId !== 'anthropic') ||
    (present(lead.provider) && lead.provider !== 'anthropic') ||
    Object.keys(lead).some((key) => !memberKeys.has(key) && !isLegacyNativeIdentityKey(key)) ||
    (Object.prototype.hasOwnProperty.call(lead, 'subscriptions') &&
      (!Array.isArray(lead.subscriptions) || lead.subscriptions.length !== 0)) ||
    (present(lead.backendType) &&
      !['lead', 'in-process', 'process'].includes(String(lead.backendType)))
  )
    throw new Error('Unsupported native lead');
  for (const value of roster.members) {
    const member = nativeRecord(value);
    if (
      member.name !== target.leadName ||
      member.removedAt ||
      (present(member.providerId) && member.providerId !== 'anthropic')
    )
      throw new Error('Uncovered native member');
  }
  const identities = [
    nativeProjection(config, target),
    nativeProjection(roster, target),
    nativeProjection(meta, target),
  ];
  if (marker.present) identities.push({ _backupIdentityId: marker.value });
  const bootstrap = assertQualifiedArtifacts(teamDir, target, workSync);
  if (bootstrap !== null) identities.push({ bootstrap });
  // A pending cut is private capture evidence only. It is never placed in a release proof.
  if (workSync !== 'pending') {
    const history = readLegacyNativeWorkSyncCensus(teamDir, target, marker);
    if (history !== null) {
      if (workSync === 'absent') throw new Error('WorkSync Stop owner is unavailable');
      identities.push({ workSync: history });
    }
  }
  const after = lstatSync(teamDir);
  if (after.dev !== directory.dev || after.ino !== directory.ino)
    throw new Error('Native Team directory replaced');
  return {
    directory: { dev: directory.dev, ino: directory.ino, birthtimeMs: directory.birthtimeMs },
    nativeDigest: nativeReleaseDigest(identities),
  };
}
