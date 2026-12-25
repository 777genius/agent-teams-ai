import { isHostLaunchStartingError } from '../../contracts/connections';
import { HostTeamOperationError } from '../../contracts/taskSubmission';

import type { BackendConnectionSnapshot } from '../../contracts/connections';
import type { BackendLaunchSnapshot } from '../../contracts/launch';
import type { AgentBackendApi, BackendRuntimeSnapshot } from '../../contracts/operations';

type Connection = BackendConnectionSnapshot['bindings'][number];
type CurrentScope = () => boolean;
export interface HostTeamRuntimeState {
  launch: BackendLaunchSnapshot;
  sessions: BackendRuntimeSnapshot[];
  alive: boolean | undefined;
  unknownMembers: string[];
}

/**
 * Concurrent Stops per project. Several projects of one Stop each take their own share, so the
 * Host's shared request limit, not this number, bounds the total.
 */
const STOP_CONCURRENCY = 4;
const EARLY_MEMBER_STATUSES = new Set<string>(['not-started', 'pending-bootstrap']);
export const START_WAIT_MS = 15_000;
const DEFAULT_TIMING = {
  startPollMs: 500,
  sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
};
export interface StopOptions {
  /** User Stop/Cancel only: replay Stop for a member still starting instead of holding. Budget Stop never. */
  waitForStart?: boolean;
  /** Absolute end of the wait, shared by every Team of one user Stop. */
  deadlineMs?: number;
}

