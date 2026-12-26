import { RuntimeOwnerError } from '../runtime/contracts.js';
import { normalizeBinding, runtimeDigest } from '../runtime/identity.js';
import { sameProfileDigestPair, validProfileDigestPairs } from '../management/commandIdentity.js';
import { restorePredecessor } from '../team-launch/restoreRecipe.js';
import { readMemberProfilePairs } from './createMemberEntry.js';
import { displayVerdict } from './displayReadCache.js';
import type { RuntimeBinding } from '../runtime/contracts.js';
import type { MemberEntry, RuntimeMemberObservation } from './MemberEntry.js';
import type { RetainedNativeLaunch } from './createRuntimeNativeMemberCreation.js';

export interface RuntimeActivitySource extends Pick<MemberEntry, 'binding' | 'team'> {
  /** Original read-local provider identity; never infer it across a live recipe replacement. */
  provider?: MemberEntry['profile']['provider'];
  /** Read-local native-session grouping. It is never persisted or returned in an activity DTO. */
  costScope?: string;
  /** Private original launch witness only; never persisted or used to grant access. */
  recordRequired?: boolean;
}
type Launches = ReadonlyMap<string, RetainedNativeLaunch>;
export type RuntimeActivityEntry = MemberEntry | RuntimeMemberObservation;
const MAX_TEAM_ACTIVITY_ENTRIES = 256;
const MAX_ACTIVITY_SOURCES_PER_ENTRY = 128;
const MAX_TEAM_ACTIVITY_SOURCES = MAX_TEAM_ACTIVITY_ENTRIES * MAX_ACTIVITY_SOURCES_PER_ENTRY;
function fail(): never { throw new RuntimeOwnerError('hold'); }

/**
 * Project only selections already validated by the original launch owner; no runnable entries.
 * A display read reuses this exact entry's recent complete projection (displayReadCache).
 */
export function readEntryActivitySources(
  entry: RuntimeActivityEntry,
  launches: Launches,
  currentSessionOnly = false
): RuntimeActivitySource[] {
  return displayVerdict(
    entry,
    `activity-sources:${currentSessionOnly}:${launches.size}`,
    () => readCurrentEntryActivitySources(entry, launches, currentSessionOnly),
    {
      deadlineMs: 'endpointExpiresAtMs' in entry ? entry.endpointExpiresAtMs : undefined,
      reuse: (rows) => rows.map((row) => ({ ...row, binding: structuredClone(row.binding) })),
    }
  );
}

