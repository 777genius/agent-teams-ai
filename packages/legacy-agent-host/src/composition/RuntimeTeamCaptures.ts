import { bracketedCheck } from '../adapters/fs/verificationPass.js';
import {
  captureRuntimeAccountTemplateView,
  runtimeAccountTemplateProfileIdForRecipe,
  selectedRuntimeAccountTemplateView,
} from './runtimeAccountTemplateView.js';
import { assertRuntimeRosterReleased } from './runtimeControlAuthority.js';
import { z } from 'zod';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { managementValuesEqual } from '../management/identity.js';
import { runtimeDigest } from '../runtime/identity.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import {
  createRuntimeMetadataInventory,
  createCapturedRuntimePreparation,
} from './RuntimeTeamInitialization.js';
import type {
  RuntimeOriginalInventory,
  RuntimeTeamCaptureOptions,
} from './RuntimeTeamInitialization.js';
import { prepareRuntimeCaptureProfiles } from './createRuntimeTeamLaunch.js';
import {
  resolveRuntimeSelectedPreparation,
  isRuntimeInventoryActive,
  isNativeRuntimeSuccessor,
} from './resolveRuntimeControlEntry.js';
import { hasRuntimeOpening, prepareCapturedRuntimeEntries } from './createRuntimeLifecyclePorts.js';
import { assertUnavailableRuntimeReleased } from './runtimeControlAuthority.js';
import { restoreNativeRuntimeEntries } from './restoreNativeRuntimeEntries.js';
import { restoreLiveRosterRuntimeEntries } from './captureLiveRosterMember.js';
import {
  readRuntimeCaptureRecord,
  createRuntimeCaptureRecordReader,
  assertRuntimeCaptureRecordScope,
  readRuntimeCaptureSourceOriginal,
  readOriginalRuntimeBindings as readOriginalBindings,
  assertInitialRuntimeInventory,
} from './retainedRuntimeCapture.js';
import type { RuntimeCaptureSource } from './runtimeCaptureSource.js';
import { effectId } from '../team/identity.js';
import { prepareWorktreeLaunch } from '../team-launch/worktreePreparation.js';
import { prepareReadinessCapture } from '../team-launch/launchReadiness.js';
import { captureLaunchModelReadiness } from './prepareTeamModelReadiness.js';
import type { CaptureModelReadinessTransfer } from './prepareTeamModelReadiness.js';
import type { LiveReadinessCapture } from '../team-launch/launchReadiness.js';
import { prepareCapturedRuntimeMcpRecipes } from './capturedRuntimeMcpRecipes.js';
import {
  hasRuntimeWorktrees,
  runtimeWorktreeGit,
  planRuntimeWorktrees,
  materializeRuntimeWorktrees,
} from './runtimeWorktreeCapture.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import {
  capturedTeam,
  runtimeCaptureSourceSchema,
  runtimeCaptureMaterialSchema,
  runtimeCaptureRegistration,
  runtimeCaptureBaseRecipes,
  runtimeCaptureRecipeCandidates,
} from './runtimeCaptureSource.js';
import type {
  HostedTeam,
  MemberEntry,
  RuntimeMemberObservation,
  RuntimeMemberPreparation,
} from './MemberEntry.js';
import type { TeamRuntimeCapture } from '../team/runtimeRegistrationContracts.js';

const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !value.includes('\0'));
export const captureTeamRuntimeSchema = z.object({ rosterCommandId: id }).strict();
export type { RuntimeOriginalInventory } from './RuntimeTeamInitialization.js';

/** Reuses Team's registration receipt and the existing immutable launch record; no native effects. */
export class RuntimeTeamCaptures {
  private readonly unavailable = new Map<string, readonly TeamRuntimeCapture[]>();
  private prepared = false;
  private readonly originals: RuntimeOriginalInventory[] = [];
  constructor(private readonly options: RuntimeTeamCaptureOptions) {}
  /** Startup retains actual original inventory without a template, source or material derivation. */
  initializeMetadata(): void {
    if (this.prepared) return;
    this.options.assertCurrent();
    const next = createRuntimeMetadataInventory({
      ...this.options,
      readRecord: (team, launchId) =>
        team.owner.withLaunchAuthority(
          this.options.profile.principalId,
          'read',
          (_revision, original) =>
            readRuntimeCaptureRecord(
              { directory: this.store(team).directory, read: original.read },
              launchId
            )
        ),
      assertRecordScope: assertRuntimeCaptureRecordScope,
      readSource: (team, registration) => this.source(team, registration),
      capturedPreparation: (base, team, registration, memberId) =>
        this.capturedPreparation(base, team, registration, memberId),
    });
    this.originals.push(...next);
    this.prepared = true;
  }

