import { runtimeDigest } from '../runtime/identity.js';
import { managementValuesEqual } from '../management/identity.js';
import { effectId } from '../team/identity.js';
import { PreparedTeamModelIdentity } from './prepareTeamModelIdentity.js';
import type { PreparedRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import { runtimeProviderId } from './runtimeRecipe.js';
import { retainedRuntimeCaptureTemplates } from './retainedRuntimeCapture.js';
import { assertRuntimeTemplateIdentity } from './runtimeTemplateIdentity.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { selectedLaunchConfiguration } from './executeTeamLaunch.js';
import {
  resolveTeamModelProbeRecipe,
  applyTeamModelProbeSelection,
} from './teamModelProbeRecipe.js';
import { captureRuntimeSourceMaterial, runtimeCaptureUsesTemplates, compileRuntimeMemberProfile, runtimeCaptureCwd, runtimeCaptureSourceSchema } from './runtimeCaptureSource.js';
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

const prefix = 'saved-model-';
export const isSavedTeamModelSource = (sourceId: string) => sourceId.startsWith(prefix);
export const savedTeamModelContext = teamModelProbeContext;
type Options = {
  profile: TeamHostProfile;
  sources?: RuntimeRecipeSources;
  team: HostedTeam;
  captureFingerprintIdentity(): CapturedHostFingerprintIdentity;
  captureTemplates?(): PreparedRuntimeRecipeTemplates | undefined;
  assertCurrent(): void;
  assertPreparationCurrent?: (() => void) | undefined;
  assertRuntimeHistory?(): void;
};

/** Fresh saved choices and exact private recipes; no credential-derived fingerprint is created here. */
function observeSavedSource(options: Options, precedingAuthority?: 'read' | 'control') {
  const { profile, team } = options;
  const readAuthority = (inheritedNamespace?: true) => {
    options.assertCurrent();
    return team.owner.withLaunchAuthority(
      profile.principalId,
      'read',
      (authority) => ({ authority,
        hasCaptures: team.owner.runtimeCaptures(profile.principalId, true).length > 0 }),
      inheritedNamespace
    );
  };
  // A currentness check's adjacent control/read observation shares only this
  // synchronous Team fence. Keep both authority reads and namespace boundaries;
  // Runtime history, roster and source/recipe work start after its release.
  const { authority, hasCaptures } = precedingAuthority === undefined ? readAuthority()
    : team.owner.withLaunchAuthority(profile.principalId, precedingAuthority, () => readAuthority(true));
  if (
    hasCaptures ||
    team.definition.members.some((member) => member.delivery)
  ) {
    if (!options.assertRuntimeHistory) throw new TeamLaunchError('hold', 'saved-model-runtime-history');
    options.assertRuntimeHistory();
  }
  const roster = team.connection.readRoster();
  const templates = runtimeCaptureUsesTemplates(profile, team.definition.binding.teamId, roster)
    ? options.captureTemplates?.() : undefined;
  const { source: captured, recipes } = captureRuntimeSourceMaterial(
    profile,
    team,
    'model-preflight',
    'model-preflight',
    roster,
    { ...(options.sources ? { sources: options.sources } : {}), ...(templates ? { templates } : {}) }
  );
  // Keep the original serialized source allowance, including its fixed-width recipe fields.
  const recipeFieldBytes = Buffer.byteLength(',"recipeDigest":""') + 64;
  if (Buffer.byteLength(JSON.stringify(captured)) + captured.members.length * recipeFieldBytes > 512 * 1024)
    throw new TeamLaunchError('invalid', 'capture-budget');
  options.assertCurrent();
  return { captured, recipes, templates, context: { owner: structuredClone(profile.owner), authority, captured } };
}

/** One protected source identity; repeated member recipes share raw material before the KDF. */
async function source(options: Options, precedingAuthority?: 'read' | 'control') {
  const observed = observeSavedSource(options, precedingAuthority);
  const current = () => {
    observed.templates?.assertCurrent();
    const fresh = observeSavedSource({ ...options, captureTemplates: () => observed.templates }, precedingAuthority);
    if (!managementValuesEqual(fresh.context, observed.context) ||
        fresh.recipes.length !== observed.recipes.length ||
        fresh.recipes.some((recipe, index) => !managementValuesEqual(recipe, observed.recipes[index])))
      throw new TeamLaunchError('conflict', 'saved-model-source');
  };
  const identity = options.captureFingerprintIdentity();
  const proof = await PreparedTeamModelIdentity.prepare({
    purpose: 'saved-team-source-v2', profiles: observed.recipes, context: observed.context,
    identity, assertCurrent: current, assertPreparationCurrent: options.assertPreparationCurrent,
  });
  const { captured, recipes, templates } = observed;
  const lead = captured.members.find(member => member.role === 'lead');
  if (!lead || captured.members.filter(member => member.role === 'lead').length !== 1)
    throw new TeamLaunchError('invalid', 'capture-lead');
  const provider = runtimeProviderId(recipes[captured.members.indexOf(lead)]!);
  const launchId = effectId('team-launch', options.team.definition.binding.teamId, captured.commandId);
  const profiles = captured.members.map((member, index) =>
    compileRuntimeMemberProfile(recipes[index]!, captured, member, provider, launchId));
  proof.assertCurrent();
  options.assertPreparationCurrent?.();
  return { captured, profiles, templates, identity, proof, sourceId: proof.token(prefix) };
}

export async function readSavedTeamModelConfiguration(options: Options): Promise<JsonValue> {
  const saved = await source(options);
  return JSON.parse(
    JSON.stringify({
      source: {
        sourceId: saved.sourceId,
        rosterRevision: saved.captured.configurationRevision,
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
  const saved = await source(options, action === 'start' ? 'control' : 'read');
  if (
    input.launchId !== saved.sourceId ||
    input.rosterRevision !== saved.captured.configurationRevision
  )
    throw new TeamLaunchError('conflict', 'saved-model-source');
  let processOrigin: RuntimeSourceProcessOrigin | undefined;
  const readTemplates = options.captureTemplates;
  let draftTemplates: { value: PreparedRuntimeRecipeTemplates | undefined } | undefined;
  const savedMember = saved.captured.members.find(member => member.memberId === input.memberId);
  const recipe = (captureOrigin = false) =>
    resolveTeamModelProbeRecipe({
      runtime: profile.runtime,
      team,
      input,
      saved: saved.profiles.find((member) => member.memberId === input.memberId),
      get templates() {
        draftTemplates ??= { value: saved.templates ?? readTemplates?.() };
        draftTemplates.value?.assertCurrent();
        return draftTemplates.value;
      },
      savedTemplates: saved.templates,
      ...(options.sources ? { sources: options.sources } : {}),
      sourceReference: saved.captured.recipeSources?.find(reference => reference.memberId === input.memberId),
      sourceProjectPath: savedMember ? runtimeCaptureCwd({ savedSettings: saved.captured.savedSettings }, savedMember) : undefined,
      ...(captureOrigin ? { onProcessOrigin: (value: RuntimeSourceProcessOrigin | undefined) => { processOrigin = value; } } : {}),
    });
  const selected = recipe(true);
  const originalSelection = structuredClone(selected);
  const effective = applyTeamModelProbeSelection(selected, input);
  let lost = false;
  const current = () => {
    if (lost) return false;
    try {
      saved.proof.assertCurrent();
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
    saved.identity, assertSelection, options.assertPreparationCurrent
  );
  assertSelection();
  options.assertPreparationCurrent?.();
  return {
    profile: preparedProfile,
    ...(processOrigin ? { processOrigin } : {}),
    provenance: { teamBindingDigest: runtimeDigest(team.definition.binding),
      selectionDigest: runtimeDigest(input), sourceRevision: input.launchId, rosterRevision: input.rosterRevision,
      destinationKeys: [runtimeDigest(input.draft?.target ?? { launchId: input.launchId, memberId: input.memberId })] },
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
  assertCurrent(): void;
  assertPreparationCurrent?: (() => void) | undefined;
}) {
  options.assertCurrent();
  const { capturedTeam: team, launch, action, input } = options;
  const capturedOptions = (legacy = false) => {
    if (!team || !launch) throw new TeamLaunchError('invalid', 'team');
    const source = team.capture === undefined ? undefined : runtimeCaptureSourceSchema.parse(team.capture);
    const member = source?.members.find(row => row.memberId === input.memberId);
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
      launch, team, runtime: options.profile.runtime, captureSavedTemplates,
      ...(!legacy && options.captureTemplates ? { captureTemplates: options.captureTemplates } : {}),
      ...(options.sources ? { sources: options.sources } : {}),
      sourceReference: source?.recipeSources?.find(row => row.memberId === input.memberId),
      sourceProjectPath: source && member ? runtimeCaptureCwd({ savedSettings: source.savedSettings }, member) : undefined,
      input, principalId: options.profile.principalId,
      entries: options.entries.filter(entry => entry.team === team),
      assertCurrent: options.assertCurrent,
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
        original.owner.withLaunchAuthority(options.profile.principalId, permission, () => undefined);
      },
      ...(!input.draft && !isSavedTeamModelSource(input.launchId) && team && launch
        ? { legacyIdentity: () => captureLegacyTeamModelProbeIdentity(capturedOptions(true)) } : {}),
      model: input.model,
      effort: input.effort,
      modelContext: input.context,
      isCurrent: () => false,
    };
  }
  if (!team || !launch || isSavedTeamModelSource(input.launchId)) {
    if (!options.team) throw new TeamLaunchError('invalid', 'team');
    return captureSavedTeamModelProbe({ ...options, team: options.team,
      assertRuntimeHistory: () => {
        if (!isUnstartedCaptureEditable({ ...options, team: options.capturedTeam }))
          throw new TeamLaunchError('hold', 'saved-model-runtime-history');
      } });
  }
  assertCapturedRosterCurrent(team);
  return captureTeamModelProbe({
    ...capturedOptions(), action,
    captureFingerprintIdentity: options.captureFingerprintIdentity,
    assertPreparationCurrent: options.assertPreparationCurrent,
  });
}

/** Forward the coordinator's exact owners; no selection, state or new authority is cached here. */
export function captureRuntimeTeamModelProbeSelection(
  host: Pick<Parameters<typeof captureTeamModelProbeSelection>[0],
    'profile' | 'sources' | 'captureFingerprintIdentity' | 'captureTemplates'> & { teams: ReadonlyMap<string, HostedTeam> },
  state: {
    capturedTeams: ReadonlyMap<string, HostedTeam>;
    launches: ReadonlyMap<string, TeamLaunchOwner>;
    entries: ReadonlyMap<string, MemberEntry>;
    runtime: RuntimeOwner;
    retainedLaunches: ReadonlyMap<string, RetainedLaunchInspection>;
    assertCurrent(): void;
    assertPreparationCurrent?: (() => void) | undefined;
  },
  teamId: string,
  input: TeamModelProbeSelection,
  action: 'start' | 'read' | 'cancel'
) {
  return captureTeamModelProbeSelection({
    profile: host.profile, ...(host.sources ? { sources: host.sources } : {}),
    captureFingerprintIdentity: host.captureFingerprintIdentity,
    ...(host.captureTemplates ? { captureTemplates: host.captureTemplates } : {}),
    team: host.teams.get(teamId), capturedTeam: state.capturedTeams.get(teamId),
    launch: state.launches.get(teamId), entries: [...state.entries.values()],
    runtime: state.runtime, retainedLaunches: state.retainedLaunches, input, action,
    assertCurrent: state.assertCurrent, assertPreparationCurrent: state.assertPreparationCurrent,
  });
}
