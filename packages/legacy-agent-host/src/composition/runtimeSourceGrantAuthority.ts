import { isDeepStrictEqual } from 'node:util';
import {
  ManagementCommandError,
  legacyStoredRuntimeSourceCommandSchema,
} from '../management/commandRecords.js';
import { managementDigest } from '../management/identity.js';
import { secretFingerprintKdfSchema } from '../management/secretFingerprint.js';
import { runtimeDigest } from '../runtime/identity.js';
import {
  publishRuntimeSourceSchema,
  runtimeSourceGrantSchema,
  runtimeSourceCandidateSchema,
  protectedRuntimeSourceInputSchema,
  protectedRuntimeSourceRecordSchema,
  runtimeSourceIdentitySchema,
  runtimeSourceReferenceSchema,
  validRuntimeSourceIdentityPair,
} from './runtimeSourceContracts.js';
import type {
  FileRuntimeSourceIndex,
  RuntimeSourceRecord,
} from '../adapters/profile/FileRuntimeSourceIndex.js';
import type {
  ManagementCommandStore,
  StoredRuntimeSourceCommand,
} from '../management/commandRecords.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { DesktopBackendDescriptor } from '../owned-process/readCapturedProfile.js';
import type { PreparedRuntimeSourceSeeds } from './PreparedRuntimeSourceSeed.js';
import type {
  PublishRuntimeSource,
  RuntimeSourceGrant,
  RuntimeSourceCandidate,
  RuntimeSourceTeamScope,
  ProtectedRuntimeSourceInput,
  ProtectedRuntimeSourceRecord,
} from './runtimeSourceContracts.js';

const held = (): never => { throw new ManagementCommandError('held'); };

/** Data shared with Main; only the Host retains the actual installed issuer. */
export type RuntimeSourceInstallationView =
  | Readonly<{
      kind: 'desktop';
      descriptor: DesktopBackendDescriptor;
      owner: DesktopBackendDescriptor['owners'][number];
    }>
  | Readonly<{ kind: 'host-profile' }>;

/** Only current private recipe/authority absence may isolate already validated original history. */
export class RuntimeSourceUnavailable extends ManagementCommandError {
  constructor() { super('held'); }
}

export interface RuntimeSourceSeedProfile {
  owner: { ownerId: string; revision: string };
  teams: readonly { scope: RuntimeSourceTeamScope }[];
  management?: readonly ProviderManagementProfile[] | undefined;
}

/** The same private seed/grant predicate serves Host publication and independent Main admission. */
export function selectRuntimeSourceSeed(
  profile: RuntimeSourceSeedProfile, raw: RuntimeSourceGrant, retained = false
): ProviderManagementProfile {
  const unavailable = (): never => {
    if (retained) throw new RuntimeSourceUnavailable();
    throw new ManagementCommandError('conflict');
  };
  const grant = runtimeSourceGrantSchema.parse(raw);
  if (grant.ownerId !== profile.owner.ownerId || grant.ownerRevision !== profile.owner.revision)
    return unavailable();
  if (grant.teamScopes.some(scope => !profile.teams.some(team =>
    team.scope.teamId === scope.teamId && team.scope.projectId === scope.projectId &&
    team.scope.workspaceId === scope.workspaceId))) return unavailable();
  const seeds = profile.management?.filter(row => row.profileId === grant.profileId &&
    row.configRevision === grant.configRevision && row.provider === grant.runtimeId) ?? [];
  if (seeds.length > 1) throw new ManagementCommandError('conflict');
  const seed = seeds[0];
  if (!seed || (grant.projectPath !== null && grant.projectPath !== seed.cwd)) return unavailable();
  return seed;
}

export function runtimeSourceNativeIdentityMatches(
  seed: ProviderManagementProfile, candidate: RuntimeSourceCandidate,
  identity: { nativeVersion?: string | undefined; seedNativeVersion?: string | undefined } | undefined
): boolean {
  return candidate.nativeCli !== undefined && identity?.nativeVersion === candidate.nativeCli.version &&
    (seed.provider !== 'claude' || candidate.executable.sha256 === seed.executable.sha256 ||
      identity?.seedNativeVersion === candidate.nativeCli.version);
}

