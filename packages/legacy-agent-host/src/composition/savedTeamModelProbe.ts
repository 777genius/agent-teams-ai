import { digest, effectId } from '../team/identity.js';
import { createTeamLaunchPreparationInputSchema } from '../team-registry/createLaunchContracts.js';
import { captureDraftSource } from './captureCreateTeamDraft.js';
import { RetainedRuntimeRecipeOriginal } from './RetainedRuntimeRecipeOriginal.js';
import {
  teamModelProbeMechanism,
  V1_NATIVE_MODEL_PROBE_PREFIX,
} from './prepareTeamModelIdentity.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { StoredModelProbe } from '../management/commandRecords.js';
import { runtimeDigest, normalizeBinding } from '../runtime/identity.js';
import { managementValuesEqual } from '../management/identity.js';
import {
  prepareSavedTeamModelSource as source,
  captureDraftModelRecipe,
} from './captureTeamProbePreparation.js';
import type { SavedTeamModelPreparationOptions as Options } from './captureTeamProbePreparation.js';
import type {
  PreparedRuntimeRecipeTemplates,
  PrepareRuntimeRecipeTemplates,
} from './PreparedRuntimeRecipeTemplates.js';
import { retainedRuntimeCaptureTemplates } from './retainedRuntimeCapture.js';
import { assertRuntimeTemplateIdentity } from './runtimeTemplateIdentity.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { selectedLaunchConfiguration } from './executeTeamLaunch.js';
import {
  resolveTeamModelProbeRecipe,
  applyTeamModelProbeSelection,
} from './teamModelProbeRecipe.js';
import { runtimeCaptureCwd, runtimeCaptureSourceSchema } from './runtimeCaptureSource.js';
import {
  captureTeamModelProbe,
  captureLegacyTeamModelProbeIdentity,
  teamModelProbeProfile,
  teamModelProbeEffort,
  teamModelProbeContext,
} from './teamLaunchModelProbe.js';
import { assertCapturedRosterCurrent, isUnstartedCaptureEditable } from './teamRoster.js';
import type { HostedTeam, MemberEntry } from './MemberEntry.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { RuntimeRecipeSources } from './runtimeSourceContracts.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';
import type { TeamModelProbeSelection } from './teamLaunchModelProbe.js';
import type { JsonValue } from '../contracts.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { RetainedLaunchInspection } from './teamRoster.js';
import {
  captureMemberLauncherSourceSelection,
  captureRecipeLauncherSourceSelection,
} from './captureRuntimeProcessOrigin.js';
import { retainedLiveCaptures } from './liveRuntimeCaptureSchema.js';
import { runtimeRecipeRawSelection } from './runtimeRecipe.js';
import { readMemberProfilePairs } from './createMemberEntry.js';
import { holdTeamAuthority } from './holdTeamAuthority.js';

const prefix = 'saved-model-';
export const isSavedTeamModelSource = (sourceId: string) => sourceId.startsWith(prefix);
export const savedTeamModelContext = teamModelProbeContext;
export async function readSavedTeamModelConfiguration(options: Options): Promise<JsonValue> {
  const saved = await source(options);
  return JSON.parse(
    JSON.stringify({
      source: {
        sourceId: saved.sourceId,
        rosterRevision: saved.captured.configurationRevision,
        ...(saved.projectPath === undefined ? {} : { projectPath: saved.projectPath }),
      },
      members: saved.captured.members.map((member, index) => ({
        memberId: member.memberId,
        label: member.name,
        role: member.role,
        selected: selectedLaunchConfiguration(
          saved.profiles[index]!,
          member.role === 'lead' || member.settings.cwd === undefined
        ),
      })),
    })
  ) as JsonValue;
}

export function modelConfigurationFromLaunch(value: JsonValue): JsonValue {
  const view = value as {
    launch: { launchId: string; rosterRevision: string };
    members: JsonValue;
  };
  return {
    source: {
      sourceId: view.launch.launchId,
      rosterRevision: view.launch.rosterRevision,
    },
    members: view.members,
  };
}

