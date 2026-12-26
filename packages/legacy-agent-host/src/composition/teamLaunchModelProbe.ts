import { PreparedOpenCodeReadinessOrigin } from '../adapters/providers/PreparedOpenCodeReadinessOrigin.js';
import { z } from 'zod';
import { modelSelectionSchema } from '../modelSelection.js';

import {
  captureReadinessPreparation,
  originalReadinessSubset,
} from '../adapters/providers/OpenCodeReadinessOrigin.js';
import { localModelReadinessPreparationSchema } from '../management/commandRecords.js';
import { launchEvidenceWindowMs } from '../management/readinessEpoch.js';
import type {
  LocalModelReadinessPreparation,
  StoredModelProbe,
} from '../management/commandRecords.js';
import type { ProviderModelProbeSnapshot } from '../management/contracts.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { nativeLocalReadinessPurpose } from '../management/ModelProbeOwner.js';
import { actualCaptureReadinessCommandId } from '../team-launch/launchReadiness.js';
import { runtimeDigest } from '../runtime/identity.js';
import { managementValuesEqual } from '../management/identity.js';
import { readMemberProfilePairs } from './createMemberEntry.js';
import {
  PreparedTeamModelIdentity,
  prepareTeamModelProbeProfile,
  teamModelProbeMechanism,
  V1_NATIVE_MODEL_PROBE_PREFIX,
} from './prepareTeamModelIdentity.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import { isNativeProfilePath } from './nativeProcessProfile.js';
import { savedModelProjectPathSchema } from './savedTeamModelProject.js';
import type { TeamProbeManagement } from './captureTeamProbePreparation.js';
import {
  resolveTeamModelProbeRecipe,
  applyTeamModelProbeSelection,
} from './teamModelProbeRecipe.js';

import type { MemberEntry } from './MemberEntry.js';
import type { RuntimeMemberProfile, RuntimeProfile } from './runtimeProfile.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import { withCheckBracket } from '../adapters/fs/verificationPass.js';
import type { RuntimeTeamCoordinator } from './RuntimeTeamCoordinator.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';
import type { RuntimeRecipeTemplateIdentity } from './runtimeRecipe.js';

const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !/[\0\r\n]/u.test(value));
export const teamModelProbeSelectionSchema = z
  .object({
    launchId: id,
    rosterRevision: id,
    memberId: id,
    model: modelSelectionSchema,
    effort: z
      .enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'])
      .optional(),
    context: z.enum(['model-default', 'one-million']).optional(),
    /** The project a saved source read applied to a definition awaiting one. */
    projectPath: savedModelProjectPathSchema.optional(),
    draft: z
      .object({
        providerId: z.enum(['anthropic', 'codex', 'opencode']),
        target: z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('lead') }).strict(),
          z.object({ kind: z.literal('member'), name: id, originalName: id.optional() }).strict(),
        ]),
        workspace: z
          .string()
          .min(1)
          .max(8192)
          .refine((value) => !/[\0\r\n]/u.test(value))
          .optional(),
      })
      .strict()
      .superRefine((value, context) => {
        // Native OS comes from this Host; the captured profile still owns the
        // executable, broker and directory identity before any allocation.
        if (value.workspace !== undefined && !isNativeProfilePath(value.workspace)) {
          context.addIssue({
            code: 'custom',
            path: ['workspace'],
            message: 'Model probe workspace must match the selected native platform',
          });
        }
      })
      .optional(),
  })
  .strict();
export type TeamModelProbeSelection = z.infer<typeof teamModelProbeSelectionSchema>;

export { teamModelProbeMechanism, teamModelProbeProfile } from './prepareTeamModelIdentity.js';

export const teamModelProbeContext = (teamId: string, input: TeamModelProbeSelection) =>
  runtimeDigest({ teamId, input });

/** Product publication is committed only by the original retained prospective admission. */
export const teamModelProbeActionDigest = (
  commandId: string,
  context: string,
  productRosterRevision?: string
) =>
  runtimeDigest(
    productRosterRevision === undefined
      ? { commandId, context }
      : { commandId, context, productRosterRevision }
  );

