import { settleRuntimeTeamWork } from './settleRuntimeTeamWork.js';
import { createGoalWorkSync } from './createGoalWorkSync.js';
import { executeCapturedRuntimeControl } from './executeCapturedRuntimeControl.js';
import { executeLiveRosterMembership } from './executeLiveRosterMembership.js';
import type { LiveRosterOperation } from './executeLiveRosterMembership.js';
import type { CaptureModelReadinessTransfer, LocalModelReadinessAction } from './prepareTeamModelReadiness.js';
import { readGroupRuntime, selectCurrentGroupEntry } from './readGroupRuntime.js';
import { runtimeLaunchMembers } from './runtimeLaunchMembers.js';
import { createRuntimeNativeMemberCreation } from './createRuntimeNativeMemberCreation.js';
import type {
  RetainedNativeLaunch,
} from './createRuntimeNativeMemberCreation.js';
import { createRuntimeWorkSyncWake } from './createRuntimeWorkSyncWake.js';
import { createRuntimeMemberProviderFactory } from './createRuntimeMemberProviderFactory.js';
import { captureMemberProcessOrigin } from './captureRuntimeProcessOrigin.js';
import { executeRuntimeMemberAction } from './executeRuntimeMemberAction.js';
import type { RuntimeMemberActionOperation } from './executeRuntimeMemberAction.js';
import type { NativeMemberActionSource } from './nativeMemberActionAdmission.js';
import { createRuntimeLifecyclePorts, closeRuntimeEntries } from './createRuntimeLifecyclePorts.js';
import { executeRuntimeLaunch } from './executeRuntimeLaunch.js';
import type {
  RuntimeLaunchAsyncOperation,
  RuntimeLaunchSyncOperation,
  RuntimeLaunchOperation,
} from './executeRuntimeLaunch.js';
import { createTeamContextPreparation } from './createTeamContextPreparation.js';
import { prepareNativeSessionCommand, nativeSessionCommandAuthorized } from './nativeSessionCommandAdmission.js';
import { publishNativeCommandOutput } from './publishNativeCommandOutput.js';
import { projectRuntimeMember } from './projectRuntimeMember.js';
import { createRuntimeTeamReadViews } from './createRuntimeTeamReadViews.js';
import { readEntryActivitySources, isRetainedActivityBinding } from './runtimeActivitySources.js';
import type { TeamConversationReadPort } from '../team/ownerMessageReads.js';
import { HostInteractionControls } from './HostInteractionControls.js';
import { installRuntimeCaptureEntries } from './createMemberEntry.js';
import { projectRuntimeActivity } from './runtimeActivityProjection.js';
import { installRuntimeTeamLaunch } from './createRuntimeTeamLaunch.js';
import { RuntimeTeamCaptures } from './RuntimeTeamCaptures.js';
import { RuntimeTeamInitialization } from './RuntimeTeamInitialization.js';
import type { RuntimeTeamCoordinatorOptions } from './RuntimeTeamCoordinatorOptions.js';
import { runtimeCaptureSourceSchema, runtimeCaptureSourceSelections } from './runtimeCaptureSource.js';
import { ToolEvidenceWindows } from '../evidence/ToolEvidenceWindows.js';
import { captureRuntimeTeamModelProbeSelection, isCurrentCapturedTeam } from './savedTeamModelProbe.js';
import { assertCapturedRosterCurrent, assertRosterEditable, readCapturedProviderAuthority, readCreatedLaunchAdmission } from './teamRoster.js';
import type { TeamModelProbeSelection } from './teamLaunchModelProbe.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { randomUUID } from 'node:crypto';

