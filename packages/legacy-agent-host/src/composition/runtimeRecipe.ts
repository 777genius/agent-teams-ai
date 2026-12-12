import { runtimeAccountTemplateSlot, runtimeAccountTemplateProfileIdForRecipe } from './runtimeAccountTemplateView.js';
import {
  selectCurrentRuntimeSourceRecord,
  runtimeSourceGrantMatchesScope,
  assertRuntimeSourceScopeAvailable,
} from './runtimeSourceGrantAuthority.js';
import type { StoredRuntimeSourceCommand } from '../management/commandRecords.js';
import { sameRuntimeSourceGrantAuthority } from './runtimeSourceGrantAuthority.js';
import { sourceFailure, runtimeSourceRecipeIdentity } from './runtimeSourceProcessOrigin.js';
export {
  legacyRuntimeSourceProcessOrigin,
  runtimeSourceManagementOrigin,
} from './runtimeSourceProcessOrigin.js';
import type { RuntimeCaptureSource } from './runtimeCaptureSource.js';
import {
  runtimeSourcePublicationInputSchema,
  runtimeSourceNativeExecutableDigest,
} from './runtimeSourceContracts.js';
import { openCodeManagedPreferencesDigest } from './openCodeManagedPreferences.js';
import { providerManagementProfileSchema } from '../management/profile.js';
import { applyOpenCodeRuntimeSource } from './applyOpenCodeRuntimeSource.js';
import { qualifiedCodexProtocolRevision } from './runtimeSourceQualification.js';
import type {
  PublishRuntimeSource,
  RuntimeSourceGrant,
  RuntimeSourceSummary,
  runtimeSourcePublishInputSchema,
} from './runtimeSourceContracts.js';
import type { RuntimeSourceRecord } from '../adapters/profile/FileRuntimeSourceIndex.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { runtimeDigest } from '../runtime/identity.js';
import {
  protectedRuntimeSourceInputSchema,
  protectedRuntimeSourceGrantSchema,
  protectedRuntimeSourceFingerprint,
} from './runtimeSourceContracts.js';
import {
  readStoredRuntimeSourcePublication,
  readStoredProtectedRuntimeSourcePublication,
  runtimeSourcePublicationRecord,
  assertProtectedRuntimeSourcePredecessorRelation,
} from '../adapters/profile/FileRuntimeSourceIndex.js';
import type { ProtectedRuntimeSourceInput } from './runtimeSourceContracts.js';
import type { RuntimeSourcePublicationPorts } from './createRuntimeSourceMethods.js';
import type { RuntimeSourceCustody } from '../adapters/providers/RuntimeSourceNativeVersion.js';
import { assertRuntimeSourceQualification } from './verifyRuntimeSourceCandidate.js';
import {
  PreparedRuntimeSourceCandidate,
  assertOriginalRuntimeSourcePredecessor,
} from './PreparedRuntimeSourceSeed.js';
type PublishRuntimeSourceRequest = z.infer<typeof runtimeSourcePublishInputSchema>;
function sourceRequest(input: ProtectedRuntimeSourceInput): PublishRuntimeSource {
  const { sourceIdentity: _identity, predecessor: _predecessor, ...request } = input;
  return runtimeSourcePublicationInputSchema.parse(request);
}

function publicationPredecessor(
  state: RuntimeSourcePublicationPorts,
  input: PublishRuntimeSource,
  entry: RuntimeSourceCustody
) {
  const original = entry.receipt
    ? readStoredProtectedRuntimeSourcePublication(entry.receipt, entry.record)
    : undefined;
  if (original && !isDeepStrictEqual(sourceRequest(original), input)) sourceFailure('held');
  const frame = state.familyOriginals(input.grant);
  frame.assertReleased(input.commandId);
  const selected = original?.predecessor;
  const previous =
    selected && selected.kind !== 'seed'
      ? state
          .read()
          .records.find(
            (row) =>
              row.revision === selected.revision &&
              row.commandId === selected.commandId &&
              row.grant.targetId === selected.sourceId
          )
      : original
        ? undefined
        : frame.tail;
  if (original && original.predecessor.kind !== 'seed' && !previous) sourceFailure('held');
  return { original, previous };
}

