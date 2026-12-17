/** One caller of a lane read; its checks run separately from every other participant. */
export interface CatalogReadParticipant<P, T> {
  /** Runs when the lane reaches the read; a throw refuses only this participant. */
  start(): { readonly profile: P; readonly deadline: number };
  /** Runs before this participant receives the shared result; a throw refuses only it. */
  finish(result: T): void;
}

interface Admission<P, T> {
  readonly participant: CatalogReadParticipant<P, T>;
  readonly result: PromiseWithResolvers<T>;
  refused: boolean;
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
    physical: (profile: P, deadline: number) => Promise<T>
  ): { readonly joined: boolean; readonly result: Promise<T> } {
    const admission: Admission<P, T> = {
      participant,
      result: Promise.withResolvers<T>(),
      refused: false,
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

/** Never rejects: every participant receives its own outcome through its own promise. */
async function runRead<P, T>(
  admissions: readonly Admission<P, T>[],
  physical: (profile: P, deadline: number) => Promise<T>
): Promise<void> {
  let admitted: { profile: P; deadline: number } | undefined;
  for (const admission of admissions) {
    try {
      const started = admission.participant.start();
      // The shared read never outlives the earliest remaining participant deadline.
      admitted = admitted
        ? { profile: admitted.profile, deadline: Math.min(admitted.deadline, started.deadline) }
        : { profile: started.profile, deadline: started.deadline };
    } catch (error) {
      // A refused participant settles now; it never waits for the others' read.
      admission.refused = true;
      admission.result.reject(error);
    }
  }
  if (!admitted) return;
  let value: T;
  try {
    value = await physical(admitted.profile, admitted.deadline);
  } catch (error) {
    for (const admission of admissions) if (!admission.refused) admission.result.reject(error);
    return;
  }
  for (const admission of admissions) {
    if (admission.refused) continue;
    try {
      admission.participant.finish(value);
      // Participants never share mutable result state.
      admission.result.resolve(structuredClone(value));
    } catch (error) {
      admission.result.reject(error);
    }
  }
}
