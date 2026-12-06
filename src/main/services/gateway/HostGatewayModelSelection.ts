import { parseOpenCodeQualifiedModelRef } from '@shared/utils/opencodeModelRef';
import { isManagedOpenCodeGatewayProviderId } from '@agent-teams/legacy-agent-host/composition/managedOpenCodeProviderId';

import type { GatewayHostRunBinding } from './GatewayRunMetadataStore';
import type {
  TeamMemberSettings,
  TeamSavedSettings,
} from '@agent-teams/legacy-agent-host/team/contracts';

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
