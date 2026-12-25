import {
  liveRuntimeCaptureSchema,
  liveRuntimeCaptureSeedSchema,
  retainedLiveCaptures,
  retainedLiveRuntimeTemplates,
  restoreLiveRuntimeOriginals,
} from './liveRuntimeCaptureSchema.js';
import type {
  LiveRuntimeCapture,
  LiveRuntimeObservationOptions,
  LiveRuntimePreparationInput,
} from './liveRuntimeCaptureSchema.js';
import {
  liveMemberSeedRecipe as seedRecipe,
  compileLiveRosterMember,
  compileLiveProfile,
  liveRosterHostedTeam,
} from './nativeMemberRuntimeCapture.js';
export { compileLiveRosterMember, liveRosterTargetTeam } from './nativeMemberRuntimeCapture.js';
export {
  retainedLiveRuntimeTemplates,
  validateRetainedLiveRuntimeEntries,
} from './liveRuntimeCaptureSchema.js';
export { liveRuntimeCaptureSchema } from './liveRuntimeCaptureSchema.js';
export type { LiveRuntimeCapture } from './liveRuntimeCaptureSchema.js';

import { isDeepStrictEqual } from 'node:util';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { withPhysicalChecks } from '../adapters/fs/ownerBoundaryCheck.js';

import { TeamLaunchError } from '../team-launch/contracts.js';

import { materializeWorktree } from '../team-launch/materializeWorktree.js';
import { runtimeDigest } from '../runtime/identity.js';
import { digest as teamDigest } from '../team/identity.js';

import { captureRuntimeMcp } from './captureRuntimeMcp.js';
import { inheritNativeMemberMcp } from './inheritNativeMemberMcp.js';
import { capturedMcpSourceCurrent } from '../mcp-catalog/capturedSource.js';
import {
  resolveRuntimeRecipe,
  runtimeProviderId,
  runtimeRecipeRawSelection,
} from './runtimeRecipe.js';

import { captureRuntimeTemplateIdentity } from './runtimeTemplateIdentity.js';
import { PreparedRuntimeProfileIdentity } from './PreparedRuntimeRecipeTemplates.js';

import type {
  PreparedRuntimeRecipeTemplates,
  PrepareRuntimeRecipeTemplates,
} from './PreparedRuntimeRecipeTemplates.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { RuntimeRecipeTemplateIdentity } from './runtimeRecipe.js';
import { runtimeCaptureSourceSchema } from './runtimeCaptureSource.js';

import { runtimeWorktreeGit } from './runtimeWorktreeCapture.js';

import { readMemberProfilePairs, qualifyMemberObservation } from './createMemberEntry.js';
import {
  prepareCapturedRuntimeMcpRecipes,
  loadCapturedRuntimeMcpRecipe,
  validateCapturedRuntimeMcpRecipe,
  prepareCapturedRuntimeLauncher,
} from './capturedRuntimeMcpRecipes.js';
import { readCodexMcpCatalog } from '../adapters/providers/readCodexMcpCatalog.js';
import { captureRecipeLauncherSourceSelection } from './captureRuntimeProcessOrigin.js';
import type { HostWindowsLaunch } from '../owned-process/HostWindowsLaunch.js';
import type { JsonValue } from '../contracts.js';

import type {
  createLiveRosterLaunch,
  LiveLaunchIntent,
} from '../team-launch/liveRosterMembership.js';
import type { OwnedWorktreeBinding } from '../team-launch/worktreeContracts.js';
import type { LiveRosterReceipt, LiveRosterCaptureView } from '../team/liveRosterMembership.js';
import type { TeamSavedSettings } from '../team/rosterContracts.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { HostedTeam, MemberEntry, RuntimeMemberPreparation } from './MemberEntry.js';
import type { RuntimeRecipeSources } from './runtimeSourceContracts.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';

const held = (reason = 'live-roster-capture'): never => {
  throw new TeamLaunchError('hold', reason);
};
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as JsonValue;

