import { isAbsolute } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { ClaudeDriverHost } from '@agent-teams/provider-implementations/claude';
import type { OpenConfig } from '@agent-teams/provider-session-contracts';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { normalizeBinding, runtimeDigest } from '../runtime/identity.js';
import { historyDigest, idle } from '../runtime/sessionState.js';
import { sameProfileDigestPair, validProfileDigestPairs } from '../management/commandIdentity.js';
import { readMemberProfilePairs } from './createMemberEntry.js';
import { turnlessRuntimeLineage } from './turnlessRuntimeLineage.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { TeamRuntimeSelection } from '../team/ports.js';
import type { MemberEntry } from './MemberEntry.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';

type SourceReader = NonNullable<ClaudeDriverHost['readCheckpointSource']>;
type SourceSelection = TeamRuntimeSelection & {
  checkpointSource: NonNullable<TeamRuntimeSelection['checkpointSource']>;
};
const hold = (): never => { throw new RuntimeOwnerError('hold'); };
const effective = (config: OpenConfig, configRevision = config.configRevision) => ({
  tenantId: config.tenantId, projectId: config.projectId, sessionId: config.sessionId,
  configRevision, requiredCapabilities: config.requiredCapabilities,
});

/** Request/ref-local evidence for D's one omitted-path legacy hash candidate, plus the
 * turnless-source proof. Existing Team reads retain their original authorized recovery semantics. */
