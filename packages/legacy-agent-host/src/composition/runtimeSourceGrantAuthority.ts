import {
  runtimeSourceFamilyAddress,
  legacyDesktopRuntimeSourceTargetId,
  protectedRuntimeSourceGrantSchema,
  runtimeSourceInputGrantSchema,
  runtimeSourceRecipeSelectionSchema,
  protectedRuntimeSourceInputSchema,
} from './runtimeSourceContracts.js';
import type { RuntimeSourceFamilyAuthority } from './runtimeSourceContracts.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { runtimeDigest } from '../runtime/identity.js';
import { runtimeSourceNativeIdentityMatches } from './runtimeSourceQualification.js';
export { runtimeSourceNativeIdentityMatches } from './runtimeSourceQualification.js';
import { readStoredRuntimeSourcePublication } from '../adapters/profile/FileRuntimeSourceIndex.js';
import {
  captureOriginalRuntimeSourceMaterial,
  PreparedRuntimeSourceSeed,
} from './PreparedRuntimeSourceSeed.js';
export {
  emptyRuntimeSourceRevision,
  protectedRuntimeSourceFingerprint,
  protectedRuntimeSourceRevision,
} from './runtimeSourceContracts.js';
export {
  readStoredRuntimeSourcePublication,
  createStoredRuntimeSourcePublicationReader,
  createStoredRuntimeSourcePublicationValidator,
  validateRuntimeSourceHistory,
  readStoredProtectedRuntimeSourcePublication,
  assertProtectedRuntimeSourcePredecessorRelation,
  runtimeSourcePublicationRecord,
} from '../adapters/profile/FileRuntimeSourceIndex.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { StoredRuntimeSourceCommand } from '../management/commandRecords.js';
import type {
  FileRuntimeSourceIndex,
  RuntimeSourceRecord,
} from '../adapters/profile/FileRuntimeSourceIndex.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { DesktopBackendDescriptor } from '../owned-process/readCapturedProfile.js';
import type {
  PreparedRuntimeSourceSeeds,
  PreparedRuntimeSourceCandidate,
} from './PreparedRuntimeSourceSeed.js';
import type {
  RuntimeSourceGrant,
  RuntimeSourceCandidate,
  RuntimeSourceTeamScope,
  PublishRuntimeSource,
  RuntimeSourceRecipeSelection,
} from './runtimeSourceContracts.js';
import type { RuntimeSourceRecipeOriginal } from './RuntimeSourcePreparation.js';
import type { TeamHostProfile } from './teamHostProfile.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';

interface RuntimeSourceRecipeCapturePorts {
  profile: TeamHostProfile;
  originalProfile: TeamHostProfile;
  proofs: PreparedRuntimeSourceSeeds;
  assertCurrent(): void;
  captureHistory(): {
    index: ReturnType<FileRuntimeSourceIndex['read']>;
    rows: StoredRuntimeSourceCommand[];
    assertCurrent(): ReturnType<FileRuntimeSourceIndex['read']>;
  };
  captureOriginalFingerprintIdentity:
    | ((receipt: StoredRuntimeSourceCommand) => CapturedHostFingerprintIdentity)
    | undefined;
  assertQualification(seed: ProviderManagementProfile, candidate: RuntimeSourceCandidate): void;
  resolveRecipe(
    record: RuntimeSourceRecord,
    seed: ProviderManagementProfile,
    recipe: RuntimeMemberProfile
  ): RuntimeMemberProfile;
}

const held = (): never => {
  throw new ManagementCommandError('held');
};

/** Recover the exact pre-snapshot owner only while its original profile file still verifies. */
export function historicalDesktopOwnerPreimage(
  owner: DesktopBackendDescriptor['owners'][number]
): DesktopBackendDescriptor['owners'][number] | undefined {
  const snapshotPath = owner.profile.env.LEGACY_AGENT_HOST_PROFILE_PATH;
  const profileSha = owner.profile.env.LEGACY_AGENT_HOST_PROFILE_SHA256;
  if (
    !snapshotPath ||
    !profileSha ||
    basename(dirname(snapshotPath)) !== 'snapshots' ||
    basename(snapshotPath) !== `profile-${profileSha}.json`
  )
    return undefined;
  const legacyPath = join(dirname(dirname(snapshotPath)), 'host-profile.json');
  try {
    const stat = lstatSync(legacyPath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) return undefined;
    const bytes = readFileSync(legacyPath);
    if (createHash('sha256').update(bytes).digest('hex') !== profileSha) return undefined;
    return {
      ...owner,
      profile: {
        ...owner.profile,
        env: { ...owner.profile.env, LEGACY_AGENT_HOST_PROFILE_PATH: legacyPath },
      },
    };
  } catch {
    return undefined;
  }
}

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
  constructor() {
    super('held');
  }
}

