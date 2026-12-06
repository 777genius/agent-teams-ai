import { prepareCreateTeamModels } from './createTeamCreationMethods.js';
import { CreateTeamCaptureCache } from './createTeamCaptureCache.js';
import type { CapturedCreateTeamDraft } from './captureCreateTeamDraft.js';
import { runtimeDigest } from '../runtime/identity.js';
import { localModelReadinessCaptureSchema } from '../team-launch/launchReadiness.js';
import type { LocalModelReadinessCapture } from '../team-launch/launchReadiness.js';
import type { CreationModelReadinessTransfer } from './prepareTeamModelReadiness.js';
import { digest, effectId } from '../team/identity.js';
import { teamRosterRevision } from '../team/rosterSchema.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import type {
  LocalModelReadinessPreparation,
  StoredModelProbe,
} from '../management/commandRecords.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import type { ProviderModelProbeSnapshot } from '../management/contracts.js';
import { managementValuesEqual } from '../management/identity.js';
import { captureLegacyCreateTeamProbeIdentity } from './savedTeamModelProbe.js';
import type {
  PreparedRuntimeRecipeTemplates,
  PrepareRuntimeRecipeTemplates,
} from './PreparedRuntimeRecipeTemplates.js';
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
import {
  createTeamLaunchCaptureResultSchema,
  createTeamLaunchPreparationInputSchema,
  createTeamLaunchSubmitResultSchema,
} from '../team-registry/createLaunchContracts.js';

/** Coordinates existing owners. Probe, registry, roster and launch retain their original journals. */
export class CreateTeamLaunchCoordinator {
  private readonly submitting = new Set<string>();
  private readonly captures = new CreateTeamCaptureCache<CapturedCreateTeamDraft>();

