import { capturedRuntimeMcpReferencesSchema } from './capturedRuntimeMcpReferences.js';
import { isAbsolute } from 'node:path';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import {
  loadCapturedRuntimeMcpRecipe,
  validateCapturedRuntimeMcpRecipe,
} from './capturedRuntimeMcpRecipes.js';
import {
  capturedWorktreesSchema,
  ownedWorktreeBindingSchema,
} from '../team-launch/worktreeSchema.js';
import { z } from 'zod';
import { effectId } from '../team/identity.js';
import { memberSettingsSchema, savedTeamSettingsSchema } from '../team/rosterSchema.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { runtimeDigest } from '../runtime/identity.js';
import { profileDigestIdentitySchema, validProfileDigestPairs } from '../management/commandIdentity.js';
import { applyLaunchConfiguration } from './launchConfiguration.js';
import { captureClaudeSettingSources } from './claudeSettingSources.js';
import { captureRuntimeMcp } from './captureRuntimeMcp.js';
import { captureRuntimeExtraArgs } from './runtimeExtraArgs.js';
import { runtimeMemberProfileSchema } from './runtimeProfile.js';
import { resolveCapturedRuntimeRecipe, resolveRuntimeRecipe, runtimeRecipeSelection, runtimeProviderId } from './runtimeRecipe.js';
import { runtimeSourceReferenceSchema } from './runtimeSourceContracts.js';
import { assertRuntimeTemplateIdentity, captureRuntimeTemplateIdentity,
  runtimeTemplateIdentitySchema } from './runtimeTemplateIdentity.js';
import type { RuntimeRecipeTemplateIdentity } from './runtimeRecipe.js';
import { RuntimeSourceUnavailable } from './runtimeSourceGrantAuthority.js';
import type { RuntimeRecipeSources, RuntimeSourceTeamScope } from './runtimeSourceContracts.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { HostedTeam } from './MemberEntry.js';
import type { TeamMemberSettings, TeamRosterConfiguration } from '../team/rosterContracts.js';
import type { TeamRuntimeCapture } from '../team/runtimeRegistrationContracts.js';

const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !value.includes('\0'));
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const captureMemberSchema = z.object({
  memberId: id,
  name: id,
  role: z.enum(['lead', 'member']),
  settings: memberSettingsSchema,
  recipeDigest: hash,
  recipeIdentity: profileDigestIdentitySchema.optional(),
}).strict();
export const runtimeCaptureSourceSchema = z
  .object({
    commandId: id,
    rosterCommandId: id,
    configurationRevision: hash,
    templateIdentity: runtimeTemplateIdentitySchema.optional(),
    mcpCaptureVersion: z.literal(1).optional(),
    mcpRecipeReferences: capturedRuntimeMcpReferencesSchema.optional(),
    recipeSources: z.array(runtimeSourceReferenceSchema.extend({ memberId: id }).strict()).min(1).max(256).optional(),
    savedSettings: savedTeamSettingsSchema.refine(settings => isAbsolute(settings.cwd)),
    members: z
      .array(captureMemberSchema.refine(validProfileDigestPairs))
      .min(1)
      .max(256),
    worktrees: capturedWorktreesSchema.optional(),
    worktreeIntentDigest: hash.optional(),
    worktreeBindings: z.array(ownedWorktreeBindingSchema).max(256).optional(),
  })
  .strict();
export type RuntimeCaptureSource = z.infer<typeof runtimeCaptureSourceSchema>;

const runtimeCaptureMaterialSchema = runtimeCaptureSourceSchema.extend({
  members: z.array(captureMemberSchema.omit({ recipeDigest: true, recipeIdentity: true })).min(1).max(256),
});
export type RuntimeCaptureMaterial = z.infer<typeof runtimeCaptureMaterialSchema>;

