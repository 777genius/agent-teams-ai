import { runtimeDigest } from '../runtime/identity.js';
import { localModelReadinessCaptureSchema } from '../team-launch/launchReadiness.js';
import type { LocalModelReadinessCapture } from '../team-launch/launchReadiness.js';
import type { CreationModelReadinessTransfer } from './prepareTeamModelReadiness.js';
import { digest, effectId } from '../team/identity.js';
import { teamRosterRevision } from '../team/rosterSchema.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { captureReadinessPreparation, originalReadinessSubset } from '../adapters/providers/OpenCodeReadinessOrigin.js';
import type { LocalModelReadinessPreparation, StoredModelProbe } from '../management/commandRecords.js';
import { ManagementCommandError, localModelReadinessPreparationSchema } from '../management/commandRecords.js';
import { managementValuesEqual } from '../management/identity.js';
import { nativeLocalReadinessPurpose } from '../management/ModelProbeOwner.js';
import { captureCreateTeamDraft, captureLegacyCreateTeamProbeIdentity, captureRetainedCreateTeamDraft } from './captureCreateTeamDraft.js';
import type { CapturedCreateTeamDraft } from './captureCreateTeamDraft.js';
import type { PreparedRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import type { TeamProbeManagement } from './captureTeamProbePreparation.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { RuntimeRecipeSources } from './runtimeSourceContracts.js';
import type { HostedTeam } from './MemberEntry.js';
import type { TeamRegistry } from '../team-registry/TeamRegistry.js';
import type { RuntimeTeamCoordinator } from './RuntimeTeamCoordinator.js';
import type { HostTeamProjectContexts } from '../team-project-context/HostTeamProjectContexts.js';
import type { TeamRegistryReceipt } from '../team-registry/contracts.js';
import { captureCreatedProjectReadinessTransfer } from '../team-project-context/projectReadinessTransfer.js';
import type {
  CreateTeamLaunchCaptureResult,
  CreateTeamLaunchPreparationSnapshot,
  CreateTeamLaunchSubmitResult,
} from '../team-registry/createLaunchContracts.js';
import type { ProviderModelProbeSnapshot } from '../management/contracts.js';
import {
  createTeamLaunchCaptureResultSchema,
  createTeamLaunchPreparationInputSchema,
  createTeamLaunchSubmitResultSchema,
} from '../team-registry/createLaunchContracts.js';

/** Coordinates existing owners. Probe, registry, roster and launch retain their original journals. */
export class CreateTeamLaunchCoordinator {
  private readonly submitting = new Set<string>();

  constructor(
    private readonly options: {
      profile: TeamHostProfile;
      sources?: RuntimeRecipeSources;
      captureTemplates?(): PreparedRuntimeRecipeTemplates | undefined;
      initializeSources?(): Promise<void>;
      registry: Pick<TeamRegistry, 'create' | 'lookup'> & Partial<Pick<TeamRegistry, 'list'>>;
      projects?: HostTeamProjectContexts;
      runtime: Pick<RuntimeTeamCoordinator, 'executeLaunch' | 'readLaunchAdmission'> &
        Partial<Pick<RuntimeTeamCoordinator, 'readLaunchSourceSelections'>>;
      management: TeamProbeManagement;
      team(teamId: string): HostedTeam | undefined;
      assertCurrent(): void;
    }
  ) {}

  private input(raw: unknown) {
    this.options.assertCurrent();
    const input = createTeamLaunchPreparationInputSchema.parse(raw);
    if (!this.options.profile.creation?.contextIds.includes(input.draft.contextId))
      throw new TeamLaunchError('forbidden', 'creation-context');
    return input;
  }

  private original(input: ReturnType<typeof createTeamLaunchPreparationInputSchema.parse>, memberName: string) {
    try {
      return this.options.management.probes.readPreparationContextual(
        this.probeCommand(input.preparationId, memberName), this.probeContext(input, memberName),
        (original, readOriginal) => captureLegacyCreateTeamProbeIdentity(
          this.options.profile, input, memberName, this.options.assertCurrent, original, readOriginal)
      );
    } catch (error) {
      if (error instanceof ManagementCommandError && error.code === 'conflict')
        throw new TeamLaunchError('conflict', 'creation-probe-selection');
      throw error;
    }
  }

  async prepare(
    action: 'start' | 'read' | 'cancel',
    raw: unknown,
    origin?: LocalModelReadinessPreparation
  ): Promise<CreateTeamLaunchPreparationSnapshot> {
    if (action === 'cancel') return this.cancelPreparation(raw);
    return (await this.prepareModels(action, raw, origin, undefined, action === 'read')).snapshot;
  }

  private async prepareModels(
    action: 'start' | 'read', raw: unknown, origin?: LocalModelReadinessPreparation,
    assertSubmissionCurrent: () => void = () => {}, followAcknowledgedRead = false
  ): Promise<{ snapshot: CreateTeamLaunchPreparationSnapshot; captured: CapturedCreateTeamDraft;
    contexts: ReadonlyMap<string, string>; assertOriginal(): void }> {
    const admittedAt = Date.now(), input = this.input(raw), owner = this.options.management.probes;
    const actor = structuredClone({ owner: this.options.profile.owner, principalId: this.options.profile.principalId });
    const readiness = action === 'start' && origin ? localModelReadinessPreparationSchema.parse(origin) : undefined;
    const anchorCommandId = this.probeCommand(input.preparationId, 'team-lead');
    const anchorContext = this.probeContext(input, 'team-lead');
    const originalAnchor = this.original(input, 'team-lead');
    // Only an observational read may follow the same captured live writer's acknowledged row.
    // Submission still requires the exact complete receipt set captured before registry effects.
    const captureOriginalCurrent = (original: Readonly<StoredModelProbe> | null, read: () => Readonly<StoredModelProbe> | null) =>
      followAcknowledgedRead && original?.selectionFingerprintKdf !== undefined
        ? owner.captureReadCurrent(original, read)
        : () => managementValuesEqual(original, read());
    const anchorCurrent = captureOriginalCurrent(originalAnchor, () => this.original(input, 'team-lead'));
    const checkInput = () => {
      this.options.assertCurrent();
      if (!this.options.profile.creation?.contextIds.includes(input.draft.contextId) ||
          !managementValuesEqual(input, createTeamLaunchPreparationInputSchema.parse(raw)) ||
          !managementValuesEqual(actor, { owner: this.options.profile.owner, principalId: this.options.profile.principalId }) ||
          readiness && !managementValuesEqual(readiness.origin, origin?.origin))
        throw new TeamLaunchError('conflict', 'creation-source-changed');
    };
    const execute = async (ownedCurrent: () => boolean, bindAnchor: (context: string) => void) => {
      let cutoff = readiness
        ? originalAnchor?.localModelReadinessPreparation?.expiresAt ?? admittedAt + readiness.remainingMs
        : Infinity;
      const assertPreparation = () => {
        checkInput();
        assertSubmissionCurrent();
        if (!ownedCurrent() || Date.now() >= cutoff)
          throw new TeamLaunchError('hold', 'creation-readiness-expired');
      };
      const anchorUnchanged = () => {
        assertPreparation();
        if (!anchorCurrent())
          throw new TeamLaunchError('conflict', 'creation-original-changed');
      };
      assertPreparation();
      bindAnchor(originalAnchor?.context ?? anchorContext);
      let legacy: CapturedCreateTeamDraft | undefined;
      if (originalAnchor && originalAnchor.selectionFingerprintKdf === undefined)
        legacy = captureRetainedCreateTeamDraft(
          this.options.profile, input, originalAnchor, checkInput, anchorUnchanged,
          () => owner.readPreparationContextual(anchorCommandId,
            originalAnchor.preparationContext ?? originalAnchor.context ?? anchorContext), true, this.options.sources
        );
      // Historical rows remain qualified with their original recipes. Only an absent group needs a fresh proof.
      let needsProtected = !legacy;
      if (legacy) {
        const seen = new Set<string>();
        let precedingReady = true;
        for (const row of legacy.selections) {
          if (seen.has(row.key)) continue;
          seen.add(row.key);
          const saved = this.original(input, row.memberName);
          if (saved?.selectionFingerprintKdf !== undefined || !saved && action === 'start' && precedingReady)
            needsProtected = true;
          precedingReady = precedingReady && !!saved && saved.phase === 'completed' && saved.ok &&
            !saved.readinessRetired && Date.now() < saved.expiresAt;
        }
      }
      let captured = legacy!;
      if (needsProtected) {
        assertPreparation();
        if (this.options.initializeSources) await this.options.initializeSources();
        anchorUnchanged();
        captured = await captureCreateTeamDraft(this.options.profile, input,
          this.options.management.captureFingerprintIdentity(), checkInput, true,
          this.options.sources, assertPreparation, this.options.captureTemplates);
      }
      assertPreparation();
      if (legacy) {
        legacy.assertCurrent();
        if (!managementValuesEqual(legacy.sourceSelections, captured.sourceSelections) ||
            !managementValuesEqual(legacy.selections.map(row => ({ memberName: row.memberName, recipe: row.recipe })),
              captured.selections.map(row => ({ memberName: row.memberName, recipe: row.recipe }))))
          throw new TeamLaunchError('conflict', 'creation-source-changed');
        const retainedScope = legacy.selections.map(row => this.original(input, row.memberName))
          .filter((value): value is Readonly<StoredModelProbe> =>
            !!value && value.selectionFingerprintKdf === undefined && value.readinessScope?.kind === 'create');
        if (retainedScope.some(value => value.readinessScope!.sourceRevision !== legacy!.draftDigest))
          throw new TeamLaunchError('conflict', 'creation-source-changed');
        // This is the exact already-retained locator, never a newly minted weak credential identity.
        if (retainedScope.length) captured = { ...captured, draftDigest: legacy.draftDigest };
      }
      const { draftDigest } = captured;
      const originalPreparation = owner.readPreparation(anchorCommandId);
      const prepared = readiness ? captureReadinessPreparation(readiness, {
        kind: 'create', owner: actor.owner, contextId: input.draft.contextId,
        commandId: input.preparationId, selection: input, anchorCommandId, original: originalPreparation, admittedAt,
        workspaces: captured.selections.filter(row => row.selection.profile.provider === 'opencode')
          .map(row => row.selection.profile.cwd),
        targets: captured.selections.filter(row => row.selection.profile.provider === 'opencode')
          .map(row => ({ workspace: row.selection.profile.cwd, providerId: row.selection.providerId })),
      }) : undefined;
      if (prepared) cutoff = Math.min(cutoff, prepared.anchor.expiresAt);
      assertPreparation();
      const groups = new Map<string, ProviderModelProbeSnapshot | null>();
      const contexts = new Map<string, string>();
      const originalChecks: (() => void)[] = [];
      const probes: CreateTeamLaunchPreparationSnapshot['probes'] = [];
      let advanced = false;
      for (const row of captured.selections) {
        const first = captured.selections.find(candidate => candidate.key === row.key)!;
        const commandId = this.probeCommand(input.preparationId, first.memberName);
        const expected = this.probeContext(input, first.memberName);
        let saved = groups.get(row.key);
        if (saved === undefined) {
          const original = this.original(input, first.memberName);
          const originalCurrent = captureOriginalCurrent(original, () => this.original(input, first.memberName));
          const historical = original?.selectionFingerprintKdf === undefined && original !== null;
          const selected = historical
            ? legacy?.selections.find(value => value.memberName === first.memberName)
            : first;
          if (!selected) throw new TeamLaunchError('conflict', 'creation-probe-selection');
          const { profile, providerId, model, effort, context } = selected.selection;
          const originalInput = {
            commandId, profileId: profile.profileId, configRevision: profile.configRevision,
            providerId, modelId: model, context: original?.context ?? expected,
            ...(effort === undefined ? {} : { effort }),
            ...(context === undefined ? {} : { modelContext: context }),
          };
          contexts.set(row.key, originalInput.context);
          const sourceCurrent = () => {
            try { checkInput(); captured.assertCurrent(); return true; } catch { return false; }
          };
          const assertOriginal = () => {
            assertPreparation();
            if (!sourceCurrent() || !originalCurrent())
              throw new TeamLaunchError('conflict', 'creation-original-changed');
          };
          if (original) {
            if (original.profileId !== profile.profileId || original.configRevision !== profile.configRevision ||
                original.providerId !== providerId || original.modelId !== model ||
                original.effort !== effort || original.modelContext !== context)
              throw new TeamLaunchError('conflict', 'creation-probe-selection');
            assertOriginal();
            if (historical) this.options.management.admitTeamProbeProfile(profile);
            else await this.options.management.prepareProfileTarget(profile, assertOriginal);
            assertOriginal();
            // A full original read brackets the await. The fallback cannot allocate if the row disappears.
            const replay = () => {
              assertOriginal();
              return owner.startPrepared(originalInput, () => {
                try { assertOriginal(); return true; } catch { return false; }
              }, undefined, undefined, () => { throw new TeamLaunchError('hold', 'creation-original-missing'); });
            };
            saved = replay();
            originalChecks.push(() => { replay(); });
          } else saved = null;
          if (action === 'start' && !advanced && !saved && probes.every(probe => probe.ok)) {
            if (!needsProtected) throw new TeamLaunchError('hold', 'creation-protected-profile');
            if (originalPreparation.anchor && !prepared)
              throw new TeamLaunchError('hold', 'creation-origin-required');
            const nativeOrigin = prepared && profile.provider === 'opencode'
              ? originalReadinessSubset(prepared.origin, profile.cwd, providerId) : undefined;
            const admit = async (groupCurrent: () => boolean, bindContext: (context: string) => void) => {
              const assertGroup = () => {
                assertOriginal();
                if (!groupCurrent()) throw new TeamLaunchError('hold', 'creation-original-changed');
              };
              assertGroup();
              bindContext(expected);
              const bundle = await this.options.management.prepareTeamProbeAdmission(
                profile, originalInput, assertGroup, first.processOrigin,
                nativeOrigin ? nativeLocalReadinessPurpose : undefined, nativeOrigin
              );
              assertGroup();
              const scope = profile.provider === 'opencode' ? {
                schemaVersion: 1 as const, kind: 'create' as const,
                actionDigest: runtimeDigest({ preparationId: input.preparationId, draftDigest }),
                selectionDigest: runtimeDigest(input), sourceRevision: draftDigest,
                rosterRevision: runtimeDigest(input.draft),
                mechanismDigest: this.options.management.readinessMechanismDigest(profile.profileId, profile.configRevision),
                workspace: profile.cwd,
                cutoff: prepared?.anchor.expiresAt ?? admittedAt + (profile.modelProbeTimeoutMs ?? 90000),
                destinationKeys: captured.selections.filter(candidate => candidate.key === row.key)
                  .map(candidate => runtimeDigest(candidate.memberName)),
                ...(bundle.account?.hasAccount() ? { accountDigest: bundle.account.digest } : {}),
              } : undefined;
              // The native lifetime retains its own claimed group, not the outer preparation-only anchor.
              return owner.startPrepared(originalInput, () => groupCurrent() && sourceCurrent(),
                prepared ? { anchor: prepared.anchor, ...(nativeOrigin ? { origin: nativeOrigin } : {}) } : undefined,
                scope, bundle.prepare);
            };
            saved = commandId === anchorCommandId
              ? await admit(ownedCurrent, bindAnchor)
              : await owner.prepareContextual(commandId, expected, {
                  operation: 'create-model-group', input, profile, processOrigin: first.processOrigin,
                  ...(readiness ? { origin: readiness.origin } : {}),
                }, admit, this.options.profile.owner);
            advanced = true;
          }
          groups.set(row.key, saved);
        }
        const { model, effort, context } = row.selection;
        probes.push({ memberName: row.memberName, commandId, model,
          ...(effort === undefined ? {} : { effort }), ...(context === undefined ? {} : { context }),
          phase: saved?.phase ?? 'not-started',
          ok: !!saved?.ok && saved.phase === 'completed' && Date.now() < saved.expiresAt,
          expiresAt: saved?.expiresAt ?? 0 });
      }
      assertPreparation();
      captured.assertCurrent();
      return { snapshot: { preparationId: input.preparationId, draftDigest,
        ready: probes.every(probe => probe.ok), probes }, captured, contexts,
        assertOriginal() { assertPreparation(); captured.assertCurrent(); for (const check of originalChecks) check(); } };
    };
    if (action === 'read') return execute(() => {
      try {
        return anchorCurrent();
      } catch { return false; }
    }, context => {
      if (originalAnchor && originalAnchor.context !== context)
        throw new TeamLaunchError('conflict', 'creation-probe-selection');
    });
    return owner.prepareContextual(anchorCommandId, anchorContext, {
      operation: 'create-model-preparation', input, actor,
      templates: structuredClone(this.options.profile.runtime?.providerTemplates ?? []),
      ...(readiness ? { origin: readiness.origin } : {}),
    }, execute, this.options.profile.owner);
  }

  private probeCommand(preparationId: string, memberName: string): string {
    return effectId(
      'creation-probe',
      digest(this.options.profile.owner),
      preparationId,
      memberName
    );
  }

  /** Cleanup authority follows original product intent; selection remains bound by the probe fingerprint/target. */
  private probeContext(
    input: ReturnType<typeof createTeamLaunchPreparationInputSchema.parse>,
    memberName: string
  ): string {
    return digest({
      owner: this.options.profile.owner,
      principalId: this.options.profile.principalId,
      preparationId: input.preparationId,
      draft: input.draft,
      memberName,
    });
  }

  private async cancelPreparation(raw: unknown): Promise<CreateTeamLaunchPreparationSnapshot> {
    const input = this.input(raw);
    const actor = structuredClone({ owner: this.options.profile.owner, principalId: this.options.profile.principalId });
    const current = () => {
      this.options.assertCurrent();
      if (!this.options.profile.creation?.contextIds.includes(input.draft.contextId) ||
          !managementValuesEqual(input, createTeamLaunchPreparationInputSchema.parse(raw)) ||
          !managementValuesEqual(actor, { owner: this.options.profile.owner, principalId: this.options.profile.principalId }))
        throw new TeamLaunchError('conflict', 'creation-source-changed');
    };
    const probes: CreateTeamLaunchPreparationSnapshot['probes'] = [];
    const members = [{ name: 'team-lead', model: input.draft.savedSettings.model },
      ...input.draft.members.map(member => ({ name: member.name, model: member.memberSettings.model }))];
    let retainedDigest: string | undefined;
    for (const member of members) {
      current();
      const commandId = this.probeCommand(input.preparationId, member.name);
      const context = this.probeContext(input, member.name);
      // With no durable row this read still refuses a foreign pending context.
      const original = this.original(input, member.name);
      retainedDigest ??= original?.readinessScope?.sourceRevision;
      let saved: ProviderModelProbeSnapshot | null;
      try {
        saved = await this.options.management.probes.cancelContextual(commandId, context,
          (savedOriginal, readOriginal) => captureLegacyCreateTeamProbeIdentity(
            this.options.profile, input, member.name, current, savedOriginal, readOriginal));
      } catch (error) {
        current();
        if (original || !(error instanceof ManagementCommandError) || error.code !== 'conflict' ||
            this.original(input, member.name) !== null) throw error;
        saved = null; // Same-context pending was retired; absence is still the existing not-started state.
      }
      current();
      probes.push({ memberName: member.name, commandId,
        model: saved?.modelId ?? member.model ?? '__provider_default__',
        ...(saved?.effort === undefined ? {} : { effort: saved.effort }),
        ...(saved?.modelContext === undefined ? {} : { context: saved.modelContext }),
        phase: saved?.phase ?? 'not-started', ok: false, expiresAt: saved?.expiresAt ?? 0 });
    }
    current();
    return { preparationId: input.preparationId,
      draftDigest: retainedDigest ?? this.probeContext(input, 'team-lead'),
      ready: false, probes };
  }

  /** Read-only original admission, before considering renewal or a finite proof's expiry. */
  lookup(commandId: string, raw: unknown): CreateTeamLaunchSubmitResult | null {
    return this.readOriginal(commandId, raw);
  }

  private execution(commandId: string, creation: TeamRegistryReceipt, input: ReturnType<typeof createTeamLaunchPreparationInputSchema.parse>, capture = true) {
    const logical = this.options.team(creation.record.teamId), ids = this.children(commandId);
    if (!logical) throw new TeamLaunchError('hold', 'creation-team-unavailable');
    if (input.draft.savedSettings.projectContextMode !== 'per_project')
      return { team: logical, record: creation.record, rosterCommandId: ids.roster };
    const projects = this.options.projects;
    if (!projects || !this.options.registry.list) throw new TeamLaunchError('hold', 'creation-project-unavailable');
    const target = { team: logical, handleId: creation.record.binding.handleId };
    const view = projects.read(target, { projectPath: input.draft.savedSettings.cwd }).view;
    if (view.mode !== 'per_project' || view.state !== 'ready') throw new TeamLaunchError('hold', 'creation-project-pending');
    const record = this.options.registry.list(input.draft.contextId).teams.find(row => row.binding.handleId === view.executionHandleId);
    const team = record && this.options.team(record.teamId);
    if (!record || !team || record.projectContext?.logicalHandleId !== target.handleId ||
        record.projectContext.logicalTeamId !== creation.record.teamId || record.projectContext.projectPath !== view.projectPath ||
        record.projectContext.workContextId !== view.workContextId) throw new TeamLaunchError('hold', 'creation-project-changed');
    if (!capture) return { team, record, rosterCommandId: ids.roster };
    const proof = projects.readLaunchSource({ team, handleId: record.binding.handleId },
      { logicalHandleId: target.handleId, commandId: ids.project });
    return { team, record, rosterCommandId: proof.roster.commandId, proof };
  }

  private launch<T>(execution: ReturnType<CreateTeamLaunchCoordinator['execution']>, action: () => Promise<T>): Promise<T> {
    if (execution.record.projectContext) {
      if (!this.options.projects) throw new TeamLaunchError('hold', 'creation-project-unavailable');
      return this.options.projects.withLaunch({ team: execution.team, handleId: execution.record.binding.handleId }, action);
    }
    return action();
  }

  private readOriginal(commandId: string, raw: unknown, continueCapture = false): CreateTeamLaunchSubmitResult | null {
    this.options.assertCurrent();
    const input = createTeamLaunchPreparationInputSchema.parse(raw);
    if (!this.options.profile.creation?.contextIds.includes(input.draft.contextId))
      throw new TeamLaunchError('forbidden', 'creation-context');
    if (this.submitting.has(commandId)) throw new TeamLaunchError('hold', 'creation-pending');
    const creation = this.options.registry.lookup(commandId, input.draft.contextId, input.draft);
    if (!creation) return null;
    if (creation.phase !== 'published') throw new TeamLaunchError('hold', 'creation-pending');
    const execution = this.execution(commandId, creation, input, false), team = execution.team;
    const ids = this.children(commandId);
    const registered = team.owner
      .runtimeCaptures(this.options.profile.principalId)
      .find((row) => row.commandId === ids.capture);
    if (!registered) {
      if (continueCapture) return null;
      throw new TeamLaunchError('hold', 'creation-capture-pending');
    }
    const result = this.options.runtime.readLaunchAdmission(
      execution.record.teamId,
      registered.launchId,
      ids.start
    );
    return { creation, ...(execution.record.projectContext ? { execution: execution.record } : {}), ...result };
  }

  /** Original first submission only; actual cwd is returned before a changed-cwd Main capture. */
  async capture(commandId: string, raw: unknown, remainingMs: number): Promise<CreateTeamLaunchCaptureResult> {
    if (!Number.isSafeInteger(remainingMs) || remainingMs < 1 || remainingMs > 100000)
      throw new TeamLaunchError('invalid', 'creation-readiness-budget');
    const cutoff = Date.now() + remainingMs;
    const prior = this.readOriginal(commandId, raw, true), ids = this.children(commandId);
    if (prior) {
      // Repeated capture revokes the warm continuation; lookup alone remains read-only.
      const execution = this.execution(commandId, prior.creation, createTeamLaunchPreparationInputSchema.parse(raw));
      await this.launch(execution, () => this.options.runtime.executeLaunch(execution.record.teamId, 'capture', ids.capture,
        { rosterCommandId: execution.rosterCommandId }));
      return createTeamLaunchCaptureResultSchema.parse(prior);
    }
    const input = createTeamLaunchPreparationInputSchema.parse(raw);
    if (this.options.registry.lookup(commandId, input.draft.contextId, input.draft))
      throw new TeamLaunchError('hold', 'creation-capture-pending');
    this.submitting.add(commandId);
    try { return createTeamLaunchCaptureResultSchema.parse(await this.submitNew(commandId, raw, cutoff)); }
    finally { this.submitting.delete(commandId); }
  }

  async submit(commandId: string, raw: unknown, captured?: LocalModelReadinessCapture): Promise<CreateTeamLaunchSubmitResult> {
    if (captured) localModelReadinessCaptureSchema.parse(captured);
    const prior = this.readOriginal(commandId, raw, true);
    const ids = this.children(commandId);
    if (captured && (!prior || prior.launch.launchId !== captured.launchId ||
        prior.launch.rosterRevision !== captured.rosterRevision))
      throw new TeamLaunchError('conflict', 'creation-capture-changed');
    if (prior?.partialCreated && !captured) return prior;
    if (prior) {
      // Resume the same admitted prompt/start command only; claimed native attempts cannot open twice.
      const execution = this.execution(commandId, prior.creation, createTeamLaunchPreparationInputSchema.parse(raw));
      const launch = await this.launch(execution, () => this.options.runtime.executeLaunch(
        execution.record.teamId,
        'start',
        ids.start,
        {
          launchId: prior.launch.launchId,
          rosterRevision: prior.launch.rosterRevision,
        }
      ));
      return createTeamLaunchSubmitResultSchema.parse({
        creation: prior.creation,
        ...(prior.execution ? { execution: prior.execution } : {}),
        launch,
      });
    }
    this.submitting.add(commandId);
    try {
      return await this.submitNew(commandId, raw);
    } finally {
      this.submitting.delete(commandId);
    }
  }

  private async submitNew(commandId: string, raw: unknown, captureCutoff?: number): Promise<CreateTeamLaunchSubmitResult> {
    const ids = this.children(commandId);
    const preparedModels = await this.prepareModels('read', raw, undefined, () => {
      if (captureCutoff !== undefined && Date.now() >= captureCutoff)
        throw new TeamLaunchError('hold', 'creation-readiness-expired');
    });
    const { captured: selected, snapshot: prepared, contexts } = preparedModels;
    const { input } = selected;
    if (!prepared.ready) throw new TeamLaunchError('conflict', 'creation-probe-required');
    if (captureCutoff !== undefined && Date.now() >= captureCutoff)
      throw new TeamLaunchError('hold', 'creation-readiness-expired');
    this.options.assertCurrent();
    preparedModels.assertOriginal();
    const creation = this.options.registry.create(commandId, input.draft);
    if (creation.phase !== 'published') throw new TeamLaunchError('hold', 'creation-pending');
    const team = this.options.team(creation.record.teamId);
    if (!team) throw new TeamLaunchError('hold', 'creation-team-unavailable');
    const initialMembers = creation.record.members.map((member, index) => ({
      memberId: member.memberId,
      name: member.label,
      role: index === 0 ? ('lead' as const) : ('member' as const),
      ...(index === 0 ? {} : { settings: input.draft.members[index - 1]!.memberSettings }),
    }));
    const expectedRevision = teamRosterRevision(initialMembers, 0, input.draft.savedSettings);
    const payload = {
      expectedRevision,
      savedSettings: input.draft.savedSettings,
      members: input.draft.members.map(({ name, memberSettings }) => ({
        name,
        ...memberSettings,
      })),
    };
    const original = team.connection.lookupRoster(ids.roster, payload);
    if (!original) {
      if (team.connection.readRoster().revision !== expectedRevision)
        throw new TeamLaunchError('conflict', 'creation-roster-changed');
      team.connection.replaceRoster({ ...payload, commandId: ids.roster });
    }
    if (input.draft.savedSettings.projectContextMode === 'per_project') {
      if (!this.options.projects) throw new TeamLaunchError('hold', 'creation-project-unavailable');
      this.options.projects.prepare({ team, handleId: creation.record.binding.handleId }, ids.project,
        { projectPath: input.draft.savedSettings.cwd, expectedRevision, rosterCommandId: ids.roster });
    }
    const execution = this.execution(commandId, creation, input);
    const hasOpenCode = selected.selections.some(row => row.selection.profile.provider === 'opencode');
    let transfer: CreationModelReadinessTransfer | undefined = hasOpenCode ? {
      kind: 'create', input, draftDigest: selected.draftDigest,
      cutoff: Math.min(captureCutoff ?? Infinity, ...prepared.probes.map(row => row.expiresAt)),
      roster: execution.proof?.roster ?? { commandId: ids.roster, expected: payload },
      probes: selected.selections.filter(row => row.selection.profile.provider === 'opencode').map(row => {
        const first = selected.selections.find(candidate => candidate.key === row.key)!;
        return { memberName: row.memberName, commandId: this.probeCommand(input.preparationId, first.memberName),
          context: contexts.get(row.key) ?? this.probeContext(input, first.memberName) };
      }),
    } : undefined;
    if (transfer && execution.proof) {
      const authority = team.owner.withLaunchAuthority(this.options.profile.principalId, 'control', revision => revision);
      transfer = captureCreatedProjectReadinessTransfer(transfer, execution.proof.roster.expected.savedSettings!, () => {
        if (digest(this.execution(commandId, creation, input).proof) !== digest(execution.proof) ||
            team.owner.withLaunchAuthority(this.options.profile.principalId, 'control', revision => revision) !== authority)
          throw new TeamLaunchError('forbidden', 'creation-project-changed');
      });
    }
    const captured = (await this.launch(execution, () => this.options.runtime.executeLaunch(
      execution.record.teamId,
      'capture',
      ids.capture,
      { rosterCommandId: execution.rosterCommandId },
      transfer
    ))) as { launch: { launchId: string; rosterRevision: string }; members: {
      memberId: string; label: string; selected: { provider: string; workspace: string } | null }[] };
    if (this.options.sources) {
      const actual = this.options.runtime.readLaunchSourceSelections?.(
        execution.record.teamId,
        captured.launch.launchId
      );
      if (!actual || digest(actual) !== digest(selected.sourceSelections))
        throw new TeamLaunchError('conflict', 'creation-source-changed');
    }
    const actualWorkspaceChanged = captured.members.some(member => member.selected?.provider === 'opencode' &&
      selected.selections.find(row => row.memberName === member.label)?.selection.profile.cwd !== member.selected.workspace);
    if (captureCutoff !== undefined || actualWorkspaceChanged)
      return createTeamLaunchCaptureResultSchema.parse({ creation,
        ...(execution.record.projectContext ? { execution: execution.record } : {}),
        ...this.options.runtime.readLaunchAdmission(execution.record.teamId, captured.launch.launchId, ids.start) });
    const launch = await this.launch(execution, () => this.options.runtime.executeLaunch(
      execution.record.teamId,
      'start',
      ids.start,
      {
        launchId: captured.launch.launchId,
        rosterRevision: captured.launch.rosterRevision,
      }
    ));
    return createTeamLaunchSubmitResultSchema.parse({ creation, ...(execution.record.projectContext ? { execution: execution.record } : {}), launch });
  }

  private children(commandId: string) {
    // Match registry's durable identity; Host build/revision changes must not mint another launch.
    const owner = digest({
      ownerId: this.options.profile.owner.ownerId,
      profileId: this.options.profile.owner.profileId,
      principalId: this.options.profile.principalId,
    });
    return {
      roster: effectId('creation-roster', owner, commandId),
      project: effectId('creation-project', owner, commandId),
      capture: effectId('creation-capture', owner, commandId),
      start: effectId('creation-start', owner, commandId),
    };
  }
}
