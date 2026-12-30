import {
  assertRuntimeMemberCurrent,
  readRuntimeProviderAuthority,
} from './runtimeControlAuthority.js';
import { installRuntimeTeamLaunchMetadata } from './retainedRuntimeCapture.js';
import { createCoordinatedRuntimeOperations } from './createRuntimeHostMethods.js';
import { settleRuntimeTeamWork } from './settleRuntimeTeamWork.js';
import { createGoalWorkSync } from './createGoalWorkSync.js';
import type {
  CaptureModelReadinessTransfer,
  LocalModelReadinessAction,
} from './prepareTeamModelReadiness.js';
import { createRuntimeNativeMemberCreation, type RetainedNativeLaunch } from './createRuntimeNativeMemberCreation.js';
import { createRuntimeWorkSyncWake } from './createRuntimeWorkSyncWake.js';
import { createRuntimeMemberProviderFactory } from './createRuntimeMemberProviderFactory.js';
import {
  captureMemberProcessOrigin,
  captureMemberLauncherSourceSelection,
} from './captureRuntimeProcessOrigin.js';
import {
  createRuntimeLifecyclePorts,
  closeRuntimeEndpoint,
  closeRuntimeEntries,
  closeRuntimeAfterSeal,
  sealRuntimeEntries,
  registerRuntimeOpening,
  hasRuntimeOpening,
} from './createRuntimeLifecyclePorts.js';
import { assertInitialRuntimeReleased } from './runtimeControlAuthority.js';
import type { RuntimeOpeningScope } from './createRuntimeLifecyclePorts.js';
import type {
  RuntimeLaunchAsyncOperation,
  RuntimeLaunchSyncOperation,
  RuntimeLaunchOperation,
} from './executeRuntimeLaunch.js';
import { createTeamContextPreparation } from './createTeamContextPreparation.js';
import { nativeSessionCommandAuthorized } from './nativeSessionCommandAdmission.js';
import { publishNativeCommandOutput } from './publishNativeCommandOutput.js';
import {
  createRuntimeTeamReadViews,
  readInitialRuntimeEditable,
} from './createRuntimeTeamReadViews.js';
import {
  canReadInitialActivityBinding,
  isRetainedActivityBinding,
} from './runtimeActivitySources.js';
import type { TeamConversationReadPort } from '../team/ownerMessageReads.js';
import { HostInteractionControls } from './HostInteractionControls.js';
import { installRuntimeTeamLaunch, createRuntimeTeamLaunch } from './createRuntimeTeamLaunch.js';
import { RuntimeTeamCaptures } from './RuntimeTeamCaptures.js';
import { RuntimeTeamInitialization } from './RuntimeTeamInitialization.js';
import type { RuntimeTeamCoordinatorOptions } from './RuntimeTeamCoordinatorOptions.js';
import { ToolEvidenceWindows } from '../evidence/ToolEvidenceWindows.js';
import { isCurrentCapturedTeam } from './savedTeamModelProbe.js';
import { assertCapturedRosterCurrent, readCapturedProviderAuthority } from './teamRoster.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { randomUUID } from 'node:crypto';

