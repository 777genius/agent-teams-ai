import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { parseHostTeamSelectionKey } from '../../../src/features/agent-backend/contracts/teamSelection.ts';
import { parseHostTeamRunId } from '../../../src/features/agent-backend/contracts/teamRunSelection.ts';
import {
  HOST_RUNTIME_POLL_PAUSE_MS,
  invoke,
  invokeBounded,
  poll,
  POLL_TIMEOUT_MS,
  withDeadline,
  type DesktopFixture,
  type Page,
} from './support.mts';
import { retainDiagnosticEvidence } from './diagnosticEvidence.mts';
import {
  installHostRuntimeReadTiming,
  type HostRuntimeReadTimingObserver,
  type HostRuntimeReadTimingSnapshot,
} from './runtimeReadDiagnostics.mts';

import type {
  BackendActivitySnapshot,
  BackendCommandReceipt,
  BackendOperationResult,
  BackendRuntimeSnapshot,
} from '../../../src/features/agent-backend/contracts/operations.ts';
import type { TeamAgentRuntimeSnapshot } from '../../../src/shared/types/team.ts';

export interface HostRuntimeOutput {
  messageId: string;
  memberId: string;
  generation: string;
  token: string;
}

interface ObservationHandle<T> {
  evaluate<R>(read: (value: T) => R): Promise<R>;
  evaluateHandle<R>(read: (value: T) => R): Promise<ObservationHandle<R>>;
  dispose(): Promise<void>;
}

function releaseObservationHandle(handle: ObservationHandle<unknown>): void {
  // Handle both a synchronous adapter throw and an asynchronous disposal failure.
  void Promise.resolve().then(() => handle.dispose()).catch(() => undefined);
}

/** TEST observation of the same mutable renderer adapter; never makes a backend request. */
async function observeRuntimeReads(page: Page) {
  const observedPage = page as Page & {
    evaluateHandle?: (read: () => Promise<unknown>) => Promise<ObservationHandle<unknown>>;
  };
  try {
    if (typeof observedPage.evaluateHandle !== 'function') return undefined;
  } catch { return undefined; }
  let accepting = true;
  const installing = (async () => {
    const backend = await observedPage.evaluateHandle!(async () => {
      const modulePath = '/api/index.ts';
      const { api } = (await import(modulePath)) as { api: { agentBackend: unknown } };
      return api.agentBackend;
    });
    try {
      const observer = await backend.evaluateHandle(installHostRuntimeReadTiming);
      if (accepting) return observer;
      // A late diagnostic installation cannot leave a wrapper in the next proof.
      try { await observer.evaluate((value) => value.stop()); }
      finally { releaseObservationHandle(observer); }
      return undefined;
    } finally {
      releaseObservationHandle(backend);
    }
  })();
  try {
    return await withDeadline('passive runtime read observation', () => installing, 5_000);
  } catch {
    return undefined;
  } finally {
    accepting = false;
  }
}

async function finishRuntimeReadObservation(
  observer: ObservationHandle<HostRuntimeReadTimingObserver> | undefined
): Promise<HostRuntimeReadTimingSnapshot | undefined> {
  if (!observer) return undefined;
  try {
    return await withDeadline(
      'passive runtime read observation',
      () => observer.evaluate((value) => value.stop()),
      5_000
    );
  } catch {
    return undefined;
  } finally {
    releaseObservationHandle(observer);
  }
}

function originalDelivery(expected: HostRuntimeOutput, receipt: BackendCommandReceipt) {
  assert.equal(receipt.commandId, expected.messageId, 'The original command must own the reply');
  assert.equal(receipt.operation, 'message.send');
  assert(
    !['held', 'rejected'].includes(receipt.phase),
    'The original message must remain admitted'
  );
  if (receipt.phase !== 'completed' || !receipt.messageDelivery) return undefined;
  assert.equal(receipt.messageId, expected.messageId);
  const delivery = receipt.messageDelivery;
  assert.equal(delivery.memberId, expected.memberId);
  assert.equal(delivery.generation, expected.generation);
  assert(typeof delivery.inputId === 'string' && delivery.inputId.length > 0);
  assert.equal(delivery.inputId, receipt.deliveryId);
  return delivery;
}

/** The original runtime stays attached and owned while its native readiness has not settled yet. */
function nativeReadinessSettling(runtime: BackendRuntimeSnapshot): boolean {
  return runtime.attached && !runtime.nativeReady && runtime.custody === 'owned' && !runtime.sealed;
}

