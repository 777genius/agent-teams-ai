import {
  isHostLaunchStartingError,
  isHostUnavailableBinding,
  isHostUnavailableError,
} from '../contracts/connections';
import { hostLaunchRunId } from '../contracts/teamRunSelection';
import { hostTeamSelectionKey } from '../contracts/teamSelection';

import { observeConnections } from './coalesceConnectionReads';
import { START_WAIT_MS } from './createHostTeamLifecycle';
import { HostTeamOperationError } from './createHostTeamMutations';
import { captureHostProjectFamily } from './hostProjectBindings';
import { readHostLaunchConfiguration } from './readHostLaunchConfiguration';
import { HostTeamReadUnavailableError, readHostPagedSnapshot } from './readHostPagedSnapshot';
import { withLaunchStartingText } from './withLaunchStartingText';

import type { BackendConnectionSnapshot } from '../contracts/connections';
import type { AgentBackendApi } from '../contracts/operations';
import type { createHostTeamLifecycle, HostTeamRuntimeState } from './createHostTeamLifecycle';
import type { HostProjectConnection } from './hostProjectBindings';
import type { TeamProductReadOrder } from './TeamProductReadOrder';
import type { TeamAgentRuntimeSnapshot } from '@shared/types/team';

/** Logical controls keep every physical original generation, including retained project histories. */
export function createHostProjectRuntimeApi(options: {
  backend: AgentBackendApi;
  captureScope(): () => boolean;
  readOrder: TeamProductReadOrder;
  lifecycle: ReturnType<typeof createHostTeamLifecycle>;
}) {
  const unavailable = () => {
    const error = new HostTeamOperationError('runtime-unavailable', 'not-dispatched');
    error.message = 'Host runtime state unavailable (not-dispatched)';
    return error;
  };
  /**
   * One Team's runtime that cannot be read right now (busy, hold, shutting down, a stale read) is
   * that Team's unknown state. Only a refusal or a changed context fails the whole answer.
   */
  const isUnreadableRuntime = (error: unknown) =>
    error instanceof HostTeamReadUnavailableError ||
    (error instanceof HostTeamOperationError &&
      error.code !== 'forbidden' &&
      error.code !== 'context-changed');
  const check = (current: () => boolean) => {
    if (!current()) throw new HostTeamOperationError('context-changed', 'not-dispatched');
  };
  async function catalog(
    current: () => boolean,
    allowEmptyUnconfigured = false,
    observing = false
  ) {
    check(current);
    const value = await (observing
      ? observeConnections(options.backend)
      : options.backend.getConnections());
    check(current);
    if (
      value.state !== 'ready' &&
      !(
        allowEmptyUnconfigured &&
        value.state === 'unconfigured' &&
        value.bindings.length === 0 &&
        (value.unavailableOwners?.length ?? 0) === 0
      )
    )
      throw new HostTeamOperationError('unavailable', 'not-dispatched');
    return structuredClone(value);
  }
  async function observe(
    connection: HostProjectConnection,
    current: () => boolean,
    missingLaunchUnsupported = false
  ) {
    options.readOrder.capture(current);
    const fence = options.readOrder.readFence(connection.handle.handleId);
    const state = await options.lifecycle.read(connection, current);
    check(current);
    fence();
    if (!state) {
      if (missingLaunchUnsupported)
        throw new HostTeamOperationError('unsupported', 'not-dispatched');
      const source = await readHostPagedSnapshot(
        options.backend,
        connection,
        current,
        options.readOrder
      );
      source.assertCurrent();
      fence();
      check(current);
      if (source.data.lifecycle?.cleanupPending) throw unavailable();
      if (!source.data.runtimeNeverLaunched) {
        // Stop followed by a saved roster change leaves no current launch. Only the Host's
        // released proof makes it stopped; otherwise its runtime stays unknown.
        const released = await options.lifecycle.readReleasedAbsence(connection, current);
        source.assertCurrent();
        fence();
        check(current);
        if (!released) throw unavailable();
      }
    }
    return {
      connection,
      state,
      assertCurrent() {
        check(current);
        fence();
      },
    };
  }
  async function captured(key: string, stopping = false) {
    const current = options.captureScope(),
      snapshot = await catalog(current);
    const family = captureHostProjectFamily(snapshot, key);
    const observations = [];
    for (const connection of family.targets)
      observations.push(
        await observe(connection, current, stopping && family.targets.length === 1)
      );
    family.assertSame(await catalog(current));
    for (const entry of observations) entry.assertCurrent();
    return { current, family, observations };
  }
  function alive(states: (HostTeamRuntimeState | null)[]): boolean {
    if (states.some((state) => state?.alive === true)) return true;
    // The Host's own failed aggregate has no usable member. With nothing attached it is not
    // running, so it reads as offline (relaunchable) instead of failing every team's status.
    if (
      states.some(
        (state) => state?.alive === undefined && state !== null && state.launch.status !== 'failed'
      )
    )
      throw unavailable();
    return false;
  }
  /**
   * Running Teams plus the Teams whose runtime could not be read right now. An unreadable Team is
   * unknown on its own: it is neither running nor stopped, and never hides the other Teams.
   */
  async function aliveStates(): Promise<{ alive: string[]; unknown: string[] }> {
    const current = options.captureScope(),
      snapshot = await catalog(current, true, true);
    const observations = new Map<string, Awaited<ReturnType<typeof observe>>>();
    const unreadable = new Map<string, unknown>();
    // A stopped Host has no readable runtime: its teams are not reported as running.
    for (const binding of snapshot.bindings)
      if (!isHostUnavailableBinding(binding))
        try {
          observations.set(binding.handle.handleId, await observe(binding, current));
        } catch (error) {
          if (!isUnreadableRuntime(error)) throw error;
          unreadable.set(binding.handle.handleId, error);
        }
    const latest: BackendConnectionSnapshot = await catalog(current, true),
      running: string[] = [],
      unknown: string[] = [];
    if (latest.state !== snapshot.state)
      throw new HostTeamOperationError('unavailable', 'not-dispatched');
    for (const binding of snapshot.bindings) {
      const key = hostTeamSelectionKey(binding.handle.handleId);
      let family: ReturnType<typeof captureHostProjectFamily>;
      try {
        family = captureHostProjectFamily(snapshot, key);
      } catch (error) {
        if (isHostUnavailableError(error)) continue;
        throw error;
      }
      family.assertSame(latest);
      try {
        const states = family.targets.map((target) => {
          const selected = observations.get(target.handle.handleId);
          if (!selected) {
            // Rethrow the original read failure unchanged; its type is unknown by design.
            const failure: unknown = unreadable.get(target.handle.handleId) ?? unavailable();
            throw failure;
          }
          selected.assertCurrent();
          return selected.state;
        });
        if (alive(states)) running.push(key);
      } catch (error) {
        if (!isUnreadableRuntime(error)) throw error;
        unknown.push(key);
      }
    }
    return { alive: running, unknown };
  }
  return {
    async processAlive(key: string): Promise<boolean> {
      const original = await captured(key);
      return alive(original.observations.map((entry) => entry.state));
    },
    async stop(key: string): Promise<void> {
      // Capture every launch before any Stop; a later project never becomes this command's target.
      const original = await captured(key, true),
        failures: unknown[] = [];
      if (original.observations.every((entry) => !entry.state))
        throw new HostTeamOperationError('unsupported', 'not-dispatched');
      let effectStarted = false;
      // One wait budget for the whole user Stop, however many project Teams it covers.
      const deadlineMs = Date.now() + START_WAIT_MS;
      for (const { connection } of original.observations)
        options.readOrder.invalidateReads(connection.handle.handleId);
      try {
        // Every project passes once before any project waits for a starting member.
        const phases: { settle(): Promise<void> }[] = [];
        for (const { connection, state } of original.observations) {
          if (!state) continue;
          try {
            original.family.assertSame(await catalog(original.current));
            effectStarted ||= state.launch.members.some((member) => member.generation !== null);
            const stop = options.lifecycle.captureStopPhases(
              connection,
              structuredClone(state.launch),
              original.current,
              { waitForStart: true, deadlineMs }
            );
            phases.push(stop);
            await stop.pass();
          } catch (error) {
            failures.push(error);
          }
        }
        // Every project replays against the same deadline, so one slow project never spends it all.
        const settled = await Promise.all(
          phases.map((stop) =>
            stop.settle().then(
              () => undefined,
              (error: unknown) => ({ error })
            )
          )
        );
        for (const outcome of settled) if (outcome) failures.push(outcome.error);
        original.family.assertSame(await catalog(original.current));
        if (failures.length) throw failures[0];
      } catch (error) {
        if (!effectStarted) throw error;
        // A launch still starting outranks every other failure, including a changed catalog.
        const reported = failures.find(isHostLaunchStartingError) ?? error;
        const code =
          reported instanceof HostTeamOperationError ? reported.code : 'stop-unconfirmed';
        throw withLaunchStartingText(
          new HostTeamOperationError(
            code,
            'unknown',
            reported instanceof HostTeamOperationError ? reported.commandId : undefined
          )
        );
      } finally {
        if (original.current())
          for (const { connection } of original.observations)
            options.readOrder.invalidateReads(connection.handle.handleId);
      }
    },
    aliveStates,
    /** Strict form: any unreadable Team makes the whole answer unavailable. */
    async aliveList(): Promise<string[]> {
      const states = await aliveStates();
      if (states.unknown.length) throw unavailable();
      return states.alive;
    },
    async getTeamAgentRuntime(key: string): Promise<TeamAgentRuntimeSnapshot> {
      const original = await captured(key);
      const live = original.observations.filter((entry) => entry.state?.alive === true);
      if (
        original.observations.some((entry) => entry.state && entry.state.alive === undefined) ||
        live.length > 1
      )
        throw new HostTeamOperationError('runtime-unavailable', 'not-dispatched');
      const historical = original.observations
        .filter((entry) => entry.state)
        .sort((a, b) => (b.state!.launch.startedAtMs ?? -1) - (a.state!.launch.startedAtMs ?? -1));
      if (
        !live.length &&
        historical.length > 1 &&
        (historical[0].state!.launch.startedAtMs ?? -1) ===
          (historical[1].state!.launch.startedAtMs ?? -1)
      )
        throw new HostTeamOperationError('runtime-unavailable', 'not-dispatched');
      const selected = live[0] ?? historical[0];
      if (!selected?.state)
        return { teamName: key, runId: null, members: {}, updatedAt: new Date().toISOString() };
      const configuration = await readHostLaunchConfiguration(
        options.backend,
        selected.connection.handle,
        selected.state.launch.launchId
      );
      original.family.assertSame(await catalog(original.current));
      for (const entry of original.observations) entry.assertCurrent();
      if (
        !configuration ||
        configuration.launch.launchId !== selected.state.launch.launchId ||
        configuration.launch.rosterRevision !== selected.state.launch.rosterRevision ||
        !Number.isSafeInteger(configuration.launch.observedAtMs)
      )
        throw new HostTeamOperationError('runtime-unavailable', 'not-dispatched');
      const updatedAt = new Date(configuration.launch.observedAtMs!).toISOString();
      const members: TeamAgentRuntimeSnapshot['members'] = {};
      for (const member of configuration.members) {
        const launch = selected.state.launch.members.find(
          (row) => row.memberId === member.memberId
        );
        const observed = configuration.launch.members.find(
          (row) => row.memberId === member.memberId
        );
        if (
          !launch ||
          !observed ||
          launch.generation !== observed.generation ||
          launch.attemptId !== observed.attemptId ||
          Object.hasOwn(members, member.label)
        )
          throw new HostTeamOperationError('runtime-unavailable', 'not-dispatched');
        const runtime = selected.state.sessions.find(
          (row) => row.memberId === member.memberId && row.generation === launch.generation
        );
        if (launch.generation && !runtime)
          throw new HostTeamOperationError('runtime-unavailable', 'not-dispatched');
        members[member.label] = {
          memberName: member.label,
          alive: runtime?.attached === true,
          restartable:
            (runtime?.attached === true && launch.controlAvailable) ||
            (member.role === 'member' &&
              launch.status === 'failed' &&
              launch.noAllocation &&
              observed.status === 'failed' &&
              observed.noAllocation &&
              (!runtime ||
                (runtime.phase === 'unopened' &&
                  runtime.custody === 'released' &&
                  !runtime.attached &&
                  !runtime.sealed &&
                  !runtime.nativeReady))),
          ...(launch.generation ? { runtimeGeneration: launch.generation } : {}),
          ...(member.selected
            ? {
                providerId:
                  member.selected.provider === 'claude'
                    ? ('anthropic' as const)
                    : member.selected.provider,
                runtimeModel:
                  member.selected.provider === 'opencode'
                    ? member.selected.qualifiedModel
                    : member.selected.model,
                cwd: member.selected.workspace,
              }
            : {}),
          updatedAt,
        };
      }
      return {
        teamName: key,
        updatedAt,
        members,
        runId: hostLaunchRunId(selected.connection.handle.handleId, configuration.launch),
      };
    },
  };
}
