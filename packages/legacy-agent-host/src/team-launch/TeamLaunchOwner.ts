import { appendNativeLaunchMember, validateNativeLaunchAdditions } from './nativeLaunchAddition.js';
import {
  readUnconfiguredInitialMember,
  applyInitialMemberPreparations,
} from './applyUnconfiguredMemberSelections.js';
import type { NativeLaunchAddition } from './nativeLaunchAddition.js';
import { retryLaunchMember, readNativeRetry } from './launchRetry.js';
import type { NativeLaunchRetryAuthority, LaunchRetryInput } from './launchRetry.js';
import type { MemberActionAuthority } from './memberActions.js';
import { createLaunchMemberActions } from './memberActions.js';
import {
  projectLaunchActivityLineage,
  projectLaunchRestorations,
  projectLaunchSummary,
  projectInitialLaunchAttempt,
  projectLaunchRecord,
} from './projectLaunchRestorations.js';
import { runtimeDigest } from '../runtime/identity.js';
import { canFinalizeWorktreeLaunch, finalizedWorktreeCapture } from './worktreePreparation.js';
import { validateLaunchRecord } from './validateLaunchRecord.js';
import { retainLaunchCohortReady } from './launchCohortReady.js';
import {
  publishLaunchPreparation,
  readLaunchPreparation,
  createLaunchOpeningOperations,
} from './launchPreparation.js';
import type { LaunchPreparationIntent, LaunchOpening } from './launchPreparation.js';
import { publishRestoreSelection, restoreSelectionFingerprint } from './validateRestoreJournal.js';
import type { RestoreRecipe } from './restoreRecipe.js';
import {
  createLiveRosterLaunch,
  liveRosterValidationRecord,
  liveRosterMemberBlocked,
  liveRosterStartAllowed,
} from './liveRosterMembership.js';
import { TeamLaunchError } from './contracts.js';
import {
  readReadinessCapture,
  selectedReadiness,
  attachLaunchReadiness,
  consumeLaunchReadiness,
  retireLaunchReadiness,
  finishReadinessCapture,
  canFinalizeReadinessCapture,
  assertLiveReadinessCapture,
  readFreshMemberSource,
  selectedReadinessSource,
} from './launchReadiness.js';
import type {
  LocalModelReadinessCapture,
  LaunchReadinessCaptureAdmission,
  LiveReadinessCapture,
} from './launchReadiness.js';
import {
  prepareResume,
  requestResumeMember,
  refuseResumeMember,
  closeResumeOnStop,
} from './launchResume.js';
import type {
  ResumeJournal,
  ResumePreparation,
  ResumeChoice,
  ResumeVerifier,
  ResumeRefusal,
} from './launchResume.js';
import type {
  NativeContextEvidence,
  ExpectedLaunchMember,
  LaunchAttempt,
  TeamLaunchOptions,
  TeamLaunchRecord,
  TeamLaunchSummary,
  LaunchPreparation,
} from './contracts.js';

/**
 * TeamLaunchOwner.ts manages a captured launch record and its authorized control
 * transitions. Runtime owns native allocation and input effects, while this owner
 * retains the selected roster, attempt identities and original launch publication
 * that later controls must still recognize before they change persistent state.
 *
 * Reopened launches keep their original capture guard around every record load.
 * Public reads project current observations for display, while release checks read
 * the same guarded record without deriving display configuration. A failed original
 * check remains lost for this owner, so later controls cannot revive uncertain custody.
 */

type LaunchValidation = { text: string; fingerprint: string; memberCount: number };
const originalLaunchIssuer = Symbol('original-launch');
function checkOriginal(guard: () => void): void {
  const result: unknown = guard();
  if (result !== undefined) {
    void Promise.resolve(result).catch(() => {});
    throw new TeamLaunchError('hold', 'original-check-incomplete');
  }
}