/** Logical member names compare a Create preflight with its later registry-assigned member IDs. */
export function runtimeCaptureSourceSelections(source: RuntimeCaptureSource) {
  return (source.recipeSources ?? []).map(({ memberId, ...reference }) => {
    const member = source.members.find(row => row.memberId === memberId);
    if (!member) throw new TeamLaunchError('hold', 'capture-source-references');
    return { memberName: member.name, ...reference };
  }).sort((a, b) => a.memberName.localeCompare(b.memberName));
}

/** Validate every original MCP artifact before a restore can refuse a missing current template. */
export function validateRuntimeCaptureMcpArtifacts(
  profile: TeamHostProfile,
  team: Pick<HostedTeam, 'definition'>,
  source: RuntimeCaptureSource
): void {
  const references = source.mcpRecipeReferences;
  if (!references) return;
  if (references.length !== source.members.length ||
      references.some(reference => !source.members.some(member => member.memberId === reference.memberId)))
    refuse('capture-mcp-references');
  const store = new TeamOwnerStore(profile.owner.storageRoot, team.definition.binding.teamName);
  for (const member of source.members) {
    const reference = references.find(row => row.memberId === member.memberId);
    if (!reference) refuse('capture-mcp-references');
    validateCapturedRuntimeMcpRecipe(store, source.commandId, reference, runtimeCaptureCwd(source, member));
  }
}

function refuse(reason: string): never {
  throw new TeamLaunchError('invalid', reason);
}
function recipes(
  profile: TeamHostProfile,
  teamId: string,
  source: {
    savedSettings: RuntimeCaptureSource['savedSettings'];
    commandId?: string;
    templateIdentity?: RuntimeCaptureSource['templateIdentity'];
    mcpCaptureVersion?: 1 | undefined;
    mcpRecipeReferences?: RuntimeCaptureSource['mcpRecipeReferences'];
    recipeSources?: RuntimeCaptureSource['recipeSources'];
    worktrees?: RuntimeCaptureSource['worktrees'];
    members: readonly Pick<
      RuntimeCaptureSource['members'][number],
      'memberId' | 'role' | 'settings'
    >[];
  },
  teamName?: string,
  selection?: { sources: RuntimeRecipeSources; scope: RuntimeSourceTeamScope },
  restoring = false,
  templates?: RuntimeRecipeTemplateIdentity
): RuntimeMemberProfile[] {
  assertRuntimeTemplateIdentity(source.templateIdentity, templates);
  if (
    source.savedSettings.runtimeSelectionVersion === 1 &&
    source.savedSettings.providerId === undefined
  )
    refuse('runtime-selection-required');
  const leads = source.members.filter((member) => member.role === 'lead');
  if (leads.length !== 1) refuse('capture-lead');
  const lead = leads[0]!;
  if (source.recipeSources && (new Set(source.recipeSources.map(row => row.memberId)).size !== source.recipeSources.length ||
      source.recipeSources.some(row => !source.members.some(member => member.memberId === row.memberId))))
    refuse('capture-source-references');
  if (restoring) for (const reference of source.recipeSources ?? []) {
    if (!selection) throw new TeamLaunchError('hold', 'runtime-source-unavailable');
    const member = source.members.find(row => row.memberId === reference.memberId)!;
    selection.sources.assertReferenceAvailable?.(reference, selection.scope,
      runtimeCaptureCwd({ savedSettings: source.savedSettings }, member));
  }
  const resolvePrivate = (memberId: string, providerId?: TeamMemberSettings['providerId']) =>
    resolveRuntimeRecipe(profile.runtime, teamId, memberId, providerId, restoring, templates);
  const leadRecipe = resolvePrivate(lead.memberId,
    source.savedSettings.providerId ?? lead.settings.providerId);
  const leadProvider = runtimeProviderId(leadRecipe);
  const selected = captureRuntimeExtraArgs(
    source.members.map((member) => resolveCapturedRuntimeRecipe(
      member === lead
        ? leadRecipe
        : resolvePrivate(member.memberId, member.settings.providerId ?? leadProvider),
      source.recipeSources?.find(row => row.memberId === member.memberId), selection?.scope,
      runtimeCaptureCwd({ savedSettings: source.savedSettings }, member), selection?.sources
    )
    ),
    source.savedSettings.extraCliArgs
  );
  if (source.mcpRecipeReferences) {
    if (
      !source.commandId ||
      !teamName ||
      source.mcpRecipeReferences.length !== source.members.length
    )
      refuse('capture-mcp-references');
    const store = new TeamOwnerStore(profile.owner.storageRoot, teamName);
    return selected.map((recipe, index) => {
      const member = source.members[index]!;
      const reference = source.mcpRecipeReferences!.find((row) => row.memberId === member.memberId);
      if (!reference) refuse('capture-mcp-references');
      return loadCapturedRuntimeMcpRecipe(
        store,
        source.commandId!,
        {
          ...recipe,
          cwd: runtimeCaptureCwd(source, member),
        },
        reference,
        restoring
      );
    });
  }
  return source.mcpCaptureVersion === 1
    ? captureRuntimeMcp({
        recipes: selected,
        savedCwd: runtimeCaptureCwd(source, lead),
        members: source.members.map((member) => ({
          ...member,
          settings: {
            ...member.settings,
            cwd: runtimeCaptureCwd(source, member),
          },
        })),
      })
    : selected;
}