  constructor(
    private readonly options: {
      profile: TeamHostProfile;
      sources?: RuntimeRecipeSources;
      captureTemplates?(): PreparedRuntimeRecipeTemplates | undefined;
      prepareTemplates?: PrepareRuntimeRecipeTemplates;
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

  private original(
    input: ReturnType<typeof createTeamLaunchPreparationInputSchema.parse>,
    memberName: string
  ) {
    try {
      return this.options.management.probes.readPreparationContextual(
        this.probeCommand(input.preparationId, memberName),
        this.probeContext(input, memberName),
        (original, readOriginal) =>
          captureLegacyCreateTeamProbeIdentity(
            this.options.profile,
            input,
            memberName,
            this.options.assertCurrent,
            original,
            readOriginal
          )
      );
    } catch (error) {
      if (error instanceof ManagementCommandError && error.code === 'conflict')
        throw new TeamLaunchError('conflict', 'creation-probe-selection');
      throw error;
    }
  }

  /** Stored scope authorizes observation/cleanup only; it never qualifies a Runtime or probe recipe. */
  private observationIdentity(
    input: ReturnType<typeof createTeamLaunchPreparationInputSchema.parse>,
    memberName: string,
    original: Readonly<StoredModelProbe>,
    readOriginal: () => unknown,
    current: () => void
  ) {
    current();
    const scope = original.readinessScope;
    if (!scope || scope.kind !== 'create')
      return captureLegacyCreateTeamProbeIdentity(
        this.options.profile,
        input,
        memberName,
        current,
        original,
        readOriginal
      );
    const members = [
      { name: 'team-lead', cwd: input.draft.savedSettings.cwd },
      ...input.draft.members.map((member) => ({
        name: member.name,
        cwd: member.memberSettings.cwd ?? input.draft.savedSettings.cwd,
      })),
    ];
    const anchor = original.localModelReadinessPreparation;
    if (
      original.selectionFingerprintKdf !== undefined ||
      original.context === undefined ||
      original.commandId !== this.probeCommand(input.preparationId, memberName) ||
      scope.selectionDigest !== runtimeDigest(input) ||
      scope.rosterRevision !== runtimeDigest(input.draft) ||
      scope.actionDigest !==
        runtimeDigest({ preparationId: input.preparationId, draftDigest: scope.sourceRevision }) ||
      !/^[a-f0-9]{64}$/u.test(scope.sourceRevision) ||
      !scope.destinationKeys.includes(runtimeDigest(memberName)) ||
      scope.destinationKeys.some(
        (key) =>
          !members.some(
            (member) => runtimeDigest(member.name) === key && member.cwd === scope.workspace
          )
      ) ||
      (anchor &&
        (anchor.ownerDigest !== digest(this.options.profile.owner) ||
          anchor.contextId !== input.draft.contextId ||
          anchor.commandId !== input.preparationId ||
          anchor.selectionDigest !== digest(input) ||
          anchor.anchorCommandId !== this.probeCommand(input.preparationId, 'team-lead'))) ||
      !managementValuesEqual(original, readOriginal())
    )
      throw new TeamLaunchError('conflict', 'creation-probe-selection');
    current();
    return {
      profileId: original.profileId,
      configRevision: original.configRevision,
      context: original.context,
    };
  }

  private observedPreparation(raw: unknown): CreateTeamLaunchPreparationSnapshot | undefined {
    const input = this.input(raw),
      owner = this.options.management.probes;
    const actor = structuredClone({
      owner: this.options.profile.owner,
      principalId: this.options.profile.principalId,
    });
    const current = () => {
      this.options.assertCurrent();
      if (
        !this.options.profile.creation?.contextIds.includes(input.draft.contextId) ||
        !managementValuesEqual(input, createTeamLaunchPreparationInputSchema.parse(raw)) ||
        !managementValuesEqual(actor, {
          owner: this.options.profile.owner,
          principalId: this.options.profile.principalId,
        })
      )
        throw new TeamLaunchError('conflict', 'creation-source-changed');
    };
    const members = [
      {
        name: 'team-lead',
        model: input.draft.savedSettings.model,
        cwd: input.draft.savedSettings.cwd,
      },
      ...input.draft.members.map((member) => ({
        name: member.name,
        model: member.memberSettings.model,
        cwd: member.memberSettings.cwd ?? input.draft.savedSettings.cwd,
      })),
    ];
    const read = (name: string) => {
      current();
      return owner.readPreparationContextual(
        this.probeCommand(input.preparationId, name),
        this.probeContext(input, name),
        (original, readOriginal) =>
          this.observationIdentity(input, name, original, readOriginal, current)
      );
    };
    const anchor = read('team-lead');
    if (
      !anchor ||
      anchor.selectionFingerprintKdf !== undefined ||
      anchor.readinessScope?.kind !== 'create'
    )
      return undefined;
    const originals = members.map((member) => ({
      member,
      original: member.name === 'team-lead' ? anchor : read(member.name),
    }));
    if (originals.some(({ original }) => original && original.readinessScope?.kind !== 'create'))
      return undefined;
    const groups = originals.flatMap(({ member, original }) => {
      if (!original) return [];
      const scope = original.readinessScope,
        preparation = original.localModelReadinessPreparation;
      if (
        original.context === undefined ||
        original.commandId !== this.probeCommand(input.preparationId, member.name) ||
        !scope ||
        scope.kind !== 'create' ||
        scope.sourceRevision !== anchor.readinessScope!.sourceRevision ||
        !/^[a-f0-9]{64}$/u.test(scope.sourceRevision) ||
        scope.selectionDigest !== runtimeDigest(input) ||
        scope.rosterRevision !== runtimeDigest(input.draft) ||
        scope.actionDigest !==
          runtimeDigest({
            preparationId: input.preparationId,
            draftDigest: scope.sourceRevision,
          }) ||
        !scope.destinationKeys.includes(runtimeDigest(member.name)) ||
        scope.destinationKeys.some(
          (key) =>
            !members.some((row) => runtimeDigest(row.name) === key && row.cwd === scope.workspace)
        ) ||
        (preparation &&
          (preparation.ownerDigest !== digest(actor.owner) ||
            preparation.contextId !== input.draft.contextId ||
            preparation.commandId !== input.preparationId ||
            preparation.selectionDigest !== digest(input) ||
            preparation.anchorCommandId !== this.probeCommand(input.preparationId, 'team-lead')))
      )
        throw new TeamLaunchError('conflict', 'creation-probe-selection');
      const snapshot = owner.readContextual(original.commandId, original.context);
      if (!snapshot) throw new TeamLaunchError('conflict', 'creation-original-changed');
      return [{ original, snapshot }];
    });
    const probes = members.map((member) => {
      const matching = groups.filter((row) =>
        row.original.readinessScope!.destinationKeys.includes(runtimeDigest(member.name))
      );
      if (matching.length > 1) throw new TeamLaunchError('conflict', 'creation-probe-selection');
      const original = matching[0]?.original,
        snapshot = matching[0]?.snapshot;
      return {
        memberName: member.name,
        commandId: original?.commandId ?? this.probeCommand(input.preparationId, member.name),
        model:
          original?.modelId ??
          member.model ??
          input.draft.savedSettings.model ??
          '__provider_default__',
        ...(original?.effort === undefined ? {} : { effort: original.effort }),
        ...(original?.modelContext === undefined ? {} : { context: original.modelContext }),
        phase: snapshot?.phase ?? ('not-started' as const),
        ok:
          !!snapshot?.ok &&
          snapshot.phase === 'completed' &&
          !!original &&
          !original.readinessRetired &&
          Date.now() < Math.min(original.expiresAt, original.readinessScope!.cutoff),
        expiresAt: original?.expiresAt ?? 0,
      };
    });
    for (const { member, original } of originals)
      if (!managementValuesEqual(original, read(member.name)))
        throw new TeamLaunchError('conflict', 'creation-original-changed');
    current();
    return {
      preparationId: input.preparationId,
      draftDigest: anchor.readinessScope.sourceRevision,
      ready: probes.every((probe) => probe.ok),
      probes,
    };
  }

  async prepare(
    action: 'start' | 'read' | 'cancel',
    raw: unknown,
    origin?: LocalModelReadinessPreparation
  ): Promise<CreateTeamLaunchPreparationSnapshot> {
    if (action === 'cancel') return this.cancelPreparation(raw);
    if (action === 'read') {
      const observed = this.observedPreparation(raw);
      if (observed) return observed;
    }
    return (await this.prepareModels(action, raw, origin, undefined, action === 'read')).snapshot;
  }

  private prepareModels(
    action: 'start' | 'read',
    raw: unknown,
    origin?: LocalModelReadinessPreparation,
    assertSubmissionCurrent?: () => void,
    followAcknowledgedRead?: boolean
  ) {
    return prepareCreateTeamModels.call(
      {
        options: this.options,
        captures: this.captures,
        input: this.input.bind(this),
        original: this.original.bind(this),
        probeCommand: this.probeCommand.bind(this),
        probeContext: this.probeContext.bind(this),
      },
      action,
      raw,
      origin,
      assertSubmissionCurrent,
      followAcknowledgedRead
    );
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
      ...(input.managementProfileId === undefined ? {} : { managementProfileId: input.managementProfileId }),
      memberName,
    });
  }

