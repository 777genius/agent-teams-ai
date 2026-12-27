import { TeamOwnerError } from './contracts.js';
import { readProductCommand } from './commandEntries.js';
import { digest, safeSegment } from './identity.js';

import type { JsonValue } from '../contracts.js';
import type {
  DeliveryAdmission,
  DeliveryIntent,
  DeliveryResumeResult,
  ImmutableDelivery,
  RuntimeMemberBinding,
  TeamRuntimeDeliveryPort,
} from './contracts.js';
import type { TeamStore } from './ports.js';

/** Project only immutable Runtime identity; mutable ACK/projection fields are excluded. */
export function memberBinding(binding: RuntimeMemberBinding): RuntimeMemberBinding {
  const { backendId, teamId, runId, memberId, generation } = binding;
  return { backendId, teamId, runId, memberId, generation };
}

/** The binding this input's command receipt captured, unchanged by a later transfer. */
export function capturedBinding(intent: DeliveryIntent): DeliveryIntent['binding'] {
  return intent.transferredFrom ?? intent.binding;
}

export function deliveryIdentity(intent: ImmutableDelivery): ImmutableDelivery {
  return {
    binding: memberBinding(intent.binding),
    deliveryId: intent.deliveryId,
    inputId: intent.inputId,
    messageId: intent.messageId,
    content: intent.content,
    ...(intent.attachments?.length ? { attachments: structuredClone(intent.attachments) } : {}),
  };
}

function object(value: JsonValue | undefined): Record<string, JsonValue> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
}

export function classifyProof(
  intent: DeliveryIntent,
  response: DeliveryAdmission,
  runtime: Pick<TeamRuntimeDeliveryPort, 'fingerprintDelivery'>
): 'admitted' | 'not_admitted' | 'absent' | 'unknown' {
  if (response.inputId !== intent.inputId) throw new TeamOwnerError('conflict');
  if (response.outcome === 'unknown') return 'unknown';
  const receipt = object(response.receipt);
  if (!receipt) {
    if (response.outcome === 'not_admitted' && response.receipt === undefined) return 'absent';
    throw new TeamOwnerError('hold');
  }
  const binding = object(receipt.binding);
  if (
    receipt.schemaVersion !== 1 ||
    receipt.inputId !== intent.inputId ||
    !binding ||
    digest(memberBinding(binding as unknown as RuntimeMemberBinding)) !==
      digest(memberBinding(intent.binding)) ||
    receipt.fingerprint !== runtime.fingerprintDelivery(intent) ||
    typeof receipt.operationRef !== 'string' ||
    !receipt.operationRef
  )
    throw new TeamOwnerError('conflict');
  if (
    response.outcome === 'not_admitted' &&
    ['cancelled', 'rejected'].includes(String(receipt.phase))
  )
    return 'not_admitted';
  if (
    response.outcome === 'admitted' &&
    ['admitted', 'claimed', 'consumed', 'terminal', 'unknown', 'not-sent'].includes(
      String(receipt.phase)
    )
  )
    return 'admitted';
  throw new TeamOwnerError('hold');
}

/** Startup/reconnect continuation of existing product outbox, never a native dispatcher. */
export class DeliveryRecovery {
  private running:
    | { runtime: TeamRuntimeDeliveryPort; promise: Promise<DeliveryResumeResult[]> }
    | undefined;

  constructor(
    private readonly store: TeamStore,
    /** Called only under the Team fence; checks persisted intent plus current grants/binding. */
    private readonly authorized: (intent: DeliveryIntent) => boolean,
    private readonly onAdmitted: () => void,
    /** Called only under the Team fence. */
    private readonly transfers?: {
      current(): readonly DeliveryIntent['binding'][];
      /** The same input for its member's current generation, when it may follow. */
      transferred(intent: DeliveryIntent): DeliveryIntent | undefined;
      /** Tells the user about a message whose handoff will never be confirmed; repeating it is safe. */
      unconfirmed(intent: DeliveryIntent): void;
    }
  ) {}

