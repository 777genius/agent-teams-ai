import { isDeepStrictEqual } from 'node:util';

import { isManagedOpenCodeGatewayProviderId } from '@agent-teams/legacy-agent-host/composition/managedOpenCodeProviderId';
import { toOpenCodeGatewayProviderId } from '@features/gateway-provider/main';
import { parseOpenCodeQualifiedModelRef } from '@shared/utils/opencodeModelRef';
import { normalizeOptionalTeamProviderId } from '@shared/utils/teamProvider';

import type {
  GatewayHostCorrelation,
  GatewayHostRunBinding,
  GatewayLaunchSnapshot,
} from './GatewayRunMetadataStore';
import type {
  TeamMemberSettings,
  TeamSavedSettings,
} from '@agent-teams/legacy-agent-host/team/contracts';
import type { HostTeamOperation } from '@features/agent-backend/main';
import type { GatewayUsageSourceInfo } from '@features/gateway-provider/main';

export interface HostGatewayMember {
  name: string;
  memberId?: string;
  provider?: string;
  model?: string;
  expectedBinding?: GatewayHostRunBinding;
}

export function gatewayModel(model: string | undefined) {
  const route = parseOpenCodeQualifiedModelRef(model);
  return route && isManagedOpenCodeGatewayProviderId(route.sourceId) ? route : null;
}

/** V1 bare overrides retain the provider captured by Host; qualified choices replace it. */
export function hostLaunchModel(
  selected: { provider: string; model: string; qualifiedModel?: string } | null,
  override?: string
): string | undefined {
  if (override === undefined) return selected?.qualifiedModel ?? selected?.model;
  if (selected?.provider !== 'opencode' || override.includes('/')) return override;
  const captured = parseOpenCodeQualifiedModelRef(selected.qualifiedModel ?? selected.model);
  return captured ? `${captured.sourceId}/${override}` : override;
}

/** Provider spelling is user-controlled; retained source ownership identifies GetTok. */
export function isManagedHostModel(
  model: string | undefined,
  sources: readonly GatewayUsageSourceInfo[]
): boolean {
  const route = gatewayModel(model);
  return Boolean(
    route &&
    sources.some(
      (source) =>
        (source.managed?.kind === 'gettok' || source.fundingSource === 'gettok') &&
        toOpenCodeGatewayProviderId(source) === route.sourceId
    )
  );
}

/** A Create retry retains its explicit ordinary source, including the authored model selection. */
export function hasRetainedOrdinaryHostCreation(
  operation: HostTeamOperation,
  selected: { teamName: string; members: readonly HostGatewayMember[] },
  rows: readonly (GatewayLaunchSnapshot & { host: GatewayHostCorrelation })[],
  fingerprint: string
): boolean {
  if (
    operation.method !== 'team.creation.submit' ||
    operation.handle ||
    !selected.members.length ||
    rows.length !== selected.members.length ||
    new Set(rows.map((row) => row.memberName)).size !== rows.length ||
    new Set(selected.members.map((member) => member.name)).size !== selected.members.length ||
    !rows.some((row) => isDeepStrictEqual(row.host.original, operation))
  )
    return false;
  return rows.every((row) => {
    const member = selected.members.find((entry) => entry.name === row.memberName);
    return (
      member !== undefined &&
      row.teamName === selected.teamName &&
      row.fundingSource === 'other' &&
      row.gatewayUsageRef === undefined &&
      row.providerId ===
        normalizeOptionalTeamProviderId(
          member.provider === 'claude' ? 'anthropic' : member.provider
        ) &&
      row.host.ownerResourceRef === operation.ownerResourceRef &&
      row.host.contextId === operation.contextId &&
      row.host.commandId === operation.commandId &&
      row.host.operation === 'launch' &&
      row.host.selectionFingerprint === fingerprint &&
      row.host.memberId === member.memberId &&
      isDeepStrictEqual(row.host.expectedBinding, member.expectedBinding) &&
      (!row.host.original || isDeepStrictEqual(row.host.original, operation))
    );
  });
}

/** Saved application selections before Host capture; native profiles remain owned by Host. */
export function configuredHostGatewayMembers(
  saved: TeamSavedSettings,
  members: readonly { name: string; settings: TeamMemberSettings; memberId?: string }[]
): HostGatewayMember[] {
  return [
    { name: 'team-lead', provider: saved.providerId, model: saved.model },
    ...members.map(({ name, settings, memberId }): HostGatewayMember => {
      const provider = settings.providerId ?? saved.providerId;
      return {
        name,
        memberId,
        provider,
        model:
          settings.model && settings.model !== '__provider_default__'
            ? settings.model
            : saved.syncModelsWithLead !== false && provider === saved.providerId
              ? saved.model
              : undefined,
      };
    }),
  ];
}
