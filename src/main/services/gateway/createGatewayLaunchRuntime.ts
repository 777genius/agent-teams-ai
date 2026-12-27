import { AsyncResource } from 'node:async_hooks';

import { getManagedModelRoute, toOpenCodeGatewayProviderId } from '@features/gateway-provider/main';
import { TeamProjectContextRegistry } from '@features/team-project-context/main';
import { createMemberGatewayRuntimeSeams } from '@main/services/team/provisioning/TeamProvisioningMemberGatewayRuntime';
import { createLogger } from '@shared/utils/logger';

import { GatewayRunMetadataStore } from './GatewayRunMetadataStore';
import { createHostGatewayRuntime } from './HostGatewayRuntime';

import type { GatewayProviderFeatureFacade } from '@features/gateway-provider/main';
import type { OpenCodeLocalProviderConnector } from '@features/runtime-provider-management/main';
import type { TokenUsageRunDto } from '@features/token-usage/contracts';
import type { TeamLaunchRuntimeAdapter } from '@main/services/team/runtime';

/** Funding belongs to the authored team; only its proven materialized copy may use it. */
async function gatewayBindingTeamName(executionTeamName: string): Promise<string> {
  // Read the active root on each operation, as the existing context launch owner does.
  const registry = TeamProjectContextRegistry.fromCurrentApp();
  const owner = await registry.resolveOwnedExecutionAlias(executionTeamName);
  if (!owner) return executionTeamName;
  const context = await registry.inspect(owner.logicalTeamName, owner.context.projectPath);
  if (
    !context ||
    context.id !== owner.context.id ||
    context.executionTeamName !== executionTeamName
  )
    throw new Error('Project runtime ownership changed. Retry the launch.');
  if (context.state === 'reserved') {
    // A reservation alone is not authority to read credentials. This existing
    // proof also requires the materialized directory to belong to this profile.
    await registry.assertReservedStopOwnership(owner.logicalTeamName, executionTeamName);
  }
  return owner.logicalTeamName;
}

