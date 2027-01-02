import type { RuntimeActivityCoordinator } from './RuntimeActivityCoordinator.js';
import { recordContextEpoch } from './inputPreparation.js';
import type { OpenConfig, Event } from '@agent-teams/provider-session-contracts';
import { RuntimeOwnerError } from './contracts.js';
import { normalizeBinding, runtimeDigest } from './identity.js';
import { settledRuntimeWork } from './settledRuntimeInput.js';
import type {
  RuntimeBinding,
  RuntimeInput,
  RuntimeSessionRecord,
  RuntimeSessionObservation,
  RuntimeTransaction,
} from './contracts.js';

export const activeInput = (input: RuntimeInput): boolean =>
  ['claimed', 'consumed', 'unknown'].includes(input.phase);

/** The native process is gone and observation cannot resume. */
export function observationEnded(record: RuntimeSessionRecord, hostIncarnation: string): boolean {
  return (
    record.hostIncarnation === hostIncarnation &&
    record.phase === 'allocated' &&
    !record.sealed &&
    (record.diagnostic === 'observe-ended' || record.diagnostic === 'observe-failed')
  );
}

/** Claimed work is uncertain; unclaimed work is known not sent and must not stay queued forever. */
export function endObservation(
  record: RuntimeSessionRecord,
  diagnostic: 'observe-ended' | 'observe-failed'
): void {
  record.diagnostic = diagnostic;
  record.nativeReady = false;
  for (const input of record.inputs) {
    if (activeInput(input)) input.phase = 'unknown';
    else if (input.phase === 'admitted') input.phase = 'not-sent';
  }
}

export function requireSessionRecord(tx: RuntimeTransaction): RuntimeSessionRecord {
  const record = tx.get();
  if (!record) throw new RuntimeOwnerError('hold');
  return record;
}

export function assertExplicitStopCommandId(commandId?: string): void {
  if (commandId !== undefined && (!commandId || commandId.length > 256 || commandId.includes('\0')))
    throw new RuntimeOwnerError('invalid');
}

/** Called under the authorized original generation fence, before sealing or native close. */
export function persistExplicitStop(
  record: RuntimeSessionRecord,
  binding: RuntimeBinding,
  commandId?: string
): void {
  // A later Stop cannot relabel an already failed or automatically cleaned-up Runtime.
  if (
    !commandId ||
    record.explicitStop ||
    record.phase !== 'allocated' ||
    record.custody !== 'owned' ||
    record.sealed ||
    record.diagnostic
  )
    return;
  record.explicitStop = { commandId, bindingDigest: runtimeDigest(binding) };
}

export function emptySession(
  binding: RuntimeBinding,
  profileId: string,
  hostIncarnation: string
): RuntimeSessionRecord {
  return {
    schemaVersion: 1,
    binding: normalizeBinding(binding),
    profileId,
    config: null,
    openFingerprint: null,
    hostIncarnation,
    phase: 'unopened',
    sealed: false,
    custody: 'released',
    nativeReady: false,
    inputs: [],
    interactions: [],
  };
}

export function normalizeOpenConfig(config: OpenConfig, allowCheckpoint = false): OpenConfig {
  if (!allowCheckpoint && config?.checkpointRef !== undefined) throw new RuntimeOwnerError('hold');
  if (
    !config ||
    [config.tenantId, config.projectId, config.sessionId, config.configRevision].some(
      (value) => typeof value !== 'string' || !value || value.length > 256
    ) ||
    !Number.isSafeInteger(config.generation) ||
    config.generation < 0 ||
    !Array.isArray(config.requiredCapabilities) ||
    config.requiredCapabilities.length > 64 ||
    config.requiredCapabilities.some(
      (value) => typeof value !== 'string' || !value || value.length > 128
    )
  )
    throw new RuntimeOwnerError('invalid');
  return {
    tenantId: config.tenantId,
    projectId: config.projectId,
    sessionId: config.sessionId,
    generation: config.generation,
    configRevision: config.configRevision,
    requiredCapabilities: [...config.requiredCapabilities].sort(),
    ...(config.checkpointRef ? { checkpointRef: config.checkpointRef } : {}),
  };
}

/** `fresh`: 'explicit' accepts any sealed released sibling; 'conversation' (a plain open)
 * accepts only settled work of another session, whose uncertain history is not this one's. */