/** Capture and qualify only the actual selected historical C before other material awaits. */
export async function prepareRuntimeSourcePredecessor(
  state: RuntimeSourcePublicationPorts,
  requested: PublishRuntimeSource,
  entry: RuntimeSourceCustody
): Promise<void> {
  state.assertOriginal(entry);
  if (
    !('sourceAuthority' in requested.grant) ||
    (entry.receipt && !Object.hasOwn(entry.receipt, 'sourceIdentity'))
  )
    return;
  const { previous } = publicationPredecessor(state, requested, entry);
  if (!previous || !('sourceIdentity' in previous)) return;
  const saved = state.commands.read(previous.commandId);
  if (
    !saved ||
    saved.kind !== 'runtime.source' ||
    saved.phase !== 'published' ||
    saved.resourceHeld
  )
    return sourceFailure('held');
  const input = readStoredProtectedRuntimeSourcePublication(saved, previous);
  const header = state.options.captureOriginalFingerprintIdentity?.(saved) ?? sourceFailure('held');
  const stable = () => {
    state.assertOriginal(entry, true);
    header.assertCurrent();
    if (
      !isDeepStrictEqual(state.commands.read(saved.commandId), saved) ||
      !isDeepStrictEqual(
        state.read(true).records.find((row) => row.commandId === previous.commandId),
        previous
      ) ||
      !isDeepStrictEqual(header.value.fingerprintKdf, input.sourceIdentity.fingerprintKdf)
    )
      sourceFailure('held');
    state.assertOriginal(entry, true);
  };
  stable();
  if (entry.predecessorMaterial) {
    if (!isDeepStrictEqual(entry.predecessorMaterial.input, input)) sourceFailure('held');
    entry.predecessorMaterial.assertCurrent();
    return;
  }
  const retained = [...state.checks].find(
    (row) => row.commandId === previous.commandId && row.sourceMaterial
  );
  const material = retained?.sourceMaterial;
  if (retained && material) {
    const assertCurrent = () => {
      stable();
      state.assertOriginal(retained, true);
      if (
        !isDeepStrictEqual(material.input, input) ||
        !isDeepStrictEqual(
          material.seed.candidateIdentity(material.candidate, input.grant, input.candidate),
          input.sourceIdentity
        )
      )
        sourceFailure('held');
    };
    assertCurrent();
    entry.predecessorMaterial = Object.freeze({ input, assertCurrent });
    return;
  }
  const candidate = await PreparedRuntimeSourceCandidate.prepareOriginalPredecessor(
    input,
    header,
    stable,
    () => state.assertOriginal(entry)
  );
  const assertCurrent = () => {
    stable();
    assertOriginalRuntimeSourcePredecessor(candidate, input, header);
    stable();
  };
  assertCurrent();
  entry.predecessorMaterial = Object.freeze({ input, assertCurrent });
}