/** Resolve all recipe choices before asking the Host for an otherwise unused template proof. */
export function runtimeCaptureUsesTemplates(profile: TeamHostProfile, teamId: string, source: {
  savedSettings?: RuntimeCaptureSource['savedSettings'] | undefined;
  members: readonly Pick<RuntimeCaptureSource['members'][number], 'memberId' | 'role' | 'settings'>[];
}): boolean {
  if (!source.savedSettings) refuse('saved-configuration-unavailable');
  if (!isAbsolute(source.savedSettings.cwd)) refuse('workspace-invalid');
  if (source.savedSettings.runtimeSelectionVersion === 1 && source.savedSettings.providerId === undefined)
    refuse('runtime-selection-required');
  const leads = source.members.filter(member => member.role === 'lead');
  if (leads.length !== 1) refuse('capture-lead');
  const lead = leads[0]!;
  const selected = runtimeRecipeSelection(profile.runtime, teamId, lead.memberId,
    source.savedSettings.providerId ?? lead.settings.providerId);
  let needed = selected.usesTemplate;
  for (const member of source.members) if (member !== lead) {
    const choice = runtimeRecipeSelection(profile.runtime, teamId, member.memberId,
      member.settings.providerId ?? selected.providerId);
    needed = choice.usesTemplate || needed;
  }
  return needed;
}

