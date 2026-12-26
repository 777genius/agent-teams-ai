import { captureRuntimeAccountTemplateView, selectedRuntimeAccountTemplateView } from './runtimeAccountTemplateView.js';
import { realpathSync, statSync } from 'node:fs';
import { digest, effectId } from '../team/identity.js';
import {
  bracketedCheck,
  withCheckBracket,
  withVerificationPass,
} from '../adapters/fs/verificationPass.js';

import { teamRosterRevision } from '../team/rosterSchema.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { createTeamLaunchPreparationInputSchema } from '../team-registry/createLaunchContracts.js';
import {
  captureRuntimeSource,
  captureRuntimeSourceMaterial,
  runtimeCaptureUsesTemplates,
  compileRuntimeCapture,
  compileRuntimeMemberProfile,
} from './runtimeCaptureSource.js';
import { teamModelProbeEffort } from './teamLaunchModelProbe.js';
import { managementValuesEqual } from '../management/identity.js';
import { PreparedTeamModelIdentity, teamModelProbeProfile } from './prepareTeamModelIdentity.js';
import {
  PreparedRuntimeRecipeTemplates,
  PreparedRuntimeProfileIdentity,
} from './PreparedRuntimeRecipeTemplates.js';
import type { PrepareRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import { RetainedRuntimeRecipeOriginal } from './RetainedRuntimeRecipeOriginal.js';
import type { RuntimeRecipeTemplateIdentity } from './runtimeRecipe.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { ProviderManagementProfile } from '../management/profile.js';

import {
  resolveCapturedRuntimeRecipe,
  resolveRuntimeRecipe,
  runtimeRecipeRawSelection,
  runtimeProviderId,
} from './runtimeRecipe.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { RuntimeRecipeSources } from './runtimeSourceContracts.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';
import type { RuntimeCaptureMaterial } from './runtimeCaptureSource.js';
import type { TeamMemberSettings } from '../team/rosterContracts.js';
import { captureRecipeLauncherSourceSelection } from './captureRuntimeProcessOrigin.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';

/** Strict pure draft projection, before any Header, material proof, source or native callback. */
function projectDraft(profile: TeamHostProfile, raw: unknown, seedDraftDigest: string) {
  const input = createTeamLaunchPreparationInputSchema.parse(raw);
  profile = captureRuntimeAccountTemplateView(profile, input.managementProfileId).profile;
  const { draft } = input;
  if (!profile.creation?.contextIds.includes(draft.contextId))
    throw new TeamLaunchError('forbidden', 'creation-context');
  const templates = profile.runtime?.providerTemplates ?? [];
  if (!templates.length) throw new TeamLaunchError('invalid', 'creation-provider-unconfigured');
  if (draft.members.some(({ name }) => Number(name.match(/-(\d+)$/)?.[1] ?? 0) >= 2))
    throw new TeamLaunchError('invalid', 'creation-option-unconfigured');
  const teamId = effectId('creation-preflight', seedDraftDigest);
  const members: {
    memberId: string;
    name: string;
    role: 'lead' | 'member';
    settings: TeamMemberSettings;
  }[] = [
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
    runtime: { ...profile.runtime, members: [], providerTemplates: templates },
  };
  const roster = {
    revision: teamRosterRevision(members, 0, draft.savedSettings),
    members,
    removedMembers: [],
    savedSettings: draft.savedSettings,
  };
  runtimeCaptureUsesTemplates(explicit, teamId, roster);
  return { input, draft, templates, teamId, members, definition, explicit, roster };
}

interface PreparedDraftProfiles {
  profileIdentity(recipe: RuntimeMemberProfile): PreparedRuntimeProfileIdentity;
  resolveProbe(memberId: string, recipe: RuntimeMemberProfile): RuntimeMemberProfile;
  processOrigin(memberId: string): RuntimeSourceProcessOrigin | undefined;
}

/** The original mapper; marked captures require real proofs and legacy reconstruction issues no source. */
export function captureDraftSource(
  profile: TeamHostProfile,
  raw: unknown,
  seedDraftDigest: string,
  validateWorkspace = true,
  sources?: RuntimeRecipeSources,
  sourceReferences?: NonNullable<ReturnType<typeof captureRuntimeSource>['recipeSources']>,
  templatesForCapture?: RuntimeRecipeTemplateIdentity,
  prepared?: PreparedDraftProfiles
) {
  const { input, draft, templates, teamId, members, definition, explicit, roster } = projectDraft(
    profile,
    raw,
    seedDraftDigest
  );
  const context = {
    ...(sources ? { sources } : {}),
    ...(sourceReferences ? { sourceReferences } : {}),
    ...(templatesForCapture ? { templates: templatesForCapture } : {}),
  };
  let source: RuntimeCaptureMaterial, profiles: RuntimeMemberProfile[];
  if (prepared) {
    const captured = captureRuntimeSource(
      explicit,
      { definition },
      'preflight',
      'preflight',
      roster,
      { ...context, profileIdentity: prepared.profileIdentity }
    );
    source = captured;
    profiles = compileRuntimeCapture(
      explicit,
      { definition },
      captured,
      'model-preflight',
      sources,
      templatesForCapture,
      { profileIdentity: prepared.profileIdentity }
    ).profiles;
  } else {
    if (!RetainedRuntimeRecipeOriginal.is(templatesForCapture)) return held();
    const retained = captureRuntimeSourceMaterial(
      explicit,
      { definition },
      'preflight',
      'preflight',
      roster,
      context
    );
    source = retained.source;
    const leadProvider = runtimeProviderId(retained.recipes[0] ?? held());
    profiles = retained.recipes.map((recipe, index) =>
      compileRuntimeMemberProfile(
        recipe,
        source,
        members[index]!,
        leadProvider,
        effectId('team-launch', teamId, source.commandId)
      )
    );
  }
  const draftDigest = source.recipeSources?.length
    ? digest({ seedDraftDigest, sourceReferences: source.recipeSources })
    : seedDraftDigest;
  const selections = profiles.map((row, index) => {
    const selected = row;
    const effort = teamModelProbeEffort(selected);
    const context = selected.provider === 'claude' ? selected.nativeOptions?.context : undefined;
    if (validateWorkspace) assertCreationWorkspace(selected.cwd);
    const template = templates.find((candidate) => candidate.provider === selected.provider);
    if (!template) throw new TeamLaunchError('invalid', 'creation-provider-unconfigured');
    const probeRecipe = prepared
      ? prepared.resolveProbe(members[index]!.memberId, template)
      : resolveCapturedRuntimeRecipe(
          structuredClone(template),
          source.recipeSources?.find(
            (reference) => reference.memberId === members[index]!.memberId
          ),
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
      processOrigin: prepared?.processOrigin(members[index]!.memberId),
    };
  });
  return {
    input,
    draftDigest,
    seedDraftDigest,
    selections,
    sourceSelections: (source.recipeSources ?? [])
      .map(({ memberId, ...reference }) => {
        const member = source.members.find((row) => row.memberId === memberId) ?? held();
        return { memberName: member.name, ...reference };
      })
      .sort((a, b) => a.memberName.localeCompare(b.memberName)),
    recipeSources: structuredClone(source.recipeSources ?? []),
  };
}

const held = (): never => {
  throw new TeamLaunchError('conflict', 'creation-source-changed');
};

/** Capture actual original slots before a preparation owner schedules its asynchronous callback. */
/** A missing folder is a typed refusal the form can explain; a changed or foreign one stays fail-closed. */
function assertCreationWorkspace(path: string): void {
  let canonical: string;
  try {
    canonical = realpathSync(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR')
      throw new TeamLaunchError('invalid', 'creation-workspace-missing');
    throw new TeamLaunchError('invalid', 'creation-workspace');
  }
  if (!statSync(canonical).isDirectory()) throw new TeamLaunchError('invalid', 'creation-workspace');
  // Only the real path of the folder the user entered is returned, so the form can show it.
  if (canonical !== path)
    throw new TeamLaunchError('invalid', 'creation-workspace-real-path:' + canonical.slice(0, 1024));
}

export function captureCreateTeamDraftOriginal(
  profile: TeamHostProfile,
  raw: unknown,
  assertCurrent: () => void,
  validateWorkspace = true,
  sources?: RuntimeRecipeSources
) {
  assertCurrent();
  const input = createTeamLaunchPreparationInputSchema.parse(raw);
  const accountView = captureRuntimeAccountTemplateView(profile, input.managementProfileId);
  profile = accountView.profile;
  const original = structuredClone({
    owner: profile.owner,
    principalId: profile.principalId,
    input,
    templates: profile.runtime?.providerTemplates ?? [],
  });
  const observationId = digest({
    ownerId: profile.owner.ownerId,
    profileId: profile.owner.profileId,
    preparationId: input.preparationId,
  });
  const observed = projectDraft(profile, input, observationId),
    sourceOwner = sources;
  const leadProvider = runtimeProviderId(
    runtimeRecipeRawSelection(
      observed.explicit.runtime,
      observed.teamId,
      'lead',
      input.draft.savedSettings.providerId
    ).recipe
  );
  const selected = observed.members.map((member) => {
    const providerId =
      member.role === 'lead' ? leadProvider : (member.settings.providerId ?? leadProvider);
    const raw = runtimeRecipeRawSelection(
      observed.explicit.runtime,
      observed.teamId,
      member.memberId,
      providerId
    );
    if (!raw.usesTemplate) return held();
    const projectPath =
      member.role === 'lead'
        ? input.draft.savedSettings.cwd
        : (member.settings.cwd ?? input.draft.savedSettings.cwd);
    if (validateWorkspace) assertCreationWorkspace(projectPath);
    const original =
      sourceOwner &&
      (sourceOwner.captureRecipeSelection ?? held()).call(sourceOwner, {
        slot: raw.slot,
        scope: {
          teamId: observed.teamId,
          projectId: input.draft.contextId,
          workspaceId: input.draft.contextId,
        },
        projectPath,
        selection: { kind: 'current' },
      });
    if (raw.slot.kind === 'account-template' && !original?.reference) return held();
    return {
      memberId: member.memberId,
      providerId,
      raw,
      projectPath,
      original,
      sourceCurrent: undefined as (() => void) | undefined,
      resolved: undefined as RuntimeMemberProfile | undefined,
      launcherSource: undefined as RuntimeLauncherSourceOriginal | undefined,
      processOrigin: undefined as RuntimeSourceProcessOrigin | undefined,
    };
  });
  let header: CapturedHostFingerprintIdentity | undefined;
  let originalTemplates: PreparedRuntimeRecipeTemplates | undefined,
    lost = false;
  let assertPreparationCurrent: (() => void) | undefined,
    started = false;
  // Each guard call is one verification pass: identical nested checks of the same originals
  // (Header, account view, sources) observe once per call and nothing is shared across calls.
  // Inside a check bracket (an enclosing Host guard) repeats are covered by its closing check.
  const stableOwner = {};
  const stable = () => bracketedCheck(stableOwner, stableCheck);
  const stableCheck = () => withVerificationPass(() => {
    if (lost) return held();
    try {
      assertCurrent();
      accountView.assertCurrent();
      if (
        !profile.creation?.contextIds.includes(input.draft.contextId) ||
        sources !== sourceOwner ||
        !managementValuesEqual(original, {
          owner: profile.owner,
          principalId: profile.principalId,
          input: createTeamLaunchPreparationInputSchema.parse(raw),
          templates: profile.runtime?.providerTemplates ?? [],
        })
      )
        held();
      const current = projectDraft(profile, input, observationId);
      for (const row of selected) {
        if (
          !managementValuesEqual(
            runtimeRecipeRawSelection(
              current.explicit.runtime,
              current.teamId,
              row.memberId,
              row.providerId
            ),
            row.raw
          )
        )
          held();
        row.sourceCurrent?.();
      }
      header?.assertCurrent();
      if (originalTemplates && header) originalTemplates.assertHeader(header);
    } catch (error) {
      lost = true;
      throw error;
    }
  });
  const preparing = () => withCheckBracket(() => withVerificationPass(() => {
    assertPreparationCurrent?.();
    stable();
    for (const row of selected) row.original?.assertCurrent();
    assertPreparationCurrent?.();
  }));
  let qualifiedProfiles:
    | { recipe: RuntimeMemberProfile; identity: PreparedRuntimeProfileIdentity }[]
    | undefined;
  for (const row of selected)
    row.launcherSource = captureRecipeLauncherSourceSelection({
      profile: observed.explicit,
      sources: sourceOwner,
      reference: row.original?.reference,
      ...(row.original ? { original: row.original } : {}),
      scope: {
        teamId: observed.teamId,
        projectId: input.draft.contextId,
        workspaceId: input.draft.contextId,
      },
      projectPath: row.projectPath,
      teamId: observed.teamId,
      memberId: row.memberId,
      provider: row.raw.recipe.provider,
      assertOriginal: stable,
      assertQualified() {
        stable();
        const proof =
          qualifiedProfiles?.find((value) => value.recipe.memberId === row.memberId)?.identity ??
          held();
        proof.assertCurrent();
      },
    });
  // Every actual raw slot and source choice is owned before the Header callback or first await.
  preparing();
  const prepare = async (
    captureIdentity: CapturedHostFingerprintIdentity | (() => CapturedHostFingerprintIdentity),
    operationCurrent?: () => void,
    templates?: PreparedRuntimeRecipeTemplates | (() => PreparedRuntimeRecipeTemplates | undefined),
    prepareTemplates?: PrepareRuntimeRecipeTemplates
  ) => {
    if (started) return held();
    started = true;
    assertPreparationCurrent = operationCurrent;
    preparing();
    const identity = typeof captureIdentity === 'function' ? captureIdentity() : captureIdentity;
    header = identity;
    if (
      identity.value.ownerId !== profile.owner.ownerId ||
      identity.value.profileId !== profile.owner.profileId
    )
      held();
    preparing();
    const providers = [...new Set(selected.map((row) => row.raw.recipe.provider))];
    originalTemplates = prepareTemplates
      ? await prepareTemplates(providers, preparing, identity.value.fingerprintKdf,
          selectedRuntimeAccountTemplateView(profile))
      : typeof templates === 'function'
        ? templates()
        : templates;
    if (!PreparedRuntimeRecipeTemplates.is(originalTemplates)) return held();
    originalTemplates.assertHeader(identity);
    preparing();
    for (const row of selected) {
      if (!row.original || !sourceOwner) continue;
      const pending = (sourceOwner.prepareRecipeSelection ?? held()).call(
        sourceOwner,
        row.original,
        preparing
      );
      try {
        row.sourceCurrent = (await pending.result).assertCurrent;
      } finally {
        if (!(await pending.settlement).confirmed) held();
      }
      preparing();
      const recipe = resolveRuntimeRecipe(
        observed.explicit.runtime,
        observed.teamId,
        row.memberId,
        row.providerId,
        false,
        originalTemplates
      );
      row.resolved = (sourceOwner.resolvePreparedRecipe ?? held()).call(
        sourceOwner,
        row.original,
        recipe
      );
      preparing();
    }
    const labels = [
      'teamId',
      'memberId',
      'principalId',
      'sessionId',
      'generation',
      'configRevision',
    ] as const;
    const withoutLabels = (recipe: RuntimeMemberProfile) => {
      const value = { ...recipe };
      for (const key of labels) Reflect.deleteProperty(value, key);
      return value;
    };
    const resolve = (memberId: string, recipe: RuntimeMemberProfile) => {
      stable();
      const row = selected.find((value) => value.memberId === memberId) ?? held();
      if (!managementValuesEqual(withoutLabels(recipe), withoutLabels(row.raw.recipe))) held();
      if (!row.original?.reference) return structuredClone(recipe);
      const projected = structuredClone(row.resolved ?? held());
      // The source stays bound to its actual observation scope. Only established public labels change.
      Object.assign(projected, Object.fromEntries(labels.map((key) => [key, recipe[key]])));
      stable();
      return projected;
    };
    const references = selected.flatMap((row) =>
      row.original?.reference ? [{ ...row.original.reference, memberId: row.memberId }] : []
    );
    const fixedSources: RuntimeRecipeSources | undefined = sourceOwner && {
      currentForRecipe: () => held(),
      resolveRecipe(reference, scope, projectPath, recipe) {
        const row = selected.find((value) => value.memberId === recipe.memberId) ?? held();
        if (
          scope.projectId !== input.draft.contextId ||
          scope.workspaceId !== input.draft.contextId ||
          projectPath !== row.projectPath ||
          !managementValuesEqual(row.original?.reference, {
            sourceId: reference.sourceId,
            revision: reference.revision,
          })
        )
          held();
        return resolve(row.memberId, recipe);
      },
    };
    const readMaterial = (seed: string) => {
      const draft = projectDraft(profile, input, seed);
      return captureRuntimeSourceMaterial(
        draft.explicit,
        { definition: draft.definition },
        'preflight',
        'preflight',
        draft.roster,
        {
          ...(fixedSources ? { sources: fixedSources } : {}),
          sourceReferences: references,
          templates: originalTemplates,
        }
      );
    };
    const observedMaterial = readMaterial(observationId);
    const assertObserved = () => {
      stable();
      if (!managementValuesEqual(observedMaterial, readMaterial(observationId))) held();
    };
    const seed = await PreparedTeamModelIdentity.prepare({
      purpose: 'create-team-draft-v2',
      profiles: original.templates,
      context: {
        owner: original.owner,
        principalId: original.principalId,
        draft: original.input.draft,
        ...(original.input.managementProfileId === undefined ? {} : { managementProfileId: original.input.managementProfileId }),
      },
      identity,
      assertCurrent: assertObserved,
      assertPreparationCurrent: preparing,
    });
    preparing();
    const material = readMaterial(seed.fingerprint);
    if (
      !managementValuesEqual(
        material.recipes.map(withoutLabels),
        observedMaterial.recipes.map(withoutLabels)
      )
    )
      held();
    // A draft capture is one check bracket: the material is checked in full before it and again
    // when it closes; the nested recipe proofs inside it do not re-read the whole material.
    const materialOwner = {};
    const materialCurrent = () => bracketedCheck(materialOwner, materialCheck);
    const materialCheck = () => withVerificationPass(() => {
      seed.assertCurrent();
      if (!managementValuesEqual(material, readMaterial(seed.fingerprint))) held();
    });
    const bracketed = <T>(run: () => T): T => withCheckBracket(() => {
      materialCurrent();
      return run();
    });
    const proofs: { recipe: RuntimeMemberProfile; identity: PreparedRuntimeProfileIdentity }[] = [];
    for (const recipe of material.recipes) {
      const proof = await PreparedRuntimeProfileIdentity.prepare({
        profile: recipe,
        identity,
        assertCurrent: materialCurrent,
        assertPreparationCurrent: preparing,
      });
      preparing();
      proofs.push({ recipe: structuredClone(recipe), identity: proof });
    }
    qualifiedProfiles = proofs;
    const prepared: PreparedDraftProfiles = {
      profileIdentity(recipe) {
        const proof =
          proofs.find((value) => managementValuesEqual(value.recipe, recipe))?.identity ?? held();
        proof.digest(recipe);
        return proof;
      },
      resolveProbe: resolve,
      processOrigin(memberId) {
        stable();
        const row = selected.find((value) => value.memberId === memberId) ?? held();
        return row.processOrigin ? structuredClone(row.processOrigin) : undefined;
      },
    };
    const captured = bracketed(() =>
      captureDraftSource(
        profile,
        input,
        seed.fingerprint,
        validateWorkspace,
        fixedSources,
        references,
        originalTemplates,
        prepared
      )
    );
    const originalSource = structuredClone(captured);
    const current = (): void => withVerificationPass(() => {
      if (lost) return held();
      try {
        const source = bracketed(() =>
          captureDraftSource(
            profile,
            input,
            seed.fingerprint,
            validateWorkspace,
            fixedSources,
            references,
            originalTemplates,
            prepared
          )
        );
        if (!managementValuesEqual(originalSource, source)) held();
      } catch (error) {
        lost = true;
        throw error;
      }
    });
    const preparedProfiles: { recipe: RuntimeMemberProfile; profile: ProviderManagementProfile }[] =
      [];
    const selections = [];
    // Each iteration's first guard is the next check: the trailing one below for a reused profile,
    // or the probe proof's synchronous KDF opening (current() and preparing()) for a new one.
    for (const row of captured.selections) {
      let preparedSelection = preparedProfiles.find((value) =>
        managementValuesEqual(value.recipe, row.recipe)
      );
      if (!preparedSelection) {
        const preparedProfile = await teamModelProbeProfile(
          row.recipe,
          identity,
          current,
          preparing
        );
        preparedSelection = { recipe: structuredClone(row.recipe), profile: preparedProfile };
        preparedProfiles.push(preparedSelection);
      }
      current();
      preparing();
      const selection = { profile: structuredClone(preparedSelection.profile), ...row.selection };
      const key = digest({
        ...row.selection,
        profileId: selection.profile.profileId,
        configRevision: selection.profile.configRevision,
      });
      selections.push({
        memberName: row.memberName,
        selection,
        key,
        processOrigin: row.processOrigin,
        launcherSource:
          selected.find(
            (value) =>
              value.memberId ===
              observed.members.find((member) => member.name === row.memberName)?.memberId
          )?.launcherSource ?? held(),
        recipe: structuredClone(row.recipe),
      });
    }
    // After the last iteration only the pure selection rows were built since its closing check.
    if (!selections.length) {
      current();
      preparing();
    }
    return {
      input: captured.input,
      draftDigest: captured.draftDigest,
      seedDraftDigest: captured.seedDraftDigest,
      selections,
      sourceSelections: captured.sourceSelections,
      assertCurrent: current,
    };
  };
  return Object.freeze({ prepare });
}

/** Protect the full original draft and recipes before publishing any new profile or source identity. */
export async function captureCreateTeamDraft(
  profile: TeamHostProfile,
  raw: unknown,
  captureIdentity: CapturedHostFingerprintIdentity | (() => CapturedHostFingerprintIdentity),
  assertCurrent: () => void,
  validateWorkspace = true,
  sources?: RuntimeRecipeSources,
  assertPreparationCurrent?: () => void,
  templates?: PreparedRuntimeRecipeTemplates | (() => PreparedRuntimeRecipeTemplates | undefined),
  prepareTemplates?: PrepareRuntimeRecipeTemplates
) {
  return captureCreateTeamDraftOriginal(
    profile,
    raw,
    assertCurrent,
    validateWorkspace,
    sources
  ).prepare(captureIdentity, assertPreparationCurrent, templates, prepareTemplates);
}

export type CapturedCreateTeamDraft = Awaited<ReturnType<typeof captureCreateTeamDraft>>;
