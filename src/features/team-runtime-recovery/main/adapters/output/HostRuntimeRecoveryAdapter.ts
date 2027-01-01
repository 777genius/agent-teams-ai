import { createHash, randomUUID } from 'node:crypto';

import { hostTeamSelectionKey } from '@features/agent-backend/contracts';
import { captureHostTeamReads } from '@features/agent-backend/main';

import { buildRuntimeRecoveryMessageId } from '../../../core/domain';

import type { RuntimeFailureSignal, TeamRuntimeRecoveryConfig } from '../../../contracts';
import type {
  RuntimeRecoveryDeliveryPort,
  RuntimeRecoveryJob,
  RuntimeRecoveryPreflightResult,
  RuntimeRecoveryRepositoryPort,
  RuntimeRecoveryTargetPort,
} from '../../../core/application';
import type {
  BackendCommandReceipt,
  BackendRosterConfiguration,
  BackendRuntimeSnapshot,
} from '@features/agent-backend/contracts';
import type { CapturedHostReadScope, CapturedHostTeamReads } from '@features/agent-backend/main';

type HostScope = CapturedHostReadScope & { selected: boolean };
type Binding = CapturedHostTeamReads['bindings'][number];
type HostIdentity = NonNullable<RuntimeFailureSignal['host']>;
type Capture = {
  scope: HostScope;
  catalog: CapturedHostTeamReads;
  binding: Binding;
  teamName: string;
};
type PermanentFailure = 'context_changed' | 'host_source_changed' | 'host_rejected';

const PERMANENT_REFUSAL_CODES = new Set(['invalid', 'conflict', 'forbidden', 'hold']);

function permanent(reason: PermanentFailure): Error {
  return Object.assign(new Error(reason), { recoveryFailure: reason });
}

function permanentFailure(error: unknown): PermanentFailure | undefined {
  return error && typeof error === 'object' && 'recoveryFailure' in error
    ? (error as { recoveryFailure?: PermanentFailure }).recoveryFailure
    : undefined;
}

function sameHostScope(left: HostIdentity | undefined, right: HostIdentity) {
  return (
    left?.handleId === right.handleId &&
    left.ownerResourceRef === right.ownerResourceRef &&
    left.teamResourceRef === right.teamResourceRef &&
    left.memberId === right.memberId &&
    left.generation === right.generation
  );
}

function hostSignal(contextId: string, host: HostIdentity) {
  const identity = createHash('sha256')
    .update(JSON.stringify([contextId, host]))
    .digest('hex');
  return { identity, signalId: `host:${identity}` };
}

