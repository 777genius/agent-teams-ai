import { setTimeout as delay } from 'node:timers/promises';

import { READINESS_EPOCH_MAX_MS } from '@agent-teams/legacy-agent-host/management/readiness-epoch';
import { createdTeamSelectionSignature } from '@shared/utils/createdTeamReadiness';
import { createLogger } from '@shared/utils/logger';

import { hostTeamSelectionKey } from '../../contracts';
import { TeamCreationWorkspaceRefused } from '../../contracts/creation';
import { hostLaunchRunId } from '../../contracts/teamRunSelection';

import { assertBackendRequestGuard, BackendRoutingError } from './backendBinding';
import { captureConfiguredHostTeamDraft } from './createConfiguredHostTeam';

import type { LocalModelReadinessContext } from '../infrastructure/CapturedLocalModelReadiness';
import type { BackendRequestGuard } from './backendBinding';
import type {
  CreateTeamLaunchPreparationInput,
  CreateTeamLaunchPreparationSnapshot,
  CreateTeamLaunchSubmitResult,
} from '@agent-teams/legacy-agent-host/team-registry/create-launch-contracts';
import type {
  TeamCreateRequest,
  TeamCreateResponse,
  TeamProvisioningPrepareResult,
} from '@shared/types/team';

export interface CapturedTeamCreationPort {
  prepare(
    action: 'prepare' | 'probe.read' | 'probe.cancel',
    input: CreateTeamLaunchPreparationInput,
    readiness?: LocalModelReadinessContext
  ): Promise<CreateTeamLaunchPreparationSnapshot>;
  /**
   * Waiting observation of one running model group, never its outcome: `true` only means "still
   * running, read again later"; any other answer or failure requires the full `probe.read`.
   */
  status(probeCommandId: string, input: CreateTeamLaunchPreparationInput): Promise<boolean>;
  submit(
    commandId: string,
    input: CreateTeamLaunchPreparationInput
  ): Promise<CreateTeamLaunchSubmitResult>;
}

const preflightLog = createLogger('Preflight');

/** One line per probe phase change: counts and elapsed time only, no ids, paths or model names. */
function phaseSummary(probes: readonly { phase: string }[]): string {
  const counts = new Map<string, number>();
  for (const { phase } of probes) counts.set(phase, (counts.get(phase) ?? 0) + 1);
  return [...counts].map(([phase, count]) => `${phase}:${count}`).join(',');
}

function preparation(
  contextId: string,
  preparationId: unknown,
  draft: unknown
): CreateTeamLaunchPreparationInput {
  if (
    typeof preparationId !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(preparationId)
  )
    throw new BackendRoutingError('invalid-binding');
  const product =
    draft && typeof draft === 'object' && !Array.isArray(draft)
      ? {
          ...draft,
          projectContextMode:
            (draft as { projectContextMode?: unknown }).projectContextMode ?? 'per_project',
        }
      : draft;
  return { preparationId, draft: captureConfiguredHostTeamDraft(contextId, product) };
}

/**
 * Budget of one Host start request. The first request also fixes the readiness epoch that every provider
 * group's proof lives in ("anchored before aggregate preparation, never renewed"); the groups run one after
 * another, so it is the largest epoch the protocol accepts (READINESS_EPOCH_MAX_MS), not one group's share.
 */
const GROUP_BUDGET_MS = READINESS_EPOCH_MAX_MS - 1_000;
/** Sanity cap for the whole sequential flow over every provider group. */
const OVERALL_BUDGET_MS = 6 * 60_000;

