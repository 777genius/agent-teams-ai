import { PreparedRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import { RetainedRuntimeRecipeOriginal } from './RetainedRuntimeRecipeOriginal.js';
import { effectId } from '../team/identity.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { runtimeMemberProfileSchema } from './runtimeProfile.js';
import { RuntimeSourceUnavailable } from './runtimeSourceGrantAuthority.js';
import { runtimeSourceRecipeIdentity } from './runtimeSourceProcessOrigin.js';
import type { RuntimeMemberProfile, RuntimeProfile } from './runtimeProfile.js';
import type { TeamMemberSettings } from '../team/rosterContracts.js';
import type { RuntimeRecipeSources, RuntimeSourceReference, RuntimeSourceTeamScope } from './runtimeSourceContracts.js';

export type RuntimeRecipeTemplateIdentity = PreparedRuntimeRecipeTemplates | RetainedRuntimeRecipeOriginal;

export const runtimeProviderId = (profile: RuntimeMemberProfile) =>
  profile.provider === 'claude' ? 'anthropic' : profile.provider;

/** A missing reference is the original seed, including after the current selection changes. */
export function resolveCapturedRuntimeRecipe(recipe: RuntimeMemberProfile, reference: RuntimeSourceReference | undefined,
  scope: RuntimeSourceTeamScope | undefined, projectPath: string, sources?: RuntimeRecipeSources): RuntimeMemberProfile {
  if (!reference) return recipe;
  if (!sources || !scope) throw new TeamLaunchError('hold', 'runtime-source-unavailable');
  return sources.resolveRecipe(reference, scope, projectPath, recipe);
}

function selectRecipe(
  runtime: RuntimeProfile | undefined, teamId: string, memberId: string,
  providerId?: TeamMemberSettings['providerId'], restoring = false
): { recipe: RuntimeMemberProfile; usesTemplate: boolean } {
  const exact = runtime?.members.filter(row => row.teamId === teamId && row.memberId === memberId) ?? [];
  if (exact.length > 1) throw new TeamLaunchError('invalid', 'runtime-recipe-ambiguous');
  const existing = exact[0];
  if (existing && (providerId === undefined || providerId === runtimeProviderId(existing)))
    return { recipe: existing, usesTemplate: false };
  const templates = runtime?.providerTemplates?.filter(row => runtimeProviderId(row) === providerId) ?? [];
  if (templates.length > 1) throw new TeamLaunchError('invalid', 'runtime-template-ambiguous');
  const template = templates[0];
  if (!template) {
    if (restoring) throw new RuntimeSourceUnavailable();
    throw new TeamLaunchError('invalid',
      existing ? 'runtime-recipe-provider-unconfigured' : 'runtime-recipe-unconfigured');
  }
  if (template.provider === 'opencode' && template.nativeSessionId !== undefined)
    throw new TeamLaunchError('invalid', 'runtime-template-session-unconfigured');
  return { recipe: template, usesTemplate: true };
}

/** Pure selection facts only. The actual resolver still requires a nominal proof for a template. */
export function runtimeRecipeSelection(runtime: RuntimeProfile | undefined, teamId: string, memberId: string,
  providerId?: TeamMemberSettings['providerId'], restoring = false
): { providerId: NonNullable<TeamMemberSettings['providerId']>; usesTemplate: boolean } {
  const selected = selectRecipe(runtime, teamId, memberId, providerId, restoring);
  return { providerId: runtimeProviderId(selected.recipe), usesTemplate: selected.usesTemplate };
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
  else if (PreparedRuntimeRecipeTemplates.is(templateIdentity)) fingerprint = templateIdentity.fingerprint(template);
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
