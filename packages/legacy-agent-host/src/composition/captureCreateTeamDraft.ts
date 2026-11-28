import { realpathSync, statSync } from 'node:fs';
import { digest, effectId } from '../team/identity.js';
import { runtimeDigest } from '../runtime/identity.js';
import { teamRosterRevision } from '../team/rosterSchema.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { createTeamLaunchPreparationInputSchema } from '../team-registry/createLaunchContracts.js';
import {
  captureRuntimeSource,
  runtimeCaptureUsesTemplates,
  compileRuntimeCapture,
  runtimeCaptureSourceSelections,
} from './runtimeCaptureSource.js';
import { teamModelProbeProfile, teamModelProbeMechanism, teamModelProbeEffort } from './teamLaunchModelProbe.js';
import { managementValuesEqual } from '../management/identity.js';
import { PreparedTeamModelIdentity } from './prepareTeamModelIdentity.js';
import { PreparedRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import { RetainedRuntimeRecipeOriginal } from './RetainedRuntimeRecipeOriginal.js';
import type { RuntimeRecipeTemplateIdentity } from './runtimeRecipe.js';
import { V1_NATIVE_MODEL_PROBE_PREFIX } from './captureTeamProbePreparation.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { StoredModelProbe } from '../management/commandRecords.js';
import { resolveCapturedRuntimeRecipe } from './runtimeRecipe.js';
import { captureRuntimeSourceProcessOrigin } from './captureRuntimeProcessOrigin.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { RuntimeRecipeSources } from './runtimeSourceContracts.js';

/** The original launch mapper with a caller-owned locator; it grants no Team or native authority. */
function captureDraftSource(
  profile: TeamHostProfile,
  raw: unknown,
  seedDraftDigest: string,
  validateWorkspace = true,
  sources?: RuntimeRecipeSources,
  sourceReferences?: NonNullable<ReturnType<typeof captureRuntimeSource>['recipeSources']>,
  templateIdentity?: RuntimeRecipeTemplateIdentity | (() => RuntimeRecipeTemplateIdentity | undefined)
) {
  const input = createTeamLaunchPreparationInputSchema.parse(raw);
  const { draft } = input;
  if (!profile.creation?.contextIds.includes(draft.contextId))
    throw new TeamLaunchError('forbidden', 'creation-context');
  const templates = profile.runtime?.providerTemplates ?? [];
  if (!templates.length) throw new TeamLaunchError('invalid', 'creation-provider-unconfigured');
  if (draft.members.some(({ name }) => Number(name.match(/-(\d+)$/)?.[1] ?? 0) >= 2))
    throw new TeamLaunchError('invalid', 'creation-option-unconfigured');
  const teamId = effectId('creation-preflight', seedDraftDigest);
  const members = [
    {
      memberId: 'lead',
      name: 'team-lead',
      role: 'lead' as const,
      settings: {},
    },
    ...draft.members.map(({ name, memberSettings }) => ({
      memberId: effectId('creation-preflight-member', name),
      name,
      role: 'member' as const,
      settings: memberSettings,
    })),
  ];
  const definition = {
    binding: {
      backendId: profile.owner.ownerId,
      teamId,
      teamName: draft.teamName,
    },
    scope: {
      projectId: draft.contextId,
      workspaceId: draft.contextId,
      teamId,
      runId: 'preflight',
      memberId: 'user',
      generation: '1',
    },
    members,
    savedSettings: draft.savedSettings,
    grants: [],
  };
  // A draft may never borrow an existing member's account or conversation recipe.
  const explicit = {
    ...profile,
    runtime: { members: [], providerTemplates: templates },
  };
  const roster = { revision: teamRosterRevision(members, 0, draft.savedSettings),
    members, removedMembers: [], savedSettings: draft.savedSettings };
  const templatesForCapture = runtimeCaptureUsesTemplates(explicit, teamId, roster)
    ? (typeof templateIdentity === 'function' ? templateIdentity() : templateIdentity) : undefined;
  const source = captureRuntimeSource(
    explicit,
    { definition },
    'preflight',
    'preflight',
    roster,
    { ...(sources ? { sources } : {}), ...(sourceReferences ? { sourceReferences } : {}),
      ...(templatesForCapture ? { templates: templatesForCapture } : {}) }
  );
  const compiled = compileRuntimeCapture(
    explicit,
    { definition },
    source,
    'model-preflight',
    sources,
    templatesForCapture
  );
  const draftDigest = source.recipeSources?.length
    ? digest({ seedDraftDigest, sourceReferences: source.recipeSources })
    : seedDraftDigest;
  const selections = compiled.profiles.map((row, index) => {
    const selected = row;
    const effort = teamModelProbeEffort(selected);
    const context = selected.provider === 'claude' ? selected.nativeOptions?.context : undefined;
    if (
      validateWorkspace &&
      (realpathSync(selected.cwd) !== selected.cwd || !statSync(selected.cwd).isDirectory())
    )
      throw new TeamLaunchError('invalid', 'creation-workspace');
    const template = templates.find((candidate) => candidate.provider === selected.provider);
    if (!template) throw new TeamLaunchError('invalid', 'creation-provider-unconfigured');
    const probeRecipe = resolveCapturedRuntimeRecipe(
      structuredClone(template),
      source.recipeSources?.find((reference) => reference.memberId === members[index]!.memberId),
      definition.scope,
      draft.savedSettings.cwd,
      sources
    );
    probeRecipe.cwd = selected.cwd;
    if (
      probeRecipe.provider === 'claude' &&
      selected.provider === 'claude' &&
      selected.nativeOptions?.settingSources !== undefined
    )
      probeRecipe.nativeOptions = {
        ...probeRecipe.nativeOptions,
        settingSources: [...selected.nativeOptions.settingSources],
      };
    if (probeRecipe.provider === 'codex' && selected.provider === 'codex')
      probeRecipe.nativeOptions = structuredClone(selected.nativeOptions);
    if (probeRecipe.provider === 'opencode' && selected.provider === 'opencode')
      probeRecipe.nativeOptions = structuredClone(selected.nativeOptions);
    const selection = {
      providerId:
        selected.provider === 'claude'
          ? 'anthropic'
          : selected.provider === 'codex'
            ? 'codex'
            : selected.nativeOptions.providerId,
      model: selected.model,
      ...(effort === undefined ? {} : { effort }),
      ...(context === undefined ? {} : { context }),
    };
    return {
      memberName: members[index]!.name,
      recipe: probeRecipe,
      selection,
      processOrigin: captureRuntimeSourceProcessOrigin(explicit, definition.scope, teamId,
        source, selected, sources, templatesForCapture),
    };
  });
  return {
    input,
    draftDigest,
    seedDraftDigest,
    selections,
    sourceSelections: runtimeCaptureSourceSelections(source),
    recipeSources: structuredClone(source.recipeSources ?? []),
  };
}

const held = (): never => { throw new TeamLaunchError('conflict', 'creation-source-changed'); };

/** Protect the full original draft and recipes before publishing any new profile or source identity. */
export async function captureCreateTeamDraft(
  profile: TeamHostProfile,
  raw: unknown,
  identity: CapturedHostFingerprintIdentity,
  assertCurrent: () => void,
  validateWorkspace = true,
  sources?: RuntimeRecipeSources,
  assertPreparationCurrent?: () => void,
  templates?: PreparedRuntimeRecipeTemplates | (() => PreparedRuntimeRecipeTemplates | undefined)
) {
  const input = createTeamLaunchPreparationInputSchema.parse(raw);
  const original = structuredClone({
    owner: profile.owner, principalId: profile.principalId, input,
    templates: profile.runtime?.providerTemplates ?? [],
  });
  let originalTemplates: PreparedRuntimeRecipeTemplates | undefined;
  const captureTemplates = () => {
    if (originalTemplates) return originalTemplates;
    const selected = typeof templates === 'function' ? templates() : templates;
    if (!PreparedRuntimeRecipeTemplates.is(selected)) held();
    originalTemplates = selected;
    return selected;
  };
  const assertInput = () => {
    assertCurrent();
    originalTemplates?.assertCurrent();
    if (!profile.creation?.contextIds.includes(input.draft.contextId) ||
        !managementValuesEqual(original, {
          owner: profile.owner, principalId: profile.principalId,
          input: createTeamLaunchPreparationInputSchema.parse(raw),
          templates: profile.runtime?.providerTemplates ?? [],
        })) held();
  };
  assertInput();
  // Capture the selected source before the first await without hashing private templates.
  const observationId = digest({ ownerId: profile.owner.ownerId, profileId: profile.owner.profileId,
    preparationId: input.preparationId });
  const observed = captureDraftSource(profile, input, observationId, validateWorkspace, sources, undefined, captureTemplates);
  const observedOriginal = structuredClone(observed);
  const assertObserved = () => {
    assertInput();
    if (!managementValuesEqual(observedOriginal,
      captureDraftSource(profile, input, observationId, validateWorkspace, sources, undefined, captureTemplates))) held();
  };
  const seed = await PreparedTeamModelIdentity.prepare({
    purpose: 'create-team-draft-v2', profiles: original.templates,
    context: { owner: original.owner, principalId: original.principalId, draft: original.input.draft },
    identity, assertCurrent: assertObserved, assertPreparationCurrent,
  });
  seed.assertCurrent();
  assertPreparationCurrent?.();
  const captured = captureDraftSource(profile, input, seed.fingerprint, validateWorkspace, sources, observed.recipeSources, captureTemplates);
  const choices = (value: typeof captured) => ({ sourceSelections: value.sourceSelections,
    recipeSources: value.recipeSources, selections: value.selections.map(({ processOrigin: _origin, ...row }) => row) });
  if (!managementValuesEqual(choices(observed), choices(captured))) held();
  const originalSource = structuredClone(captured);
  let lost = false;
  const current = () => {
    if (lost) held();
    try {
      seed.assertCurrent();
      if (!managementValuesEqual(originalSource,
        captureDraftSource(profile, input, seed.fingerprint, validateWorkspace, sources, undefined, captureTemplates))) held();
    } catch (error) { lost = true; throw error; }
  };
  const prepared: { recipe: typeof captured.selections[number]['recipe']; profile: ProviderManagementProfile }[] = [];
  const selections = [];
  for (const row of captured.selections) {
    current();
    assertPreparationCurrent?.();
    let selected = prepared.find(value => managementValuesEqual(value.recipe, row.recipe));
    if (!selected) {
      const preparedProfile = await teamModelProbeProfile(row.recipe, identity, current, assertPreparationCurrent);
      selected = { recipe: structuredClone(row.recipe), profile: preparedProfile };
      prepared.push(selected);
    }
    current();
    assertPreparationCurrent?.();
    const selection = { profile: structuredClone(selected.profile), ...row.selection };
    // The public profile identity binds every private Runtime field through direct KDF.
    const key = digest({ ...row.selection, profileId: selection.profile.profileId,
      configRevision: selection.profile.configRevision });
    selections.push({ memberName: row.memberName, selection, key, processOrigin: row.processOrigin,
      recipe: structuredClone(row.recipe) });
  }
  current();
  assertPreparationCurrent?.();
  return { input: captured.input, draftDigest: captured.draftDigest, seedDraftDigest: captured.seedDraftDigest,
    selections, sourceSelections: captured.sourceSelections, assertCurrent: current };
}

function legacyProfile(recipe: ReturnType<typeof captureDraftSource>['selections'][number]['recipe']): ProviderManagementProfile {
  const mechanism = teamModelProbeMechanism(recipe);
  const prefix = recipe.provider === 'opencode' && recipe.nativeGeneration !== 'v2' &&
    recipe.model.startsWith(recipe.nativeOptions.providerId + '/')
      ? V1_NATIVE_MODEL_PROBE_PREFIX : 'team-probe-';
  const key = prefix + runtimeDigest(mechanism.timeoutMs > 30000
    ? { profile: recipe, startupPolicy: 'opencode-v2-probe-budget-v1' } : recipe);
  return { ...mechanism, profileId: key, configRevision: key };
}


function retainedTemplates(
  input: ReturnType<typeof createTeamLaunchPreparationInputSchema.parse>, seedDraftDigest: string,
  original: Readonly<StoredModelProbe>, readOriginal: () => unknown, assertOriginal: () => void
) {
  return RetainedRuntimeRecipeOriginal.capture({
    teamId: effectId('creation-preflight', seedDraftDigest),
    memberIds: ['lead', ...input.draft.members.map(member => effectId('creation-preflight-member', member.name))],
    original, readOriginal, assertCurrent: assertOriginal,
  });
}

/** Only the existing owner may use this locator to compare an actual markerless original. */
export function captureLegacyCreateTeamProbeIdentity(
  profile: TeamHostProfile, raw: unknown, memberName: string, assertOriginal: () => void,
  original: Readonly<StoredModelProbe>, readOriginal: () => unknown
) {
  assertOriginal();
  const input = createTeamLaunchPreparationInputSchema.parse(raw);
  if (original.kind !== 'model.probe' || original.selectionFingerprintKdf !== undefined ||
      original.commandId !== effectId('creation-probe', digest(profile.owner), input.preparationId, memberName)) held();
  const seedDraftDigest = digest({ owner: profile.owner, principalId: profile.principalId,
    draft: input.draft, templates: profile.runtime?.providerTemplates ?? [] });
  const templates = retainedTemplates(input, seedDraftDigest, original, readOriginal, assertOriginal);
  const captured = captureDraftSource(profile, input, seedDraftDigest, false, undefined, undefined, templates);
  const row = captured.selections.find(value => value.memberName === memberName);
  if (!row) throw new TeamLaunchError('conflict', 'creation-probe-selection');
  const selected = legacyProfile(row.recipe);
  const selection = { profile: selected, ...row.selection };
  const context = digest({ draftDigest: captured.draftDigest, preparationId: input.preparationId, selection });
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
  sources?: RuntimeRecipeSources
) {
  assertOriginal();
  const input = createTeamLaunchPreparationInputSchema.parse(raw);
  const expected = structuredClone(original);
  if (original.kind !== 'model.probe' || original.selectionFingerprintKdf !== undefined ||
      original.commandId !== effectId('creation-probe', digest(profile.owner), input.preparationId, 'team-lead'))
    held();
  const material = structuredClone({ owner: profile.owner, principalId: profile.principalId,
    draft: input.draft, templates: profile.runtime?.providerTemplates ?? [] });
  const templates = retainedTemplates(input, digest(material), original, readOriginal, assertCurrent);
  const captured = captureDraftSource(profile, input, digest(material), validateWorkspace, sources, undefined, templates);
  const observation = structuredClone(captured);
  const selections = captured.selections.map(row => {
    const selection = { profile: legacyProfile(row.recipe), ...row.selection };
    return { memberName: row.memberName, selection, key: digest(selection),
      processOrigin: row.processOrigin, recipe: structuredClone(row.recipe) };
  });
  const first = selections[0]!;
  if (first.selection.profile.profileId !== original.profileId ||
      first.selection.profile.configRevision !== original.configRevision ||
      first.selection.providerId !== original.providerId || first.selection.model !== original.modelId ||
      first.selection.effort !== original.effort || first.selection.context !== original.modelContext)
    held();
  assertOriginal();
  if (!managementValuesEqual(original, expected)) held();
  let lost = false;
  const current = () => {
    if (lost) held();
    try {
      assertCurrent();
      if (!profile.creation?.contextIds.includes(input.draft.contextId) ||
          !managementValuesEqual(input, createTeamLaunchPreparationInputSchema.parse(raw)) ||
          !managementValuesEqual(material, { owner: profile.owner, principalId: profile.principalId,
            draft: input.draft, templates: profile.runtime?.providerTemplates ?? [] }) ||
          !managementValuesEqual(observation, captureDraftSource(
            profile, input, captured.seedDraftDigest, validateWorkspace, sources, undefined, templates))) held();
    } catch (error) { lost = true; throw error; }
  };
  current();
  return { input: captured.input, draftDigest: captured.draftDigest, seedDraftDigest: captured.seedDraftDigest,
    selections, sourceSelections: captured.sourceSelections, assertCurrent: current };
}

export type CapturedCreateTeamDraft = Awaited<ReturnType<typeof captureCreateTeamDraft>>;
