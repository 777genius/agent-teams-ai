import { isDeepStrictEqual } from 'node:util';

import {
  assertRuntimeSourceScopeAvailable,
  providerManagementProfileSchema,
  runtimeMemberProfileSchema,
  runtimeRecipeRawSelection,
  runtimeSourceRecipeIdentity,
} from '@agent-teams/legacy-agent-host/owned-process';

import type {
  CapturedHostFingerprintIdentity,
  HostLauncherSourceSelection,
  NativeProcessProfile,
  PreparedRuntimeSourceBase,
  ProviderManagementProfile,
  ResolvedLaunchSpec,
  RetainedRuntimeSourceSelection,
  RuntimeMemberProfile,
  RuntimeSourceProcessContext,
  RuntimeSourceProcessOrigin,
} from '@agent-teams/legacy-agent-host/owned-process';
import type {
  RuntimeTransportReference,
  RuntimeTransportSeed,
} from '@agent-teams/legacy-agent-host/runtime-sources';

/** Called only after the completed source cell has checked this exact origin and original seed. */
export function projectWindowsSourcePrivateReferences(
  selected: RetainedRuntimeSourceSelection,
  origin: RuntimeSourceProcessOrigin
) {
  const { seed } = selected;
  const runtimeTransport:
    | { reference: RuntimeTransportReference; seed: RuntimeTransportSeed }
    | undefined = origin.runtimeTransport
    ? {
        reference: origin.runtimeTransport,
        seed: {
          provider: seed.provider,
          profileId: seed.profileId,
          configRevision: seed.configRevision,
        },
      }
    : undefined;
  return structuredClone({ claudeConnection: origin.claudeConnection, runtimeTransport });
}

export type WindowsOriginalSourceAssociation =
  | { kind: 'management'; index: number; raw: ProviderManagementProfile }
  | { kind: 'member' | 'template' | 'account-template'; index: number; raw: RuntimeMemberProfile };

type Original = NativeProcessProfile & {
  provider: 'claude' | 'codex' | 'opencode';
  association?: WindowsOriginalSourceAssociation;
};

export const sameWindowsSourceCoordinates = (
  selection: HostLauncherSourceSelection,
  origin: RuntimeSourceProcessOrigin
) =>
  selection.sourceId === origin.sourceId &&
  selection.revision === origin.revision &&
  (selection.kind === 'management-source'
    ? origin.origin.kind === 'management' &&
      selection.profileId === origin.origin.profileId &&
      selection.configRevision === origin.origin.configRevision
    : origin.origin.kind === 'runtime' &&
      selection.memberId === origin.origin.memberId &&
      selection.projectPath === origin.origin.projectPath &&
      isDeepStrictEqual(selection.scope, origin.origin.scope));

/** Retain the actual unfiltered slot and full private original; no BASE is computed during startup. */
export function captureWindowsSourceAssociation(
  kind: WindowsOriginalSourceAssociation['kind'],
  raw: Record<string, unknown>,
  index?: number
): WindowsOriginalSourceAssociation | undefined {
  if (index === undefined || !Number.isInteger(index) || index < 0 || index > 255) return;
  if (kind === 'management') {
    const parsed = providerManagementProfileSchema.safeParse(raw);
    return parsed.success ? { kind, index, raw: parsed.data } : undefined;
  }
  const parsed = runtimeMemberProfileSchema.safeParse(raw);
  return parsed.success ? { kind, index, raw: parsed.data } : undefined;
}