/** Static captured roster bootstrap; Runtime remains the only native allocation/input owner. */
export class TeamLaunchOwner {
  private readonly path: string;
  private fingerprint: string;
  private pendingPublication: Readonly<{ fingerprint: string; memberCount: number }> | undefined;
  private readonly active = new Map<string, LaunchOpening>();
  private readonly openings: ReturnType<typeof createLaunchOpeningOperations>;
  private readonly deadlines = new Map<string, ReturnType<typeof setTimeout>>();
  private sealed = false;
  private liveReadinessCapture: LiveReadinessCapture | undefined;
  private originalGuard: (() => void) | undefined;
  /** An original guard refusal keeps later reads held, even if the lost files reappear. */
  private originalLost = false;
  private validatedRecord: LaunchValidation | undefined;

  /** Read the actual original without publishing a definition or completing a capture. */
  static reopenOriginal(
    options: Omit<TeamLaunchOptions, 'definition'> & {
      launchId: string;
      assertOriginal(): void;
    }
  ): TeamLaunchOwner | undefined {
    const { launchId, assertOriginal, ...ports } = options;
    if (typeof launchId !== 'string' || !launchId || launchId.length > 256)
      throw new TeamLaunchError('invalid', 'identity');
    checkOriginal(assertOriginal);
    return ports.store.fenced(() => {
      checkOriginal(assertOriginal);
      const record = ports.store.read<TeamLaunchRecord>(`launches/${runtimeDigest(launchId)}.json`);
      if (record === undefined) {
        checkOriginal(assertOriginal);
        return undefined;
      }
      if (record?.definition?.launchId !== launchId)
        throw new TeamLaunchError('hold', 'original-launch');
      return new TeamLaunchOwner(
        { ...ports, definition: record.definition },
        { issuer: originalLaunchIssuer, assertCurrent: assertOriginal }
      );
    });
  }

  constructor(
    private readonly options: TeamLaunchOptions,
    original?: { issuer: typeof originalLaunchIssuer; assertCurrent(): void }
  ) {
    if (original && original.issuer !== originalLaunchIssuer)
      throw new TeamLaunchError('hold', 'original-launch');
    options.definition = structuredClone(options.definition);
    const definition = options.definition;
    if (
      !definition.launchId ||
      definition.launchId.length > 256 ||
      !definition.rosterRevision ||
      definition.rosterRevision.length > 256 ||
      definition.members.length > 256 ||
      new Set(definition.members.map((item) => item.memberId)).size !== definition.members.length
    )
      throw new TeamLaunchError('invalid', 'roster');
    for (const member of definition.members)
      if (
        !member.memberId ||
        member.memberId.length > 256 ||
        !Number.isSafeInteger(member.timeoutMs) ||
        member.timeoutMs < 1 ||
        member.timeoutMs > 300000
      )
        throw new TeamLaunchError('invalid', 'roster');
    this.fingerprint = runtimeDigest(definition);
    this.path = `launches/${runtimeDigest(definition.launchId)}.json`;
    this.openings = createLaunchOpeningOperations({
      launch: options,
      active: this.active,
      deadlines: this.deadlines,
      isSealed: () => this.sealed,
      load: () => this.load(),
      current: (member) => this.current(member),
      now: () => this.now(),
      write: (record) => this.write(record),
      refresh: () => this.refresh(),
      readFreshMemberSource,
      liveRosterStartAllowed,
    });
    if (original) {
      this.originalGuard = original.assertCurrent;
      this.retainOriginal();
    }
    options.store.fenced(() => {
      if (original) {
        this.load();
        return;
      }
      const prior = options.store.read<TeamLaunchRecord>(this.path);
      const finalizing = prior && canFinalizeWorktreeLaunch(prior, definition);
      const finalizingReadiness =
        prior && canFinalizeReadinessCapture(prior, definition, options.hostIncarnation);
      if (
        prior?.readiness?.capture &&
        (finalizing || finalizingReadiness) &&
        prior.readiness.capture.hostIncarnation !== options.hostIncarnation
      )
        throw new TeamLaunchError('hold', 'capture-readiness-continuation-lost');
      if (prior && !finalizing && !finalizingReadiness) {
        this.validate(prior);
        return;
      }
      const record: TeamLaunchRecord = {
        ...(finalizing
          ? finalizedWorktreeCapture(prior, definition)
          : finalizingReadiness
            ? prior
            : {}),
        schemaVersion: 1,
        definition: structuredClone(definition),
        fingerprint: this.fingerprint,
        members: definition.members.map((member) => {
          const attemptId = `initial-${runtimeDigest({ launchId: definition.launchId, memberId: member.memberId })}`;
          return {
            memberId: member.memberId,
            currentAttemptId: attemptId,
            attempts: [this.initial(member, attemptId)],
          };
        }),
        retries: [],
      };
      this.write(record.readiness?.capture ? finishReadinessCapture(record) : record);
    });
  }