export interface RuntimeSourceSeedProfile {
  owner: { ownerId: string; revision: string };
  teams: readonly { scope: RuntimeSourceTeamScope }[];
  management?: readonly ProviderManagementProfile[] | undefined;
}

/** The same private seed/grant predicate serves Host publication and independent Main admission. */
export function selectRuntimeSourceSeed(
  profile: RuntimeSourceSeedProfile,
  raw: RuntimeSourceGrant,
  retained = false
): ProviderManagementProfile {
  const unavailable = (): never => {
    if (retained) throw new RuntimeSourceUnavailable();
    throw new ManagementCommandError('conflict');
  };
  const grant = runtimeSourceInputGrantSchema.parse(raw);
  if (grant.ownerId !== profile.owner.ownerId || grant.ownerRevision !== profile.owner.revision)
    return unavailable();
  if (
    grant.teamScopes.some(
      (scope) =>
        !profile.teams.some(
          (team) =>
            team.scope.teamId === scope.teamId &&
            team.scope.projectId === scope.projectId &&
            team.scope.workspaceId === scope.workspaceId
        )
    )
  )
    return unavailable();
  const seeds =
    profile.management?.filter(
      (row) =>
        row.profileId === grant.profileId &&
        row.configRevision === grant.configRevision &&
        row.provider === grant.runtimeId
    ) ?? [];
  if (seeds.length > 1) throw new ManagementCommandError('conflict');
  const seed = seeds[0];
  if (!seed || (grant.projectPath !== null && grant.projectPath !== seed.cwd)) return unavailable();
  return seed;
}

/** Shared original Team/project association; a current source pointer supplies no authority. */
export function runtimeSourceGrantMatchesScope(
  grant: RuntimeSourceGrant,
  scope: RuntimeSourceTeamScope,
  projectPath: string
): boolean {
  return (
    (grant.projectPath === null || grant.projectPath === projectPath) &&
    (grant.teamScopes.some(
      (row) =>
        row.teamId === scope.teamId &&
        row.projectId === scope.projectId &&
        row.workspaceId === scope.workspaceId
    ) ||
      (scope.projectId === grant.contextId && scope.workspaceId === grant.contextId))
  );
}

export function assertRuntimeSourceScopeAvailable(
  profile: { creation?: { contextIds: readonly string[] } | undefined },
  grant: RuntimeSourceGrant,
  scope: RuntimeSourceTeamScope,
  projectPath: string
): void {
  if (!runtimeSourceGrantMatchesScope(grant, scope, projectPath)) held();
  if (
    !grant.teamScopes.some(
      (row) =>
        row.teamId === scope.teamId &&
        row.projectId === scope.projectId &&
        row.workspaceId === scope.workspaceId
    ) &&
    !profile.creation?.contextIds.includes(grant.contextId)
  )
    throw new RuntimeSourceUnavailable();
}

/** Aliases may repeat a scope; every other authority field and the exact scope set must match. */
export function sameRuntimeSourceGrantAuthority(
  a: RuntimeSourceGrant,
  b: RuntimeSourceGrant
): boolean {
  const normalize = ({ teamScopes, ...identity }: RuntimeSourceGrant) => ({
    ...identity,
    teamScopes: [
      ...new Set(
        teamScopes.map((scope) =>
          JSON.stringify([scope.teamId, scope.projectId, scope.workspaceId])
        )
      ),
    ].sort(),
  });
  return runtimeDigest(normalize(a)) === runtimeDigest(normalize(b));
}

/** Legacy verification is read-only; a new publication must use a prepared strong seed proof. */
export function originalRuntimeSourceSelectionDigest(
  saved: Pick<StoredRuntimeSourceCommand, 'selectionFingerprintKdf'>,
  grant: RuntimeSourceGrant,
  seed: ProviderManagementProfile,
  prepared?: PreparedRuntimeSourceSeeds,
  assertOriginal?: () => void
): string {
  if (saved.selectionFingerprintKdf === undefined) return runtimeDigest({ grant, seed });
  return (prepared ?? held())
    .current(seed, saved.selectionFingerprintKdf, assertOriginal)
    .selectionDigest(grant);
}

