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
const EARLY_MEMBER_STATUSES = new Set<string>(['not-started', 'pending-bootstrap']);
const DEFAULT_TIMING = {
  startWaitMs: 15_000,
  startPollMs: 500,
  sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
};
export interface StopOptions {
  /** User Stop/Cancel only: replay Stop for a member still starting instead of holding. Budget Stop never. */
  waitForStart?: boolean;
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
  function captureStop(
    connection: Connection,
    launch: BackendLaunchSnapshot,
    check: CurrentScope,
    options: StopOptions = {}
  ): () => Promise<void> {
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
    const run = async ({ request, early }: (typeof requests)[number], deadline: number) => {
      let result: Awaited<ReturnType<typeof backend.invoke>>;
      for (;;) {
        current(check);
        result = await backend.invoke(request);
        current(check, 'unknown');
        // Replaying the same command until the session appears never creates a second identity.
        if (
          result.ok ||
          result.code !== 'hold' ||
          !(options.waitForStart && early) ||
          Date.now() >= deadline
        )
          break;
        await timing.sleep(timing.startPollMs);
      }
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
      const outcomes: unknown[] = new Array(requests.length);
      // One shared budget, so many starting members never stretch the wait.
      const deadline = Date.now() + timing.startWaitMs;
      let next = 0;
      await Promise.all(
        Array.from({ length: Math.min(STOP_CONCURRENCY, requests.length) }, async () => {
          while (next < requests.length) {
            const index = next++;
            try {
              await run(requests[index], deadline);
            } catch (error) {
              outcomes[index] = error;
            }
          }
        })
      );
      for (const error of outcomes) if (error !== undefined) failures.push(error);
      current(check, requests.length ? 'unknown' : 'not-dispatched');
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
