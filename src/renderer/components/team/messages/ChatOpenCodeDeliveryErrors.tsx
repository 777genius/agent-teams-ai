import { RuntimeProviderErrorAlert } from '@features/runtime-provider-management/renderer';

import type { ConversationScope } from '@features/team-direct-chats/renderer';
import type { ResolvedTeamMember } from '@shared/types';

export const ChatOpenCodeDeliveryErrors = ({
  members,
  scope,
}: {
  members: readonly ResolvedTeamMember[];
  scope: ConversationScope;
}): React.JSX.Element | null => {
  if (scope.kind === 'team-feed') return null;

  return (
    <>
      {members.map((member) => {
        const advisory = member.runtimeAdvisory;
        const delivery = advisory?.openCodeDelivery;
        if (!advisory?.message || !delivery) return null;
        const inConversation =
          scope.kind === 'group'
            ? delivery.groupChatId === scope.groupChatId
            : !delivery.groupChatId && member.name.toLowerCase() === scope.participant;
        if (!inConversation) return null;
        return (
          <RuntimeProviderErrorAlert
            key={member.name}
            compact
            testId="chat-opencode-delivery-error"
            message={`${member.name}: ${advisory.message}`}
            reportText={[
              'OpenCode message delivery diagnostics',
              `Member: ${member.name}`,
              `Resolved delivery model: ${delivery.model ?? 'unknown'}`,
              `OpenCode version: ${delivery.runtimeVersion ?? 'unknown'}`,
              `Observed at: ${advisory.observedAt}`,
              delivery.deliveryState ? `Delivery state: ${delivery.deliveryState}` : null,
              delivery.toolNames?.length
                ? `Tools observed: ${delivery.toolNames.join(', ')}`
                : null,
              `Reason: ${advisory.message}`,
              delivery.originalError ? `Original error: ${delivery.originalError}` : null,
            ]
              .filter(Boolean)
              .join('\n')}
          />
        );
      })}
    </>
  );
};
