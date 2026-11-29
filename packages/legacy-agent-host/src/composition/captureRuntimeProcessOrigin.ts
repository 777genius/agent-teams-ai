import { RuntimeSourceUnavailable } from './runtimeSourceGrantAuthority.js';
import { resolveRuntimeRecipe, runtimeRecipeSelection } from './runtimeRecipe.js';
import { runtimeCaptureCwd, runtimeCaptureSourceSchema } from './runtimeCaptureSource.js';
import { liveRuntimeCaptureSchema } from './liveRuntimeCaptureSchema.js';
import { runtimeDigest } from '../runtime/identity.js';
import { assertRuntimeTemplateIdentity } from './runtimeTemplateIdentity.js';
import { retainedRuntimeCaptureTemplates } from './retainedRuntimeCapture.js';
import { retainedLiveRuntimeTemplates } from './captureLiveRosterMember.js';
import { RetainedRuntimeRecipeOriginal } from './RetainedRuntimeRecipeOriginal.js';
import { captureScheduledRunTemplates } from './scheduledRunCapture.js';
import type { PreparedRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import type { RuntimeRecipeTemplateIdentity } from './runtimeRecipe.js';

import type { HostedTeam, MemberEntry } from './MemberEntry.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { RuntimeCaptureSource } from './runtimeCaptureSource.js';
import type { RuntimeMemberProfile, RuntimeProfile } from './runtimeProfile.js';
import type { RuntimeRecipeSources, RuntimeSourceReference, RuntimeSourceTeamScope } from './runtimeSourceContracts.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';
import type { ScheduledRunCapture } from './scheduledRunCapture.js';

/** Original reference and private recipe only. No current-source selection or persisted profile tag. */
export function captureRecipeProcessOrigin(options: {
  runtime: RuntimeProfile | undefined;
  sources?: RuntimeRecipeSources | undefined;
  templates?: RuntimeRecipeTemplateIdentity | undefined;
  reference?: RuntimeSourceReference | undefined;
  scope: RuntimeSourceTeamScope;
  projectPath: string;
  teamId: string;
  memberId: string;
  provider: RuntimeMemberProfile['provider'];
}): RuntimeSourceProcessOrigin | undefined {
  if (!options.reference) return undefined;
  const seed = resolveRuntimeRecipe(options.runtime, options.teamId, options.memberId,
    options.provider === 'claude' ? 'anthropic' : options.provider, true, options.templates);
  if (!seed.windowsBroker) return undefined;
  if (!options.sources?.processOrigin) throw new RuntimeSourceUnavailable();
  return options.sources.processOrigin(options.reference, options.scope, options.projectPath, seed);
}

export function captureRuntimeSourceProcessOrigin(profile: TeamHostProfile,
  scope: RuntimeSourceTeamScope, teamId: string,
  source: Pick<RuntimeCaptureSource, 'savedSettings' | 'members' | 'recipeSources' | 'templateIdentity'>,
  member: Pick<RuntimeMemberProfile, 'memberId' | 'provider'>,
  sources?: RuntimeRecipeSources, templates?: RuntimeRecipeTemplateIdentity): RuntimeSourceProcessOrigin | undefined {
  const reference = source.recipeSources?.find(row => row.memberId === member.memberId);
  if (!reference) return undefined;
  const original = source.members.find(row => row.memberId === member.memberId);
  if (!original) throw new RuntimeSourceUnavailable();
  if (usesTemplate(profile, teamId, member)) assertRuntimeTemplateIdentity(source.templateIdentity, templates);
  return captureRecipeProcessOrigin({ runtime: profile.runtime, sources, templates, reference, scope,
    projectPath: runtimeCaptureCwd({ savedSettings: source.savedSettings }, original), teamId,
    memberId: member.memberId, provider: member.provider });
}

export function captureMemberProcessOrigin(profile: TeamHostProfile, entry: MemberEntry,
  sources?: RuntimeRecipeSources,
  captureTemplates?: () => PreparedRuntimeRecipeTemplates | undefined): RuntimeSourceProcessOrigin | undefined {
  if (!entry.profile.windowsBroker) return undefined;
  if (entry.liveRosterCapture) {
    const capture = liveRuntimeCaptureSchema.parse(entry.liveRosterCapture);
    const templates = !capture.sourceReference || !usesTemplate(profile, entry.team.definition.binding.teamId,
      entry.baseProfile) ? undefined : capture.templateIdentity ? captureTemplates?.() :
      retainedLiveRuntimeTemplates(profile, entry.team, capture);
    return captureLiveRosterProcessOrigin(profile, entry.team, capture, entry.baseProfile, sources, templates);
  }
  if (entry.team.capture === undefined) return undefined;
  const source = runtimeCaptureSourceSchema.parse(entry.team.capture);
  if (!source.recipeSources?.some(reference => reference.memberId === entry.profile.memberId)) return undefined;
  const templates = !usesTemplate(profile, entry.team.definition.binding.teamId, entry.profile) ? undefined :
    source.templateIdentity ? captureTemplates?.() : retainedRuntimeCaptureTemplates(profile, entry.team, source);
  return captureRuntimeSourceProcessOrigin(profile, entry.team.definition.scope,
    entry.team.definition.binding.teamId, source, entry.profile, sources, templates);
}

/** A live member retains its own original source, outside the initial run's recipe list. */
export function captureLiveRosterProcessOrigin(profile: TeamHostProfile, team: HostedTeam,
  raw: unknown, baseProfile: RuntimeMemberProfile, sources?: RuntimeRecipeSources,
  templates?: RuntimeRecipeTemplateIdentity): RuntimeSourceProcessOrigin | undefined {
  const capture = liveRuntimeCaptureSchema.parse(raw);
  if (capture.member.memberId !== baseProfile.memberId ||
      capture.launchId !== (team.launchId ?? team.definition.scope.runId) ||
      capture.sourceCaptureDigest !== runtimeDigest(team.capture ?? null) ||
      capture.configurationDigest !== runtimeDigest(baseProfile)) throw new RuntimeSourceUnavailable();
  if (!capture.sourceReference) return undefined;
  const required = usesTemplate(profile, team.definition.binding.teamId, baseProfile);
  const identity = !required ? undefined : capture.templateIdentity || RetainedRuntimeRecipeOriginal.is(templates)
    ? templates : retainedLiveRuntimeTemplates(profile, team, capture);
  if (RetainedRuntimeRecipeOriginal.is(identity)) identity.assertOriginal(capture);
  if (required) assertRuntimeTemplateIdentity(capture.templateIdentity, identity);
  return captureRecipeProcessOrigin({ runtime: profile.runtime, sources, templates: identity, reference: capture.sourceReference,
    scope: team.definition.scope, projectPath: capture.sourceCwd, teamId: team.definition.binding.teamId,
    memberId: baseProfile.memberId, provider: baseProfile.provider });
}

export function captureScheduledProcessOrigin(profile: TeamHostProfile, team: HostedTeam,
  capture: ScheduledRunCapture, sources?: RuntimeRecipeSources,
  templates?: RuntimeRecipeTemplateIdentity): RuntimeSourceProcessOrigin | undefined {
  if (!capture.source) return undefined;
  const identity = captureScheduledRunTemplates(profile, team, capture, templates);
  return captureRecipeProcessOrigin({ runtime: profile.runtime, sources, templates: identity, reference: capture.source,
    scope: team.definition.scope, projectPath: capture.input.config.cwd,
    teamId: team.definition.binding.teamId, memberId: capture.memberId,
    provider: capture.input.config.providerId === 'codex' ? 'codex' : 'claude' });
}

function usesTemplate(profile: TeamHostProfile, teamId: string,
  member: Pick<RuntimeMemberProfile, 'memberId' | 'provider'>): boolean {
  return runtimeRecipeSelection(profile.runtime, teamId, member.memberId,
    member.provider === 'claude' ? 'anthropic' : member.provider, true).usesTemplate;
}