  private async cancelPreparation(raw: unknown): Promise<CreateTeamLaunchPreparationSnapshot> {
    const input = this.input(raw);
    this.captures.delete(input.preparationId);
    const actor = structuredClone({
      owner: this.options.profile.owner,
      principalId: this.options.profile.principalId,
    });
    const current = () => {
      this.options.assertCurrent();
      if (
        !this.options.profile.creation?.contextIds.includes(input.draft.contextId) ||
        !managementValuesEqual(input, createTeamLaunchPreparationInputSchema.parse(raw)) ||
        !managementValuesEqual(actor, {
          owner: this.options.profile.owner,
          principalId: this.options.profile.principalId,
        })
      )
        throw new TeamLaunchError('conflict', 'creation-source-changed');
    };
    const probes: CreateTeamLaunchPreparationSnapshot['probes'] = [];
    const members = [
      { name: 'team-lead', model: input.draft.savedSettings.model },
      ...input.draft.members.map((member) => ({
        name: member.name,
        model: member.memberSettings.model,
      })),
    ];
    let retainedDigest: string | undefined;
    for (const member of members) {
      current();
      const commandId = this.probeCommand(input.preparationId, member.name);
      const context = this.probeContext(input, member.name);
      // With no durable row this read still refuses a foreign pending context.
      const original = this.options.management.probes.readPreparationContextual(
        commandId,
        context,
        (savedOriginal, readOriginal) =>
          this.observationIdentity(input, member.name, savedOriginal, readOriginal, current)
      );
      retainedDigest ??= original?.readinessScope?.sourceRevision;
      let saved: ProviderModelProbeSnapshot | null;
      try {
        saved = await this.options.management.probes.cancelContextual(
          commandId,
          context,
          (savedOriginal, readOriginal) =>
            this.observationIdentity(input, member.name, savedOriginal, readOriginal, current)
        );
      } catch (error) {
        current();
        if (
          original ||
          !(error instanceof ManagementCommandError) ||
          error.code !== 'conflict' ||
          this.original(input, member.name) !== null
        )
          throw error;
        saved = null; // Same-context pending was retired; absence is still the existing not-started state.
      }
      current();
      probes.push({
        memberName: member.name,
        commandId,
        model: saved?.modelId ?? member.model ?? '__provider_default__',
        ...(saved?.effort === undefined ? {} : { effort: saved.effort }),
        ...(saved?.modelContext === undefined ? {} : { context: saved.modelContext }),
        phase: saved?.phase ?? 'not-started',
        ok: false,
        expiresAt: saved?.expiresAt ?? 0,
      });
    }
    current();
    return {
      preparationId: input.preparationId,
      draftDigest: retainedDigest ?? this.probeContext(input, 'team-lead'),
      ready: false,
      probes,
    };
  }

