import { isManagedOpenCodeGatewayProviderId } from '@agent-teams/legacy-agent-host/composition/managedOpenCodeProviderId';
import { toOpenCodeGatewayProviderId } from '@features/gateway-provider/main';
import { parseOpenCodeQualifiedModelRef } from '@shared/utils/opencodeModelRef';

import type { GatewayHostRunBinding } from './GatewayRunMetadataStore';
import type {
  TeamMemberSettings,
  TeamSavedSettings,
} from '@agent-teams/legacy-agent-host/team/contracts';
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