export async function captureSavedTeamModelProbe(
  options: Options & {
    input: TeamModelProbeSelection;
    action: 'start' | 'read' | 'cancel';
  }
) {
  const { team, profile, input, action } = options;
  options.assertCurrent();
  const context = savedTeamModelContext(team.definition.binding.teamId, input);
  if (action === 'cancel' && isSavedTeamModelSource(input.launchId))
    // Cleanup survives operator revocation but can only reach the journal's exact
    // original context under the current owner/lease. It cannot resolve a new
    // roster/template/account or admit/read another probe.
    return {
      profile: null,
      context,
      model: input.model,
      effort: input.effort,
      modelContext: input.context,
      isCurrent: () => false,
    };
  team.owner.withLaunchAuthority(
    profile.principalId,
    action === 'start' ? 'control' : 'read',
    () => undefined
  );
  // A probe names the exact project its configuration read applied, never another.
  const sourceOptions =
    input.projectPath === undefined ? options : { ...options, projectPath: input.projectPath };
  const draftPreparation = captureDraftModelRecipe(sourceOptions, input);
  const saved = await source(sourceOptions, action === 'start' ? 'control' : 'read');
  if (
    input.launchId !== saved.sourceId ||
    input.rosterRevision !== saved.captured.configurationRevision ||
    input.projectPath !== saved.projectPath
  )
    throw new TeamLaunchError('conflict', 'saved-model-source');
  const preparedDraft = await draftPreparation?.prepare(saved.identity);
  let processOrigin: RuntimeSourceProcessOrigin | undefined;
  const readTemplates = options.captureTemplates;
  let draftTemplates: { value: PreparedRuntimeRecipeTemplates | undefined } | undefined;
  const savedMember = saved.captured.members.find((member) => member.memberId === input.memberId);
  const recipe = (captureOrigin = false) =>
    resolveTeamModelProbeRecipe({
      runtime: profile.runtime,
      team,
      input,
      saved: saved.profiles.find((member) => member.memberId === input.memberId),
      ...(preparedDraft ? { readPrivateRecipe: () => preparedDraft.read() } : {}),
      readSavedProcessOrigin: () => saved.readProcessOrigin(input.memberId),
      get templates() {
        draftTemplates ??= { value: saved.templates ?? readTemplates?.() };
        draftTemplates.value?.assertCurrent();
        return draftTemplates.value;
      },
      savedTemplates: saved.templates,
      ...(saved.sources ? { sources: saved.sources } : {}),
      sourceReference: saved.captured.recipeSources?.find(
        (reference) => reference.memberId === input.memberId
      ),
      sourceProjectPath: savedMember
        ? runtimeCaptureCwd({ savedSettings: saved.captured.savedSettings }, savedMember)
        : undefined,
      ...(captureOrigin
        ? {
            onProcessOrigin: (value: RuntimeSourceProcessOrigin | undefined) => {
              processOrigin = value;
            },
          }
        : {}),
    });
  const selected = recipe();
  const launcherSource = preparedDraft?.launcherSource ?? saved.launcherSource(input.memberId);
  const originalSelection = structuredClone(selected);
  const effective = applyTeamModelProbeSelection(selected, input);
  let lost = false;
  const current = () => {
    if (lost) return false;
    try {
      saved.proof.assertCurrent();
      launcherSource.assertCurrent();
      preparedDraft?.assertCurrent();
      draftTemplates?.value?.assertCurrent();
      if (!managementValuesEqual(recipe(), originalSelection)) lost = true;
      return !lost;
    } catch {
      lost = true;
      return false;
    }
  };
  const assertSelection = () => {
    if (!current()) throw new TeamLaunchError('conflict', 'probe-selection');
  };
  const preparedProfile = await teamModelProbeProfile(
    effective.provider === 'claude' ? selected : effective,
    saved.identity,
    assertSelection,
    options.assertPreparationCurrent
  );
  assertSelection();
  options.assertPreparationCurrent?.();
  return {
    profile: preparedProfile,
    ...(processOrigin ? { processOrigin } : {}),
    launcherSource,
    launchEvidenceParticipants: saved.captured.members.length,
    provenance: {
      teamBindingDigest: runtimeDigest(team.definition.binding),
      selectionDigest: runtimeDigest(input),
      sourceRevision: input.launchId,
      rosterRevision: input.rosterRevision,
      destinationKeys: [
        runtimeDigest(
          input.draft?.target ?? { launchId: input.launchId, memberId: input.memberId }
        ),
      ],
    },
    readinessCapture: undefined,
    assertReadinessCapture: undefined,
    context,
    model: effective.model,
    providerId:
      effective.provider === 'claude'
        ? 'anthropic'
        : effective.provider === 'codex'
          ? 'codex'
          : effective.nativeOptions.providerId,
    effort: teamModelProbeEffort(effective),
    modelContext: effective.provider === 'claude' ? effective.nativeOptions?.context : undefined,
    isCurrent: current,
  };
}