  private retainOriginal(): void {
    const store = this.options.store,
      authorized = this.options.authorized;
    this.options.store = {
      read: <T>(path: string, decode?: (text: string) => T) => store.read<T>(path, decode),
      write: (path, value) => store.write(path, value),
      fenced: <T>(callback: () => T): T => {
        let callbackThrew = false,
          callbackError: unknown;
        try {
          return store.fenced(() => {
            this.load(true);
            try {
              return callback();
            } catch (error) {
              callbackThrew = true;
              callbackError = error;
              throw error;
            } finally {
              this.load(true);
            }
          });
        } catch (error) {
          if (!callbackThrew || error !== callbackError) this.originalLost = true;
          throw error;
        }
      },
    };
    // The captured composition joins both operations to the same synchronous
    // Team fence. Check the original around the actual authorized callback,
    // instead of opening two additional fences around empty callbacks.
    this.options.authorized = (action, callback) =>
      this.options.store.fenced(() => authorized(action, callback));
  }
  /** Private native-add admission; actual original Team authority is supplied by its receipt owner. */
  appendExpectedNativeMember(
    input: Omit<NativeLaunchAddition, 'fingerprint'>,
    authorized: <T>(operation: () => T) => T
  ): boolean {
    if (this.sealed) throw new TeamLaunchError('hold', 'sealed');
    return authorized(() => {
      const result = appendNativeLaunchMember({
        record: this.load(),
        input,
        initial: (member, attemptId) => this.initial(member, attemptId),
      });
      if (!result.fresh) return false;
      this.publishSelection(result.record); // Expected target precedes the first provider factory allocation.
      return true;
    });
  }

  /** Complete only an untouched initial member on this same owner, before registry/native admission. */
  publishInitialMembers(
    members: readonly ExpectedLaunchMember[],
    assertReleased: (binding: import('../runtime/contracts.js').RuntimeBinding) => void,
    assertCurrent: () => void
  ): void {
    if (this.sealed || this.active.size) throw new TeamLaunchError('hold', 'preparation-unsettled');
    checkOriginal(assertCurrent);
    const inputs = this.options.authorized('control', () => {
      checkOriginal(assertCurrent);
      const record = this.load();
      return members.map((selected) => {
        if (!selected.binding) throw new TeamLaunchError('hold', 'initial-member-original');
        const source = readUnconfiguredInitialMember(record, selected.binding);
        if (!source) throw new TeamLaunchError('hold', 'initial-member-original');
        return { source, selected: structuredClone(selected) };
      });
    });
    // Runtime owns its own fence. No Team fence is held while reading its complete custody.
    for (const input of inputs) checkOriginal(() => assertReleased(input.selected.binding!));
    this.options.authorized('control', () => {
      if (this.sealed || this.active.size)
        throw new TeamLaunchError('hold', 'preparation-unsettled');
      checkOriginal(assertCurrent);
      const next = applyInitialMemberPreparations(this.load(), inputs);
      checkOriginal(assertCurrent);
      this.publishSelection(next);
      checkOriginal(assertCurrent);
    });
  }

