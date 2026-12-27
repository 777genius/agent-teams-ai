import { initialContextDigest } from '../team-launch/context.js';
import { memberInitialInstructions } from './TeamLaunchComposition.js';
import { runtimeMemberProfileSchema } from './runtimeProfile.js';
import { liveRuntimeCaptureSchema } from './liveRuntimeCaptureSchema.js';
import type { LiveRuntimeCapture, LiveRuntimeCaptureSeed } from './liveRuntimeCaptureSchema.js';
import type { RuntimeRecipeSources } from './runtimeSourceContracts.js';

const held = (reason = 'live-roster-capture'): never => {
  throw new TeamLaunchError('hold', reason);
};

import { capturedRuntimeMcpReferencesSchema } from './capturedRuntimeMcpReferences.js';
import { z } from 'zod';
import { isAbsolute } from 'node:path';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { effectId } from '../team/identity.js';
import { memberSettingsSchema, savedTeamSettingsSchema } from '../team/rosterSchema.js';
import { runtimeDigest, normalizeBinding } from '../runtime/identity.js';
import { profileDigestIdentitySchema, sameProfileDigestPair, validProfileDigestPairs } from '../management/commandIdentity.js';
import { PreparedRuntimeProfileIdentity } from './PreparedRuntimeRecipeTemplates.js';
import { captureRuntimeExtraArgs } from './runtimeExtraArgs.js';
import { resolveRuntimeRecipe, resolveCapturedRuntimeRecipe } from './runtimeRecipe.js';
import type { RuntimeRecipeTemplateIdentity } from './runtimeRecipe.js';
import { assertRuntimeTemplateIdentity, captureRuntimeTemplateIdentity, runtimeTemplateIdentitySchema } from './runtimeTemplateIdentity.js';
import { RuntimeSourceUnavailable } from './runtimeSourceGrantAuthority.js';
import { compileRuntimeMemberProfile, runtimeCaptureSourceSchema } from './runtimeCaptureSource.js';
import { loadCapturedRuntimeMcpRecipe, validateCapturedRuntimeMcpRecipe } from './capturedRuntimeMcpRecipes.js';
import type { HostedTeam } from './MemberEntry.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { ExpectedLaunchMember } from '../team-launch/contracts.js';
import type { TeamSavedSettings } from '../team/rosterContracts.js';
import type { NativeMemberCreationInput, NativeMemberCreationView } from '../team/nativeMemberCreationContracts.js';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const id = z.string().min(1).max(256);
export const nativeMemberRuntimeCaptureSchema = z
  .object({
    schemaVersion: z.literal(1),
    templateIdentity: runtimeTemplateIdentitySchema.optional(),
    commandId: id,
    configurationRevision: hash,
    launchId: id,
    savedSettings: savedTeamSettingsSchema.refine((settings) => isAbsolute(settings.cwd)),
    leadProvider: z.enum(['anthropic', 'codex', 'opencode']),
    member: z
      .object({
        memberId: id,
        name: id,
        role: z.literal('member'),
        settings: memberSettingsSchema,
      })
      .strict(),
    mcpRecipeReference: capturedRuntimeMcpReferencesSchema.element,
    recipeDigest: hash,
    recipeIdentity: profileDigestIdentitySchema.optional(),
  })
  .strict()
  .refine(validProfileDigestPairs);
export type NativeMemberRuntimeCapture = z.infer<typeof nativeMemberRuntimeCaptureSchema>;

export interface NativeMemberProfileProofs {
  base: PreparedRuntimeProfileIdentity;
  recipe: PreparedRuntimeProfileIdentity;
  compiled: PreparedRuntimeProfileIdentity;
}

/** The exact settings of one roster revision; a launch keeps those it was captured with. */
function publishedSettings(team: HostedTeam, revision: string): Pick<HostedTeam['definition'], 'savedSettings'> {
  const savedSettings = team.owner.nativeRoster.savedSettingsAt(revision, team.definition.savedSettings);
  return savedSettings === undefined ? {} : { savedSettings };
}