export function isCurrentCapturedTeam(team: HostedTeam | undefined): boolean {
  if (!team) return false;
  try {
    assertCapturedRosterCurrent(team);
    return true;
  } catch {
    return false;
  }
}

/** The Runtime coordinator supplies its exact owners; saved inspection never becomes a capture. */
export function captureTeamModelProbeSelection(options: {
  profile: TeamHostProfile;
  sources?: RuntimeRecipeSources;
  team: HostedTeam | undefined;
  capturedTeam: HostedTeam | undefined;
  launch: TeamLaunchOwner | undefined;
  entries: readonly MemberEntry[];
  runtime: RuntimeOwner;
  retainedLaunches: ReadonlyMap<string, RetainedLaunchInspection>;
  input: TeamModelProbeSelection;
  action: 'start' | 'read' | 'cancel';
  captureFingerprintIdentity(): CapturedHostFingerprintIdentity;
  captureTemplates?(): PreparedRuntimeRecipeTemplates | undefined;
  prepareTemplates?: PrepareRuntimeRecipeTemplates;
  assertCurrent(): void;
  assertOriginal?(): void;
  assertPreparationCurrent?: (() => void) | undefined;
  initialRuntimeEditable?(): boolean;
  readObservations?(
    teamId: string,
    launchId: string
  ): readonly import('./MemberEntry.js').RuntimeMemberObservation[];
  prepareSelected?(selection: {
    teamId: string;
    launchId: string;
    memberIds: readonly string[];
    assertPreparationCurrent(): void;
  }): Promise<{ team: HostedTeam; entries: MemberEntry[] }>;
}) {
  options.assertCurrent();
  const { capturedTeam: team, launch, action, input } = options;
  const belongs = (entry: MemberEntry) =>
    entry.team === team ||
    (!!team &&
      entry.team.owner === team.owner &&
      entry.binding.teamId === team.definition.binding.teamId &&
      entry.binding.runId === input.launchId);
  const capturedOptions = (legacy = false) => {
    if (!team || !launch) throw new TeamLaunchError('invalid', 'team');
    const source =
      team.capture === undefined ? undefined : runtimeCaptureSourceSchema.parse(team.capture);
    const member = source?.members.find((row) => row.memberId === input.memberId);
    const captureSavedTemplates = () => {
      options.assertCurrent();
      if (!source) return undefined;
      if (source.templateIdentity) {
        if (legacy) throw new TeamLaunchError('conflict', 'probe-selection');
        const templates = options.captureTemplates?.();
        assertRuntimeTemplateIdentity(source.templateIdentity, templates);
        return templates;
      }
      return retainedRuntimeCaptureTemplates(options.profile, team, source, options.assertCurrent);
    };
    return {
      launch,
      team,
      runtime: options.profile.runtime,
      captureSavedTemplates,
      ...(!legacy && options.captureTemplates
        ? { captureTemplates: options.captureTemplates }
        : {}),
      ...(options.sources ? { sources: options.sources } : {}),
      sourceReference: source?.recipeSources?.find((row) => row.memberId === input.memberId),
      sourceProjectPath:
        source && member
          ? runtimeCaptureCwd({ savedSettings: source.savedSettings }, member)
          : undefined,
      input,
      principalId: options.profile.principalId,
      entries: options.entries.filter(belongs),
      assertCurrent: options.assertCurrent,
      ...(options.assertOriginal ? { assertOriginal: options.assertOriginal } : {}),
    };
  };
  if (action === 'cancel') {
    const original = options.team ?? team;
    if (!original) throw new TeamLaunchError('invalid', 'team');
    return {
      profile: null,
      context: teamModelProbeContext(original.definition.binding.teamId, input),
      assertOperationAuthority: (permission: 'read' | 'control') => {
        options.assertCurrent();
        original.owner.withLaunchAuthority(
          options.profile.principalId,
          permission,
          () => undefined
        );
      },
      ...(!input.draft && !isSavedTeamModelSource(input.launchId) && team && launch
        ? { legacyIdentity: () => captureLegacyTeamModelProbeIdentity(capturedOptions(true)) }
        : {}),
      model: input.model,
      effort: input.effort,
      modelContext: input.context,
      isCurrent: () => false,
    };
  }
  if (!team || !launch || isSavedTeamModelSource(input.launchId)) {
    if (!options.team) throw new TeamLaunchError('invalid', 'team');
    const initial = !options.capturedTeam && !options.launch;
    const initialRuntimeEditable = options.initialRuntimeEditable;
    const capturedTeam = options.capturedTeam,
      capturedLaunch = options.launch;
    return captureSavedTeamModelProbe({
      ...options,
      team: options.team,
      assertRuntimeHistory: () => {
        if (
          options.initialRuntimeEditable !== initialRuntimeEditable ||
          options.capturedTeam !== capturedTeam ||
          options.launch !== capturedLaunch ||
          !(initial
            ? initialRuntimeEditable?.() === true
            : isUnstartedCaptureEditable({ ...options, team: options.capturedTeam }))
        )
          throw new TeamLaunchError('hold', 'saved-model-runtime-history');
      },
    });
  }
  // A captured launch already owns its workspace; only saved sources take a selected project.
  if (input.projectPath !== undefined) throw new TeamLaunchError('invalid', 'probe-project');
  assertCapturedRosterCurrent(team);
  const originalSource = structuredClone(team.capture);
  const selection = launch.readModelProbeSelection(action === 'start' ? 'control' : 'read');
  if (selection.launchId !== input.launchId || selection.rosterRevision !== input.rosterRevision)
    throw new TeamLaunchError('conflict', 'probe-selection');
  const current = () => {
    options.assertCurrent();
    // Both Team reads (roster, then Launch selection) share one Team authority lock acquisition.
    holdTeamAuthority(options.profile.owner.storageRoot, team, () => {
      assertCapturedRosterCurrent(team);
      if (
        !managementValuesEqual({ source: team.capture }, { source: originalSource }) ||
        !managementValuesEqual(
          launch.readModelProbeSelection(action === 'start' ? 'control' : 'read'),
          selection
        )
      )
        throw new TeamLaunchError('conflict', 'probe-selection');
    });
  };
  const preparing = () => {
    current();
    options.assertPreparationCurrent?.();
  };
  const observed = options
    .readObservations?.(team.definition.binding.teamId, input.launchId)
    .find((row) => row.profile.memberId === input.memberId);
  const existing = options.entries.find(
    (row) => belongs(row) && row.profile.memberId === input.memberId
  );
  const savedProvider = existing?.profile.provider ?? observed?.profile.provider;
  const desiredProvider =
    input.draft?.providerId === 'anthropic' ? 'claude' : input.draft?.providerId;
  const sameProvider = desiredProvider !== undefined && savedProvider === desiredProvider;
  const captured = capturedOptions();
  const liveOriginal =
    !existing && observed
      ? retainedLiveCaptures(options.profile, team).find((value) => {
          const binding = value.current?.binding ?? value.row.selected?.binding;
          return (
            value.capture.member.memberId === input.memberId &&
            binding &&
            managementValuesEqual(normalizeBinding(binding), observed.binding)
          );
        })
      : undefined;
  const liveCapture = existing?.liveRosterCapture ?? liveOriginal?.capture;
  const originalReference = liveCapture ? liveCapture.sourceReference : captured.sourceReference;
  const sourceProjectPath = liveCapture?.sourceCwd ?? captured.sourceProjectPath;
  const draftPreparation = captureDraftModelRecipe(
    { ...options, team, assertPreparationCurrent: preparing },
    input,
    sameProvider
      ? originalReference
        ? // The captured reference also carries its member; the selection schema is strict.
          {
            kind: 'reference',
            reference: { sourceId: originalReference.sourceId, revision: originalReference.revision },
          }
        : { kind: 'absent' }
      : { kind: 'current' },
    sameProvider ? sourceProjectPath : undefined
  );
  let qualifiedEntry = existing;
  const launcherSource =
    !sameProvider && draftPreparation
      ? draftPreparation.launcherSource
      : existing
        ? captureMemberLauncherSourceSelection(options.profile, existing, options.sources)
        : captureRecipeLauncherSourceSelection({
            profile: options.profile,
            sources: options.sources,
            reference: originalReference,
            scope: team.definition.scope,
            teamId: team.definition.binding.teamId,
            memberId: input.memberId,
            provider:
              savedProvider ??
              (() => {
                throw new TeamLaunchError('hold', 'probe-member');
              })(),
            projectPath:
              sourceProjectPath ??
              runtimeRecipeRawSelection(
                options.profile.runtime,
                team.definition.binding.teamId,
                input.memberId,
                savedProvider === 'claude' ? 'anthropic' : savedProvider,
                true
              ).recipe.cwd,
            assertOriginal() {
              current();
              if (
                liveOriginal &&
                !managementValuesEqual(
                  retainedLiveCaptures(options.profile, team).find(
                    (value) => value.capture.commandId === liveOriginal.capture.commandId
                  )?.capture,
                  liveOriginal.capture
                )
              )
                throw new TeamLaunchError('hold', 'probe-selection');
            },
            assertQualified() {
              current();
              if (!qualifiedEntry) throw new TeamLaunchError('hold', 'probe-selection');
              readMemberProfilePairs(qualifiedEntry);
            },
          });
  return (async () => {
    let entries = options.entries.filter(belongs);
    if (options.prepareSelected && (!input.draft || sameProvider)) {
      const prepared = await options.prepareSelected({
        teamId: team.definition.binding.teamId,
        launchId: input.launchId,
        memberIds: [input.memberId],
        assertPreparationCurrent: preparing,
      });
      current();
      if (prepared.team !== team) throw new TeamLaunchError('hold', 'probe-selection');
      entries = prepared.entries;
      qualifiedEntry = entries.find((entry) => entry.profile.memberId === input.memberId);
    }
    const preparedDraft =
      draftPreparation && (await draftPreparation.prepare(options.captureFingerprintIdentity()));
    current();
    return captureTeamModelProbe({
      ...capturedOptions(),
      entries,
      action,
      launcherSource,
      ...(preparedDraft ? { readPrivateRecipe: () => preparedDraft.read() } : {}),
      captureFingerprintIdentity: options.captureFingerprintIdentity,
      assertPreparationCurrent: preparing,
    });
  })();
}