/** Cross-feature integration belongs to the app shell, not either feature's policy. */
export function createGatewayLaunchRuntime(deps: {
  feature: Pick<
    GatewayProviderFeatureFacade,
    | 'resolveMemberConnection'
    | 'markRuntimeArtifactActive'
    | 'markRuntimeArtifactRetired'
    | 'listGatewayUsageSources'
    | 'listGatewayBindings'
    | 'retireTeamGatewayBindings'
    | 'retireMemberGatewayBindings'
    | 'prepareTeamPurgeRetirement'
    | 'completeTeamPurgeRetirement'
    | 'cancelTeamPurgeRetirement'
    | 'listPendingTeamPurgeRetirements'
    | 'readGatewayRetirementSnapshot'
    | 'retainHostTeamCreation'
    | 'forgetHostTeamCreation'
  >;
  connector: Pick<
    OpenCodeLocalProviderConnector,
    'configureGatewayProvider' | 'retireGatewayProvider'
  >;
  onRetirementFailure?: () => void;
  onRecoveryFailure?: () => void;
  runsPath: string;
  configurationOperation<T>(teamName: string, operation: () => Promise<T>): Promise<T>;
  host?: Pick<
    Parameters<typeof createHostGatewayRuntime>[0],
    'captureHost' | 'readOperation' | 'assertArtifactOwner'
  > & {
    connector: Pick<
      OpenCodeLocalProviderConnector,
      'configureGatewayProvider' | 'retireGatewayProvider'
    >;
  };
}) {
  const metadata = new GatewayRunMetadataStore(deps.runsPath);
  const host =
    deps.host &&
    createHostGatewayRuntime({
      ...deps.host,
      configurationOperation: deps.configurationOperation,
      feature: deps.feature,
      metadata,
      connector: {
        async configureGatewayProvider(input, target, assertCurrent) {
          // Main's existing readiness origin reads the canonical artifact. The
          // selected Host reads its private config; both reference this same source.
          const original = await deps.connector.configureGatewayProvider(
            input,
            target,
            assertCurrent
          );
          assertCurrent?.();
          const captured = await deps.host!.connector.configureGatewayProvider(
            input,
            target,
            assertCurrent
          );
          if (
            original.providerId !== captured.providerId ||
            original.modelRoute !== captured.modelRoute
          )
            throw new Error('Host gateway artifact identity changed.');
          return captured;
        },
      },
      onRecoveryFailure: deps.onRecoveryFailure ?? deps.onRetirementFailure,
    });
  // App composition runs outside a team mutation. Re-enter from that context
  // so cleanup never inherits a caller's reentrant identity/team lock scope.
  const retireStoppedArtifacts = AsyncResource.bind(retireStoppedArtifactsInScope);
  const requestStoppedArtifactRetirement = () => {
    void retireStoppedArtifacts().catch(() => deps.onRetirementFailure?.());
  };
  const seams = createMemberGatewayRuntimeSeams({
    listMemberBindings: async (teamName) => {
      const owner = await gatewayBindingTeamName(teamName);
      const { bindings, sources } = await deps.feature.readGatewayRetirementSnapshot();
      return bindings
        .filter((binding) => binding.teamName === owner)
        .flatMap((binding) => {
          const previous = binding.draftChange?.previous;
          const receipts = previous ? [binding, previous] : [binding];
          return receipts.map((receipt) => {
            const source = sources.find(
              (source) => source.gatewayUsageRef === receipt.gatewayUsageRef
            );
            return {
              teamName: binding.teamName,
              memberName: binding.memberName,
              gatewayUsageRef: receipt.gatewayUsageRef,
              managed: source?.managed,
              managedModelRoute: getManagedModelRoute(source),
            };
          });
        });
    },
    hasOpenCodeGatewayProvider: async (providerId) =>
      (await deps.feature.listGatewayUsageSources()).some(
        (source) => toOpenCodeGatewayProviderId(source) === providerId
      ),
    resolveMemberConnection: async (teamName, ...args) =>
      deps.feature.resolveMemberConnection(await gatewayBindingTeamName(teamName), ...args),
    configureOpenCodeLocalProvider: (input, target) =>
      deps.connector.configureGatewayProvider(input, target),
    retireOpenCodeLocalProvider: (target) => deps.connector.retireGatewayProvider(target),
    markRuntimeArtifactActive: (ref) => deps.feature.markRuntimeArtifactActive(ref),
    markRuntimeArtifactRetired: (ref) => deps.feature.markRuntimeArtifactRetired(ref),
    snapshotLaunch: (input) => metadata.snapshotLaunch(input),
    abortUnspawnedLaunch: (id) => metadata.abortUnspawnedLaunch(id),
    confirmLaunchStopped: async (id) => {
      await metadata.confirmLaunchStopped(id);
      requestStoppedArtifactRetirement();
    },
    confirmNativeTeamStopped: (teamName) => metadata.confirmNativeTeamStopped(teamName),
  });
  async function retireStoppedArtifactsInScope(): Promise<void> {
    for (const candidate of await deps.feature.listGatewayUsageSources()) {
      if (candidate.hasActiveBinding || !candidate.hasRuntimeArtifact) continue;
      try {
        // Binding writes and Host preparation take this same team fence. Keep
        // config -> run metadata -> source store ordering through physical
        // retirement and its receipt, so a rebind cannot lose its artifact.
        await deps.configurationOperation(candidate.teamName, () =>
          metadata.runWhenStopped(candidate.gatewayUsageRef, async () => {
            const source = (await deps.feature.listGatewayUsageSources()).find(
              (item) => item.gatewayUsageRef === candidate.gatewayUsageRef
            );
            if (
              !source ||
              source.teamName !== candidate.teamName ||
              source.memberName !== candidate.memberName ||
              source.hasActiveBinding ||
              !source.hasRuntimeArtifact
            )
              return;
            const target = {
              teamName: source.teamName,
              memberName: source.memberName,
              gatewayUsageRef: source.gatewayUsageRef,
            };
            const request = {
              ...target,
              providerId: toOpenCodeGatewayProviderId(target),
            };
            const [result, captured] = await Promise.allSettled([
              deps.connector.retireGatewayProvider(request),
              deps.host
                ? deps.host.connector.retireGatewayProvider(request)
                : Promise.resolve({ retired: true }),
            ]);
            if (
              result.status === 'fulfilled' &&
              captured.status === 'fulfilled' &&
              result.value.retired &&
              captured.value.retired
            )
              await deps.feature.markRuntimeArtifactRetired(source.gatewayUsageRef);
            else throw new Error('A stopped OpenCode artifact owner has not confirmed retirement.');
          })
        );
      } catch {
        deps.onRetirementFailure?.();
      }
    }
  }
  return {
    seams,
    hostOperations: host?.operations,
    hasSourceHistory: (ref: string) => metadata.hasSourceHistory(ref),
    canRetireSource: async (ref: string) => {
      await retireStoppedArtifacts();
      const candidate = (await deps.feature.listGatewayUsageSources()).find(
        (item) => item.gatewayUsageRef === ref
      );
      const observe = async () => {
        let eligible = false;
        await metadata.runWhenStopped(ref, async () => {
          const source = (await deps.feature.listGatewayUsageSources()).find(
            (item) => item.gatewayUsageRef === ref
          );
          eligible = Boolean(
            (!source ||
              (candidate &&
                source.teamName === candidate.teamName &&
                source.memberName === candidate.memberName)) &&
            !source?.hasActiveBinding &&
            !source?.hasRuntimeArtifact
          );
        });
        return eligible;
      };
      // Managed rebind and remote retirement already share recipient lifecycle
      // ownership. Keep the local observation in config -> metadata -> source
      // order. A source removed by confirmed local cleanup cannot publish again
      // without a current binding; its remote receipt still needs retirement.
      return candidate ? deps.configurationOperation(candidate.teamName, observe) : observe();
    },
    retireStoppedArtifacts,
    wrapOpenCodeAdapter<T extends TeamLaunchRuntimeAdapter>(adapter: T): T {
      return new Proxy(adapter, {
        get(target, property) {
          if (property === 'launch')
            return async (input: Parameters<T['launch']>[0]) => {
              const snapshots: string[] = [];
              const bindingTeamName = await gatewayBindingTeamName(input.teamName);
              const sources = await deps.feature.listGatewayUsageSources();
              let result: Awaited<ReturnType<TeamLaunchRuntimeAdapter['launch']>>;
              try {
                for (const member of input.expectedMembers) {
                  const source = sources.find(
                    (source) =>
                      source.teamName === bindingTeamName &&
                      source.memberName === member.name &&
                      member.model?.startsWith(
                        `${toOpenCodeGatewayProviderId({ teamName: source.teamName, memberName: source.memberName, gatewayUsageRef: source.gatewayUsageRef })}/`
                      )
                  );
                  if (source)
                    snapshots.push(
                      await metadata.snapshotLaunch({
                        teamName: input.teamName,
                        memberName: member.name,
                        providerId: 'opencode',
                        gatewayUsageRef: source.gatewayUsageRef,
                        fundingSource: source.fundingSource,
                      })
                    );
                }
                const currentSources = await deps.feature.listGatewayUsageSources();
                const missingArtifact = input.expectedMembers.some((member) =>
                  sources.some(
                    (source) =>
                      member.model?.startsWith(
                        `${toOpenCodeGatewayProviderId({ teamName: source.teamName, memberName: source.memberName, gatewayUsageRef: source.gatewayUsageRef })}/`
                      ) &&
                      !currentSources.find(
                        (current) => current.gatewayUsageRef === source.gatewayUsageRef
                      )?.hasRuntimeArtifact
                  )
                );
                if (missingArtifact) {
                  throw new Error(
                    'Gateway provider artifact changed during preparation. Retry the launch.'
                  );
                }
                result = await target.launch(input);
              } catch (error) {
                const cleanup = await Promise.allSettled(
                  snapshots.map((id) => metadata.abortUnspawnedLaunch(id))
                );
                if (cleanup.some((attempt) => attempt.status === 'rejected'))
                  createLogger('GatewayLaunchRuntime').warn(
                    'Could not close all rejected gateway launch snapshots.'
                  );
                throw error;
              }
              if (result.preLaunchGate)
                await Promise.all(snapshots.map((id) => metadata.abortUnspawnedLaunch(id)));
              else
                await metadata.recordOpenCodeSessions(
                  input.teamName,
                  Object.values(result.members),
                  snapshots
                );
              return result;
            };
          if (property === 'stop')
            return async (input: Parameters<T['stop']>[0]) => {
              const result = await target.stop(input);
              await metadata.confirmOpenCodeStopped(input.teamName, Object.values(result.members));
              // Stop can hold the team lock while a bind waits for it under
              // the identity fence. Only the durable stop receipt is awaited.
              requestStoppedArtifactRetirement();
              return result;
            };
          const value: unknown = Reflect.get(target, property, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    },
    async reconcileRuns(runs: readonly TokenUsageRunDto[]): Promise<TokenUsageRunDto[]> {
      await host?.reconcile().catch(() => (deps.onRecoveryFailure ?? deps.onRetirementFailure)?.());
      const marked = await metadata.reconcileRuns(runs);
      await retireStoppedArtifacts();
      return marked;
    },
  };
}