/** A lead-only restart changes the model and effort that new members inherit after a launch's capture. */
export function inheritedLeadSettings(captured: TeamSavedSettings, current: TeamSavedSettings): TeamSavedSettings {
  const settings = structuredClone(captured);
  delete settings.model;
  delete settings.effort;
  return { ...settings, ...(current.model === undefined ? {} : { model: current.model }),
    ...(current.effort === undefined ? {} : { effort: current.effort }) };
}

/** Canonical team root is immutable capture data. Lead worktree cwd is never a fallback. */
export function nativeMemberCaptureSource(
  team: HostedTeam,
  input: NativeMemberCreationInput,
  expected: NativeMemberCreationView,
  leadProvider: NativeMemberRuntimeCapture['leadProvider'],
  templates?: RuntimeRecipeTemplateIdentity
) {
  const original =
    team.capture === undefined ? undefined : runtimeCaptureSourceSchema.safeParse(team.capture);
  if (original && !original.success) throw new TeamLaunchError('hold', 'native-member-capture');
  if (!original && team.configurationRevision !== undefined)
    throw new TeamLaunchError('hold', 'native-member-capture');
  const captured = original?.success ? original.data.savedSettings : team.definition.savedSettings;
  // This member's own row may not be written yet; its admitted revision has the same settings.
  const current = team.owner.nativeRoster.savedSettingsAt(input.expectedRosterRevision, captured);
  const savedSettings = captured && current && inheritedLeadSettings(captured, current);
  if (!savedSettings || !isAbsolute(savedSettings.cwd))
    throw new TeamLaunchError('hold', 'native-member-workspace');
  const { name, ...settings } = input.member;
  const templateIdentity = captureRuntimeTemplateIdentity(templates);
  return {
    schemaVersion: 1 as const,
    ...(templateIdentity ? { templateIdentity } : {}),
    commandId: input.commandId,
    configurationRevision: expected.revision,
    launchId: team.launchId ?? team.definition.scope.runId,
    savedSettings: structuredClone(savedSettings),
    leadProvider,
    member: {
      memberId: expected.memberId,
      name,
      role: 'member' as const,
      settings,
    },
  };
}

/** Only trusted private templates select account/env/executable. New native members share canonical root. */
export function nativeMemberBaseRecipe(
  profile: TeamHostProfile,
  teamId: string,
  source: Omit<
    NativeMemberRuntimeCapture,
    'mcpRecipeReference' | 'recipeDigest' | 'recipeIdentity'
  >,
  restoring = false,
  templates?: RuntimeRecipeTemplateIdentity
) {
  assertRuntimeTemplateIdentity(source.templateIdentity, templates);
  const recipe = resolveRuntimeRecipe(
    profile.runtime,
    teamId,
    source.member.memberId,
    source.member.settings.providerId,
    restoring,
    templates
  );
  return {
    ...captureRuntimeExtraArgs([recipe], source.savedSettings.extraCliArgs)[0]!,
    cwd: source.savedSettings.cwd,
  };
}