/** Shared original Team/project association; a current source pointer supplies no authority. */
export function runtimeSourceGrantMatchesScope(
  grant: RuntimeSourceGrant, scope: RuntimeSourceTeamScope, projectPath: string
): boolean {
  return (grant.projectPath === null || grant.projectPath === projectPath) &&
    (grant.teamScopes.some(row => row.teamId === scope.teamId &&
      row.projectId === scope.projectId && row.workspaceId === scope.workspaceId) ||
      (scope.projectId === grant.contextId && scope.workspaceId === grant.contextId));
}

export function assertRuntimeSourceScopeAvailable(
  profile: { creation?: { contextIds: readonly string[] } | undefined },
  grant: RuntimeSourceGrant, scope: RuntimeSourceTeamScope, projectPath: string
): void {
  if (!runtimeSourceGrantMatchesScope(grant, scope, projectPath)) held();
  if (!grant.teamScopes.some(row => row.teamId === scope.teamId &&
    row.projectId === scope.projectId && row.workspaceId === scope.workspaceId) &&
    !profile.creation?.contextIds.includes(grant.contextId)) throw new RuntimeSourceUnavailable();
}

/** Aliases may repeat a scope; every other authority field and the exact scope set must match. */
export function sameRuntimeSourceGrantAuthority(a: RuntimeSourceGrant, b: RuntimeSourceGrant): boolean {
  const normalize = ({ teamScopes, ...identity }: RuntimeSourceGrant) => ({
    ...identity,
    teamScopes: [...new Set(teamScopes.map(scope =>
      JSON.stringify([scope.teamId, scope.projectId, scope.workspaceId])))].sort(),
  });
  return runtimeDigest(normalize(a)) === runtimeDigest(normalize(b));
}

interface DecodedPublication {
  text: string;
  input: PublishRuntimeSource;
  fingerprint: string;
  revision: string;
}

function decodePublication(text: string): DecodedPublication {
  const input = publishRuntimeSourceSchema.parse(JSON.parse(text));
  return { text, input, fingerprint: runtimeDigest(input), revision: runtimeDigest({
    previousRevision: input.expectedRevision,
    commandId: input.commandId,
    grant: input.grant,
    candidate: input.candidate,
    ...(input.intent ? { intent: input.intent } : {}),
  }) };
}

function readStoredPublication(saved: StoredRuntimeSourceCommand,
  decode: (text: string) => DecodedPublication): PublishRuntimeSource {
  if (!saved.publicationJson) return held();
  let decoded: DecodedPublication;
  try { decoded = decode(saved.publicationJson); }
  catch { return held(); }
  const { input } = decoded;
  if (
    input.commandId !== saved.commandId ||
    input.expectedRevision !== saved.expectedRevision ||
    decoded.fingerprint !== saved.fingerprint ||
    saved.sourceId !== input.grant.targetId ||
    saved.resourceId !== input.grant.targetId ||
    saved.profileId !== input.grant.profileId ||
    saved.configRevision !== input.grant.configRevision ||
    saved.providerId !== input.grant.runtimeId ||
    saved.revision !== decoded.revision
  ) return held();
  // Private JSON/schema output; exported readers still clone before exposing it.
  return input;
}

/** Structural history only. Its recorded selection digest never supplies a missing private seed. */
export function readStoredRuntimeSourcePublication(saved: StoredRuntimeSourceCommand): PublishRuntimeSource {
  return structuredClone(readStoredPublication(saved, decodePublication));
}

