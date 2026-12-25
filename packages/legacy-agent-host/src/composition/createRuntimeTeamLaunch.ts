import { runtimeAccountTemplateViewForCapture } from './runtimeAccountTemplateView.js';
import { isDeepStrictEqual } from 'node:util';
import { createRuntimeLaunchOpeningPorts } from './createRuntimeLifecyclePorts.js';
import { captureDefaultRuntimeAllocationAuthority } from './runtimeControlAuthority.js';
import { captureTeamAccountRead } from './captureTeamAccountRead.js';
import {
  createCapturedTeamLaunch,
  memberInitialInstructions,
  reopenCapturedTeamLaunch,
  publishPreparedInitialMembers,
} from './TeamLaunchComposition.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { runtimeDigest } from '../runtime/identity.js';
import type { MemberEntry, HostedTeam, RuntimeMemberObservation } from './MemberEntry.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import {
  inspectMemberModelReadiness,
  readMemberModelReadinessFileKey,
  settleMemberModelReadinessFileHandoff,
} from './prepareTeamModelReadiness.js';
import type { ReadinessManagement } from './PreparedModelReadinessSource.js';
import type { RuntimeRecipeSources } from './runtimeSourceContracts.js';
import type { PreparedRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { RetainedNativeLaunch } from './createRuntimeNativeMemberCreation.js';
import type { LiveReadinessCapture } from '../team-launch/launchReadiness.js';
import { managementValuesEqual } from '../management/identity.js';
import { profileDigestIdentitySchema } from '../management/commandIdentity.js';
import {
  PreparedRuntimeProfileIdentity,
  type PrepareRuntimeRecipeTemplates,
} from './PreparedRuntimeRecipeTemplates.js';
import { RetainedRuntimeRecipeOriginal } from './RetainedRuntimeRecipeOriginal.js';
import { runtimeRecipeRawSelection, resolveRuntimeRecipe, runtimeRecipeSelection } from './runtimeRecipe.js';
import { bracketedCheck, withCheckBracket } from '../adapters/fs/verificationPass.js';
import { captureRuntimeTemplateIdentity } from './runtimeTemplateIdentity.js';
import {
  compileRuntimeCapture,
  sameRuntimeCaptureSource,
  runtimeCaptureBaseRecipes,
  runtimeCaptureMaterialRecipes,
  runtimeCaptureCwd,
  type RuntimeCaptureSource,
  type RuntimeCaptureMaterial,
} from './runtimeCaptureSource.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { RuntimeRecipeTemplateIdentity } from './runtimeRecipe.js';
import { captureRecipeLauncherSourceSelection } from './captureRuntimeProcessOrigin.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';
import { prepareCapturedRuntimeLauncher } from './capturedRuntimeMcpRecipes.js';
import type { HostWindowsLaunch } from '../owned-process/HostWindowsLaunch.js';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { validateCapturedRuntimeMcpRecipe } from './capturedRuntimeMcpRecipes.js';
import { capturedMcpSourceCurrent } from '../mcp-catalog/capturedSource.js';
import { RuntimeCaptureProofs } from './runtimeCaptureProofs.js';
/** Aggregate launch wiring. Both fresh open and selected restore retain Runtime allocation ownership. */
export interface RuntimeTeamLaunchOptions {
  root: string;
  team: HostedTeam;
  entries: MemberEntry[];
  principalId: string;
  hostIncarnation: string;
  runtime: RuntimeOwner;
  modelReadiness?: ReadinessManagement;
  isCurrent(entry: MemberEntry): boolean;
  isSealed(): boolean;
  assertWriter(): void;
  trackOpening<T>(
    pending: Promise<T> | (() => Promise<T>),
    scope?: import('./createRuntimeLifecyclePorts.js').RuntimeOpeningScope
  ): Promise<T>;
  onProgress(): void;
  readObservations?(): readonly RuntimeMemberObservation[];
  original?: boolean;
  assertOriginal?(): void;
  initialCaptureCommandId?: string;
}
export function createRuntimeTeamLaunch(
  options: RuntimeTeamLaunchOptions & { original: true }
): TeamLaunchOwner | undefined;
export function createRuntimeTeamLaunch(
  options: RuntimeTeamLaunchOptions & { original?: false }
): TeamLaunchOwner;
export function createRuntimeTeamLaunch(
  options: RuntimeTeamLaunchOptions
): TeamLaunchOwner | undefined {
  const { team, entries, runtime } = options;
  const create = (input: Parameters<typeof createCapturedTeamLaunch>[0]) => {
    if (!options.original) return createCapturedTeamLaunch(input);
    if (!options.assertOriginal || !options.readObservations) throw new RuntimeOwnerError('hold');
    return reopenCapturedTeamLaunch({ ...input, assertOriginal: options.assertOriginal });
  };
  const selectedLaunch = () => {
    if (!launch) throw new RuntimeOwnerError('hold');
    return launch;
  };
  const launch = create({
    root: options.root,
    team,
    principalId: options.principalId,
    hostIncarnation: options.hostIncarnation,
    ...(options.initialCaptureCommandId === undefined
      ? {}
      : {
          initialCaptureCommandId: options.initialCaptureCommandId,
        }),
    members: entries.map((entry) => {
      const selected = entry.team.definition.members.find(
        (member) => member.memberId === entry.profile.memberId
      )!;
      return {
        entry,
        instructions: memberInitialInstructions(
          selected.name,
          selected.role,
          entry.delivery.teamName,
          entry.profile.cwd
        ),
      };
    }),
    runtime: {
      assertModelReadiness(memberId, preparation) {
        const entry = entries.find((candidate) => candidate.profile.memberId === memberId);
        if (!entry) throw new RuntimeOwnerError('hold');
        if (entry.profile.provider !== 'opencode') return;
        const assertCurrent = () => {
          options.assertWriter();
          if (options.isSealed() || !options.isCurrent(entry)) throw new RuntimeOwnerError('hold');
        };
        const fileKey = readMemberModelReadinessFileKey({
          launch: selectedLaunch(),
          entry,
          hostIncarnation: options.hostIncarnation,
          assertCurrent,
        });
        inspectMemberModelReadiness({
          ...(options.modelReadiness ? { management: options.modelReadiness } : {}),
          ...(preparation ? { preparation } : {}),
          launch: selectedLaunch(),
          entry,
          hostIncarnation: options.hostIncarnation,
          assertCurrent,
          ...(fileKey ? { fileKey } : {}),
          withAccountRead: captureTeamAccountRead({
            entry,
            principalId: options.principalId,
            assertCurrent,
          }),
        });
      },
      captureAuthority(memberId) {
        const entry = entries.find((candidate) => candidate.profile.memberId === memberId);
        if (!entry) throw new RuntimeOwnerError('invalid');
        return captureDefaultRuntimeAllocationAuthority({
          entry,
          team,
          principalId: options.principalId,
          assertWriter: options.assertWriter,
          isSealed: options.isSealed,
        });
      },
      read(memberId, expectedBinding) {
        const matches = (row: MemberEntry | RuntimeMemberObservation) =>
          row.profile.memberId === memberId &&
          (!expectedBinding || isDeepStrictEqual(row.binding, expectedBinding));
        const entry = entries.find(matches);
        if (!entry) {
          const observation = options.readObservations?.().find(matches);
          if (!observation) return { attached: false, nativeReady: false };
          observation.assertOriginal();
          const current = runtime.readCapturedSession(observation.binding);
          observation.assertOriginal();
          return {
            ...(current.record ? { record: current.record } : {}),
            attached: current.attached,
            nativeReady: false,
          };
        }
        const current = runtime.readSession(entry.binding),
          context = entry.provider?.initialContextEvidence?.();
        return {
          ...(current.record ? { record: current.record } : {}),
          attached: current.attached,
          nativeReady: !!entry.provider?.isReady() && options.isCurrent(entry),
          ...(context ? { context } : {}),
        };
      },
      ...createRuntimeLaunchOpeningPorts(options, selectedLaunch),
    },
    onProgress() {
      try {
        const original = entries.map((entry) => ({
          entry,
          handoff: entry.modelReadinessFileHandoff,
        }));
        for (const { entry, handoff } of original)
          settleMemberModelReadinessFileHandoff({
            launch: selectedLaunch(),
            entry,
            handoff,
            hostIncarnation: options.hostIncarnation,
            assertCurrent() {
              options.assertWriter();
              if (options.isSealed() || !options.isCurrent(entry))
                throw new RuntimeOwnerError('hold');
            },
          });
      } catch {
        /* Cleanup cannot suppress the original progress callback. */
      } finally {
        options.onProgress();
      }
    },
  });
  return launch;
}
/** Original coordinator installation body; the same maps and restore order remain authoritative. */
export function installRuntimeTeamLaunch(
  options: {
    profile: TeamHostProfile;
    runtime: RuntimeOwner;
    readRuntimeSiblings(
      binding: import('../runtime/contracts.js').RuntimeBinding
    ): import('../runtime/contracts.js').RuntimeSessionRecord[];
    hostIncarnation: string;
    sources?: RuntimeRecipeSources;
    captureTemplates?(): PreparedRuntimeRecipeTemplates | undefined;
    registry: Map<string, MemberEntry>;
    retainedLaunches: Map<string, RetainedNativeLaunch>;
    capturedTeams: Map<string, HostedTeam>;
    launches: Map<string, TeamLaunchOwner>;
    modelReadiness?: ReadinessManagement;
    isCurrent(entry: MemberEntry): boolean;
    isSealed(): boolean;
    assertWriter(): void;
    trackOpening<T>(
      pending: Promise<T> | (() => Promise<T>),
      scope?: import('./createRuntimeLifecyclePorts.js').RuntimeOpeningScope
    ): Promise<T>;
    onProgress(): void;
  },
  team: HostedTeam,
  entries: MemberEntry[],
  active: boolean,
  prepare = false,
  liveReadinessCapture?: LiveReadinessCapture,
  initialCaptureCommandId?: string
): void {
  if (
    initialCaptureCommandId !== undefined &&
    (!active ||
      prepare ||
      liveReadinessCapture ||
      team.launchId !== undefined ||
      team.capture !== undefined ||
      team.configurationRevision !== undefined)
  )
    throw new TeamLaunchError('invalid', 'initial-launch-original');
  const launchId = team.launchId ?? team.definition.scope.runId;
  const key = runtimeDigest({ teamId: team.definition.binding.teamId, launchId });
  let captured = options.retainedLaunches.get(key);
  if (!captured) {
    const installed: MemberEntry[] = [];
    installed.push(...entries);
    captured = {
      team,
      entries: installed,
      launch: createRuntimeTeamLaunch({
        root: options.profile.owner.storageRoot,
        team,
        entries: installed,
        principalId: options.profile.principalId,
        hostIncarnation: options.hostIncarnation,
        runtime: options.runtime,
        ...(options.modelReadiness ? { modelReadiness: options.modelReadiness } : {}),
        isCurrent: options.isCurrent,
        isSealed: options.isSealed,
        assertWriter: options.assertWriter,
        trackOpening: options.trackOpening,
        onProgress: options.onProgress,
        ...(initialCaptureCommandId === undefined ? {} : { initialCaptureCommandId }),
      }),
    };
    options.retainedLaunches.set(key, captured);
  }
  if (captured.team !== team) throw new TeamLaunchError('hold', 'capture-owner-changed');
  if (
    initialCaptureCommandId !== undefined &&
    captured.launch.readInitialCaptureCommandId() !== initialCaptureCommandId
  )
    throw new TeamLaunchError('conflict', 'capture-command');
  for (const entry of entries) {
    const prior = options.registry.get(runtimeDigest(entry.binding));
    if (prior && prior !== entry) throw new TeamLaunchError('hold', 'capture-entry-changed');
    const retained = captured.entries.find(
      (row) => runtimeDigest(row.binding) === runtimeDigest(entry.binding)
    );
    if (retained && retained !== entry) throw new TeamLaunchError('hold', 'capture-entry-changed');
  }
  if (!prepare) {
    publishPreparedInitialMembers({
      profile: options.profile,
      team,
      launch: captured.launch,
      entries,
      runtime: options.runtime,
      readRuntimeSiblings: options.readRuntimeSiblings,
      assertCurrent() {
        options.assertWriter();
        if (options.isSealed()) throw new TeamLaunchError('hold', 'sealed');
      },
    });
    for (const entry of entries) {
      options.registry.set(runtimeDigest(entry.binding), entry);
      if (!captured.entries.includes(entry)) captured.entries.push(entry);
    }
  }
  if (active) {
    options.capturedTeams.set(team.definition.binding.teamId, captured.team);
    options.launches.set(team.definition.binding.teamId, captured.launch);
  }
  if (liveReadinessCapture) {
    if (!active || prepare) throw new TeamLaunchError('hold', 'capture-readiness-unavailable');
    captured.launch.admitModelReadinessCapture(liveReadinessCapture);
  }
}
/** The existing caller owns this complete source/template/profile preparation and its final settlement. */
export async function prepareRuntimeCaptureProfiles(options: {
  profile: TeamHostProfile;
  team: Pick<HostedTeam, 'definition'>;
  source: RuntimeCaptureSource | RuntimeCaptureMaterial;
  memberIds?: readonly string[];
  mode?: 'launch' | 'model-preflight' | 'restore';
  sources?: RuntimeRecipeSources;
  captureFingerprintIdentity(
    descriptor?: Readonly<SecretFingerprintKdf>
  ): CapturedHostFingerprintIdentity;
  prepareTemplates?: PrepareRuntimeRecipeTemplates;
  captureTemplates?(): PreparedRuntimeRecipeTemplates | undefined;
  readOriginal?(): RuntimeCaptureSource;
  readSelectionOriginal?(): RuntimeCaptureSource;
  templates?: RuntimeRecipeTemplateIdentity | undefined;
  previous?: readonly { profile: RuntimeMemberProfile; identity: PreparedRuntimeProfileIdentity }[];
  assertStableOriginal(): void;
  assertPreparationCurrent: () => void;
}) {
  const held = (): never => {
    throw new TeamLaunchError('hold', 'capture-profile-preparation');
  };
  const source = structuredClone(options.source),
    team = options.team,
    teamId = team.definition.binding.teamId;
  const selectionOriginal = options.readSelectionOriginal?.();
  const accountView = runtimeAccountTemplateViewForCapture(options.profile, (selectionOriginal ?? source).recipeSources?.filter(row => !options.memberIds || options.memberIds.includes(row.memberId)), options.sources, teamId);
  if (accountView) options = { ...options, profile: accountView.profile };
  const retainedSelection = !!options.readOriginal || selectionOriginal !== undefined;
  const sourceOwner = options.sources,
    lead = source.members.find((member) => member.role === 'lead') ?? held();
  const leadProvider = runtimeRecipeSelection(
    options.profile.runtime,
    teamId,
    lead.memberId,
    source.savedSettings.providerId ?? lead.settings.providerId,
    !!options.readOriginal
  ).providerId;
  const members =
    options.memberIds === undefined
      ? source.members
      : source.members.filter((member) => options.memberIds!.includes(member.memberId));
  if (
    !members.length ||
    (options.memberIds &&
      (members.length !== options.memberIds.length ||
        new Set(options.memberIds).size !== options.memberIds.length))
  )
    held();
  const selected = members.map((member) => {
    const providerId =
      member === lead ? leadProvider : (member.settings.providerId ?? leadProvider);
    const raw = runtimeRecipeRawSelection(
      options.profile.runtime,
      teamId,
      member.memberId,
      providerId,
      !!options.readOriginal
    );
    const retainedReference = (selectionOriginal ?? source).recipeSources?.find(
      (row) => row.memberId === member.memberId
    );
    const reference = retainedReference && {
      sourceId: retainedReference.sourceId,
      revision: retainedReference.revision,
    };
    const original =
      sourceOwner &&
      (sourceOwner.captureRecipeSelection ?? held()).call(sourceOwner, {
        slot: raw.slot,
        scope: {
          teamId: team.definition.scope.teamId,
          projectId: team.definition.scope.projectId,
          workspaceId: team.definition.scope.workspaceId,
        },
        projectPath:
          member.role === 'lead'
            ? source.savedSettings.cwd
            : (member.settings.cwd ?? source.savedSettings.cwd),
        selection: retainedSelection
          ? reference
            ? { kind: 'reference', reference }
            : { kind: 'absent' }
          : { kind: 'current' },
      });
    if (reference && !original) held();
    return {
      member,
      providerId,
      raw,
      rawCompared: false,
      original,
      sourceGuard: undefined as (() => void) | undefined,
      launcherSource: undefined as RuntimeLauncherSourceOriginal | undefined,
      launcher: undefined as
        | (Awaited<ReturnType<typeof prepareCapturedRuntimeLauncher>> & {
            profile: RuntimeMemberProfile;
          })
        | undefined,
    };
  });
  const capturedPreparation: { header?: CapturedHostFingerprintIdentity; profiles?: ReadonlyMap<string, PreparedRuntimeProfileIdentity> } = {};
  let lost = false;
  // Inside one check bracket an identical repeat is closed by the bracket (withCheckBracket).
  const stable = () => bracketedCheck(stable, checkStable), recipeStable = () => bracketedCheck(recipeStable, checkRecipeStable);
  const checkStable = () => {
    if (lost) held();
    try {
      options.assertStableOriginal();
      if (
        options.team !== team ||
        options.sources !== sourceOwner ||
        !sameRuntimeCaptureSource(options.source, source) ||
        (options.readOriginal && !sameRuntimeCaptureSource(options.readOriginal(), source))
      )
        held();
      for (const row of selected) {
        const raw = runtimeRecipeRawSelection(
          options.profile.runtime,
          teamId,
          row.member.memberId,
          row.providerId,
          !!options.readOriginal
        );
        const same = row.rawCompared && isDeepStrictEqual(raw, row.raw);
        if (!same && !managementValuesEqual(raw, row.raw)) held();
        row.rawCompared = sourceOwner === undefined;
        row.sourceGuard?.();
      }
      capturedPreparation.header?.assertCurrent();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  /** The caller's own preparation guard: every preparation check runs it first. */
  const preparationGuard = options.assertPreparationCurrent;
  // One check bracket: the caller's guard re-runs this stable original; it closes once in full.
  const preparing = () =>
    withCheckBracket(() => {
      preparationGuard();
      stable();
      if (
        selectionOriginal !== undefined &&
        !managementValuesEqual(options.readSelectionOriginal?.(), selectionOriginal)
      )
        held();
      for (const row of selected) row.original?.assertCurrent();
    });
  for (const row of selected)
    row.launcherSource = captureRecipeLauncherSourceSelection({
      profile: options.profile,
      sources: sourceOwner,
      reference: row.original?.reference,
      ...(row.original ? { original: row.original } : {}),
      scope: team.definition.scope,
      projectPath: runtimeCaptureCwd({ savedSettings: source.savedSettings }, row.member),
      teamId,
      memberId: row.member.memberId,
      provider: row.raw.recipe.provider,
      assertOriginal: stable,
      assertQualified: () => {
        stable();
        (capturedPreparation.profiles?.get(row.member.memberId) ?? held()).assertCurrent();
      },
    });
  preparing();
  const descriptors = [
    source.templateIdentity?.fingerprintKdf,
    ...members.flatMap((member) => {
      if (!Object.hasOwn(member, 'recipeIdentity')) return [];
      const parsed = profileDigestIdentitySchema.safeParse(Reflect.get(member, 'recipeIdentity'));
      if (!parsed.success) return held();
      return [parsed.data.fingerprintKdf];
    }),
  ].filter((value): value is SecretFingerprintKdf => value !== undefined);
  const descriptor = descriptors[0];
  if (descriptors.some((value) => !managementValuesEqual(value, descriptor))) held();
  const identity = options.captureFingerprintIdentity(descriptor);
  capturedPreparation.header = identity;
  let templates: RuntimeRecipeTemplateIdentity | undefined = options.templates;
  const providers = [
    ...new Set(
      selected.filter((row) => row.raw.usesTemplate).map((row) => row.raw.recipe.provider)
    ),
  ];
  if (providers.length) {
    templates ??=
      options.readOriginal && !source.templateIdentity
        ? RetainedRuntimeRecipeOriginal.capture({
            teamId,
            memberIds: members.map((member) => member.memberId),
            original: source,
            readOriginal: options.readOriginal,
            assertCurrent: stable,
          })
        : options.prepareTemplates
          ? await options.prepareTemplates(providers, preparing, identity.value.fingerprintKdf, accountView)
          : options.captureTemplates?.();
    if (!templates) held();
  }
  preparing();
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
  const resolvedSources: RuntimeRecipeSources | undefined = sourceOwner && {
    ...(sourceOwner.accountTemplateProfileId ? { accountTemplateProfileId: sourceOwner.accountTemplateProfileId.bind(sourceOwner) } : {}),
    currentForRecipe: (...args) => sourceOwner.currentForRecipe(...args),
    resolveRecipe(reference, scope, cwd, recipe) {
      const row = selected.find((value) => value.member.memberId === recipe.memberId);
      if (
        !row?.original ||
        !managementValuesEqual(row.original.reference, {
          sourceId: reference.sourceId,
          revision: reference.revision,
        })
      )
        return held();
      if (
        scope.teamId !== teamId ||
        scope.projectId !== team.definition.scope.projectId ||
        scope.workspaceId !== team.definition.scope.workspaceId ||
        cwd !== runtimeCaptureCwd({ savedSettings: source.savedSettings }, row.member)
      )
        return held();
      stable();
      const resolved = (sourceOwner.resolvePreparedRecipe ?? held()).call(
        sourceOwner,
        row!.original!,
        recipe
      );
      stable();
      return resolved;
    },
    // A restore asks whether each retained reference is still usable. The selected originals were
    // just prepared above, so they answer it; the global legacy reader needs an all-history
    // initialization that no cold start performs, and would hold every cold restore.
    ...(sourceOwner.assertReferenceAvailable
      ? {
          assertReferenceAvailable(reference, scope, cwd) {
            const row = selected.find(
              (value) =>
                value.original !== undefined &&
                managementValuesEqual(value.original.reference, {
                  sourceId: reference.sourceId,
                  revision: reference.revision,
                }) &&
                cwd === runtimeCaptureCwd({ savedSettings: source.savedSettings }, value.member)
            );
            if (
              !row ||
              scope.teamId !== teamId ||
              scope.projectId !== team.definition.scope.projectId ||
              scope.workspaceId !== team.definition.scope.workspaceId
            )
              return held();
            stable();
          },
        }
      : {}),
  };
  const references = retainedSelection
    ? ((selectionOriginal ?? source).recipeSources ?? [])
    : selected.flatMap((row) =>
        row.original?.reference
          ? [{ ...row.original.reference, memberId: row.member.memberId }]
          : []
      );
  const templateIdentity = captureRuntimeTemplateIdentity(templates);
  const material = {
    ...source,
    ...(!options.readOriginal && templateIdentity ? { templateIdentity } : {}),
    ...(!options.readOriginal && references.length ? { recipeSources: references } : {}),
  };
  const context = { memberIds: members.map((member) => member.memberId) };
  const proofs = new RuntimeCaptureProofs();
  const profileIdentity = (profile: RuntimeMemberProfile) => {
    const proof = proofs.find(profile) ?? held();
    proof.digest(profile);
    return proof;
  };
  const bases = runtimeCaptureBaseRecipes(
    options.profile,
    teamId,
    material,
    resolvedSources ? { sources: resolvedSources, scope: team.definition.scope } : undefined,
    templates,
    context
  );
  for (const base of bases) {
    const previous = options.previous?.find(
      (row) => row.profile.memberId === base.memberId && row.profile.provider === base.provider
    )?.identity;
    previous?.assertHeader(identity);
    const proof = previous
      ? await PreparedRuntimeProfileIdentity.prepareDerived({
          profile: base,
          previous,
          assertCurrent: stable,
          assertPreparationCurrent: preparing,
        })
      : await PreparedRuntimeProfileIdentity.prepare({
          profile: base,
          identity,
          assertCurrent: stable,
          assertPreparationCurrent: preparing,
        });
    preparing();
    proofs.retain(base, proof);
  }
  const recipes = runtimeCaptureMaterialRecipes(
    options.profile,
    team,
    material,
    resolvedSources,
    templates,
    { ...context, profileIdentity }
  );
  const recipeOriginal = structuredClone({
    commandId: material.commandId,
    references: material.mcpRecipeReferences,
    bases,
    recipes,
  });
  const baseProofs = proofs.rows.map((row) => row.identity);
  const checkRecipeStable = () => {
    try {
      if (material.mcpRecipeReferences || recipeOriginal.references) {
        // The whole Team guard brackets all member checks once; base proofs never re-run it per member.
        PreparedRuntimeProfileIdentity.withGuard(stable, (digest) => {
          const store = new TeamOwnerStore(
            options.profile.owner.storageRoot,
            team.definition.binding.teamName,
            { createNamespace: false }
          );
          for (const [index, member] of members.entries()) {
            validateCapturedRuntimeMcpRecipe(
              store,
              recipeOriginal.commandId,
              recipeOriginal.references?.find((row) => row.memberId === member.memberId) ?? held(),
              recipeOriginal.bases[index]!.cwd
            );
            digest(baseProofs[index] ?? held(), bases[index] ?? held()); // mapping checked below
          }
        });
        if (
          material.commandId !== recipeOriginal.commandId ||
          !managementValuesEqual(
            { references: material.mcpRecipeReferences, recipes },
            { references: recipeOriginal.references, recipes: recipeOriginal.recipes }
          ) ||
          JSON.stringify(bases) !== JSON.stringify(recipeOriginal.bases) ||
          bases.some((base, index) => proofs.find(base) !== baseProofs[index])
        )
          held();
      } else {
        stable();
        if (material.mcpCaptureVersion === 1 && recipes.some((r) => !capturedMcpSourceCurrent(r)))
          held();
      }
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  for (const [index, recipe] of recipes.entries()) {
    const proof = await PreparedRuntimeProfileIdentity.prepareDerived({
      profile: recipe,
      previous: profileIdentity(bases[index]!),
      assertCurrent: recipeStable,
      assertPreparationCurrent: preparing,
    });
    preparing();
    proofs.retain(recipe, proof);
  }
  const captured: RuntimeCaptureSource = options.readOriginal
    ? options.readOriginal()
    : {
        ...material,
        members: material.members.map((member) => {
          const index = members.findIndex((row) => row.memberId === member.memberId);
          if (index < 0) held();
          const proof = proofs.find(recipes[index]!) ?? held(); // digest() below checks it
          return {
            ...member,
            recipeDigest: proof.digest(recipes[index]!),
            recipeIdentity: structuredClone(proof.identity),
          };
        }),
      };
  const compiled = compileRuntimeCapture(
    options.profile,
    team,
    captured,
    options.mode ?? 'launch',
    resolvedSources,
    templates,
    {
      ...context,
      profileIdentity,
      ...(options.readOriginal ? { readOriginal: options.readOriginal } : {}),
    }
  );
  const identities = new Map<string, PreparedRuntimeProfileIdentity>();
  for (const [index, profile] of compiled.profiles.entries()) {
    const proof = await PreparedRuntimeProfileIdentity.prepareDerived({
      profile,
      previous: profileIdentity(recipes[index]!),
      assertCurrent: recipeStable,
      assertPreparationCurrent: preparing,
    });
    preparing();
    identities.set(profile.memberId, proof);
    proofs.retain(profile, proof);
  }
  preparing();
  capturedPreparation.profiles = identities;
  return {
    ...compiled,
    identities,
    identity,
    templates,
    profileIdentity,
    profileProofs: proofs.rows,
    sources: resolvedSources,
    assertStableOriginal: recipeStable,
    assertPreparationCurrent: preparing,
    preparationGuard,
    readProcessOrigin(memberId: string) {
      stable();
      const row = selected.find((value) => value.member.memberId === memberId) ?? held();
      if (!row.original || !sourceOwner) return undefined;
      const raw = resolveRuntimeRecipe(
        options.profile.runtime,
        teamId,
        row.member.memberId,
        row.providerId,
        !!options.readOriginal,
        templates
      );
      return (sourceOwner.preparedProcessOrigin ?? held()).call(sourceOwner, row.original, raw);
    },
    launcherSource(memberId: string) {
      stable();
      return selected.find((row) => row.member.memberId === memberId)?.launcherSource ?? held();
    },
    async prepareLauncher(
      recipe: RuntimeMemberProfile,
      bridge: HostWindowsLaunch,
      assertOperation: () => void
    ) {
      const row = selected.find((row) => row.member.memberId === recipe.memberId) ?? held();
      const base =
        bases.find(
          (base) => base.memberId === recipe.memberId && base.provider === recipe.provider
        ) ?? held();
      const original = structuredClone(recipe);
      const current = () => {
        recipeStable();
        profileIdentity(base).assertCurrent();
        if (!managementValuesEqual(recipe, original)) held();
      };
      current();
      const launcher = await prepareCapturedRuntimeLauncher({
        source: row.launcherSource ?? held(),
        identity,
        bridge,
        assertOriginal: current,
        assertPreparing: assertOperation,
      });
      current();
      row.launcher = { ...launcher, profile: recipe };
      row.launcher.assertCurrent();
    },
    preparedLauncher(recipe: RuntimeMemberProfile) {
      const launcher =
        selected.find((row) => row.member.memberId === recipe.memberId)?.launcher ?? held();
      if (launcher.profile !== recipe) held();
      launcher.assertCurrent();
      return launcher.launcher;
    },
  };
}
