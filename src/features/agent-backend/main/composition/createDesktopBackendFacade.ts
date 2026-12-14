import { BackendOperationsFacade } from '../adapters/input/BackendOperationsFacade';
import { projectBackendResult } from '../adapters/output/projectBackendResult';
import {
  assertBackendRequestGuard,
  BackendRoutingError,
  captureBackendPayload,
  ownerKey,
} from '../application/backendBinding';
import { runHostTeamOperation } from '../application/HostTeamOperations';
import { capturedTeamModelProbeRootId } from '../application/prepareCapturedTeamModels';
import { withCurrentRuntimeConfiguration } from '../application/refreshCapturedRuntimeConfiguration';
import { requestWithLocalModelReadiness } from '../infrastructure/CapturedLocalModelReadiness';
import { CapturedRosterCommands } from '../infrastructure/CapturedRosterCommands';

import { admitCapturedTeamBudget } from './admitCapturedTeamBudget';
import { prepareCapturedRuntimeTransport } from './prepareCapturedRuntimeTransport';
import { recoverCapturedHost } from './recoverCapturedHost';

import type { BackendHandle } from '../../contracts';
import type { BackendLaunchModelSelection } from '../../contracts/launch';
import type { BackendRequestGuard } from '../application/backendBinding';
import type { BackendOwnerRouter } from '../application/BackendOwnerRouter';
import type { DesktopBackendCompositionContext } from './DesktopBackendCompositionContext';

