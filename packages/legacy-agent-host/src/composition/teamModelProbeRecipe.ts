import { runtimeDigest } from '../runtime/identity.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import {
  resolveCapturedRuntimeRecipe,
  resolveRuntimeRecipe,
  runtimeRecipeSelection,
  runtimeProviderId,
} from './runtimeRecipe.js';
import { applyLaunchConfiguration } from './launchConfiguration.js';
import { withOpenCodeSelectedProvider } from './withOpenCodeSelectedProvider.js';
import { selectedOpenCodeManagedLimits } from './openCodeManagedPreferences.js';
import { withOpenCodeModelLimits } from '../adapters/providers/withOpenCodeModelLimits.js';
import { captureRecipeProcessOrigin } from './captureRuntimeProcessOrigin.js';
import type { HostedTeam } from './MemberEntry.js';
import type { RuntimeMemberProfile, RuntimeProfile } from './runtimeProfile.js';
import type { TeamModelProbeSelection } from './teamLaunchModelProbe.js';
import type { RuntimeRecipeSources, RuntimeSourceReference } from './runtimeSourceContracts.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';
import type { RuntimeRecipeTemplateIdentity } from './runtimeRecipe.js';
import type { PreparedRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';

/** Model-only draft selection. It creates no roster, grants, capture or conversation bindings. */
export function resolveTeamModelProbeRecipe(options: {
  runtime: RuntimeProfile | undefined;
  team: HostedTeam;
  input: TeamModelProbeSelection;
  saved: RuntimeMemberProfile | undefined;
  sources?: RuntimeRecipeSources;
  templates?: RuntimeRecipeTemplateIdentity | undefined;
  savedTemplates?: RuntimeRecipeTemplateIdentity | undefined;
  captureTemplates?(): PreparedRuntimeRecipeTemplates | undefined;
  captureSavedTemplates?(): RuntimeRecipeTemplateIdentity | undefined;
  sourceReference?: RuntimeSourceReference | undefined;
  sourceProjectPath?: string | undefined;
  readPrivateRecipe?(): {
    recipe: RuntimeMemberProfile;
    processOrigin: RuntimeSourceProcessOrigin | undefined;
  };
  readSavedProcessOrigin?(): RuntimeSourceProcessOrigin | undefined;
  onProcessOrigin?(origin: RuntimeSourceProcessOrigin | undefined): void;
}): RuntimeMemberProfile {
  const { input, saved, team } = options;
  const draft = input.draft;
  if (!draft) {
    if (!saved) throw new TeamLaunchError('invalid', 'probe-member');
    savedOrigin(saved);
    return saved;
  }
  const desiredProviderId = draft.providerId;
  const roster = team.connection.readRoster();
  const target = draft.target;
  const row =
    target.kind === 'lead'
      ? roster.members.find((member) => member.role === 'lead')
      : roster.members.find(
          (member) =>
            member.role === 'member' && member.name === (target.originalName ?? target.name)
        );
  if (
    row
      ? row.memberId !== input.memberId
      : target.kind !== 'member' ||
        target.originalName !== undefined ||
        input.memberId !== `draft:${target.name}` ||
        roster.members.some((member) => member.memberId === input.memberId)
  )
    throw new TeamLaunchError('conflict', 'probe-draft-target');
  const sameProvider = saved && runtimeProviderId(saved) === draft.providerId;
  const recipe = sameProvider ? structuredClone(saved) : privateRecipe();
  if (sameProvider) savedOrigin(saved);
  const savedV1 = sameProvider && saved.provider === 'opencode' && saved.nativeGeneration !== 'v2';
  const savedV1Preferences =
    sameProvider &&
    saved.provider === 'opencode' &&
    saved.nativeGeneration !== 'v2' &&
    saved.managedPreferences;
  if (
    sameProvider &&
    (input.model === '__provider_default__' || input.effort === undefined || savedV1)
  ) {
    const defaults = privateRecipe();
    const identity = (profile: RuntimeMemberProfile) =>
      runtimeDigest({
        provider: profile.provider,
        accountBinding: profile.accountBinding,
        executable: profile.executable,
        environment: profile.environment,
        ...(profile.runtimeTransport ? { runtimeTransport: profile.runtimeTransport } : {}),
        ...(profile.provider === 'claude' ? { configNamespace: profile.configNamespace,
          ...(profile.claudeConnection ? { claudeConnection: profile.claudeConnection } : {}) } : {}),
        ...(profile.provider === 'codex'
          ? { modelProvider: profile.nativeOptions.modelProvider }
          : {}),
        ...(profile.provider === 'opencode'
          ? {
              endpoint: profile.endpoint,
              ...(profile.managedPreferences
                ? { managedPreferences: profile.managedPreferences }
                : {}),
              ...(profile.nativeGeneration === 'v2'
                ? {
                    nativeGeneration: profile.nativeGeneration,
                    protocolRevision: profile.protocolRevision,
                    ...(profile.embedded
                      ? {
                          embedded: {
                            version: profile.embedded.version,
                            directory: profile.embedded.directory,
                            manifestSha256: profile.embedded.manifestSha256,
                            platform: profile.embedded.platform,
                            arch: profile.embedded.arch,
                            externalDirectory: profile.embedded.externalDirectory,
                          },
                        }
                      : {
                          nativeProviderId: profile.nativeOptions.providerId,
                          model: profile.model,
                          nativeVariant: profile.nativeOptions.variant,
                        }),
                  }
                : {}),
            }
          : {}),
      });
    let expected =
      saved.provider === 'opencode' && saved.nativeGeneration !== 'v2'
        ? {
            ...defaults,
            environment: withOpenCodeSelectedProvider(
              defaults.environment,
              saved.nativeOptions.providerId
            ),
          }
        : defaults;
    if (savedV1Preferences && saved.provider === 'opencode' && defaults.provider === 'opencode') {
      const modelId = `${saved.nativeOptions.providerId}/${saved.model}`;
      const limits = selectedOpenCodeManagedLimits(defaults.managedPreferences, modelId);
      if (limits)
        expected = withOpenCodeModelLimits(expected, {
          providerId: saved.nativeOptions.providerId,
          modelId,
          limits,
        });
    }
    const comparableSaved =
      saved.provider === 'opencode' && saved.nativeGeneration !== 'v2'
        ? {
            ...saved,
            // Legacy V1 saved profiles may omit the provider from the discovery
            // list; launch preparation applies this exact selection overlay.
            environment: withOpenCodeSelectedProvider(
              saved.environment,
              saved.nativeOptions.providerId
            ),
          }
        : saved;
    if (identity(expected) !== identity(comparableSaved))
      throw new TeamLaunchError('conflict', 'probe-default-recipe');
    // Rebase the proven V1 discovery and limit overlays before applying this
    // selection, so a previous provider never enters the next mechanism identity.
    if (savedV1) recipe.environment = structuredClone(defaults.environment);
    // An externally owned old V2 session cannot change its pair. A fresh embedded
    // probe uses the original private default without rebinding the account/engine.
    if (
      input.model === '__provider_default__' &&
      !(recipe.provider === 'opencode' && recipe.nativeGeneration === 'v2' && !recipe.embedded)
    )
      recipe.model = defaults.model;
    if (
      input.model === '__provider_default__' &&
      recipe.provider === 'opencode' &&
      defaults.provider === 'opencode' &&
      (recipe.nativeGeneration !== 'v2' || (recipe.embedded && defaults.embedded))
    ) {
      recipe.nativeOptions.providerId = defaults.nativeOptions.providerId;
      if (defaults.embedded) recipe.embedded = structuredClone(defaults.embedded);
      delete recipe.nativeOptions.variant;
      if (defaults.nativeOptions.variant !== undefined)
        recipe.nativeOptions.variant = defaults.nativeOptions.variant;
    }
    // Default resets only the requested application override. Other selected
    // native settings and the captured account/namespace remain unchanged.
    if (input.effort === undefined) {
      if (recipe.provider === 'claude' && defaults.provider === 'claude') {
        recipe.nativeOptions = { ...recipe.nativeOptions };
        delete recipe.nativeOptions.effort;
        if (defaults.nativeOptions?.effort !== undefined)
          recipe.nativeOptions.effort = defaults.nativeOptions.effort;
      } else if (recipe.provider === 'codex' && defaults.provider === 'codex') {
        delete recipe.nativeOptions.reasoningEffort;
        if (defaults.nativeOptions.reasoningEffort !== undefined)
          recipe.nativeOptions.reasoningEffort = defaults.nativeOptions.reasoningEffort;
      } else if (
        recipe.provider === 'opencode' &&
        defaults.provider === 'opencode' &&
        recipe.nativeGeneration !== 'v2'
      ) {
        delete recipe.nativeOptions.variant;
        if (defaults.nativeOptions.variant !== undefined)
          recipe.nativeOptions.variant = defaults.nativeOptions.variant;
      }
    }
  }
  function privateRecipe() {
    if (options.readPrivateRecipe) {
      const selected = options.readPrivateRecipe();
      if (runtimeProviderId(selected.recipe) !== desiredProviderId)
        throw new TeamLaunchError('hold', 'probe-default-recipe');
      if (!sameProvider) options.onProcessOrigin?.(selected.processOrigin);
      return selected.recipe;
    }
    // A new member never borrows an existing member's native account/session.
    const runtime = row
      ? options.runtime
      : {
          members: [],
          ...(options.runtime?.providerTemplates === undefined
            ? {}
            : { providerTemplates: options.runtime.providerTemplates }),
        };
    const selected = runtimeRecipeSelection(
      runtime,
      team.definition.binding.teamId,
      input.memberId,
      desiredProviderId
    );
    const templates = selected.usesTemplate
      ? (options.templates ?? options.captureTemplates?.())
      : undefined;
    const seed = resolveRuntimeRecipe(
      runtime,
      team.definition.binding.teamId,
      input.memberId,
      desiredProviderId,
      false,
      templates
    );
    const projectPath = roster.savedSettings?.cwd ?? team.definition.savedSettings?.cwd ?? seed.cwd;
    const reference = sameProvider
      ? options.sourceReference
      : options.sources?.currentForRecipe(team.definition.scope, projectPath, seed);
    if (options.onProcessOrigin && seed.windowsBroker && !sameProvider)
      options.onProcessOrigin(
        captureRecipeProcessOrigin({
          runtime,
          sources: options.sources,
          templates,
          reference,
          scope: team.definition.scope,
          projectPath,
          teamId: team.definition.binding.teamId,
          memberId: input.memberId,
          provider: seed.provider,
        })
      );
    return resolveCapturedRuntimeRecipe(
      seed,
      reference,
      team.definition.scope,
      projectPath,
      options.sources
    );
  }
  function savedOrigin(profile: RuntimeMemberProfile): void {
    if (!options.onProcessOrigin || !profile.windowsBroker) return;
    if (options.readSavedProcessOrigin) {
      options.onProcessOrigin(options.readSavedProcessOrigin());
      return;
    }
    if (!options.sourceReference) return;
    const selected = runtimeRecipeSelection(
      options.runtime,
      team.definition.binding.teamId,
      input.memberId,
      profile.provider === 'claude' ? 'anthropic' : profile.provider,
      true
    );
    const templates = selected.usesTemplate
      ? (options.savedTemplates ?? options.captureSavedTemplates?.())
      : undefined;
    options.onProcessOrigin(
      captureRecipeProcessOrigin({
        runtime: options.runtime,
        sources: options.sources,
        templates,
        reference: options.sourceReference,
        scope: team.definition.scope,
        projectPath:
          options.sourceProjectPath ??
          team.connection.readRoster().savedSettings?.cwd ??
          team.definition.savedSettings?.cwd ??
          profile.cwd,
        teamId: team.definition.binding.teamId,
        memberId: input.memberId,
        provider: profile.provider,
      })
    );
  }
  if (draft.workspace !== undefined) recipe.cwd = draft.workspace;
  return recipe;
}

export function applyTeamModelProbeSelection(
  recipe: RuntimeMemberProfile,
  input: TeamModelProbeSelection
) {
  return applyLaunchConfiguration(recipe, {
    // OpenCode Default preserves the private native pair without decoding it as an app alias.
    ...(input.model === '__provider_default__' && recipe.provider === 'opencode'
      ? {}
      : { model: input.model === '__provider_default__' ? recipe.model : input.model }),
    // Preserve unchanged historical options; fresh embedded choices additionally
    // attest their named variant from the native catalog before creating a session.
    ...(input.effort === undefined ||
    (recipe.provider === 'opencode' &&
      recipe.nativeGeneration === 'v2' &&
      input.effort === recipe.nativeOptions.variant)
      ? {}
      : { effort: input.effort }),
    ...(input.context === undefined ? {} : { context: input.context }),
  });
}
