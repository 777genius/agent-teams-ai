import { performance } from 'node:perf_hooks';
import { createOpenCodeV2OwnedSessionClient } from '@agent-teams/provider-implementations/opencode';
import { awaitOpenCodeV2OwnerReadback } from './OpenCodeV2OwnerReadback.js';

import type { OpenCodeV2TransportConfig } from '@agent-teams/provider-implementations/opencode';

type OwnedClient = ReturnType<typeof createOpenCodeV2OwnedSessionClient>;
export type OpenCodeV2ReadOnlyClient = Pick<OwnedClient,
  'identity' | 'readSession' | 'readCatalog' | 'savedPermissionsEmpty' |
  'builtinPluginsOnly' | 'readMcp' | 'instructions'>;
interface SnapshotAuthority {
  /** Physical owner check: snapshot entry, custody brackets and the final result check. */
  assertCurrent(): void;
  /** In-process lease check between those boundaries. */
  assertLease(): void;
  assertCustody(signal: AbortSignal): Promise<void>;
  cleanupUnknown(): void;
}
const unavailable = (): never => { throw new Error('OpenCode V2 read snapshot unavailable'); };

type SnapshotStage = 'initial-custody' | 'client' | 'callback' | 'pending-reads' | 'clone' |
  'dispose' | 'final-custody' | 'result-current' | 'complete';
interface OpenCodeV2ReadSnapshotObservation {
  readonly outcome: 'succeeded' | 'failed';
  readonly stage: SnapshotStage;
  readonly startedAtMs: number;
  readonly endedAtMs: number;
  readonly failedAtMs: number | null;
  readonly deadline: number;
  readonly parentDeadline: number;
  readonly finalCustodyStartedAtMs: number | null;
  readonly finalCustodyRemainingMs: number | null;
  readonly deadlineExpired: boolean;
  readonly localAborted: boolean;
  readonly parentAborted: boolean;
  readonly requests: number;
  readonly pendingReads: number;
}
// Internal TEST listener storage only: the preload must not import the provider graph early.
const snapshotObservationEvent = 'agent-teams:opencode-v2:read-snapshot-settled';

interface SnapshotObservationState {
  readonly startedAtMs: number;
  readonly deadline: number;
  readonly parentDeadline: number;
  finalCustodyStartedAtMs: number | null;
  finalCustodyRemainingMs: number | null;
  stage: SnapshotStage;
  failure?: Pick<OpenCodeV2ReadSnapshotObservation,
    'stage' | 'failedAtMs' | 'deadlineExpired' | 'localAborted' | 'parentAborted' | 'pendingReads'>;
}
function beginSnapshotObservation(deadline: number, parentDeadline: number): SnapshotObservationState | undefined {
  // No diagnostic allocation or clock sampling in the normal Host without observers.
  try {
    if (process.listenerCount(snapshotObservationEvent) === 0) return undefined;
    return { startedAtMs: Math.floor(performance.now()), deadline, parentDeadline, stage: 'initial-custody',
      finalCustodyStartedAtMs: null, finalCustodyRemainingMs: null };
  } catch { return undefined; }
}
function failSnapshotObservation(observation: SnapshotObservationState | undefined,
  controller: AbortController, parent: AbortSignal | undefined, pendingReads: number): void {
  try {
    if (observation && !observation.failure) observation.failure = {
      stage: observation.stage, failedAtMs: Math.floor(performance.now()),
      deadlineExpired: Date.now() >= observation.deadline, localAborted: controller.signal.aborted,
      parentAborted: parent?.aborted === true, pendingReads,
    };
  } catch { /* Passive clock observation cannot replace the original failure. */ }
}
function snapshotSignalState(observation: SnapshotObservationState | undefined,
  controller: AbortController, parent: AbortSignal | undefined) {
  if (!observation) return undefined;
  try { return { localAborted: controller.signal.aborted, parentAborted: parent?.aborted === true }; }
  catch { return undefined; }
}
function publishSnapshotObservation(observation: SnapshotObservationState | undefined,
  requests: number, pendingReads: number, localAborted: boolean, parentAborted: boolean): void {
  if (!observation) return;
  try {
    const observers = process.rawListeners(snapshotObservationEvent);
    if (observers.length === 0) return;
    const value: Readonly<OpenCodeV2ReadSnapshotObservation> = Object.freeze({
      outcome: observation.stage === 'complete' ? 'succeeded' : 'failed', stage: observation.stage,
      startedAtMs: observation.startedAtMs, endedAtMs: Math.floor(performance.now()), failedAtMs: null,
      deadline: observation.deadline, parentDeadline: observation.parentDeadline,
      finalCustodyStartedAtMs: observation.finalCustodyStartedAtMs,
      finalCustodyRemainingMs: observation.finalCustodyRemainingMs,
      deadlineExpired: Date.now() >= observation.deadline, localAborted, parentAborted, requests, pendingReads,
      ...observation.failure,
    });
    // Never publish/emit: diagnostics_channel rethrows subscriber failures on nextTick,
    // and EventEmitter does not isolate rejected observers. Raw once wrappers retain removal/this.
    for (const observer of observers) {
      try { void Promise.resolve(Reflect.apply(observer, process, [value])).catch(() => undefined); }
      catch { /* A throwing callback or thenable cannot affect the completed snapshot. */ }
    }
  } catch { /* Passive settlement reporting cannot affect native cleanup or the result. */ }
}