function readCurrentEntryActivitySources(
  entry: RuntimeActivityEntry,
  launches: Launches,
  currentSessionOnly: boolean
): RuntimeActivitySource[] {
  const observation = 'assertOriginal' in entry ? entry : undefined;
  observation?.assertProfileIdentity();
  const pairs = 'assertOriginal' in entry ? entry.profilePairs : readMemberProfilePairs(entry);
  const currentKey = runtimeDigest(entry.binding);
  const retained = launches.get(runtimeDigest({
    teamId: entry.binding.teamId, launchId: entry.binding.runId,
  }));
  if (!retained) {
    if (observation && pairs !== undefined) fail();
    observation?.assertProfileIdentity();
    return [{ binding: entry.binding, team: entry.team, provider: entry.profile.provider, costScope: currentKey }];
  }
  if (retained.team.definition.binding.backendId !== entry.binding.backendId ||
      retained.team.definition.binding.teamId !== entry.binding.teamId) fail();
  const selected = retained.launch.readActivityLineage(entry.binding.memberId);
  const liveSelections = selected.liveSelections;
  const member = runtimeDigest(selected.member.binding) === currentKey ? selected.member
    : liveSelections.find(row => runtimeDigest(row.source.binding) === currentKey)?.source;
  // Live membership keeps the original owner/capture but gives its target a separate Team view.
  // Its observation already closes the exact retained receipt and target definition above/below.
  const observedTeam = retained.team === entry.team || observation &&
    retained.team.owner === entry.team.owner && retained.team.connection === entry.team.connection &&
    retained.team.capture === entry.team.capture && retained.team.launchId === entry.team.launchId &&
    runtimeDigest(retained.team.definition.binding) === runtimeDigest(entry.team.definition.binding) &&
    runtimeDigest(retained.team.definition.scope) === runtimeDigest(entry.team.definition.scope);
  if (!member || (observation ? !observedTeam : !retained.entries.some(row => row === entry)) &&
      !liveSelections.some(row => runtimeDigest(row.source.binding) === currentKey)) fail();
  if (selected.launchId !== entry.binding.runId ||
      runtimeDigest(member.binding) !== currentKey ||
      !pairs || !validProfileDigestPairs(member) || !validProfileDigestPairs(pairs) ||
      !sameProfileDigestPair(member.configurationDigest, member.configurationIdentity,
        pairs.configurationDigest, pairs.configurationIdentity) ||
      !sameProfileDigestPair(member.baseConfigurationDigest, member.baseConfigurationIdentity,
        pairs.baseConfigurationDigest, pairs.baseConfigurationIdentity) ||
      member.runtimeGeneration !== entry.profile.generation ||
      member.configRevision !== entry.config.configRevision) fail();
  if (selected.restorations.length > 64 || selected.actions.length > 64 || liveSelections.length > 64) fail();
  const required = new Set<string>(selected.recordRequired && selected.member.binding
    ? [runtimeDigest(selected.member.binding)] : []);
  const predecessors = new Map<string, { source: RuntimeBinding; resume: boolean; sameProvider: boolean }>();
  const add = (source: RuntimeBinding, target: RuntimeBinding, resume: boolean, sameProvider = true) => {
    source = normalizeBinding(source); target = normalizeBinding(target);
    if ((['backendId', 'teamId', 'runId', 'memberId'] as const).some(key =>
      source[key] !== entry.binding[key] || target[key] !== entry.binding[key])) fail();
    const key = runtimeDigest(target);
    if (key === runtimeDigest(source) || predecessors.has(key)) fail();
    predecessors.set(key, { source, resume, sameProvider });
  };
  for (const row of selected.restorations) {
    if (row.member.memberId !== entry.binding.memberId) continue;
    if (!row.member.binding || !row.member.restore) fail();
    // A replaced failed change keeps its history; it may never have opened, so its record is optional.
    add(restorePredecessor(row)!, row.member.binding, true);
    required.add(runtimeDigest(row.member.restore.sourceBinding));
  }
  for (const row of selected.actions) {
    if (row.phase === 'selected' && !row.noAllocation) {
      if (!row.source.binding) fail();
      required.add(runtimeDigest(row.source.binding));
    }
    if (row.phase !== 'selected' || row.input.action !== 'restart') continue;
    if (!row.source.binding || !row.selected.binding) fail();
    add(row.source.binding, row.selected.binding, false);
  }
  for (const row of liveSelections) {
    if (!row.member.binding) fail();
    if (!row.source.binding) continue; // Original unconfigured Skip has no historical Runtime.
    add(row.source.binding, row.member.binding, false, false);
    if (row.sourceRecordRequired) required.add(runtimeDigest(row.source.binding));
  }
  const reverse: { binding: RuntimeBinding; resumed: boolean; provider?: MemberEntry['profile']['provider'] }[] =
    [{ binding: entry.binding, resumed: false, provider: entry.profile.provider }];
  const seen = new Set<string>([currentKey]);
  while (predecessors.has(runtimeDigest(reverse.at(-1)!.binding))) {
    const next = reverse.at(-1)!, edge = predecessors.get(runtimeDigest(next.binding))!;
    if (currentSessionOnly && !edge.resume) break;
    const key = runtimeDigest(edge.source);
    if (seen.has(key) || reverse.length > MAX_ACTIVITY_SOURCES_PER_ENTRY) fail();
    seen.add(key); next.resumed = edge.resume;
    reverse.push({ binding: edge.source, resumed: false,
      ...(edge.sameProvider && next.provider ? { provider: next.provider } : {}) });
  }
  let scope = '';
  const result = reverse.reverse().map(({ binding, resumed, provider }) => {
    if (!resumed) scope = runtimeDigest(binding);
    return { binding: structuredClone(binding), team: entry.team, costScope: scope,
      ...(provider ? { provider } : {}),
      ...(required.has(runtimeDigest(binding)) ? { recordRequired: true } : {}) };
  });
  observation?.assertProfileIdentity();
  return result;
}

/** Aggregate reads retain separate captures and fresh Restart segments without a second registry. */
export function readRuntimeActivitySources(
  entries: readonly RuntimeActivityEntry[], launches: Launches, teamId: string
): RuntimeActivitySource[] {
  entries = entries.filter(entry => entry.binding.teamId === teamId);
  if (entries.length > MAX_TEAM_ACTIVITY_ENTRIES) fail();
  const sources = new Map<string, RuntimeActivitySource>();
  for (const entry of entries) for (const source of readEntryActivitySources(entry, launches)) {
    const key = runtimeDigest(source.binding), prior = sources.get(key);
    if (prior && prior.costScope !== source.costScope) fail();
    if (prior?.provider && source.provider && prior.provider !== source.provider) fail();
    const provider = source.provider ?? prior?.provider;
    sources.set(key, { ...source, ...(provider ? { provider } : {}),
      ...(prior?.recordRequired ? { recordRequired: true } : {}) });
    if (sources.size > MAX_TEAM_ACTIVITY_SOURCES) fail();
  }
  return [...sources.values()];
}

/** Historical authorization is exact membership plus the caller's existing current Team read grant. */
export function isRetainedActivityBinding(
  binding: RuntimeBinding, entry: RuntimeActivityEntry, launches: Launches
): boolean {
  const key = runtimeDigest(binding);
  return readEntryActivitySources(entry, launches).some(source => runtimeDigest(source.binding) === key);
}

/** Initial metadata proves only historical reads; it never prepares a runnable member. */
export function canReadInitialActivityBinding(
  binding: RuntimeBinding,
  observations: readonly RuntimeMemberObservation[],
  launches: Launches,
  principalId: string
): boolean {
  const original = observations.find(row =>
    row.binding.backendId === binding.backendId && row.binding.teamId === binding.teamId &&
    row.binding.runId === binding.runId && row.binding.memberId === binding.memberId &&
    isRetainedActivityBinding(binding, row, launches));
  return !!original && original.team.owner.withLaunchAuthority(principalId, 'read', () => true);
}
