import { isDefaultProviderModelSelection } from '@shared/utils/providerModelSelection';
import { normalizeOptionalTeamProviderId } from '@shared/utils/teamProvider';

import type { TeamCreateRequest, TeamProviderId } from '@shared/types';

export function getExplicitLaunchModelSelection(model: string | undefined): string | undefined {
  const trimmed = model?.trim();
  if (!trimmed || isDefaultProviderModelSelection(trimmed)) {
    return undefined;
  }
  return trimmed;
}

/** A credential-bearing participant route is never an inheritable model identity. */
export function getInheritableGatewayModel(model: string): string {
  return model.trim().replace(/^gateway-[a-z0-9_-]+-[a-f0-9]{12}\//, '');
}

export type TeamMemberInput = TeamCreateRequest['members'][number];

export function normalizeTeamMemberProviderId(providerId: unknown): TeamProviderId | undefined {
  return normalizeOptionalTeamProviderId(providerId);
}

export function normalizeTeamProviderLike(providerId: unknown): TeamProviderId | undefined {
  return normalizeOptionalTeamProviderId(
    typeof providerId === 'string' ? providerId.trim().toLowerCase() : providerId
  );
}

export function teamRequestIncludesCodexMember(
  request: Pick<TeamCreateRequest, 'providerId'> & Partial<Pick<TeamCreateRequest, 'members'>>
): boolean {
  const defaultProviderId = normalizeTeamMemberProviderId(request.providerId) ?? 'anthropic';
  const members = Array.isArray(request.members) ? request.members : [];
  return members.some((member) => {
    const memberProviderId =
      normalizeTeamMemberProviderId(member.providerId) ??
      normalizeTeamMemberProviderId((member as { provider?: unknown }).provider) ??
      defaultProviderId;
    return memberProviderId === 'codex';
  });
}

export function buildEffectiveTeamMemberSpec(
  member: TeamMemberInput,
  defaults: {
    providerId?: TeamProviderId;
    model?: string;
    effort?: TeamCreateRequest['effort'];
    syncModelsWithLead?: boolean;
  }
): TeamMemberInput {
  const memberProviderId = normalizeTeamMemberProviderId(member.providerId);
  const defaultProviderId = normalizeTeamMemberProviderId(defaults.providerId) ?? 'anthropic';
  const effectiveProviderId = memberProviderId ?? defaultProviderId ?? 'anthropic';
  const explicitMemberModel = getExplicitLaunchModelSelection(member.model);
  const usesDefaultProvider = memberProviderId == null || memberProviderId === defaultProviderId;
  const inheritsLeadModel = defaults.syncModelsWithLead !== false && usesDefaultProvider;
  const model =
    explicitMemberModel ||
    (inheritsLeadModel ? getExplicitLaunchModelSelection(defaults.model) : undefined) ||
    undefined;
  const effort =
    member.effort ?? (inheritsLeadModel && !explicitMemberModel ? defaults.effort : undefined);

  return {
    ...member,
    providerId: effectiveProviderId,
    model,
    effort,
  };
}

export function buildEffectiveTeamMemberSpecs(
  members: TeamCreateRequest['members'],
  defaults: {
    providerId?: TeamProviderId;
    model?: string;
    effort?: TeamCreateRequest['effort'];
    syncModelsWithLead?: boolean;
  }
): TeamCreateRequest['members'] {
  return members.map((member) => buildEffectiveTeamMemberSpec(member, defaults));
}