  resume(runtime: TeamRuntimeDeliveryPort): Promise<DeliveryResumeResult[]> {
    if (this.running) {
      if (this.running.runtime !== runtime) return Promise.reject(new TeamOwnerError('conflict'));
      return this.running.promise;
    }
    const promise = this.run(runtime).finally(() => {
      this.running = undefined;
    });
    this.running = { runtime, promise };
    return promise;
  }

  private capture(deliveryId: string): DeliveryIntent | undefined {
    return this.store.fenced(() => {
      safeSegment(deliveryId);
      const intent = this.store.read<DeliveryIntent>(`outbox/${deliveryId}.json`);
      if (!intent || intent.phase !== 'pending' || !this.authorized(intent)) return undefined;
      return intent;
    });
  }

  private current(expected: DeliveryIntent): boolean {
    const current = this.capture(expected.deliveryId);
    return !!current && digest(current) === digest(expected);
  }

  private publish(
    expected: DeliveryIntent,
    response: DeliveryAdmission,
    outcome: 'admitted' | 'not_admitted'
  ): DeliveryResumeResult {
    return this.store.fenced(() => {
      const current = this.store.read<DeliveryIntent>(`outbox/${expected.deliveryId}.json`);
      if (
        !current ||
        current.phase !== 'pending' ||
        digest(current) !== digest(expected) ||
        !this.authorized(current)
      )
        return { deliveryId: expected.deliveryId, outcome: 'held' };
      if (response.receipt === undefined) throw new TeamOwnerError('hold');
      // Receipt was checked before the lock, and is local immutable data. Publishing
      // never changes the original ID/content/binding or repeats a business handler.
      this.store.write(`outbox/${current.deliveryId}.json`, {
        ...current,
        phase: outcome,
        runtimeReceipt: structuredClone(response.receipt),
      } satisfies DeliveryIntent);
      // An admitted ACK can make an already retained Runtime reply visible.
      // Notify only after the original proof has been durably published.
      if (outcome === 'admitted') this.onAdmitted();
      return { deliveryId: current.deliveryId, outcome };
    });
  }

  /** Unsettled inputs of replaced generations of this launch. */
  private replaced(intents: readonly DeliveryIntent[]): DeliveryIntent[] {
    const current = new Map(this.transfers?.current().map((binding) => [binding.memberId, binding]));
    return intents.flatMap((intent) => {
      const binding = current.get(intent.binding.memberId);
      if (!binding || binding.runId !== intent.binding.runId || binding.generation === intent.binding.generation ||
          !(intent.phase === 'pending' ||
            // `not-sent`: accepted after the native process was already gone.
            (intent.phase === 'admitted' &&
              ['admitted', 'not-sent'].includes(String(object(intent.runtimeReceipt)?.phase))))) return [];
      return [intent];
    });
  }

  /** Oldest command first: the outbox directory itself has no order. */
  private ordered(intents: readonly DeliveryIntent[]): DeliveryIntent[] {
    return intents.map((intent) => {
      let createdAt = '';
      try {
        createdAt = readProductCommand(this.store, intent.commandId)?.createdAt ?? '';
      } catch { /* Its own delivery check reports an unreadable command. */ }
      return { intent, createdAt };
    }).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(({ intent }) => intent);
  }