/** One finite read pass for the same owned child. No bytes or native authority are cached. */
export async function readOpenCodeV2Snapshot<T>(
  supplied: OpenCodeV2TransportConfig,
  authority: SnapshotAuthority,
  callback: (client: OpenCodeV2ReadOnlyClient) => Promise<T>,
): Promise<T> {
  const config = { ...supplied }, checkOwner = authority.assertCurrent,
    checkLeaseOwner = authority.assertLease,
    fullCustody = authority.assertCustody, cleanupUnknown = authority.cleanupUnknown;
  if (!Number.isSafeInteger(config.deadline)) return unavailable();
  const deadline = Math.min(config.deadline, Date.now() + 30_000);
  if (Date.now() >= deadline) return unavailable();
  const controller = new AbortController();
  const signal = config.signal ? AbortSignal.any([config.signal, controller.signal]) : controller.signal;
  const timer = setTimeout(() => controller.abort(), Math.max(0, deadline - Date.now()));
  let active = true, requests = 0, pendingReads = 0;
  const observation = beginSnapshotObservation(deadline, config.deadline);
  const check = () => {
    signal.throwIfAborted(); checkOwner(); signal.throwIfAborted();
    if (Date.now() >= deadline) unavailable();
  };
  const checkLease = () => {
    if (!active) unavailable();
    signal.throwIfAborted(); checkLeaseOwner(); signal.throwIfAborted();
    if (Date.now() >= deadline) unavailable();
  };
  const attest = async () => {
    check();
    await awaitOpenCodeV2OwnerReadback(() => fullCustody(signal), signal);
    check();
  };
  const read = <R>(invoke: () => Promise<R>): Promise<R> => {
    const work = (async () => {
      checkLease(); pendingReads++;
      try { return await invoke(); } finally { pendingReads--; }
    })();
    // A borrowed function may be invoked without awaiting its refusal. It still
    // cannot issue I/O after settlement, and its rejection is always observed.
    void work.catch(() => undefined);
    return work;
  };
  try {
    await attest();
    if (observation) observation.stage = 'client';
    const fetchImpl = config.fetchImpl ?? fetch, readPassword = config.readPassword;
    const client = createOpenCodeV2OwnedSessionClient({
      ...config, signal, deadline,
      beforeRequest: async requestSignal => {
        checkLease(); requestSignal.throwIfAborted();
        if (++requests > 16) unavailable();
      },
      readPassword: () => {
        checkLease(); const password = readPassword(); checkLease(); return password;
      },
      fetchImpl: (input, init) => {
        checkLease();
        const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
        if (method !== 'GET') return unavailable();
        return fetchImpl(input, init);
      },
    });
    // Actual methods, not only a narrower TypeScript view of the mutating client.
    const port: OpenCodeV2ReadOnlyClient = Object.freeze({
      identity: () => read(() => client.identity()),
      readSession: () => read(() => client.readSession()),
      readCatalog: (providerId: string) => read(() => client.readCatalog(providerId)),
      savedPermissionsEmpty: () => read(() => client.savedPermissionsEmpty()),
      builtinPluginsOnly: () => read(() => client.builtinPluginsOnly()),
      readMcp: () => read(() => client.readMcp()),
      instructions: () => read(() => client.instructions()),
    });
    let failed = false, failure: unknown, result!: T;
    try {
      if (observation) observation.stage = 'callback';
      result = await awaitOpenCodeV2OwnerReadback(() => callback(port), signal);
      if (observation) observation.stage = 'pending-reads';
      if (pendingReads !== 0) unavailable();
      // All pinned read methods return finite DTOs. Never export a lazy stream,
      // promise or a borrowed native function across this snapshot boundary.
      if (observation) observation.stage = 'clone';
      result = structuredClone(result);
    } catch (error) { failSnapshotObservation(observation, controller, config.signal, pendingReads); failed = true; failure = error; }
    finally { active = false; }
    if (observation) observation.stage = 'dispose';
    try { await client.dispose(); }
    catch (error) {
      failSnapshotObservation(observation, controller, config.signal, pendingReads);
      cleanupUnknown();
      if (!failed) { failed = true; failure = error; }
    }
    if (failed) throw failure;
    if (observation) {
      observation.stage = 'final-custody';
      try {
        const startedAtMs = Math.floor(performance.now());
        const remainingMs = Math.max(0, Math.min(30_000, deadline - Date.now()));
        observation.finalCustodyStartedAtMs = startedAtMs;
        observation.finalCustodyRemainingMs = remainingMs;
      } catch { /* Passive phase sampling cannot change the original custody read. */ }
    }
    await attest();
    if (observation) observation.stage = 'result-current';
    check();
    if (observation) observation.stage = 'complete';
    return result;
  } catch (error) {
    failSnapshotObservation(observation, controller, config.signal, pendingReads);
    throw error;
  } finally {
    active = false;
    clearTimeout(timer);
    const observedSignals = snapshotSignalState(observation, controller, config.signal);
    controller.abort();
    if (observedSignals) publishSnapshotObservation(observation, requests, pendingReads,
      observedSignals.localAborted, observedSignals.parentAborted);
  }
}