  prepareRestore(): void {
    this.initializeMetadata();
  }

  private rows(original: RuntimeOriginalInventory): RuntimeMemberPreparation[] {
    const options = {
      ...this.options,
      team: original.team,
      assertCurrent: this.options.assertOriginal,
    };
    return [
      ...original.rows,
      ...restoreNativeRuntimeEntries(options),
      ...restoreLiveRosterRuntimeEntries(options),
    ];
  }

  private originalsFor(
    teamId?: string,
    launchId?: string,
    initialOnly = false
  ): RuntimeOriginalInventory[] {
    this.options.assertOriginal();
    this.initializeMetadata();
    return this.originals.filter(
      (original) =>
        (!initialOnly || original.initial) &&
        (teamId === undefined || original.team.definition.binding.teamId === teamId) &&
        (launchId === undefined ||
          (original.team.launchId ?? original.team.definition.scope.runId) === launchId)
    );
  }

  readObservations(teamId: string, launchId?: string): readonly RuntimeMemberObservation[] {
    return this.originalsFor(teamId, launchId).flatMap((original) => {
      const observations = this.rows(original).map((row) => row.observation);
      if (original.initial)
        assertInitialRuntimeInventory({ ...this.options, team: original.team, observations });
      return observations;
    });
  }

  /** Keep all member captures before any final close; witnesses never outlive this invocation. */
  assertOriginals(teamId: string, launchId: string): void {
    const closing = this.originalsFor(teamId, launchId).flatMap((original) => {
      const observations = this.rows(original).map(
        (row) => row.captureOriginal?.() ?? row.observation
      );
      if (original.initial)
        assertInitialRuntimeInventory({ ...this.options, team: original.team, observations });
      return observations.map((observation) => () => observation.assertOriginal());
    });
    for (const close of closing) close();
  }
  readOriginalRuntimeBindings() {
    return readOriginalBindings(this.options);
  }

  /** Active metadata selection does not require or publish a Launch record. */
  readActiveTeam(teamId: string): HostedTeam | undefined {
    this.options.assertOriginal();
    this.initializeMetadata();
    const select = () =>
      this.originals.filter(
        (original) => original.team.definition.binding.teamId === teamId && this.active(original)
      );
    const selected = select();
    this.options.assertOriginal();
    const current = select();
    if (
      selected.length > 1 ||
      current.length !== selected.length ||
      current.some((original, index) => original !== selected[index])
    )
      throw new RuntimeOwnerError('hold');
    this.options.assertOriginal();
    return selected[0]?.team;
  }

  readInitialRuntimeObservations(teamId?: string): readonly RuntimeMemberObservation[] {
    return this.originalsFor(teamId, undefined, true).flatMap(
      (original) => original.readInitial?.() ?? []
    );
  }

  private active(original: RuntimeOriginalInventory): boolean {
    return isRuntimeInventoryActive(
      {
        teams: this.options.teams,
        principalId: this.options.profile.principalId,
        originals: this.originals,
        nativeSuccessor: (team, registration) => this.nativeSuccessor(team, registration),
      },
      original
    );
  }

  async prepareSelected(input: {
    teamId: string;
    launchId?: string;
    memberIds?: readonly string[];
    assertPreparationCurrent(): void;
    onPrepared?(entries: readonly MemberEntry[]): void;
    initialCaptureCommandId?: string;
  }): Promise<{ team: HostedTeam; entries: MemberEntry[] }> {
    this.initializeMetadata();
    return resolveRuntimeSelectedPreparation(
      {
        ...this.options,
        originals: this.originals,
        active: (original) => this.active(original),
        store: (team) => this.store(team),
        rows: (original) => this.rows(original),
        record: readRuntimeCaptureRecord,
        install: (team, entries, mode, initialCaptureCommandId) =>
          this.options.install(team, entries, mode, undefined, initialCaptureCommandId),
      },
      input
    );
  }