export function compileNativeMemberRuntimeCapture(
  profile: TeamHostProfile,
  team: HostedTeam,
  raw: unknown,
  restoring = false,
  templates?: RuntimeRecipeTemplateIdentity,
  proofs?: NativeMemberProfileProofs,
  original?: ExpectedLaunchMember
) {
  const capture = nativeMemberRuntimeCaptureSchema.parse(raw);
  if (
    (original && (!validProfileDigestPairs(original) || original.baseConfigurationIdentity === undefined)) ||
    capture.recipeIdentity === undefined ||
    !PreparedRuntimeProfileIdentity.is(proofs?.recipe)
  )
    throw new TeamLaunchError('hold', 'native-member-profile-original');
  if (capture.mcpRecipeReference.memberId !== capture.member.memberId)
    throw new TeamLaunchError('hold', 'native-member-binding');
  const store = new TeamOwnerStore(profile.owner.storageRoot, team.definition.binding.teamName);
  if (restoring)
    validateCapturedRuntimeMcpRecipe(
      store,
      capture.commandId,
      capture.mcpRecipeReference,
      capture.savedSettings.cwd
    );
  const base = nativeMemberBaseRecipe(
    profile,
    team.definition.binding.teamId,
    capture,
    restoring,
    templates
  );
  const selected = loadCapturedRuntimeMcpRecipe(
    store,
    capture.commandId,
    base,
    capture.mcpRecipeReference,
    restoring,
    proofs?.base
  );
  const recipeDigest = proofs!.recipe.digest(selected);
  if (
    !sameProfileDigestPair(
      recipeDigest,
      proofs!.recipe.identity,
      capture.recipeDigest,
      capture.recipeIdentity
    )
  ) {
    if (restoring) throw new RuntimeSourceUnavailable();
    throw new TeamLaunchError('hold', 'native-member-recipe');
  }
  const compiled = compileNativeMemberProfile(team, capture, selected);
  if (!PreparedRuntimeProfileIdentity.is(proofs?.compiled))
    throw new TeamLaunchError('hold', 'native-member-profile-unprepared');
  const configurationDigest = proofs!.compiled.digest(compiled);
  const configurationIdentity = proofs!.compiled.identity;
  if (
    original &&
    !sameProfileDigestPair(
      configurationDigest,
      configurationIdentity,
      original.baseConfigurationDigest,
      original.baseConfigurationIdentity
    )
  )
    throw new TeamLaunchError('hold', 'native-member-profile-original');
  return {
    capture,
    profile: compiled,
    selection: {
      principalId: compiled.principalId,
      configurationDigest,
      ...(configurationIdentity
        ? { configurationIdentity: structuredClone(configurationIdentity) }
        : {}),
      delivery: {
        ...team.definition.binding,
        runId: capture.launchId,
        memberId: capture.member.memberId,
        generation: `capture-${effectId('generation', capture.launchId, capture.member.memberId)}`,
      },
    },
  };
}

/** Pure app-choice projection; the caller prepares the resulting material before publication. */
export function compileNativeMemberProfile(
  team: HostedTeam,
  capture: NativeMemberRuntimeCapture,
  recipe: RuntimeMemberProfile
): RuntimeMemberProfile {
  if (
    recipe.teamId !== team.definition.binding.teamId ||
    recipe.memberId !== capture.member.memberId
  )
    throw new TeamLaunchError('hold', 'native-member-binding');
  return compileRuntimeMemberProfile(
    recipe,
    capture,
    capture.member,
    capture.leadProvider,
    capture.launchId
  );
}

/** The original peer capture stays immutable; only the new target gets this additive descriptor. */
export function nativeMemberHostedTeam(
  team: HostedTeam,
  member: NativeMemberRuntimeCapture['member'],
  selection: ReturnType<typeof compileNativeMemberRuntimeCapture>['selection'],
  revision: string
): HostedTeam {
  return {
    ...team,
    configurationRevision: revision,
    definition: {
      ...team.definition,
      ...publishedSettings(team, revision),
      members: [...team.definition.members, { ...member, delivery: selection.delivery }],
      grants: [
        ...team.definition.grants,
        {
          principalId: selection.principalId,
          memberName: member.name,
          permissions: ['read', 'task.write', 'message.write', 'process.write'],
        },
      ],
    },
  };
}

export interface LiveMemberProfileProofs {
  template: PreparedRuntimeProfileIdentity;
  base: PreparedRuntimeProfileIdentity;
  recipe: PreparedRuntimeProfileIdentity;
  compiled: PreparedRuntimeProfileIdentity;
  resolvedTemplate: RuntimeMemberProfile;
}