function createStoredRuntimeSourcePublicationProjection<T>(
  project: (input: PublishRuntimeSource) => T
): (saved: StoredRuntimeSourceCommand) => T {
  // Share the existing single-publication UTF-8 budget across at most two decodes.
  const maximumBytes = 2 * 1024 * 1024;
  let retained: (DecodedPublication & { bytes: number })[] = [];
  return saved => {
    try {
      return project(readStoredPublication(saved, text => {
        const previous = retained.find(value => value.text === text);
        if (previous) {
          retained = [previous, ...retained.filter(value => value !== previous)];
          return previous;
        }
        const decoded = decodePublication(text), bytes = Buffer.byteLength(text);
        if (bytes <= maximumBytes) {
          retained = [{ ...decoded, bytes }, ...retained].slice(0, 2);
          while (retained.reduce((total, value) => total + value.bytes, 0) > maximumBytes) retained.pop();
        }
        return decoded;
      }));
    } catch (error) {
      retained = [];
      throw error;
    }
  };
}

/** One index's pure JSON work only; every receipt comparison and physical read stays fresh. */
export function createStoredRuntimeSourcePublicationReader(): typeof readStoredRuntimeSourcePublication {
  return createStoredRuntimeSourcePublicationProjection(input => structuredClone(input));
}

/** History consumes only validation; no private decoded object escapes this void projection. */
export function createStoredRuntimeSourcePublicationValidator(): (saved: StoredRuntimeSourceCommand) => void {
  return createStoredRuntimeSourcePublicationProjection(() => undefined);
}

/** Legacy verification is read-only; a new publication must use a prepared strong seed proof. */
export function originalRuntimeSourceSelectionDigest(
  saved: Pick<StoredRuntimeSourceCommand, 'selectionFingerprintKdf'>,
  grant: RuntimeSourceGrant,
  seed: ProviderManagementProfile,
  prepared?: PreparedRuntimeSourceSeeds
): string {
  if (saved.selectionFingerprintKdf === undefined) return runtimeDigest({ grant, seed });
  return (prepared ?? held()).current(seed, saved.selectionFingerprintKdf).selectionDigest(grant);
}

/** Original replay requires the same current private seed as well as intact recorded identity. */
export function readOriginalRuntimeSourcePublication(
  saved: StoredRuntimeSourceCommand,
  seedFor: (grant: RuntimeSourceGrant) => ProviderManagementProfile,
  prepared?: PreparedRuntimeSourceSeeds
): PublishRuntimeSource {
  const input = readStoredRuntimeSourcePublication(saved);
  const seed = seedFor(input.grant);
  if (saved.profileId !== seed.profileId || saved.configRevision !== seed.configRevision ||
      saved.providerId !== seed.provider ||
      saved.selectionDigest !== originalRuntimeSourceSelectionDigest(saved, input.grant, seed, prepared)) return held();
  return input;
}

/** Validate every original record and pointer, including currently ineligible sources. */
export function validateRuntimeSourceHistory(
  index: ReturnType<FileRuntimeSourceIndex['read']>,
  commands: Pick<ManagementCommandStore, 'read'>,
  validatePublication: (saved: StoredRuntimeSourceCommand) => void = readStoredRuntimeSourcePublication
): void {
  const previous = new Map<string, string>(), grants = new Map<string, string>(),
    selections = new Map<string, Pick<StoredRuntimeSourceCommand, 'selectionDigest' | 'selectionFingerprintKdf'>>();
  for (const record of index.records) {
    const sourceId = record.grant.targetId, grantDigest = runtimeDigest(record.grant),
      receipt = commands.read(record.commandId);
    if (!receipt || receipt.kind !== 'runtime.source') return held();
    if (receipt.selectionFingerprintKdf !== undefined && !receipt.publicationJson) return held();
    if (receipt.publicationJson) validatePublication(receipt);
    const priorSelection = selections.get(sourceId);
    const sameProtection = priorSelection?.selectionFingerprintKdf?.version === receipt.selectionFingerprintKdf?.version &&
      priorSelection?.selectionFingerprintKdf?.salt === receipt.selectionFingerprintKdf?.salt;
    if (
      (grants.has(sourceId) && grants.get(sourceId) !== grantDigest) ||
      (priorSelection !== undefined && (sameProtection
        ? priorSelection.selectionDigest !== receipt.selectionDigest
        : priorSelection.selectionFingerprintKdf !== undefined || receipt.selectionFingerprintKdf === undefined)) ||
      record.previousRevision !== (previous.get(sourceId) ?? receipt.selectionDigest) ||
      receipt.resourceHeld || receipt.phase === 'held' || receipt.phase === 'verifying' ||
      (record.candidate.nativeCli && (!['verified', 'published'].includes(receipt.phase) ||
        receipt.nativeVersion !== record.candidate.nativeCli.version)) ||
      receipt.revision !== record.revision || receipt.sourceId !== sourceId ||
      receipt.resourceId !== sourceId || receipt.profileId !== record.grant.profileId ||
      receipt.configRevision !== record.grant.configRevision ||
      receipt.providerId !== record.grant.runtimeId ||
      receipt.expectedRevision !== record.previousRevision ||
      receipt.fingerprint !== runtimeDigest({
        grant: record.grant, commandId: record.commandId,
        expectedRevision: record.previousRevision, candidate: record.candidate,
        ...(record.intent ? { intent: record.intent } : {}),
      })
    ) held();
    grants.set(sourceId, grantDigest);
    selections.set(sourceId, receipt);
    previous.set(sourceId, record.revision);
  }
  if (previous.size !== index.current.length ||
      index.current.some(pointer => previous.get(pointer.sourceId) !== pointer.revision)) held();
}