/** Forward the coordinator's exact owners; no selection, state or new authority is cached here. */
export function captureRuntimeTeamModelProbeSelection(
  host: Pick<
    Parameters<typeof captureTeamModelProbeSelection>[0],
    'profile' | 'sources' | 'captureFingerprintIdentity' | 'captureTemplates' | 'prepareTemplates'
  > & {
    teams: ReadonlyMap<string, HostedTeam>;
    assertWriter(): void;
  },
  state: {
    capturedTeams: ReadonlyMap<string, HostedTeam>;
    launches: ReadonlyMap<string, TeamLaunchOwner>;
    entries: ReadonlyMap<string, MemberEntry>;
    runtime: RuntimeOwner;
    retainedLaunches: ReadonlyMap<string, RetainedLaunchInspection>;
    assertCurrent(): void;
    assertPreparationCurrent?: (() => void) | undefined;
    initialRuntimeEditable?(): boolean;
    readObservations?(
      teamId: string,
      launchId: string
    ): readonly import('./MemberEntry.js').RuntimeMemberObservation[];
    prepareSelected?: Parameters<typeof captureTeamModelProbeSelection>[0]['prepareSelected'];
  },
  teamId: string,
  input: TeamModelProbeSelection,
  action: 'start' | 'read' | 'cancel'
) {
  return captureTeamModelProbeSelection({
    profile: host.profile,
    ...(host.sources ? { sources: host.sources } : {}),
    captureFingerprintIdentity: host.captureFingerprintIdentity,
    ...(host.captureTemplates ? { captureTemplates: host.captureTemplates } : {}),
    ...(host.prepareTemplates ? { prepareTemplates: host.prepareTemplates } : {}),
    assertOriginal: () => host.assertWriter(),
    team: host.teams.get(teamId),
    capturedTeam: state.capturedTeams.get(teamId),
    launch: state.launches.get(teamId),
    entries: [...state.entries.values()],
    runtime: state.runtime,
    retainedLaunches: state.retainedLaunches,
    input,
    action,
    ...(state.initialRuntimeEditable
      ? { initialRuntimeEditable: state.initialRuntimeEditable }
      : {}),
    ...(state.readObservations ? { readObservations: state.readObservations } : {}),
    ...(state.prepareSelected ? { prepareSelected: state.prepareSelected } : {}),
    assertCurrent: state.assertCurrent,
    assertPreparationCurrent: state.assertPreparationCurrent,
  });
}