/** Capture complete raw recipes without first making credential-bearing recipe fingerprints. */
export function captureRuntimeSourceMaterial(
  profile: TeamHostProfile,
  team: Pick<HostedTeam, 'definition'>,
  commandId: string,
  rosterCommandId: string,
  roster: TeamRosterConfiguration,
  context: {
    worktrees?: RuntimeCaptureSource['worktrees'];
    deferMcp?: true;
    mcpRecipeReferences?: RuntimeCaptureSource['mcpRecipeReferences'];
    worktreeIntentDigest?: string;
    worktreeBindings?: RuntimeCaptureSource['worktreeBindings'];
    sources?: RuntimeRecipeSources;
    templates?: RuntimeRecipeTemplateIdentity | undefined;
    /** Even an empty array means keep the already captured seed selection. */
    sourceReferences?: NonNullable<RuntimeCaptureSource['recipeSources']>;
  } = {}
) {
  if (!roster.savedSettings) refuse('saved-configuration-unavailable');
  if (!isAbsolute(roster.savedSettings.cwd)) refuse('workspace-invalid');
  const templates = runtimeCaptureUsesTemplates(profile, team.definition.binding.teamId, roster)
    ? context.templates : undefined;
  const sourceReferences = context.sourceReferences ??
    captureRuntimeRecipeSources(profile, team, roster, context.sources, templates);
  const selectedRecipes = recipes(
    profile,
    team.definition.binding.teamId,
    {
      commandId,
      savedSettings: roster.savedSettings,
      ...(!context.deferMcp ? { mcpCaptureVersion: 1 as const } : {}),
      ...(context.worktrees ? { worktrees: context.worktrees } : {}),
      ...(context.mcpRecipeReferences ? { mcpRecipeReferences: context.mcpRecipeReferences } : {}),
      ...(sourceReferences.length ? { recipeSources: sourceReferences } : {}),
      members: roster.members,
    },
    team.definition.binding.teamName,
    context.sources ? { sources: context.sources, scope: team.definition.scope } : undefined,
    false, templates
  );
  const templateIdentity = captureRuntimeTemplateIdentity(templates);
  const source = runtimeCaptureMaterialSchema.parse({
    commandId,
    rosterCommandId,
    configurationRevision: roster.revision,
    ...(templateIdentity ? { templateIdentity } : {}),
    ...(!context.deferMcp ? { mcpCaptureVersion: 1 as const } : {}),
    ...(context.mcpRecipeReferences ? { mcpRecipeReferences: context.mcpRecipeReferences } : {}),
    ...(sourceReferences.length ? { recipeSources: sourceReferences } : {}),
    savedSettings: roster.savedSettings,
    members: roster.members.map(member => ({
      memberId: member.memberId,
      name: member.name,
      role: member.role,
      settings: member.settings,
    })),
    ...(context.worktrees ? { worktrees: context.worktrees } : {}),
    ...(context.worktreeIntentDigest ? { worktreeIntentDigest: context.worktreeIntentDigest } : {}),
    ...(context.worktreeBindings ? { worktreeBindings: context.worktreeBindings } : {}),
  });
  return { source, recipes: selectedRecipes };
}

/** Caller choices are persisted before deriving any native identities. No process is started here. */
export function captureRuntimeSource(
  profile: TeamHostProfile,
  team: Pick<HostedTeam, 'definition'>,
  commandId: string,
  rosterCommandId: string,
  roster: TeamRosterConfiguration,
  context: {
    worktrees?: RuntimeCaptureSource['worktrees'];
    deferMcp?: true;
    mcpRecipeReferences?: RuntimeCaptureSource['mcpRecipeReferences'];
    worktreeIntentDigest?: string;
    worktreeBindings?: RuntimeCaptureSource['worktreeBindings'];
    sources?: RuntimeRecipeSources;
    templates?: RuntimeRecipeTemplateIdentity | undefined;
    /** Even an empty array means keep the already captured seed selection. */
    sourceReferences?: NonNullable<RuntimeCaptureSource['recipeSources']>;
  } = {}
): RuntimeCaptureSource {
  const captured = captureRuntimeSourceMaterial(profile, team, commandId, rosterCommandId, roster, context);
  return {
    ...captured.source,
    members: captured.source.members.map((member, index) => ({
      ...member, recipeDigest: runtimeDigest(captured.recipes[index]!),
    })),
  };
}