/** A lead-only restart changes the model and effort that new members inherit after this launch's capture. */
function currentLeadRuntime(captured: TeamSavedSettings, team: HostedTeam, original: LiveRosterReceipt): TeamSavedSettings {
  const current = team.connection.readRoster().savedSettings;
  // The settings this edit was admitted with; its Team fence keeps them unchanged until it ends.
  if (!current || teamDigest(current) !== original.liveMembership.savedSettingsDigest) return held('live-roster-saved-settings');
  const settings = structuredClone(captured);
  delete settings.model;
  delete settings.effort;
  return { ...settings, ...(current.model === undefined ? {} : { model: current.model }),
    ...(current.effort === undefined ? {} : { effort: current.effort }) };
}

/** Retain the original actual-cwd source before Main policy and before any target Runtime allocation. */
export async function captureLiveRosterMember(options: {
  profile: TeamHostProfile;
  team: HostedTeam;
  lead: MemberEntry;
  sources?: RuntimeRecipeSources;
  retainedWindowsLaunch?: HostWindowsLaunch;
  templates?: RuntimeRecipeTemplateIdentity | undefined;
  captureTemplates?(): PreparedRuntimeRecipeTemplates | undefined;
  captureFingerprintIdentity(
    descriptor?: Readonly<SecretFingerprintKdf>
  ): CapturedHostFingerprintIdentity;
  prepareTemplates?: PrepareRuntimeRecipeTemplates;
  captureRuntimeTransport?: Parameters<typeof prepareCapturedRuntimeMcpRecipes>[0]['captureRuntimeTransport'];
  original: LiveRosterReceipt;
  intent: LiveLaunchIntent;
  launch: ReturnType<typeof createLiveRosterLaunch>;
  previousWorktree?: OwnedWorktreeBinding;
  /** True while a failure could leave a process, worktree or artifact without its release proof. */
  unsettled(value: boolean): void;
  assertCurrent(): void;
  assertOriginal(): void;
  withAuthority<T>(callback: () => T): T;
}) {
  const { profile, team, original, launch, intent } = options,
    delta = original.liveMembership.delta;
  if (
    delta.kind === 'remove' ||
    !delta.after ||
    options.lead.team.owner !== team.owner ||
    options.lead.binding.runId !== intent.launchId ||
    options.lead.profile.provider === 'opencode'
  )
    return held();
  const source =
    team.capture === undefined ? undefined : runtimeCaptureSourceSchema.parse(team.capture);
  const captured = source?.savedSettings ?? team.definition.savedSettings;
  const savedSettings = captured && currentLeadRuntime(captured, team, original);
  if (!savedSettings) return held('live-roster-saved-settings');
  const member = {
    memberId: delta.targetId,
    name: delta.after.name,
    role: 'member' as const,
    settings: structuredClone(delta.after.settings ?? {}),
  };
  const leadProvider = runtimeProviderId(options.lead.profile),
    sourceCwd = member.settings.cwd ?? savedSettings.cwd;
  const raw = runtimeRecipeRawSelection(
    profile.runtime,
    team.definition.binding.teamId,
    member.memberId,
    member.settings.providerId ?? leadProvider
  );
  const sourceOwner = options.sources;
  const selectedSource =
    sourceOwner &&
    (sourceOwner.captureRecipeSelection ?? held()).call(sourceOwner, {
      slot: raw.slot,
      scope: {
        teamId: team.definition.scope.teamId,
        projectId: team.definition.scope.projectId,
        workspaceId: team.definition.scope.workspaceId,
      },
      projectPath: sourceCwd,
      selection: { kind: 'current' },
    });
  const sourceReference = selectedSource?.reference,
    sourceCapture = structuredClone(team.capture);
  const originalScope = structuredClone(team.definition.scope),
    originalBinding = structuredClone(team.definition.binding);
  const leadProfile = structuredClone(options.lead.profile),
    leadIdentity = options.lead.profileIdentity;
  let header: CapturedHostFingerprintIdentity | undefined = undefined, stableSource: (() => void) | undefined;
  let accepted: LiveRuntimeCapture | undefined = undefined,
    lost = false;
  const stable = () => {
    if (lost) return held();
    try {
      options.assertOriginal();
      if (
        options.sources !== sourceOwner ||
        !isDeepStrictEqual(team.capture, sourceCapture) ||
        !isDeepStrictEqual(team.definition.scope, originalScope) ||
        !isDeepStrictEqual(team.definition.binding, originalBinding) ||
        !isDeepStrictEqual(
          runtimeRecipeRawSelection(
            profile.runtime,
            team.definition.binding.teamId,
            member.memberId,
            member.settings.providerId ?? leadProvider
          ),
          raw
        )
      )
        return held();
      header?.assertCurrent();
      stableSource?.();
      if (
        accepted &&
        !isDeepStrictEqual(
          retainedLiveCaptures(profile, team).find(
            (row) => row.capture.commandId === intent.commandId
          )?.capture,
          accepted
        )
      )
        return held();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  const current = () => {
    options.assertCurrent();
    stable();
    if (
      Date.now() >= intent.cutoff ||
      options.lead.profileIdentity !== leadIdentity ||
      !isDeepStrictEqual(options.lead.profile, leadProfile) ||
      !capturedMcpSourceCurrent(leadProfile)
    )
      return held();
    readMemberProfilePairs(options.lead);
    if (!accepted) selectedSource?.assertCurrent();
  };
  let qualifiedBase: PreparedRuntimeProfileIdentity | undefined = undefined;
  const launcherSource = captureRecipeLauncherSourceSelection({
    profile,
    sources: sourceOwner,
    reference: sourceReference,
    ...(selectedSource ? { original: selectedSource } : {}),
    scope: originalScope,
    projectPath: sourceCwd,
    teamId: team.definition.binding.teamId,
    memberId: member.memberId,
    provider: raw.recipe.provider,
    assertOriginal: stable,
    assertQualified() {
      stable();
      if (!qualifiedBase) return held();
      qualifiedBase.assertCurrent();
    },
  });
  current();
  const identity = options.captureFingerprintIdentity();
  header = identity;
  const templates = raw.usesTemplate
    ? options.prepareTemplates
      ? await options.prepareTemplates(
          [raw.recipe.provider],
          current,
          identity.value.fingerprintKdf
        )
      : (options.templates ?? options.captureTemplates?.())
    : undefined;
  current();
  const template = resolveRuntimeRecipe(
    profile.runtime,
    team.definition.binding.teamId,
    member.memberId,
    member.settings.providerId ?? leadProvider,
    false,
    templates
  );
  let resolvedTemplate = template;
  if (selectedSource && sourceOwner) {
    options.unsettled(true);
    const preparing = (sourceOwner.prepareRecipeSelection ?? held()).call(
      sourceOwner,
      selectedSource,
      current
    );
    try {
      stableSource = (await preparing.result).assertCurrent;
    } finally {
      if (!(await preparing.settlement).confirmed) return held();
      options.unsettled(false);
    }
    current();
    resolvedTemplate = (sourceOwner.resolvePreparedRecipe ?? held()).call(
      sourceOwner,
      selectedSource,
      template
    );
  }
  const readProcessOrigin = () =>
    sourceReference && template.windowsBroker
      ? (sourceOwner?.preparedProcessOrigin ?? held()).call(sourceOwner, selectedSource!, template)
      : undefined;
  const templateProof = await PreparedRuntimeProfileIdentity.prepare({
    profile: template,
    identity,
    assertCurrent: stable,
    assertPreparationCurrent: current,
  });
  current();
  const templateIdentity = captureRuntimeTemplateIdentity(templates);
  const seed = liveRuntimeCaptureSeedSchema.parse({
    schemaVersion: 1,
    commandId: intent.commandId,
    ...(templateIdentity ? { templateIdentity } : {}),
    requestDigest: intent.requestDigest,
    sourceCaptureDigest: intent.sourceCaptureDigest,
    expectedRevision: intent.expectedRevision,
    launchId: intent.launchId,
    sourceCwd,
    savedSettings: structuredClone(savedSettings),
    leadProvider,
    member,
    ...(sourceReference ? { sourceReference } : {}),
    templateDigest: templateProof.digest(template),
    templateDigestIdentity: structuredClone(templateProof.identity),
    previous: intent.previous,
  });
  withPhysicalChecks(current); // Journal write after an await: a closing check.
  launch.seed(intent.commandId, json(seed));
  let workspace = sourceCwd,
    worktree: LiveRuntimeCapture['worktree'];
  const isolated = member.settings.isolation === 'worktree';
  const named =
    !isolated && member.settings.cwd === undefined ? savedSettings.worktree?.trim() : undefined;
  if (isolated || named) {
    const git = runtimeWorktreeGit(profile);
    let previous = options.previousWorktree;
    if (named) {
      const leadPlan = source?.worktrees?.find((row) =>
        row.memberIds.includes(options.lead.profile.memberId)
      );
      previous = source?.worktreeBindings?.find((row) => row.slotId === leadPlan?.plan.slotId);
      if (
        !leadPlan ||
        !previous ||
        source?.savedSettings.worktree?.trim() !== named ||
        previous.target.path !== leadPlan.plan.targetPath
      )
        return held('live-roster-named-worktree');
    }
    const plan = await git.plan({
      baseCwd: isolated ? sourceCwd : savedSettings.cwd,
      teamId: team.definition.binding.teamId,
      slot: isolated ? { kind: 'member', name: member.memberId } : { kind: 'named', name: named! },
      ...(previous ? { previous } : {}),
    });
    withPhysicalChecks(current); // Journal write after an await: a closing check.
    options.unsettled(true);
    launch.plan(intent.commandId, plan);
    const binding = await materializeWorktree(plan, git, {
      // Each worktree effect closes with a physical check, never with the capture's verdict.
      assertCurrent: () => withPhysicalChecks(current),
      read: () => {
        const receipt = launch.readWorktree(intent.commandId);
        return { plan, ...(receipt ? { receipt } : {}) };
      },
      write: (next, expected) => launch.writeWorktree(intent.commandId, next, expected),
    });
    current();
    workspace = plan.targetPath;
    worktree = { plan, binding };
  }
  const base = {
    ...seedRecipe(profile, team, seed, options.sources, false, templates, {
      template: templateProof,
      resolvedTemplate,
    }),
    cwd: workspace,
  };
  const baseProof = await PreparedRuntimeProfileIdentity.prepareDerived({
    profile: base,
    previous: templateProof,
    assertCurrent: stable,
    assertPreparationCurrent: current,
  });
  qualifiedBase = baseProof;
  current();
  const policy = member.settings.mcpPolicy;
  // Inherit the actual live lead's frozen allowlist. Explicit target policy reads only the target cwd;
  // the lead placeholder supplies its retained servers and never re-reads/replans a peer catalog.
  const { mcpCatalogSource: _leadCatalog, ...leadWithoutCatalog } = leadProfile;
  const candidate =
    !policy || policy.mode === 'inheritLead'
      ? inheritNativeMemberMcp(base, leadProfile)
      : captureRuntimeMcp({
          recipes: [leadWithoutCatalog as RuntimeMemberProfile, base],
          savedCwd: workspace,
          members: [
            { role: 'lead', settings: {} },
            { ...member, settings: { ...member.settings, cwd: workspace } },
          ],
        })[1]!;
  const store = new TeamOwnerStore(profile.owner.storageRoot, team.definition.binding.teamName);
  let launcher: Awaited<ReturnType<typeof prepareCapturedRuntimeLauncher>> | undefined;
  // A planned worktree stays unsettled until the whole capture is complete.
  const processUnsettled = (value: boolean) => options.unsettled(value || !!worktree);
  const references = await prepareCapturedRuntimeMcpRecipes({
    store,
    commandId: intent.commandId,
    baseRecipes: [base],
    selectedRecipes: [candidate],
    templates,
    profileIdentity: () => baseProof,
    processOrigin: readProcessOrigin,
    captureRuntimeTransport: reference => options.captureRuntimeTransport?.(reference),
    beforeArtifact: () => options.unsettled(true),
    readCatalog: async (...args) => {
      processUnsettled(true);
      try {
        const catalog = await readCodexMcpCatalog(...args);
        processUnsettled(false);
        return catalog;
      } catch (error) {
        // The catalog reader names an unconfirmed stop; every other failure ended its process.
        if (!options.retainedWindowsLaunch && !(error instanceof Error &&
            error.message === 'codex.mcp.cleanup-unconfirmed')) processUnsettled(false);
        throw error;
      }
    },
    ...(options.retainedWindowsLaunch
      ? {
          retainedWindowsLaunch: options.retainedWindowsLaunch,
          prepareLauncher: async (_recipe, check) => {
            processUnsettled(true);
            launcher = await prepareCapturedRuntimeLauncher({
              source: launcherSource,
              identity,
              bridge: options.retainedWindowsLaunch!,
              assertOriginal: stable,
              assertPreparing: check,
              parentDeadlineMs: intent.cutoff,
            });
            processUnsettled(false);
          },
          preparedLauncher: () => {
            launcher?.assertCurrent();
            return launcher?.launcher ?? held();
          },
        }
      : {}),
    assertCurrent: current,
    withAuthority: options.withAuthority,
  });
  current();
  const reference = references[0];
  if (references.length !== 1 || !reference) return held();
  const recipe = loadCapturedRuntimeMcpRecipe(
    store,
    intent.commandId,
    base,
    reference,
    false,
    baseProof
  );
  const originalRecipe = structuredClone({
    commandId: intent.commandId,
    reference,
    cwd: base.cwd,
    recipe,
  });
  const recipeCurrent = () => {
    stable();
    // The full load qualified this exact base/overlay pair. Re-read its physical artifact,
    // then recheck the original Header, base material and source without reconstructing it.
    validateCapturedRuntimeMcpRecipe(
      store,
      originalRecipe.commandId,
      originalRecipe.reference,
      originalRecipe.cwd
    );
    baseProof.assertCurrent();
    if (
      !isDeepStrictEqual(
        { commandId: intent.commandId, reference, cwd: base.cwd, recipe },
        originalRecipe
      )
    )
      return held();
  };
  const recipeProof = await PreparedRuntimeProfileIdentity.prepareDerived({
    profile: recipe,
    previous: baseProof,
    assertCurrent: recipeCurrent,
    assertPreparationCurrent: current,
  });
  current();
  const pending = {
    ...seed,
    workspace,
    ...(worktree ? { worktree } : {}),
    mcpRecipeReference: reference,
    recipeDigest: recipeProof.digest(recipe),
    recipeIdentity: structuredClone(recipeProof.identity),
    runtimeGeneration: Math.max(recipe.generation, intent.previous?.runtimeGeneration ?? -1) + 1,
    configurationDigest: '0'.repeat(64),
    configurationIdentity: structuredClone(recipeProof.identity),
  };
  // The profile commitment excludes this derived hash itself; a cold compile checks it again.
  const compiledProfile = compileLiveProfile(team, pending, recipe).profile;
  const compiledProof = await PreparedRuntimeProfileIdentity.prepareDerived({
    profile: compiledProfile,
    previous: recipeProof,
    assertCurrent: recipeCurrent,
    assertPreparationCurrent: current,
  });
  current();
  const capture = {
    ...pending,
    configurationDigest: compiledProof.digest(compiledProfile),
    configurationIdentity: structuredClone(compiledProof.identity),
  };
  liveRuntimeCaptureSchema.parse(capture);
  const compiled = compileLiveRosterMember(
    profile,
    team,
    capture,
    options.sources,
    false,
    templates,
    {
      template: templateProof,
      base: baseProof,
      recipe: recipeProof,
      compiled: compiledProof,
      resolvedTemplate,
    }
  );
  withPhysicalChecks(current); // Journal write after an await: a closing check.
  launch.capture(intent.commandId, json(capture), compiled.expected);
  if (
    !isDeepStrictEqual(
      retainedLiveCaptures(profile, team).find((row) => row.capture.commandId === intent.commandId)
        ?.capture,
      capture
    )
  )
    return held();
  accepted = structuredClone(capture);
  recipeCurrent();
  const view: LiveRosterCaptureView = {
    schemaVersion: 1,
    commandId: intent.commandId,
    teamId: team.definition.binding.teamId,
    requestDigest: intent.requestDigest,
    expectedRevision: intent.expectedRevision,
    launchId: intent.launchId,
    sourceCaptureDigest: intent.sourceCaptureDigest,
    captureDigest: runtimeDigest(capture),
    runtimeBinding: compiled.expected.binding ?? held(),
    target: {
      memberId: member.memberId,
      name: member.name,
      provider: compiled.profile.provider,
      modelProviderId:
        compiled.profile.provider === 'opencode' ? compiled.profile.nativeOptions.providerId : null,
      modelId: compiled.profile.model,
      workspace: compiled.profile.cwd,
      optionsDigest: runtimeDigest(compiled.profile.nativeOptions ?? {}),
      configurationDigest: compiled.selection.configurationDigest,
      configurationIdentity: structuredClone(compiledProof.identity),
    },
  };
  return {
    ...compiled,
    view,
    profileIdentity: compiledProof,
    identity,
    templates,
    launcherSource,
    readProcessOrigin() {
      compiledProof.assertCurrent();
      recipeCurrent();
      return readProcessOrigin();
    },
    assertOriginal: recipeCurrent,
    assertCurrent: current,
  };
}

export function restoreLiveRosterRuntimeEntries(
  options: LiveRuntimeObservationOptions
): RuntimeMemberPreparation[] {
  return restoreLiveRuntimeOriginals(options, {
    hostedTeam: liveRosterHostedTeam,
    compileProfile: compileLiveProfile,
    prepare: prepareLiveRuntimeEntry,
  });
}

async function prepareLiveRuntimeEntry(input: LiveRuntimePreparationInput) {
  const {
    options,
    observation,
    original: { row, receipt, capture },
  } = input;
  const { profile, team } = options,
    sourceOwner = options.sources,
    teamId = team.definition.binding.teamId;
  const providerId = capture.member.settings.providerId ?? capture.leadProvider;
  const raw = runtimeRecipeRawSelection(
    profile.runtime,
    teamId,
    capture.member.memberId,
    providerId,
    true
  );
  if (capture.sourceReference && !sourceOwner) return held();
  const selectedSource =
    sourceOwner &&
    (sourceOwner.captureRecipeSelection ?? held()).call(sourceOwner, {
      slot: raw.slot,
      scope: {
        teamId: team.definition.scope.teamId,
        projectId: team.definition.scope.projectId,
        workspaceId: team.definition.scope.workspaceId,
      },
      projectPath: capture.sourceCwd,
      selection: capture.sourceReference
        ? { kind: 'reference', reference: capture.sourceReference }
        : { kind: 'absent' },
    });
  let stableSource: (() => void) | undefined;
  const stable = () => {
    input.assertStable();
    stableSource?.();
    if (
      options.sources !== sourceOwner ||
      !isDeepStrictEqual(
        runtimeRecipeRawSelection(
          profile.runtime,
          teamId,
          capture.member.memberId,
          providerId,
          true
        ),
        raw
      )
    )
      return held();
  };
  const preparing = () => {
    input.assertPreparationCurrent();
    observation.assertProfileIdentity();
    stable();
    selectedSource?.assertCurrent();
  };
  preparing();
  const identity = input.header ?? options.captureFingerprintIdentity();
  const templates = raw.usesTemplate
    ? capture.templateIdentity
      ? options.prepareTemplates
        ? await options.prepareTemplates([raw.recipe.provider], preparing, input.descriptor)
        : options.captureTemplates?.()
      : retainedLiveRuntimeTemplates(profile, team, capture)
    : undefined;
  preparing();
  const template = resolveRuntimeRecipe(
    profile.runtime,
    teamId,
    capture.member.memberId,
    providerId,
    true,
    templates
  );
  let resolvedTemplate = template;
  if (selectedSource && sourceOwner) {
    const prepared = (sourceOwner.prepareRecipeSelection ?? held()).call(
      sourceOwner,
      selectedSource,
      preparing
    );
    try {
      stableSource = (await prepared.result).assertCurrent;
    } finally {
      if (!(await prepared.settlement).confirmed) return held();
    }
    preparing();
    resolvedTemplate = (sourceOwner.resolvePreparedRecipe ?? held()).call(
      sourceOwner,
      selectedSource,
      template
    );
  }
  const readProcessOrigin = () =>
    capture.sourceReference && template.windowsBroker
      ? (sourceOwner?.preparedProcessOrigin ?? held()).call(sourceOwner, selectedSource!, template)
      : undefined;
  const templateProof = await PreparedRuntimeProfileIdentity.prepare({
    profile: template,
    identity,
    assertCurrent: stable,
    assertPreparationCurrent: preparing,
  });
  preparing();
  const base = {
    ...seedRecipe(profile, team, capture, sourceOwner, true, templates, {
      template: templateProof,
      resolvedTemplate,
    }),
    cwd: capture.workspace,
  };
  const baseProof = await PreparedRuntimeProfileIdentity.prepareDerived({
    profile: base,
    previous: templateProof,
    assertCurrent: stable,
    assertPreparationCurrent: preparing,
  });
  preparing();
  const store = new TeamOwnerStore(profile.owner.storageRoot, team.definition.binding.teamName, {
    createNamespace: false,
  });
  const selected = loadCapturedRuntimeMcpRecipe(
    store,
    capture.commandId,
    base,
    capture.mcpRecipeReference,
    true,
    baseProof
  );
  const originalRecipe = structuredClone({
    commandId: capture.commandId,
    reference: capture.mcpRecipeReference,
    cwd: base.cwd,
    recipe: selected,
  });
  const recipeCurrent = () => {
    stable();
    validateCapturedRuntimeMcpRecipe(
      store,
      originalRecipe.commandId,
      originalRecipe.reference,
      originalRecipe.cwd
    );
    baseProof.assertCurrent();
    if (
      !isDeepStrictEqual(
        {
          commandId: capture.commandId,
          reference: capture.mcpRecipeReference,
          cwd: base.cwd,
          recipe: selected,
        },
        originalRecipe
      )
    )
      return held();
  };
  const recipeProof = await PreparedRuntimeProfileIdentity.prepareDerived({
    profile: selected,
    previous: baseProof,
    assertCurrent: recipeCurrent,
    assertPreparationCurrent: preparing,
  });
  preparing();
  const compiledProfile = compileLiveProfile(team, capture, selected).profile;
  const compiledProof = await PreparedRuntimeProfileIdentity.prepareDerived({
    profile: compiledProfile,
    previous: recipeProof,
    assertCurrent: recipeCurrent,
    assertPreparationCurrent: preparing,
  });
  preparing();
  const compiled = compileLiveRosterMember(profile, team, capture, sourceOwner, true, templates, {
    template: templateProof,
    base: baseProof,
    recipe: recipeProof,
    compiled: compiledProof,
    resolvedTemplate,
  });
  if (
    !isDeepStrictEqual(compiled.expected, row.selected) ||
    !isDeepStrictEqual(compiled.selection, receipt.liveMembership.selection)
  )
    return held('live-roster-selection');
  const entry = await qualifyMemberObservation({
    observation,
    baseProfile: compiled.profile,
    identity,
    preparedBaseIdentity: compiledProof,
    assertStableOriginal: recipeCurrent,
    assertPreparationCurrent: preparing,
    readOriginal: input.readOriginal,
  });
  entry.liveRosterCapture = structuredClone(capture);
  entry.readProcessOrigin = () => {
    compiledProof.assertCurrent();
    recipeCurrent();
    return readProcessOrigin();
  };
  return entry;
}