/** Original replay requires the same current private seed as well as intact recorded identity. */
export function readOriginalRuntimeSourcePublication(
  saved: StoredRuntimeSourceCommand,
  seedFor: (grant: RuntimeSourceGrant) => ProviderManagementProfile,
  prepared?: PreparedRuntimeSourceSeeds,
  candidate?: PreparedRuntimeSourceCandidate,
  assertOriginal?: () => void
): PublishRuntimeSource {
  const input = readStoredRuntimeSourcePublication(saved);
  const seed = seedFor(input.grant);
  if (
    saved.profileId !== seed.profileId ||
    saved.configRevision !== seed.configRevision ||
    saved.providerId !== seed.provider ||
    saved.selectionDigest !==
      originalRuntimeSourceSelectionDigest(saved, input.grant, seed, prepared, assertOriginal)
  )
    return held();
  if (Object.hasOwn(saved, 'sourceIdentity')) {
    const original = protectedRuntimeSourceInputSchema.parse(input);
    const proof = (prepared ?? held()).current(
      seed,
      original.sourceIdentity.fingerprintKdf,
      assertOriginal
    );
    if (
      !isDeepStrictEqual(
        PreparedRuntimeSourceSeed.prototype.candidateIdentity.call(
          proof,
          candidate ?? held(),
          original.grant,
          original.candidate
        ),
        original.sourceIdentity
      )
    )
      held();
  }
  return input;
}