  seal(): void {
    this.sealed = true;
    this.openings.abandonPreparation();
    this.liveReadinessCapture = undefined;
    for (const timer of this.deadlines.values()) clearTimeout(timer);
    this.deadlines.clear();
    this.options.store.fenced(() => {
      const record = this.load(true);
      if (record.readiness) this.write(retireLaunchReadiness(record));
    });
  }

  readModelReadinessCapture(input: LocalModelReadinessCapture) {
    return this.options.authorized('read', () =>
      readReadinessCapture(this.load(), input, this.now())
    );
  }
  readModelReadinessAdmission(): LaunchReadinessCaptureAdmission | undefined {
    return this.options.authorized('read', () => structuredClone(this.load().readiness?.capture));
  }
  /** Only the original capture invocation installs this ephemeral continuation fence. */
  admitModelReadinessCapture(input: LiveReadinessCapture): void {
    if (this.sealed) throw new TeamLaunchError('hold', 'sealed');
    this.options.authorized('control', () => {
      assertLiveReadinessCapture(this.load(), input, this.options.hostIncarnation);
      this.liveReadinessCapture = structuredClone(input);
    });
  }
  assertModelReadinessCapture(memberId?: string): void {
    if (this.sealed) throw new TeamLaunchError('hold', 'sealed');
    this.options.authorized('control', () =>
      assertLiveReadinessCapture(
        this.load(),
        this.liveReadinessCapture,
        this.options.hostIncarnation,
        memberId
      )
    );
  }
  readModelReadinessGroup(commandId: string) {
    return this.options.authorized('read', () =>
      structuredClone(this.load().readiness?.groups.find((row) => row.commandId === commandId))
    );
  }
  readModelReadinessAction(actionId: string, memberId: string) {
    return this.options.store.fenced(() =>
      structuredClone(
        this.load().readiness?.consumers.find(
          (row) => row.actionId === actionId && row.memberId === memberId
        )
      )
    );
  }
  attachModelReadiness(
    input: Parameters<typeof attachLaunchReadiness>[1],
    authorized: <T>(operation: () => T) => T = (operation) =>
      this.options.authorized('control', operation)
  ): void {
    if (this.sealed) throw new TeamLaunchError('hold', 'sealed');
    authorized(() => this.write(attachLaunchReadiness(this.load(), input)));
  }
  readModelReadiness(input: Parameters<typeof selectedReadiness>[1]) {
    return this.options.store.fenced(() => selectedReadiness(this.load(), input));
  }
  readModelReadinessSource(input: Parameters<typeof selectedReadinessSource>[1]) {
    return this.options.store.fenced(() => selectedReadinessSource(this.load(), input));
  }
  consumeModelReadiness(consumerId: string): void {
    if (this.sealed) throw new TeamLaunchError('hold', 'sealed');
    this.options.store.fenced(() => this.write(consumeLaunchReadiness(this.load(), consumerId)));
  }
  /** A named generation retires only while it is still the member's: a late Stop cannot reach a newer one. */
  retireModelReadiness(memberId?: string, generation?: string): void {
    this.options.store.fenced(() => {
      const record = this.load();
      if (
        generation !== undefined &&
        record.definition.members.find((row) => row.memberId === memberId)?.binding?.generation !==
          generation
      )
        return;
      this.write(retireLaunchReadiness(record, memberId));
    });
  }
  start(
    commandId: string,
    preparationFingerprint?: string,
    beforeOpen?: () => void,
    initialPrompt?: string | null
  ): TeamLaunchSummary {
    if (this.sealed) throw new TeamLaunchError('hold', 'sealed');
    this.id(commandId);
    if (
      initialPrompt !== undefined &&
      initialPrompt !== null &&
      (typeof initialPrompt !== 'string' ||
        !initialPrompt.trim() ||
        initialPrompt.includes('\0') ||
        initialPrompt.length > 100_000)
    )
      throw new TeamLaunchError('invalid', 'launch-prompt');
    const members = this.options.authorized('control', () => {
      const record = this.load();
      if (record.preparation?.fingerprint !== preparationFingerprint)
        throw new TeamLaunchError('conflict', 'launch-configuration');
      if (record.preparation && record.preparation.commandId !== commandId)
        throw new TeamLaunchError('conflict', 'launch-command');
      if (record.startCommandId && record.startCommandId !== commandId)
        throw new TeamLaunchError('conflict', 'launch-command');
      if (record.startCommandId && record.initialPrompt !== initialPrompt)
        throw new TeamLaunchError('conflict', 'launch-prompt');
      if (!record.startCommandId) {
        record.startCommandId = commandId;
        record.sourceRosterRevision = record.definition.rosterRevision;
        record.startedAtMs = this.now();
        if (initialPrompt !== undefined) record.initialPrompt = initialPrompt;
        this.write(record);
      }
      return record.members
        .filter((row) => !liveRosterMemberBlocked(record, row.memberId))
        .map((row) => row.memberId);
    });
    beforeOpen?.();
    for (const memberId of members) this.startMember(memberId);
    return this.read();
  }