/** Private recipes supply executable/account/env/defaults; application data cannot select them. */
export function compileRuntimeCapture(
  profile: TeamHostProfile,
  team: Pick<HostedTeam, 'definition'>,
  raw: RuntimeCaptureSource,
  mode: 'launch' | 'model-preflight' | 'restore' = 'launch',
  sources?: RuntimeRecipeSources,
  templates?: RuntimeRecipeTemplateIdentity
) {
  const source = runtimeCaptureSourceSchema.parse(raw);
  if (Buffer.byteLength(JSON.stringify(source)) > 512 * 1024) refuse('capture-budget');
  if (mode !== 'model-preflight') validateWorktreeMembers(source);
  if (mode === 'restore') validateRuntimeCaptureMcpArtifacts(profile, team, source);
  const launchId = effectId('team-launch', team.definition.binding.teamId, source.commandId);
  const lead = source.members.find((member) => member.role === 'lead');
  if (!lead || source.members.filter((member) => member.role === 'lead').length !== 1)
    refuse('capture-lead');
  let selectedRecipes: RuntimeMemberProfile[];
  try {
    selectedRecipes = recipes(
      profile,
      team.definition.binding.teamId,
      source,
      team.definition.binding.teamName,
      sources ? { sources, scope: team.definition.scope } : undefined,
      mode === 'restore', templates
    );
  } catch (error) {
    if (error instanceof TeamLaunchError)
      throw new TeamLaunchError('hold', 'capture-recipe-changed');
    throw error;
  }
  const leadProvider = runtimeProviderId(selectedRecipes[source.members.indexOf(lead)]!);
  const profiles = source.members.map((member, index) => {
    const base = selectedRecipes[index]!;
    if (runtimeDigest(base) !== member.recipeDigest) {
      if (mode === 'restore') throw new RuntimeSourceUnavailable();
      throw new TeamLaunchError('hold', 'capture-recipe-changed');
    }
    return compileRuntimeMemberProfile(base, source, member, leadProvider, launchId);
  });
  const registration = runtimeCaptureRegistration(team, source);
  return { source, registration, profiles };
}


/** One canonical app-choice mapping for original full captures and additive configured members. */
export function compileRuntimeMemberProfile(
  base: RuntimeMemberProfile,
  source: Pick<RuntimeCaptureSource, 'commandId' | 'configurationRevision' | 'savedSettings' | 'worktrees'>,
  member: Pick<RuntimeCaptureSource['members'][number], 'memberId' | 'role' | 'settings'>,
  leadProvider: RuntimeCaptureSource['members'][number]['settings']['providerId'],
  launchId: string
): RuntimeMemberProfile {
  const explicit = (model: string | undefined) =>
    model?.trim() && model !== '__provider_default__' ? model.trim() : undefined;
  const saved = source.savedSettings,
    settings = member.settings;
  const isLead = member.role === 'lead';
  const provider = isLead ? leadProvider : (settings.providerId ?? leadProvider);
  const backend = isLead ? saved.providerBackendId : settings.providerBackendId;
  const supportedBackends =
    base.provider === 'claude'
      ? ['auto', 'adapter', 'cli-sdk']
      : base.provider === 'codex'
        ? ['auto', 'codex-native']
        : ['auto', 'opencode-cli'];
  if (backend !== undefined && !supportedBackends.includes(backend))
    refuse('runtime-recipe-backend-unconfigured');
  const inherits = saved.syncModelsWithLead !== false && provider === leadProvider;
  const ownModel = isLead ? explicit(saved.model) : explicit(settings.model);
  const selectedModel = ownModel ?? (!isLead && inherits ? explicit(saved.model) : undefined);
  const model = selectedModel ?? base.model;
  const effort = isLead
    ? saved.effort
    : (settings.effort ?? (inherits && !ownModel ? saved.effort : undefined));
  const fast = isLead
    ? saved.fastMode
    : settings.fastMode !== undefined && settings.fastMode !== 'inherit'
      ? settings.fastMode
      : provider === leadProvider
        ? saved.fastMode
        : undefined;
  let compiled = applyLaunchConfiguration(base, {
    // An OpenCode recipe already captures its native model. A private fallback
    // is absence of an override, including native IDs containing provider prefixes.
    ...(base.provider === 'opencode' && selectedModel === undefined ? {} : { model }),
    // Preserve the historical unchanged variant mapping. A changed embedded
    // selection is attested against its native catalog before session creation.
    ...(effort === undefined ||
      (base.provider === 'opencode' && base.nativeGeneration === 'v2' &&
       effort === base.nativeOptions.variant) ? {} : { effort }),
    ...(base.provider === 'opencode' || fast === undefined || fast === 'inherit'
      ? {}
      : { fastMode: fast === 'on' }),
    ...(base.provider !== 'claude'
      ? {}
      : { context: saved.limitContext ? 'model-default' : 'one-million' }),
    ...(saved.skipPermissions === undefined
      ? {}
      : { permissions: saved.skipPermissions ? 'bypass' : 'manual' }),
  });
  if (base.provider === 'opencode' && fast !== undefined && fast !== 'inherit')
    refuse('member-fast-mode-unconfigured');
  const cwd = runtimeCaptureCwd(source, member);
  if (!isAbsolute(cwd)) refuse('workspace-invalid');
  compiled = {
    ...compiled,
    cwd,
    principalId: `agent:${effectId('agent', launchId, member.memberId)}`,
    sessionId: effectId('session', launchId, member.memberId),
    generation: base.generation + 1,
    configRevision: `capture-${runtimeDigest({ source, memberId: member.memberId })}`,
  };
  const instructions = [settings.role && `Role: ${settings.role}`, settings.workflow]
    .filter(Boolean)
    .join('\n\n');
  if (compiled.provider === 'claude')
    compiled.nativeOptions = {
      ...compiled.nativeOptions,
      settingSources: captureClaudeSettingSources(compiled.nativeOptions?.settingSources),
      projectInstructions: {
        append: [compiled.nativeOptions?.projectInstructions?.append, instructions]
          .filter(Boolean)
          .join('\n\n'),
      },
    };
  else if (compiled.provider === 'codex')
    compiled.nativeOptions.developerInstructions = [
      compiled.nativeOptions.developerInstructions,
      instructions,
    ]
      .filter(Boolean)
      .join('\n\n');
  else
    compiled.nativeOptions.instructions = [compiled.nativeOptions.instructions, instructions]
      .filter(Boolean)
      .join('\n\n');
  return runtimeMemberProfileSchema.parse(compiled);
}

