import assert from 'node:assert/strict';

import { deliveryFingerprint, normalizeBinding, runtimeDigest } from '../../../dist/runtime/identity.js';
import type { RuntimeBinding, RuntimeInput, RuntimeSessionRecord } from '../../../dist/runtime/contracts.js';
import type { CommandReceipt } from '../../../dist/team/contracts.js';

const key = (binding: RuntimeBinding) => runtimeDigest(normalizeBinding(binding));

/** Require a real settled worker continuation of the original required task, not merely two successful turns. */
export function requireSettledGoalContinuation(commands: readonly CommandReceipt[],
  records: readonly RuntimeSessionRecord[], goalId: string, taskId: string, memberId: string) {
  const originals = records.filter(record => record.binding.memberId === memberId);
  assert.equal(originals.length, 1, 'one original canary worker binding');
  const record = originals[0]!, binding = key(record.binding);
  const succeeded = (input: RuntimeInput) => input.phase === 'terminal' && input.terminal === 'succeeded' &&
    key(input.intent.binding) === binding && !!input.operationRef &&
    input.fingerprint === deliveryFingerprint(input.intent);
  for (const command of commands) {
    const origin = command.goal, next = origin?.continuation;
    if (origin?.kind !== 'continuation' || origin.goalId !== goalId || !next ||
        command.phase !== 'completed' || command.command.operation !== 'message.send' ||
        next.reason !== 'productive' || !next.obligationKey.startsWith('task:' + taskId + ':work:') ||
        !command.deliveryBinding || key(command.deliveryBinding) !== binding ||
        key(next.target) !== binding || key(next.source.binding) !== binding) continue;
    const before = record.inputs.findIndex(input => succeeded(input) &&
      input.intent.inputId === next.source.inputId && input.operationRef === next.source.operationRef &&
      input.fingerprint === next.source.inputFingerprint);
    const after = record.inputs.findIndex(input => succeeded(input) &&
      input.intent.inputId === command.effects.deliveryId && input.intent.deliveryId === command.effects.deliveryId &&
      input.intent.messageId === command.effects.messageId);
    if (before < 0 || after <= before) continue;
    const input = record.inputs[after]!;
    return { commandId: command.commandId, obligationKey: next.obligationKey,
      binding: normalizeBinding(record.binding), sourceInputId: next.source.inputId,
      sourceOperationRef: next.source.operationRef, sourceFingerprint: next.source.inputFingerprint,
      inputId: input.intent.inputId, operationRef: input.operationRef, inputFingerprint: input.fingerprint };
  }
  return assert.fail('No exact successful productive worker continuation of the original task');
}
