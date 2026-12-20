import { isDeepStrictEqual } from 'node:util';

import {
  scheduledRunInputSchema,
  scheduledRunTransportOriginalSchema,
} from '@agent-teams/legacy-agent-host/scheduled-runs';

import {
  assertBackendRequestGuard,
  BackendRoutingError,
  ownerKey,
} from '../application/backendBinding';
import { refreshRequestedRuntimeSources } from '../application/refreshRequestedRuntimeSources';
import {
  captureRequestReadinessBudget,
  readinessRemaining,
} from '../infrastructure/CapturedReadinessOrigin';
import { CapturedScheduledRuns } from '../infrastructure/CapturedScheduledRuns';

import {
  captureDesktopRuntimeSources,
  prepareRetainedRuntimeTransport,
} from './captureDesktopRuntimeSources';

import type { BackendHandle } from '../../contracts';
import type { BackendRequestGuard } from '../application/backendBinding';
import type { BoundBackendCommand } from '../application/BackendOwnerRouter';
import type { DesktopBackendCompositionContext } from './DesktopBackendCompositionContext';
import type {
  CapturedClaudeConnection,
  CapturedRuntimeTransport,
} from '@agent-teams/legacy-agent-host/runtime-sources';

/** Restored schedules retain the existing owner/router; only a new native start prepares transport. */
export function createDesktopScheduledRunCapture(context: DesktopBackendCompositionContext) {
  return async (
    contextId: string,
    selectedHandle: BackendHandle,
    scheduleId: string,
    guard: BackendRequestGuard
  ) => {
    const handle = Object.freeze({ ...selectedHandle });
    assertBackendRequestGuard(guard);
    await context.initialize();
    assertBackendRequestGuard(guard);
    const router = context.router,
      definition = context.definitions().find((row) => row.handleId === handle.handleId);
    if (!router || !definition || context.sealed || !context.authorizeHandle(contextId, handle))
      throw new BackendRoutingError('forbidden');
    await router.startOwner(definition.owner);
    const owned = {
      isCurrent: () =>
        !context.sealed && context.router === router && context.authorizeHandle(contextId, handle),
    };
    const foreground = { isCurrent: () => owned.isCurrent() && guard.isCurrent() };
    assertBackendRequestGuard(foreground);
    return new CapturedScheduledRuns(async (operation, runId, payload) => {
      const command: BoundBackendCommand = {
        commandId: operation === 'start' ? runId : `${runId}:${operation}`,
        method: `schedule.run.${operation}`,
        payload,
        control: operation !== 'start',
        guard: operation === 'cancel' ? owned : foreground,
      };
      if (
        operation !== 'start' ||
        (!context.options.captureRuntimeTransport && !context.options.captureClaudeConnection)
      )
        return router.request(handle, command);
      const input = scheduledRunInputSchema.parse(structuredClone(payload));
      const descriptor = context.descriptor,
        issuer = context.retainedDescriptor;
      const owner = context.clients.get(ownerKey(definition.owner));
      if (!descriptor || !owner) throw new BackendRoutingError('hold');
      const budget = captureRequestReadinessBudget(owner.client.profile.requestTimeoutMs);
      let material: CapturedRuntimeTransport | undefined;
      let connection: CapturedClaudeConnection | undefined;
      const current = () => {
        assertBackendRequestGuard(foreground);
        readinessRemaining(budget);
        if (
          context.state !== 'ready' ||
          context.descriptor !== descriptor ||
          context.retainedDescriptor !== issuer ||
          context.clients.get(ownerKey(definition.owner)) !== owner
        )
          throw new BackendRoutingError('hold');
        material?.assertCurrent();
        connection?.assertCurrent();
      };
      const preparation = {
        isCurrent: () => {
          try {
            current();
            return true;
          } catch {
            return false;
          }
        },
      };
      const readOriginal = async () => {
        current();
        const reply = await router.request(handle, {
          commandId: `${runId}:transport`,
          method: 'schedule.run.read',
          payload: { runId, scheduleId },
          control: true,
          guard: preparation,
          requestBudget: budget,
          runtimeTransportOriginal: input,
        });
        current();
        if (
          !reply ||
          typeof reply !== 'object' ||
          Array.isArray(reply) ||
          reply.ok !== true ||
          reply.value !== null ||
          Object.keys(reply).some(
            (key) => !['ok', 'value', 'runtimeTransportOriginal'].includes(key)
          )
        )
          throw new BackendRoutingError('hold');
        return scheduledRunTransportOriginalSchema.parse(reply.runtimeTransportOriginal);
      };
      const original = await readOriginal();
      if (original.kind !== 'terminal' && (original.kind === 'fresh' || original.source)) {
        material = context.options.captureRuntimeTransport?.();
        material?.assertCurrent();
        if (original.kind === 'retained' && original.source) {
          connection = await prepareRetainedRuntimeTransport(context, {
            definition,
            reference: original.source,
            provider: original.provider,
            projectPath: original.projectPath,
            material,
            guard: preparation,
            remainingMs: () => readinessRemaining(budget),
          });
        } else if (original.kind === 'fresh') {
          let sources: Awaited<ReturnType<typeof captureDesktopRuntimeSources>>;
          await refreshRequestedRuntimeSources({
            management: descriptor.management ?? [],
            contextId,
            owner: definition.owner,
            projectPath: original.projectPath,
            providerIds: [original.provider === 'claude' ? 'anthropic' : original.provider],
            capture: async (selected, cwd) => {
              sources = await captureDesktopRuntimeSources(
                context,
                selected,
                preparation,
                cwd,
                () => readinessRemaining(budget),
                material
              );
              return sources;
            },
          });
          connection = sources?.readClaudeConnection?.();
        }
        current();
      }
      if (original.kind !== 'terminal' && !isDeepStrictEqual(await readOriginal(), original))
        throw new BackendRoutingError('hold');
      current();
      return router.request(handle, { ...command, guard: preparation, requestBudget: budget });
    }, scheduleId);
  };
}