export function capturedTeam(
  team: HostedTeam,
  source: RuntimeCaptureSource,
  selected: TeamRuntimeCapture
): HostedTeam {
  return {
    owner: team.owner,
    connection: team.connection,
    ...(team.operatorPrincipalId === undefined
      ? {}
      : { operatorPrincipalId: team.operatorPrincipalId }),
    configurationRevision: selected.configurationRevision,
    launchId: selected.launchId,
    capture: JSON.parse(JSON.stringify(source)) as import('../contracts.js').JsonValue,
    definition: {
      ...structuredClone(team.definition),
      savedSettings: structuredClone(source.savedSettings),
      members: source.members.map((member) => ({
        memberId: member.memberId,
        name: member.name,
        role: member.role,
        settings: structuredClone(member.settings),
        delivery: structuredClone(
          selected.members.find((row) => row.memberId === member.memberId)!.delivery
        ),
      })),
      grants: selected.members.map((member) => ({
        principalId: member.principalId,
        memberName: source.members.find((row) => row.memberId === member.memberId)!.name,
        permissions: ['read', 'task.write', 'message.write', 'process.write'],
      })),
    },
  };
}

/** Technical identities depend on original Team/member/command, never on mutable workspace observations. */
export function runtimeCaptureRegistration(
  team: Pick<HostedTeam, 'definition'>,
  source: RuntimeCaptureSource
) {
  const launchId = effectId('team-launch', team.definition.binding.teamId, source.commandId);
  return {
    commandId: source.commandId,
    expectedRevision: source.configurationRevision,
    launchId,
    members: source.members.map((member) => ({
      memberId: member.memberId,
      principalId: `agent:${effectId('agent', launchId, member.memberId)}`,
      delivery: {
        ...team.definition.binding,
        runId: launchId,
        memberId: member.memberId,
        generation: `capture-${effectId('generation', launchId, member.memberId)}`,
      },
    })),
  };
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

function validateWorktreeMembers(source: RuntimeCaptureSource): void {
  const expected = source.members.filter(
    (member) =>
      member.settings.isolation === 'worktree' ||
      (source.savedSettings.worktree &&
        (member.role === 'lead' || member.settings.cwd === undefined))
  );
  const actual = source.worktrees?.flatMap((row) => row.memberIds) ?? [];
  if (actual.length && source.worktreeBindings?.length !== source.worktrees?.length)
    refuse('worktree-bindings-unprepared');
  if (
    actual.length !== expected.length ||
    expected.some((member) => !actual.includes(member.memberId))
  )
    refuse('worktree-capture-unprepared');
  for (const row of source.worktrees ?? [])
    if (
      row.memberIds.some(
        (id) =>
          source.members.find((member) => member.memberId === id)?.settings.isolation === 'worktree'
      ) &&
      row.memberIds.length !== 1
    )
      refuse('member-worktree-capture-invalid');
}

/** Actual-cwd private candidates for finite native catalog preparation, before final capture digests. */
export function runtimeCaptureRecipeCandidates(
  profile: TeamHostProfile,
  teamId: string,
  source: RuntimeCaptureSource,
  selection?: { sources: RuntimeRecipeSources; scope: RuntimeSourceTeamScope },
  templates?: RuntimeRecipeTemplateIdentity
): RuntimeMemberProfile[] {
  const selected = runtimeCaptureBaseRecipes(profile, teamId, source, selection, templates);
  return source.mcpCaptureVersion === 1
    ? captureRuntimeMcp({
        recipes: selected,
        savedCwd: runtimeCaptureCwd(
          source,
          source.members.find((member) => member.role === 'lead')!
        ),
        members: source.members.map((member) => ({
          ...member,
          settings: {
            ...member.settings,
            cwd: runtimeCaptureCwd(source, member),
          },
        })),
      })
    : selected;
}

/** Trusted template and argv identity at the exact prepared cwd, before any MCP overlay. */
export function runtimeCaptureBaseRecipes(
  profile: TeamHostProfile,
  teamId: string,
  source: RuntimeCaptureSource,
  selection?: { sources: RuntimeRecipeSources; scope: RuntimeSourceTeamScope },
  templates?: RuntimeRecipeTemplateIdentity
): RuntimeMemberProfile[] {
  return recipes(profile, teamId, {
    savedSettings: source.savedSettings,
    members: source.members,
    ...(source.templateIdentity ? { templateIdentity: source.templateIdentity } : {}),
    ...(source.recipeSources ? { recipeSources: source.recipeSources } : {}),
    ...(source.worktrees ? { worktrees: source.worktrees } : {}),
  }, undefined, selection, false, templates).map((recipe, index) => ({
    ...recipe,
    cwd: runtimeCaptureCwd(source, source.members[index]!),
  }));
}

/** Reads only current source pointers; callers pin this result before any asynchronous preparation. */
export function captureRuntimeRecipeSources(profile: TeamHostProfile, team: Pick<HostedTeam, 'definition'>,
  roster: Pick<TeamRosterConfiguration, 'savedSettings' | 'members'>, sources?: RuntimeRecipeSources,
  templates?: RuntimeRecipeTemplateIdentity
): NonNullable<RuntimeCaptureSource['recipeSources']> {
  if (!sources) return [];
  if (!roster.savedSettings) refuse('saved-configuration-unavailable');
  const source = { savedSettings: roster.savedSettings, members: roster.members };
  const selected = recipes(profile, team.definition.binding.teamId, source, undefined, undefined, false, templates);
  return selected.flatMap((recipe, index) => {
    const reference = sources.currentForRecipe(team.definition.scope,
      runtimeCaptureCwd(source, source.members[index]!), recipe);
    return reference ? [{ ...reference, memberId: roster.members[index]!.memberId }] : [];
  });
}