/** Same publication custody retains the actual selected candidate proof and exact predecessor. */
export async function prepareRuntimeSourcePublicationIdentity(
  state: RuntimeSourcePublicationPorts,
  requested: PublishRuntimeSource,
  seed: ProviderManagementProfile,
  entry: RuntimeSourceCustody
) {
  const fail = (): never => sourceFailure('held');
  state.assertOriginal(entry);
  let input = requested;
  const prior = entry.receipt;
  if (prior && !Object.hasOwn(prior, 'sourceIdentity') && 'sourceAuthority' in requested.grant) {
    const original = prior.publicationJson
      ? readStoredRuntimeSourcePublication(prior, entry.record)
      : entry.record
        ? {
            grant: entry.record.grant,
            commandId: prior.commandId,
            expectedRevision: prior.expectedRevision,
            candidate: entry.record.candidate,
            ...(entry.record.intent ? { intent: entry.record.intent } : {}),
          }
        : fail();
    state.assertOriginalGrant(requested.grant, original.grant);
    if (!isDeepStrictEqual({ ...requested, grant: original.grant }, original)) fail();
    input = original;
  }
  if (!('sourceAuthority' in input.grant)) {
    if (
      prior &&
      prior.selectionDigest !==
        state.preparation.current(seed, input.grant).selectionDigest(input.grant)
    )
      fail();
    const selection = {
      previousRevision: input.expectedRevision,
      commandId: input.commandId,
      grant: input.grant,
      candidate: input.candidate,
      ...(input.intent ? { intent: input.intent } : {}),
    };
    return {
      input,
      fingerprint: runtimeDigest(input),
      assertCurrent: () => state.assertOriginal(entry),
      record: { ...selection, revision: runtimeDigest(selection) },
    };
  }
  const { original, previous } = publicationPredecessor(state, input, entry);
  const predecessor: ProtectedRuntimeSourceInput['predecessor'] =
    original?.predecessor ??
    (previous
      ? 'sourceIdentity' in previous
        ? {
            kind: 'protected',
            sourceId: previous.grant.targetId,
            revision: previous.revision,
            commandId: previous.commandId,
          }
        : (() => {
            const saved = state.commands.read(previous.commandId);
            if (
              !saved ||
              saved.kind !== 'runtime.source' ||
              saved.phase !== 'published' ||
              saved.resourceHeld
            )
              return fail();
            state.assertOriginalGrant(input.grant, previous.grant);
            if (
              saved.selectionDigest !==
              state.preparation.current(seed, previous.grant).selectionDigest(previous.grant)
            )
              fail();
            assertRuntimeSourceQualification(seed, previous.candidate);
            if (
              previous.candidate.nativeCli &&
              !runtimeSourceNativeIdentityMatches(seed, previous.candidate, saved)
            )
              fail();
            return {
              kind: 'legacy' as const,
              sourceId: previous.grant.targetId,
              revision: previous.revision,
              commandId: previous.commandId,
              algorithm:
                saved.selectionFingerprintKdf === undefined
                  ? ('raw-seed-v1' as const)
                  : ('protected-seed-v2' as const),
            };
          })()
      : { kind: 'seed' });
  const proof = state.preparation.current(seed, input.grant);
  if (!entry.sourceMaterial) {
    const captured = structuredClone(input);
    const stable = () => {
      state.assertOriginal(entry, true);
      // Published material proves its own candidate; live placement still checks the predecessor.
      if (
        !entry.record ||
        entry.receipt?.phase !== 'published' ||
        entry.receipt.resourceHeld !== false
      )
        entry.predecessorMaterial?.assertCurrent();
      proof.assertCurrent();
      if (!isDeepStrictEqual(input, captured)) fail();
      state.assertOriginal(entry, true);
    };
    const candidate = await proof.prepareCandidate(
      protectedRuntimeSourceGrantSchema.parse(input.grant),
      input.candidate,
      stable,
      () => state.assertOriginal(entry)
    );
    state.assertOriginal(entry);
    const value = protectedRuntimeSourceInputSchema.parse({
      ...input,
      predecessor,
      sourceIdentity: proof.candidateIdentity(
        candidate,
        protectedRuntimeSourceGrantSchema.parse(input.grant),
        input.candidate
      ),
    });
    entry.sourceMaterial = Object.freeze({ seed: proof, candidate, input: value });
  }
  const material = entry.sourceMaterial;
  const assertCurrent = () => {
    state.assertSourceReleased(input.grant.targetId, input.commandId);
    entry.predecessorMaterial?.assertCurrent();
    material.seed.assertMatches(seed, proof.fingerprintKdf);
    if (
      !isDeepStrictEqual(sourceRequest(material.input), input) ||
      !isDeepStrictEqual(material.input.predecessor, predecessor) ||
      !isDeepStrictEqual(
        material.seed.candidateIdentity(
          material.candidate,
          material.input.grant,
          material.input.candidate
        ),
        material.input.sourceIdentity
      ) ||
      (original && !isDeepStrictEqual(original, material.input))
    )
      fail();
    assertProtectedRuntimeSourcePredecessorRelation(
      material.input,
      previous
        ? {
            record: previous,
            receipt: state.commands.read(previous.commandId),
          }
        : undefined
    );
    state.assertOriginal(entry);
  };
  assertCurrent();
  return {
    input: material.input,
    assertCurrent,
    fingerprint: protectedRuntimeSourceFingerprint(material.input),
    record: runtimeSourcePublicationRecord(material.input),
  };
}

import { PreparedRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import { RetainedRuntimeRecipeOriginal } from './RetainedRuntimeRecipeOriginal.js';
import { effectId } from '../team/identity.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { runtimeMemberProfileSchema } from './runtimeProfile.js';
import {
  RuntimeSourceUnavailable,
  runtimeSourceNativeIdentityMatches,
} from './runtimeSourceGrantAuthority.js';
import type { RuntimeMemberProfile, RuntimeProfile } from './runtimeProfile.js';
import type { TeamMemberSettings } from '../team/rosterContracts.js';
import type {
  RuntimeRecipeSources,
  RuntimeSourceReference,
  RuntimeSourceTeamScope,
} from './runtimeSourceContracts.js';

export type RuntimeRecipeTemplateIdentity =
  | PreparedRuntimeRecipeTemplates
  | RetainedRuntimeRecipeOriginal;

export const runtimeProviderId = (profile: RuntimeMemberProfile) =>
  profile.provider === 'claude' ? 'anthropic' : profile.provider;

/** A missing reference is the original seed, including after the current selection changes. */
export function resolveCapturedRuntimeRecipe(
  recipe: RuntimeMemberProfile,
  reference: RuntimeSourceReference | undefined,
  scope: RuntimeSourceTeamScope | undefined,
  projectPath: string,
  sources?: RuntimeRecipeSources
): RuntimeMemberProfile {
  if (!reference) return recipe;
  if (!sources || !scope) throw new TeamLaunchError('hold', 'runtime-source-unavailable');
  return sources.resolveRecipe(reference, scope, projectPath, recipe);
}

function selectRecipe(
  runtime: RuntimeProfile | undefined,
  teamId: string,
  memberId: string,
  providerId?: TeamMemberSettings['providerId'],
  restoring = false
): { recipe: RuntimeMemberProfile; usesTemplate: boolean } {
  const exact =
    runtime?.members.filter((row) => row.teamId === teamId && row.memberId === memberId) ?? [];
  if (exact.length > 1) throw new TeamLaunchError('invalid', 'runtime-recipe-ambiguous');
  const existing = exact[0];
  if (existing && (providerId === undefined || providerId === runtimeProviderId(existing)))
    return { recipe: existing, usesTemplate: false };
  const templates =
    runtime?.providerTemplates?.filter((row) => runtimeProviderId(row) === providerId) ?? [];
  if (templates.length > 1) throw new TeamLaunchError('invalid', 'runtime-template-ambiguous');
  const template = templates[0];
  if (!template) {
    if (restoring) throw new RuntimeSourceUnavailable();
    throw new TeamLaunchError(
      'invalid',
      existing ? 'runtime-recipe-provider-unconfigured' : 'runtime-recipe-unconfigured'
    );
  }
  if (template.provider === 'opencode' && template.nativeSessionId !== undefined)
    throw new TeamLaunchError('invalid', 'runtime-template-session-unconfigured');
  return { recipe: template, usesTemplate: true };
}

/** Pure selection facts only. The actual resolver still requires a nominal proof for a template. */
export function runtimeRecipeSelection(
  runtime: RuntimeProfile | undefined,
  teamId: string,
  memberId: string,
  providerId?: TeamMemberSettings['providerId'],
  restoring = false
): { providerId: NonNullable<TeamMemberSettings['providerId']>; usesTemplate: boolean } {
  const selected = selectRecipe(runtime, teamId, memberId, providerId, restoring);
  return { providerId: runtimeProviderId(selected.recipe), usesTemplate: selected.usesTemplate };
}

/** Pure original slot projection before any selected preparation; it issues no material proof. */
export function runtimeRecipeRawSelection(
  runtime: RuntimeProfile | undefined,
  teamId: string,
  memberId: string,
  providerId?: TeamMemberSettings['providerId'],
  restoring = false
): {
  slot: import('./runtimeSourceContracts.js').RuntimeSourceRecipeSelection['slot'];
  recipe: RuntimeMemberProfile;
  usesTemplate: boolean;
} {
  const selected = selectRecipe(runtime, teamId, memberId, providerId, restoring);
  const rows = selected.usesTemplate ? runtime?.providerTemplates : runtime?.members;
  const index = rows?.indexOf(selected.recipe) ?? -1;
  if (index < 0) throw new TeamLaunchError('hold', 'runtime-recipe-original');
  return {
    slot: selected.usesTemplate ? runtimeAccountTemplateSlot(runtime?.providerTemplates, index) : { kind: 'member', index },
    recipe: structuredClone(selected.recipe),
    usesTemplate: selected.usesTemplate,
  };
}

/** Private BASE comparison only; this does not derive or authorize a runnable Runtime profile. */
export function runtimeRecipeBaseAssociation(
  runtime: RuntimeProfile | undefined,
  teamId: string,
  memberId: string,
  providerId?: TeamMemberSettings['providerId'],
  restoring = false
): Readonly<{ kind: 'member' | 'template'; recipeIdentity: string }> {
  const selected = selectRecipe(runtime, teamId, memberId, providerId, restoring);
  return Object.freeze({
    kind: selected.usesTemplate ? 'template' : 'member',
    recipeIdentity: runtimeSourceRecipeIdentity(selected.recipe),
  });
}

/** Host-only recipe selection. A member's account never becomes another member's default. */
export function resolveRuntimeRecipe(
  runtime: RuntimeProfile | undefined,
  teamId: string,
  memberId: string,
  providerId?: TeamMemberSettings['providerId'],
  restoring = false,
  templateIdentity?: RuntimeRecipeTemplateIdentity
): RuntimeMemberProfile {
  const selected = selectRecipe(runtime, teamId, memberId, providerId, restoring);
  if (!selected.usesTemplate) return structuredClone(selected.recipe);
  const template = selected.recipe;
  let fingerprint: string;
  if (RetainedRuntimeRecipeOriginal.is(templateIdentity))
    fingerprint = templateIdentity.fingerprint(teamId, memberId, template);
  else if (PreparedRuntimeRecipeTemplates.is(templateIdentity))
    fingerprint = templateIdentity.fingerprint(template);
  else throw new TeamLaunchError('hold', 'runtime-template-unprepared');
  const selection = effectId('runtime-template', teamId, memberId, fingerprint);
  return runtimeMemberProfileSchema.parse({
    ...structuredClone(template),
    teamId,
    memberId,
    principalId: `agent:${selection}`,
    sessionId: effectId('session', selection),
    configRevision: `template-${selection}`,
  });
}

/** Existing recipe projection after the caller has qualified this exact record and seed. */
export function resolveRuntimeSourceRecipe(
  record: RuntimeSourceRecord,
  seed: ProviderManagementProfile,
  recipe: RuntimeMemberProfile
): RuntimeMemberProfile {
  if (seed.provider !== recipe.provider || seed.executable.sha256 !== recipe.executable.sha256)
    throw new RuntimeSourceUnavailable();
  if (
    recipe.provider === 'opencode' &&
    seed.provider === 'opencode' &&
    ((recipe.nativeGeneration ?? 'v1') !== (seed.nativeGeneration ?? 'v1') ||
      recipe.embedded?.manifestSha256 !== seed.embedded?.manifestSha256)
  )
    throw new RuntimeSourceUnavailable();
  return runtimeMemberProfileSchema.parse({
    ...(recipe.provider === 'opencode'
      ? applyOpenCodeRuntimeSource(recipe, record.candidate)
      : structuredClone(recipe)),
    ...(recipe.provider === 'codex' && record.candidate.nativeCli
      ? { protocolRevision: record.candidate.nativeCli.version }
      : {}),
    ...(recipe.provider === 'claude' && record.candidate.claudeConnection
      ? { claudeConnection: record.candidate.claudeConnection } : {}),
    executable: record.candidate.executable,
    ...(seed.provider === 'codex'
      ? {
          protocolRevision: qualifiedCodexProtocolRevision(
            record.candidate.nativeCli?.version ?? seed.protocolRevision
          ),
        }
      : {}),
  });
}

/** Pure assembly after the owner has selected the exact original predecessor. */
export function assembleRuntimeSourcePublication(
  input: PublishRuntimeSourceRequest,
  seed: ProviderManagementProfile,
  previous?: RuntimeSourceRecord
): PublishRuntimeSource {
  if ('candidate' in input) return input;
  const selection = input.nativeSelection;
  const embedded = selection.embedded ?? previous?.candidate.embedded;
  // Replay inherits only the original expected revision; current is never a repair/default source.
  return runtimeSourcePublicationInputSchema.parse({
    grant: input.grant,
    commandId: input.commandId,
    expectedRevision: input.expectedRevision,
    candidate: {
      sourceKind: selection.sourceKind,
      executable:
        seed.provider === 'opencode' && seed.nativeGeneration === 'v2'
          ? (previous?.candidate.executable ?? seed.executable)
          : selection.nativeCli.executable,
      ...(embedded ? { embedded } : {}),
      nativeCli: selection.nativeCli,
      ...(previous?.candidate.claudeConnection
        ? { claudeConnection: previous.candidate.claudeConnection } : {}),
      ...(previous?.candidate.openCodeConfiguration
        ? { openCodeConfiguration: previous.candidate.openCodeConfiguration }
        : {}),
      ...(previous?.candidate.openCodeDefault
        ? { openCodeDefault: previous.candidate.openCodeDefault }
        : {}),
      ...(previous?.candidate.openCodePreferences
        ? { openCodePreferences: previous.candidate.openCodePreferences }
        : {}),
    },
  });
}

/** Pure public projection; the caller retains seed/original qualification. */
export function summarizeRuntimeSource(
  grant: RuntimeSourceGrant,
  seed: ProviderManagementProfile,
  record: RuntimeSourceRecord | undefined,
  initialRevision: () => string
): RuntimeSourceSummary {
  return {
    sourceId: grant.targetId,
    revision: record?.revision ?? initialRevision(),
    profileId: record ? `runtime-source:${record.revision}` : seed.profileId,
    configRevision: record ? `runtime-source:${record.revision}` : seed.configRevision,
    sourceKind: record?.candidate.sourceKind ?? 'captured',
    ...(seed.provider === 'codex'
      ? {
          nativeExecutableDigest: runtimeSourceNativeExecutableDigest(
            record?.candidate.executable ?? seed.executable
          ),
        }
      : {}),
    ...(record?.candidate.openCodePreferences
      ? {
          preferencesDigest: openCodeManagedPreferencesDigest(record.candidate.openCodePreferences),
        }
      : {}),
    ...(record?.candidate.claudeConnection ? { claudeConnection: record.candidate.claudeConnection } : {}),
    ...(record?.candidate.nativeCli ? { cliVersion: record.candidate.nativeCli.version } : {}),
    ...(seed.provider === 'opencode'
      ? {
          nativeGeneration: seed.nativeGeneration ?? 'v1',
          ...(seed.embedded ? { engineVersion: seed.embedded.version } : {}),
        }
      : {}),
  };
}

/** Pure projection after the owner has qualified this exact record and seed. */
export function runtimeSourceManagementProfile(
  record: RuntimeSourceRecord,
  seed: ProviderManagementProfile,
  selected: RuntimeSourceSummary
): ProviderManagementProfile {
  return providerManagementProfileSchema.parse({
    ...(seed.provider === 'opencode'
      ? applyOpenCodeRuntimeSource(seed, record.candidate)
      : structuredClone(seed)),
    ...(seed.provider === 'codex' && record.candidate.nativeCli
      ? { protocolRevision: record.candidate.nativeCli.version }
      : {}),
    ...(seed.provider === 'claude' && record.candidate.claudeConnection
      ? { claudeConnection: record.candidate.claudeConnection } : {}),
    profileId: selected.profileId,
    configRevision: selected.configRevision,
    executable: record.candidate.executable,
    ...(seed.provider === 'codex'
      ? {
          protocolRevision: qualifiedCodexProtocolRevision(
            record.candidate.nativeCli?.version ?? seed.protocolRevision
          ),
        }
      : {}),
  });
}

/** Pure capture workspace validation shares the existing recipe refusal contract. */
function refuseCapture(reason: string): never {
  throw new TeamLaunchError('invalid', reason);
}

export function runtimeCaptureCwd(
  source: {
    savedSettings: RuntimeCaptureSource['savedSettings'];
    worktrees?: RuntimeCaptureSource['worktrees'];
  },
  member: {
    memberId: string;
    role: 'lead' | 'member';
    settings: RuntimeCaptureSource['members'][number]['settings'];
  }
): string {
  return (
    source.worktrees?.find((row) => row.memberIds.includes(member.memberId))?.plan.targetPath ??
    (member.role === 'lead'
      ? source.savedSettings.cwd
      : (member.settings.cwd ?? source.savedSettings.cwd))
  );
}

export function validateWorktreeMembers(source: RuntimeCaptureSource): void {
  const expected = source.members.filter(
    (member) =>
      member.settings.isolation === 'worktree' ||
      (source.savedSettings.worktree &&
        (member.role === 'lead' || member.settings.cwd === undefined))
  );
  const actual = source.worktrees?.flatMap((row) => row.memberIds) ?? [];
  if (actual.length && source.worktreeBindings?.length !== source.worktrees?.length)
    refuseCapture('worktree-bindings-unprepared');
  if (
    actual.length !== expected.length ||
    expected.some((member) => !actual.includes(member.memberId))
  )
    refuseCapture('worktree-capture-unprepared');
  for (const row of source.worktrees ?? [])
    if (
      row.memberIds.some(
        (id) =>
          source.members.find((member) => member.memberId === id)?.settings.isolation === 'worktree'
      ) &&
      row.memberIds.length !== 1
    )
      refuseCapture('member-worktree-capture-invalid');
}

/** Resolve only the actual historical grant; fresh OpenCode must use its installed source family. */
export function bindLegacyRuntimeSourceGrant(
  state: RuntimeSourcePublicationPorts,
  grant: RuntimeSourceGrant,
  commandId?: string
): RuntimeSourceGrant {
  let preparing: RuntimeSourceGrant | undefined;
  for (const entry of state.checks) {
    if (
      commandId === undefined
        ? entry.grant.targetId !== grant.targetId
        : entry.commandId !== commandId
    )
      continue;
    if (!sameRuntimeSourceGrantAuthority(entry.grant, grant)) sourceFailure('conflict');
    state.assertOriginal(entry);
    if (entry.commandId === commandId) preparing = entry.grant;
  }
  state.seed(grant);
  const retained = state
    .read()
    .records.find((record) => record.grant.targetId === grant.targetId)?.grant;
  const command = commandId === undefined ? undefined : state.commands.read(commandId);
  if (command && command.kind !== 'runtime.source') return sourceFailure('conflict');
  let original =
    preparing ??
    (command?.publicationJson ? readStoredRuntimeSourcePublication(command).grant : retained);
  if (
    original &&
    retained &&
    command &&
    (command.phase !== 'held' || command.resourceHeld) &&
    runtimeDigest(original) !== runtimeDigest(retained)
  )
    return sourceFailure('held');
  if (!original) {
    const unfinished = [...state.commands.list()].filter(
      (row): row is StoredRuntimeSourceCommand =>
        row.kind === 'runtime.source' &&
        row.sourceId === grant.targetId &&
        row.phase !== 'published' &&
        (row.phase !== 'held' || row.resourceHeld)
    );
    if (unfinished.length > 1) return sourceFailure('held');
    if (unfinished[0]) original = readStoredRuntimeSourcePublication(unfinished[0]).grant;
  }
  if (!original) {
    if (grant.runtimeId === 'opencode') sourceFailure('held');
    return grant;
  }
  if (!sameRuntimeSourceGrantAuthority(original, grant)) return sourceFailure('conflict');
  return original;
}

/** Explicit compatibility projection after the existing owner initialization. */
export function legacyRetainedManagementProfiles(
  state: RuntimeSourcePublicationPorts
): ProviderManagementProfile[] {
  state.preparation.assertInitialized();
  return state.read().records.flatMap((record) => {
    try {
      return [state.managementProfile(record)];
    } catch (error) {
      if (!(error instanceof RuntimeSourceUnavailable)) throw error;
      return [];
    }
  });
}

export { retainedRuntimeSourceManagementState } from './verifyRuntimeSourceCandidate.js';

/** Current pointer selection for the explicitly initialized compatibility route. */
export function currentRuntimeSourceRecipeReference(
  state: RuntimeSourcePublicationPorts,
  scope: RuntimeSourceTeamScope,
  projectPath: string,
  recipe: RuntimeMemberProfile
): RuntimeSourceReference | undefined {
  state.preparation.assertInitialized();
  const record = selectCurrentRuntimeSourceRecord(
    state.read(),
    scope,
    projectPath,
    recipe.provider,
    runtimeAccountTemplateProfileIdForRecipe(state.profile, recipe)
  );
  if (record)
    readLegacyRuntimeSourceRecipe(
      state,
      { sourceId: record.grant.targetId, revision: record.revision },
      scope,
      projectPath
    );
  return record ? { sourceId: record.grant.targetId, revision: record.revision } : undefined;
}

/** The same actual record and source scope checks serve reference validation and resolution. */
export function readLegacyRuntimeSourceRecipe(
  state: RuntimeSourcePublicationPorts,
  reference: RuntimeSourceReference,
  scope: RuntimeSourceTeamScope,
  projectPath: string
) {
  state.preparation.assertInitialized();
  const record = state
    .read()
    .records.find(
      (row) => row.grant.targetId === reference.sourceId && row.revision === reference.revision
    );
  if (!record || !runtimeSourceGrantMatchesScope(record.grant, scope, projectPath))
    sourceFailure('held');
  const seed = state.retainedSeed(record);
  assertRuntimeSourceScopeAvailable(state.profile, record.grant, scope, projectPath);
  return { record, seed };
}

/** Intent equality only; the owner separately retains the complete original RPC and performs admission. */
export function captureRuntimeSourcePendingIntent(
  state: RuntimeSourcePublicationPorts,
  input: PublishRuntimeSourceRequest
): PublishRuntimeSource {
  if ('candidate' in input) return structuredClone(input);
  const records =
    'sourceAuthority' in input.grant
      ? state.familyOriginals(input.grant).records
      : state.read().records;
  const previous = records.find(
    (row) =>
      row.revision === input.expectedRevision &&
      (row.grant.targetId === input.grant.targetId ||
        ('sourceAuthority' in input.grant &&
          row.grant.contextId === input.grant.contextId &&
          row.grant.projectPath === input.grant.projectPath))
  );
  return assembleRuntimeSourcePublication(input, state.seed(input.grant), previous);
}