/** Host reads and writes stay attached to the original profile, Team, member and generation. */
export class HostRuntimeRecoveryAdapter
  implements RuntimeRecoveryTargetPort, RuntimeRecoveryDeliveryPort
{
  constructor(
    private readonly deps: {
      captureScope(): HostScope | undefined;
      repository: RuntimeRecoveryRepositoryPort;
      getConfig(): TeamRuntimeRecoveryConfig;
      now(): Date;
    }
  ) {}

  private async catalog() {
    const scope = this.deps.captureScope();
    if (!scope?.selected || !scope.isCurrent()) return undefined;
    const catalog = await captureHostTeamReads(scope);
    if (!catalog || !scope.isCurrent()) return undefined;
    catalog.assertCurrent();
    return { scope, catalog };
  }

  private async capture(host: HostIdentity, teamName: string): Promise<Capture> {
    const current = await this.catalog();
    if (!current) throw new Error('Host recovery context unavailable');
    const binding = current.catalog.connection(hostTeamSelectionKey(host.handleId));
    if (
      binding.ownerResourceRef !== host.ownerResourceRef ||
      binding.teamResourceRef !== host.teamResourceRef ||
      !binding.members.some((member) => member.memberId === host.memberId)
    )
      throw permanent('host_source_changed');
    const identity = await current.catalog.teamIdentity(hostTeamSelectionKey(host.handleId));
    identity.assertCurrent();
    if (identity.data.teamName !== teamName) throw permanent('host_source_changed');
    return { ...current, binding, teamName };
  }

  private async invoke(capture: Capture, operation: string, commandId: string, payload: object) {
    const current = () => {
      if (!capture.scope.isCurrent()) return false;
      try {
        capture.catalog.assertCurrent();
        return true;
      } catch {
        return false;
      }
    };
    if (!current()) throw new Error('Host recovery context changed');
    const result = await capture.scope.feature.facade.invoke(
      {
        handle: capture.binding.handle,
        commandId,
        operation,
        payload,
      },
      { isCurrent: current }
    );
    if (!current()) throw new Error('Host recovery context changed');
    if (!result.ok)
      throw PERMANENT_REFUSAL_CODES.has(result.code)
        ? permanent('host_rejected')
        : new Error(`Host recovery ${result.code}/${result.outcome}`);
    return result.value;
  }

  private async read(
    capture: Capture,
    host: HostIdentity,
    proof: boolean
  ): Promise<BackendRuntimeSnapshot> {
    const value = await this.invoke(capture, 'runtime.read', randomUUID(), {
      memberId: host.memberId,
      expectedGeneration: host.generation,
      ...(proof ? { recoveryInputId: host.inputId } : {}),
    });
    if (
      !value ||
      !('inputs' in value) ||
      value.memberId !== host.memberId ||
      value.generation !== host.generation
    )
      throw new Error('Invalid Host recovery Runtime');
    return value;
  }

  async preflight(job: RuntimeRecoveryJob): Promise<RuntimeRecoveryPreflightResult> {
    const host = job.signal.host;
    if (!host || !job.signal.failedMessageId)
      return { ok: false, retryable: false, reason: 'missing_host_source' };
    const config = this.deps.getConfig();
    if (!config.transientErrorsEnabled)
      return { ok: false, retryable: false, reason: 'setting_disabled' };
    try {
      const capture = await this.capture(host, job.signal.teamName);
      if (capture.scope.contextId !== job.signal.contextId)
        return { ok: false, retryable: false, reason: 'context_changed' };
      const runtime = await this.read(capture, host, true);
      if (runtime.recoveryEffects === 'answered')
        return { ok: false, retryable: false, reason: 'already_answered' };
      if (
        runtime.recoveryEffects !== 'none' ||
        runtime.recoverySourceMessageId !== job.signal.failedMessageId
      )
        return { ok: false, retryable: true, reason: 'host_source_unconfirmed' };
      const matching = runtime.inputs.filter((input) => input.inputId === host.inputId);
      if (
        matching.length !== 1 ||
        matching[0]!.phase !== 'terminal' ||
        matching[0]!.terminal !== 'failed' ||
        matching[0]!.terminalCode !== job.signal.providerCode
      )
        return { ok: false, retryable: false, reason: 'host_source_changed' };
      return {
        ok: true,
        memberName: job.signal.memberName,
        targetKind: job.signal.targetKind,
        providerId: 'opencode',
      };
    } catch (error) {
      const reason = permanentFailure(error);
      return reason
        ? { ok: false, retryable: false, reason }
        : { ok: false, retryable: true, reason: 'host_unavailable' };
    }
  }

  async deliver(input: Parameters<RuntimeRecoveryDeliveryPort['deliver']>[0]) {
    const host = input.job.signal.host;
    if (!host || !input.job.signal.failedMessageId)
      return { ok: false as const, retryable: false, reason: 'missing_host_source' };
    try {
      const capture = await this.capture(host, input.job.signal.teamName);
      if (capture.scope.contextId !== input.job.signal.contextId)
        return { ok: false as const, retryable: false, reason: 'context_changed' };
      const messageId = buildRuntimeRecoveryMessageId(input.job);
      const value = await this.invoke(capture, 'runtime.recovery.send', messageId, {
        memberId: host.memberId,
        expectedGeneration: host.generation,
        inputId: host.inputId,
        sourceMessageId: input.job.signal.failedMessageId,
        text: input.text,
      });
      if (
        !value ||
        !('operation' in value) ||
        'kind' in value ||
        value.operation !== 'message.send' ||
        value.commandId !== messageId
      )
        throw new Error('Invalid Host recovery receipt');
      if (value.phase === 'rejected')
        return { ok: false as const, retryable: false, reason: 'host_rejected' };
      if (value.phase !== 'completed' || value.messageId !== messageId || !value.deliveryId)
        return { ok: false as const, retryable: true, reason: 'host_delivery_unconfirmed' };
      return { ok: true as const, messageId, accepted: true };
    } catch (error) {
      const reason = permanentFailure(error);
      return reason
        ? { ok: false as const, retryable: false, reason }
        : { ok: false as const, retryable: true, reason: 'host_delivery_unavailable' };
    }
  }

  /** Uses the existing scheduler sweep and repository; no independent polling or work queue. */
  async scan(): Promise<{
    teamNames: string[];
    signals: RuntimeFailureSignal[];
    completed: { teamName: string; messageId: string }[];
  }> {
    const current = await this.catalog();
    if (!current) return { teamNames: [], signals: [], completed: [] };
    const rows: Capture[] = [];
    for (const binding of current.catalog.bindings) {
      if (
        !binding.ownerResourceRef ||
        !binding.teamResourceRef ||
        binding.hostState === 'host-unavailable'
      )
        continue;
      try {
        const identity = await current.catalog.teamIdentity(
          hostTeamSelectionKey(binding.handle.handleId)
        );
        rows.push({ ...current, binding, teamName: identity.data.teamName });
      } catch {
        /* One unavailable Team never donates a target to another. */
      }
    }
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.teamName, (counts.get(row.teamName) ?? 0) + 1);
    const teams = rows.filter((row) => counts.get(row.teamName) === 1);
    const signals: RuntimeFailureSignal[] = [],
      completed: { teamName: string; messageId: string }[] = [];
    for (const capture of teams) {
      try {
        const state = await this.deps.repository.read(capture.teamName);
        const rawRoster = await this.invoke(capture, 'team.roster.read', randomUUID(), {});
        if (!rawRoster || !('members' in rawRoster) || !Array.isArray(rawRoster.members)) continue;
        const roster = rawRoster as BackendRosterConfiguration;
        for (const member of capture.binding.members) {
          const selected = roster.members.find((row) => row.memberId === member.memberId);
          if (!selected || selected.name !== member.label) continue;
          const first = await this.invoke(capture, 'runtime.read', randomUUID(), {
            memberId: member.memberId,
          });
          if (
            !first ||
            !('inputs' in first) ||
            !first.generation ||
            first.memberId !== member.memberId
          )
            continue;
          for (const job of state.jobs.filter(
            (job) =>
              job.signal.host?.handleId === capture.binding.handle.handleId &&
              job.signal.contextId === capture.scope.contextId &&
              job.signal.host.ownerResourceRef === capture.binding.ownerResourceRef &&
              job.signal.host.teamResourceRef === capture.binding.teamResourceRef &&
              job.signal.host.generation === first.generation &&
              job.signal.host.memberId === member.memberId &&
              job.status === 'awaiting_outcome' &&
              job.recoveryMessageId
          )) {
            const rawReceipt = await this.invoke(
              capture,
              'command.lookup',
              job.recoveryMessageId!,
              {}
            );
            if (!rawReceipt || !('operation' in rawReceipt) || 'kind' in rawReceipt) continue;
            const receipt = rawReceipt as BackendCommandReceipt;
            if (
              receipt.operation !== 'message.send' ||
              receipt.phase !== 'completed' ||
              receipt.commandId !== job.recoveryMessageId ||
              !receipt.messageDelivery ||
              receipt.messageDelivery.memberId !== member.memberId ||
              receipt.messageDelivery.generation !== first.generation ||
              receipt.messageDelivery.inputId !== receipt.deliveryId
            )
              continue;
            const result = first.inputs.filter(
              (input) => input.inputId === receipt.messageDelivery!.inputId
            );
            if (
              result.length === 1 &&
              result[0]!.phase === 'terminal' &&
              result[0]!.terminal === 'succeeded'
            )
              completed.push({ teamName: capture.teamName, messageId: job.recoveryMessageId! });
          }
          for (const failed of first.inputs) {
            if (
              failed.phase !== 'terminal' ||
              failed.terminal !== 'failed' ||
              (failed.terminalCode !== 'unavailable' && failed.terminalCode !== 'output-limit')
            )
              continue;
            const host: HostIdentity = {
              handleId: capture.binding.handle.handleId,
              ownerResourceRef: capture.binding.ownerResourceRef!,
              teamResourceRef: capture.binding.teamResourceRef!,
              memberId: member.memberId,
              generation: first.generation,
              inputId: failed.inputId,
            };
            const signal = hostSignal(capture.scope.contextId, host);
            if (state.processedSignalIds.includes(signal.signalId)) continue;
            if (
              state.jobs.some(
                (job) =>
                  sameHostScope(job.signal.host, host) && job.signal.host?.inputId === host.inputId
              )
            )
              continue;
            const proof = await this.read(capture, host, true);
            if (proof.recoveryEffects !== 'none' || !proof.recoverySourceMessageId) continue;
            const exact = proof.inputs.filter((input) => input.inputId === failed.inputId);
            if (
              exact.length !== 1 ||
              exact[0]!.phase !== 'terminal' ||
              exact[0]!.terminal !== 'failed' ||
              exact[0]!.terminalCode !== failed.terminalCode
            )
              continue;
            const sourceId = proof.recoverySourceMessageId;
            if (
              state.jobs.some(
                (job) =>
                  job.signal.host &&
                  job.signal.contextId === capture.scope.contextId &&
                  sameHostScope(job.signal.host, host) &&
                  job.signal.failedMessageId === sourceId
              )
            )
              continue;
            const recovery = state.jobs.find((job) => {
              if (
                !job.signal.host ||
                job.signal.contextId !== capture.scope.contextId ||
                !sameHostScope(job.signal.host, host)
              )
                return false;
              const prefix = `${job.id}-attempt-`;
              if (!sourceId.startsWith(prefix)) return false;
              const attempt = Number(sourceId.slice(prefix.length));
              return (
                Number.isSafeInteger(attempt) &&
                attempt > 0 &&
                attempt <= job.attempt + (job.status === 'claimed' ? 1 : 0) &&
                sourceId === `${prefix}${attempt}`
              );
            });
            signals.push({
              id: signal.signalId,
              source: 'host_runtime',
              phase: 'terminal',
              observedAt: this.deps.now().toISOString(),
              contextId: capture.scope.contextId,
              teamName: capture.teamName,
              memberName: selected.name,
              targetKind: selected.role,
              detail: `OpenCode ${failed.terminalCode}`,
              providerId: 'opencode',
              providerCode: failed.terminalCode,
              runId: `${host.ownerResourceRef}:${host.teamResourceRef}:${host.generation}`,
              runtimeSessionId: signal.identity,
              failedMessageId: sourceId,
              ...(recovery ? { causedByRecoveryMessageId: sourceId } : {}),
              host,
            });
          }
        }
      } catch {
        /* A failed bounded read retries on the existing scheduler sweep. */
      }
    }
    return { teamNames: teams.map((team) => team.teamName), signals, completed };
  }
}