export function captureRuntimeSourceRecipeOriginalInput(
  ports: RuntimeSourceRecipeCapturePorts,
  raw: RuntimeSourceRecipeSelection
): ConstructorParameters<typeof RuntimeSourceRecipeOriginal>[2] {
  const selection = runtimeSourceRecipeSelectionSchema.parse(raw);
  const runtime = ports.originalProfile.runtime;
  const account =
    selection.slot.kind === 'account-template'
      ? runtime?.accountTemplates?.[selection.slot.index]
      : undefined;
  if (selection.slot.kind === 'account-template' && account?.profileId !== selection.slot.profileId)
    held();
  const recipe =
    (selection.slot.kind === 'account-template'
      ? account?.template
      : (selection.slot.kind === 'member' ? runtime?.members : runtime?.providerTemplates)?.[
          selection.slot.index
        ]) ?? held();
  if (selection.slot.kind === 'member' && recipe.teamId !== selection.scope.teamId) held();
  const accountProfiles = (ports.originalProfile.management ?? []).filter(
    (row) => row.provider === recipe.provider && row.accountBinding === recipe.accountBinding
  );
  if (recipe.provider === 'opencode' && accountProfiles.length > 1) held();
  const accountProfileId =
    selection.slot.kind === 'account-template'
      ? account?.profileId
      : recipe.provider === 'opencode'
        ? accountProfiles[0]?.profileId
        : undefined;
  ports.assertCurrent();
  const history = ports.captureHistory();
  const choice = selection.selection;
  const record =
    choice.kind === 'current'
      ? selectCurrentRuntimeSourceRecord(
          history.index,
          selection.scope,
          selection.projectPath,
          recipe.provider,
          accountProfileId
        )
      : choice.kind === 'reference'
        ? history.index.records.find(
            (row) =>
              row.grant.targetId === choice.reference.sourceId &&
              row.revision === choice.reference.revision
          )
        : undefined;
  if (choice.kind === 'reference' && !record) held();
  if (
    record &&
    (record.grant.runtimeId !== recipe.provider ||
      (accountProfileId !== undefined && record.grant.profileId !== accountProfileId) ||
      !runtimeSourceGrantMatchesScope(record.grant, selection.scope, selection.projectPath))
  )
    held();
  if (record)
    assertRuntimeSourceScopeAvailable(
      ports.profile,
      record.grant,
      selection.scope,
      selection.projectPath
    );
  const reference = record
    ? { sourceId: record.grant.targetId, revision: record.revision }
    : undefined;
  const receipt = record
    ? (history.rows.find((row) => row.commandId === record.commandId) ?? held())
    : undefined;
  let seed: ProviderManagementProfile | undefined;
  if (record) {
    try {
      seed = structuredClone(selectRuntimeSourceSeed(ports.profile, record.grant, true));
    } catch (error) {
      if (!(error instanceof RuntimeSourceUnavailable)) throw error;
    }
  }
  // This shared guard has no current-pointer relation, caller cutoff or preparation seal.
  let selectedHeader: CapturedHostFingerprintIdentity | undefined;
  const stable = () => {
    history.assertCurrent();
    selectedHeader?.assertCurrent();
    if (
      record &&
      seed &&
      !isDeepStrictEqual(selectRuntimeSourceSeed(ports.profile, record.grant, true), seed)
    )
      held();
  };
  const assertSelection = () => {
    const current = history.assertCurrent();
    if (choice.kind === 'current') {
      const selected = selectCurrentRuntimeSourceRecord(
        current,
        selection.scope,
        selection.projectPath,
        recipe.provider,
        accountProfileId
      );
      if (!isDeepStrictEqual(selected, record)) held();
    }
  };
  const metadataCurrent = () => {
    stable();
    if (!record) return;
    if (!seed || !receipt || receipt.phase !== 'published' || receipt.resourceHeld)
      throw new RuntimeSourceUnavailable();
    if (receipt.selectionFingerprintKdf !== undefined) {
      selectedHeader ??= ports.captureOriginalFingerprintIdentity?.(receipt) ?? held();
      selectedHeader.assertCurrent();
      if (!isDeepStrictEqual(selectedHeader.value.fingerprintKdf, receipt.selectionFingerprintKdf))
        held();
    }
    ports.assertQualification(seed, record.candidate);
    stable();
    if (
      record.candidate.nativeCli &&
      !runtimeSourceNativeIdentityMatches(seed, record.candidate, receipt)
    )
      held();
  };
  const material =
    record && receipt && seed
      ? captureOriginalRuntimeSourceMaterial({
          receipt,
          grant: record.grant,
          candidate: record.candidate,
          seed,
          proofs: ports.proofs,
          assertOriginal: metadataCurrent,
        })
      : undefined;
  const qualified = () => {
    if (material) material.assertRecipeCurrent();
    else metadataCurrent();
  };
  const original: ConstructorParameters<typeof RuntimeSourceRecipeOriginal>[2] = {
    selection,
    recipe: structuredClone(recipe),
    reference,
    assertCurrent: assertSelection,
    assertOriginal: stable,
    assertMetadataCurrent: metadataCurrent,
    prepare: async (assertOperation) => {
      stable();
      assertOperation();
      metadataCurrent();
      if (record) await (material ?? held()).prepare(assertOperation);
      qualified();
      assertOperation();
      return qualified;
    },
    resolve: (selected) =>
      record && seed ? ports.resolveRecipe(record, seed, selected) : structuredClone(selected),
    assertHeader: (identity) => {
      metadataCurrent();
      identity.assertCurrent();
      if (selectedHeader && selectedHeader.value !== identity.value) held();
      metadataCurrent();
    },
  };
  original.assertCurrent();
  ports.assertCurrent();
  return original;
}

/**
 * A legacy target id also hashes the owner profile, so a changed Host profile publishes a new
 * target for the same slot while the previous pointer stays current. When every candidate is a
 * legacy record of one identical slot, the most recently published pointer is the current one.
 */
function newestLegacyRevision(records: RuntimeSourceRecord[]): RuntimeSourceRecord | undefined {
  const slot = ({ targetId: _targetId, ...grant }: RuntimeSourceGrant) => grant;
  const first = records[0]!;
  const same = records.every(
    (record) =>
      !('sourceAuthority' in record.grant) &&
      isDeepStrictEqual(slot(record.grant), slot(first.grant))
  );
  return same ? records[records.length - 1] : undefined;
}

/** Pure pointer selection; the real owner separately checks scope, history and material. */
export function selectCurrentRuntimeSourceRecord(
  index: ReturnType<FileRuntimeSourceIndex['read']>,
  scope: RuntimeSourceTeamScope,
  projectPath: string,
  provider: RuntimeMemberProfile['provider'],
  profileId?: string
): RuntimeSourceRecord | undefined {
  const available = index.current
    .map((pointer) => index.records.find((row) => row.revision === pointer.revision)!)
    .filter(
      (record) =>
        record.grant.runtimeId === provider &&
        (profileId === undefined || record.grant.profileId === profileId) &&
        runtimeSourceGrantMatchesScope(record.grant, scope, projectPath)
    );
  const project = available.filter((record) => record.grant.projectPath === projectPath);
  const selected = project.length
    ? project
    : available.filter((record) => record.grant.projectPath === null);
  if (selected.length > 1) return newestLegacyRevision(selected) ?? held();
  return selected[0];
}