  /** Publish selected settings in the existing launch record before any factory can run. */
  prepare(
    input: Omit<LaunchPreparation, 'fingerprint'>,
    onPublished?: (created: boolean) => void
  ): boolean {
    if (this.sealed) throw new TeamLaunchError('hold', 'sealed');
    this.id(input.commandId);
    return publishLaunchPreparation({
      input,
      onPublished,
      authorized: this.options.authorized,
      runtime: this.options.runtime,
      load: () => this.load(),
      commit: (record) => this.publishSelection(record),
    });
  }
  /** Checking-only original lookup; retained pairs and fingerprint are never reconstructed. */
  readPreparation(
    commandId: string,
    intent: LaunchPreparationIntent
  ): LaunchPreparation | undefined {
    this.id(commandId);
    return this.options.authorized('read', () =>
      readLaunchPreparation(this.load(), commandId, intent)
    );
  }
  restoreSelection(
    commandId: string,
    memberId: string,
    reference: string
  ): ExpectedLaunchMember | undefined {
    this.id(commandId);
    return this.options.authorized('read', () => {
      const previous = this.load().restorations?.find((item) => item.commandId === commandId);
      if (!previous) return undefined;
      if (previous.fingerprint !== restoreSelectionFingerprint(memberId, reference, previous.source, previous))
        throw new TeamLaunchError('conflict', 'restore-command');
      return structuredClone(previous.member);
    });
  }

  /** Original selected targets only; no native opening or reconciliation. */
  readRestorations() {
    return this.options.authorized('read', () => projectLaunchRestorations(this.load()));
  }

  readonly readActivityLineage = (memberId: string) =>
    this.options.authorized('read', () => projectLaunchActivityLineage(this.load(), memberId));

  liveMembership(authorized: <T>(operation: () => T) => T) {
    return createLiveRosterLaunch({
      authorized,
      read: () => this.load(),
      write: (record) => this.publishSelection(record),
      initial: (member, id) => this.initial(member, id),
    });
  }

  memberActions(authority?: MemberActionAuthority) {
    return createLaunchMemberActions({
      authorized: (action, callback) => {
        if (action === 'control' && this.sealed) throw new TeamLaunchError('hold', 'sealed');
        // The actual Team authority owns this fence; a separate launch store must not lock it twice.
        return (authority?.authorized ?? this.options.authorized)(action, callback);
      },
      read: () => this.load(),
      observe: (memberId) => this.options.runtime.read(memberId),
      captureActor: () => {
        if (authority) return authority.captureActor();
        if (!this.options.captureActor) throw new TeamLaunchError('hold', 'member-action-actor');
        return this.options.captureActor();
      },
      write: (record) => this.publishSelection(record),
      initial: (member, attemptId) => this.initial(member, attemptId),
    });
  }