  /** Read-only original admission, before considering renewal or a finite proof's expiry. */
  lookup(commandId: string, raw: unknown): CreateTeamLaunchSubmitResult | null {
    return this.readOriginal(commandId, raw);
  }

  private execution(
    commandId: string,
    creation: TeamRegistryReceipt,
    input: ReturnType<typeof createTeamLaunchPreparationInputSchema.parse>,
    capture = true
  ) {
    const logical = this.options.team(creation.record.teamId),
      ids = this.children(commandId);
    if (!logical) throw new TeamLaunchError('hold', 'creation-team-unavailable');
    if (input.draft.savedSettings.projectContextMode !== 'per_project')
      return { team: logical, record: creation.record, rosterCommandId: ids.roster };
    const projects = this.options.projects;
    if (!projects || !this.options.registry.list)
      throw new TeamLaunchError('hold', 'creation-project-unavailable');
    const target = { team: logical, handleId: creation.record.binding.handleId };
    const view = projects.read(target, { projectPath: input.draft.savedSettings.cwd }).view;
    if (view.mode !== 'per_project' || view.state !== 'ready')
      throw new TeamLaunchError('hold', 'creation-project-pending');
    const record = this.options.registry
      .list(input.draft.contextId)
      .teams.find((row) => row.binding.handleId === view.executionHandleId);
    const team = record && this.options.team(record.teamId);
    if (
      !record ||
      !team ||
      record.projectContext?.logicalHandleId !== target.handleId ||
      record.projectContext.logicalTeamId !== creation.record.teamId ||
      record.projectContext.projectPath !== view.projectPath ||
      record.projectContext.workContextId !== view.workContextId
    )
      throw new TeamLaunchError('hold', 'creation-project-changed');
    if (!capture) return { team, record, rosterCommandId: ids.roster };
    const proof = projects.readLaunchSource(
      { team, handleId: record.binding.handleId },
      { logicalHandleId: target.handleId, commandId: ids.project }
    );
    return { team, record, rosterCommandId: proof.roster.commandId, proof };
  }

