import type { ProviderManagementCoordinator } from './ProviderManagementCoordinator.js';
import { managementValuesEqual } from '../management/identity.js';
import { effectId } from '../team/identity.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { PreparedTeamModelIdentity } from './prepareTeamModelIdentity.js';
import { PreparedRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import {
  runtimeRecipeRawSelection,
  runtimeRecipeSelection,
  resolveRuntimeRecipe,
  runtimeProviderId,
} from './runtimeRecipe.js';
import {
  captureRuntimeSourceMaterial,
  compileRuntimeMemberProfile,
  runtimeCaptureCwd,
} from './runtimeCaptureSource.js';
import type { PrepareRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { HostedTeam } from './MemberEntry.js';
import type { TeamHostProfile } from './TeamHost.js';
import type {
  RuntimeRecipeSources,
  RuntimeSourceRecipeSelection,
} from './runtimeSourceContracts.js';

import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { TeamModelProbeSelection } from './teamLaunchModelProbe.js';
import { captureRecipeLauncherSourceSelection } from './captureRuntimeProcessOrigin.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';
import { savedModelProjectPath } from './savedTeamModelProject.js';
import { bracketedCheck, withCheckBracket } from '../adapters/fs/verificationPass.js';

export {
  V1_NATIVE_MODEL_PROBE_PREFIX,
  hasV1NativeModelProbeIdentity,
} from './prepareTeamModelIdentity.js';

export type TeamProbeManagement = Pick<
  ProviderManagementCoordinator,
  | 'probes'
  | 'prepareProfileTarget'
  | 'prepareTeamProbeAdmission'
  | 'readinessMechanismDigest'
  | 'captureFingerprintIdentity'
  | 'admitTeamProbeProfile'
  | 'prepareSelection'
> & Partial<Pick<ProviderManagementCoordinator, 'captureClaudeConnection'>>;

export type SavedTeamModelPreparationOptions = {
  profile: TeamHostProfile;
  sources?: RuntimeRecipeSources;
  team: HostedTeam;
  /** Launch dialog project; completes only a saved definition that awaits one. */
  projectPath?: string;
  captureFingerprintIdentity(): CapturedHostFingerprintIdentity;
  captureTemplates?(): PreparedRuntimeRecipeTemplates | undefined;
  prepareTemplates?: PrepareRuntimeRecipeTemplates;
  assertCurrent(): void;
  assertOriginal?(): void;
  assertPreparationCurrent?: (() => void) | undefined;
  assertRuntimeHistory?(): void;
};

function held(): never {
  throw new TeamLaunchError('hold', 'saved-model-source');
}

/** Read the exact raw slots before the first selected source, template or Header preparation. */
function observeSavedSelection(
  options: SavedTeamModelPreparationOptions,
  precedingAuthority?: 'read' | 'control'
) {
  const { profile, team } = options;
  const original = options.assertOriginal ?? options.assertCurrent;
  const readAuthority = (inheritedNamespace?: true) => {
    original();
    return team.owner.withLaunchAuthority(
      profile.principalId,
      'read',
      (authority) => ({
        authority,
        hasCaptures: team.owner.runtimeCaptures(profile.principalId, true).length > 0,
      }),
      inheritedNamespace
    );
  };
  const { authority, hasCaptures } =
    precedingAuthority === undefined
      ? readAuthority()
      : team.owner.withLaunchAuthority(profile.principalId, precedingAuthority, () =>
          readAuthority(true)
        );
  // History and material reads stay outside the shared adjacent Team fence.
  if (options.assertRuntimeHistory) options.assertRuntimeHistory();
  else if (hasCaptures || team.definition.members.some((member) => member.delivery))
    throw new TeamLaunchError('hold', 'saved-model-runtime-history');
  const persisted = team.connection.readRoster(),
    stored = persisted.savedSettings ?? held();
  const cwd = savedModelProjectPath(stored.cwd, options.projectPath);
  const saved = { ...stored, cwd },
    roster = { ...persisted, savedSettings: saved };
  const leads = roster.members.filter((member) => member.role === 'lead');
  if (leads.length !== 1 || (saved.runtimeSelectionVersion === 1 && saved.providerId === undefined))
    held();
  const lead = leads[0]!,
    teamId = team.definition.binding.teamId;
  const leadProvider = runtimeRecipeSelection(
    profile.runtime,
    teamId,
    lead.memberId,
    saved.providerId ?? lead.settings.providerId
  ).providerId;
  const selected = roster.members.map((member) => ({
    member: structuredClone(member),
    projectPath: runtimeCaptureCwd({ savedSettings: saved }, member),
    raw: runtimeRecipeRawSelection(
      profile.runtime,
      teamId,
      member.memberId,
      member === lead ? leadProvider : (member.settings.providerId ?? leadProvider)
    ),
  }));
  original();
  return {
    owner: structuredClone(profile.owner),
    principalId: profile.principalId,
    definition: structuredClone(team.definition),
    authority,
    roster,
    selected,
    hasCaptures,
    ...(stored.cwd ? {} : { projectPath: cwd }),
  };
}

/** The existing caller retains this whole preparation; returned material guards outlive its cutoff. */
export async function prepareSavedTeamModelSource(
  options: SavedTeamModelPreparationOptions,
  precedingAuthority?: 'read' | 'control'
) {
  const observed = observeSavedSelection(options, precedingAuthority);
  const team = options.team,
    sourceOwner = options.sources;
  const scope = {
    teamId: team.definition.scope.teamId,
    projectId: team.definition.scope.projectId,
    workspaceId: team.definition.scope.workspaceId,
  };
  const selected = observed.selected.map((row) => ({
    ...row,
    original:
      sourceOwner &&
      (sourceOwner.captureRecipeSelection ?? held()).call(sourceOwner, {
        slot: row.raw.slot,
        scope,
        projectPath: row.projectPath,
        selection: { kind: 'current' },
      }),
    sourceGuard: undefined as (() => void) | undefined,
    launcherSource: undefined as RuntimeLauncherSourceOriginal | undefined,
  }));
  let header: CapturedHostFingerprintIdentity | undefined = undefined;
  let templates: PreparedRuntimeRecipeTemplates | undefined;
  let lost = false;
  // Inside one check bracket an identical repeat is closed by the bracket (withCheckBracket). The
  // closing phase may refuse in a nested owner before these run, so every bracketed owner checked
  // inside them must latch its own loss (sticky), as the Header and command originals do.
  const material = () => bracketedCheck(material, checkMaterial), stable = () => bracketedCheck(stable, checkStable);
  const checkMaterial = () => {
    if (lost) held();
    try {
      (options.assertOriginal ?? options.assertCurrent)();
      if (
        options.team !== team ||
        options.sources !== sourceOwner ||
        !managementValuesEqual(options.profile.owner, observed.owner) ||
        options.profile.principalId !== observed.principalId ||
        !managementValuesEqual(team.definition, observed.definition) ||
        selected.some(
          (row) =>
            !managementValuesEqual(
              runtimeRecipeRawSelection(
                options.profile.runtime,
                scope.teamId,
                row.member.memberId,
                runtimeProviderId(row.raw.recipe)
              ),
              row.raw
            )
        )
      )
        held();
      header?.assertCurrent();
      templates?.assertCurrent();
      for (const row of selected) {
        row.sourceGuard?.();
      }
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  const checkStable = () => {
    if (lost) held();
    try {
      if (!managementValuesEqual(observeSavedSelection(options, precedingAuthority), observed))
        held();
      material();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  // One check bracket for the whole preparation guard.
  const preparing = () =>
    withCheckBracket(() => {
      options.assertCurrent();
      options.assertPreparationCurrent?.();
      stable();
      for (const row of selected) row.original?.assertCurrent();
      stable();
    });
  let qualified: (() => void) | undefined = undefined;
  for (const row of selected)
    row.launcherSource = captureRecipeLauncherSourceSelection({
      profile: options.profile,
      sources: sourceOwner,
      reference: row.original?.reference,
      ...(row.original ? { original: row.original } : {}),
      scope,
      projectPath: row.projectPath,
      teamId: scope.teamId,
      memberId: row.member.memberId,
      provider: row.raw.recipe.provider,
      assertOriginal: material,
      assertQualified: () => {
        if (!qualified) held();
        qualified();
      },
    });
  preparing();
  const identity = options.captureFingerprintIdentity();
  header = identity;
  const providers = [
    ...new Set(
      selected.filter((row) => row.raw.usesTemplate).map((row) => row.raw.recipe.provider)
    ),
  ];
  if (providers.length) {
    templates = options.prepareTemplates
      ? await options.prepareTemplates(providers, preparing, identity.value.fingerprintKdf)
      : options.captureTemplates?.();
    if (!PreparedRuntimeRecipeTemplates.is(templates)) held();
    templates.assertHeader(identity);
    preparing();
  }
  for (const row of selected) {
    if (!row.original || !sourceOwner) continue;
    const pending = (sourceOwner.prepareRecipeSelection ?? held()).call(
      sourceOwner,
      row.original,
      preparing
    );
    try {
      row.sourceGuard = (await pending.result).assertCurrent;
    } finally {
      if (!(await pending.settlement).confirmed) held();
    }
    preparing();
  }
  const selectedRow = (
    actualScope: typeof scope,
    projectPath: string,
    recipe: RuntimeMemberProfile,
    guard: () => void
  ) => {
    guard();
    const row = selected.find((candidate) => candidate.member.memberId === recipe.memberId);
    if (
      !row ||
      !managementValuesEqual(
        {
          teamId: actualScope.teamId,
          projectId: actualScope.projectId,
          workspaceId: actualScope.workspaceId,
        },
        scope
      ) ||
      projectPath !== row.projectPath ||
      !managementValuesEqual(
        recipe,
        resolveRuntimeRecipe(
          options.profile.runtime,
          scope.teamId,
          row.member.memberId,
          runtimeProviderId(row.raw.recipe),
          false,
          templates
        )
      )
    )
      return held();
    return row;
  };
  // Every published callback guards the whole material itself. Only materialCurrent() uses the
  // unguarded view, between its own material() observations before and after all members.
  const sourcesUnder = (guard: () => void): RuntimeRecipeSources | undefined => sourceOwner && {
    currentForRecipe(actualScope, projectPath, recipe) {
      return selectedRow(actualScope, projectPath, recipe, guard).original?.reference;
    },
    resolveRecipe(reference, actualScope, projectPath, recipe) {
      const row = selectedRow(actualScope, projectPath, recipe, guard);
      if (
        !row.original?.reference ||
        !managementValuesEqual(row.original.reference, {
          sourceId: reference.sourceId,
          revision: reference.revision,
        })
      )
        return held();
      const resolved = (sourceOwner.resolvePreparedRecipe ?? held()).call(
        sourceOwner,
        row.original,
        recipe
      );
      guard();
      return resolved;
    },
    processOrigin(reference, actualScope, projectPath, recipe) {
      const row = selectedRow(actualScope, projectPath, recipe, guard);
      if (
        !row.original?.reference ||
        !managementValuesEqual(row.original.reference, {
          sourceId: reference.sourceId,
          revision: reference.revision,
        })
      )
        return held();
      guard();
      return (sourceOwner.preparedProcessOrigin ?? held()).call(sourceOwner, row.original, recipe);
    },
  };
  const preparedSources = sourcesUnder(material),
    bracketedSources = sourcesUnder(() => {});
  const references = selected.flatMap((row) =>
    row.original?.reference ? [{ ...row.original.reference, memberId: row.member.memberId }] : []
  );
  const capture = (sources = preparedSources) =>
    captureRuntimeSourceMaterial(
      options.profile,
      team,
      'model-preflight',
      'model-preflight',
      observed.roster,
      {
        ...(sources ? { sources } : {}),
        ...(templates ? { templates } : {}),
        sourceReferences: references,
      }
    );
  const { source: captured, recipes } = capture();
  const recipeFieldBytes =
    Buffer.byteLength(',"recipeDigest":""') +
    64 +
    Buffer.byteLength(',"recipeIdentity":{"version":1,"fingerprintKdf":{"version":1,"salt":""}}') +
    32;
  if (
    Buffer.byteLength(JSON.stringify(captured)) + captured.members.length * recipeFieldBytes >
    512 * 1024
  )
    throw new TeamLaunchError('invalid', 'capture-budget');
  const materialCurrent = () => {
    stable();
    let fresh: ReturnType<typeof capture>;
    try {
      fresh = capture(bracketedSources);
    } finally {
      // Also after a refused member: a changed material is still recorded as a sticky loss, so
      // this check itself always runs, even inside a check bracket. Its nested bracketed owners
      // (Header, command original) may be closed by the bracket instead; each latches its own loss.
      checkMaterial();
    }
    if (
      !managementValuesEqual(fresh.source, captured) ||
      !managementValuesEqual(fresh.recipes, recipes)
    )
      held();
    // A saved model probe is prospective, not an admitted historical Runtime.
    for (const row of selected) row.original?.assertCurrent();
  };
  const proof = await PreparedTeamModelIdentity.prepare({
    purpose: 'saved-team-source-v2',
    profiles: recipes,
    context: { owner: observed.owner, authority: observed.authority, captured },
    identity,
    assertCurrent: materialCurrent,
    assertPreparationCurrent: preparing,
  });
  const lead = captured.members.find((member) => member.role === 'lead') ?? held();
  const provider = runtimeProviderId(recipes[captured.members.indexOf(lead)]!);
  const launchId = effectId('team-launch', team.definition.binding.teamId, captured.commandId);
  const profiles = captured.members.map((member, index) =>
    compileRuntimeMemberProfile(recipes[index]!, captured, member, provider, launchId)
  );
  proof.assertCurrent();
  preparing();
  qualified = () => {
    material();
    proof.assertCurrent();
  };
  return {
    captured,
    profiles,
    templates,
    identity,
    proof,
    sources: preparedSources,
    sourceId: proof.token('saved-model-'),
    /** Present only when the selected project completed a definition awaiting one. */
    projectPath: observed.projectPath,
    readProcessOrigin(memberId: string) {
      material();
      const row = selected.find((row) => row.member.memberId === memberId) ?? held();
      if (!row.original || !sourceOwner) return undefined;
      const seed = resolveRuntimeRecipe(
        options.profile.runtime,
        scope.teamId,
        memberId,
        runtimeProviderId(row.raw.recipe),
        false,
        templates
      );
      return (sourceOwner.preparedProcessOrigin ?? held()).call(sourceOwner, row.original, seed);
    },
    launcherSource(memberId: string) {
      material();
      return selected.find((row) => row.member.memberId === memberId)?.launcherSource ?? held();
    },
  };
}

/** Capture a draft's actual private default before another selected preparation can await. */
export function captureDraftModelRecipe(
  options: SavedTeamModelPreparationOptions,
  input: TeamModelProbeSelection,
  selection: RuntimeSourceRecipeSelection['selection'] = { kind: 'current' },
  selectedProjectPath?: string
) {
  if (!input.draft) return undefined;
  const draft = structuredClone(input.draft),
    originalInput = structuredClone(input),
    team = options.team;
  const owner = structuredClone(options.profile.owner),
    principalId = options.profile.principalId;
  const definition = structuredClone(team.definition),
    roster = team.connection.readRoster();
  const target = draft.target;
  const row =
    target.kind === 'lead'
      ? roster.members.find((member) => member.role === 'lead')
      : roster.members.find(
          (member) =>
            member.role === 'member' && member.name === (target.originalName ?? target.name)
        );
  if (
    row
      ? row.memberId !== input.memberId
      : target.kind !== 'member' ||
        target.originalName !== undefined ||
        input.memberId !== `draft:${target.name}` ||
        roster.members.some((member) => member.memberId === input.memberId)
  )
    throw new TeamLaunchError('conflict', 'probe-draft-target');
  const runtime = () =>
    row
      ? options.profile.runtime
      : {
          members: [],
          ...(options.profile.runtime?.providerTemplates === undefined
            ? {}
            : { providerTemplates: options.profile.runtime.providerTemplates }),
        };
  const raw = runtimeRecipeRawSelection(
    runtime(),
    definition.binding.teamId,
    input.memberId,
    draft.providerId
  );
  const savedCwd = roster.savedSettings?.cwd ?? definition.savedSettings?.cwd;
  const projectPath =
    selectedProjectPath ??
    (savedCwd === undefined
      ? raw.recipe.cwd
      : savedModelProjectPath(savedCwd, options.projectPath));
  const scope = {
      teamId: definition.scope.teamId,
      projectId: definition.scope.projectId,
      workspaceId: definition.scope.workspaceId,
    },
    sourceOwner = options.sources;
  const original =
    sourceOwner &&
    (sourceOwner.captureRecipeSelection ?? held()).call(sourceOwner, {
      slot: raw.slot,
      scope,
      projectPath,
      selection,
    });
  if (selection.kind === 'reference' && !original) held();
  let sourceGuard: (() => void) | undefined,
    lost = false;
  let templates: PreparedRuntimeRecipeTemplates | undefined,
    header: CapturedHostFingerprintIdentity | undefined;
  const stable = () => {
    if (lost) held();
    try {
      (options.assertOriginal ?? options.assertCurrent)();
      if (
        options.team !== team ||
        options.sources !== sourceOwner ||
        !managementValuesEqual(options.profile.owner, owner) ||
        options.profile.principalId !== principalId ||
        !managementValuesEqual(team.definition, definition) ||
        !managementValuesEqual(team.connection.readRoster(), roster) ||
        !managementValuesEqual(input, originalInput) ||
        !managementValuesEqual(
          runtimeRecipeRawSelection(
            runtime(),
            definition.binding.teamId,
            input.memberId,
            draft.providerId
          ),
          raw
        )
      )
        held();
      sourceGuard?.();
      header?.assertCurrent();
      templates?.assertCurrent();
      if (selection.kind === 'current') original?.assertCurrent();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  const preparing = () => {
    options.assertCurrent();
    options.assertPreparationCurrent?.();
    stable();
    if (selection.kind !== 'current') original?.assertCurrent();
  };
  let qualifiedDraft = false;
  const launcherSource = captureRecipeLauncherSourceSelection({
    profile: options.profile,
    sources: sourceOwner,
    reference: original?.reference,
    ...(original ? { original } : {}),
    scope,
    projectPath,
    teamId: definition.binding.teamId,
    memberId: input.memberId,
    provider: raw.recipe.provider,
    assertOriginal: stable,
    assertQualified: () => {
      stable();
      if (!qualifiedDraft) held();
    },
  });
  preparing();
  return {
    launcherSource,
    async prepare(identity: CapturedHostFingerprintIdentity) {
      preparing();
      header = identity;
      if (raw.usesTemplate) {
        templates = options.prepareTemplates
          ? await options.prepareTemplates(
              [raw.recipe.provider],
              preparing,
              identity.value.fingerprintKdf
            )
          : options.captureTemplates?.();
        if (!PreparedRuntimeRecipeTemplates.is(templates)) held();
        templates.assertHeader(identity);
        preparing();
      }
      if (original && sourceOwner) {
        const pending = (sourceOwner.prepareRecipeSelection ?? held()).call(
          sourceOwner,
          original,
          preparing
        );
        try {
          sourceGuard = (await pending.result).assertCurrent;
        } finally {
          if (!(await pending.settlement).confirmed) held();
        }
        preparing();
      }
      const seed = resolveRuntimeRecipe(
        runtime(),
        definition.binding.teamId,
        input.memberId,
        draft.providerId,
        false,
        templates
      );
      const recipe =
        original && sourceOwner
          ? (sourceOwner.resolvePreparedRecipe ?? held()).call(sourceOwner, original, seed)
          : seed;
      preparing();
      qualifiedDraft = true;
      return {
        read() {
          stable();
          return {
            recipe: structuredClone(recipe),
            get processOrigin() {
              stable();
              return original && sourceOwner
                ? (sourceOwner.preparedProcessOrigin ?? held()).call(sourceOwner, original, seed)
                : undefined;
            },
          };
        },
        assertCurrent: stable,
        launcherSource,
      };
    },
  };
}
