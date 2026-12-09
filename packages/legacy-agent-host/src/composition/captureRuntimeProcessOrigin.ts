import { runtimeAccountTemplateViewForReference } from './runtimeAccountTemplateView.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { providerManagementProfileSchema } from '../management/profile.js';
import { assertRuntimeSourceQualification } from './verifyRuntimeSourceCandidate.js';
import type { FileRuntimeSourceIndex } from '../adapters/profile/FileRuntimeSourceIndex.js';
import type { StoredRuntimeSourceCommand } from '../management/commandRecords.js';
import type { PreparedRuntimeSourceSeeds } from './PreparedRuntimeSourceSeed.js';
import { captureOriginalRuntimeSourceMaterial } from './PreparedRuntimeSourceSeed.js';
import type { ProviderManagementProfile } from '../management/profile.js';

interface RuntimeSourceManagementSelectionPorts {
  profile: TeamHostProfile;
  proofs: PreparedRuntimeSourceSeeds;
  assertCurrent(): void;
  captureHistory(): {
    index: ReturnType<FileRuntimeSourceIndex['read']>;
    rows: StoredRuntimeSourceCommand[];
    assertCurrent(): ReturnType<FileRuntimeSourceIndex['read']>;
  };
  captureOriginalFingerprintIdentity:
    | ((receipt: StoredRuntimeSourceCommand) => CapturedHostFingerprintIdentity)
    | undefined;
  track<T>(
    run: (assertCurrent: () => void) => Promise<T>,
    guard: () => void
  ): RuntimeSourcePreparationFlight<T>;
}
const sourcePreparationHeld = (): never => {
  throw new ManagementCommandError('held');
};