export function liveMemberSeedRecipe(
  profile: TeamHostProfile,
  team: HostedTeam,
  seed: LiveRuntimeCaptureSeed,
  sources?: RuntimeRecipeSources,
  restoring = false,
  templates?: RuntimeRecipeTemplateIdentity,
  prepared?: Pick<LiveMemberProfileProofs, 'template' | 'resolvedTemplate'>
): RuntimeMemberProfile {
  assertRuntimeTemplateIdentity(seed.templateIdentity, templates);
  const base = resolveRuntimeRecipe(
    profile.runtime,
    team.definition.binding.teamId,
    seed.member.memberId,
    seed.member.settings.providerId ?? seed.leadProvider,
    restoring,
    templates
  );
  if (!seed.templateDigestIdentity || !PreparedRuntimeProfileIdentity.is(prepared?.template))
    return held();
  if (
    !sameProfileDigestPair(
      prepared!.template.digest(base),
      prepared!.template.identity,
      seed.templateDigest,
      seed.templateDigestIdentity
    )
  ) {
    if (restoring) throw new RuntimeSourceUnavailable();
    return held('live-roster-template-changed');
  }
  if (!prepared && restoring && seed.sourceReference) {
    if (!sources) throw new RuntimeSourceUnavailable();
    sources.assertReferenceAvailable?.(seed.sourceReference, team.definition.scope, seed.sourceCwd);
  }
  const selected = prepared
    ? prepared.resolvedTemplate
    : resolveCapturedRuntimeRecipe(
        base,
        seed.sourceReference,
        team.definition.scope,
        seed.sourceCwd,
        sources
      );
  // A fresh product attachment never reuses a native conversation from a private exact-member recipe.
  if (selected.provider === 'opencode' && selected.nativeSessionId !== undefined)
    return held('live-roster-native-session');
  return captureRuntimeExtraArgs([selected], seed.savedSettings.extraCliArgs)[0]!;
}

function compile(
  profile: TeamHostProfile,
  team: HostedTeam,
  capture: LiveRuntimeCapture,
  sources?: RuntimeRecipeSources,
  restoring = false,
  templates?: RuntimeRecipeTemplateIdentity,
  proofs?: LiveMemberProfileProofs
) {
  const store = new TeamOwnerStore(profile.owner.storageRoot, team.definition.binding.teamName);
  if (
    capture.mcpRecipeReference.memberId !== capture.member.memberId ||
    capture.launchId !== (team.launchId ?? team.definition.scope.runId) ||
    capture.sourceCaptureDigest !== runtimeDigest(team.capture ?? null) ||
    (capture.worktree &&
      (capture.workspace !== capture.worktree.plan.targetPath ||
        capture.worktree.binding.slotId !== capture.worktree.plan.slotId ||
        capture.worktree.binding.target.path !== capture.workspace))
  )
    return held();
  if (restoring)
    validateCapturedRuntimeMcpRecipe(
      store,
      capture.commandId,
      capture.mcpRecipeReference,
      capture.workspace
    );
  const base = {
    ...liveMemberSeedRecipe(profile, team, capture, sources, restoring, templates, proofs),
    cwd: capture.workspace,
  };
  const selected = loadCapturedRuntimeMcpRecipe(
    store,
    capture.commandId,
    base,
    capture.mcpRecipeReference,
    restoring,
    proofs?.base
  );
  if (!capture.recipeIdentity || !PreparedRuntimeProfileIdentity.is(proofs?.recipe)) return held();
  if (
    !sameProfileDigestPair(
      proofs!.recipe.digest(selected),
      proofs!.recipe.identity,
      capture.recipeDigest,
      capture.recipeIdentity
    )
  ) {
    if (restoring) throw new RuntimeSourceUnavailable();
    return held('live-roster-recipe-changed');
  }
  const { profile: compiled, delivery } = compileLiveProfile(team, capture, selected);
  if (!capture.configurationIdentity || !PreparedRuntimeProfileIdentity.is(proofs?.compiled))
    return held();
  const digest = proofs!.compiled.digest(compiled);
  const identity = proofs!.compiled.identity;
  const expected: ExpectedLaunchMember = {
    memberId: capture.member.memberId,
    binding: normalizeBinding(delivery),
    configurationDigest: digest,
    ...(identity ? { configurationIdentity: structuredClone(identity) } : {}),
    contextDigest: initialContextDigest(
      memberInitialInstructions(
        capture.member.name,
        'member',
        team.definition.binding.teamName,
        capture.workspace
      )
    ),
    configRevision: compiled.configRevision,
    skipped: false,
    timeoutMs: compiled.limits.timeoutMs,
    runtimeGeneration: compiled.generation,
    baseConfigurationDigest: digest,
    ...(identity ? { baseConfigurationIdentity: structuredClone(identity) } : {}),
  };
  return {
    capture,
    profile: compiled,
    expected,
    selection: {
      principalId: compiled.principalId,
      delivery,
      configurationDigest: digest,
      ...(identity ? { configurationIdentity: structuredClone(identity) } : {}),
    },
  };
}