/** A delivered receipt alone cannot qualify a reply. Read just its original member first. */
function hasTerminalOriginalInput(
  expected: HostRuntimeOutput,
  inputId: string,
  runtime: BackendRuntimeSnapshot
): boolean {
  assert.equal(runtime.memberId, expected.memberId);
  assert.equal(runtime.generation, expected.generation);
  // A busy Host may briefly report the attached original as not ready. That is not proof yet, so the
  // caller's poll reads again within its own deadline; a detached, released or sealed runtime fails.
  if (nativeReadinessSettling(runtime)) return false;
  assert(
    runtime.attached && runtime.nativeReady && runtime.custody === 'owned' && !runtime.sealed,
    `Runtime is not attached for the original delivery: ${JSON.stringify({
      attached: runtime.attached,
      nativeReady: runtime.nativeReady,
      custody: runtime.custody,
      sealed: runtime.sealed,
    })}`
  );
  const inputs = runtime.inputs.filter((input) => input.inputId === inputId);
  assert(inputs.length <= 1, 'One original delivery must have one Runtime input');
  assert(!['failed', 'cancelled'].includes(inputs[0]?.terminal ?? ''));
  return inputs[0]?.phase === 'terminal' && inputs[0].terminal === 'succeeded';
}

/** Canonical Host output: the original native input succeeded and emitted complete assistant text. */
export function hasHostRuntimeOutput(
  expected: HostRuntimeOutput,
  receipt: BackendCommandReceipt,
  runtime: BackendRuntimeSnapshot,
  activity: BackendActivitySnapshot
): boolean {
  const delivery = originalDelivery(expected, receipt);
  if (!delivery) return false;
  const succeeded = hasTerminalOriginalInput(expected, delivery.inputId, runtime);
  if (nativeReadinessSettling(runtime)) return false;
  assert.equal(activity.memberId, expected.memberId);
  return (
    succeeded &&
    !activity.gap &&
    [...activity.events, ...activity.latest.text].some(
      (event) =>
        event.inputId === delivery.inputId &&
        event.data.kind === 'text' &&
        event.data.phase === 'complete' &&
        event.data.text.trim() === expected.token
    )
  );
}

/**
 * Host owns its native sessions. The public team snapshot exposes a generation,
 * not a legacy transcript lane/session ID. Join the actual original message
 * receipt to that generation's terminal input and attributed activity instead.
 */