  prepareResume(raw: unknown, verify: ResumeVerifier): ResumePreparation {
    if (this.sealed) throw new TeamLaunchError('hold', 'sealed');
    return prepareResume(this.resumeJournal(), raw, verify);
  }
  requestResumeMember(resumeId: string | undefined, member: ResumeChoice): void {
    if (this.sealed) throw new TeamLaunchError('hold', 'sealed');
    requestResumeMember(this.resumeJournal(), resumeId, member);
  }
  refuseResumeMember(input: ResumeRefusal, prove: () => boolean): void {
    refuseResumeMember(this.resumeJournal(), input.resumeId, input.commandId, input.code, prove);
  }
  /** Runs before Stop's first await; throws when the journal cannot be written. */
  closeResumeOnStop(memberId: string, sourceGeneration: string, stopCommandId?: string): void {
    closeResumeOnStop(this.resumeJournal(), memberId, sourceGeneration, stopCommandId);
  }
  private resumeJournal(): ResumeJournal {
    return {
      read: () => this.load(),
      write: (record) => this.write(record),
      authorized: (fn) => this.options.authorized('control', fn),
    };
  }

  /** One atomic launch publication also changes Team's active technical binding projection. */
  selectRestore(
    input: { commandId: string; member: ExpectedLaunchMember } & RestoreRecipe,
    verifySource: () => void,
    onPublished?: (created: boolean) => void
  ): ExpectedLaunchMember {
    if (this.sealed) throw new TeamLaunchError('hold', 'sealed');
    this.id(input.commandId);
    return publishRestoreSelection({
      input,
      verifySource,
      onPublished,
      runtime: this.options.runtime,
      authorized: this.options.authorized,
      readSelection: (commandId, memberId, reference) =>
        this.restoreSelection(commandId, memberId, reference),
      load: () => this.load(),
      commit: (record) => this.publishSelection(record),
      initial: (member, attemptId) => this.initial(member, attemptId),
    });
  }

  /** Private immutable source lookup; caller still supplies current effect authority. No RPC/MCP method. */
  readFreshMemberSource(binding: import('../runtime/contracts.js').RuntimeBinding) {
    return this.options.store.fenced(() => readFreshMemberSource(this.load(), binding));
  }

  /** Trusted individual runtime.open also records its attempt before allocation; no whole-team launch. */
  startMember(
    memberId: string,
    assertAuthority?: () => void,
    memberActionCommandId?: string,
    authorized?: TeamLaunchOptions['authorized']
  ): Promise<void> | undefined {
    return this.openings.startMember(memberId, assertAuthority, memberActionCommandId, authorized);
  }
  settlePreparations(): Promise<void> {
    return this.openings.settlePreparations();
  }
  abandonPreparation(memberId?: string): void {
    this.openings.abandonPreparation(memberId);
  }
  assertOpeningOriginal(memberId: string): void {
    this.openings.assertOpeningOriginal(memberId);
  }
  readInitialCaptureCommandId(): string | undefined {
    return this.options.authorized('read', () => this.load().definition.initialCaptureCommandId);
  }
  /** Private model selection only; public reads still project original Runtime observations. */
  readModelProbeSelection(action: 'read' | 'control') {
    return this.options.authorized(action, () => {
      const record = this.load();
      return {
        launchId: record.definition.launchId,
        rosterRevision: record.definition.rosterRevision,
        memberIds: record.members
          .filter((row) => !liveRosterMemberBlocked(record, row.memberId))
          .map(({ memberId }) => memberId),
      };
    });
  }

  /**
   * assertControlOriginal checks the authorized original launch record for a
   * resource release proof. The caller must independently inspect every Runtime
   * generation; this check never projects public status or runnable configuration.
   * Its closing original guard runs outside the read's fence and retains loss.
   * An original that changes after the authorized read refuses the proof before
   * its caller can use that read to admit a replacement generation.
   */
  assertControlOriginal(): void {
    this.options.authorized('control', () => {
      this.load();
    });
    if (this.originalGuard) {
      try {
        checkOriginal(this.originalGuard);
      } catch (error) {
        this.originalLost = true;
        throw error;
      }
    }
  }