/** An empty-address revision is metadata; actual absence and family debt remain owner checks. */
export function emptyRuntimeSourceRevision(sourceId: string): string {
  return managementDigest({
    domain: 'agent-teams/runtime-source-empty/v1',
    sourceId: runtimeSourceReferenceSchema.shape.sourceId.parse(sourceId),
  });
}

function protectedPublicationIdentity(input: ProtectedRuntimeSourceInput) {
  return {
    commandId: input.commandId,
    grant: input.grant,
    sourceIdentity: input.sourceIdentity,
    predecessor: input.predecessor,
    intent: input.intent ?? null,
  };
}

/** The complete raw candidate is separately slow-protected, never fast-hashed here. */
export function protectedRuntimeSourceFingerprint(raw: unknown): string {
  const input = protectedRuntimeSourceInputSchema.parse(raw);
  return managementDigest({
    domain: 'agent-teams/runtime-source-command/v3',
    expectedRevision: input.expectedRevision,
    ...protectedPublicationIdentity(input),
  });
}

export function protectedRuntimeSourceRevision(raw: unknown): string {
  const input = protectedRuntimeSourceInputSchema.parse(raw);
  return managementDigest({
    domain: 'agent-teams/runtime-source-revision/v3',
    previousRevision: input.expectedRevision,
    ...protectedPublicationIdentity(input),
  });
}

// This private structural reader is deliberately absent from the active command union.
// safeExtend retains every existing phase/native/reason and publication-byte refinement.
const protectedStoredSourceSchema = legacyStoredRuntimeSourceCommandSchema.safeExtend({
  selectionFingerprintKdf: secretFingerprintKdfSchema,
  sourceIdentity: runtimeSourceIdentitySchema,
  publicationJson: legacyStoredRuntimeSourceCommandSchema.shape.publicationJson.unwrap(),
});

function protectedRecord(input: ProtectedRuntimeSourceInput): ProtectedRuntimeSourceRecord {
  const { expectedRevision, ...body } = input;
  return {
    revision: protectedRuntimeSourceRevision(input),
    previousRevision: expectedRevision,
    ...body,
  };
}

