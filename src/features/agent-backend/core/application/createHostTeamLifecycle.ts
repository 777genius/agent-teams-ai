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

/** Half of the Host's reserved control slots stay free for reads and other commands. */
const STOP_CONCURRENCY = 4;
const DEFAULT_TIMING = {
  allocationWaitMs: 15_000,
  allocationPollMs: 500,
  sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
};
type StopRequest = {
  handle: Connection['handle'];
  commandId: string;
  operation: 'runtime.stop';
  payload: { memberId: string; expectedGeneration: string };
};
export interface StopOptions {
  /** User Stop/Cancel only: wait for a still-allocating member instead of holding. Budget Stop never. */
  awaitAllocation?: boolean;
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
  /** A member without a bound generation yet: wait for its original attempt to bind or release. */
  async function awaitAllocation(
    connection: Connection,
    original: BackendLaunchSnapshot,
    memberId: string,
    check: CurrentScope
  ): Promise<string | null> {
    const attemptId = original.members.find((member) => member.memberId === memberId)?.attemptId;
    const deadline = Date.now() + timing.allocationWaitMs;
    for (;;) {
      const launch = await readLaunch(connection, check);
      const member = launch?.members.find((entry) => entry.memberId === memberId);
      // A different launch or attempt is a replacement; this Stop never moves onto it.
      if (
        !launch ||
        !member ||
        launch.launchId !== original.launchId ||
        member.attemptId !== attemptId
      )
        throw new HostTeamOperationError('conflict', 'unknown');
      if (member.generation !== null) return member.generation;
      if (member.noAllocation) return null;
      if (Date.now() >= deadline) throw new HostTeamOperationError('hold', 'unknown');
      await timing.sleep(timing.allocationPollMs);
    }
  }
  function captureStop(
    connection: Connection,
    launch: BackendLaunchSnapshot,
    check: CurrentScope,
    options: StopOptions = {}
  ): () => Promise<void> {
    current(check);
    // Capture every destination and command identity before the first effect. A retained
    // uncertain Stop replays these exact requests; it never allocates new command identities
    // or moves the intent onto a replacement generation. A late generation is written once.
    const slots = launch.members
      .filter(
        (member) => member.generation !== null || (!member.noAllocation && options.awaitAllocation)
      )
      .map((member) => ({
        memberId: member.memberId,
        commandId: crypto.randomUUID(),
        generation: member.generation,
        request: null as StopRequest | null,
      }));
    // An absent binding is not an original no-allocation proof. Release every known
    // generation, while retaining uncertainty for any unbound allocation we do not wait for.
    const unboundAllocation =
      !options.awaitAllocation &&
      launch.members.some((member) => member.generation === null && !member.noAllocation);
    const run = async (slot: (typeof slots)[number]) => {
      if (!slot.request) {
        if (slot.generation === null)
          slot.generation = await awaitAllocation(connection, launch, slot.memberId, check);
        if (slot.generation === null) return;
        slot.request = {
          handle: connection.handle,
          commandId: slot.commandId,
          operation: 'runtime.stop',
          payload: { memberId: slot.memberId, expectedGeneration: slot.generation },
        };
      }
      const request = slot.request;
      current(check);
      const result = await backend.invoke(request);
      current(check, 'unknown');
      if (!result.ok)
        throw new HostTeamOperationError(result.code, result.outcome, request.commandId);
      if (
        !result.value ||
        !('attached' in result.value) ||
        result.value.memberId !== request.payload.memberId ||
        result.value.generation !== request.payload.expectedGeneration ||
        result.value.attached ||
        result.value.custody !== 'released'
      )
        throw new HostTeamOperationError('hold', 'unknown', request.commandId);
    };
    return async () => {
      // Failures keep capture order so the reported one does not depend on timing.
      const failures: unknown[] = unboundAllocation
        ? [new HostTeamOperationError('hold', 'unknown')]
        : [];
      const outcomes: unknown[] = new Array(slots.length);
      // Known generations first, so waiting members never hold back their stoppable siblings.
      const order = slots
        .map((_slot, index) => index)
        .sort(
          (x, y) => Number(slots[x].generation === null) - Number(slots[y].generation === null)
        );
      let next = 0;
      await Promise.all(
        Array.from({ length: Math.min(STOP_CONCURRENCY, slots.length) }, async () => {
          while (next < order.length) {
            const index = order[next++];
            try {
              await run(slots[index]);
            } catch (error) {
              outcomes[index] = error;
            }
          }
        })
      );
      for (const error of outcomes) if (error !== undefined) failures.push(error);
      current(check, slots.length ? 'unknown' : 'not-dispatched');
      if (failures.length) throw failures[0];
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
  return { read, readReleasedAbsence, stop, stopCaptured, captureStop };
}