function immutableSourceCommand(row: StoredRuntimeSourceCommand) {
  const {
    phase: _phase,
    resourceHeld: _held,
    nativeVersion: _native,
    seedNativeVersion: _seedNative,
    reason: _reason,
    ...original
  } = row;
  return original;
}

/** Not performance.now: fences must not depend on a clock that diagnostics may replace or freeze. */
const monotonicMs = (): number => Number(process.hrtime.bigint() / 1_000_000n);

/** How long an unchanged file-state signature keeps a validated history snapshot reusable. */
const HISTORY_MEMO_WINDOW_MS = 2000;

/** Last fully validated history and the file-state signature it was read under. Consumers treat it as immutable. */
export interface RuntimeSourceHistoryMemo {
  signature?: string | undefined;
  at?: number | undefined;
  value?:
    | { index: ReturnType<FileRuntimeSourceIndex['read']>; rows: StoredRuntimeSourceCommand[] }
    | undefined;
}

/** The actual owner retains structural custody even before any Header/material preparation. */
export function captureRuntimeSourceStructuralHistory(ports: {
  commands: {
    list(): Iterable<import('../management/commandRecords.js').StoredManagementCommand>;
    read(
      commandId: string
    ): import('../management/commandRecords.js').StoredManagementCommand | undefined;
  };
  read(): ReturnType<FileRuntimeSourceIndex['read']>;
  stateSignature?(): string | undefined;
  memo?: RuntimeSourceHistoryMemo;
  validatePublication(saved: StoredRuntimeSourceCommand): void;
  assertOriginal(): void;
  loseOriginal(): void;
}) {
  const read = () => {
    ports.assertOriginal();
    // An identical, just re-proven file state needs no second listing, decode and validation.
    // The signature is taken before and after the full read, so a snapshot is only kept when
    // the files did not change while it was being built.
    const before = ports.stateSignature?.();
    const memo = ports.memo;
    if (
      before !== undefined &&
      memo?.value !== undefined &&
      memo.signature === before &&
      monotonicMs() - (memo.at ?? 0) < HISTORY_MEMO_WINDOW_MS
    ) {
      ports.assertOriginal();
      return memo.value;
    }
    try {
      const rows = [...ports.commands.list()].filter(
        (row): row is StoredRuntimeSourceCommand => row.kind === 'runtime.source'
      );
      const index = ports.read();
      for (const row of rows) {
        if (!isDeepStrictEqual(ports.commands.read(row.commandId), row)) held();
        if (row.selectionFingerprintKdf !== undefined) ports.validatePublication(row);
        if (
          row.phase === 'published' &&
          !index.records.some(
            (record) => record.commandId === row.commandId && record.revision === row.revision
          )
        )
          held();
      }
      for (const record of index.records)
        if (!rows.some((row) => row.commandId === record.commandId)) held();
      ports.assertOriginal();
      const result = { index, rows };
      if (before !== undefined && memo !== undefined && ports.stateSignature?.() === before) {
        memo.signature = before;
        memo.at = monotonicMs();
        memo.value = result;
      }
      return result;
    } catch (error) {
      if (ports.memo) ports.memo.value = undefined;
      ports.loseOriginal();
      throw error;
    }
  };
  const frame = read();
  const assertCurrent = () => {
    const next = read();
    try {
      for (const record of frame.index.records)
        if (
          !isDeepStrictEqual(
            next.index.records.find((row) => row.commandId === record.commandId),
            record
          )
        )
          held();
      for (const row of frame.rows) {
        const current = next.rows.find((value) => value.commandId === row.commandId);
        if (
          !current ||
          !isDeepStrictEqual(immutableSourceCommand(current), immutableSourceCommand(row))
        )
          held();
        if (
          frame.index.records.some((record) => record.commandId === row.commandId) &&
          !isDeepStrictEqual(current, row)
        )
          held();
      }
      return next.index;
    } catch (error) {
      ports.loseOriginal();
      throw error;
    }
  };
  return { ...frame, assertCurrent };
}