  available(teamId: string): boolean {
    return !this.unavailable.has(teamId);
  }

  assertAvailable(teamId: string): void {
    if (!this.available(teamId)) throw new RuntimeOwnerError('hold');
  }
  restore(): void {
    this.initializeMetadata();
    for (const original of this.originals) {
      const teamId = original.team.definition.binding.teamId;
      if (!this.available(teamId)) continue;
      try {
        this.options.installMetadata(
          original.team,
          this.rows(original).map((row) => row.observation),
          this.active(original)
        );
      } catch (error) {
        if (!(error instanceof TeamLaunchError) || error.reason !== 'initial-custody-incomplete')
          throw error;
        this.unavailable.set(
          teamId,
          original.team.owner.runtimeCaptures(this.options.profile.principalId)
        );
      }
    }
  }

  /** Aggregate release uses the actual original launches and Runtime owner, without profile derivation. */
  assertRosterReleased(input: Parameters<typeof assertRuntimeRosterReleased>[1]): void {
    return assertRuntimeRosterReleased(
      {
        options: this.options,
        store: (team) => this.store(team),
        hasRuntimeOpening,
        readRuntimeCaptureRecord,
        assertRuntimeCaptureRecordScope,
      },
      input
    );
  }

  /** Read original debt only. A missing profile never grants cleanup or creates an empty Runtime record. */
  assertUnavailableReleased(): void {
    assertUnavailableRuntimeReleased({
      unavailable: this.unavailable,
      teams: this.options.teams,
      store: (team) => this.store(team),
      record: readRuntimeCaptureRecord,
      assertRecordScope: assertRuntimeCaptureRecordScope,
      source: (team, registration) => this.source(team, registration),
      readRuntimeSiblings: this.options.readRuntimeSiblings,
    });
  }

