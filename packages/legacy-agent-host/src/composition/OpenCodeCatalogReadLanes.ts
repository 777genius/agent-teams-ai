/** One caller of a lane read; its checks run separately from every other participant. */
export interface CatalogReadParticipant<P, T> {
  /** Runs when the lane reaches the read; a throw refuses only this participant. */
  start(): { readonly profile: P; readonly deadline: number };
  /** Runs before this participant receives the shared result; a throw refuses only it. */
  finish(result: T): void;
}

type Outcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: unknown };

interface Admission<P, T> {
  readonly participant: CatalogReadParticipant<P, T>;
  refusal?: { readonly error: unknown };
}

interface WaitingRead<P, T> {
  readonly admissions: Admission<P, T>[];
  readonly outcome: Promise<Outcome<T>>;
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
    const admission: Admission<P, T> = { participant };
    const queued = this.#waiting.get(laneId)?.get(requestKey);
    if (queued) {
      queued.admissions.push(admission);
      return { joined: true, result: deliver(queued.outcome, admission) };
    }
    const admissions = [admission];
    const outcome = (this.#tails.get(laneId) ?? Promise.resolve())
      .then(() => {
        this.#leave(laneId, requestKey, waiting);
        return startRead(admissions, physical);
      })
      .then(
        (value): Outcome<T> => ({ ok: true, value }),
        (error: unknown): Outcome<T> => ({ ok: false, error })
      );
    const waiting: WaitingRead<P, T> = { admissions, outcome };
    const lane = this.#waiting.get(laneId) ?? new Map<string, WaitingRead<P, T>>();
    lane.set(requestKey, waiting);
    this.#waiting.set(laneId, lane);
    const tail = outcome.then(() => {
      if (this.#tails.get(laneId) === tail) this.#tails.delete(laneId);
    });
    this.#tails.set(laneId, tail);
    return { joined: false, result: deliver(outcome, admission) };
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

async function startRead<P, T>(
  admissions: readonly Admission<P, T>[],
  physical: (profile: P, deadline: number) => Promise<T>
): Promise<T> {
  let admitted: { profile: P; deadline: number } | undefined;
  for (const admission of admissions) {
    try {
      const started = admission.participant.start();
      // The shared read never outlives the earliest remaining participant deadline.
      admitted = admitted
        ? { profile: admitted.profile, deadline: Math.min(admitted.deadline, started.deadline) }
        : { profile: started.profile, deadline: started.deadline };
    } catch (error) {
      admission.refusal = { error };
    }
  }
  // Every participant already owns its refusal; nothing physical runs for nobody.
  if (!admitted) throw new Error('catalog read has no admitted participant');
  return physical(admitted.profile, admitted.deadline);
}

async function deliver<P, T>(outcome: Promise<Outcome<T>>, admission: Admission<P, T>): Promise<T> {
  const settled = await outcome;
  if (admission.refusal) throw admission.refusal.error;
  if (!settled.ok) throw settled.error;
  admission.participant.finish(settled.value);
  // Participants never share mutable result state.
  return structuredClone(settled.value);
}