export function compileLiveProfile(
  team: HostedTeam,
  capture: LiveRuntimeCapture,
  selected: RuntimeMemberProfile
) {
  const fresh = effectId(
    'live-roster-agent',
    team.definition.binding.teamId,
    capture.commandId,
    capture.member.memberId,
    capture.requestDigest
  );
  const worktrees = capture.worktree
    ? [{ memberIds: [capture.member.memberId], plan: capture.worktree.plan }]
    : undefined;
  const original = compileRuntimeMemberProfile(
    selected,
    {
      commandId: capture.commandId,
      configurationRevision: capture.expectedRevision,
      savedSettings: capture.savedSettings,
      ...(worktrees ? { worktrees } : {}),
    },
    capture.member,
    capture.leadProvider,
    capture.launchId
  );
  const runtimeGeneration =
    Math.max(selected.generation, capture.previous?.runtimeGeneration ?? -1) + 1;
  if (runtimeGeneration !== capture.runtimeGeneration || !Number.isSafeInteger(runtimeGeneration))
    return held();
  const {
    configurationDigest: _configurationDigest,
    configurationIdentity: _configurationIdentity,
    runtimeGeneration: _generation,
    ...origin
  } = capture;
  const compiled = runtimeMemberProfileSchema.parse({
    ...original,
    cwd: capture.workspace,
    generation: runtimeGeneration,
    principalId: `agent:${fresh}`,
    sessionId: effectId('live-roster-session', fresh),
    configRevision: `live-${runtimeDigest(origin)}`,
  });
  const delivery = {
    ...team.definition.binding,
    runId: capture.launchId,
    memberId: capture.member.memberId,
    generation: `live-${runtimeDigest({
      commandId: capture.commandId,
      requestDigest: capture.requestDigest,
      previous: capture.previous?.binding ?? null,
    })}`,
  };
  return { profile: compiled, delivery };
}

/** Historical compilation is bounded read-only metadata reconstruction; never repeats workspace or native effects. */
export function compileLiveRosterMember(
  profile: TeamHostProfile,
  team: HostedTeam,
  raw: unknown,
  sources?: RuntimeRecipeSources,
  restoring = false,
  templates?: RuntimeRecipeTemplateIdentity,
  proofs?: LiveMemberProfileProofs
) {
  liveRuntimeCaptureSchema.parse(raw);
  const capture = structuredClone(raw as LiveRuntimeCapture);
  if (Buffer.byteLength(JSON.stringify(capture)) > 512 * 1024) return held();
  if (
    !capture.templateDigestIdentity ||
    !capture.recipeIdentity ||
    !capture.configurationIdentity
  )
    return held('live-roster-original');
  const result = compile(profile, team, capture, sources, restoring, templates, proofs);
  if (
    !sameProfileDigestPair(
      result.selection.configurationDigest,
      result.selection.configurationIdentity,
      capture.configurationDigest,
      capture.configurationIdentity
    )
  ) {
    if (restoring) throw new RuntimeSourceUnavailable();
    return held('live-roster-configuration-changed');
  }
  return result;
}

/** The original run/owner remains unchanged; this view contains only the newly compiled target. */
export function liveRosterTargetTeam(
  team: HostedTeam,
  compiled: ReturnType<typeof compileLiveRosterMember>,
  revision: string
): HostedTeam {
  return liveRosterHostedTeam(team, compiled.capture.member, compiled.selection, revision);
}

export function liveRosterHostedTeam(
  team: HostedTeam,
  original: LiveRuntimeCapture['member'],
  selection: Pick<
    ReturnType<typeof compileLiveRosterMember>['selection'],
    'principalId' | 'delivery'
  >,
  revision: string
): HostedTeam {
  const member = { ...structuredClone(original), delivery: structuredClone(selection.delivery) };
  return {
    ...team,
    configurationRevision: revision,
    definition: {
      ...structuredClone(team.definition),
      ...publishedSettings(team, revision),
      members: [member],
      grants: [
        {
          principalId: selection.principalId,
          memberName: member.name,
          permissions: ['read', 'task.write', 'message.write', 'process.write'],
        },
      ],
    },
  };
}