import { FileRuntimeStore } from '../adapters/runtime/FileRuntimeStore.js';
import { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import { MAX_RUNTIME_INPUT_BYTES, RuntimeOwnerError } from '../runtime/contracts.js';
import { createCoordinatedRuntimeDeliveryPort } from './runtimeDeliveryPort.js';
import { normalizeBinding, runtimeDigest } from '../runtime/identity.js';
import { recoverStopped } from './confirmedDisposeSteps.js';
import type { JsonValue } from '../contracts.js';
import type { RuntimeBinding, RuntimeSessionRecord } from '../runtime/contracts.js';
import type { HostedTeam, MemberEntry } from './MemberEntry.js';
import { readMemberProfilePairs } from './createMemberEntry.js';
import { displayCurrent, inDisplayRead } from './displayReadCache.js';
export type { HostedTeam } from './MemberEntry.js';

type RuntimeOperations = ReturnType<typeof createCoordinatedRuntimeOperations>;

/** Actual Team + Runtime + D composition, without a second input queue or native protocol parser. */
export class RuntimeTeamCoordinator {
  private readonly entries = new Map<string, MemberEntry>();
  private readonly runtime: RuntimeOwner;
  private readonly readRuntimeSiblings: (binding: RuntimeBinding) => RuntimeSessionRecord[];
  readonly operations: RuntimeOperations;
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
  constructor(private readonly options: RuntimeTeamCoordinatorOptions) {
    const store = new FileRuntimeStore(options.profile.owner.storageRoot);
    this.readRuntimeSiblings = (binding) =>
      store.fenced(binding, (transaction) => transaction.siblings());
    this.captures = new RuntimeTeamCaptures({
      profile: options.profile,
      hostIncarnation: this.hostIncarnation,
      captureFingerprintIdentity: options.captureFingerprintIdentity,
      ...(options.prepareTemplates ? { prepareTemplates: options.prepareTemplates } : {}),
      ...(options.modelReadiness ? { modelReadiness: options.modelReadiness } : {}),
      ...(options.sources ? { sources: options.sources } : {}),
      ...(options.captureTemplates ? { captureTemplates: options.captureTemplates } : {}),
      ...(options.retainedWindowsLaunch
        ? { retainedWindowsLaunch: options.retainedWindowsLaunch }
        : {}),
      teams: options.teams,
      readQualified: (binding) => this.entries.get(this.key(binding)),
      assertOriginal: () => options.assertWriter(),
      assertCurrent: () => {
        options.assertWriter();
        if (this.sealed) throw new TeamLaunchError('hold', 'sealed');
      },
      readRuntimeSiblings: this.readRuntimeSiblings,
      install: (team, entries, mode, liveReadinessCapture, initialCaptureCommandId) =>
        installRuntimeTeamLaunch(
          this.launchOptions(),
          team,
          entries,
          mode === 'activate',
          mode === 'prepare',
          liveReadinessCapture,
          initialCaptureCommandId
        ),
      installMetadata: (team, _observations, active) =>
        installRuntimeTeamLaunchMetadata(
          {
            ...this.launchOptions(),
            inventory: this.captures,
          },
          team,
          active,
          createRuntimeTeamLaunch
        ),
    });
    this.initialization = new RuntimeTeamInitialization({
      profile: options.profile,
      teams: options.teams,
      captures: this.captures,
      entries: this.entries,
      install: (team, entries) =>
        installRuntimeTeamLaunch(this.launchOptions(), team, entries, true),
      assertCurrent: () => {
        options.assertWriter();
        if (this.sealed) throw new RuntimeOwnerError('hold');
      },
      recoverStopped: () => recoverStopped(this.runtime, this.captures, options.assertWriter),
      ...(options.initializeSources ? { prepareSources: options.initializeSources } : {}),
    });
    this.runtime = new RuntimeOwner({
      store,
      maxInputBytes: MAX_RUNTIME_INPUT_BYTES,
      maxQueuedInputBytes: MAX_RUNTIME_INPUT_BYTES,
      inputPreflight: (input) => this.preflightInput(input),
      checkpoints: store,
      events: store,
      profileId: options.profile.owner.profileId,
      hostIncarnation: this.hostIncarnation,
      driverFactory: createRuntimeMemberProviderFactory({
        entries: this.entries,
        captureFingerprintIdentity: options.captureFingerprintIdentity,
        captureLauncherSource: (entry) =>
          captureMemberLauncherSourceSelection(options.profile, entry, options.sources),
        assertWriter: () => options.assertWriter(),
        assertProviderAuthority: (entry, onCurrent) =>
          this.assertProviderAuthority(entry, onCurrent),
        captureProcessOrigin: (entry) =>
          captureMemberProcessOrigin(
            options.profile,
            entry,
            options.sources,
            options.captureTemplates
          ),
        storageRoot: options.profile.owner.storageRoot,
        ...(options.profile.runtime?.members
          ? { initialRuntimeMembers: options.profile.runtime.members }
          : {}),
        readInitialRuntimeObservations: () => this.readInitialRuntimeObservations(),
        profileId: options.profile.owner.profileId,
        principalId: options.profile.principalId,
        hostIncarnation: this.hostIncarnation,
        windows: this.evidenceWindows,
        ...(options.modelReadiness ? { modelReadiness: options.modelReadiness } : {}),
        readinessLaunch: (entry) =>
          this.retainedLaunches.get(
            runtimeDigest({
              teamId: entry.binding.teamId,
              launchId: entry.binding.runId,
            })
          )?.launch,
        ...(options.processCustody ? { processCustody: options.processCustody } : {}),
        ...(options.retainedWindowsLaunch
          ? { retainedWindowsLaunch: options.retainedWindowsLaunch }
          : {}),
        ...(options.createProvider ? { createProvider: options.createProvider } : {}),
        ...(options.promptSuggestionProviders?.length && options.onPromptSuggestion
          ? {
              promptSuggestionProviders: options.promptSuggestionProviders,
              onPromptSuggestion: options.onPromptSuggestion,
            }
          : {}),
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
              captureFingerprintIdentity: options.captureFingerprintIdentity,
              ...(options.prepareTemplates ? { prepareTemplates: options.prepareTemplates } : {}),
              ...(options.captureTemplates ? { captureTemplates: options.captureTemplates } : {}),
              captureRuntimeTransport: reference => options.modelReadiness?.captureRuntimeTransport?.(reference),
              retainedLaunches: this.retainedLaunches,
              entries: this.entries,
              runtime: this.runtime,
              ...(options.retainedWindowsLaunch
                ? { retainedWindowsLaunch: options.retainedWindowsLaunch }
                : {}),
              ...(options.nativeMemberModelPreflight
                ? { preflight: options.nativeMemberModelPreflight }
                : {}),
              assertCurrent: () => {
                options.assertWriter();
                if (this.sealed) throw new RuntimeOwnerError('hold');
              },
              trackOpening: (pending, scope) => this.trackOpening(pending, scope),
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
        readLineageCheckpoint: (...args) => this.runtime.readLineageCheckpoint(...args),
        observe: (...args) => this.runtime.observeProviderActivity(...args),
        observeProcessOutput: (binding, config, observation, assertAuthority) =>
          this.runtime.observeProcessOutput(binding, config, observation, assertAuthority),
        onProgress: (entry) => {
          try {
            if (!this.sealed) publishNativeCommandOutput(entry, this.runtime);
          } catch {
            /* Original output remains recoverable. */
          }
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
        if (!entry) {
          if (action !== 'read' && action !== 'control') return false;
          const original = options.teams.get(binding.teamId);
          return (
            !!original &&
            ((intent
              ? original.owner.authorizeDeliveryIntent(intent, action)
              : original.owner.authorizeRuntimeAccess(
                  options.profile.principalId,
                  binding,
                  action
                )) ||
              (!intent &&
                action === 'read' &&
                (original.owner.hasRuntimeCapture(options.profile.principalId, binding) ||
                  canReadInitialActivityBinding(
                    binding,
                    this.captures.readInitialRuntimeObservations(binding.teamId),
                    this.retainedLaunches,
                    options.profile.principalId
                  ))))
          );
        }
        // A prepared V1 selected-file credential cannot regain authority after revocation.
        // Reject only unclaimed dispatch work; Runtime owns the durable transition.
        if (action === 'dispatch' && entry.provider?.selectedFileCredentialLost?.()) return false;
        if (
          intent &&
          (action === 'admit' || action === 'dispatch') &&
          !this.goalWorkSync.authorizeWorkspace(entry, intent, readMemberHistory)
        )
          return false;
        if (intent)
          return (
            entry.team.owner.authorizeDeliveryIntent(intent, action) &&
            ((action !== 'admit' && action !== 'dispatch') ||
              nativeSessionCommandAuthorized(entry, intent))
          );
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
      teams: options.teams,
      principalId: options.profile.principalId,
      entries: this.entries,
      launches: this.launches,
      retainedLaunches: this.retainedLaunches,
      readObservations: (teamId, launchId) => this.captures.readObservations(teamId, launchId),
      runtime: this.runtime,
      assertWriter: () => options.assertWriter(),
      assertAvailable: (teamId) => this.assertAvailable(teamId),
      isCurrent: (entry) => this.isCurrent(entry),
      isSealed: () => this.sealed,
    });
    this.goalWorkSync = createGoalWorkSync({
      entries: this.entries,
      readRuntime: (binding) => this.runtime.readCapturedSession(binding),
      ownerStorageRoot: options.profile.owner.storageRoot,
      ...(options.profile.runtime?.members
        ? { initialRuntimeMembers: options.profile.runtime.members }
        : {}),
      readInitialRuntimeObservations: () => this.readInitialRuntimeObservations(),
      delivery: () => this.deliveryPort(),
      isCurrent: (entry) => this.isCurrent(entry),
      isSealed: () => this.sealed,
      assertWriter: () => options.assertWriter(),
      onProgress: () => this.kick(),
    });
    this.workSyncWake = createRuntimeWorkSyncWake({
      entries: this.entries,
      isCurrent: (entry) => this.isCurrent(entry),
      isSealed: () => this.sealed,
      settleGoal: (entry) => {
        this.kick();
        return this.goalWorkSync.settle(entry.team);
      },
    });
    this.interactionControls = new HostInteractionControls({
      runtime: this.runtime,
      principalId: options.profile.principalId,
      assertCurrent: (entry) => this.assertCurrent(entry),
      kick: () => this.kick(),
    });
    const currentPumping = () => this.pumping;
    this.operations = createCoordinatedRuntimeOperations({
      options,
      hostIncarnation: this.hostIncarnation,
      entries: this.entries,
      capturedTeams: this.capturedTeams,
      retainedLaunches: this.retainedLaunches,
      launches: this.launches,
      runtime: this.runtime,
      captures: this.captures,
      initialization: this.initialization,
      interactionControls: this.interactionControls,
      get pumping() {
        return currentPumping();
      },
      memberPasses: this.memberPasses,
      initialize: () => this.initialize(),
      assertAvailable: (teamId) => this.assertAvailable(teamId),
      assertCurrent: (entry, requireLiveEndpoint) => this.assertCurrent(entry, requireLiveEndpoint),
      isCurrent: (entry) => this.isCurrent(entry),
      isSealed: () => this.sealed,
      hasCurrentCapture: (teamId) => this.hasCurrentCapture(teamId),
      initialRuntimeEditable: (teamId, exclude) => this.initialRuntimeEditable(teamId, exclude),
      assertRosterEditable: (teamId, members, exclude) =>
        this.assertRosterEditable(teamId, members, exclude),
      trackOpening: (work, scope) => this.trackOpening(work, scope),
      key: (binding) => this.key(binding),
      kick: () => this.kick(),
      closeEndpoint: closeRuntimeEndpoint,
      projection: (entry, record, binding) => this.readViews.projection(entry, record, binding),
      activityProjection: (entry, source, requested) =>
        this.readViews.activityProjection(entry, source, requested),
    });
    this.initialization.prepare();
    this.initialization.finish();
  }

  initialize(): Promise<void> {
    return this.initialization.initialize();
  }
  readInitialRuntimeObservations() {
    return this.captures.readInitialRuntimeObservations();
  }

  private assertAvailable(teamId: string): void {
    this.initialization.assertReady();
    this.captures.assertAvailable(teamId);
  }

  private launchOptions(): Parameters<typeof installRuntimeTeamLaunch>[0] {
    return {
      profile: this.options.profile,
      runtime: this.runtime,
      hostIncarnation: this.hostIncarnation,
      ...(this.options.sources ? { sources: this.options.sources } : {}),
      ...(this.options.captureTemplates ? { captureTemplates: this.options.captureTemplates } : {}),
      registry: this.entries,
      readRuntimeSiblings: this.readRuntimeSiblings,
      retainedLaunches: this.retainedLaunches,
      capturedTeams: this.capturedTeams,
      launches: this.launches,
      ...(this.options.modelReadiness ? { modelReadiness: this.options.modelReadiness } : {}),
      isCurrent: (entry) => this.isCurrent(entry),
      isSealed: () => this.sealed,
      assertWriter: () => this.options.assertWriter(),
      trackOpening: (pending, scope) => this.trackOpening(pending, scope),
      onProgress: () => this.kick(),
    };
  }

  hasCurrentCapture(teamId: string): boolean {
    this.assertAvailable(teamId);
    return isCurrentCapturedTeam(this.capturedTeams.get(teamId));
  }

  private initialRuntimeEditable(teamId: string, exclude?: Promise<unknown>): boolean {
    return readInitialRuntimeEditable(
      {
        profile: this.options.profile,
        teams: this.options.teams,
        capturedTeams: this.capturedTeams,
        retainedLaunches: this.retainedLaunches,
        runtime: this.runtime,
        assertWriter: () => this.options.assertWriter(),
        assertAvailable: (id) => this.assertAvailable(id),
        isSealed: () => this.sealed,
        hasOpening: (id, omitted) => hasRuntimeOpening(this.opening, id, omitted),
        assertInitialRuntimeReleased,
      },
      teamId,
      exclude
    );
  }

  goalIntake(teamId: string, recipientName: string) {
    return this.goalWorkSync.intake(teamId, recipientName);
  }
  goalAvailable(teamId: string): boolean {
    return this.goalWorkSync.available(teamId);
  }
  goalReadyFor(teamId: string, action: string, goals: import('../team/TeamGoals.js').TeamGoals): boolean {
    return this.goalWorkSync.readyFor(teamId, action, goals);
  }

  readLaunchAdmission(teamId: string, launchId: string, commandId: string) {
    return this.readViews.launchAdmission(teamId, launchId, commandId);
  }

  readModelReadinessCapture(
    teamId: string,
    input: Parameters<TeamLaunchOwner['readModelReadinessCapture']>[0]
  ) {
    return this.readViews.modelReadinessCapture(teamId, input);
  }

  executeLiveRoster(...args: Parameters<RuntimeOperations['executeLiveRoster']>) {
    return this.operations.executeLiveRoster(...args);
  }
  executeMemberAction(...args: Parameters<RuntimeOperations['executeMemberAction']>) {
    return this.operations.executeMemberAction(...args);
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
    return this.operations.executeLaunch(teamId, operation, commandId, raw, readiness);
  }
  captureLaunchModelProbe(...args: Parameters<RuntimeOperations['captureLaunchModelProbe']>) {
    return this.operations.captureLaunchModelProbe(...args);
  }
  execute(...args: Parameters<RuntimeOperations['execute']>) {
    return this.operations.execute(...args);
  }
  assertNativeMessage(...args: Parameters<RuntimeOperations['assertNativeMessage']>) {
    return this.operations.assertNativeMessage(...args);
  }
  preflightInput(...args: Parameters<RuntimeOperations['preflightInput']>) {
    return this.operations.preflightInput(...args);
  }
  prepareInput(...args: Parameters<RuntimeOperations['prepareInput']>) {
    return this.operations.prepareInput(...args);
  }

  private trackOpening<T>(
    work: Promise<T> | ((pending: Promise<T>) => Promise<T>),
    scope?: RuntimeOpeningScope
  ): Promise<T> {
    return registerRuntimeOpening(this.opening, work, scope);
  }

  /** Private composition evidence; this does not select current sources or expose private recipes over RPC. */
  readLaunchSourceSelections(teamId: string, launchId: string) {
    return this.readViews.launchSourceSelections(teamId, launchId);
  }

  /** Prove original resources released before changing their saved product settings. */
  assertRosterEditable(
    teamId: string,
    members: readonly import('../team/contracts.js').TeamMember[],
    excludeOpening?: Promise<unknown>
  ): void {
    this.captures.assertRosterReleased({
      teamId,
      members,
      retainedLaunches: this.retainedLaunches,
      runtime: this.runtime,
      opening: this.opening,
      isCaptured: this.capturedTeams.has(teamId),
      ...(excludeOpening ? { excludeOpening } : {}),
      assertCurrent: () => {
        this.options.assertWriter();
        this.assertAvailable(teamId);
        if (this.sealed) throw new RuntimeOwnerError('hold');
      },
    });
  }

  /** Seal before awaiting provider/control cleanup, including factories still opening. */
  seal(): void {
    this.sealed = true;
    this.runtime.sealPreparations();
    this.interactionControls.seal();
    this.dirty = false;
    sealRuntimeEntries(this.retainedLaunches.values(), this.entries.values());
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
      this.initializationWake ??= this.initialize().then(
        () => this.kick(),
        () => {}
      );
      return; // The original rejected initialization remains observable to its callers and cleanup.
    }
    this.dirty = true;
    if (this.pumping) return;
    this.pumping = Promise.resolve()
      .then(async () => {
        while (this.dirty && !this.sealed) {
          this.dirty = false;
          await settleRuntimeTeamWork({
            launches: this.launches,
            teams: this.options.teams.values(),
            entries: this.entries.values(),
            runtime: this.runtime,
            delivery: this.deliveryPort(),
            interactions: this.interactionControls,
            isSealed: () => this.sealed,
            memberPasses: this.memberPasses,
            onProgress: () => this.kick(),
            available: (teamId) => this.captures.available(teamId),
            settleGoal: async (team) => {
              await this.operations.prepareGoalEvidence(team);
              await this.goalWorkSync.settle(team);
            },
          });
        }
      })
      .finally(() => {
        this.pumping = undefined;
        if (this.dirty && !this.sealed) this.kick();
      });
  }

  groupRun(teamId: string, memberName: string) {
    return this.readViews.groupRun(teamId, memberName);
  }

  crossTeamActiveInputs(binding: RuntimeBinding) {
    return this.readViews.crossTeamActiveInputs(binding);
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

  async close(): Promise<void> {
    const originalBindings: RuntimeBinding[] = [];
    let inventoryComplete = true;
    try {
      const original = this.captures.readOriginalRuntimeBindings();
      originalBindings.push(...original.bindings);
      inventoryComplete = original.complete;
    } catch {
      inventoryComplete = false;
    }
    await closeRuntimeAfterSeal(() => this.seal(), () => closeRuntimeEntries({
      runtime: this.runtime,
      entries: this.entries,
      originalBindings,
      opening: new Set([
        ...this.opening,
        this.runtime.settlePreparations(),
        this.initialization.settlePreparations(),
        ...[...this.retainedLaunches.values()].map(({ launch }) => launch.settlePreparations()),
      ]),
      pumping: Promise.allSettled([
        ...(this.pumping ? [this.pumping] : []),
        ...this.memberPasses.values(),
      ]).then(() => undefined),
      disposeWake: () => this.workSyncWake.dispose(),
      closeEndpoint: closeRuntimeEndpoint,
      assertUnavailableReleased: () => {
        if (!this.initialization.ready || !inventoryComplete) throw new RuntimeOwnerError('hold');
        this.captures.assertUnavailableReleased();
      },
    }));
  }

  /** Trusted original trash cleanup; never registered as a Runtime RPC. */
  lifecyclePorts() {
    return createRuntimeLifecyclePorts({
      runtime: this.runtime,
      entries: this.entries,
      delivery: this.deliveryPort(),
      assertWriter: this.options.assertWriter,
      assertAvailable: (binding) => this.assertAvailable(binding.teamId),
      ...(this.options.modelReadiness
        ? {
            readiness: {
              retainedLaunches: this.retainedLaunches,
              probes: this.options.modelReadiness.probes,
            },
          }
        : {}),
      closeEndpoint: closeRuntimeEndpoint,
    });
  }
  private deliveryPort() {
    return createCoordinatedRuntimeDeliveryPort({
      runtime: this.runtime,
      teams: this.options.teams,
      assertAvailable: (teamId) => this.assertAvailable(teamId),
      assertWriter: this.options.assertWriter,
      isSealed: () => this.sealed,
      prepareInput: (input, original) => this.prepareInput(input, original),
    });
  }

  private key(binding: RuntimeBinding): string {
    return runtimeDigest(normalizeBinding(binding));
  }
  private isCurrent(entry: MemberEntry): boolean {
    try {
      if (!inDisplayRead()) this.assertCurrent(entry);
      else {
        // Display polling reuses a recent full verdict; the cheap prelude is always fresh.
        if (this.sealed) return false;
        this.options.assertWriter();
        this.assertAvailable(entry.binding.teamId);
        const check = () => this.assertCurrent(entry);
        return displayCurrent(entry, 'runtime-member', check, entry.endpointExpiresAtMs);
      }
      return true;
    } catch {
      return false;
    }
  }
  private assertCurrent(entry: MemberEntry, requireLiveEndpoint = true): void {
    return assertRuntimeMemberCurrent(this.authorityPorts(), entry, requireLiveEndpoint);
  }
  private assertProviderAuthority(
    entry: MemberEntry,
    onCurrent?: Parameters<typeof readCapturedProviderAuthority>[3]
  ): 'current' | 'roster-not-applicable' {
    return readRuntimeProviderAuthority(this.authorityPorts(), entry, onCurrent);
  }
  private authorityPorts() {
    return {
      options: this.options,
      assertAvailable: (teamId: string) => this.assertAvailable(teamId),
      isSealed: () => this.sealed,
      readMemberProfilePairs,
      assertCapturedRosterCurrent,
      readCapturedProviderAuthority,
    };
  }
}