export function createClaudeCheckpointSource(options: {
  entry: MemberEntry;
  request: OpenConfig;
  /** Proven earlier profile when this Restore selects another model or effort. */
  restored?: RuntimeMemberProfile | undefined;
  profileId: string;
  hostIncarnation: string;
  readRuntime: RuntimeOwner['readCapturedSession'];
  readLineageCheckpoint: RuntimeOwner['readLineageCheckpoint'];
  assertCurrent(): void;
  assertAllocation(): void;
}): {
  read: SourceReader;
  turnless: (reference: string, selected: OpenConfig) => readonly string[] | undefined;
} {
  const { entry } = options, team = entry.team, owner = team.owner;
  const binding = normalizeBinding(entry.binding);
  const request = Object.freeze({
    ...structuredClone(options.request),
    requiredCapabilities: Object.freeze([...options.request.requiredCapabilities]),
  });
  const profile = structuredClone(entry.profile), baseProfile = structuredClone(entry.baseProfile);
  const pairs = readMemberProfilePairs(entry);
  const bindingDigest = runtimeDigest(binding);
  const restoreSource = structuredClone(entry.selection?.restoreSource);
  if ((restoreSource === undefined) !== (options.restored === undefined) ||
      restoreSource?.configRevision !== options.restored?.configRevision) hold();
  const current = () => {
    options.assertCurrent();
    options.assertAllocation();
    if (entry.team !== team || runtimeDigest(entry.binding) !== bindingDigest ||
        !isDeepStrictEqual(entry.profile, profile) || !isDeepStrictEqual(entry.baseProfile, baseProfile) ||
        !isDeepStrictEqual(readMemberProfilePairs(entry), pairs))
      hold();
  };
  const select = (reference: string): SourceSelection => {
    const value = owner.runtimeSelection(profile.principalId, profile.memberId, reference);
    if (!value?.checkpointSource || !validProfileDigestPairs(value) ||
        !validProfileDigestPairs(value.checkpointSource) || !value.restore || value.restore.reference !== reference ||
        value.restore.commandId !== value.checkpointSource.commandId ||
        value.checkpointSource.reference !== reference ||
        runtimeDigest(value.binding) !== bindingDigest ||
        !sameProfileDigestPair(value.baseConfigurationDigest, value.baseConfigurationIdentity,
          pairs.baseConfigurationDigest, pairs.baseConfigurationIdentity) ||
        !sameProfileDigestPair(value.checkpointSource.baseConfigurationDigest, value.checkpointSource.baseConfigurationIdentity,
          pairs.baseConfigurationDigest, pairs.baseConfigurationIdentity) ||
        !sameProfileDigestPair(value.configurationDigest, value.configurationIdentity,
          pairs.configurationDigest, pairs.configurationIdentity) || value.generation !== request.generation ||
        profile.generation !== request.generation ||
        !isDeepStrictEqual(value.restoreSource, restoreSource) ||
        runtimeDigest(value.restore.sourceBinding) !== runtimeDigest(value.checkpointSource.sourceBinding))
      return hold();
    return { ...value, checkpointSource: value.checkpointSource };
  };
  const validated = (reference: string, selected: OpenConfig) => {
    if (reference !== request.checkpointRef || !/^cp1-[a-f0-9]{64}$/.test(reference) ||
        !isDeepStrictEqual(selected, request) || profile.provider !== 'claude' ||
        baseProfile.provider !== 'claude')
      return hold();
    current();
    // Each projection uses its existing Team fence; Runtime reads are outside that fence.
    const selection = select(reference), claim = selection.checkpointSource;
    const target = options.readRuntime(binding);
    const source = options.readRuntime(claim.sourceBinding);
    const targetRecord = target.record, sourceRecord = source.record;
    if (!targetRecord || target.attached || targetRecord.phase !== 'opening' ||
        targetRecord.custody !== 'unknown' || targetRecord.sealed ||
        targetRecord.hostIncarnation !== options.hostIncarnation ||
        targetRecord.profileId !== options.profileId ||
        runtimeDigest(targetRecord.binding) !== bindingDigest ||
        !isDeepStrictEqual(targetRecord.config, request) ||
        targetRecord.restoredFrom?.reference !== reference ||
        runtimeDigest(targetRecord.restoredFrom.sourceBinding) !== runtimeDigest(claim.sourceBinding) ||
        !sourceRecord || source.attached || sourceRecord.phase !== 'closed' ||
        sourceRecord.custody !== 'released' || !sourceRecord.config || !idle(sourceRecord) ||
        sourceRecord.hostIncarnation !== claim.hostIncarnation ||
        sourceRecord.profileId !== options.profileId ||
        runtimeDigest(sourceRecord.binding) !== runtimeDigest(claim.sourceBinding) ||
        typeof sourceRecord.sessionRef !== 'string' || !sourceRecord.sessionRef ||
        profile.sessionId !== request.sessionId ||
        !isDeepStrictEqual(effective(sourceRecord.config),
          effective(request, restoreSource?.configRevision)) ||
        targetRecord.restoredFrom.sourceConfigRevision !== restoreSource?.configRevision ||
        sourceRecord.config.generation >= request.generation ||
        (claim.generation !== undefined && claim.generation !== sourceRecord.config.generation))
      return hold();
    const published = sourceRecord.checkpoints?.filter(item =>
      item.status === 'published' && item.reference === reference) ?? [];
    if (published.length !== 1 || published[0]!.historyDigest !== historyDigest(sourceRecord) ||
        !/^[a-f0-9]{64}$/.test(published[0]!.payloadDigest ?? '') ||
        (claim.configurationDigest !== undefined && (claim.configurationIdentity === undefined || !sameProfileDigestPair(
          claim.configurationDigest, claim.configurationIdentity,
          // The restored profile's own digest was proven against this same recorded source.
          restoreSource ? restoreSource.configurationDigest
            : entry.profileIdentity.digest({ ...profile, generation: sourceRecord.config.generation }),
          restoreSource ? restoreSource.configurationIdentity : entry.profileIdentity.identity))))
      return hold();
    return { selection, sourceRecord };
  };
  const read: SourceReader = (reference, selected) => {
    const { selection } = validated(reference, selected);
    const originalExecutable = baseProfile.executable, selectedExecutable = profile.executable;
    if (!isAbsolute(originalExecutable.path) || originalExecutable.path.includes('\0') ||
        !/^[a-f0-9]{64}$/.test(originalExecutable.sha256) ||
        originalExecutable.path !== selectedExecutable.path ||
        originalExecutable.sha256 !== selectedExecutable.sha256)
      return hold();
    // This is the second and last explicit projection, not an unbounded freshness loop.
    if (runtimeDigest(select(reference)) !== runtimeDigest(selection)) return hold();
    current();
    return Object.freeze({
      reference, request,
      originalExecutable: Object.freeze({ path: originalExecutable.path, sha256: originalExecutable.sha256 }),
      selectedExecutable: Object.freeze({ path: selectedExecutable.path, sha256: selectedExecutable.sha256 }),
    });
  };
  // The selected source and its whole restore lineage never admitted an input, so neither the
  // checkpoint nor any baseline behind it carries Host history (e.g. a lead resumed fresh and
  // stopped again before its first turn). Every link's native session is returned so the
  // provider also proves none of them has a transcript; any doubt keeps the original path.
  const turnless = (reference: string, selected: OpenConfig): readonly string[] | undefined => {
    try {
      const { selection, sourceRecord } = validated(reference, selected);
      const links = turnlessRuntimeLineage(sourceRecord, reference, options.readRuntime);
      if (!links || runtimeDigest(select(reference)) !== runtimeDigest(selection)) return undefined;
      const sessions = links.map(({ binding: link, reference: published }) => {
        const opaque = options.readLineageCheckpoint(link, published);
        const nativeSession =
          opaque && typeof opaque === 'object'
            ? (opaque as { nativeSession?: unknown }).nativeSession
            : undefined;
        if (typeof nativeSession !== 'string' || !nativeSession)
          throw new RuntimeOwnerError('hold');
        return nativeSession;
      });
      current();
      return Object.freeze(sessions);
    } catch {
      return undefined;
    }
  };
  return { read, turnless };
}