const createDraftHeld = (): never => {
  throw new TeamLaunchError('conflict', 'creation-source-changed');
};

function legacyProfile(
  recipe: ReturnType<typeof captureDraftSource>['selections'][number]['recipe']
): ProviderManagementProfile {
  const mechanism = teamModelProbeMechanism(recipe);
  const prefix =
    recipe.provider === 'opencode' &&
    recipe.nativeGeneration !== 'v2' &&
    recipe.model.startsWith(recipe.nativeOptions.providerId + '/')
      ? V1_NATIVE_MODEL_PROBE_PREFIX
      : 'team-probe-';
  const key =
    prefix +
    runtimeDigest(
      mechanism.timeoutMs > 30000
        ? { profile: recipe, startupPolicy: 'opencode-v2-probe-budget-v1' }
        : recipe
    );
  return { ...mechanism, profileId: key, configRevision: key };
}

function retainedTemplates(
  input: ReturnType<typeof createTeamLaunchPreparationInputSchema.parse>,
  seedDraftDigest: string,
  original: Readonly<StoredModelProbe>,
  readOriginal: () => unknown,
  assertOriginal: () => void
) {
  return RetainedRuntimeRecipeOriginal.capture({
    teamId: effectId('creation-preflight', seedDraftDigest),
    memberIds: [
      'lead',
      ...input.draft.members.map((member) => effectId('creation-preflight-member', member.name)),
    ],
    original,
    readOriginal,
    assertCurrent: assertOriginal,
  });
}

