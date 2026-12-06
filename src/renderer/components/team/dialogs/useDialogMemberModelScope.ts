import { useMemo } from 'react';

import { useGatewayMemberBindings } from '@features/gateway-provider/renderer';

import { useOpenCodeLocalModelScope } from './useOpenCodeLocalModelScope';

export function useDialogMemberModelScope(
  input: Omit<Parameters<typeof useOpenCodeLocalModelScope>[0], 'members'> & {
    teamName?: string;
    retainedGatewayOwnerKey?: string;
    members: readonly (Parameters<typeof useOpenCodeLocalModelScope>[0]['members'][number] & {
      name: string;
    })[];
  }
) {
  const gatewayBindings = useGatewayMemberBindings(input.enabled ? input.teamName : undefined, {
    memberNames: [
      'team-lead',
      ...input.members.filter((member) => !member.removedAt).map((member) => member.name),
    ],
    mode: 'roster',
    retainedOwnerKey: input.retainedGatewayOwnerKey,
  });
  const openCodeScope = useOpenCodeLocalModelScope(input);
  const scope = useMemo(
    () => ({
      ...openCodeScope,
      gatewayBoundMemberNames: gatewayBindings.boundMemberNames,
      gatewayBindingsPending: gatewayBindings.pending,
      getTokLeadModel: gatewayBindings.bindings?.find(
        (binding) => binding.memberName === 'team-lead' && binding.managed?.kind === 'gettok'
      )?.managed?.modelId,
    }),
    [openCodeScope, gatewayBindings]
  );
  return { scope, gatewayBindings };
}
