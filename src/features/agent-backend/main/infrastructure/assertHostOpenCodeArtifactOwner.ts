import { realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { teamHostProfileSchema } from '@agent-teams/legacy-agent-host/team-host';

import {
  assertBackendRequestGuard,
  BackendRoutingError,
  ownerKey,
} from '../application/backendBinding';

import {
  assertRetainedDesktopBackendDescriptor,
  readRetainedDesktopOwnerOriginal,
} from './loadDesktopBackendDescriptor';

import type { BackendRequestGuard } from '../application/backendBinding';
import type { HostTeamOperation } from '../application/HostTeamOperations';
import type { DesktopBackendCompositionContext } from '../composition/DesktopBackendCompositionContext';

const held = (): never => {
  throw new BackendRoutingError('hold');
};

function assertNativeArtifactDirectory(
  profile: { nativeGeneration?: string; environment: Readonly<Record<string, string>> },
  expectedConfigHome: string
): void {
  const env = profile.environment;
  if (
    profile.nativeGeneration === 'v2' ||
    env.XDG_CONFIG_HOME !== expectedConfigHome ||
    env.OPENCODE_DISABLE_PROJECT_CONFIG !== '1' ||
    Object.keys(env).some((key) =>
      ['OPENCODE_CONFIG', 'OPENCODE_CONFIG_DIR'].includes(key.toUpperCase())
    ) ||
    ['XDG_CONFIG_HOME', 'OPENCODE_DISABLE_PROJECT_CONFIG'].some(
      (name) => Object.keys(env).filter((key) => key.toUpperCase() === name).length !== 1
    )
  )
    held();
}

/** Local artifacts qualify only the original selected Host's actual private native directory. */
export function assertHostOpenCodeArtifactOwner(
  context: DesktopBackendCompositionContext,
  operation: HostTeamOperation,
  expectedConfigHome: string,
  guard?: BackendRequestGuard
): readonly Readonly<Record<string, string>>[] {
  assertBackendRequestGuard(guard);
  const environments: Readonly<Record<string, string>>[] = [];
  try {
    const { descriptor, retainedDescriptor: retained, router } = context;
    if (
      context.sealed ||
      context.state !== 'ready' ||
      !descriptor ||
      !retained ||
      !router ||
      retained.descriptor !== descriptor ||
      !isAbsolute(expectedConfigHome) ||
      realpathSync(expectedConfigHome) !== expectedConfigHome
    )
      return held();
    assertRetainedDesktopBackendDescriptor(retained);
    const definition = operation.handle
      ? context.definitions().find((row) => row.handleId === operation.handle!.handleId)
      : undefined;
    if (
      operation.handle
        ? !definition ||
          definition.contextId !== operation.contextId ||
          !context.authorizeHandle(operation.contextId, operation.handle)
        : !descriptor.creation?.contextIds.includes(operation.contextId)
    )
      return held();
    const selected = definition?.owner ?? descriptor.creation?.owner;
    if (
      !selected ||
      ownerKey(selected) !== ownerKey(descriptor.defaultOwner) ||
      router.ownerDisplayRef(selected) !== operation.ownerResourceRef
    )
      return held();
    const owner = descriptor.owners.find((row) => ownerKey(row) === ownerKey(selected));
    const client = context.clients.get(ownerKey(selected));
    if (!owner || !client || !isDeepStrictEqual(client.client.profile, owner.profile))
      return held();
    const original = readRetainedDesktopOwnerOriginal(retained, owner);
    if (!original) return held();
    const profile = teamHostProfileSchema.parse(original.profile.value);
    if (!operation.handle && !profile.creation?.contextIds.includes(operation.contextId))
      return held();
    const templates = profile.runtime?.providerTemplates?.filter(
      (row) => row.provider === 'opencode'
    );
    const management = profile.management?.filter((row) => row.provider === 'opencode');
    if (templates?.length !== 1 || !management?.length) return held();
    for (const native of [
      ...templates,
      ...management,
      ...(profile.runtime?.members.filter((row) => row.provider === 'opencode') ?? []),
    ]) {
      assertNativeArtifactDirectory(native, expectedConfigHome);
      environments.push(Object.freeze({ ...native.environment }));
    }
    original.profile.assertCurrent();
    assertRetainedDesktopBackendDescriptor(retained);
    if (
      context.sealed ||
      context.state !== 'ready' ||
      context.descriptor !== descriptor ||
      context.retainedDescriptor !== retained ||
      context.router !== router ||
      context.clients.get(ownerKey(selected)) !== client ||
      readRetainedDesktopOwnerOriginal(retained, owner) !== original ||
      realpathSync(expectedConfigHome) !== expectedConfigHome
    )
      held();
  } catch {
    throw new BackendRoutingError('hold');
  }
  assertBackendRequestGuard(guard);
  return Object.freeze(environments);
}