/** A bounded foreground check; existing Host probe records own spend, results and cleanup. */
export async function prepareCreatedHostTeam(options: {
  target: CapturedTeamCreationPort;
  contextId: string;
  preparationId: unknown;
  draft: unknown;
  guard: BackendRequestGuard;
  wait?: () => Promise<unknown>;
}): Promise<TeamProvisioningPrepareResult> {
  const input = preparation(options.contextId, options.preparationId, options.draft);
  const signature = createdTeamSelectionSignature(options.draft as TeamCreateRequest);
  const current = () => assertBackendRequestGuard(options.guard);
  // The Host checks one provider group per start request, strictly one after another. Every start
  // request therefore gets its own request budget (below the protocol cap) and the overall flow only
  // has a sanity cap; one shared clock made a third group time out even though each group was fine.
  const startedAt = performance.now();
  let groupDeadline = startedAt + GROUP_BUDGET_MS;
  const readiness =
    input.draft.savedSettings.providerId === 'opencode' ||
    input.draft.members.some((row) => row.memberSettings.providerId === 'opencode')
      ? { remainingMs: () => groupDeadline - performance.now() }
      : undefined;
  const prepare = () => {
    groupDeadline = performance.now() + GROUP_BUDGET_MS;
    return readiness
      ? options.target.prepare('prepare', input, readiness)
      : options.target.prepare('prepare', input);
  };
  const stillRunning = async (probeCommandId: string): Promise<boolean> => {
    const running = await options.target.status(probeCommandId, input).catch(() => false);
    current();
    return running === true;
  };
  let active = false;
  let lastPhases = '';
  const ms = () => Math.round(performance.now() - startedAt);
  try {
    current();
    active = true;
    let snapshot = await prepare();
    while (true) {
      current();
      const phases = phaseSummary(snapshot.probes);
      if (phases !== lastPhases) {
        lastPhases = phases;
        preflightLog.diagnostic(`[Preflight] phase=${phases} ready=${snapshot.ready} ms=${ms()}`);
      }
      if (snapshot.preparationId !== input.preparationId)
        throw new BackendRoutingError('hold', 'unknown');
      if (snapshot.ready) {
        const expiresAt = Math.min(...snapshot.probes.map((probe) => probe.expiresAt));
        if (
          !snapshot.probes.length ||
          !snapshot.probes.every((probe) => probe.ok && probe.phase === 'completed') ||
          expiresAt <= Date.now()
        )
          throw new BackendRoutingError('hold', 'unknown');
        return {
          ready: true,
          message: 'All selected providers are ready.',
          createdTeamReadiness: {
            preparationId: input.preparationId,
            selectionSignature: signature,
            draftDigest: snapshot.draftDigest,
            expiresAt,
          },
        };
      }
      if (
        snapshot.probes.some(
          (probe) =>
            probe.phase === 'held' ||
            probe.phase === 'cancelled' ||
            (probe.phase === 'completed' && (!probe.ok || probe.expiresAt <= Date.now()))
        )
      ) {
        preflightLog.diagnostic(
          `[Preflight] code=host-verification-incomplete phase=${phases} ms=${ms()}`
        );
        return {
          ready: false,
          message:
            'Captured Host model verification did not complete successfully. Refresh the unchanged form.',
        };
      }
      if (
        performance.now() >= groupDeadline ||
        performance.now() - startedAt >= OVERALL_BUDGET_MS
      ) {
        preflightLog.diagnostic(
          `[Preflight] code=host-verification-timed-out phase=${phases} ms=${ms()}`
        );
        return {
          ready: false,
          message: 'Captured Host model verification timed out. Refresh status before retrying.',
        };
      }
      // While the last full read shows a running group, only its light status is polled on the same
      // interval. Its end, a failure, an unknown answer or the unchanged deadline returns to the full
      // verified read, which alone yields a phase, readiness, the draft digest or the timeout above.
      const running = snapshot.probes.find((probe) => probe.phase === 'running')?.commandId;
      do {
        await (options.wait?.() ?? delay(200));
        current();
      } while (
        running !== undefined &&
        performance.now() < groupDeadline &&
        performance.now() - startedAt < OVERALL_BUDGET_MS &&
        (await stillRunning(running))
      );
      snapshot = await options.target.prepare('probe.read', input);
      current();
      if (
        !snapshot.ready &&
        !snapshot.probes.some((probe) => probe.phase === 'running') &&
        snapshot.probes.some((probe) => probe.phase === 'not-started')
      )
        snapshot = await prepare();
    }
  } catch (error) {
    if (error instanceof TeamCreationWorkspaceRefused)
      return { ready: false, message: error.message };
    throw error;
  } finally {
    // Cancels only original private probe IDs; never reads a new foreground owner.
    if (active) await options.target.prepare('probe.cancel', input).catch(() => undefined);
  }
}

/** Create and launch stay on one captured owner and one original command. */
export async function createLaunchedHostTeam(options: {
  target: CapturedTeamCreationPort;
  contextId: string;
  request: unknown;
  guard: BackendRequestGuard;
}): Promise<TeamCreateResponse> {
  if (!options.request || typeof options.request !== 'object' || Array.isArray(options.request))
    throw new BackendRoutingError('invalid-binding');
  const {
    command,
    createdTeamReadiness: proof,
    ...draft
  } = structuredClone(options.request) as Record<string, unknown>;
  if (
    !command ||
    typeof command !== 'object' ||
    Array.isArray(command) ||
    !proof ||
    typeof proof !== 'object' ||
    Array.isArray(proof)
  )
    throw new BackendRoutingError('invalid-binding');
  const identity = command as Record<string, unknown>,
    readiness = proof as Record<string, unknown>;
  if (
    Object.keys(identity).some((key) => !['commandId', 'idempotencyKey'].includes(key)) ||
    typeof identity.commandId !== 'string' ||
    !identity.commandId.trim() ||
    identity.commandId.length > 240 ||
    /[\0\r\n]/u.test(identity.commandId) ||
    identity.idempotencyKey !== identity.commandId ||
    Object.keys(readiness).some(
      (key) => !['preparationId', 'selectionSignature', 'draftDigest', 'expiresAt'].includes(key)
    ) ||
    typeof readiness.draftDigest !== 'string' ||
    !/^[a-f0-9]{64}$/.test(readiness.draftDigest) ||
    typeof readiness.expiresAt !== 'number' ||
    !Number.isFinite(readiness.expiresAt) ||
    readiness.selectionSignature !==
      createdTeamSelectionSignature(draft as unknown as TeamCreateRequest)
  )
    throw new BackendRoutingError('invalid-binding');
  const input = preparation(options.contextId, readiness.preparationId, draft);
  assertBackendRequestGuard(options.guard);
  // Host validates original probe records. An already-admitted original start can
  // be recovered after proof expiry; the renderer timestamp is never authority.
  const result = await options.target.submit(identity.commandId, input);
  assertBackendRequestGuard(options.guard, 'unknown');
  const handleId = result.creation.record.binding.handleId;
  const executionHandleId = result.execution?.binding.handleId ?? handleId;
  return {
    teamName: hostTeamSelectionKey(handleId),
    runId: hostLaunchRunId(executionHandleId, result.launch),
    ...(result.execution?.projectContext
      ? {
          executionTeamName: hostTeamSelectionKey(executionHandleId),
          projectContext: {
            logicalHandleId: result.execution.projectContext.logicalHandleId,
            projectPath: result.execution.projectContext.projectPath,
            workContextId: result.execution.projectContext.workContextId,
          },
        }
      : {}),
    launchStatus: result.partialCreated ? 'unconfirmed' : 'started',
  };
}