  /** Input a replaced generation never sent follows its member under the same IDs. One outbox write
   * is the whole transfer: before it the next pass starts over, after it this is ordinary pending input. */
  private async transfer(stale: DeliveryIntent, runtime: TeamRuntimeDeliveryPort): Promise<boolean> {
    const location = `outbox/${stale.deliveryId}.json`;
    const target = () => digest(this.store.read(location) ?? null) === digest(stale)
      ? this.transfers?.transferred(stale) : undefined;
    const moved = this.store.fenced(target);
    if (!moved || !runtime.acceptsDelivery?.(memberBinding(moved.binding))) return false;
    // The replaced generation can no longer admit this input, so its answer here is final unless still active.
    const response = await runtime.lookupDelivery(structuredClone(stale));
    const proof = classifyProof(stale, response, runtime);
    const phase = object(response.receipt)?.phase;
    const unsent = phase === 'cancelled' || phase === 'not-sent' ||
      (proof === 'absent' && stale.phase === 'pending');
    if (!unsent && (proof === 'absent' || proof === 'unknown' || phase === 'admitted' || phase === 'claimed'))
      return false;
    return this.store.fenced(() => {
      if (digest(target() ?? null) !== digest(moved)) return false;
      // Sent or uncertain work is never repeated; its final receipt ends these lookups.
      if (phase === 'unknown') this.transfers!.unconfirmed(stale);
      this.store.write(location, unsent ? moved : { ...stale, phase: proof as 'admitted' | 'not_admitted',
        runtimeReceipt: structuredClone(response.receipt!) } satisfies DeliveryIntent);
      if (!unsent && stale.phase === 'pending') this.onAdmitted();
      return unsent;
    });
  }

  private async run(runtime: TeamRuntimeDeliveryPort): Promise<DeliveryResumeResult[]> {
    const { stale, open } = this.store.fenced(() => {
      const intents = this.store.list<DeliveryIntent>('outbox');
      for (const intent of intents) {
        if (
          intent.schemaVersion !== 1 ||
          !['pending', 'admitted', 'not_admitted'].includes(intent.phase) ||
          intent.inputId !== intent.deliveryId ||
          !Number.isSafeInteger(intent.authorityRevision) ||
          intent.authorityRevision < 1
        )
          throw new TeamOwnerError('hold');
        safeSegment(intent.deliveryId);
        if (
          intent.phase !== 'pending' &&
          classifyProof(
            intent,
            {
              inputId: intent.inputId,
              outcome: intent.phase,
              ...(intent.runtimeReceipt !== undefined ? { receipt: intent.runtimeReceipt } : {}),
            },
            runtime
          ) !== intent.phase
        )
          throw new TeamOwnerError('hold');
      }
      const replaced = new Set(this.replaced(intents));
      const open = this.ordered(intents.filter((intent) => intent.phase === 'pending' || replaced.has(intent)));
      return { stale: open.filter((intent) => replaced.has(intent)), open };
    });
    const moved = new Set<string>();
    for (const intent of stale) {
      try {
        if (await this.transfer(intent, runtime)) moved.add(intent.deliveryId);
      } catch { /* The original outbox entry is intact; the next pass repeats the lookup. */ }
    }
    const results: DeliveryResumeResult[] = [];
    for (const { deliveryId, phase } of open) {
      if (phase !== 'pending' && !moved.has(deliveryId)) continue;
      try {
        const intent = this.capture(deliveryId);
        if (!intent) {
          results.push({ deliveryId, outcome: 'held' });
          continue;
        }
        // Runtime lookup/admission execute outside the Team lock. The captured port
        // checks current trusted authority synchronously under its own input fence.
        let response = await runtime.lookupDelivery(structuredClone(intent));
        let proof = classifyProof(intent, response, runtime);
        if (proof === 'unknown') {
          results.push({ deliveryId, outcome: 'pending' });
          continue;
        }
        if (proof === 'absent') {
          if (!this.current(intent)) {
            results.push({ deliveryId, outcome: 'held' });
            continue;
          }
          response = await runtime.admitDelivery(structuredClone(intent));
          proof = classifyProof(intent, response, runtime);
        }
        if (proof === 'admitted' || proof === 'not_admitted')
          results.push(this.publish(intent, response, proof));
        else results.push({ deliveryId, outcome: 'pending' });
      } catch {
        // Transport failure, mismatched proof or failed ACK write preserve the
        // pending intent. Next reconnect starts with original-ID lookup again.
        results.push({ deliveryId, outcome: 'held' });
      }
    }
    return results;
  }
}
