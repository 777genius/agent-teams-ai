import { isDeepStrictEqual } from 'node:util';

import {
  legacyDesktopRuntimeSourceTargetId,
  runtimeSourceFamilyAddress,
} from '@agent-teams/legacy-agent-host/runtime-sources';

import { BackendRoutingError, ownerKey } from '../application/backendBinding';

import {
  assertRetainedDesktopBackendDescriptor,
  readRetainedDesktopOwnerOriginal,
} from './loadDesktopBackendDescriptor';

import type {
  DesktopBackendDescriptor,
  RetainedDesktopBackendDescriptor,
} from './loadDesktopBackendDescriptor';
import type { RuntimeSourceGrant } from '@agent-teams/legacy-agent-host/runtime-sources';

/** One original private descriptor binding; no renderer payload or current source pointer contributes. */
function sourceGrantCoordinates(
  descriptor: DesktopBackendDescriptor,
  selected: NonNullable<DesktopBackendDescriptor['management']>[number]
) {
  const owner = descriptor.owners.find((entry) => ownerKey(entry) === ownerKey(selected.owner));
  if (!owner) throw new BackendRoutingError('hold');
  const teamScopes = [
    ...new Map(
      descriptor.handles
        .filter(
          (entry) =>
            entry.contextId === selected.contextId &&
            ownerKey(entry.owner) === ownerKey(selected.owner)
        )
        .map(
          ({ scope }) =>
            [
              JSON.stringify([scope.teamId, scope.projectId, scope.workspaceId]),
              {
                teamId: scope.teamId,
                projectId: scope.projectId,
                workspaceId: scope.workspaceId,
              },
            ] as const
        )
    ).values(),
  ];
  return {
    owner,
    grant: {
      ownerId: selected.owner.ownerId,
      ownerRevision: selected.owner.revision,
      contextId: selected.contextId,
      projectPath: selected.projectPath,
      runtimeId: selected.runtimeId,
      profileId: selected.profileId,
      configRevision: selected.configRevision,
      teamScopes,
    },
  };
}

/** Exact historical recipe, used only after an actual unmarked original selects that branch. */
export function capturedLegacyRuntimeSourceGrant(
  descriptor: DesktopBackendDescriptor,
  selected: NonNullable<DesktopBackendDescriptor['management']>[number]
): RuntimeSourceGrant {
  const { owner, grant } = sourceGrantCoordinates(descriptor, selected);
  return {
    targetId: legacyDesktopRuntimeSourceTargetId(selected, owner),
    ...grant,
  };
}

/** Fresh OpenCode authority comes from the actual retained descriptor and raw Host owner. */
export function capturedRuntimeSourceGrant(
  descriptor: DesktopBackendDescriptor,
  selected: NonNullable<DesktopBackendDescriptor['management']>[number],
  issuer?: RetainedDesktopBackendDescriptor
): RuntimeSourceGrant {
  if (selected.runtimeId !== 'opencode')
    return capturedLegacyRuntimeSourceGrant(descriptor, selected);
  if (!issuer) throw new BackendRoutingError('hold');
  assertRetainedDesktopBackendDescriptor(issuer);
  if (issuer.descriptor !== descriptor) throw new BackendRoutingError('hold');
  const rows =
    descriptor.management?.filter(
      (row) =>
        row.runtimeId === 'opencode' &&
        ownerKey(row.owner) === ownerKey(selected.owner) &&
        row.contextId === selected.contextId &&
        row.projectPath === selected.projectPath &&
        row.profileId === selected.profileId
    ) ?? [];
  if (rows.length !== 1 || !isDeepStrictEqual(rows[0], selected))
    throw new BackendRoutingError('hold');
  const { owner, grant } = sourceGrantCoordinates(descriptor, selected);
  const original = readRetainedDesktopOwnerOriginal(issuer, owner);
  if (!original) throw new BackendRoutingError('hold');
  original.profile.assertCurrent();
  original.descriptor.assertCurrent();
  const address = runtimeSourceFamilyAddress({
    version: 1,
    kind: 'desktop',
    owner: {
      ownerId: original.rawOwner.ownerId,
      profileId: original.rawOwner.profileId,
      storageRoot: original.rawOwner.storageRoot,
    },
    slot: {
      runtimeId: 'opencode',
      contextId: selected.contextId,
      projectPath: selected.projectPath,
      ...(selected.accountScoped ? { profileId: selected.profileId } : {}),
    },
  });
  assertRetainedDesktopBackendDescriptor(issuer);
  readRetainedDesktopOwnerOriginal(issuer, owner);
  return {
    targetId: address.sourceId,
    ...grant,
    runtimeId: 'opencode',
    sourceAuthority: { version: 1, kind: 'desktop' },
  };
}
