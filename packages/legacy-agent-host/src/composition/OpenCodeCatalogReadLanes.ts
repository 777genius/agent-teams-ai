import type { OpenCodeCatalogPhase } from '../adapters/providers/createClaudeCloseDiagnostic.js';

export type CatalogReadObserver = (phase: OpenCodeCatalogPhase) => void;

/** What one participant contributes once the lane reaches its read. */
export interface CatalogReadStart<P> {
  readonly profile: P;
  /** This participant's own absolute deadline; it never bounds another participant. */
  readonly deadline: number;
  /** Stage diagnostics of the physical read; only the participant that drives the read receives them. */
  readonly observe?: CatalogReadObserver | undefined;
}

/** One caller of a lane read; its checks run separately from every other participant. */
export interface CatalogReadParticipant<P, T> {
  /** Runs when the lane reaches the read; a throw refuses only this participant. */
  start(): CatalogReadStart<P>;
  /** Runs before this participant receives the shared result; a throw refuses only it. */
  finish(result: T): void;
  /** Refusal for this participant when its own deadline passes before the shared read settles. */
  expired(): unknown;
}

interface Admission<P, T> {
  readonly participant: CatalogReadParticipant<P, T>;
  readonly result: PromiseWithResolvers<T>;
  settled: boolean;
}

interface WaitingRead<P, T> {
  readonly admissions: Admission<P, T>[];
}

/**
 * Serializes reads per lane: the whole previous read completes before the next one
 * starts, so a mode change cannot close a child that another read still uses.
 *
 * An identical request may join a read only while that read is still waiting in its
 * lane. The physical read then starts after every participant's admission, so nobody
 * receives data older than its own admission. A started, completed or failed read is
 * never handed to a later request: there is no result cache and no freshness window.
 */
export class OpenCodeCatalogReadLanes<P, T> {
  readonly #tails = new Map<string, Promise<void>>();
  readonly #waiting = new Map<string, Map<string, WaitingRead<P, T>>>();

  read(
    laneId: string,
    requestKey: string,
    participant: CatalogReadParticipant<P, T>,
    physical: (profile: P, deadline: number, observe: CatalogReadObserver | undefined) => Promise<T>
  ): { readonly joined: boolean; readonly result: Promise<T> } {
    const admission: Admission<P, T> = {
      participant,
      result: Promise.withResolvers<T>(),
      settled: false,
    };
    const queued = this.#waiting.get(laneId)?.get(requestKey);
    if (queued) {
      queued.admissions.push(admission);
      return { joined: true, result: admission.result.promise };
    }
    const waiting: WaitingRead<P, T> = { admissions: [admission] };
    const lane = this.#waiting.get(laneId) ?? new Map<string, WaitingRead<P, T>>();
    lane.set(requestKey, waiting);
    this.#waiting.set(laneId, lane);
    const release = () => {
      if (this.#tails.get(laneId) === tail) this.#tails.delete(laneId);
    };
    const tail: Promise<void> = (this.#tails.get(laneId) ?? Promise.resolve())
      .then(() => {
        this.#leave(laneId, requestKey, waiting);
        return runRead(waiting.admissions, physical);
      })
      .then(release, release);
    this.#tails.set(laneId, tail);
    return { joined: false, result: admission.result.promise };
  }

  /** Settles after every read already admitted to any lane; never rejects. */
  settled(): Promise<void>[] {
    return [...this.#tails.values()];
  }

  #leave(laneId: string, requestKey: string, waiting: WaitingRead<P, T>): void {
    const lane = this.#waiting.get(laneId);
    if (lane?.get(requestKey) !== waiting) return;
    lane.delete(requestKey);
    if (lane.size === 0) this.#waiting.delete(laneId);
  }
}

function resolveOnce<P, T>(admission: Admission<P, T>, value: T): void {
  if (admission.settled) return;
  admission.settled = true;
  admission.result.resolve(value);
}

function rejectOnce<P, T>(admission: Admission<P, T>, error: unknown): void {
  if (admission.settled) return;
  admission.settled = true;
  admission.result.reject(error);
}

/** Never rejects: every participant receives its own outcome through its own promise. */
async function runRead<P, T>(
  admissions: readonly Admission<P, T>[],
  physical: (profile: P, deadline: number, observe: CatalogReadObserver | undefined) => Promise<T>
): Promise<void> {
  const admitted: { readonly admission: Admission<P, T>; readonly start: CatalogReadStart<P> }[] =
    [];
  for (const admission of admissions) {
    try {
      admitted.push({ admission, start: admission.participant.start() });
    } catch (error) {
      // A refused participant settles now; it never waits for the others' read.
      rejectOnce(admission, error);
    }
  }
  // The read is driven by the latest admitted deadline, so no participant's deadline cuts
  // the read short for another. That participant also receives the stage diagnostics: it
  // is the one still waiting when a stage stalls. Earlier participants stop waiting at
  // their own deadline.
  const driver = admitted.reduce<(typeof admitted)[number] | undefined>(
    (latest, row) => (latest && latest.start.deadline >= row.start.deadline ? latest : row),
    undefined
  );
  if (!driver) return;
  const deadline = driver.start.deadline;
  const timers = admitted
    .filter((row) => row.start.deadline < deadline)
    .map(({ admission, start }) =>
      setTimeout(
        () => rejectOnce(admission, admission.participant.expired()),
        Math.max(0, start.deadline - Date.now())
      )
    );
  try {
    let value: T;
    try {
      value = await physical(driver.start.profile, deadline, driver.start.observe);
    } catch (error) {
      for (const { admission } of admitted) rejectOnce(admission, error);
      return;
    }
    // A timer can fire late (for example behind a long synchronous parse or clone), so a
    // participant with an earlier deadline re-checks it at the moment of its own delivery
    // instead of trusting the timer. The read deadline itself is enforced by the physical read.
    const expiredNow = (start: CatalogReadStart<P>) =>
      start.deadline < deadline && Date.now() >= start.deadline;
    const open = admitted.filter((row) => !row.admission.settled);
    open.forEach(({ admission, start }, index) => {
      try {
        if (expiredNow(start)) throw admission.participant.expired();
        admission.participant.finish(value);
        // Participants never share mutable result state; the last one takes the original.
        const delivered = index === open.length - 1 ? value : structuredClone(value);
        if (expiredNow(start)) throw admission.participant.expired();
        resolveOnce(admission, delivered);
      } catch (error) {
        rejectOnce(admission, error);
      }
    });
  } finally {
    for (const timer of timers) clearTimeout(timer);
  }
}
