import { isDeepStrictEqual } from 'node:util';

import { TeamBudgetLaunchRefusal } from '@features/token-usage/main';

import {
  assertBackendRequestGuard,
  assertIdentity,
  BackendRoutingError,
  ownerKey,
} from '../application/backendBinding';
import { readinessOriginDigest } from '../infrastructure/CapturedReadinessOrigin';

import type { BackendHandle } from '../../contracts';
import type { BackendOwnerRouter, BoundBackendCommand } from '../application/BackendOwnerRouter';
import type { DesktopBackendCompositionContext } from './DesktopBackendCompositionContext';

/** The existing usage policy consumes the name read from this exact Host owner. */
export async function admitCapturedTeamBudget(
  context: DesktopBackendCompositionContext,
  router: BackendOwnerRouter,
  handle: BackendHandle,
  command: BoundBackendCommand
): Promise<void> {
  const admit = context.options.assertTeamBudgetAdmission;
  if (!admit) return;
  const definition = context.definitions().find((row) => row.handleId === handle.handleId);
  const logical = definition?.projectContext
    ? context
        .definitions()
        .find((row) => row.handleId === definition.projectContext!.logicalHandleId)
    : definition;
  if (
    !definition ||
    !logical ||
    logical.projectContext ||
    logical.contextId !== definition.contextId ||
    ownerKey(logical.owner) !== ownerKey(definition.owner)
  )
    throw new BackendRoutingError('binding-conflict');
  const original = structuredClone(definition),
    originalLogical = structuredClone(logical);
  const binding = router.ownerBinding(definition.owner);
  const current = () => {
    assertBackendRequestGuard(command.guard);
    if (
      context.sealed ||
      context.state !== 'ready' ||
      context.router !== router ||
      !context.authorizeHandle(definition.contextId, handle) ||
      !context.authorizeHandle(logical.contextId, { handleId: logical.handleId }) ||
      !isDeepStrictEqual(
        context.definitions().find((row) => row.handleId === handle.handleId),
        original
      ) ||
      !isDeepStrictEqual(
        context.definitions().find((row) => row.handleId === logical.handleId),
        originalLogical
      ) ||
      !isDeepStrictEqual(router.ownerBinding(definition.owner), binding)
    )
      throw new BackendRoutingError('hold');
  };
  current();
  const result = await router.request(
    { handleId: logical.handleId },
    {
      commandId: `budget-read-${readinessOriginDigest([handle, command.commandId])}`,
      method: 'team.snapshot',
      payload: {},
      control: true,
      guard: {
        isCurrent: () => {
          current();
          return true;
        },
      },
    }
  );
  current();
  if (
    !result ||
    typeof result !== 'object' ||
    Array.isArray(result) ||
    result.ok !== true ||
    !result.value ||
    typeof result.value !== 'object' ||
    Array.isArray(result.value)
  )
    throw new BackendRoutingError('hold');
  const teamName = result.value.teamName;
  assertIdentity(teamName);
  try {
    await admit(teamName);
  } catch (error) {
    current();
    throw new BackendRoutingError(
      'budget-blocked',
      'not-dispatched',
      error instanceof TeamBudgetLaunchRefusal && error.reason === 'exceeded'
        ? 'monthly-limit'
        : undefined
    );
  }
  current();
}