/** Only the existing owner may use this locator to compare an actual markerless original. */
export function captureLegacyCreateTeamProbeIdentity(
  profile: TeamHostProfile,
  raw: unknown,
  memberName: string,
  assertOriginal: () => void,
  original: Readonly<StoredModelProbe>,
  readOriginal: () => unknown
) {
  assertOriginal();
  const input = createTeamLaunchPreparationInputSchema.parse(raw);
  if (
    original.kind !== 'model.probe' ||
    original.selectionFingerprintKdf !== undefined ||
    original.commandId !==
      effectId('creation-probe', digest(profile.owner), input.preparationId, memberName)
  )
    createDraftHeld();
  const seedDraftDigest = digest({
    owner: profile.owner,
    principalId: profile.principalId,
    draft: input.draft,
    templates: profile.runtime?.providerTemplates ?? [],
  });
  const templates = retainedTemplates(
    input,
    seedDraftDigest,
    original,
    readOriginal,
    assertOriginal
  );
  const captured = captureDraftSource(
    profile,
    input,
    seedDraftDigest,
    false,
    undefined,
    undefined,
    templates
  );
  const row = captured.selections.find((value) => value.memberName === memberName);
  if (!row) throw new TeamLaunchError('conflict', 'creation-probe-selection');
  const selected = legacyProfile(row.recipe);
  const selection = { profile: selected, ...row.selection };
  const context = digest({
    draftDigest: captured.draftDigest,
    preparationId: input.preparationId,
    selection,
  });
  assertOriginal();
  return { profileId: selected.profileId, configRevision: selected.configRevision, context };
}