  async capture(
    teamId: string,
    commandId: string,
    raw: unknown,
    readiness?: CaptureModelReadinessTransfer,
    excludeOpening?: Promise<unknown>
  ): Promise<string> {
    const admittedAt = Date.now();
    const defaultOpenCodeTemplate = this.options.profile.runtime?.providerTemplates?.find(
      (row) => row.provider === 'opencode'
    );
    const defaultAccountProfileId =
      defaultOpenCodeTemplate?.provider === 'opencode'
        ? runtimeAccountTemplateProfileIdForRecipe(this.options.profile, defaultOpenCodeTemplate)
        : undefined;
    const selectedAccountProfileId =
      readiness && 'kind' in readiness && readiness.kind === 'create'
        ? readiness.input.managementProfileId ?? defaultAccountProfileId
        : defaultAccountProfileId;
    const accountView = selectedAccountProfileId
      ? selectedRuntimeAccountTemplateView(
          captureRuntimeAccountTemplateView(this.options.profile, selectedAccountProfileId).profile
        )
      : undefined;
    accountView?.assertCurrent();
    const captureProfile = accountView?.profile ?? this.options.profile;
    const captureOptions = { ...this.options, profile: captureProfile,
      ...(accountView && this.options.prepareTemplates ? { prepareTemplates:
        ((providers, current, descriptor) => this.options.prepareTemplates!(providers, current, descriptor, accountView)) as NonNullable<typeof this.options.prepareTemplates> } : {}),
    };
    id.parse(commandId);
    const input = captureTeamRuntimeSchema.parse(raw),
      team = this.options.teams.get(teamId);
    if (!team) throw new TeamLaunchError('invalid', 'team');
    this.assertAvailable(teamId);
    const operator = this.options.profile.principalId;
    team.owner.withLaunchAuthority(operator, 'control', () => undefined);
    const initial = team.owner.withLaunchAuthority(operator, 'read', (_revision, original) =>
      readRuntimeCaptureRecord(
        { directory: this.store(team).directory, read: original.read },
        team.definition.scope.runId
      )
    );
    assertRuntimeCaptureRecordScope(team, initial);
    if (initial?.definition.initialCaptureCommandId === commandId)
      throw new TeamLaunchError('conflict', 'capture-command');
    const prior = team.owner.runtimeCaptures(operator).find((row) => row.commandId === commandId);
    if (prior) {
      // A repeated capture cannot regain the first invocation's continuation after an uncertain ACK.
      const store = this.store(team),
        retained = readRuntimeCaptureRecord(store, prior.launchId);
      if (retained?.readiness?.capture)
        team.owner.withLaunchAuthority(operator, 'control', () =>
          store.write(`launches/${runtimeDigest(prior.launchId)}.json`, {
            ...retained,
            readiness: {
              ...retained.readiness,
              capture: { ...retained.readiness!.capture!, phase: 'retired' },
            },
          })
        );
      const source = this.source(team, prior);
      if (source.rosterCommandId !== input.rosterCommandId)
        throw new TeamLaunchError('conflict', 'capture-command');
      // Registration replay rechecks current admin authority and the exact original payload.
      team.owner.registerRuntime(
        operator,
        runtimeCaptureRegistration(team, source),
        excludeOpening
      );
      this.restoreCapture(
        team,
        prior,
        team.owner.runtimeCapture(operator)?.launchId === prior.launchId ||
          this.nativeSuccessor(team, prior)
      );
      return prior.launchId;
    }
    const saved = team.connection.lookupRoster(input.rosterCommandId);
    const roster = team.connection.readRoster();
    if (!saved || saved.revision !== roster.revision)
      throw new TeamLaunchError('conflict', 'capture-source-revision');
    const store = this.store(team),
      launchId = effectId('team-launch', teamId, commandId),
      readRecord = createRuntimeCaptureRecordReader(launchId);
    const original = readRecord(store);
    if (original?.readiness?.capture?.phase === 'capturing') {
      team.owner.withLaunchAuthority(operator, 'control', () =>
        store.write(`launches/${runtimeDigest(launchId)}.json`, {
          ...original,
          readiness: {
            ...original.readiness,
            capture: { ...original.readiness!.capture!, phase: 'retired' },
          },
        })
      );
      throw new TeamLaunchError('hold', 'capture-readiness-continuation-lost');
    }
    if (original?.readiness?.capture?.phase === 'retired')
      throw new TeamLaunchError('hold', 'capture-readiness-retired');
    const seed = original
      ? runtimeCaptureSourceSchema.parse(
          original.worktreePreparation?.intent ?? original.definition.capture
        )
      : runtimeCaptureMaterialSchema.parse({
          commandId,
          rosterCommandId: input.rosterCommandId,
          configurationRevision: roster.revision,
          savedSettings: roster.savedSettings,
          members: roster.members.map((member) => ({
            memberId: member.memberId,
            name: member.name,
            role: member.role,
            settings: member.settings,
          })),
        });
    if (
      seed.commandId !== commandId ||
      seed.rosterCommandId !== input.rosterCommandId ||
      seed.configurationRevision !== roster.revision
    )
      throw new TeamLaunchError('conflict', 'capture-source-revision');
    const expectedAdmission =
      original?.worktreePreparation?.admission ??
      team.owner.assertRuntimeRegistration(
        operator,
        runtimeCaptureRegistration(team, seed),
        excludeOpening
      );
    readRecord.beginSources(original ? runtimeCaptureSourceSchema.parse(seed) : undefined);
    const capturedScope = structuredClone(team.definition.scope),
      owner = team.owner;
    // Inside a check bracket an identical repeat is closed by the bracket (withCheckBracket).
    const stable = () => bracketedCheck(stable, () => {
      this.options.assertOriginal();
      accountView?.assertCurrent();
      if (team.owner !== owner || !managementValuesEqual(team.definition.scope, capturedScope))
        throw new TeamLaunchError('hold', 'capture-owner-changed');
      readRecord.assertSources(store, team);
    });
    const readAuthority = () =>
      team.owner.withLaunchAuthority(operator, 'control', (revision, original) => ({
        revision,
        state: structuredClone(original.read('state.json')),
      }));
    let synchronousAuthority: ReturnType<typeof readAuthority> | undefined;
    const assertAuthority = () => {
      this.options.assertCurrent();
      stable();
      this.assertAvailable(teamId);
      if (
        synchronousAuthority
          ? !managementValuesEqual(readAuthority(), synchronousAuthority)
          : team.connection.readRoster().revision !== seed.configurationRevision ||
            team.owner.assertRuntimeRegistration(
              operator,
              runtimeCaptureRegistration(team, seed),
              excludeOpening
            ) !== expectedAdmission
      )
        throw new TeamLaunchError('hold', 'capture-authority-changed');
      const retained = readRecord(store)?.readiness?.capture;
      if (retained && (retained.phase === 'retired' || Date.now() >= retained.cutoff))
        throw new TeamLaunchError('hold', 'capture-readiness-expired');
    };
    const readIntent = () => {
      stable();
      const retained = readRecord(store);
      if (!retained) throw new TeamLaunchError('hold', 'capture-record');
      return runtimeCaptureSourceSchema.parse(
        retained.worktreePreparation?.intent ?? retained.definition.capture
      );
    };
    let prepared = await prepareRuntimeCaptureProfiles({
      ...captureOptions,
      team,
      source: seed,
      mode: 'model-preflight',
      ...(original ? { readOriginal: readIntent } : {}),
      assertStableOriginal: stable,
      assertPreparationCurrent: assertAuthority,
    });
    let intent = prepared.source;
    if (!readRecord.matchesSource(intent)) readRecord.expectSource(structuredClone(intent));
    const assertCurrent = () => {
      // A preparation guard built on assertAuthority runs it first; never repeat it back to back.
      if (prepared.preparationGuard !== assertAuthority) assertAuthority();
      prepared.assertPreparationCurrent();
    };
    const withCaptureAuthority = <T>(action: () => T): T => {
      // Runtime release is inspected before taking the Team write fence. Inside it,
      // only this same synchronous continuation may reuse that proof, after fresh
      // reads confirm the exact original Team state and grant revision.
      const before = readAuthority();
      assertCurrent();
      return team.owner.withLaunchAuthority(operator, 'control', () => {
        if (!managementValuesEqual(readAuthority(), before))
          throw new TeamLaunchError('hold', 'capture-authority-changed');
        const previous = synchronousAuthority;
        synchronousAuthority = before;
        try {
          assertCurrent();
          const result = action();
          if (result instanceof Promise) {
            void result.catch(() => {});
            throw new TeamLaunchError('hold', 'capture-authority-async');
          }
          return result;
        } finally {
          synchronousAuthority = previous;
        }
      });
    };
    assertCurrent();
    let liveReadinessCapture: LiveReadinessCapture | undefined;
    if (!original && readiness) {
      if (!this.options.modelReadiness)
        throw new TeamLaunchError('hold', 'capture-readiness-unavailable');
      const captured = await captureLaunchModelReadiness({
        management: this.options.modelReadiness,
        team,
        source: intent,
        profiles: prepared.profiles,
        principalId: operator,
        hostIncarnation: this.options.hostIncarnation,
        transfer: readiness,
        admittedAt,
        isCurrent: () => {
          try {
            assertCurrent();
            return true;
          } catch {
            return false;
          }
        },
      });
      captured.capture.admission = expectedAdmission;
      withCaptureAuthority(() => {
        assertCurrent();
        prepareReadinessCapture(store, {
          launchId,
          rosterRevision: intent.configurationRevision,
          intent: JSON.parse(JSON.stringify(intent)),
          ...captured,
        });
      });
      liveReadinessCapture = {
        commandId,
        associationDigest: captured.capture.associationDigest,
        cutoff: captured.capture.cutoff,
      };
    }
    const finalize = async (
      context: Pick<
        RuntimeCaptureSource,
        'worktrees' | 'worktreeIntentDigest' | 'worktreeBindings'
      > = {}
    ) => {
      const material = { ...intent, ...context },
        templates = prepared.templates;
      const selection = prepared.sources
        ? { sources: prepared.sources, scope: team.definition.scope }
        : undefined;
      const baseRecipes = runtimeCaptureBaseRecipes(
        captureProfile,
        teamId,
        material,
        selection,
        templates
      );
      const selectedRecipes = runtimeCaptureRecipeCandidates(
        captureProfile,
        teamId,
        { ...material, mcpCaptureVersion: 1 },
        selection,
        templates
      );
      const mcpRecipeReferences = await prepareCapturedRuntimeMcpRecipes({
        store,
        commandId,
        baseRecipes,
        selectedRecipes,
        templates,
        profileIdentity: prepared.profileIdentity,
        captureRuntimeTransport: reference => this.options.modelReadiness?.captureRuntimeTransport?.(reference),
        assertCurrent,
        processOrigin: (member) => prepared.readProcessOrigin(member.memberId),
        ...(this.options.retainedWindowsLaunch
          ? {
              retainedWindowsLaunch: this.options.retainedWindowsLaunch,
              prepareLauncher: (member, current) =>
                prepared.prepareLauncher(member, this.options.retainedWindowsLaunch!, current),
              preparedLauncher: (member) => prepared.preparedLauncher(member),
            }
          : {}),
        withAuthority: withCaptureAuthority,
      });
      assertCurrent();
      const final = await prepareRuntimeCaptureProfiles({
        ...captureOptions,
        team,
        source: { ...material, mcpCaptureVersion: 1, mcpRecipeReferences },
        templates,
        previous: prepared.profileProofs,
        ...(original ? { readSelectionOriginal: readIntent } : {}),
        assertStableOriginal: stable,
        assertPreparationCurrent: assertCurrent,
      });
      assertCurrent();
      readRecord.expectSource(structuredClone(final.source));
      return final;
    };
    let final: Awaited<ReturnType<typeof prepareRuntimeCaptureProfiles>>;
    if (hasRuntimeWorktrees(intent)) {
      const git = runtimeWorktreeGit(this.options.profile);
      if (!original) {
        const previous = team.owner
          .runtimeCaptures(operator)
          .toReversed()
          .map((registration) => {
            const record = readRuntimeCaptureRecord(store, registration.launchId);
            if (!record) throw new TeamLaunchError('hold', 'capture-record');
            return { record, source: runtimeCaptureSourceSchema.parse(record.definition.capture) };
          });
        const worktrees = await planRuntimeWorktrees({
          team,
          source: intent,
          git,
          previous,
          assertCurrent,
        });
        assertCurrent();
        prepared = await prepareRuntimeCaptureProfiles({
          ...captureOptions,
          team,
          source: { ...intent, worktrees },
          templates: prepared.templates,
          previous: prepared.profileProofs,
          mode: 'model-preflight',
          assertStableOriginal: stable,
          assertPreparationCurrent: assertAuthority,
        });
        intent = prepared.source;
        readRecord.expectSource(structuredClone(intent));
        withCaptureAuthority(() => {
          assertCurrent();
          prepareWorktreeLaunch(store, {
            launchId,
            rosterRevision: intent.configurationRevision,
            intent: JSON.parse(JSON.stringify(intent)),
            admission: expectedAdmission,
          });
        });
      }
      if (original?.worktreePreparation?.completedSourceDigest) {
        if (
          original.worktreePreparation.completedSourceDigest !==
          runtimeDigest(original.definition.capture)
        )
          throw new TeamLaunchError('hold', 'capture-worktree-finalization');
        const source = runtimeCaptureSourceSchema.parse(original.definition.capture);
        final = await prepareRuntimeCaptureProfiles({
          ...captureOptions,
          team,
          source,
          readOriginal: () =>
            runtimeCaptureSourceSchema.parse(readRecord(store)?.definition.capture),
          previous: prepared.profileProofs,
          assertStableOriginal: stable,
          assertPreparationCurrent: assertCurrent,
        });
      } else {
        await materializeRuntimeWorktrees({
          profile: captureProfile,
          team,
          source: intent,
          store,
          launchId,
          git,
          assertCurrent,
          withAuthority: withCaptureAuthority,
        });
        assertCurrent();
        final = await finalize({
          worktrees: intent.worktrees,
          worktreeIntentDigest: runtimeDigest(intent),
          worktreeBindings: readRecord(store)!.worktrees!.map((receipt) => {
            if (receipt.state !== 'completed' || !receipt.binding)
              throw new TeamLaunchError('hold', 'worktree-receipt-incomplete');
            return receipt.binding;
          }),
        });
      }
    } else if (original) {
      final = await prepareRuntimeCaptureProfiles({
        ...captureOptions,
        team,
        source: runtimeCaptureSourceSchema.parse(original.definition.capture),
        previous: prepared.profileProofs,
        readOriginal: () => runtimeCaptureSourceSchema.parse(readRecord(store)?.definition.capture),
        assertStableOriginal: stable,
        assertPreparationCurrent: assertCurrent,
      });
    } else final = await finalize();
    const source = final.source,
      registration: TeamRuntimeCapture = {
        commandId,
        configurationRevision: source.configurationRevision,
        launchId: final.registration.launchId,
        members: final.registration.members,
      };
    const target = capturedTeam(team, source, registration);
    const entries = await prepareCapturedRuntimeEntries({
      root: this.options.profile.owner.storageRoot,
      ownerId: this.options.profile.owner.ownerId,
      principalId: operator,
      team: target,
      prepared: final,
      captureFingerprintIdentity: this.options.captureFingerprintIdentity,
      assertOriginal: stable,
      assertPreparationCurrent: assertCurrent,
    });
    assertCurrent();
    final.assertPreparationCurrent();
    readRecord.selectSource(structuredClone(source));
    this.options.install(target, entries, 'prepare');
    assertCurrent();
    team.owner.registerRuntime(operator, final.registration, excludeOpening);
    this.originals.push({
      team: target,
      rows: source.members.map((member) =>
        this.capturedPreparation(team, target, registration, member.memberId)
      ),
      registration,
      initial: false,
    });
    this.options.install(target, entries, 'activate', liveReadinessCapture);
    return registration.launchId;
  }