/** Pure selected-row relation, checked before the source/BASE material job starts. */
export function matchesWindowsSourceSelection(
  context: RuntimeSourceProcessContext,
  selected: RetainedRuntimeSourceSelection,
  original: Original,
  selection: HostLauncherSourceSelection
): boolean {
  const association = original.association;
  const { seed, record } = selected;
  if (
    !association ||
    selection.sourceId !== record.grant.targetId ||
    selection.revision !== record.revision ||
    original.provider !== seed.provider ||
    association.index !== selection.index
  )
    return false;
  if (association.kind === 'management') {
    return (
      selection.kind === 'management-source' &&
      selection.profileId === seed.profileId &&
      selection.configRevision === seed.configRevision &&
      association.raw.profileId === seed.profileId &&
      association.raw.configRevision === seed.configRevision &&
      isDeepStrictEqual(association.raw, context.management?.[association.index]) &&
      isDeepStrictEqual(association.raw, seed)
    );
  }
  if (selection.kind !== 'runtime-source' || association.kind !== selection.role) return false;
  const teams = context.teams.filter((team) => team.scope.teamId === selection.scope.teamId);
  if (teams.length > 1 || (teams[0] && !isDeepStrictEqual(teams[0].scope, selection.scope)))
    return false;
  try {
    assertRuntimeSourceScopeAvailable(
      context,
      record.grant,
      selection.scope,
      selection.projectPath
    );
    if (association.kind === 'account-template') {
      const account = context.runtime?.accountTemplates?.[association.index];
      return (
        account?.profileId === record.grant.profileId &&
        account.profileId === seed.profileId &&
        seed.provider === 'opencode' &&
        isDeepStrictEqual(account.template, association.raw) &&
        association.raw.provider === 'opencode' &&
        association.raw.accountBinding === seed.accountBinding &&
        isDeepStrictEqual(association.raw.environment, seed.environment) &&
        isDeepStrictEqual(association.raw.executable, seed.executable)
      );
    }
    const provider = original.provider === 'claude' ? 'anthropic' : original.provider;
    const raw = runtimeRecipeRawSelection(
      context.runtime,
      selection.scope.teamId,
      selection.memberId,
      provider,
      true
    );
    return (
      raw.slot.kind === association.kind &&
      raw.slot.index === association.index &&
      isDeepStrictEqual(raw.recipe, association.raw) &&
      (association.kind !== 'member' ||
        (association.raw.teamId === selection.scope.teamId &&
          association.raw.memberId === selection.memberId))
    );
  } catch {
    return false;
  }
}

/** The final origin must consume the same completed narrow proof and exact raw source slot. */
export function matchesWindowsSourceAssociation(
  context: RuntimeSourceProcessContext,
  selected: RetainedRuntimeSourceSelection,
  original: Original,
  spec: ResolvedLaunchSpec,
  captured: RuntimeSourceProcessOrigin,
  prepared?: { base: PreparedRuntimeSourceBase; identity: CapturedHostFingerprintIdentity }
): boolean {
  return (
    (captured.origin.kind !== 'management' || spec.cwd === original.cwd) &&
    matchesWindowsSourceOrigin(context, selected, original, captured, prepared)
  );
}

export function matchesWindowsSourceOrigin(
  context: RuntimeSourceProcessContext,
  selected: RetainedRuntimeSourceSelection,
  original: Original,
  captured: RuntimeSourceProcessOrigin,
  prepared?: { base: PreparedRuntimeSourceBase; identity: CapturedHostFingerprintIdentity }
): boolean {
  const association = original.association;
  if (
    !association ||
    !isDeepStrictEqual(captured.claudeConnection, selected.record.candidate.claudeConnection) ||
    !isDeepStrictEqual(
      captured.runtimeTransport,
      selected.record.candidate.runtimeTransport ?? association.raw.runtimeTransport
    ) ||
    (!selected.record.candidate.runtimeTransport &&
      association.raw.runtimeTransport !== undefined &&
      !isDeepStrictEqual(association.raw.runtimeTransport, selected.seed.runtimeTransport))
  )
    return false;
  const origin = captured.origin;
  if (
    origin.kind === 'runtime' &&
    captured.claudeConnection?.projectPath != null &&
    captured.claudeConnection.projectPath !== origin.projectPath
  )
    return false;
  if (association.kind === 'management')
    return (
      origin.kind === 'management' &&
      matchesWindowsSourceSelection(context, selected, original, {
        kind: 'management-source',
        sourceId: captured.sourceId,
        revision: captured.revision,
        index: association.index,
        profileId: origin.profileId,
        configRevision: origin.configRevision,
      })
    );
  if (
    origin.kind !== 'runtime' ||
    origin.teamId !== origin.scope.teamId ||
    !matchesWindowsSourceSelection(context, selected, original, {
      kind: 'runtime-source',
      sourceId: captured.sourceId,
      revision: captured.revision,
      role: association.kind,
      index: association.index,
      memberId: origin.memberId,
      scope: origin.scope,
      projectPath: origin.projectPath,
    })
  )
    return false;
  try {
    if (original.provider === 'opencode') {
      if (!prepared) return false;
      const expected = prepared.base.read(association.raw, prepared.identity);
      return (
        origin.recipeIdentity === expected.recipeIdentity &&
        isDeepStrictEqual(origin.baseIdentity, expected.baseIdentity)
      );
    }
    return (
      !Object.hasOwn(origin, 'baseIdentity') &&
      origin.recipeIdentity === runtimeSourceRecipeIdentity(association.raw)
    );
  } catch {
    return false;
  }
}