  private launch<T>(
    execution: ReturnType<CreateTeamLaunchCoordinator['execution']>,
    action: () => Promise<T>
  ): Promise<T> {
    if (execution.record.projectContext) {
      if (!this.options.projects) throw new TeamLaunchError('hold', 'creation-project-unavailable');
      return this.options.projects.withLaunch(
        { team: execution.team, handleId: execution.record.binding.handleId },
        action
      );
    }
    return action();
  }

  private readOriginal(
    commandId: string,
    raw: unknown,
    continueCapture = false
  ): CreateTeamLaunchSubmitResult | null {
    this.options.assertCurrent();
    const input = createTeamLaunchPreparationInputSchema.parse(raw);
    if (!this.options.profile.creation?.contextIds.includes(input.draft.contextId))
      throw new TeamLaunchError('forbidden', 'creation-context');
    if (this.submitting.has(commandId)) throw new TeamLaunchError('hold', 'creation-pending');
    const creation = this.options.registry.lookup(commandId, input.draft.contextId, input.draft);
    if (!creation) return null;
    if (creation.phase !== 'published') throw new TeamLaunchError('hold', 'creation-pending');
    const execution = this.execution(commandId, creation, input, false),
      team = execution.team;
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
    return {
      creation,
      ...(execution.record.projectContext ? { execution: execution.record } : {}),
      ...result,
    };
  }

  /** Original first submission only; actual cwd is returned before a changed-cwd Main capture. */
  async capture(
    commandId: string,
    raw: unknown,
    remainingMs: number
  ): Promise<CreateTeamLaunchCaptureResult> {
    if (!Number.isSafeInteger(remainingMs) || remainingMs < 1 || remainingMs > 100000)
      throw new TeamLaunchError('invalid', 'creation-readiness-budget');
    const cutoff = Date.now() + remainingMs;
    const prior = this.readOriginal(commandId, raw, true),
      ids = this.children(commandId);
    if (prior) {
      // Repeated capture revokes the warm continuation; lookup alone remains read-only.
      const execution = this.execution(
        commandId,
        prior.creation,
        createTeamLaunchPreparationInputSchema.parse(raw)
      );
      await this.launch(execution, () =>
        this.options.runtime.executeLaunch(execution.record.teamId, 'capture', ids.capture, {
          rosterCommandId: execution.rosterCommandId,
        })
      );
      return createTeamLaunchCaptureResultSchema.parse(prior);
    }
    const input = createTeamLaunchPreparationInputSchema.parse(raw);
    if (this.options.registry.lookup(commandId, input.draft.contextId, input.draft))
      throw new TeamLaunchError('hold', 'creation-capture-pending');
    this.submitting.add(commandId);
    try {
      return createTeamLaunchCaptureResultSchema.parse(
        await this.submitNew(commandId, raw, cutoff)
      );
    } finally {
      this.submitting.delete(commandId);
    }
  }