  private nativeSuccessor(team: HostedTeam, registration: TeamRuntimeCapture): boolean {
    return isNativeRuntimeSuccessor({
      team,
      registration,
      principalId: this.options.profile.principalId,
      readRecord: () => readRuntimeCaptureRecord(this.store(team), registration.launchId),
      readSource: () => this.source(team, registration),
    });
  }

  private store(team: HostedTeam): TeamOwnerStore {
    return new TeamOwnerStore(
      this.options.profile.owner.storageRoot,
      team.definition.binding.teamName,
      { createNamespace: false }
    );
  }
  private source(
    team: HostedTeam,
    registration: TeamRuntimeCapture,
    withSource?: (source: RuntimeCaptureSource) => undefined
  ) {
    return readRuntimeCaptureSourceOriginal(this.options.profile, team, registration, withSource);
  }
  private capturedPreparation(
    baseTeam: HostedTeam,
    team: HostedTeam,
    registration: TeamRuntimeCapture,
    memberId: string
  ): RuntimeMemberPreparation {
    const owner = team.owner;
    return createCapturedRuntimePreparation({
      ...this.options,
      team,
      registration,
      memberId,
      assertCurrent: this.options.assertOriginal,
      readSource: (withSource) => {
        if (baseTeam.owner !== owner || team.owner !== owner)
          throw new TeamLaunchError('hold', 'capture-owner-changed');
        return this.source(baseTeam, registration, withSource);
      },
    });
  }

  private restoreCapture(
    team: HostedTeam,
    registration: TeamRuntimeCapture,
    activate: boolean
  ): void {
    const source = this.source(team, registration);
    let original = this.originals.find(
      (row) =>
        row.team.definition.binding.teamId === team.definition.binding.teamId &&
        row.registration?.launchId === registration.launchId
    );
    if (!original) {
      const target = capturedTeam(team, source, registration);
      original = {
        team: target,
        rows: source.members.map((member) =>
          this.capturedPreparation(team, target, registration, member.memberId)
        ),
        initial: false,
        registration,
      };
      this.originals.push(original);
    }
    this.options.installMetadata(
      original.team,
      this.rows(original).map((row) => row.observation),
      activate
    );
  }
}

export { hasRetainedTeamRuntime } from './retainedRuntimeCapture.js';