/** Actual installed provenance plus the finite current authority relation, without material derivation. */
export function captureRuntimeSourceGrantAuthority(
  profile: TeamHostProfile,
  raw: RuntimeSourceGrant,
  readActualAuthority: () => RuntimeSourceInstallationView
) {
  const grant = protectedRuntimeSourceGrantSchema.parse(raw);
  const view = readActualAuthority();
  if (
    view.kind !== grant.sourceAuthority.kind ||
    profile.owner.ownerId !== grant.ownerId ||
    profile.owner.revision !== grant.ownerRevision ||
    grant.teamScopes.some(
      (scope) =>
        !profile.teams.some(
          (team) =>
            team.scope.teamId === scope.teamId &&
            team.scope.projectId === scope.projectId &&
            team.scope.workspaceId === scope.workspaceId
        )
    )
  )
    held();
  const owner = {
    ownerId: profile.owner.ownerId,
    profileId: profile.owner.profileId,
    storageRoot: profile.owner.storageRoot,
  };
  let authority: RuntimeSourceFamilyAuthority;
  if (view.kind === 'desktop') {
    const rows =
      view.descriptor.management?.filter(
        (row) =>
          row.owner.ownerId === grant.ownerId &&
          row.owner.revision === grant.ownerRevision &&
          row.runtimeId === 'opencode' &&
          row.contextId === grant.contextId &&
          row.projectPath === grant.projectPath &&
          row.profileId === grant.profileId
      ) ?? [];
    const row = rows[0];
    if (
      rows.length !== 1 ||
      !row ||
      row.profileId !== grant.profileId ||
      row.configRevision !== grant.configRevision
    )
      held();
    const actual = view.descriptor.handles
      .filter(
        (handle) =>
          handle.contextId === grant.contextId &&
          handle.owner.ownerId === grant.ownerId &&
          handle.owner.revision === grant.ownerRevision
      )
      .map((handle) => ({
        teamId: handle.scope.teamId,
        projectId: handle.scope.projectId,
        workspaceId: handle.scope.workspaceId,
      }));
    const scopes = (rows: RuntimeSourceGrant['teamScopes']) =>
      [
        ...new Set(rows.map((row) => JSON.stringify([row.teamId, row.projectId, row.workspaceId]))),
      ].sort();
    if (!isDeepStrictEqual(scopes(actual), scopes(grant.teamScopes))) held();
    authority = {
      version: 1,
      kind: 'desktop',
      owner,
      slot: {
        runtimeId: 'opencode',
        contextId: grant.contextId,
        projectPath: grant.projectPath,
        ...(row!.accountScoped ? { profileId: row!.profileId } : {}),
      },
    };
  } else {
    const matches = (profile.management ?? []).flatMap((row, index) =>
      row.provider === 'opencode' &&
      row.profileId === grant.profileId &&
      row.configRevision === grant.configRevision &&
      (grant.projectPath === null || grant.projectPath === row.cwd)
        ? [index]
        : []
    );
    if (matches.length !== 1) held();
    authority = {
      version: 1,
      kind: 'host-profile',
      owner,
      slot: { runtimeId: 'opencode', managementSlot: matches[0]!, profileId: grant.profileId },
    };
  }
  const address = runtimeSourceFamilyAddress(authority, {
    contextId: grant.contextId,
    projectPath: grant.projectPath,
  });
  if (address.sourceId !== grant.targetId) held();
  const original = structuredClone(raw);
  const assertCurrent = () => {
    readActualAuthority();
    if (!isDeepStrictEqual(raw, original)) held();
    readActualAuthority();
  };
  assertCurrent();
  return Object.freeze({ ...address, authority, grant, assertCurrent });
}