/** Ordinary controls keep the original captured owner and every selected member generation. */
export function createHostTeamLifecycle(
  backend: Pick<AgentBackendApi, 'invoke'>,
  timing: typeof DEFAULT_TIMING = DEFAULT_TIMING
) {
  function current(
    check: CurrentScope,
    outcome: 'not-dispatched' | 'unknown' = 'not-dispatched'
  ): void {
    if (!check()) throw new HostTeamOperationError('forbidden', outcome);
  }
  async function readLaunch(
    connection: Connection,
    check: CurrentScope
  ): Promise<BackendLaunchSnapshot | null> {
    current(check);
    const result = await backend.invoke({
      handle: connection.handle,
      commandId: crypto.randomUUID(),
      operation: 'team.launch.read',
      payload: {},
    });
    current(check);
    if (!result.ok) throw new HostTeamOperationError(result.code, result.outcome);
    if (result.value === null) return null;
    if (!('launchId' in result.value) || !('members' in result.value))
      throw new HostTeamOperationError('invalid-result', 'unknown');
    return result.value;
  }
  async function read(
    connection: Connection,
    check: CurrentScope
  ): Promise<HostTeamRuntimeState | null> {
    const launch = await readLaunch(connection, check);
    if (!launch) return null;
    // Keep one control request in flight even for the maximum roster, rather
    // than exhausting the Host's reserved control slots with our own read.
    const sessions: BackendRuntimeSnapshot[] = [];
    const unknownMembers = launch.members
      .filter((member) => member.generation === null && !member.noAllocation)
      .map((member) => member.memberId);
    for (const member of launch.members.filter((member) => member.generation !== null)) {
      current(check);
      try {
        const state = await backend.invoke({
          handle: connection.handle,
          commandId: crypto.randomUUID(),
          operation: 'runtime.read',
          payload: { memberId: member.memberId, expectedGeneration: member.generation! },
        });
        current(check);
        if (!state.ok) {
          if (state.code === 'forbidden' || state.code === 'conflict')
            throw new HostTeamOperationError(state.code, state.outcome);
          unknownMembers.push(member.memberId);
          continue;
        }
        if (
          !state.value ||
          !('attached' in state.value) ||
          state.value.memberId !== member.memberId ||
          state.value.generation !== member.generation
        )
          throw new HostTeamOperationError('invalid-result', 'unknown');
        sessions.push(state.value);
      } catch (error) {
        current(check);
        if (
          error instanceof HostTeamOperationError &&
          ['forbidden', 'conflict', 'invalid-result'].includes(error.code)
        )
          throw error;
        unknownMembers.push(member.memberId);
      }
    }
    current(check);
    const alive = sessions.some((state) => state.attached)
      ? true
      : unknownMembers.length > 0 || sessions.some((state) => state.custody !== 'released')
        ? undefined
        : false;
    return { launch, sessions, alive, unknownMembers };
  }
  /**
   * A launched Team whose saved roster changed after Stop has no current launch. Only the Host's
   * atomic released proof turns that absence into a stopped Team; any refusal stays unproven.
   */
  async function readReleasedAbsence(
    connection: Connection,
    check: CurrentScope
  ): Promise<boolean> {
    current(check);
    const result = await backend.invoke({
      handle: connection.handle,
      commandId: crypto.randomUUID(),
      operation: 'team.launch.read',
      payload: { requireReleased: true },
    });
    current(check);
    return result.ok && result.value === null;
  }
  async function stop(
    connection: Connection,
    check: CurrentScope,
    options?: StopOptions
  ): Promise<void> {
    const launch = await readLaunch(connection, check);
    if (!launch) throw new HostTeamOperationError('unsupported', 'not-dispatched');
    await stopCaptured(connection, launch, check, options);
  }
  /**
   * `pass` sends every Stop once; `settle` replays members that are still starting, then reports.
   * A multi-project Stop passes every project before it settles any of them.
   */
  function captureStopPhases(
    connection: Connection,
    launch: BackendLaunchSnapshot,
    check: CurrentScope,
    options: StopOptions = {}
  ): { pass(): Promise<void>; settle(): Promise<void> } {
    current(check);
    // Capture every destination and command identity before the first effect. A retained
    // uncertain Stop replays these exact requests; it never allocates new command identities
    // or moves the intent onto a replacement generation.
    const requests = launch.members
      .filter((member) => member.generation !== null)
      .map((member) => ({
        // A member the Host has not opened yet refuses Stop with a hold until its session exists.
        early: EARLY_MEMBER_STATUSES.has(member.status),
        request: {
          handle: connection.handle,
          commandId: crypto.randomUUID(),
          operation: 'runtime.stop' as const,
          payload: { memberId: member.memberId, expectedGeneration: member.generation! },
        },
      }));
    // An absent binding is not an original no-allocation proof. Release every
    // known generation, while retaining uncertainty for any unbound allocation.
    const unboundAllocation = launch.members.some(
      (member) => member.generation === null && !member.noAllocation
    );
    type Item = (typeof requests)[number];
    // One attempt: `done`, or `again` while a member that is still starting has not released yet.
    const attempt = async (
      { request, early }: Item,
      replay: boolean
    ): Promise<'done' | 'again'> => {
      // A replay of a Stop already sent keeps "not proven stopped" if the context changed meanwhile.
      if (replay && options.waitForStart && early && !check())
        throw new HostTeamOperationError('launch-starting', 'unknown', request.commandId);
      current(check);
      const result = await backend.invoke(request);
      const mayRetry = options.waitForStart && early;
      // A changed context while a member is still starting is still "not proven stopped".
      const again = (): 'again' => {
        if (!check())
          throw new HostTeamOperationError('launch-starting', 'unknown', request.commandId);
        return 'again';
      };
      if (!result.ok) {
        // A member the Host has not opened yet holds; the same command succeeds once it is open.
        if (result.code === 'hold' && mayRetry) return again();
        current(check, 'unknown');
        throw new HostTeamOperationError(result.code, result.outcome, request.commandId);
      }
      const value = result.value;
      const state =
        value &&
        'attached' in value &&
        value.memberId === request.payload.memberId &&
        value.generation === request.payload.expectedGeneration
          ? value
          : null;
      const settled = state !== null && !state.attached && state.custody === 'released';
      // A sealed record whose process is still opening is released only after the open settles.
      if (state && !settled && mayRetry) return again();
      current(check, 'unknown');
      if (!settled) throw new HostTeamOperationError('hold', 'unknown', request.commandId);
      return 'done';
    };
    let deadline = 0;
    // Failures keep capture order so the reported one does not depend on timing.
    const outcomes: unknown[] = new Array(requests.length);
    let waiting: number[] = [];
    const pool = async (
      indexes: number[],
      replay: boolean,
      onDone: (index: number, state: 'done' | 'again') => void
    ) => {
      let next = 0;
      await Promise.all(
        Array.from({ length: Math.min(STOP_CONCURRENCY, indexes.length) }, async () => {
          while (next < indexes.length) {
            const index = indexes[next++];
            try {
              onDone(index, await attempt(requests[index], replay));
            } catch (error) {
              outcomes[index] = error;
            }
          }
        })
      );
    };
    return {
      async pass() {
        // A retained Stop replays the same requests from a clean slate.
        outcomes.fill(undefined);
        waiting = [];
        deadline = options.deadlineMs ?? Date.now() + START_WAIT_MS;
        // Everyone gets one pass first, so starting members never delay the running ones.
        await pool(
          requests.map((_request, index) => index),
          false,
          (index, state) => state === 'again' && waiting.push(index)
        );
      },
      async settle() {
        while (waiting.length && Date.now() < deadline) {
          await timing.sleep(timing.startPollMs);
          const retry = waiting.sort((x, y) => x - y);
          waiting = [];
          await pool(retry, true, (index, state) => state === 'again' && waiting.push(index));
        }
        // The wait expired with the launch still starting: the Team is not proven stopped.
        for (const index of waiting)
          outcomes[index] = new HostTeamOperationError(
            'launch-starting',
            'unknown',
            requests[index].request.commandId
          );
        waiting = [];
        const failures: unknown[] = unboundAllocation
          ? [new HostTeamOperationError('hold', 'unknown')]
          : [];
        for (const error of outcomes) if (error !== undefined) failures.push(error);
        // Still starting outranks any other refusal, a changed context included: it must never
        // read as stopped.
        const starting = failures.find(isHostLaunchStartingError);
        if (starting) throw starting as Error;
        current(check, requests.length ? 'unknown' : 'not-dispatched');
        if (failures.length) throw failures[0];
      },
    };
  }
  function captureStop(
    connection: Connection,
    launch: BackendLaunchSnapshot,
    check: CurrentScope,
    options?: StopOptions
  ): () => Promise<void> {
    const phases = captureStopPhases(connection, launch, check, options);
    return async () => {
      await phases.pass();
      await phases.settle();
    };
  }
  async function stopCaptured(
    connection: Connection,
    launch: BackendLaunchSnapshot,
    check: CurrentScope,
    options?: StopOptions
  ): Promise<void> {
    await captureStop(connection, launch, check, options)();
  }
  return { read, readReleasedAbsence, stop, stopCaptured, captureStop, captureStopPhases };
}