export function teamModelProbeEffort(
  profile: RuntimeMemberProfile
): TeamModelProbeSelection['effort'] {
  const value =
    profile.provider === 'claude'
      ? profile.nativeOptions?.effort
      : profile.provider === 'codex'
        ? profile.nativeOptions.reasoningEffort
        : profile.nativeOptions.variant;
  const parsed = teamModelProbeSelectionSchema.shape.effort.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function probeOptions(profile: RuntimeMemberProfile) {
  return {
    providerId:
      profile.provider === 'claude'
        ? 'anthropic'
        : profile.provider === 'codex'
          ? 'codex'
          : profile.nativeOptions.providerId,
    effort: teamModelProbeEffort(profile),
    modelContext: profile.provider === 'claude' ? profile.nativeOptions?.context : undefined,
  };
}

/** No product or runtime mutation. Rechecks current Team authority before native handoff and result. */
function captureTeamModelProbeRaw(options: {
  launch: TeamLaunchOwner;
  entries: readonly MemberEntry[];
  team: import('./MemberEntry.js').HostedTeam;
  runtime: RuntimeProfile | undefined;
  sources?: import('./runtimeSourceContracts.js').RuntimeRecipeSources;
  sourceReference?: import('./runtimeSourceContracts.js').RuntimeSourceReference | undefined;
  sourceProjectPath?: string | undefined;
  templates?: import('./runtimeRecipe.js').RuntimeRecipeTemplateIdentity | undefined;
  savedTemplates?: import('./runtimeRecipe.js').RuntimeRecipeTemplateIdentity | undefined;
  captureTemplates?:
    | (() =>
        | import('./PreparedRuntimeRecipeTemplates.js').PreparedRuntimeRecipeTemplates
        | undefined)
    | undefined;
  captureSavedTemplates?:
    | (() => import('./runtimeRecipe.js').RuntimeRecipeTemplateIdentity | undefined)
    | undefined;
  readPrivateRecipe?: Parameters<typeof resolveTeamModelProbeRecipe>[0]['readPrivateRecipe'];
  launcherSource?: RuntimeLauncherSourceOriginal | undefined;
  input: TeamModelProbeSelection;
  action: 'start' | 'read' | 'cancel';
  principalId: string;
  assertCurrent(): void;
  assertOriginal?(): void;
}) {
  const { input, launch } = options;
  const entry = options.entries.find((row) => row.profile.memberId === input.memberId);
  if (!entry && !input.draft) throw new TeamLaunchError('invalid', 'probe-member');
  const pairs = entry && readMemberProfilePairs(entry);
  const processOriginReader = entry?.readProcessOrigin;
  let processOrigin: RuntimeSourceProcessOrigin | undefined;
  const pinnedTemplates = new Set<RuntimeRecipeTemplateIdentity>();
  const retainTemplates = (read: () => RuntimeRecipeTemplateIdentity | undefined) => {
    let original: { value: RuntimeRecipeTemplateIdentity | undefined } | undefined;
    return () => {
      if (!original) {
        original = { value: read() };
        if (original.value) pinnedTemplates.add(original.value);
      }
      original.value?.assertCurrent();
      return original.value;
    };
  };
  const { templates, savedTemplates, captureTemplates, captureSavedTemplates } = options;
  const selectedTemplates = retainTemplates(() => templates ?? captureTemplates?.());
  const selectedSavedTemplates = retainTemplates(() => savedTemplates ?? captureSavedTemplates?.());
  const recipe = (captureOrigin = false) =>
    resolveTeamModelProbeRecipe({
      runtime: options.runtime,
      team: options.team,
      input,
      saved: entry?.baseProfile,
      ...(options.readPrivateRecipe ? { readPrivateRecipe: options.readPrivateRecipe } : {}),
      ...(processOriginReader
        ? {
            readSavedProcessOrigin: () => {
              if (entry?.readProcessOrigin !== processOriginReader)
                throw new TeamLaunchError('hold', 'probe-selection');
              return processOriginReader();
            },
          }
        : {}),
      ...(options.sources ? { sources: options.sources } : {}),
      sourceReference: options.sourceReference,
      sourceProjectPath: options.sourceProjectPath,
      get templates() {
        return selectedTemplates();
      },
      get savedTemplates() {
        return selectedSavedTemplates();
      },
      ...(captureOrigin
        ? {
            onProcessOrigin: (value: RuntimeSourceProcessOrigin | undefined) => {
              processOrigin = value;
            },
          }
        : {}),
    });
  const selected = recipe();
  const source = structuredClone({ entry: entry?.profile, recipe: selected });
  const profile = applyTeamModelProbeSelection(selected, input);
  const productRosterRevision =
    input.draft && profile.provider === 'opencode'
      ? options.team.connection.readRoster().revision
      : undefined;
  const authority = () => ({
    operator: options.team.owner.withLaunchAuthority(
      options.principalId,
      options.action === 'start' ? 'control' : 'read',
      (revision) => revision
    ),
    member:
      options.action === 'cancel' || input.draft
        ? null
        : options.team.owner.withLaunchAuthority(
            entry!.profile.principalId,
            'read',
            (revision) => revision
          ),
  });
  const admittedAuthority = authority();
  let participants = 1;
  const checkSelection = () => {
    (options.assertOriginal ?? options.assertCurrent)();
    const current = launch.readModelProbeSelection(options.action === 'start' ? 'control' : 'read');
    participants = current.memberIds.length;
    if (options.action === 'cancel') return;
    if (
      !input.draft &&
      !entry!.team.owner.authorizeRuntimeAccess(
        entry!.profile.principalId,
        entry!.binding,
        'control'
      )
    )
      throw new TeamLaunchError('forbidden', 'probe-member');
    for (const templates of pinnedTemplates) templates.assertCurrent();
    options.launcherSource?.assertCurrent();
    if (
      current.launchId !== input.launchId ||
      current.rosterRevision !== input.rosterRevision ||
      (productRosterRevision !== undefined &&
        options.team.connection.readRoster().revision !== productRosterRevision) ||
      (!input.draft && !current.memberIds.includes(input.memberId)) ||
      (entry && !managementValuesEqual(readMemberProfilePairs(entry), pairs)) ||
      entry?.readProcessOrigin !== processOriginReader ||
      !managementValuesEqual({ entry: entry?.profile, recipe: recipe() }, source) ||
      !managementValuesEqual(authority(), admittedAuthority)
    )
      throw new TeamLaunchError('conflict', 'probe-selection');
  };
  let lost = false;
  const assertSelection = () => {
    if (lost) throw new TeamLaunchError('conflict', 'probe-selection');
    try {
      withCheckBracket(checkSelection); // One check bracket for the whole selection check.
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  assertSelection();
  return {
    baseProfile: profile.provider === 'claude' ? selected : profile,
    originalProfile: entry ? structuredClone(entry.profile) : undefined,
    authority: admittedAuthority,
    launcherSource: options.launcherSource,
    ...(processOrigin ? { processOrigin } : {}),
    ...(productRosterRevision === undefined ? {} : { productRosterRevision }),
    launchEvidenceParticipants: participants,
    provenance: {
      teamBindingDigest: runtimeDigest(options.team.definition.binding),
      selectionDigest: runtimeDigest(input),
      sourceRevision: input.launchId,
      rosterRevision: input.rosterRevision,
      destinationKeys: [
        runtimeDigest(
          input.draft?.target ?? { launchId: input.launchId, memberId: input.memberId }
        ),
      ],
    },
    readinessCapture:
      !input.draft && profile.provider === 'opencode'
        ? launch.readModelReadinessAdmission()
        : undefined,
    assertReadinessCapture: () => launch.assertModelReadinessCapture(input.memberId),
    context: teamModelProbeContext(options.team.definition.binding.teamId, input),
    model: profile.model,
    ...probeOptions(profile),
    isCurrent: () => {
      try {
        assertSelection();
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** Read-only legacy locator. It can reach an exact retained receipt, never prepare a new target. */
export function captureLegacyTeamModelProbeIdentity(
  options: Omit<Parameters<typeof captureTeamModelProbeRaw>[0], 'action'>
) {
  const { baseProfile: base } = captureTeamModelProbeRaw({ ...options, action: 'cancel' });
  const mechanism = teamModelProbeMechanism(base);
  const prefix =
    base.provider === 'opencode' &&
    base.nativeGeneration !== 'v2' &&
    base.model.startsWith(base.nativeOptions.providerId + '/')
      ? V1_NATIVE_MODEL_PROBE_PREFIX
      : 'team-probe-';
  const key =
    prefix +
    runtimeDigest(
      mechanism.timeoutMs > 30000
        ? { profile: base, startupPolicy: 'opencode-v2-probe-budget-v1' }
        : base
    );
  return { profileId: key, configRevision: key };
}

/** New protected identities are prepared after the complete synchronous authority observation. */
export async function captureTeamModelProbe(
  options: Parameters<typeof captureTeamModelProbeRaw>[0] & {
    captureFingerprintIdentity(): CapturedHostFingerprintIdentity;
    assertPreparationCurrent?: (() => void) | undefined;
  }
) {
  const { baseProfile, originalProfile, authority, ...captured } =
    captureTeamModelProbeRaw(options);
  const assertSelection = () => {
    if (!captured.isCurrent()) throw new TeamLaunchError('conflict', 'probe-selection');
  };
  const identity = options.captureFingerprintIdentity();
  const preparing = () => {
    options.assertCurrent();
    options.assertPreparationCurrent?.();
    assertSelection();
  };
  const preparedProfile = await prepareTeamModelProbeProfile(
    baseProfile,
    identity,
    assertSelection,
    preparing
  );
  const profile = preparedProfile.profile;
  let context = captured.context,
    contextProof: PreparedTeamModelIdentity | undefined;
  if (!options.input.draft) {
    if (!originalProfile) throw new TeamLaunchError('invalid', 'probe-member');
    const proof = await PreparedTeamModelIdentity.prepare({
      purpose: 'team-model-context-v2',
      profiles: [originalProfile],
      context: { input: options.input, authority },
      identity,
      assertCurrent: assertSelection,
      assertPreparationCurrent: preparing,
    });
    contextProof = proof;
    context = proof.fingerprint;
    proof.assertCurrent();
  }
  assertSelection();
  options.assertPreparationCurrent?.();
  return {
    ...captured,
    profile,
    context,
    isCurrent: () => {
      try {
        preparedProfile.proof.assertCurrent();
        contextProof?.assertCurrent();
        return captured.isCurrent();
      } catch {
        return false;
      }
    },
  };
}

/** The cleanup locator's markerless-original reader. The locator resolves no private recipe. */
export function teamModelProbeLegacyIdentity(
  owner: TeamProbeManagement['probes'],
  commandId: string,
  cleanup: Awaited<ReturnType<RuntimeTeamCoordinator['captureLaunchModelProbe']>>
) {
  const legacy =
    'legacyIdentity' in cleanup && typeof cleanup.legacyIdentity === 'function'
      ? cleanup.legacyIdentity
      : undefined;
  return legacy
    ? () => {
        const identity = legacy();
        const value = owner.read({ commandId, ...identity });
        if (!value?.context) throw new TeamLaunchError('conflict', 'probe-selection');
        return { ...identity, context: value.context };
      }
    : undefined;
}

/** Uses the existing model-probe journal/fence; this is not another lifecycle owner. */
export async function executeTeamModelProbe(options: {
  runtime: Pick<RuntimeTeamCoordinator, 'captureLaunchModelProbe'>;
  management: TeamProbeManagement;
  teamId: string;
  action: 'start' | 'read' | 'cancel';
  commandId: string;
  payload: unknown;
  readiness?: {
    preparation: LocalModelReadinessPreparation;
    owner: unknown;
    handleId: string;
    scope: unknown;
  };
}) {
  const admittedAt = Date.now();
  const input = teamModelProbeSelectionSchema.parse(options.payload);
  const owner = options.management.probes;
  // This descriptor does not resolve private recipes or read the fingerprint header.
  const cleanup = await options.runtime.captureLaunchModelProbe(options.teamId, input, 'cancel');
  if (cleanup.profile !== null) throw new TeamLaunchError('invalid', 'probe-cleanup');
  const legacyIdentity = teamModelProbeLegacyIdentity(owner, options.commandId, cleanup);
  const project = (
    value: ProviderModelProbeSnapshot | Readonly<StoredModelProbe>,
    historical = false
  ) => {
    if (
      historical &&
      ((!input.draft &&
        input.model !== '__provider_default__' &&
        value.modelId !== input.model &&
        input.model !== value.providerId + '/' + value.modelId) ||
        (input.effort !== undefined && value.effort !== input.effort) ||
        (input.context !== undefined && value.modelContext !== input.context))
    )
      throw new TeamLaunchError('conflict', 'probe-selection');
    // Keep the existing saved/draft cleanup projection; a captured member retains its original status.
    if (options.action === 'cancel' && (input.draft || input.launchId.startsWith('saved-model-')))
      return {
        ...input,
        commandId: options.commandId,
        phase: value.phase,
        ok: false,
        expiresAt: value.expiresAt,
      };
    return {
      commandId: options.commandId,
      launchId: input.launchId,
      rosterRevision: input.rosterRevision,
      memberId: input.memberId,
      model: input.model,
      ...(input.draft === undefined ? {} : { draft: input.draft }),
      ...(value.effort === undefined ? {} : { effort: value.effort }),
      ...(value.modelContext === undefined ? {} : { context: value.modelContext }),
      phase: value.phase,
      ok: value.ok && Date.now() < value.expiresAt,
      expiresAt: value.expiresAt,
    };
  };
  if (options.action === 'cancel')
    return project(
      await owner.cancelContextual(options.commandId, cleanup.context, legacyIdentity),
      true
    );
  if (
    !('assertOperationAuthority' in cleanup) ||
    typeof cleanup.assertOperationAuthority !== 'function'
  )
    throw new TeamLaunchError('invalid', 'probe-authority');
  cleanup.assertOperationAuthority(options.action === 'start' ? 'control' : 'read');
  const original = owner.readPreparationContextual(
    options.commandId,
    cleanup.context,
    legacyIdentity
  );
  // Historical display/replay is never a fresh target or readiness qualification.
  if (original && original.selectionFingerprintKdf === undefined) {
    const displayed = owner.read({
      commandId: original.commandId,
      profileId: original.profileId,
      configRevision: original.configRevision,
    });
    if (
      !displayed ||
      displayed.context !== original.context ||
      !managementValuesEqual(
        original,
        owner.readPreparationContextual(options.commandId, cleanup.context, legacyIdentity)
      )
    )
      throw new TeamLaunchError('conflict', 'probe-selection');
    return project(displayed, true);
  }
  const readiness = options.readiness && {
    ...options.readiness,
    preparation: localModelReadinessPreparationSchema.parse(options.readiness.preparation),
    scope: structuredClone(options.readiness.scope),
  };
  const operation = options.action;
  const execute = async (
    originalCurrent: () => boolean,
    bindContext: (resolved: string) => void
  ) => {
    let cutoff =
      operation === 'start'
        ? (original?.localModelReadinessPreparation?.expiresAt ??
          (readiness ? admittedAt + readiness.preparation.remainingMs : Infinity))
        : Infinity;
    if (operation === 'start' && original?.readinessScope)
      cutoff = Math.min(cutoff, original.readinessScope.cutoff);
    const assertOperation = () => {
      if (!originalCurrent() || Date.now() >= cutoff)
        throw new TeamLaunchError('hold', 'probe-preparation-original');
    };
    assertOperation();
    const captured = await options.runtime.captureLaunchModelProbe(
      options.teamId,
      input,
      operation,
      assertOperation
    );
    assertOperation();
    if (captured.profile === null) throw new TeamLaunchError('invalid', 'probe-selection');
    bindContext(captured.context);
    const identity = {
      commandId: options.commandId,
      profileId: captured.profile.profileId,
      configRevision: captured.profile.configRevision,
    };
    if (operation === 'read') {
      await options.management.prepareProfileTarget(captured.profile, assertOperation);
      assertOperation();
      let value = owner.readActiveCurrent(identity);
      if (value === undefined) {
        // The receipt keeps its preparation context separately from the resolved private context.
        const saved = owner.readPreparationContextual(options.commandId, cleanup.context, legacyIdentity);
        const originalRead = () => {
          assertOperation();
          if (!managementValuesEqual(saved, owner.readPreparationContextual(options.commandId, cleanup.context, legacyIdentity)))
            throw new TeamLaunchError('hold', 'probe-readiness-original');
        };
        const originProof = saved?.localModelReadinessOrigin
          ? await PreparedOpenCodeReadinessOrigin.prepare(saved.localModelReadinessOrigin, captured.profile,
              saved.providerId, () => { originalRead(); return true; }, originalRead)
          : undefined;
        originalRead();
        const observed = owner.readCurrent(identity, originProof);
        if (observed === null) return null;
        value = observed;
      }
      if (
        value.modelId !== captured.model ||
        value.effort !== captured.effort ||
        value.modelContext !== captured.modelContext ||
        value.context !== captured.context ||
        !captured.isCurrent()
      )
        throw new TeamLaunchError('conflict', 'probe-selection');
      return project(value);
    }
    const retained =
      captured.profile.provider === 'opencode' && owner.read(identity)
        ? owner.readRetainedProbe(options.commandId, captured.context)
        : undefined;
    const prepared = readiness
      ? captureReadinessPreparation(readiness.preparation, {
          kind: 'team',
          owner: readiness.owner,
          contextId: readiness.preparation.origin.contextId,
          commandId: options.commandId,
          selection: { handleId: readiness.handleId, scope: readiness.scope, payload: input },
          workspaces: [captured.profile.cwd],
          anchorCommandId: options.commandId,
          targets: [{ workspace: captured.profile.cwd, providerId: captured.providerId }],
          original: owner.readPreparation(options.commandId),
          admittedAt,
        })
      : undefined;
    if (prepared && captured.profile.provider !== 'opencode')
      throw new TeamLaunchError('invalid', 'probe-origin');
    const capture = captured.readinessCapture;
    const parent =
      capture &&
      options.commandId ===
        actualCaptureReadinessCommandId(capture.preparationId, capture.commandId, input.memberId)
        ? capture
        : undefined;
    if (parent) {
      const target = parent.targets.find((row) => row.memberId === input.memberId);
      if (
        !prepared ||
        parent.phase !== 'captured' ||
        !target ||
        target.retired ||
        target.originalWorkspace === captured.profile.cwd ||
        options.commandId !==
          actualCaptureReadinessCommandId(parent.preparationId, parent.commandId, input.memberId) ||
        Date.now() >= parent.cutoff
      )
        throw new TeamLaunchError('hold', 'probe-capture-continuation');
      if (!captured.assertReadinessCapture)
        throw new TeamLaunchError('hold', 'probe-capture-continuation');
      captured.assertReadinessCapture();
      prepared.anchor.expiresAt = Math.min(prepared.anchor.expiresAt, parent.cutoff);
    }
    if (prepared) cutoff = Math.min(cutoff, prepared.anchor.expiresAt);
    if (parent) cutoff = Math.min(cutoff, parent.cutoff);
    const origin = prepared
      ? originalReadinessSubset(prepared.origin, captured.profile.cwd, captured.providerId)
      : undefined;
    const probe = {
      ...identity,
      providerId: captured.providerId,
      modelId: captured.model,
      ...(captured.effort === undefined ? {} : { effort: captured.effort }),
      ...(captured.modelContext === undefined ? {} : { modelContext: captured.modelContext }),
      context: captured.context,
    };
    const bundle = await options.management.prepareTeamProbeAdmission(
      captured.profile,
      probe,
      assertOperation,
      captured.processOrigin,
      origin ? nativeLocalReadinessPurpose : undefined,
      origin,
      captured.launcherSource,
      Number.isFinite(cutoff) ? cutoff : undefined
    );
    assertOperation();
    const legacyActionDigest = teamModelProbeActionDigest(options.commandId, captured.context);
    const productRosterRevision =
      'productRosterRevision' in captured ? captured.productRosterRevision : undefined;
    const scopeCutoff =
      retained?.readinessScope?.cutoff ??
      Math.min(
        prepared?.anchor.expiresAt ?? admittedAt + (captured.profile.modelProbeTimeoutMs ?? 90000),
        parent?.cutoff ?? Infinity
      );
    // A Launch dialog check stays evidence for its whole serialized preflight. A retained original keeps
    // exactly what it was admitted with; a Launch continuation stays inside its capture cutoff.
    const participants =
      'launchEvidenceParticipants' in captured ? captured.launchEvidenceParticipants : undefined;
    const evidenceCutoff = retained?.readinessScope
      ? retained.readinessScope.evidenceCutoff
      : parent || participants === undefined
        ? undefined
        : Math.max(scopeCutoff, admittedAt + launchEvidenceWindowMs(participants));
    const privateScope =
      captured.profile.provider === 'opencode' && (!retained || retained.readinessScope)
        ? {
            schemaVersion: 1 as const,
            kind: 'team' as const,
            ...captured.provenance,
            actionDigest:
              retained?.readinessScope?.actionDigest === legacyActionDigest
                ? legacyActionDigest
                : teamModelProbeActionDigest(
                    options.commandId,
                    captured.context,
                    productRosterRevision
                  ),
            mechanismDigest: options.management.readinessMechanismDigest(
              identity.profileId,
              identity.configRevision
            ),
            workspace: captured.profile.cwd,
            cutoff: scopeCutoff,
            ...(evidenceCutoff === undefined ? {} : { evidenceCutoff }),
            ...(bundle.account?.hasAccount() ? { accountDigest: bundle.account.digest } : {}),
          }
        : undefined;
    const value = owner.startPrepared(
      probe,
      () => {
        if (parent) captured.assertReadinessCapture!();
        return originalCurrent() && captured.isCurrent();
      },
      prepared && origin ? { anchor: prepared.anchor, origin } : undefined,
      privateScope,
      bundle.prepare
    );
    if (
      value.modelId !== captured.model ||
      value.effort !== captured.effort ||
      value.modelContext !== captured.modelContext ||
      value.context !== captured.context ||
      !captured.isCurrent()
    )
      throw new TeamLaunchError('conflict', 'probe-selection');
    return project(value);
  };
  if (operation === 'read') {
    // A lookup follows only the captured owner's exact acknowledged original.
    return execute(
      owner.captureReadCurrent(original, () =>
        owner.readPreparationContextual(options.commandId, cleanup.context, legacyIdentity)
      ),
      (context) => {
        if (original && original.context !== context)
          throw new TeamLaunchError('conflict', 'probe-selection');
      }
    );
  }
  return owner.prepareContextual(
    options.commandId,
    cleanup.context,
    {
      operation: 'team-model-probe-start',
      teamId: options.teamId,
      payload: input,
      ...(readiness
        ? {
            readiness: {
              origin: readiness.preparation.origin,
              handleId: readiness.handleId,
              scope: readiness.scope,
            },
          }
        : {}),
    },
    execute,
    readiness?.owner
  );
}
