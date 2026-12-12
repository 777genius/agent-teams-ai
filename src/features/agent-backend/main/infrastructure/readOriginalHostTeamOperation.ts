import { createTeamRegistryPayloadSchema } from '@agent-teams/legacy-agent-host/team-registry/contracts';
import { createTeamLaunchPreparationInputSchema } from '@agent-teams/legacy-agent-host/team-registry/create-launch-contracts';

import { parseBackendRuntimeOperation } from '../adapters/input/runtimeOperationValues';
import { parseBackendTeamOperation } from '../adapters/input/teamOperationValues';
import {
  assertBackendRequestGuard,
  BackendRoutingError,
  captureBackendPayload,
} from '../application/backendBinding';

import type { BackendHandle } from '../../contracts';
import type { BackendOwnerRef, BackendRequestGuard } from '../application/backendBinding';
import type { BackendOwnerRouter } from '../application/BackendOwnerRouter';
import type { HostTeamOperation } from '../application/HostTeamOperations';
import type { CapturedTeamRegistry } from './CapturedTeamRegistry';
import type { DesktopBackendDescriptor } from './loadDesktopBackendDescriptor';

/** Existing control reads only. Mutable observations do not prove an original command outcome. */
export async function readOriginalHostTeamOperation(
  operation: HostTeamOperation,
  guard: BackendRequestGuard | undefined,
  options: {
    router: Pick<BackendOwnerRouter, 'ownerDisplayRef' | 'startOwner' | 'request'> | undefined;
    definitions: readonly DesktopBackendDescriptor['handles'][number][];
    registry(): Promise<{
      client: Pick<CapturedTeamRegistry, 'lookup' | 'lookupCreation' | 'prepareCreation'>;
      owner: BackendOwnerRef;
    }>;
    authorize(handle: BackendHandle): boolean;
  }
): Promise<unknown> {
  const original = structuredClone(operation);
  assertBackendRequestGuard(guard);
  const router = options.router;
  if (!router) throw new BackendRoutingError('unavailable');
  if (!original.handle) {
    const target = await options.registry();
    if (router.ownerDisplayRef(target.owner) !== original.ownerResourceRef)
      throw new BackendRoutingError('forbidden');
    if (original.method === 'team.registry.create') {
      const expected = createTeamRegistryPayloadSchema.parse(original.payload);
      if (expected.contextId !== original.contextId) throw new BackendRoutingError('forbidden');
      return target.client.lookup(original.commandId, expected, guard);
    }
    const input = createTeamLaunchPreparationInputSchema.parse(original.payload);
    if (input.draft.contextId !== original.contextId) throw new BackendRoutingError('forbidden');
    if (original.method === 'team.creation.prepare') {
      if (original.commandId !== input.preparationId)
        throw new BackendRoutingError('invalid-binding');
      return target.client.prepareCreation('probe.read', input, guard);
    }
    if (original.method === 'team.creation.submit')
      return target.client.lookupCreation(original.commandId, input, guard);
    throw new BackendRoutingError('invalid-binding');
  }
  const definition = options.definitions.find((row) => row.handleId === original.handle!.handleId);
  if (
    !definition ||
    definition.contextId !== original.contextId ||
    router.ownerDisplayRef(definition.owner) !== original.ownerResourceRef ||
    !options.authorize(original.handle)
  )
    throw new BackendRoutingError('forbidden');
  await router.startOwner(definition.owner);
  assertBackendRequestGuard(guard);
  const source = original.payload;
  if (!source || typeof source !== 'object' || Array.isArray(source))
    throw new BackendRoutingError('invalid-binding');
  let method: string, payload: unknown;
  switch (original.method) {
    case 'team.launch.probe.start':
      method = 'team.launch.probe.read';
      payload = source;
      break;
    case 'team.launch.start':
    case 'team.launch.retry':
      method = 'team.launch.read';
      payload = { launchId: source.launchId };
      break;
    case 'team.member.action.execute':
      method = 'team.member.action.lookup';
      payload = {
        launchId: source.launchId,
        memberId: source.memberId,
        originalCommandId: original.commandId,
      };
      break;
    case 'team.roster.replace':
      method = 'team.roster.lookup';
      payload = { expected: source };
      break;
    case 'runtime.open':
    case 'runtime.dispatch':
      if (typeof source.expectedGeneration !== 'string')
        throw new BackendRoutingError('hold', 'unknown');
      method = 'runtime.read';
      payload = { memberId: source.memberId, expectedGeneration: source.expectedGeneration };
      break;
    case 'runtime.read':
    case 'team.lifecycle.purge.lookup':
    case 'team.launch.configuration.read':
    case 'team.launch.restorations.read':
      method = original.method;
      payload = source;
      break;
    default:
      throw new BackendRoutingError('invalid-binding');
  }
  const parsed =
    method === 'runtime.read'
      ? parseBackendRuntimeOperation(method, payload)
      : parseBackendTeamOperation(method, payload);
  return router.request(original.handle, {
    commandId: original.commandId,
    method,
    payload: captureBackendPayload(parsed),
    control: true,
    guard,
    ...(method === 'team.roster.lookup' ? { liveRoster: { phase: 'read' as const } } : {}),
  });
}