/** A markerless original may still be read and completed using its exact historical recipe. */
export function captureRetainedCreateTeamDraft(
  profile: TeamHostProfile,
  raw: unknown,
  original: Readonly<StoredModelProbe>,
  assertCurrent: () => void,
  assertOriginal: () => void,
  readOriginal: () => unknown,
  validateWorkspace = true,
  _sources?: RuntimeRecipeSources
) {
  assertOriginal();
  const input = createTeamLaunchPreparationInputSchema.parse(raw);
  const expected = structuredClone(original);
  if (
    original.kind !== 'model.probe' ||
    original.selectionFingerprintKdf !== undefined ||
    original.commandId !==
      effectId('creation-probe', digest(profile.owner), input.preparationId, 'team-lead')
  )
    createDraftHeld();
  const material = structuredClone({
    owner: profile.owner,
    principalId: profile.principalId,
    draft: input.draft,
    templates: profile.runtime?.providerTemplates ?? [],
  });
  const templates = retainedTemplates(
    input,
    digest(material),
    original,
    readOriginal,
    assertCurrent
  );
  // A markerless probe retains no source-reference field. Compare the complete no-source original;
  // a source-associated historical receipt cannot be repaired from today's selected pointer.
  const captured = captureDraftSource(
    profile,
    input,
    digest(material),
    validateWorkspace,
    undefined,
    [],
    templates
  );
  const observation = structuredClone(captured);
  const selections = captured.selections.map((row) => {
    const selection = { profile: legacyProfile(row.recipe), ...row.selection };
    return {
      memberName: row.memberName,
      selection,
      key: digest(selection),
      processOrigin: row.processOrigin,
      recipe: structuredClone(row.recipe),
    };
  });
  const first = selections[0]!;
  if (
    first.selection.profile.profileId !== original.profileId ||
    first.selection.profile.configRevision !== original.configRevision ||
    first.selection.providerId !== original.providerId ||
    first.selection.model !== original.modelId ||
    first.selection.effort !== original.effort ||
    first.selection.context !== original.modelContext ||
    original.context !==
      digest({
        draftDigest: captured.draftDigest,
        preparationId: input.preparationId,
        selection: first.selection,
      })
  )
    createDraftHeld();
  assertOriginal();
  if (!managementValuesEqual(original, expected)) createDraftHeld();
  let lost = false;
  const current = () => {
    if (lost) createDraftHeld();
    try {
      assertCurrent();
      if (
        !profile.creation?.contextIds.includes(input.draft.contextId) ||
        !managementValuesEqual(input, createTeamLaunchPreparationInputSchema.parse(raw)) ||
        !managementValuesEqual(material, {
          owner: profile.owner,
          principalId: profile.principalId,
          draft: input.draft,
          templates: profile.runtime?.providerTemplates ?? [],
        }) ||
        !managementValuesEqual(
          observation,
          captureDraftSource(
            profile,
            input,
            captured.seedDraftDigest,
            validateWorkspace,
            undefined,
            [],
            templates
          )
        )
      )
        createDraftHeld();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  current();
  return {
    input: captured.input,
    draftDigest: captured.draftDigest,
    seedDraftDigest: captured.seedDraftDigest,
    selections,
    sourceSelections: captured.sourceSelections,
    assertCurrent: current,
  };
}