import {
  RuntimeSourceUnavailable,
  selectRuntimeSourceSeed,
  runtimeSourceNativeIdentityMatches,
} from './runtimeSourceGrantAuthority.js';
import { isDeepStrictEqual } from 'node:util';
import {
  resolveRuntimeRecipe,
  runtimeRecipeSelection,
  runtimeRecipeRawSelection,
  runtimeSourceManagementProfile,
  summarizeRuntimeSource,
} from './runtimeRecipe.js';
import { runtimeCaptureCwd, runtimeCaptureSourceSchema } from './runtimeCaptureSource.js';
import { liveRuntimeCaptureSchema } from './liveRuntimeCaptureSchema.js';
import { runtimeDigest } from '../runtime/identity.js';
import { sameProfileDigestPair } from '../management/commandIdentity.js';
import { managementValuesEqual } from '../management/identity.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { readMemberProfilePairs } from './createMemberEntry.js';
import { assertRuntimeTemplateIdentity } from './runtimeTemplateIdentity.js';
import { retainedRuntimeCaptureTemplates } from './retainedRuntimeCapture.js';
import { retainedLiveRuntimeTemplates } from './captureLiveRosterMember.js';
import { RetainedRuntimeRecipeOriginal } from './RetainedRuntimeRecipeOriginal.js';
import { captureScheduledRunTemplates } from './scheduledRunCapture.js';
import type { PreparedRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import { PreparedRuntimeProfileIdentity } from './PreparedRuntimeRecipeTemplates.js';
import type { RuntimeRecipeTemplateIdentity } from './runtimeRecipe.js';

import type { HostedTeam, MemberEntry } from './MemberEntry.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { RuntimeCaptureSource } from './runtimeCaptureSource.js';
import type { RuntimeMemberProfile, RuntimeProfile } from './runtimeProfile.js';
import type {
  RuntimeRecipeSources,
  RuntimeSourceReference,
  RuntimeSourceTeamScope,
  RuntimeSourcePreparationFlight,
  PreparedRuntimeSourceLauncher,
  RuntimeSourceManagementOriginal,
} from './runtimeSourceContracts.js';
import type { RuntimeSourceRecipeOriginal } from './runtimeSourceContracts.js';
import {
  hostLauncherSourceSelectionSchema,
  runtimeSourceProcessOriginSchema,
} from './runtimeSourceProcessOrigin.js';
import type {
  HostLauncherSourceSelection,
  RuntimeSourceProcessOrigin,
} from './runtimeSourceProcessOrigin.js';
import { scheduledRunCaptureSchema } from './scheduledRunCapture.js';
import type { ScheduledRunCapture } from './scheduledRunCapture.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';

export interface RuntimeLauncherSourceOriginal {
  readonly selection: Extract<HostLauncherSourceSelection, { kind: 'runtime-source' }> | undefined;
  assertCurrent(): void;
  prepare(
    identity: CapturedHostFingerprintIdentity,
    assertPreparing: () => void
  ): RuntimeSourcePreparationFlight<PreparedRuntimeSourceLauncher>;
}

/** Raw selectors are observations. Only the same source owner's selected preparation issues an origin. */
export function captureRecipeLauncherSourceSelection(options: {
  profile: TeamHostProfile;
  sources: RuntimeRecipeSources | undefined;
  reference: RuntimeSourceReference | undefined;
  original?: RuntimeSourceRecipeOriginal;
  scope: RuntimeSourceTeamScope;
  projectPath: string;
  teamId: string;
  memberId: string;
  provider: RuntimeMemberProfile['provider'];
  assertOriginal(): void;
  assertQualified(): void;
}): RuntimeLauncherSourceOriginal {
  const { sources, teamId, memberId } = options;
  const configured = options.profile.runtime?.members.some(row => row.teamId === teamId && row.memberId === memberId);
  const accountView = configured || options.original ? undefined : runtimeAccountTemplateViewForReference(options.profile, options.reference, sources);
  const profile = accountView?.profile ?? options.profile;
  const originalProfile = options.profile;
  if (teamId !== options.scope.teamId) throw new RuntimeSourceUnavailable();
  const providerId = options.provider === 'claude' ? 'anthropic' : options.provider;
  const raw = runtimeRecipeRawSelection(profile.runtime, teamId, memberId, providerId, true);
  const recipe = { ...raw.recipe, teamId, memberId };
  const originalScope = structuredClone(options.scope);
  const scope = {
    teamId: options.scope.teamId,
    projectId: options.scope.projectId,
    workspaceId: options.scope.workspaceId,
  };
  // A captured recipe reference also names its member; the selection and the source reference are
  // exactly { sourceId, revision } and the member is passed separately.
  const sourceOnly = (value: RuntimeSourceReference | undefined) =>
    value === undefined ? undefined : { sourceId: value.sourceId, revision: value.revision };
  const reference = sourceOnly(options.reference);
  const capturedOriginal = options.original;
  const expected = {
    slot: raw.slot,
    scope,
    projectPath: options.projectPath,
    selection: reference ? { kind: 'reference' as const, reference } : { kind: 'absent' as const },
  };
  const source =
    capturedOriginal ??
    sources?.captureRecipeSelection?.({
      slot: raw.slot,
      scope,
      projectPath: options.projectPath,
      selection: reference ? { kind: 'reference', reference } : { kind: 'absent' },
    });
  if ((reference && !source) || (source && !isDeepStrictEqual(source.reference, reference)))
    throw new RuntimeSourceUnavailable();
  if (source) {
    if (!sources?.assertRecipeSelection || !sources.assertRecipeOriginal)
      throw new RuntimeSourceUnavailable();
    sources.assertRecipeSelection(source, expected);
  }
  const selection = reference
    ? hostLauncherSourceSelectionSchema.parse({
        kind: 'runtime-source',
        ...reference,
        role: raw.slot.kind,
        index: raw.slot.index,
        memberId,
        scope,
        projectPath: options.projectPath,
      })
    : undefined;
  if (selection?.kind === 'management-source') throw new RuntimeSourceUnavailable();
  let lost = false;
  const assertCurrent = () => {
    if (lost) throw new RuntimeSourceUnavailable();
    try {
      options.assertOriginal();
      accountView?.assertCurrent();
      if (source) sources!.assertRecipeOriginal!(source, expected);
      if (
        options.profile !== originalProfile ||
        options.sources !== sources ||
        options.original !== capturedOriginal ||
        options.provider !== raw.recipe.provider ||
        options.teamId !== teamId ||
        options.memberId !== memberId ||
        options.projectPath !== expected.projectPath ||
        !isDeepStrictEqual(options.scope, originalScope) ||
        !isDeepStrictEqual(sourceOnly(options.reference), reference) ||
        !isDeepStrictEqual(
          runtimeRecipeRawSelection(profile.runtime, teamId, memberId, providerId, true),
          raw
        )
      )
        throw new RuntimeSourceUnavailable();
      options.assertOriginal();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  assertCurrent();
  return Object.freeze({
    selection,
    assertCurrent,
    prepare(identity: CapturedHostFingerprintIdentity, assertPreparing: () => void) {
      const current = () => {
        assertCurrent();
        assertPreparing();
        assertCurrent();
      };
      current();
      if (!source) {
        // The captured original has no source and therefore owns no local material job.
        if (reference) throw new RuntimeSourceUnavailable();
        const stable = () => {
          assertCurrent();
          identity.assertCurrent();
          options.assertQualified();
          assertCurrent();
        };
        stable();
        return Object.freeze({
          result: Promise.resolve(
            Object.freeze({
              assertCurrent: stable,
              readProcessOrigin: () => {
                stable();
                return undefined;
              },
            })
          ),
          settlement: Promise.resolve(Object.freeze({ confirmed: true as const })),
        });
      }
      if (!sources?.prepareLauncherRecipeSelection) throw new RuntimeSourceUnavailable();
      const flight = sources.prepareLauncherRecipeSelection(source, recipe, identity, current);
      const result = flight.result.then((prepared) => {
        current();
        options.assertQualified();
        const stable = () => {
          prepared.assertCurrent();
          options.assertQualified();
          prepared.assertCurrent();
        };
        stable();
        return Object.freeze({
          assertCurrent: stable,
          readProcessOrigin() {
            stable();
            const origin = prepared.readProcessOrigin();
            if (
              origin &&
              (!selection ||
                origin.sourceId !== selection.sourceId ||
                origin.revision !== selection.revision ||
                origin.origin.kind !== 'runtime' ||
                origin.origin.memberId !== selection.memberId ||
                origin.origin.teamId !== selection.scope.teamId ||
                origin.origin.projectPath !== selection.projectPath ||
                !isDeepStrictEqual(origin.origin.scope, selection.scope))
            )
              throw new RuntimeSourceUnavailable();
            stable();
            return origin;
          },
        });
      });
      return Object.freeze({ result, settlement: flight.settlement });
    },
  });
}

/** Captures the full qualified entry in memory before any Header or material preparation. */
export function captureMemberLauncherSourceSelection(
  profile: TeamHostProfile,
  entry: MemberEntry,
  sources?: RuntimeRecipeSources
): RuntimeLauncherSourceOriginal {
  const team = entry.team,
    owner = team.owner,
    scope = structuredClone(team.definition.scope);
  const original = structuredClone({
    profile: entry.profile,
    baseProfile: entry.baseProfile,
    binding: entry.binding,
    config: entry.config,
    selection: entry.selection,
    capture: team.capture,
    liveRosterCapture: entry.liveRosterCapture,
    launchId: team.launchId,
  });
  const assertOriginal = () => {
    if (
      entry.team !== team ||
      team.owner !== owner ||
      !isDeepStrictEqual(team.definition.scope, scope) ||
      !isDeepStrictEqual(
        {
          profile: entry.profile,
          baseProfile: entry.baseProfile,
          binding: entry.binding,
          config: entry.config,
          selection: entry.selection,
          capture: team.capture,
          liveRosterCapture: entry.liveRosterCapture,
          launchId: team.launchId,
        },
        original
      )
    )
      throw new RuntimeSourceUnavailable();
  };
  const qualified = () => {
    assertOriginal();
    readMemberProfilePairs(entry);
    assertOriginal();
  };
  if (entry.liveRosterCapture)
    return captureLiveRosterLauncherSourceSelection(
      profile,
      team,
      entry.liveRosterCapture,
      entry.baseProfile,
      sources,
      assertOriginal,
      qualified
    );
  const capture =
    team.capture === undefined ? undefined : runtimeCaptureSourceSchema.parse(team.capture);
  const reference = capture?.recipeSources?.find((row) => row.memberId === entry.profile.memberId);
  const member = capture?.members.find((row) => row.memberId === entry.profile.memberId);
  if (reference && !member) throw new RuntimeSourceUnavailable();
  return captureRecipeLauncherSourceSelection({
    profile,
    sources,
    reference,
    scope,
    projectPath:
      capture && member
        ? runtimeCaptureCwd({ savedSettings: capture.savedSettings }, member)
        : entry.baseProfile.cwd,
    teamId: scope.teamId,
    memberId: entry.profile.memberId,
    provider: entry.baseProfile.provider,
    assertOriginal,
    assertQualified: qualified,
  });
}

export function captureLiveRosterLauncherSourceSelection(
  profile: TeamHostProfile,
  team: HostedTeam,
  raw: unknown,
  baseProfile: RuntimeMemberProfile,
  sources?: RuntimeRecipeSources,
  assertOriginal: () => void = () => {},
  assertQualified: () => void = assertOriginal
): RuntimeLauncherSourceOriginal {
  const capture = liveRuntimeCaptureSchema.parse(raw),
    original = structuredClone(raw);
  const base = structuredClone(baseProfile),
    scope = structuredClone(team.definition.scope);
  const current = () => {
    assertOriginal();
    if (
      !isDeepStrictEqual(raw, original) ||
      !isDeepStrictEqual(baseProfile, base) ||
      !isDeepStrictEqual(team.definition.scope, scope) ||
      capture.member.memberId !== base.memberId ||
      capture.launchId !== (team.launchId ?? scope.runId) ||
      capture.sourceCaptureDigest !== runtimeDigest(team.capture ?? null)
    )
      throw new RuntimeSourceUnavailable();
  };
  current();
  return captureRecipeLauncherSourceSelection({
    profile,
    sources,
    reference: capture.sourceReference,
    scope,
    projectPath: capture.sourceCwd,
    teamId: scope.teamId,
    memberId: base.memberId,
    provider: base.provider,
    assertOriginal: current,
    assertQualified: () => {
      current();
      assertQualified();
      current();
    },
  });
}

export function captureScheduledLauncherSourceSelection(
  profile: TeamHostProfile,
  team: HostedTeam,
  raw: ScheduledRunCapture,
  sources?: RuntimeRecipeSources,
  assertOriginal: () => void = () => {}
): RuntimeLauncherSourceOriginal {
  const capture = scheduledRunCaptureSchema.parse(raw),
    scope = structuredClone(team.definition.scope);
  const current = () => {
    assertOriginal();
    if (
      !isDeepStrictEqual(raw, capture) ||
      !isDeepStrictEqual(team.definition.scope, scope) ||
      capture.teamScope !== runtimeDigest(scope)
    )
      throw new RuntimeSourceUnavailable();
  };
  current();
  return captureRecipeLauncherSourceSelection({
    profile,
    sources,
    reference: capture.source,
    scope,
    projectPath: capture.input.config.cwd,
    teamId: scope.teamId,
    memberId: capture.memberId,
    provider: capture.input.config.providerId === 'codex' ? 'codex' : 'claude',
    assertOriginal: current,
    assertQualified: current,
  });
}

/** Original reference and private recipe only. No current-source selection or persisted profile tag. */
export function captureRecipeProcessOrigin(options: {
  runtime: RuntimeProfile | undefined;
  sources?: RuntimeRecipeSources | undefined;
  templates?: RuntimeRecipeTemplateIdentity | undefined;
  reference?: RuntimeSourceReference | undefined;
  scope: RuntimeSourceTeamScope;
  projectPath: string;
  teamId: string;
  memberId: string;
  provider: RuntimeMemberProfile['provider'];
}): RuntimeSourceProcessOrigin | undefined {
  if (!options.reference) return undefined;
  const seed = resolveRuntimeRecipe(
    options.runtime,
    options.teamId,
    options.memberId,
    options.provider === 'claude' ? 'anthropic' : options.provider,
    true,
    options.templates
  );
  if (!seed.windowsBroker) return undefined;
  if (!options.sources?.processOrigin) throw new RuntimeSourceUnavailable();
  return options.sources.processOrigin(options.reference, options.scope, options.projectPath, seed);
}

export function captureRuntimeSourceProcessOrigin(
  profile: TeamHostProfile,
  scope: RuntimeSourceTeamScope,
  teamId: string,
  source: Pick<
    RuntimeCaptureSource,
    'savedSettings' | 'members' | 'recipeSources' | 'templateIdentity'
  >,
  member: Pick<RuntimeMemberProfile, 'memberId' | 'provider'>,
  sources?: RuntimeRecipeSources,
  templates?: RuntimeRecipeTemplateIdentity
): RuntimeSourceProcessOrigin | undefined {
  const reference = source.recipeSources?.find((row) => row.memberId === member.memberId);
  if (!reference) return undefined;
  const original = source.members.find((row) => row.memberId === member.memberId);
  if (!original) throw new RuntimeSourceUnavailable();
  if (usesTemplate(profile, teamId, member))
    assertRuntimeTemplateIdentity(source.templateIdentity, templates);
  return captureRecipeProcessOrigin({
    runtime: profile.runtime,
    sources,
    templates,
    reference,
    scope,
    projectPath: runtimeCaptureCwd({ savedSettings: source.savedSettings }, original),
    teamId,
    memberId: member.memberId,
    provider: member.provider,
  });
}

export function captureMemberProcessOrigin(
  profile: TeamHostProfile,
  entry: MemberEntry,
  sources?: RuntimeRecipeSources,
  captureTemplates?: () => PreparedRuntimeRecipeTemplates | undefined
): RuntimeSourceProcessOrigin | undefined {
  if (!entry.profile.windowsBroker) return undefined;
  const pairs = readMemberProfilePairs(entry);
  const readProcessOrigin = entry.readProcessOrigin;
  if (readProcessOrigin !== undefined) {
    const origin = readProcessOrigin();
    const result =
      origin === undefined ? undefined : runtimeSourceProcessOriginSchema.parse(origin);
    if (
      entry.readProcessOrigin !== readProcessOrigin ||
      !managementValuesEqual(readMemberProfilePairs(entry), pairs)
    )
      throw new TeamLaunchError('hold', 'runtime-profile-original');
    return result;
  }
  if (entry.liveRosterCapture) {
    const capture = liveRuntimeCaptureSchema.parse(entry.liveRosterCapture);
    const templates =
      !capture.sourceReference ||
      !usesTemplate(profile, entry.team.definition.binding.teamId, entry.baseProfile)
        ? undefined
        : capture.templateIdentity
          ? captureTemplates?.()
          : retainedLiveRuntimeTemplates(profile, entry.team, capture);
    return captureLiveRosterProcessOrigin(
      profile,
      entry.team,
      capture,
      entry.baseProfile,
      sources,
      templates,
      entry.baseProfileIdentity
    );
  }
  if (entry.team.capture === undefined) return undefined;
  const source = runtimeCaptureSourceSchema.parse(entry.team.capture);
  if (!source.recipeSources?.some((reference) => reference.memberId === entry.profile.memberId))
    return undefined;
  const templates = !usesTemplate(profile, entry.team.definition.binding.teamId, entry.profile)
    ? undefined
    : source.templateIdentity
      ? captureTemplates?.()
      : retainedRuntimeCaptureTemplates(profile, entry.team, source);
  return captureRuntimeSourceProcessOrigin(
    profile,
    entry.team.definition.scope,
    entry.team.definition.binding.teamId,
    source,
    entry.profile,
    sources,
    templates
  );
}

/** A live member retains its own original source, outside the initial run's recipe list. */
export function captureLiveRosterProcessOrigin(
  profile: TeamHostProfile,
  team: HostedTeam,
  raw: unknown,
  baseProfile: RuntimeMemberProfile,
  sources?: RuntimeRecipeSources,
  templates?: RuntimeRecipeTemplateIdentity,
  profileIdentity?: PreparedRuntimeProfileIdentity
): RuntimeSourceProcessOrigin | undefined {
  const capture = liveRuntimeCaptureSchema.parse(raw);
  if (capture.configurationIdentity && !PreparedRuntimeProfileIdentity.is(profileIdentity))
    throw new TeamLaunchError('hold', 'runtime-profile-original');
  if (
    capture.member.memberId !== baseProfile.memberId ||
    capture.launchId !== (team.launchId ?? team.definition.scope.runId) ||
    capture.sourceCaptureDigest !== runtimeDigest(team.capture ?? null) ||
    !sameProfileDigestPair(
      capture.configurationDigest,
      capture.configurationIdentity,
      capture.configurationIdentity
        ? profileIdentity!.digest(baseProfile)
        : runtimeDigest(baseProfile),
      capture.configurationIdentity ? profileIdentity!.identity : undefined
    )
  )
    throw new RuntimeSourceUnavailable();
  if (!capture.sourceReference) return undefined;
  const required = usesTemplate(profile, team.definition.binding.teamId, baseProfile);
  const identity = !required
    ? undefined
    : capture.templateIdentity || RetainedRuntimeRecipeOriginal.is(templates)
      ? templates
      : retainedLiveRuntimeTemplates(profile, team, capture);
  if (RetainedRuntimeRecipeOriginal.is(identity)) identity.assertOriginal(capture);
  if (required) assertRuntimeTemplateIdentity(capture.templateIdentity, identity);
  return captureRecipeProcessOrigin({
    runtime: profile.runtime,
    sources,
    templates: identity,
    reference: capture.sourceReference,
    scope: team.definition.scope,
    projectPath: capture.sourceCwd,
    teamId: team.definition.binding.teamId,
    memberId: baseProfile.memberId,
    provider: baseProfile.provider,
  });
}

export function captureScheduledProcessOrigin(
  profile: TeamHostProfile,
  team: HostedTeam,
  capture: ScheduledRunCapture,
  sources?: RuntimeRecipeSources,
  templates?: RuntimeRecipeTemplateIdentity
): RuntimeSourceProcessOrigin | undefined {
  if (!capture.source) return undefined;
  const identity = captureScheduledRunTemplates(profile, team, capture, templates);
  return captureRecipeProcessOrigin({
    runtime: profile.runtime,
    sources,
    templates: identity,
    reference: capture.source,
    scope: team.definition.scope,
    projectPath: capture.input.config.cwd,
    teamId: team.definition.binding.teamId,
    memberId: capture.memberId,
    provider: capture.input.config.providerId === 'codex' ? 'codex' : 'claude',
  });
}

function usesTemplate(
  profile: TeamHostProfile,
  teamId: string,
  member: Pick<RuntimeMemberProfile, 'memberId' | 'provider'>
): boolean {
  return runtimeRecipeSelection(
    profile.runtime,
    teamId,
    member.memberId,
    member.provider === 'claude' ? 'anthropic' : member.provider,
    true
  ).usesTemplate;
}

export function captureManagementRuntimeSourceLauncherSelection(
  ports: RuntimeSourceManagementSelectionPorts,
  coordinates: Pick<ProviderManagementProfile, 'profileId' | 'configRevision'>,
  supplied?: ProviderManagementProfile
): RuntimeSourceManagementOriginal {
  ports.assertCurrent();
  const selected = structuredClone(coordinates);
  if (
    Object.keys(selected).length !== 2 ||
    typeof selected.profileId !== 'string' ||
    typeof selected.configRevision !== 'string'
  )
    sourcePreparationHeld();
  const history = ports.captureHistory();
  const records = history.index.records.filter(
    (row) => `runtime-source:${row.revision}` === selected.profileId
  );
  if (records.length > 1) sourcePreparationHeld();
  const record = records[0];
  if (
    selected.profileId.startsWith('runtime-source:') &&
    (!record || selected.configRevision !== selected.profileId)
  )
    sourcePreparationHeld();
  const rows = ports.profile.management ?? [];
  const seed = record
    ? structuredClone(selectRuntimeSourceSeed(ports.profile, record.grant, true))
    : supplied
      ? providerManagementProfileSchema.parse(supplied)
      : structuredClone(
          rows.find(
            (row) =>
              row.profileId === selected.profileId && row.configRevision === selected.configRevision
          ) ?? sourcePreparationHeld()
        );
  const matches = rows.flatMap((row, index) =>
    row.profileId === seed.profileId &&
    row.configRevision === seed.configRevision &&
    row.provider === seed.provider
      ? [index]
      : []
  );
  if (matches.length > 1 || (record && matches.length !== 1)) sourcePreparationHeld();
  if (
    !record &&
    (seed.profileId !== selected.profileId || seed.configRevision !== selected.configRevision)
  )
    sourcePreparationHeld();
  const index = matches[0];
  const suppliedOriginal = supplied === undefined ? undefined : structuredClone(supplied);
  const receipt = record
    ? (history.rows.find((row) => row.commandId === record.commandId) ?? sourcePreparationHeld())
    : undefined;
  if (receipt && (receipt.phase !== 'published' || receipt.resourceHeld)) sourcePreparationHeld();
  const selection = record
    ? hostLauncherSourceSelectionSchema.parse({
        kind: 'management-source',
        sourceId: record.grant.targetId,
        revision: record.revision,
        index,
        profileId: seed.profileId,
        configRevision: seed.configRevision,
      })
    : undefined;
  if (selection?.kind === 'runtime-source') return sourcePreparationHeld();
  let lost = false;
  let header: CapturedHostFingerprintIdentity | undefined;
  const stable = () => {
    if (lost) sourcePreparationHeld();
    try {
      history.assertCurrent();
      header?.assertCurrent();
      if (
        !isDeepStrictEqual(coordinates, selected) ||
        !isDeepStrictEqual(supplied, suppliedOriginal) ||
        (index !== undefined && !isDeepStrictEqual(ports.profile.management?.[index], seed))
      )
        sourcePreparationHeld();
      if (
        record &&
        !isDeepStrictEqual(selectRuntimeSourceSeed(ports.profile, record.grant, true), seed)
      )
        sourcePreparationHeld();
      history.assertCurrent();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  const material =
    record && receipt
      ? captureOriginalRuntimeSourceMaterial({
          receipt,
          grant: record.grant,
          candidate: record.candidate,
          seed,
          proofs: ports.proofs,
          assertOriginal: stable,
        })
      : undefined;
  const prepare = (assertOperation: () => void) =>
    ports.track(
      async (current) => {
        stable();
        current();
        if (record && receipt) {
          if (receipt.selectionFingerprintKdf !== undefined) {
            header = ports.captureOriginalFingerprintIdentity?.(receipt) ?? sourcePreparationHeld();
            header.assertCurrent();
            if (!isDeepStrictEqual(header.value.fingerprintKdf, receipt.selectionFingerprintKdf))
              sourcePreparationHeld();
          }
          await (material ?? sourcePreparationHeld()).prepare(current);
          stable();
          current();
          assertRuntimeSourceQualification(seed, record.candidate);
          if (
            record.candidate.nativeCli &&
            !runtimeSourceNativeIdentityMatches(seed, record.candidate, receipt)
          )
            sourcePreparationHeld();
        }
        const profile = record
          ? runtimeSourceManagementProfile(
              record,
              seed,
              summarizeRuntimeSource(record.grant, seed, record, sourcePreparationHeld)
            )
          : structuredClone(seed);
        if (
          record &&
          suppliedOriginal !== undefined &&
          !isDeepStrictEqual(profile, suppliedOriginal)
        )
          sourcePreparationHeld();
        const originalProfile = structuredClone(profile);
        const processOrigin = record
          ? runtimeSourceProcessOriginSchema.parse({
              sourceId: record.grant.targetId,
              revision: record.revision,
              origin: {
                kind: 'management',
                profileId: seed.profileId,
                configRevision: seed.configRevision,
              },
            })
          : undefined;
        const originalOrigin = structuredClone(processOrigin);
        const assertCurrent = () => {
          // Material already brackets its pure read with this original's stable guard.
          if (material) material.assertCurrent();
          else stable();
          if (
            !isDeepStrictEqual(profile, originalProfile) ||
            !isDeepStrictEqual(processOrigin, originalOrigin)
          )
            sourcePreparationHeld();
        };
        current();
        assertCurrent();
        return Object.freeze({ profile, processOrigin, assertCurrent });
      },
      () => {
        stable();
        assertOperation();
        stable();
      }
    );
  stable();
  return Object.freeze({ selection, assertCurrent: stable, prepare });
}