export async function expectHostOutput(
  desktop: DesktopFixture,
  team: string,
  member: string,
  token: string,
  messageId: string
): Promise<void> {
  const handle = { handleId: parseHostTeamSelectionKey(team) };
  assert(typeof messageId === 'string' && messageId.trim() === messageId && messageId.length > 0);
  let proofPhase = 'initial-snapshot';
  let failureDiagnostic: Promise<void> | undefined;
  let snapshotTiming: {
    phase: string;
    diagnosticOnly: true;
    scope: 'backend-calls-during-snapshot-including-ui';
    observation: HostRuntimeReadTimingSnapshot | null;
  } | undefined;
  const snapshot = async (
    phase: 'initial-snapshot' | 'opening-snapshot' | 'closing-snapshot',
    checkProof?: () => void
  ) => {
    proofPhase = phase;
    const deadline = Date.now() + 30_000;
    const elapsedDeadline = performance.now() + 30_000;
    let active = true;
    let observer: ObservationHandle<HostRuntimeReadTimingObserver> | undefined;
    let failed = false;
    try {
      // The unchanged API deadline includes passive setup; no observation extends the read.
      return await withDeadline('teams.getTeamAgentRuntime', async () => {
        observer = await observeRuntimeReads(desktop.page);
        checkProof?.();
        if (!active || Date.now() >= deadline || performance.now() >= elapsedDeadline)
          throw new Error('Timed out: teams.getTeamAgentRuntime');
        return invoke<TeamAgentRuntimeSnapshot>(
          desktop.page, 'teams', 'getTeamAgentRuntime', team
        );
      }, 30_000);
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      active = false;
      const captureDiagnostic = async () => {
        snapshotTiming = {
          phase,
          diagnosticOnly: true,
          scope: 'backend-calls-during-snapshot-including-ui',
          observation: (await finishRuntimeReadObservation(observer)) ?? null,
        };
        if (failed)
          await retainDiagnosticEvidence(
            desktop, `runtime-snapshot-failed-${member}.json`, () => snapshotTiming
          );
      };
      // Let poll receive an already-observed Host error before its deadline. The outer
      // owner drains this bounded diagnostic after its catch has captured that error.
      if (failed) failureDiagnostic = captureDiagnostic().catch(() => undefined);
      else await captureDiagnostic();
    }
  };
  let initial: TeamAgentRuntimeSnapshot;
  try {
    initial = await snapshot('initial-snapshot');
  } catch (error) {
    await failureDiagnostic;
    throw error;
  }
  const selected = initial.members[member];
  let witness: Record<string, unknown> = {
    schemaVersion: 1,
    identity: {
      requestedTeam: initial.teamName === team,
      runPresent: Boolean(initial.runId),
      supportedProvider: ['anthropic', 'opencode'].includes(selected?.providerId ?? ''),
      generationPresent: Boolean(selected?.runtimeGeneration),
      alive: selected?.alive === true,
    },
  };
  const witnessName = `runtime-output-witness-${member}.json`;
  await desktop.evidence(witnessName, { stage: 'identity', ...witness });
  assert(
    initial.teamName === team &&
      initial.runId &&
      selected?.alive &&
      selected.runtimeGeneration &&
      ['anthropic', 'opencode'].includes(selected.providerId ?? ''),
    'Exact Host runtime identity is required for output evidence'
  );
  assert.equal(parseHostTeamRunId(initial.runId).handleId, handle.handleId);
  const generation = selected.runtimeGeneration;
  const assertSameRuntime = (current: TeamAgentRuntimeSnapshot) => {
    assert.equal(current.teamName, team);
    assert.equal(current.runId, initial.runId, 'The original Host run must own the reply');
    const now = current.members[member];
    assert(now?.alive, 'The original native member must remain alive');
    assert.equal(now.providerId, selected.providerId);
    assert.equal(now.runtimeModel, selected.runtimeModel);
    assert.equal(
      now.runtimeGeneration,
      generation,
      'A successor generation cannot prove the reply'
    );
  };
  const read = async (
    operation: 'team.roster.read' | 'command.lookup' | 'runtime.read' | 'runtime.activity.snapshot',
    payload: object = {},
    commandId: string = randomUUID()
  ) => {
    const result = await invokeBounded<BackendOperationResult>(
      desktop.page,
      'agentBackend',
      'invoke',
      {
        handle,
        commandId,
        operation,
        payload,
      }
    );
    assert(result.ok, 'The original Host output owner must remain readable');
    return result.value;
  };
  // Diagnostics for a failed proof: how many poll attempts ran and the last original runtime state.
  let attempts = 0;
  let lastRuntime:
    | Pick<BackendRuntimeSnapshot, 'attached' | 'nativeReady' | 'custody' | 'sealed' | 'diagnostic'>
    | undefined;
  try {
    proofPhase = 'roster';
    const value = await read('team.roster.read');
    assert(value && 'members' in value && 'removedMembers' in value);
    const roster = value;
    const matches = roster.members.filter((entry) => entry.name === member);
    assert.equal(matches.length, 1, 'The original roster must select exactly one participant');
    const expected = { messageId, memberId: matches[0].memberId, generation, token };
    const payload = { memberId: expected.memberId, expectedGeneration: generation };
    const label = `actual ${member} Host response fidelity`;
    const deadline = Date.now() + POLL_TIMEOUT_MS;
    const elapsedDeadline = performance.now() + POLL_TIMEOUT_MS;
    const requireProofDeadline = () => {
      if (Date.now() >= deadline || performance.now() >= elapsedDeadline)
        throw new Error(`Timed out: ${label}`);
    };
    let polling = true;
    const requireCurrentPoll = () => {
      if (!polling) throw new Error(`Timed out: ${label}`);
      requireProofDeadline();
    };
    const writeProof = async (name: string, value: unknown) => {
      requireProofDeadline();
      const controller = new AbortController();
      try {
        await withDeadline(
          label,
          () => desktop.evidence(name, value, deadline, controller.signal, elapsedDeadline),
          Math.max(1, Math.ceil(Math.min(
            deadline - Date.now(), elapsedDeadline - performance.now()
          )))
        );
        requireProofDeadline();
      } finally {
        controller.abort();
      }
    };
    const lookup = async () => {
      requireCurrentPoll();
      const value = await read('command.lookup', {}, messageId);
      requireCurrentPoll();
      if (value === null) return null;
      assert(value && 'operation' in value && 'phase' in value);
      return structuredClone(value as BackendCommandReceipt);
    };
    const runtimeRead = async () => {
      requireCurrentPoll();
      const value = await read('runtime.read', payload);
      requireCurrentPoll();
      assert(value && 'inputs' in value && 'generation' in value);
      const runtime = value;
      lastRuntime = {
        attached: runtime.attached,
        nativeReady: runtime.nativeReady,
        custody: runtime.custody,
        sealed: runtime.sealed,
        ...(runtime.diagnostic === undefined ? {} : { diagnostic: runtime.diagnostic }),
      };
      return runtime;
    };
    let inputId: string | undefined;
    try {
      await poll(
        label,
        async () => {
          attempts++;
          // A delivered receipt can still be executing. Observe only the exact original member
          // until its input succeeds, so pending inference does not compete with full team reads.
          proofPhase = 'delivery';
          const receipt = await lookup();
          if (!receipt) return false;
          const delivery = originalDelivery(expected, receipt);
          if (!delivery) return false;
          inputId = delivery.inputId;
          proofPhase = 'terminal-candidate';
          const candidate = await runtimeRead();
          if (!hasTerminalOriginalInput(expected, inputId, candidate)) {
            witness = {
              ...witness,
              deliveryPresent: true,
              inputPresent: candidate.inputs.some((input) => input.inputId === inputId),
              terminalSucceeded: candidate.inputs.some(
                (input) =>
                  input.inputId === inputId &&
                  input.phase === 'terminal' &&
                  input.terminal === 'succeeded'
              ),
              activityGap: undefined,
              exactCompleteOutput: false,
            };
            return false;
          }
          // No preliminary read qualifies output. A terminal candidate enters the unchanged
          // fresh whole-run opening/closing bracket and re-reads the original member and receipt.
          const opening = await snapshot('opening-snapshot', requireCurrentPoll);
          requireCurrentPoll();
          assertSameRuntime(opening);
          proofPhase = 'bracket-runtime';
          const runtime = await runtimeRead();
          requireCurrentPoll();
          proofPhase = 'activity';
          const value = await read('runtime.activity.snapshot', payload);
          requireCurrentPoll();
          assert(value && 'latest' in value && 'events' in value);
          const activity = value;
          const observed = hasHostRuntimeOutput(expected, receipt, runtime, activity);
          proofPhase = 'closing-delivery';
          assert.deepEqual(
            await lookup(),
            receipt,
            'The original message receipt must remain unchanged'
          );
          proofPhase = 'closing-runtime';
          const current = await runtimeRead();
          const closing = await snapshot('closing-snapshot', requireCurrentPoll);
          requireCurrentPoll();
          assertSameRuntime(closing);
          const stillObserved = hasHostRuntimeOutput(expected, receipt, current, activity);
          witness = {
            ...witness,
            deliveryPresent: true,
            inputPresent: current.inputs.some((input) => input.inputId === inputId),
            terminalSucceeded: current.inputs.some(
              (input) =>
                input.inputId === inputId &&
                input.phase === 'terminal' &&
                input.terminal === 'succeeded'
            ),
            activityGap: Boolean(activity.gap),
            exactCompleteOutput: observed && stillObserved,
          };
          return observed && stillObserved;
        },
        Math.max(1, deadline - Date.now()),
        HOST_RUNTIME_POLL_PAUSE_MS,
        elapsedDeadline
      );
      requireCurrentPoll();
    } finally {
      polling = false;
    }
    // A rename submitted on time may finish after expiry. Keep its activity
    // witness separate from the failure receipt, which must remain authoritative.
    proofPhase = 'evidence';
    await writeProof(`runtime-output-activity-${member}-${token}.json`, {
      stage: 'activity', ...witness,
    });
    // This receipt is an observation, not an independently committed pass:
    // a filesystem rename submitted before expiry cannot be withdrawn.
    // Only the joined scenario's strict passed.json commits qualification.
    await writeProof(`runtime-response-observation-${member}-${token}.json`, {
      diagnosticOnly: true,
      qualification: 'requires-passed-journey',
      team,
      member,
      token,
      messageId,
      memberId: expected.memberId,
      generation,
      inputId,
      runId: initial.runId,
      providerId: selected.providerId,
      surface: 'host-runtime-activity',
      terminal: 'succeeded',
      observed: true,
    });
  } catch (error) {
    await failureDiagnostic;
    await retainDiagnosticEvidence(desktop, witnessName, () => ({
      stage: 'failed',
      ...witness,
      attempts,
      proofPhase,
      snapshotTiming: snapshotTiming ?? null,
      lastRuntime: lastRuntime ?? null,
      errorClass:
        error instanceof Error && ['Error', 'AssertionError', 'TypeError'].includes(error.name)
          ? error.name
          : 'other',
    }));
    throw error;
  }
}
