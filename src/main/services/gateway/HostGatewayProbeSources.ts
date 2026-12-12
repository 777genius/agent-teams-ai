import { resolveHostGatewayArtifact } from './HostGatewayMemberArtifact';
import { gatewayModel, isManagedHostModel } from './HostGatewayModelSelection';
import { readHostLaunchConfiguration, selectHostGatewayMembers } from './HostGatewayTeamOwnership';

import type { HostGatewayArtifactDeps } from './HostGatewayMemberArtifact';
import type { CaptureHostTeamReads, HostTeamOperation } from '@features/agent-backend/main';
import type { GatewayProviderFeatureFacade } from '@features/gateway-provider/main';

/**
 * Prepare the gateway routes of one serialized Launch check before its first member probe.
 *
 * Every OpenCode probe in the check pins the shared OpenCode config it read. Adding a
 * participant's provider entry later would change that config under the probes that
 * already finished, so all entries are written here first. Each probe keeps its own
 * single-member preparation, which then finds its entry unchanged. No funding snapshot
 * or Host dispatch happens here.
 */
export function createHostGatewayProbeSources(
  deps: HostGatewayArtifactDeps & {
    feature: Pick<GatewayProviderFeatureFacade, 'readGatewayRetirementSnapshot'>;
    captureHost: CaptureHostTeamReads;
    readOperation(operation: HostTeamOperation): Promise<unknown>;
    configurationOperation<T>(teamName: string, operation: () => Promise<T>): Promise<T>;
  }
) {
  const readConfiguration = readHostLaunchConfiguration(deps.readOperation);
  const prepare = async (operation: HostTeamOperation, assertCurrent: () => void) => {
    if (operation.method !== 'team.launch.probe.start' || !operation.handle)
      throw new Error('The original Host model check is unavailable.');
    const selected = await selectHostGatewayMembers(operation, deps, readConfiguration);
    const current = () => {
      assertCurrent();
      selected.current();
    };
    current();
    const [member] = selected.members;
    if (selected.members.length !== 1 || !member || !gatewayModel(member.model)) return;
    await deps.configurationOperation(selected.teamName, async () => {
      current();
      const snapshot = await deps.feature.readGatewayRetirementSnapshot();
      if (isManagedHostModel(member.model, snapshot.sources)) await selected.assertManagedOwner();
      current();
      const artifact = await resolveHostGatewayArtifact(
        deps,
        operation,
        { ...selected, current },
        member,
        snapshot
      );
      current();
      await artifact?.materialize();
    });
  };
  return async (
    operations: readonly HostTeamOperation[],
    assertCurrent: () => void
  ): Promise<void> => {
    // One refused participant must not leave the others to be written between probes.
    let failure: { error: unknown } | undefined;
    for (const operation of operations) {
      assertCurrent();
      try {
        await prepare(structuredClone(operation), assertCurrent);
      } catch (error) {
        failure ??= { error };
      }
      assertCurrent();
    }
    if (failure) throw failure.error;
  };
}