/** Compose the original request and recovery routes over live captured feature state. */
export function createDesktopBackendFacade(
  context: DesktopBackendCompositionContext
): BackendOperationsFacade {
  const target = async (
    handle: BackendHandle,
    guard?: BackendRequestGuard
  ): Promise<BackendOwnerRouter> => {
    await context.initialize();
    if (context.sealed) throw new BackendRoutingError('shutting-down');
    assertBackendRequestGuard(guard);
    const definition = context.definitions().find((entry) => entry.handleId === handle.handleId);
    if (context.state !== 'ready' || !definition || !context.router)
      throw new BackendRoutingError('unavailable');
    // This is the captured client instance, not a recovery/replacement factory.
    await context.router.startOwner(definition.owner);
    if (context.sealed) throw new BackendRoutingError('shutting-down');
    assertBackendRequestGuard(guard);
    return context.router;
  };
  const rosterCommands = context.options.commandRunner
    ? new CapturedRosterCommands(context.options.commandRunner)
    : undefined;
  return new BackendOperationsFacade(
    {
      request: async (handle, command) => {
        const captured = {
          ...command,
          payload: structuredClone(command.payload),
          ...(command.localModelReadinessContext
            ? {
                localModelReadinessContext: {
                  ...command.localModelReadinessContext,
                  ...(command.localModelReadinessContext.view
                    ? { view: structuredClone(command.localModelReadinessContext.view) }
                    : {}),
                },
              }
            : {}),
          ...(command.localModelReadinessTarget
            ? { localModelReadinessTarget: structuredClone(command.localModelReadinessTarget) }
            : {}),
        };
        const router = await target(handle, captured.guard);
        const definition = context.definitions().find((row) => row.handleId === handle.handleId);
        if (!definition) throw new BackendRoutingError('unavailable');
        if (
          captured.method === 'team.launch.probe.start' &&
          context.options.assertTeamBudgetAdmission
        ) {
          const request = {
            handle,
            commandId: captured.commandId,
            operation: 'team.launch.probe.read' as const,
            payload: captured.payload as unknown as BackendLaunchModelSelection,
          };
          const raw = await router.request(handle, {
            ...captured,
            method: request.operation,
            control: true,
          });
          assertBackendRequestGuard(captured.guard);
          const retained = projectBackendResult(request, raw);
          if (!retained.ok) return raw;
          // Preserve the original probe without new budget admission or funding preparation.
          if (retained.value !== null) return router.request(handle, captured);
          await admitCapturedTeamBudget(context, router, handle, captured);
        }
        return runHostTeamOperation(
          context.options.teamOperations?.(),
          {
            ownerResourceRef: router.ownerDisplayRef(definition.owner),
            contextId: definition.contextId,
            handle,
            commandId: captured.commandId,
            method: captured.method,
            payload: captured.payload,
          },
          async (observeRoster) =>
            withCurrentRuntimeConfiguration(
              captured.method === 'team.launch.capture'
                ? (context.descriptor?.management ?? []).filter(
                    (row) =>
                      row.runtimeId === 'claude' &&
                      row.contextId === definition.contextId &&
                      ownerKey(row.owner) === ownerKey(definition.owner)
                  )
                : [],
              async () =>
                requestWithLocalModelReadiness(
                  async () => router,
                  handle,
                  await prepareCapturedRuntimeTransport(
                    context,
                    router,
                    handle,
                    captured,
                    definition
                  ),
                  definition,
                  {
                    requestTimeoutMs: context.clients.get(ownerKey(definition.owner))?.client
                      .profile.requestTimeoutMs,
                    intents: context.options.modelIntents,
                    rosterCommands,
                    admitTeamBudget: context.options.assertTeamBudgetAdmission
                      ? (owner, request) => admitCapturedTeamBudget(context, owner, handle, request)
                      : undefined,
                    ...(observeRoster
                      ? {
                          observeLiveRosterCapture: async ({
                            liveRosterCapture,
                            projectDefinition,
                          }) => {
                            assertBackendRequestGuard(captured.guard);
                            const matches = context
                              .definitions()
                              .filter(
                                (row) =>
                                  row.contextId === definition.contextId &&
                                  ownerKey(row.owner) === ownerKey(definition.owner) &&
                                  row.scope.teamId === liveRosterCapture.teamId &&
                                  (projectDefinition
                                    ? row.projectContext?.logicalHandleId === handle.handleId
                                    : row.handleId === handle.handleId)
                              );
                            if (matches.length !== 1 || context.sealed || context.router !== router)
                              throw new BackendRoutingError('hold', 'unknown');
                            const execution = { handleId: matches[0].handleId };
                            if (!context.authorizeHandle(definition.contextId, execution))
                              throw new BackendRoutingError('forbidden', 'unknown');
                            await observeRoster(liveRosterCapture, execution);
                            assertBackendRequestGuard(captured.guard, 'unknown');
                          },
                        }
                      : {}),
                  }
                )
            )
        );
      },
      requestPair: async (source, destination, command) => {
        const router = await target(source, command.guard);
        const original = context.definitions().find((entry) => entry.handleId === source.handleId);
        if (!original || !context.authorizeHandle(original.contextId, destination))
          throw new BackendRoutingError('forbidden');
        return router.requestPair(source, destination, command);
      },
      lookup: async (handle, commandId, method, guard) =>
        (await target(handle, guard)).lookup(handle, commandId, method, guard),
    },
    rosterCommands,
    (request, guard) =>
      recoverCapturedHost(request, guard, {
        selection: context.options.descriptor,
        descriptor: () => context.descriptor,
        retainedDescriptor: () => context.retainedDescriptor,
        router: () => context.router,
        definitions: () => context.definitions(),
        clients: context.clients,
        isCurrent: () => !context.sealed && context.state === 'ready',
        clientOptions: context.hostClientOptions,
      }),
    async (request, guard, work) => {
      const router = await target(request.handle, guard);
      const definition = context
        .definitions()
        .find((row) => row.handleId === request.handle.handleId);
      if (!definition) throw new BackendRoutingError('unavailable');
      const integrate = context.options.teamOperations?.();
      if (!integrate?.withRosterConfiguration) return work();
      return integrate.withRosterConfiguration(
        {
          ownerResourceRef: router.ownerDisplayRef(definition.owner),
          contextId: definition.contextId,
          handle: { ...request.handle },
          commandId: request.commandId,
          method: request.operation,
          payload: captureBackendPayload(request.payload),
        },
        () => {
          assertBackendRequestGuard(guard);
          if (context.sealed || context.router !== router)
            throw new BackendRoutingError('unavailable');
          return work();
        }
      );
    },
    async (handle, selections, guard) => {
      const integrate = context.options.teamOperations?.();
      if (!integrate?.prepareProbeSources) return;
      const router = await target(handle, guard);
      const definition = context.definitions().find((row) => row.handleId === handle.handleId);
      if (!definition) throw new BackendRoutingError('unavailable');
      const assertCurrent = () => {
        assertBackendRequestGuard(guard);
        if (context.sealed || context.router !== router)
          throw new BackendRoutingError('unavailable');
      };
      await integrate.prepareProbeSources(
        selections.map((selection) => ({
          ownerResourceRef: router.ownerDisplayRef(definition.owner),
          contextId: definition.contextId,
          handle: { ...handle },
          commandId: capturedTeamModelProbeRootId(handle, selection),
          method: 'team.launch.probe.start',
          payload: captureBackendPayload(selection),
        })),
        assertCurrent
      );
      assertCurrent();
    }
  );
}
