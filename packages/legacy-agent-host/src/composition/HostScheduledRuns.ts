import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { FileRuntimeStore } from '../adapters/runtime/FileRuntimeStore.js';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { prepareScheduledRunProvider } from '../adapters/providers/ScheduledRunProvider.js';
import { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { runtimeDigest } from '../runtime/identity.js';
import { effectId } from '../team/identity.js';
import { createCapturedClaudeSubagents } from './createClaudeSubagents.js';
import { captureRecipeLauncherSourceSelection } from './captureRuntimeProcessOrigin.js';
import { scheduledRunInputSchema } from './scheduledRunContracts.js';
import {
  captureScheduledRun,
  observeScheduledRunOriginal,
  readScheduledRunCapture,
  readFreshScheduledRunTransportOriginal,
  scheduledRunIdentity,
} from './scheduledRunCapture.js';
import { projectScheduledRun } from './scheduledRunProjection.js';
import type {
  PreparedScheduledRun,
  ScheduledRunPreparationPorts,
  ScheduledRunSelection,
  ScheduledRunTransportOriginal,
} from './scheduledRunCapture.js';
import type { ScheduledRunInput, ScheduledRunSnapshot } from './scheduledRunContracts.js';
import type {
  ScheduledRunProvider,
  ScheduledRunProviderContext,
} from '../adapters/providers/ScheduledRunProvider.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { HostedTeam } from './MemberEntry.js';
import type { ProcessCustody } from './processCustody.js';
import type { RuntimeBinding, RuntimePreparedOpen } from '../runtime/contracts.js';
import type { HostWindowsLaunch } from '../owned-process/HostWindowsLaunch.js';

interface ActiveRun {
  readonly team: HostedTeam;
  readonly store: TeamOwnerStore;
  readonly binding: RuntimeBinding;
  readonly input: ScheduledRunInput;
  readonly result: Promise<ScheduledRunSnapshot>;
  readonly pending: Promise<void>;
  rejectResult(error: unknown): void;
  selection?: ScheduledRunSelection;
  cancelled: boolean;
  running: boolean;
  cleanupConfirmed?: boolean;
  wake?: () => void;
  provider?: ScheduledRunProvider;
  preparedRecipe?: PreparedScheduledRun;
  preparation?: Promise<RuntimePreparedOpen>;
}

/** Scheduling policy stays in Main. This composition uses the existing Runtime effect ledger. */
export class HostScheduledRuns {
  private readonly runtime: RuntimeOwner;
  private readonly store: FileRuntimeStore;
  private readonly active = new Map<string, ActiveRun>();
  private readonly selected = new Map<string, ScheduledRunSelection>();
  private sealed = false;

  constructor(
    private readonly options: ScheduledRunPreparationPorts & {
      profile: TeamHostProfile;
      assertWriter(): void;
      processCustody?: ProcessCustody;
      retainedWindowsLaunch?: HostWindowsLaunch;
      /** Controlled Session test seam; ordinary Host composition always selects real D. */
      createProvider?(context: ScheduledRunProviderContext): ScheduledRunProvider;
    }
  ) {
    const store = (this.store = new FileRuntimeStore(options.profile.owner.storageRoot));
    this.runtime = new RuntimeOwner({
      store,
      events: store,
      profileId: options.profile.owner.profileId,
      hostIncarnation: randomUUID(),
      maxQueuedInputs: 1,
      maxInputBytes: 64 * 1024,
      driverFactory: {
        open: async () => {
          throw new RuntimeOwnerError('hold');
        },
        prepareOpen: (request, context) => {
          const entries = [...this.active.values()].filter(
            (entry) => entry.selection && isDeepStrictEqual(entry.selection.config, request)
          );
          const entry = entries[0];
          if (entries.length !== 1 || !entry) throw new RuntimeOwnerError('hold');
          this.assert(entry);
          const selection = entry.selection!,
            prepared = entry.preparedRecipe!;
          if (entry.preparation) throw new RuntimeOwnerError('hold');
          const preparation = Promise.withResolvers<RuntimePreparedOpen>();
          entry.preparation = preparation.promise;
          void preparation.promise.catch(() => {});
          // Retain the actual whole callback before it may reenter cancel or Host close.
          void prepareScheduledRunProvider({
            request,
            context,
            selection,
            prepared,
            assertCurrent: () => this.assert(entry),
            assertObservationCurrent: () => this.assertObservation(entry),
            withAuthority: (action) =>
              entry.team.owner.withLaunchAuthority(options.profile.principalId, 'control', () => {
                this.assert(entry);
                return action();
              }),
            subagents: (profile) =>
              createCapturedClaudeSubagents({
                profile,
                binding: entry.binding,
                isCurrent: () => this.current(entry),
                allowsInput: (intent) =>
                  this.current(entry) && intent.inputId === entry.input.runId,
                readRuntime: (binding) => this.runtime.readCapturedSession(binding),
                observe: (binding, session, activity) =>
                  this.runtime.observeProviderActivity(binding, session, activity),
              }),
            retainProvider: (provider) => {
              if (this.active.get(runtimeDigest(entry.binding)) !== entry || entry.provider)
                throw new RuntimeOwnerError('hold');
              entry.provider = provider;
              this.assert(entry);
            },
            ...(options.processCustody ? { processCustody: options.processCustody } : {}),
            ...(options.retainedWindowsLaunch
              ? { retainedWindowsLaunch: options.retainedWindowsLaunch }
              : {}),
            ...(options.createProvider ? { createProvider: options.createProvider } : {}),
            ...(options.captureRuntimeTransport ? { captureRuntimeTransport: options.captureRuntimeTransport } : {}),
            ...(options.captureClaudeConnection ? { captureClaudeConnection: options.captureClaudeConnection } : {}),
            observeProcessOutput: (observation, assertSourceCurrent) =>
              this.runtime.observeProcessOutput(
                selection.binding,
                selection.config,
                observation,
                assertSourceCurrent
              ),
            onProgress: () => {
              setImmediate(() => entry.wake?.());
            },
          }).then(preparation.resolve, preparation.reject);
          return preparation.promise;
        },
      },
      authorize: (binding, action) => {
        const entry = this.selected.get(runtimeDigest(binding));
        if (!entry) return false;
        try {
          options.assertWriter();
          entry.assertOriginal();
          entry.team.owner.withLaunchAuthority(
            options.profile.principalId,
            action === 'read' ? 'read' : 'control',
            (revision) => {
              if (
                action !== 'read' &&
                (this.sealed || revision !== entry.capture.authorityRevision)
              )
                throw new RuntimeOwnerError('hold');
            }
          );
          return true;
        } catch {
          return false;
        }
      },
      canDispatch: (binding) => {
        const entry = this.active.get(runtimeDigest(binding));
        return !!entry && this.current(entry);
      },
    });
  }

  start(team: HostedTeam, raw: unknown): Promise<ScheduledRunSnapshot> {
    this.options.assertWriter();
    if (this.sealed) throw new RuntimeOwnerError('hold');
    const input = scheduledRunInputSchema.parse(structuredClone(raw));
    team.owner.withLaunchAuthority(this.options.profile.principalId, 'control', () => undefined);
    const binding = this.binding(team, input.runId, input.scheduleId),
      key = runtimeDigest(binding);
    const active = this.active.get(key);
    if (active) {
      if (active.team !== team || !isDeepStrictEqual(active.input, input))
        throw new RuntimeOwnerError('conflict');
      return active.result.then(() => {
        const selected = this.select(team, input.runId);
        if (!selected) throw new RuntimeOwnerError('hold');
        return this.snapshot(selected);
      });
    }
    // A runnable continuation registers its owner before observing the actual Header.
    const retained = this.select(team, input.runId, false);
    if (retained && !isDeepStrictEqual(retained.capture.input, input))
      throw new RuntimeOwnerError('conflict');
    const record = this.runtime.readCapturedSession(binding).record;
    if (record)
      return Promise.resolve(
        retained
          ? this.snapshot(this.select(team, input.runId)!)
          : {
              runId: input.runId,
              phase: record.phase === 'closed' ? 'interrupted' : 'held',
              cleanup:
                record.phase === 'closed' && record.custody === 'released'
                  ? 'confirmed'
                  : 'unresolved',
            }
      );
    const result = Promise.withResolvers<ScheduledRunSnapshot>(),
      settled = Promise.withResolvers<void>();
    const running: ActiveRun = {
      team,
      binding,
      input,
      store:
        retained?.store ??
        new TeamOwnerStore(
          this.options.profile.owner.storageRoot,
          team.definition.binding.teamName
        ),
      result: result.promise,
      pending: settled.promise,
      rejectResult: result.reject,
      cancelled: false,
      running: true,
    };
    this.active.set(key, running);
    void result.promise.catch(() => {});
    let work: Promise<void>;
    try {
      // The same run owns the complete callback before source/Header/template code can reenter it.
      const captured = captureScheduledRun({
        ...this.options,
        team,
        input,
        store: running.store,
        captureLauncherSource: captureRecipeLauncherSourceSelection,
        assertPreparingCurrent: () => this.assertPending(running),
      });
      work = this.prepareAndExecute(running, captured, result.resolve);
    } catch (error) {
      work = Promise.reject(error);
    }
    void work
      .catch((error) => {
        result.reject(error);
      })
      .then(async () => {
        try {
          const stopping = this.runtime.stopCapturedSession(binding);
          void stopping.catch(() => {});
          try {
            running.provider?.seal();
          } finally {
            await Promise.allSettled([stopping, running.preparation]);
            await this.confirmCleanup(running);
          }
        } catch {
          running.cleanupConfirmed = false;
        } finally {
          running.running = false;
          try {
            const state = this.runtime.readCapturedSession(binding).record;
            if (
              this.active.get(key) === running &&
              running.cleanupConfirmed &&
              state?.phase === 'closed' &&
              state.custody === 'released'
            )
              this.active.delete(key);
            running.wake?.();
          } finally {
            settled.resolve();
          }
        }
      })
      .catch(() => {});
    return result.promise;
  }

  /** Private Main read: original run coordinates only; never prepares or restarts a scheduled child. */
  readTransportOriginal(team: HostedTeam, raw: unknown): ScheduledRunTransportOriginal {
    this.options.assertWriter();
    if (this.sealed) throw new RuntimeOwnerError('hold');
    const input = scheduledRunInputSchema.parse(structuredClone(raw));
    return team.owner.withLaunchAuthority(this.options.profile.principalId, 'read', () => {
      const retained = this.select(team, input.runId, false);
      if (retained && !isDeepStrictEqual(retained.capture.input, input))
        throw new RuntimeOwnerError('conflict');
      const binding = this.binding(team, input.runId, input.scheduleId);
      const key = runtimeDigest(binding), active = this.active.get(key);
      if (active && (active.team !== team || !isDeepStrictEqual(active.input, input)))
        throw new RuntimeOwnerError('conflict');
      const record = structuredClone(this.runtime.readCapturedSession(binding).record);
      // An already-owned preparation is not absence and cannot admit parallel recapture.
      if (active && !record) throw new RuntimeOwnerError('hold');
      const original: ScheduledRunTransportOriginal = retained
        ? { kind: record ? 'terminal' : 'retained',
            provider: retained.capture.input.config.providerId === 'codex' ? 'codex' : 'claude',
            projectPath: retained.capture.input.config.cwd, memberId: retained.capture.memberId,
            ...(retained.capture.source ? { source: structuredClone(retained.capture.source) } : {}) }
        : record
          ? { kind: 'terminal', provider: input.config.providerId === 'codex' ? 'codex' : 'claude',
              projectPath: input.config.cwd }
          : readFreshScheduledRunTransportOriginal(this.options.profile, team, input);
      retained?.assertOriginal();
      if (!retained && this.select(team, input.runId, false)) throw new RuntimeOwnerError('hold');
      if (!retained && !record && !isDeepStrictEqual(original,
          readFreshScheduledRunTransportOriginal(this.options.profile, team, input)))
        throw new RuntimeOwnerError('hold');
      if (this.active.get(key) !== active || !isDeepStrictEqual(
          this.runtime.readCapturedSession(binding).record, record)) throw new RuntimeOwnerError('hold');
      this.options.assertWriter();
      if (this.sealed) throw new RuntimeOwnerError('hold');
      return structuredClone(original);
    });
  }

  read(team: HostedTeam, runId: string, scheduleId: string): ScheduledRunSnapshot | null {
    this.options.assertWriter();
    const entry = this.select(team, runId);
    if (entry && entry.capture.input.scheduleId !== scheduleId)
      throw new RuntimeOwnerError('conflict');
    return entry ? this.snapshot(entry) : null;
  }

  async cancel(team: HostedTeam, runId: string, scheduleId: string): Promise<ScheduledRunSnapshot> {
    this.options.assertWriter();
    team.owner.withLaunchAuthority(this.options.profile.principalId, 'control', () => undefined);
    const binding = this.binding(team, runId, scheduleId),
      key = runtimeDigest(binding),
      active = this.active.get(key);
    if (active && active.team !== team) throw new RuntimeOwnerError('forbidden');
    let entry: ScheduledRunSelection | undefined, originalError: unknown;
    try {
      entry = this.select(team, runId);
    } catch (error) {
      originalError = error;
      // Lost identity cannot prevent retirement of the actual retained occurrence.
      // This checking-only view is never installed in the Runtime authority map.
      try {
        entry = this.select(team, runId, false);
      } catch {
        if (!active) throw error;
      }
    }
    if (entry && entry.capture.input.scheduleId !== scheduleId)
      throw new RuntimeOwnerError('conflict');
    if (active) {
      active.cancelled = true;
      active.rejectResult(new RuntimeOwnerError('hold'));
      active.wake?.();
    }
    // An unseen cancellation seals the original binding before a delayed start can arrive.
    const stopping = this.runtime.stopCapturedSession(binding);
    void stopping.catch(() => {});
    try {
      active?.provider?.seal();
    } catch {
      if (active) active.cleanupConfirmed = false;
    }
    await Promise.allSettled([stopping, active && this.confirmCleanup(active)]);
    await Promise.allSettled([active?.pending]);
    const cleanup = active ? await this.confirmCleanup(active) : true;
    const stopped = await this.runtime.stopCapturedSession(binding);
    const clean = stopped.phase === 'closed' && stopped.custody === 'released';
    if (clean && cleanup && this.active.get(key) === active) this.active.delete(key);
    if (originalError) throw originalError;
    return entry
      ? this.snapshot(entry)
      : {
          runId,
          phase: clean && cleanup ? 'interrupted' : 'held',
          cleanup: clean && cleanup ? 'confirmed' : 'unresolved',
        };
  }

  seal(): void {
    this.sealed = true;
    this.runtime.sealPreparations();
    for (const entry of this.active.values()) {
      entry.cancelled = true;
      entry.rejectResult(new RuntimeOwnerError('hold'));
      entry.provider?.seal();
      entry.wake?.();
    }
  }

  async close(): Promise<void> {
    this.seal();
    const entries = [...this.active.values()];
    // Begin physical retirement before waiting for any pending native open or control.
    await Promise.allSettled(
      entries.flatMap((entry) => [
        this.runtime.stopCapturedSession(entry.binding),
        this.confirmCleanup(entry),
      ])
    );
    await Promise.allSettled(entries.map((entry) => entry.pending));
    await this.runtime.settlePreparations();
    const cleanup = await Promise.allSettled(entries.map((entry) => this.confirmCleanup(entry)));
    const records = await Promise.all(
      entries.map((entry) => this.runtime.stopCapturedSession(entry.binding))
    );
    if (
      cleanup.some((result) => result.status === 'rejected' || result.value === false) ||
      records.some((record) => record.phase !== 'closed' || record.custody !== 'released')
    )
      throw new RuntimeOwnerError('hold');
    for (const entry of entries) {
      const key = runtimeDigest(entry.binding);
      if (this.active.get(key) === entry) this.active.delete(key);
    }
  }

  private async confirmCleanup(entry: ActiveRun): Promise<boolean> {
    entry.cleanupConfirmed = false;
    entry.cleanupConfirmed = (await entry.provider?.cleanup()) ?? true;
    return entry.cleanupConfirmed;
  }

  private binding(team: HostedTeam, runId: string, scheduleId: string): RuntimeBinding {
    return {
      backendId: team.definition.binding.backendId,
      teamId: team.definition.binding.teamId,
      runId: 'scheduled-standalone',
      memberId: effectId('scheduled-member', scheduleId),
      generation: runId,
    };
  }

  private select(
    team: HostedTeam,
    runId: string,
    observeHeader = true
  ): ScheduledRunSelection | undefined {
    return team.owner.withLaunchAuthority(this.options.profile.principalId, 'read', () => {
      const store = new TeamOwnerStore(
          this.options.profile.owner.storageRoot,
          team.definition.binding.teamName
        ),
        capture = readScheduledRunCapture(store, runId);
      if (!capture) return undefined;
      if (capture.teamScope !== runtimeDigest(team.definition.scope))
        throw new RuntimeOwnerError('forbidden');
      const assertOriginal = observeScheduledRunOriginal({
        profile: this.options.profile,
        team,
        store,
        capture,
        captureFingerprintIdentity: this.options.captureFingerprintIdentity,
        assertWriter: this.options.assertWriter,
        observeHeader,
      });
      const entry = {
        team,
        store,
        capture,
        assertOriginal,
        ...scheduledRunIdentity(this.options.profile, team, capture),
      };
      if (observeHeader) this.selected.set(runtimeDigest(entry.binding), entry);
      return entry;
    });
  }

  private snapshot(entry: ScheduledRunSelection): ScheduledRunSnapshot {
    entry.assertOriginal();
    const record = this.runtime.readSession(entry.binding).record;
    const active = this.active.get(runtimeDigest(entry.binding));
    if (active && active.cleanupConfirmed !== true && record?.phase === 'closed')
      return {
        runId: entry.capture.input.runId,
        phase: active.running ? 'running' : 'held',
        cleanup: 'unresolved',
      };
    return projectScheduledRun(
      entry.capture,
      record,
      this.runtime.readActivitySnapshot(entry.binding),
      active?.running === true
    );
  }

  private current(entry: ActiveRun): boolean {
    try {
      this.assert(entry);
      return true;
    } catch {
      return false;
    }
  }
  private assertPending(entry: ActiveRun): void {
    this.options.assertWriter();
    if (this.sealed || entry.cancelled || this.active.get(runtimeDigest(entry.binding)) !== entry)
      throw new RuntimeOwnerError('hold');
    entry.team.owner.withLaunchAuthority(
      this.options.profile.principalId,
      'control',
      () => undefined
    );
  }
  private assertObservation(entry: ActiveRun): void {
    this.options.assertWriter();
    if (
      this.sealed ||
      this.active.get(runtimeDigest(entry.binding)) !== entry ||
      !entry.selection ||
      !entry.preparedRecipe
    )
      throw new RuntimeOwnerError('hold');
    entry.team.owner.withLaunchAuthority(
      this.options.profile.principalId,
      'control',
      (revision) => {
        if (revision !== entry.selection!.capture.authorityRevision)
          throw new RuntimeOwnerError('forbidden');
        entry.selection!.assertOriginal();
        entry.preparedRecipe!.assertCurrent();
      }
    );
  }
  private assert(entry: ActiveRun): void {
    this.assertPending(entry);
    this.assertObservation(entry);
  }

  private async prepareAndExecute(
    entry: ActiveRun,
    captured: ReturnType<typeof captureScheduledRun>,
    published: (value: ScheduledRunSnapshot) => void
  ): Promise<void> {
    const prepared = await captured.prepare();
    this.assertPending(entry);
    const selection = this.select(entry.team, entry.input.runId);
    if (
      !selection ||
      !isDeepStrictEqual(selection.capture, prepared.capture) ||
      !isDeepStrictEqual(selection.binding, entry.binding)
    )
      throw new RuntimeOwnerError('hold');
    entry.selection = selection;
    entry.preparedRecipe = prepared;
    this.assert(entry);
    published(this.snapshot(selection));
    await this.execute(entry);
  }

  private async execute(entry: ActiveRun): Promise<void> {
    this.assert(entry);
    const selection = entry.selection!;
    const prior = this.store.fenced(entry.binding, (tx) =>
      tx.siblings().find((value) => runtimeDigest(value.binding) !== runtimeDigest(entry.binding))
    );
    // A later cron occurrence is a distinct intent. It still requires every original native owner
    // to be closed/released; it never replays an uncertain input from an earlier occurrence.
    const opened = prior
      ? await this.runtime.openFreshMemberSession(
          { sourceBinding: prior.binding, binding: entry.binding, config: selection.config },
          () => this.assert(entry)
        )
      : await this.runtime.openSession({ binding: entry.binding, config: selection.config }, () =>
          this.assert(entry)
        );
    if (opened.phase !== 'allocated' || !opened.nativeReady) return;
    this.assert(entry);
    const inputId = entry.input.runId;
    const admitted = await this.runtime.admitDelivery({
      binding: entry.binding,
      inputId,
      deliveryId: inputId,
      messageId: inputId,
      content: entry.input.config.prompt,
    });
    if (admitted.outcome !== 'admitted') return;
    this.assert(entry);
    await this.runtime.dispatchNext(entry.binding);
    for (;;) {
      const state = this.runtime.readCapturedSession(entry.binding).record;
      const input = state?.inputs.find((value) => value.intent.inputId === inputId);
      if (
        !state ||
        !this.current(entry) ||
        state.phase !== 'allocated' ||
        (input?.phase !== 'consumed' && input?.phase !== 'claimed') ||
        state.interactions.some((value) => value.phase === 'pending') ||
        state.diagnostic === 'observe-ended' ||
        state.diagnostic === 'observe-failed'
      )
        break;
      await new Promise<void>((resolve) => {
        // Provider operation deadlines remain intact; a one-shot has no new app wall-clock cap.
        const timer = setTimeout(wake, 1000);
        function wake() {
          clearTimeout(timer);
          if (entry.wake === wake) delete entry.wake;
          resolve();
        }
        entry.wake = wake;
      });
    }
  }
}