  async submit(
    commandId: string,
    raw: unknown,
    captured?: LocalModelReadinessCapture
  ): Promise<CreateTeamLaunchSubmitResult> {
    if (captured) localModelReadinessCaptureSchema.parse(captured);
    const prior = this.readOriginal(commandId, raw, true);
    const ids = this.children(commandId);
    if (
      captured &&
      (!prior ||
        prior.launch.launchId !== captured.launchId ||
        prior.launch.rosterRevision !== captured.rosterRevision)
    )
      throw new TeamLaunchError('conflict', 'creation-capture-changed');
    if (prior?.partialCreated && !captured) return prior;
    if (prior) {
      // Resume the same admitted prompt/start command only; claimed native attempts cannot open twice.
      const execution = this.execution(
        commandId,
        prior.creation,
        createTeamLaunchPreparationInputSchema.parse(raw)
      );
      const launch = await this.launch(execution, () =>
        this.options.runtime.executeLaunch(execution.record.teamId, 'start', ids.start, {
          launchId: prior.launch.launchId,
          rosterRevision: prior.launch.rosterRevision,
        })
      );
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

  private async submitNew(
    commandId: string,
    raw: unknown,
    captureCutoff?: number
  ): Promise<CreateTeamLaunchSubmitResult> {
    const ids = this.children(commandId);
    const preparedModels = await this.prepareModels('read', raw, undefined, () => {
      if (captureCutoff !== undefined && Date.now() >= captureCutoff)
        throw new TeamLaunchError('hold', 'creation-readiness-expired');
    });
    const { captured: selected, snapshot: prepared, contexts } = preparedModels;
    const { input } = selected;
    // The Team is being created from this draft; its preflight capture is no longer needed.
    this.captures.delete(prepared.preparationId);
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
      this.options.projects.prepare(
        { team, handleId: creation.record.binding.handleId },
        ids.project,
        {
          projectPath: input.draft.savedSettings.cwd,
          expectedRevision,
          rosterCommandId: ids.roster,
        }
      );
    }
    const execution = this.execution(commandId, creation, input);
    const hasOpenCode = selected.selections.some(
      (row) => row.selection.profile.provider === 'opencode'
    );
    let transfer: CreationModelReadinessTransfer | undefined = hasOpenCode
      ? {
          kind: 'create',
          input,
          draftDigest: selected.draftDigest,
          cutoff: Math.min(
            captureCutoff ?? Infinity,
            ...prepared.probes.map((row) => row.expiresAt)
          ),
          roster: execution.proof?.roster ?? { commandId: ids.roster, expected: payload },
          probes: selected.selections
            .filter((row) => row.selection.profile.provider === 'opencode')
            .map((row) => {
              const first = selected.selections.find((candidate) => candidate.key === row.key)!;
              return {
                memberName: row.memberName,
                commandId: this.probeCommand(input.preparationId, first.memberName),
                context: contexts.get(row.key) ?? this.probeContext(input, first.memberName),
              };
            }),
        }
      : undefined;
    if (transfer && execution.proof) {
      const authority = team.owner.withLaunchAuthority(
        this.options.profile.principalId,
        'control',
        (revision) => revision
      );
      transfer = captureCreatedProjectReadinessTransfer(
        transfer,
        execution.proof.roster.expected.savedSettings!,
        () => {
          if (
            digest(this.execution(commandId, creation, input).proof) !== digest(execution.proof) ||
            team.owner.withLaunchAuthority(
              this.options.profile.principalId,
              'control',
              (revision) => revision
            ) !== authority
          )
            throw new TeamLaunchError('forbidden', 'creation-project-changed');
        }
      );
    }
    const captured = (await this.launch(execution, () =>
      this.options.runtime.executeLaunch(
        execution.record.teamId,
        'capture',
        ids.capture,
        { rosterCommandId: execution.rosterCommandId },
        transfer
      )
    )) as {
      launch: { launchId: string; rosterRevision: string };
      members: {
        memberId: string;
        label: string;
        selected: { provider: string; workspace: string } | null;
      }[];
    };
    if (this.options.sources) {
      const actual = this.options.runtime.readLaunchSourceSelections?.(
        execution.record.teamId,
        captured.launch.launchId
      );
      if (!actual || digest(actual) !== digest(selected.sourceSelections))
        throw new TeamLaunchError('conflict', 'creation-source-changed');
    }
    const actualWorkspaceChanged = captured.members.some(
      (member) =>
        member.selected?.provider === 'opencode' &&
        selected.selections.find((row) => row.memberName === member.label)?.selection.profile
          .cwd !== member.selected.workspace
    );
    if (captureCutoff !== undefined || actualWorkspaceChanged)
      return createTeamLaunchCaptureResultSchema.parse({
        creation,
        ...(execution.record.projectContext ? { execution: execution.record } : {}),
        ...this.options.runtime.readLaunchAdmission(
          execution.record.teamId,
          captured.launch.launchId,
          ids.start
        ),
      });
    const launch = await this.launch(execution, () =>
      this.options.runtime.executeLaunch(execution.record.teamId, 'start', ids.start, {
        launchId: captured.launch.launchId,
        rosterRevision: captured.launch.rosterRevision,
      })
    );
    return createTeamLaunchSubmitResultSchema.parse({
      creation,
      ...(execution.record.projectContext ? { execution: execution.record } : {}),
      launch,
    });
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