export function assertGenerationAvailable(
  tx: RuntimeTransaction,
  binding: RuntimeBinding,
  config: OpenConfig,
  fresh: 'explicit' | 'conversation' | false = false
): void {
  for (const sibling of tx.siblings()) {
    if (
      sibling.config?.sessionId === config.sessionId &&
      config.generation <= sibling.config.generation
    )
      throw new RuntimeOwnerError('conflict');
    const unrelated =
      (fresh === 'explicit' && sibling.sealed) ||
      (fresh === 'conversation' &&
        sibling.config?.sessionId !== config.sessionId &&
        settledRuntimeWork(sibling));
    if (
      runtimeDigest(sibling.binding) !== runtimeDigest(binding) &&
      (sibling.phase !== 'closed' ||
        sibling.custody !== 'released' ||
        ((sibling.control || sibling.inputs.some(activeInput)) && !unrelated))
    )
      throw new RuntimeOwnerError('hold');
  }
}

/** Captured native history excludes queued/cancelled/rejected/known-not-sent inputs. */
export function historyDigest(record: RuntimeSessionRecord): string {
  return runtimeDigest({
    baseline: record.restoredFrom?.reference ?? null,
    operations: record.inputs
      .filter((input) => input.phase === 'terminal')
      .map((input) => ({
        inputId: input.intent.inputId,
        operationRef: input.operationRef,
        fingerprint: input.fingerprint,
        outcome: input.terminal,
      })),
  });
}

export function idle(record: RuntimeSessionRecord): boolean {
  return (
    !record.control &&
    !record.inputs.some(activeInput) &&
    !record.interactions.some((item) => item.phase === 'responding')
  );
}

export function applyRuntimeEvent(
  record: RuntimeSessionRecord,
  event: Event,
  maxInteractions: number,
  interactionTtl: number
): void {
  if (event.kind === 'compaction') {
    recordContextEpoch(record, event);
    return;
  }
  const input = record.inputs.find(
    (item) => item.intent.inputId === event.inputId && item.operationRef === event.operationRef
  );
  if (!input || !activeInput(input)) return;
  if (event.kind === 'result') {
    if (event.outcome === 'unknown') input.phase = 'unknown';
    else {
      input.phase = 'terminal';
      input.terminal = event.outcome;
      if (event.outcome === 'failed' && (event.code === 'output-limit' || event.code === 'unavailable'))
        input.terminalCode = event.code;
    }
    for (const interaction of record.interactions)
      if (interaction.inputId === input.intent.inputId && interaction.phase !== 'resolved')
        interaction.phase = 'unknown';
  } else if (event.kind === 'interaction' && !record.sealed) {
    if (record.interactions.some((item) => item.interactionRef === event.interactionRef)) return;
    if (
      record.interactions.filter((item) => ['pending', 'responding'].includes(item.phase)).length >=
      maxInteractions
    ) {
      record.nativeReady = false;
      return;
    }
    record.interactions.push({
      interactionRef: event.interactionRef,
      inputId: input.intent.inputId,
      operationRef: input.operationRef,
      kind: event.request.kind,
      expiresAt: Date.now() + interactionTtl,
      phase: 'pending',
    });
  }
}

/** Read projections retain the same activity fence, authority and actual driver Map. */
export function createRuntimeSessionReads(
  activity: Pick<RuntimeActivityCoordinator, 'fenced'>,
  authorize: (binding: RuntimeBinding, action: 'read') => void,
  hasDriver: (binding: RuntimeBinding) => boolean
) {
  function readSession(binding: RuntimeBinding): RuntimeSessionObservation {
    binding = normalizeBinding(binding);
    return activity.fenced(binding, (tx) => {
      authorize(binding, 'read');
      return { record: tx.get(), attached: hasDriver(binding) };
    });
  }

  /** Trusted composition custody inspection, like stopCapturedSession; never expose over RPC. */
  function readCapturedSession(binding: RuntimeBinding): RuntimeSessionObservation {
    binding = normalizeBinding(binding);
    return activity.fenced(binding, (tx) => ({
      record: tx.get(),
      attached: hasDriver(binding),
    }));
  }
  return { readSession, readCapturedSession };
}