  read(action: 'read' | 'control' = 'read'): TeamLaunchSummary {
    const record = this.options.authorized(action, () => structuredClone(this.load()));
    return this.summary(this.project(record));
  }
  /** Durable original admission is readable even after its finite model proof expires. */
  readOriginalStart(commandId: string): TeamLaunchSummary | null {
    this.id(commandId);
    const record = this.options.authorized('read', () => structuredClone(this.load()));
    if (!record.startCommandId) return null;
    if (record.startCommandId !== commandId)
      throw new TeamLaunchError('conflict', 'launch-command');
    return this.summary(this.project(record));
  }
  /** Native/control continuations capture facts even if the original business grant was revoked. */
  refresh(): void {
    const record = this.options.store.fenced(() => structuredClone(this.load()));
    const projected = this.project(record); // Never hold Team's authority fence while reading Runtime/provider facts.
    this.options.store.fenced(() => {
      const current = this.load();
      for (const member of projected.members) {
        const opening = this.active.get(`${member.memberId}:${member.currentAttemptId}`);
        // Pending preparation projects status without changing its captured original journal.
        if (opening && !opening.claimReady) continue;
        // Historical attempts are projected for reads, never republished by a replacement Host.
        if (this.current(member).hostIncarnation !== this.options.hostIncarnation) continue;
        const target = current.members.find((item) => item.memberId === member.memberId)!;
        if (target.currentAttemptId !== member.currentAttemptId) continue; // Late old attempt cannot improve its replacement.
        target.attempts[target.attempts.length - 1] = this.current(member);
      }
      retainLaunchCohortReady(current, projected, this.options.hostIncarnation);
      if (runtimeDigest(current) !== runtimeDigest(this.load())) this.write(current);
    });
  }
  canWork(memberId: string, proof?: NativeContextEvidence): boolean {
    return this.options.store.fenced(() => {
      const record = this.load(),
        member = record.members.find((item) => item.memberId === memberId);
      if (!member || liveRosterMemberBlocked(record, memberId)) return false;
      const attempt = this.current(member);
      const expected = this.options.definition.members.find((item) => item.memberId === memberId)!;
      return (
        attempt.hostIncarnation === this.options.hostIncarnation &&
        attempt.usable &&
        !!proof &&
        proof.kind === 'native-configuration' &&
        proof.contextDigest === expected.contextDigest &&
        proof.generation === expected.binding?.generation &&
        proof.configRevision === expected.configRevision
      );
    });
  }
  retry(input: LaunchRetryInput, native?: NativeLaunchRetryAuthority): TeamLaunchSummary {
    if (this.sealed) throw new TeamLaunchError('hold', 'sealed');
    return retryLaunchMember(
      {
        definition: this.options.definition,
        load: () => this.load(),
        write: (record) => this.write(record),
        authorized: this.options.authorized,
        project: (record) => this.project(record),
        current: (member) => this.current(member),
        initial: (member, id) => this.initial(member, id),
        start: (member, authority) =>
          this.startMember(member, authority, undefined, native?.authorized),
        summary: (record) => this.summary(record),
        ...(this.options.runtime.assertModelReadiness
          ? { assertModelReadiness: this.options.runtime.assertModelReadiness }
          : {}),
      },
      input,
      native
    );
  }
  readNativeRetry(commandId: string, memberId: string, authority: NativeLaunchRetryAuthority) {
    return authority.authorized('read', () =>
      readNativeRetry(this.load(), commandId, memberId, authority.captureActor())
    );
  }
  private project(record: TeamLaunchRecord): TeamLaunchRecord {
    return projectLaunchRecord.call(
      {
        options: this.options,
        active: this.active,
        current: (member) => this.current(member),
        now: () => this.now(),
      },
      record
    );
  }
  private summary(record: TeamLaunchRecord): TeamLaunchSummary {
    return projectLaunchSummary(record, this.now(), (member) => this.current(member));
  }
  private initial(member: ExpectedLaunchMember, attemptId: string): LaunchAttempt {
    return projectInitialLaunchAttempt(member, attemptId, this.options.hostIncarnation);
  }
  private current(member: TeamLaunchRecord['members'][number]): LaunchAttempt {
    const attempt = member.attempts.find((item) => item.attemptId === member.currentAttemptId);
    if (!attempt) throw new TeamLaunchError('hold', 'attempt-corrupt');
    return attempt;
  }
  private load(sealing = false): TeamLaunchRecord {
    const previous = this.validatedRecord;
    this.validatedRecord = undefined;
    let completed: LaunchValidation | undefined;
    try {
      let record: TeamLaunchRecord, text: string | undefined, validation = previous;
      try {
        if (this.originalLost) throw new TeamLaunchError('hold', 'original-lost');
        if (this.originalGuard) checkOriginal(this.originalGuard);
        const selected: {
          token?: object;
          entry?: { text: string; row: TeamLaunchRecord } | undefined;
        } = {};
        const value = this.options.store.read<unknown>(this.path, (bytes) => {
          selected.token = Object.freeze({});
          selected.entry = undefined;
          selected.entry = { text: bytes, row: JSON.parse(bytes) as TeamLaunchRecord };
          return selected.token;
        });
        const entry = value === selected.token ? selected.entry : undefined;
        record = (entry ? entry.row : value) as TeamLaunchRecord;
        text = entry?.text;
        if (!record) throw new TeamLaunchError('hold', 'record-missing');
        if (this.originalGuard) {
          if (Buffer.byteLength(JSON.stringify(record)) > 1024 * 1024)
            throw new TeamLaunchError('hold', 'record-budget');
          validation = this.validate(record, true, text, validation);
          checkOriginal(this.originalGuard);
        }
      } catch (error) {
        if (this.originalGuard) this.originalLost = true;
        throw error;
      }
      completed = this.validate(record, sealing, text, validation);
      return record;
    } finally {
      // Fresh parsed rows escape; only successful pure validation of exact bytes is retained.
      // An outer failure also discards any entry published by a reentrant read.
      this.validatedRecord = completed;
    }
  }
  private validate(
    record: TeamLaunchRecord,
    sealing = false,
    text?: string,
    previous?: LaunchValidation
  ): LaunchValidation | undefined {
    const pending =
      sealing &&
      record.fingerprint !== this.fingerprint &&
      record.fingerprint === this.pendingPublication?.fingerprint
        ? this.pendingPublication
        : undefined;
    const fingerprint = pending?.fingerprint ?? this.fingerprint,
      memberCount = pending?.memberCount ?? this.options.definition.members.length;
    if (
      text !== undefined && previous?.text === text &&
      previous.fingerprint === fingerprint && previous.memberCount === memberCount
    ) return previous;
    validateLaunchRecord(liveRosterValidationRecord(record), fingerprint, memberCount);
    validateNativeLaunchAdditions(record);
    if (text !== undefined && Buffer.byteLength(text, 'utf8') <= 1024 * 1024)
      return { text, fingerprint, memberCount };
    return undefined;
  }
  private publishSelection(record: TeamLaunchRecord): void {
    this.pendingPublication = {
      fingerprint: record.fingerprint,
      memberCount: record.definition.members.length,
    };
    this.write(record);
    this.options.definition = structuredClone(record.definition);
    this.fingerprint = record.fingerprint;
    this.pendingPublication = undefined;
  }
  private write(record: TeamLaunchRecord): void {
    if (Buffer.byteLength(JSON.stringify(record)) > 1024 * 1024)
      throw new TeamLaunchError('hold', 'record-budget');
    this.options.store.write(this.path, record);
  }
  private id(value: string): void {
    if (typeof value !== 'string' || !value || value.length > 256)
      throw new TeamLaunchError('invalid', 'identity');
  }
  private now(): number {
    return (this.options.now ?? Date.now)();
  }
}