import { FileRuntimeStore } from '../adapters/runtime/FileRuntimeStore.js';
import { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import { MAX_RUNTIME_INPUT_BYTES, RuntimeOwnerError } from '../runtime/contracts.js';
import { createRuntimeDeliveryPort, preflightMemberInput } from './runtimeDeliveryPort.js';
import type { TeamInputPreflight } from '../team/ports.js';
import { normalizeBinding, runtimeDigest } from '../runtime/identity.js';

import type { JsonValue } from '../contracts.js';
import type { RuntimeBinding, RuntimeSessionRecord } from '../runtime/contracts.js';
import type {
  RuntimeActivityCursor,
  RuntimeActivityFeed,
  RuntimeActivitySnapshot,
} from '../runtime/activityContracts.js';

import type { HostedTeam, MemberEntry } from './MemberEntry.js';
export type { HostedTeam } from './MemberEntry.js';

/** Actual Team + Runtime + D composition, without a second input queue or native protocol parser. */
export class RuntimeTeamCoordinator {
  private readonly entries = new Map<string, MemberEntry>();
  private readonly runtime: RuntimeOwner;
  private readonly readViews: ReturnType<typeof createRuntimeTeamReadViews>;
  private readonly interactionControls: HostInteractionControls;
  private readonly launches = new Map<string, TeamLaunchOwner>();
  private readonly retainedLaunches = new Map<string, RetainedNativeLaunch>();
  private readonly capturedTeams = new Map<string, HostedTeam>();
  private readonly captures: RuntimeTeamCaptures;
  private readonly initialization: RuntimeTeamInitialization;
  private initializationWake: Promise<void> | undefined;
  private readonly hostIncarnation = randomUUID();
  private readonly evidenceWindows = new ToolEvidenceWindows();
  private readonly opening = new Set<Promise<unknown>>();
  private pumping: Promise<void> | undefined;
  private readonly memberPasses = new Map<string, Promise<void>>();
  private readonly goalWorkSync: ReturnType<typeof createGoalWorkSync>;
  private readonly workSyncWake: ReturnType<typeof createRuntimeWorkSyncWake>;
  private dirty = false;
  private sealed = false;

  constructor(
    private readonly options: RuntimeTeamCoordinatorOptions
  ) {
    const store = new FileRuntimeStore(options.profile.owner.storageRoot);
    this.captures = new RuntimeTeamCaptures({
      profile: options.profile,
      hostIncarnation: this.hostIncarnation,
      ...(options.modelReadiness ? { modelReadiness: options.modelReadiness } : {}),
      ...(options.sources ? { sources: options.sources } : {}),
      ...(options.captureTemplates ? { captureTemplates: options.captureTemplates } : {}),
      ...(options.retainedWindowsLaunch ? { retainedWindowsLaunch: options.retainedWindowsLaunch } : {}),
      teams: options.teams,
      assertCurrent: () => {
        options.assertWriter();
        if (this.sealed) throw new TeamLaunchError('hold', 'sealed');
      },
      readRuntimeSiblings: binding => store.fenced(binding, transaction => transaction.siblings()),
      install: (team, profiles, mode, liveReadinessCapture) => installRuntimeCaptureEntries({
        root: options.profile.owner.storageRoot, ownerId: options.profile.owner.ownerId,
        entries: this.entries, install: (selected, entries, active, prepare) =>
          this.installLaunch(selected, entries, active, prepare, liveReadinessCapture),
      }, team, profiles, mode),
    });
    this.initialization = new RuntimeTeamInitialization({
      profile: options.profile, teams: options.teams, captures: this.captures, entries: this.entries,
      install: (team, entries) => this.installLaunch(team, entries, true),
      assertCurrent: () => {
        options.assertWriter();
        if (this.sealed) throw new RuntimeOwnerError('hold');
      },
      ...(options.initializeSources ? { prepareSources: options.initializeSources } : {}),
    });
    if (!options.initializeSources) this.initialization.prepare();
    this.runtime = new RuntimeOwner({
      store,
      maxInputBytes: MAX_RUNTIME_INPUT_BYTES, maxQueuedInputBytes: MAX_RUNTIME_INPUT_BYTES,
      inputPreflight: input => this.preflightInput(input),
      checkpoints: store,
      events: store,
      profileId: options.profile.owner.profileId,
      hostIncarnation: this.hostIncarnation,
      driverFactory: createRuntimeMemberProviderFactory({
        entries: this.entries,
        assertWriter: () => options.assertWriter(),
        assertProviderAuthority: (entry, onCurrent) => this.assertProviderAuthority(entry, onCurrent),
        captureProcessOrigin: entry => captureMemberProcessOrigin(options.profile, entry, options.sources, options.captureTemplates),
        storageRoot: options.profile.owner.storageRoot,
        ...(options.profile.runtime?.members ? { initialRuntimeMembers: options.profile.runtime.members } : {}),
        profileId: options.profile.owner.profileId,
        principalId: options.profile.principalId,
        hostIncarnation: this.hostIncarnation,
        windows: this.evidenceWindows,
        ...(options.modelReadiness ? { modelReadiness: options.modelReadiness } : {}),
        readinessLaunch: entry => this.retainedLaunches.get(runtimeDigest({
          teamId: entry.binding.teamId, launchId: entry.binding.runId }))?.launch,
        ...(options.processCustody ? { processCustody: options.processCustody } : {}),
        ...(options.retainedWindowsLaunch ? { retainedWindowsLaunch: options.retainedWindowsLaunch } : {}),
        ...(options.createProvider ? { createProvider: options.createProvider } : {}),
        ...(options.promptSuggestionProviders?.length && options.onPromptSuggestion ? { promptSuggestionProviders: options.promptSuggestionProviders, onPromptSuggestion: options.onPromptSuggestion } : {}),
        groups: (entry, capture, current) => options.groups?.(entry, capture, current),
        crossTeam: (entry, isCurrent) =>
          options.crossTeam?.(entry.team, entry.profile.principalId, entry.delivery, isCurrent),
        workSync: (entry, captureSource, delivery) =>
          options.workSync?.member({
            teamId: entry.delivery.teamId,
            teamName: entry.delivery.teamName,
            owner: entry.team.owner,
            providerId: entry.profile.provider === 'claude' ? 'anthropic' : entry.profile.provider,
            sourceRevision: runtimeDigest({ binding: entry.binding, configuration: entry.config }),
            captureSource,
            delivery,
          }),
        settleDeliveries: async (entry, assertOriginal) => {
          assertOriginal();
          this.assertCurrent(entry);
          await entry.team.owner.resumeDeliveries(this.deliveryPort());
          assertOriginal();
          this.assertCurrent(entry);
          await this.runtime.dispatchNext(entry.binding);
          assertOriginal();
          this.assertCurrent(entry);
        },
        nativeCreation: (entry, captureSource) => ({
          invoke: (operation, raw) =>
            createRuntimeNativeMemberCreation({
              profile: options.profile,
              ...(options.captureTemplates ? { captureTemplates: options.captureTemplates } : {}),
              retainedLaunches: this.retainedLaunches,
              entries: this.entries,
              runtime: this.runtime,
              ...(options.retainedWindowsLaunch ? { retainedWindowsLaunch: options.retainedWindowsLaunch } : {}),
              ...(options.nativeMemberModelPreflight
                ? { preflight: options.nativeMemberModelPreflight }
                : {}),
              assertCurrent: () => {
                options.assertWriter();
                if (this.sealed) throw new RuntimeOwnerError('hold');
              },
              trackOpening: (pending) => this.trackOpening(pending),
            })(entry, operation, raw, captureSource(true)),
        }),
        nativeActions: (entry, captureSource) => ({
          invoke: (operation, commandId, raw) => {
            const source = captureSource(true);
            return this.executeMemberAction(
              entry.binding.teamId,
              operation,
              commandId,
              raw,
              source
            );
          },
        }),
        isSealed: () => this.sealed,
        beforeTeamAuthority: (entry) => {
          this.options.assertWriter();
          this.assertAvailable(entry.binding.teamId);
        },
        assertCurrent: (entry) => this.assertCurrent(entry),
        captureInteractions: (entry) => this.interactionControls.capture(entry),
        readRuntime: (binding) => this.runtime.readCapturedSession(binding),
        readCheckpoint: (reference, request) => this.runtime.readCheckpoint(reference, request),
        observe: (binding, sessionRef, activity) =>
          this.runtime.observeProviderActivity(binding, sessionRef, activity),
        observeProcessOutput: (binding, config, observation, assertAuthority) =>
          this.runtime.observeProcessOutput(binding, config, observation, assertAuthority),
        onProgress: (entry) => {
          try { if (!this.sealed) publishNativeCommandOutput(entry, this.runtime); } catch { /* Original output remains recoverable. */ }
          this.kick();
        },
      }),
      checkpointBeforeClose: (binding, sessionRef) => {
        const entry = this.entries.get(this.key(binding));
        if (!entry || runtimeDigest(entry.binding) !== runtimeDigest(binding))
          return { ok: false, code: 'unavailable' };
        return entry.provider?.checkpointBeforeClose?.(sessionRef);
      },
      authorize: (binding, action, intent, readMemberHistory) => {
        options.assertWriter();
        const entry =
          this.entries.get(this.key(binding)) ??
          (action === 'read'
            ? [...this.entries.values()].find(
                (candidate) =>
                  candidate.binding.teamId === binding.teamId &&
                  candidate.binding.runId === binding.runId &&
                  candidate.binding.memberId === binding.memberId
              )
            : undefined);
        if (!entry) return false;
        if (intent && (action === 'admit' || action === 'dispatch') &&
            !this.goalWorkSync.authorizeWorkspace(entry, intent, readMemberHistory)) return false;
        if (intent) return entry.team.owner.authorizeDeliveryIntent(intent, action) &&
          ((action !== 'admit' && action !== 'dispatch') || nativeSessionCommandAuthorized(entry, intent));
        return (
          entry.team.owner.authorizeMemberBinding(binding, action) ||
          (action === 'read' &&
            isRetainedActivityBinding(binding, entry, this.retainedLaunches) &&
            entry.team.owner.withLaunchAuthority(
              options.profile.principalId,
              'read',
              () => true
            )) ||
          ((action === 'read' || action === 'control') &&
            entry.team.owner.authorizeRuntimeAccess(options.profile.principalId, binding, action))
        );
      },
      withDispatchAuthority: (binding, intent, claim) => {
        const entry = this.entries.get(this.key(binding));
        if (!entry) throw new RuntimeOwnerError('hold');
        entry.team.owner.goals.withDispatchAuthority(intent, claim);
      },
      ...createTeamContextPreparation({
        entries: this.entries,
        storageRoot: options.profile.owner.storageRoot,
        principalId: options.profile.principalId,
        assertCurrent: (entry) => this.assertCurrent(entry),
      }),
      canDispatch: (binding) => {
        const entry = this.entries.get(this.key(binding));
        return (
          !!entry?.provider?.isReady() &&
          this.isCurrent(entry) &&
          !!this.launches
            .get(entry.profile.teamId)
            ?.canWork(entry.profile.memberId, entry.provider.initialContextEvidence?.())
        );
      },
    });
    this.readViews = createRuntimeTeamReadViews({
      teams: options.teams, principalId: options.profile.principalId,
      entries: this.entries, launches: this.launches, retainedLaunches: this.retainedLaunches,
      runtime: this.runtime,
      assertWriter: () => options.assertWriter(),
      assertAvailable: teamId => this.assertAvailable(teamId),
      isCurrent: entry => this.isCurrent(entry),
      isSealed: () => this.sealed,
    });
    this.goalWorkSync = createGoalWorkSync({
      entries: this.entries, readRuntime: binding => this.runtime.readCapturedSession(binding),
      ownerStorageRoot: options.profile.owner.storageRoot,
      ...(options.profile.runtime?.members ? { initialRuntimeMembers: options.profile.runtime.members } : {}),
      delivery: () => this.deliveryPort(), isCurrent: entry => this.isCurrent(entry),
      isSealed: () => this.sealed, assertWriter: () => options.assertWriter(),
      onProgress: () => this.kick(),
    });
    this.workSyncWake = createRuntimeWorkSyncWake({
      entries: this.entries,
      isCurrent: (entry) => this.isCurrent(entry),
      isSealed: () => this.sealed,
      // Original publication can be held before there is any input for goal settlement to inspect.
      settleGoal: entry => { this.kick(); return this.goalWorkSync.settle(entry.team); },
    });
    this.interactionControls = new HostInteractionControls({
      runtime: this.runtime,
      principalId: options.profile.principalId,
      assertCurrent: (entry) => this.assertCurrent(entry),
      kick: () => this.kick(),
    });
    if (!options.initializeSources) this.initialization.finish();
  }

  initialize(): Promise<void> { return this.initialization.initialize(); }

  private assertAvailable(teamId: string): void {
    this.initialization.assertReady();
    this.captures.assertAvailable(teamId);
  }

  private installLaunch(
    team: HostedTeam,
    entries: MemberEntry[],
    active: boolean,
    prepare = false,
    liveReadinessCapture?: Parameters<TeamLaunchOwner['admitModelReadinessCapture']>[0]
  ): void {
    installRuntimeTeamLaunch({
      profile: this.options.profile, runtime: this.runtime, hostIncarnation: this.hostIncarnation,
      ...(this.options.sources ? { sources: this.options.sources } : {}),
      ...(this.options.captureTemplates ? { captureTemplates: this.options.captureTemplates } : {}),
      registry: this.entries, retainedLaunches: this.retainedLaunches,
      capturedTeams: this.capturedTeams, launches: this.launches,
      ...(this.options.modelReadiness ? { modelReadiness: this.options.modelReadiness } : {}),
      isCurrent: entry => this.isCurrent(entry), isSealed: () => this.sealed,
      assertWriter: () => this.options.assertWriter(),
      trackOpening: pending => this.trackOpening(pending), onProgress: () => this.kick(),
    }, team, entries, active, prepare, liveReadinessCapture);
  }

  hasCurrentCapture(teamId: string): boolean {
    this.assertAvailable(teamId);
    return isCurrentCapturedTeam(this.capturedTeams.get(teamId));
  }

  goalIntake(teamId: string, recipientName: string) { return this.goalWorkSync.intake(teamId, recipientName); }
  goalAvailable(teamId: string): boolean { return this.goalWorkSync.available(teamId); }
  goalReadyForResume(teamId: string): boolean { return this.goalWorkSync.readyForResume(teamId); }

  readLaunchAdmission(teamId: string, launchId: string, commandId: string) {
    const selected = this.readRetainedLaunch(teamId, launchId);
    if (!selected) throw new TeamLaunchError('hold', 'capture-unavailable');
    return readCreatedLaunchAdmission({ selected, commandId, runtime: this.runtime,
      entries: [...this.entries.values()] });
  }

  readModelReadinessCapture(teamId: string, input: Parameters<TeamLaunchOwner['readModelReadinessCapture']>[0]) {
    return this.readRetainedLaunch(teamId, input.launchId)
      ?.launch.readModelReadinessCapture(input) ?? null;
  }

  private readRetainedLaunch(teamId: string, launchId: string) {
    this.assertAvailable(teamId);
    this.options.assertWriter();
    if (this.sealed) throw new TeamLaunchError('hold', 'sealed');
    return this.retainedLaunches.get(runtimeDigest({ teamId, launchId }));
  }

  async executeLiveRoster(input: LiveRosterOperation) {
    await this.initialization.beforeOperation(input.conversation.phase);
    return executeLiveRosterMembership({
      profile: this.options.profile, ...(this.options.sources ? { sources: this.options.sources } : {}),
      ...(this.options.captureTemplates ? { captureTemplates: this.options.captureTemplates } : {}),
      ...(this.options.modelReadiness ? { modelReadiness: this.options.modelReadiness } : {}),
      teams: this.options.teams, capturedTeams: this.capturedTeams, retainedLaunches: this.retainedLaunches,
      entries: this.entries, runtime: this.runtime, hostIncarnation: this.hostIncarnation,
      assertCurrent: teamId => {
        this.options.assertWriter(); this.assertAvailable(teamId);
        if (this.sealed) throw new TeamLaunchError('hold', 'sealed');
      },
      assertRosterEditable: (teamId, members) => this.assertRosterEditable(teamId, members),
      trackOpening: pending => this.trackOpening(pending), onProgress: () => this.kick(),
    }, input);
  }

  private async trackOpening<T>(pending: Promise<T>): Promise<T> {
    this.opening.add(pending);
    try {
      return await pending;
    } finally {
      this.opening.delete(pending);
    }
  }

  async executeMemberAction(
    teamId: string,
    operation: RuntimeMemberActionOperation | 'retry',
    commandId: string,
    raw: unknown,
    nativeSource?: NativeMemberActionSource,
    readiness?: LocalModelReadinessAction
  ) {
    await this.initialization.beforeOperation(operation);
    this.assertAvailable(teamId);
    return executeRuntimeMemberAction(
      {
        ...(nativeSource ? { nativeSource } : {}),
        ...(this.options.modelReadiness ? { modelReadiness: this.options.modelReadiness } : {}),
        captureProcessOrigin: entry => captureMemberProcessOrigin(this.options.profile, entry, this.options.sources, this.options.captureTemplates),
        retainedLaunches: this.retainedLaunches,
        entries: this.entries,
        runtime: this.runtime,
        principalId: this.options.profile.principalId,
        assertCurrent: () => { this.options.assertWriter(); this.assertAvailable(teamId); },
        isSealed: () => this.sealed,
      },
      teamId,
      operation,
      commandId,
      raw,
      readiness
    );
  }

  executeLaunch(
    teamId: string,
    operation: RuntimeLaunchAsyncOperation,
    commandId: string,
    raw: unknown,
    readiness?: CaptureModelReadinessTransfer | LocalModelReadinessAction
  ): Promise<JsonValue>;
  executeLaunch(
    teamId: string,
    operation: RuntimeLaunchSyncOperation,
    commandId: string,
    raw: unknown,
    readiness?: CaptureModelReadinessTransfer | LocalModelReadinessAction
  ): JsonValue;
  executeLaunch(
    teamId: string,
    operation: RuntimeLaunchOperation,
    commandId: string,
    raw: unknown,
    readiness?: CaptureModelReadinessTransfer | LocalModelReadinessAction
  ): JsonValue | Promise<JsonValue>;
  executeLaunch(
    teamId: string,
    operation: RuntimeLaunchOperation,
    commandId: string,
    raw: unknown,
    readiness?: CaptureModelReadinessTransfer | LocalModelReadinessAction
  ): JsonValue | Promise<JsonValue> {
    this.assertAvailable(teamId);
    return executeRuntimeLaunch(
      {
        profile: this.options.profile,
        captureFingerprintIdentity: this.options.captureFingerprintIdentity,
        hostIncarnation: this.hostIncarnation,
        ...(this.options.modelReadiness ? { modelReadiness: this.options.modelReadiness } : {}),
        ...(this.options.sources ? { sources: this.options.sources } : {}),
        ...(this.options.captureTemplates ? { captureTemplates: this.options.captureTemplates } : {}),
        teams: this.options.teams,
        capturedTeams: this.capturedTeams,
        launches: this.launches,
        retainedLaunches: this.retainedLaunches,
        entries: this.entries,
        runtime: this.runtime,
        capture: (id, command, value, transfer) =>
          this.trackOpening(this.captures.capture(id, command, value, transfer)),
        hasCurrentCapture: (id) => this.hasCurrentCapture(id),
        isSealed: () => this.sealed,
        assertCurrent: () => { this.options.assertWriter(); this.assertAvailable(teamId); },
      },
      teamId,
      operation,
      commandId,
      raw,
      readiness
    );
  }

  async captureLaunchModelProbe(
    teamId: string,
    input: TeamModelProbeSelection,
    action: 'start' | 'read' | 'cancel',
    assertPreparationCurrent?: () => void
  ) {
    if (action !== 'cancel') { await this.initialize(); this.assertAvailable(teamId); }
    return captureRuntimeTeamModelProbeSelection(this.options, {
      capturedTeams: this.capturedTeams, launches: this.launches, entries: this.entries,
      runtime: this.runtime, retainedLaunches: this.retainedLaunches, assertPreparationCurrent,
      assertCurrent: () => {
        this.options.assertWriter();
        if (action !== 'cancel') this.assertAvailable(teamId);
        if (this.sealed) throw new TeamLaunchError('hold', 'sealed');
      },
    }, teamId, input, action);
  }

  /** Private composition evidence; this does not select current sources or expose private recipes over RPC. */
  readLaunchSourceSelections(teamId: string, launchId: string) {
    const selected = this.readRetainedLaunch(teamId, launchId);
    if (!selected) throw new TeamLaunchError('hold', 'capture-source-unavailable');
    return selected.team.capture === undefined ? [] :
      runtimeCaptureSourceSelections(runtimeCaptureSourceSchema.parse(selected.team.capture));
  }

  /** Prove original resources released before changing their saved product settings. */
  assertRosterEditable(
    teamId: string,
    members: readonly import('../team/contracts.js').TeamMember[]
  ): void {
    this.options.assertWriter();
    this.assertAvailable(teamId);
    if (this.sealed) throw new RuntimeOwnerError('hold');
    for (const { team, launch, entries } of this.retainedLaunches.values()) {
      if (team.definition.binding.teamId !== teamId) continue;
      assertRosterEditable({
        members: runtimeLaunchMembers(team, entries),
        launch,
        runtime: this.runtime,
        entries,
      });
    }
    if (members.some((row) => row.delivery) && !this.capturedTeams.has(teamId))
      throw new RuntimeOwnerError('hold');
  }

  /** Seal before awaiting provider/control cleanup, including factories still opening. */
  seal(): void {
    this.sealed = true;
    this.runtime.sealPreparations();
    this.interactionControls.seal();
    this.dirty = false;
    for (const { launch } of this.retainedLaunches.values()) launch.seal();
    for (const entry of this.entries.values()) entry.provider?.seal();
  }

  async settleTeamCommands(teamId: string): Promise<void> {
    await this.initialize();
    this.assertAvailable(teamId);
    if (this.sealed) throw new RuntimeOwnerError('hold');
    const team = this.options.teams.get(teamId);
    if (!team) throw new RuntimeOwnerError('invalid');
    await team.owner.resumeTaskCommands(this.deliveryPort());
  }

  kick(): void {
    if (this.sealed) return;
    if (!this.initialization.ready) {
      this.initializationWake ??= this.initialize().then(() => this.kick(), () => {});
      return; // The original rejected initialization remains observable to its callers and cleanup.
    }
    this.dirty = true;
    if (this.pumping) return;
    this.pumping = Promise.resolve()
      .then(async () => {
        while (this.dirty && !this.sealed) {
          this.dirty = false;
          await settleRuntimeTeamWork({
            launches: this.launches.values(), teams: this.options.teams.values(),
            entries: this.entries.values(), runtime: this.runtime, delivery: this.deliveryPort(),
            interactions: this.interactionControls, isSealed: () => this.sealed,
            memberPasses: this.memberPasses, onProgress: () => this.kick(),
            available: teamId => this.captures.available(teamId),
            settleGoal: team => this.goalWorkSync.settle(team),
          });
        }
      })
      .finally(() => {
        this.pumping = undefined;
        if (this.dirty && !this.sealed) this.kick();
      });
  }

  groupRun(teamId: string, memberName: string) {
    this.assertAvailable(teamId);
    const team = this.options.teams.get(teamId);
    const binding = team?.owner
      .crossTeamIdentity(this.options.profile.principalId)
      .members.find((member) => member.name === memberName)?.delivery;
    return readGroupRuntime({
      entry: selectCurrentGroupEntry(this.entries.values(), binding),
      read: (binding) => this.runtime.readSession(binding),
      current: (entry) => !this.sealed && this.isCurrent(entry),
    });
  }
  crossTeamActiveInputs(binding: RuntimeBinding) {
    this.assertAvailable(binding.teamId);
    const entry = this.entries.get(this.key(binding));
    if (!entry || !this.isCurrent(entry)) return [];
    const { record, attached } = this.runtime.readSession(binding);
    if (
      !attached ||
      !record ||
      record.sealed ||
      record.phase !== 'allocated' ||
      record.custody !== 'owned'
    )
      return [];
    return record.inputs
      .filter((input) => input.phase === 'claimed' || input.phase === 'consumed')
      .map((input) => structuredClone(input.intent));
  }

  readLead(teamId: string, kind: 'activity' | 'context'): JsonValue {
    return this.readViews.lead(teamId, kind);
  }

  readTeamActivity(teamId: string, kind: 'logs' | 'stats', raw: unknown): JsonValue {
    return this.readViews.activity(teamId, kind, raw);
  }

  readonly readConversation: TeamConversationReadPort = (capture, mode) => {
    this.assertAvailable(capture.binding.teamId);
    return this.readViews.conversation(capture, mode);
  };

  async execute(teamId: string, operation: string, raw: unknown, commandId?: string,
    readiness?: LocalModelReadinessAction): Promise<JsonValue> {
    await this.initialization.beforeOperation(operation);
    this.assertAvailable(teamId);
    return executeCapturedRuntimeControl(
      {
        teams: this.options.teams,
        hostIncarnation: this.hostIncarnation,
        retainedLaunches: this.retainedLaunches,
        ...(this.options.modelReadiness ? { modelReadiness: this.options.modelReadiness } : {}),
        captureProcessOrigin: entry => captureMemberProcessOrigin(this.options.profile, entry, this.options.sources, this.options.captureTemplates),
        capturedTeams: this.capturedTeams,
        entries: this.entries,
        launches: this.launches,
        runtime: this.runtime,
        interactionControls: this.interactionControls,
        principalId: this.options.profile.principalId,
        isSealed: () => this.sealed,
        assertWriter: () => { this.options.assertWriter(); this.assertAvailable(teamId); },
        kick: () => this.kick(),
        dispatchSettled: async binding => { await this.pumping; await this.memberPasses.get(this.key(binding)); },
        closeEndpoint: (entry) => this.closeEndpoint(entry),
        rekey: (before, current) => {
          this.entries.delete(this.key(before));
          this.entries.set(this.key(current.binding), current);
        },
        projection: (entry, record, binding) => this.projection(entry, record, binding),
        activityProjection: (entry, source, requested) =>
          this.activityProjection(entry, source, requested),
      },
      teamId,
      operation,
      raw,
      commandId,
      readiness
    );
  }

  assertNativeMessage(teamId: string, command: import('../team/contracts.js').TeamCommand) {
    this.assertAvailable(teamId);
    this.options.assertWriter();
    const team = this.options.teams.get(teamId);
    if (!team || this.sealed) throw new RuntimeOwnerError('hold');
    return prepareNativeSessionCommand({
      team, entries: this.entries.values(), runtime: this.runtime,
      activityEntries: entry => readEntryActivitySources(entry, this.retainedLaunches, true),
      principalId: this.options.profile.principalId,
      launch: () => this.launches.get(teamId)?.read(),
      isCurrent: entry => this.isCurrent(entry),
      assertCurrent: () => {
        this.options.assertWriter();
        if (this.sealed) throw new RuntimeOwnerError('hold');
      },
    }, command);
  }

  private activityProjection(
    entry: MemberEntry,
    source: RuntimeActivityFeed | RuntimeActivitySnapshot,
    requested?: RuntimeActivityCursor
  ): JsonValue {
    return projectRuntimeActivity({
      memberId: entry.profile.memberId,
      source,
      nativeReady: 'latest' in source && !!entry.provider?.isReady() && this.isCurrent(entry),
      ...(requested ? { requested } : {}),
    });
  }

  async close(): Promise<void> {
    this.seal();
    await closeRuntimeEntries({
      runtime: this.runtime, entries: this.entries,
      opening: new Set([...this.opening, this.runtime.settlePreparations(), this.initialization.settlePreparations()]),
      pumping: Promise.allSettled([...(this.pumping ? [this.pumping] : []), ...this.memberPasses.values()]).then(() => undefined),
      disposeWake: () => this.workSyncWake.dispose(),
      closeEndpoint: entry => this.closeEndpoint(entry),
      assertUnavailableReleased: () => {
        if (!this.initialization.ready) throw new RuntimeOwnerError('hold');
        this.captures.assertUnavailableReleased();
      },
    });
  }

  private projection(
    entry: MemberEntry,
    record: RuntimeSessionRecord | undefined,
    binding = entry.binding
  ): JsonValue {
    return projectRuntimeMember({
      entry,
      record,
      binding,
      runtime: this.runtime,
      isCurrent: () => this.isCurrent(entry),
    });
  }
  /** Trusted original trash cleanup; never registered as a Runtime RPC. */
  lifecyclePorts() {
    return createRuntimeLifecyclePorts({
      runtime: this.runtime,
      entries: this.entries,
      delivery: this.deliveryPort(),
      assertWriter: this.options.assertWriter,
      assertAvailable: binding => this.assertAvailable(binding.teamId),
      ...(this.options.modelReadiness ? { readiness: { retainedLaunches: this.retainedLaunches,
        probes: this.options.modelReadiness.probes } } : {}),
      closeEndpoint: (entry) => this.closeEndpoint(entry),
    });
  }
  preflightInput(input: Parameters<TeamInputPreflight>[0]): boolean {
    this.assertAvailable(input.binding.teamId);
    const entry = this.entries.get(this.key(input.binding));
    if (!entry) throw new RuntimeOwnerError('forbidden');
    return preflightMemberInput({ entry, storageRoot: this.options.profile.owner.storageRoot,
      input, assertCurrent: () => this.assertCurrent(entry, false) });
  }
  private deliveryPort() {
    return createRuntimeDeliveryPort(this.runtime, binding => this.assertAvailable(binding.teamId));
  }
  private key(binding: RuntimeBinding): string {
    return runtimeDigest(normalizeBinding(binding));
  }
  private isCurrent(entry: MemberEntry): boolean {
    try {
      this.assertCurrent(entry);
      return true;
    } catch {
      return false;
    }
  }
  private assertCurrent(entry: MemberEntry, requireLiveEndpoint = true): void {
    this.options.assertWriter();
    this.assertAvailable(entry.binding.teamId);
    assertCapturedRosterCurrent(entry.team, entry.profile.principalId);
    if (
      this.sealed ||
      (requireLiveEndpoint && entry.endpointExpiresAtMs !== undefined && Date.now() >= entry.endpointExpiresAtMs) ||
      !entry.team.owner.authorizeMemberBinding(entry.binding, 'dispatch')
    )
      throw new RuntimeOwnerError('forbidden');
  }
  private assertProviderAuthority(entry: MemberEntry,
    onCurrent?: Parameters<typeof readCapturedProviderAuthority>[3]): 'current' | 'roster-not-applicable' {
    this.options.assertWriter();
    this.assertAvailable(entry.binding.teamId);
    if (this.sealed ||
      (entry.endpointExpiresAtMs !== undefined && Date.now() >= entry.endpointExpiresAtMs))
      throw new RuntimeOwnerError('forbidden');
    return readCapturedProviderAuthority(entry.team, entry.profile.principalId, entry.binding, onCurrent);
  }
  private async closeEndpoint(entry: MemberEntry): Promise<void> {
    entry.endpoint?.revoke();
    await entry.endpoint?.close();
  }
}