/** Complete actual old body is checked by its journal reader before entering this exact bridge. */
export function assertRuntimeSourceOriginalGrant(
  profile: TeamHostProfile,
  requested: RuntimeSourceGrant,
  original: RuntimeSourceGrant,
  readActualAuthority: () => RuntimeSourceInstallationView
): void {
  if ('sourceAuthority' in requested) {
    const authority = captureRuntimeSourceGrantAuthority(profile, requested, readActualAuthority);
    if (
      !('sourceAuthority' in original) &&
      !captureRuntimeSourceFamily(profile, requested, readActualAuthority).includes(original)
    )
      held();
    const comparison: RuntimeSourceGrant =
      'sourceAuthority' in original
        ? requested
        : (() => {
            const { sourceAuthority: _authority, ...grant } = requested;
            return { ...grant, targetId: original.targetId };
          })();
    if (!sameRuntimeSourceGrantAuthority(comparison, original)) held();
    authority.assertCurrent();
    return;
  }
  if (
    'sourceAuthority' in original ||
    !sameRuntimeSourceGrantAuthority(requested, original) ||
    profile.owner.ownerId !== requested.ownerId ||
    profile.owner.revision !== requested.ownerRevision ||
    requested.teamScopes.some(
      (scope) =>
        !profile.teams.some(
          (team) =>
            team.scope.teamId === scope.teamId &&
            team.scope.projectId === scope.projectId &&
            team.scope.workspaceId === scope.workspaceId
        )
    )
  )
    held();
}
/** Family membership is an original relation, independent of material eligibility and placement debt. */
export function captureRuntimeSourceFamily(
  profile: TeamHostProfile,
  requested: RuntimeSourceGrant,
  readActualAuthority: () => RuntimeSourceInstallationView
) {
  const current = captureRuntimeSourceGrantAuthority(profile, requested, readActualAuthority);
  const view = readActualAuthority();
  const owner = current.authority.owner;
  const familyFor = (original: RuntimeSourceGrant): string => {
    current.assertCurrent();
    if (original.runtimeId !== 'opencode' || original.ownerId !== profile.owner.ownerId) held();
    let authority: RuntimeSourceFamilyAuthority;
    if (view.kind === 'desktop') {
      if ('sourceAuthority' in original && original.sourceAuthority.kind !== 'desktop') held();
      const rows =
        view.descriptor.management?.filter(
          (row) =>
            row.owner.ownerId === original.ownerId &&
            row.owner.revision === original.ownerRevision &&
            row.runtimeId === 'opencode' &&
            row.contextId === original.contextId &&
            row.projectPath === original.projectPath &&
            row.profileId === original.profileId &&
            row.configRevision === original.configRevision
        ) ?? [];
      if (rows.length !== 1) held();
      if (!('sourceAuthority' in original)) {
        const historicalOwner = historicalDesktopOwnerPreimage(view.owner);
        if (
          legacyDesktopRuntimeSourceTargetId(rows[0]!, view.owner) !== original.targetId &&
          (!historicalOwner ||
            legacyDesktopRuntimeSourceTargetId(rows[0]!, historicalOwner) !== original.targetId)
        )
          held();
      }
      authority = {
        version: 1,
        kind: 'desktop',
        owner,
        slot: {
          runtimeId: 'opencode',
          contextId: original.contextId,
          projectPath: original.projectPath,
          ...(rows[0]!.accountScoped ? { profileId: original.profileId } : {}),
        },
      };
    } else {
      if ('sourceAuthority' in original && original.sourceAuthority.kind !== 'host-profile') held();
      const matches = (profile.management ?? []).flatMap((row, index) => {
        if (row.provider !== 'opencode' || row.profileId !== original.profileId) return [];
        const selected: RuntimeSourceFamilyAuthority = {
          version: 1,
          kind: 'host-profile',
          owner,
          slot: { runtimeId: 'opencode', managementSlot: index, profileId: row.profileId },
        };
        if ('sourceAuthority' in original)
          return runtimeSourceFamilyAddress(selected, {
            contextId: original.contextId,
            projectPath: original.projectPath,
          }).sourceId === original.targetId
            ? [selected]
            : [];
        return row.configRevision === original.configRevision &&
          (original.projectPath === null || original.projectPath === row.cwd)
          ? [selected]
          : [];
      });
      if (matches.length !== 1) held();
      authority = matches[0]!;
    }
    const address = runtimeSourceFamilyAddress(authority, {
      contextId: original.contextId,
      projectPath: original.projectPath,
    });
    if ('sourceAuthority' in original && address.sourceId !== original.targetId) held();
    current.assertCurrent();
    return address.familyId;
  };
  return Object.freeze({
    ...current,
    includes(original: RuntimeSourceGrant): boolean {
      if (original.runtimeId !== 'opencode') return false;
      return familyFor(original) === current.familyId;
    },
  });
}
