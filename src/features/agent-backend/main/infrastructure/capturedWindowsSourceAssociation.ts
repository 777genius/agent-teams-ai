import { isDeepStrictEqual } from 'node:util';

import {
  assertRuntimeSourceScopeAvailable,
  providerManagementProfileSchema,
  runtimeMemberProfileSchema,
  runtimeRecipeRawSelection,
  runtimeSourceRecipeIdentity,
} from '@agent-teams/legacy-agent-host/owned-process';

import { createLogger } from '../../../../shared/utils/logger';
import { readStackFunctionNames } from '../../../../shared/utils/stackFunctionNames';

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

// capturedWindowsSourceAssociation.ts relates Main's original process profiles
// to prepared source selections and final private origins. A matching executable
// alone cannot transfer another account, Team, project or configuration into a
// native launch. The relation keeps the original raw slot and source coordinates
// together with prepared private references and, for OpenCode runtime selections,
// the original BASE proof before any selection can be admitted.
//
// Failure observations describe only closed comparison booleans, function
// categories and bounded counts. They retain no source identity, path, credential
// or raw exception. The original predicates and thrown refusals remain the
// authority result when diagnostic projection or logging fails.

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

/** The first closed relation that refuses a captured origin, or null when it matches. */
export function windowsSourceOriginMismatch(
  context: RuntimeSourceProcessContext,
  selected: RetainedRuntimeSourceSelection,
  original: Original,
  captured: RuntimeSourceProcessOrigin,
  prepared?: { base: PreparedRuntimeSourceBase; identity: CapturedHostFingerprintIdentity }
): WindowsSourceOriginMismatch | null {
  const association = original.association;
  if (!association) return 'association';
  if (
    !isDeepStrictEqual(captured.claudeConnection, selected.record.candidate.claudeConnection) ||
    !isDeepStrictEqual(
      captured.runtimeTransport,
      selected.record.candidate.runtimeTransport ?? association.raw.runtimeTransport
    ) ||
    (!selected.record.candidate.runtimeTransport &&
      association.raw.runtimeTransport !== undefined &&
      !isDeepStrictEqual(association.raw.runtimeTransport, selected.seed.runtimeTransport))
  )
    return 'transport';
  const origin = captured.origin;
  if (
    origin.kind === 'runtime' &&
    captured.claudeConnection?.projectPath != null &&
    captured.claudeConnection.projectPath !== origin.projectPath
  )
    return 'project-path';
  if (association.kind === 'management')
    return origin.kind === 'management' &&
      matchesWindowsSourceSelection(context, selected, original, {
        kind: 'management-source',
        sourceId: captured.sourceId,
        revision: captured.revision,
        index: association.index,
        profileId: origin.profileId,
        configRevision: origin.configRevision,
      })
      ? null
      : 'management-selection';
  if (origin.kind !== 'runtime' || origin.teamId !== origin.scope.teamId) return 'runtime-origin';
  if (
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
    return 'runtime-selection';
  try {
    if (original.provider === 'opencode') {
      if (!prepared) return 'base-identity';
      const expected = prepared.base.read(association.raw, prepared.identity);
      if (origin.recipeIdentity !== expected.recipeIdentity) return 'recipe-identity';
      return isDeepStrictEqual(origin.baseIdentity, expected.baseIdentity) ? null : 'base-identity';
    }
    if (Object.hasOwn(origin, 'baseIdentity')) return 'base-identity';
    return origin.recipeIdentity === runtimeSourceRecipeIdentity(association.raw)
      ? null
      : 'recipe-identity';
  } catch {
    return 'thrown';
  }
}

export interface WindowsSourceOriginDetail {
  coordinateMismatch: WindowsSourceOriginMismatch;
  /** Not "projectPath…": the persistent log redacts keys naming a path or project. */
  folderRelation?: 'folded-equal' | 'different';
}

/** The first refusing relation of a coordinate-matched recipe, for a guard refusal diagnostic. */
export function windowsSourceOriginDetail(
  ...args: Parameters<typeof windowsSourceOriginMismatch>
): WindowsSourceOriginDetail | null {
  try {
    const mismatch = windowsSourceOriginMismatch(...args);
    if (mismatch === null) return null;
    return {
      coordinateMismatch: mismatch,
      ...(mismatch === 'project-path' ? { folderRelation: projectPathRelation(args[3]) } : {}),
    };
  } catch {
    return null;
  }
}

export type WindowsSourceOriginMismatch =
  | 'association'
  | 'transport'
  | 'project-path'
  | 'management-selection'
  | 'runtime-origin'
  | 'runtime-selection'
  | 'recipe-identity'
  | 'base-identity'
  | 'thrown';

export function matchesWindowsSourceOrigin(
  ...args: Parameters<typeof windowsSourceOriginMismatch>
): boolean {
  return windowsSourceOriginMismatch(...args) === null;
}

/** SourceCheckSite identifies one allowlisted internal guard category without a raw frame. */
type SourceCheckSite =
  | 'unknown'
  | 'protected-candidate'
  | 'host-header'
  | 'source-material'
  | 'prepared-references';
const boundedCounts = (value: unknown): number[] | null =>
  Array.isArray(value) &&
  value.length === 5 &&
  value.every((count) => Number.isSafeInteger(count) && count >= 0 && count <= 512)
    ? [...(value as number[])]
    : null;
/** Stack frames inspected for one guard category. */
const MAX_SITE_FRAMES = 32;
/** SourceRefusal contains only fixed comparison results, never private source material or raw errors. */
type SourceRefusal =
  | {
      stage: 'guard'; // original guard refusal
      checkSite: SourceCheckSite; // allowlisted internal guard category
      code: 'held' | 'unknown'; // normalized source refusal code
      /** Current retained recipe count, or null when the size lies outside the closed diagnostic bound. */
      recipeCount: number | null;
      /** Launcher recipes left after each filter (all, ready, identity, coordinates, origin), or null. */
      filterCounts: number[] | null;
      /** First refusing origin relation of the first coordinate-matched recipe, when none matched. */
      coordinateMismatch?: WindowsSourceOriginMismatch;
      folderRelation?: 'folded-equal' | 'different';
    }
  | {
      stage: 'selection'; // no single original profile for a selected launcher source
      provider: 'claude' | 'codex' | 'opencode'; // selected source provider
      selectionKind: 'management-source' | 'runtime-source'; // selected source slot kind
      providerProfiles: number; // original profiles of the selected provider
      executableProfiles: number; // of those, profiles with the selected executable digest
      matches: number; // of those, profiles accepted by the selection relation
      sourceMatches: boolean | null; // first candidate: selected source id and revision
      indexMatches: boolean | null; // first candidate: association slot index
      contextMatches: boolean | null; // first management candidate: raw equals current slot
      seedMatches: boolean | null; // first management candidate: raw equals selected seed
      seedFields: string[]; // differing top-level schema field names, never values
    }
  | {
      stage: 'association'; // original association refusal
      provider: 'claude' | 'codex' | 'opencode'; // original source provider
      originKind: 'management' | 'runtime'; // management or runtime origin
      associationPresent: boolean; // original profile slot captured
      connectionMatches: boolean; // private connection reference equality
      transportMatches: boolean; // selected transport reference equality
      inheritedTransportMatches: boolean; // inherited transport matches its seed
      mismatch: WindowsSourceOriginMismatch | null; // first refusing closed relation
      /** For project-path: same path after case and separator folding, or a different path. */
      folderRelation?: 'folded-equal' | 'different';
    };
/** Failure diagnostics retain only closed relations, never source references or error text. */
let refusalObservations = 0;
/**
 * observeSourceRefusal retains at most 64 closed observations per Main module, so the refusal of a
 * late launch in a long journey is not lost to earlier ones.
 * A failed sink consumes its observation budget and leaves the caller's original
 * refusal unchanged, without authorizing a retry.
 */
function observeSourceRefusal(value: SourceRefusal): void {
  try {
    if (refusalObservations++ >= 64) return;
    createLogger('Host:WindowsSourceSelection').diagnostic(
      'Windows source selection refusal',
      value
    );
  } catch {
    // Logging follows a refused guard; it cannot admit work or replace the original exception.
  }
}

/**
 * selectWindowsSourceOriginal keeps the original rule: exactly one profile with the
 * selected provider and executable digest that the selection relation accepts. A miss
 * reports only counts, closed relations and differing schema field names.
 */
export function selectWindowsSourceOriginal<T extends Original>(
  profiles: readonly T[],
  context: RuntimeSourceProcessContext,
  selected: RetainedRuntimeSourceSelection,
  selection: HostLauncherSourceSelection
): T {
  const { seed, record } = selected;
  const executable = profiles.filter(
    (profile) =>
      profile.provider === seed.provider && profile.executable.sha256 === seed.executable.sha256
  );
  const matches = executable.filter((profile) =>
    matchesWindowsSourceSelection(context, selected, profile, selection)
  );
  if (matches.length === 1) return matches[0];
  try {
    const association = executable[0]?.association;
    const management = association?.kind === 'management' ? association : undefined;
    const raw: Record<string, unknown> | undefined = management?.raw;
    const original: Record<string, unknown> = seed;
    const count = (value: number) => Math.min(value, 256);
    observeSourceRefusal({
      stage: 'selection',
      provider: seed.provider,
      selectionKind: selection.kind,
      providerProfiles: count(
        profiles.filter((profile) => profile.provider === seed.provider).length
      ),
      executableProfiles: count(executable.length),
      matches: count(matches.length),
      sourceMatches: association
        ? selection.sourceId === record.grant.targetId && selection.revision === record.revision
        : null,
      indexMatches: association ? association.index === selection.index : null,
      contextMatches: management
        ? isDeepStrictEqual(management.raw, context.management?.[management.index])
        : null,
      seedMatches: raw ? isDeepStrictEqual(raw, original) : null,
      seedFields: raw
        ? [...new Set([...Object.keys(raw), ...Object.keys(original)])]
            .filter(
              (key) => /^[A-Za-z]{1,32}$/.test(key) && !isDeepStrictEqual(raw[key], original[key])
            )
            .sort()
            .slice(0, 16)
        : [],
    });
  } catch {
    // A failed projection cannot replace the original refusal below.
  }
  throw new Error('Captured Main source custody unavailable');
}

/**
 * matchesWindowsSourceOriginObserved retains the original relation predicate unchanged.
 * A failed comparison reports fixed boolean relations only, allowing a Windows
 * owner to distinguish reference construction from later source-custody loss.
 */
const foldPath = (value: string) =>
  value
    .replace(/[\\/]+/g, '\\')
    .replace(/\\$/, '')
    .toLowerCase();
export function projectPathRelation(
  captured: Parameters<typeof windowsSourceOriginMismatch>[3]
): 'folded-equal' | 'different' {
  const connection = captured.claudeConnection?.projectPath;
  const origin = captured.origin.kind === 'runtime' ? captured.origin.projectPath : null;
  return typeof connection === 'string' &&
    typeof origin === 'string' &&
    foldPath(connection) === foldPath(origin)
    ? 'folded-equal'
    : 'different';
}

export function matchesWindowsSourceOriginObserved(
  ...args: Parameters<typeof matchesWindowsSourceOrigin>
): boolean {
  const mismatch = windowsSourceOriginMismatch(...args);
  const result = mismatch === null;
  if (!result) {
    try {
      const [, selected, original, captured] = args;
      const association = original.association;
      observeSourceRefusal({
        stage: 'association',
        provider: original.provider,
        originKind: captured.origin.kind,
        associationPresent: association !== undefined,
        connectionMatches: isDeepStrictEqual(
          captured.claudeConnection,
          selected.record.candidate.claudeConnection
        ),
        transportMatches: isDeepStrictEqual(
          captured.runtimeTransport,
          selected.record.candidate.runtimeTransport ?? association?.raw.runtimeTransport
        ),
        inheritedTransportMatches:
          selected.record.candidate.runtimeTransport !== undefined ||
          association?.raw.runtimeTransport === undefined ||
          isDeepStrictEqual(association.raw.runtimeTransport, selected.seed.runtimeTransport),
        mismatch,
        ...(mismatch === 'project-path' ? { folderRelation: projectPathRelation(captured) } : {}),
      });
    } catch {
      // Diagnostic projection cannot turn the original false relation into a thrown admission result.
    }
  }
  return result;
}

/**
 * observeWindowsSourceSelection rethrows the exact original selection refusal.
 * Its diagnostic projects only an allowlisted function category and recipe count;
 * raw stacks, errors, paths and source identities never enter the logger.
 */
export function observeWindowsSourceSelection(
  run: () => unknown,
  recipeCount: number,
  readFilterCounts: () => number[] | null = () => null,
  readDetail: () => WindowsSourceOriginDetail | null = () => null
): void {
  try {
    run();
  } catch (error) {
    let checkSite: SourceCheckSite = 'unknown';
    try {
      const frames = readStackFunctionNames(error, MAX_SITE_FRAMES);
      if (
        frames.some((frame) =>
          /(?:^|[.$])(?:candidateIdentity|candidateCurrent)(?:[$\d_]+)?$/.test(frame)
        )
      )
        checkSite = 'protected-candidate';
      else if (frames.some((frame) => /(?:^|[.$])FileHostFingerprintIdentity[.$]/.test(frame)))
        checkSite = 'host-header';
      else if (frames.some((frame) => /(?:^|[.$])materialCurrent(?:[$\d_]+)?$/.test(frame)))
        checkSite = 'source-material';
      else if (frames.some((frame) => /(?:^|[.$])preparedReferences(?:[$\d_]+)?$/.test(frame)))
        checkSite = 'prepared-references';
      const code =
        error && typeof error === 'object'
          ? Object.getOwnPropertyDescriptor(error, 'code')?.value
          : undefined;
      observeSourceRefusal({
        stage: 'guard',
        checkSite,
        code: code === 'held' ? 'held' : 'unknown',
        recipeCount:
          Number.isSafeInteger(recipeCount) && recipeCount >= 0 && recipeCount <= 512
            ? recipeCount
            : null,
        filterCounts: boundedCounts(readFilterCounts()),
        ...(readDetail() ?? {}),
      });
    } catch {
      // An unavailable stack formatter cannot change the original refusal or cause a native retry.
    }
    throw error;
  }
}