/** Full original relation only: phase/cleanup/ACK and actual material authority stay separate. */
export function readStoredProtectedRuntimeSourcePublication(
  raw: unknown,
  record?: unknown
): ProtectedRuntimeSourceInput {
  try {
    if (!raw || typeof raw !== 'object' || !validRuntimeSourceIdentityPair(raw)) return held();
    const saved = protectedStoredSourceSchema.parse(raw);
    const input = protectedRuntimeSourceInputSchema.parse(JSON.parse(saved.publicationJson));
    if (
      input.commandId !== saved.commandId ||
      input.expectedRevision !== saved.expectedRevision ||
      protectedRuntimeSourceFingerprint(input) !== saved.fingerprint ||
      protectedRuntimeSourceRevision(input) !== saved.revision ||
      saved.sourceId !== input.grant.targetId ||
      saved.resourceId !== input.grant.targetId ||
      saved.profileId !== input.grant.profileId ||
      saved.configRevision !== input.grant.configRevision ||
      saved.providerId !== input.grant.runtimeId ||
      !isDeepStrictEqual(saved.sourceIdentity, input.sourceIdentity)
    )
      return held();
    if (
      record !== undefined &&
      !isDeepStrictEqual(protectedRuntimeSourceRecordSchema.parse(record), protectedRecord(input))
    )
      return held();
    return structuredClone(input);
  } catch {
    return held();
  }
}

function readLegacyPredecessor(raw: unknown, record: RuntimeSourceRecord) {
  const saved = legacyStoredRuntimeSourceCommandSchema.parse(raw);
  const grant = runtimeSourceGrantSchema.parse(record.grant);
  const candidate = runtimeSourceCandidateSchema.parse(record.candidate);
  const intent = Object.hasOwn(record, 'intent')
    ? { intent: publishRuntimeSourceSchema.shape.intent.parse(record.intent) }
    : {};
  const expected = {
    revision: saved.revision,
    previousRevision: saved.expectedRevision,
    commandId: saved.commandId,
    grant,
    candidate,
    ...intent,
  };
  if (
    !isDeepStrictEqual(record, expected) ||
    saved.sourceId !== grant.targetId ||
    saved.resourceId !== grant.targetId ||
    saved.profileId !== grant.profileId ||
    saved.configRevision !== grant.configRevision ||
    saved.providerId !== grant.runtimeId
  )
    return held();
  const input = {
    grant,
    commandId: saved.commandId,
    expectedRevision: saved.expectedRevision,
    candidate,
    ...(record.intent ? { intent: record.intent } : {}),
  };
  if (
    saved.fingerprint !== runtimeDigest(input) ||
    saved.revision !==
      runtimeDigest({
        previousRevision: saved.expectedRevision,
        commandId: saved.commandId,
        grant,
        candidate,
        ...(record.intent ? { intent: record.intent } : {}),
      })
  )
    return held();
  if (saved.publicationJson) {
    if (!isDeepStrictEqual(readStoredRuntimeSourcePublication(saved), input)) return held();
  } else if (saved.selectionFingerprintKdf !== undefined) return held();
  return saved;
}

/** One actual predecessor relation; this neither chooses a tail nor authorizes consuming it. */
export function assertProtectedRuntimeSourcePredecessorRelation(
  raw: unknown,
  previous?: { record: RuntimeSourceRecord | ProtectedRuntimeSourceRecord; receipt: unknown }
): void {
  try {
    const input = protectedRuntimeSourceInputSchema.parse(raw),
      predecessor = input.predecessor;
    if (predecessor.kind === 'seed') {
      if (
        previous !== undefined ||
        input.expectedRevision !== emptyRuntimeSourceRevision(input.grant.targetId)
      )
        held();
      return;
    }
    if (!previous) return held();
    const record = previous.record;
    if (predecessor.kind === 'protected') {
      readStoredProtectedRuntimeSourcePublication(previous.receipt, record);
      if (record.grant.targetId !== input.grant.targetId) held();
    } else {
      const saved = readLegacyPredecessor(previous.receipt, record);
      const algorithm =
        saved.selectionFingerprintKdf === undefined ? 'raw-seed-v1' : 'protected-seed-v2';
      if (predecessor.algorithm !== algorithm) held();
    }
    if (
      predecessor.sourceId !== record.grant.targetId ||
      predecessor.revision !== record.revision ||
      predecessor.commandId !== record.commandId ||
      input.expectedRevision !== record.revision ||
      input.commandId === record.commandId ||
      protectedRuntimeSourceRevision(input) === record.revision
    )
      held();
  } catch {
    held();
  }
}
