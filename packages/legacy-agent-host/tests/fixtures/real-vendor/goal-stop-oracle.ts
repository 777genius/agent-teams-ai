import assert from 'node:assert/strict';

import {
  deliveryFingerprint,
  normalizeBinding,
  runtimeDigest,
} from '../../../dist/runtime/identity.js';
import type {
  RuntimeBinding,
  RuntimeInput,
  RuntimeSessionRecord,
} from '../../../dist/runtime/contracts.js';

import type { CommandReceipt } from '../../../dist/team/contracts.js';

const active = (phase: RuntimeInput['phase']) => phase === 'claimed' || phase === 'consumed';
const started = (phase: RuntimeInput['phase']) => active(phase) || phase === 'terminal';
const bindingKey = (binding: RuntimeBinding) => runtimeDigest(normalizeBinding(binding));

export interface GoalStopWitness {
  binding: RuntimeBinding;
  inputs: {
    inputId: string;
    operationRef: string;
    fingerprint: string;
    phase: RuntimeInput['phase'];
    terminal?: RuntimeInput['terminal'];
  }[];
}

/** Read-only TEST evidence. Never retain provider configuration or credentials. */
export function captureGoalStopWitness(
  records: readonly RuntimeSessionRecord[]
): GoalStopWitness[] {
  assert.equal(new Set(records.map((record) => bindingKey(record.binding))).size, records.length);
  assert.ok(
    records.some((record) => record.inputs.some((input) => active(input.phase))),
    'Goal Stop must observe an original active input'
  );
  return records.map((record) => ({
    binding: normalizeBinding(record.binding),
    inputs: record.inputs.map((input) => ({
      inputId: input.intent.inputId,
      operationRef: input.operationRef,
      fingerprint: input.fingerprint,
      phase: input.phase,
      ...(input.terminal ? { terminal: input.terminal } : {}),
    })),
  }));
}

/** Qualification only: original native success and cleanup remain separate facts. */
export function goalStopInputsSettled(
  original: readonly GoalStopWitness[],
  records: readonly RuntimeSessionRecord[]
): boolean {
  assert.equal(records.length, original.length, 'every original Stop binding remains available');
  assert.equal(new Set(records.map((record) => bindingKey(record.binding))).size, records.length);
  let settled = true;
  for (const before of original) {
    const record = records.find((row) => bindingKey(row.binding) === bindingKey(before.binding));
    assert.ok(record, 'Stop retains its original Runtime binding');
    for (const input of record.inputs) {
      assert.deepEqual(normalizeBinding(input.intent.binding), normalizeBinding(record.binding));
      assert.notEqual(
        input.phase,
        'unknown',
        'unknown native effects are not a successful Stop proof'
      );
      assert.ok(
        before.inputs.some((row) => row.inputId === input.intent.inputId && started(row.phase)) ||
          ['admitted', 'cancelled', 'rejected', 'not-sent'].includes(input.phase),
        'Stop cannot claim either a new input or an originally admitted but unclaimed input'
      );
    }
    for (const previous of before.inputs.filter((input) => started(input.phase))) {
      const input: RuntimeInput | undefined = record.inputs.find(
        (row) => row.intent.inputId === previous.inputId
      );
      assert.ok(input, 'an originally started Stop input cannot disappear');
      assert.equal(
        input.operationRef,
        previous.operationRef,
        'the original Stop operation cannot change'
      );
      assert.equal(
        input.fingerprint,
        previous.fingerprint,
        'the original Stop fingerprint cannot change'
      );
      if (active(previous.phase)) {
        if (active(input.phase)) settled = false;
        else
          assert.ok(
            input.phase === 'terminal' && input.terminal === 'succeeded',
            'an originally active Stop input must settle successfully'
          );
      } else {
        assert.equal(input.phase, previous.phase, 'retained original settlement cannot change');
        assert.equal(input.terminal, previous.terminal, 'retained original outcome cannot change');
      }
    }
  }
  return settled;
}

const key = (binding: RuntimeBinding) => runtimeDigest(normalizeBinding(binding));

/** Require a real settled worker continuation of the original required task, not merely two successful turns. */
export function requireSettledGoalContinuation(
  commands: readonly CommandReceipt[],
  records: readonly RuntimeSessionRecord[],
  goalId: string,
  taskId: string,
  memberId: string
) {
  const originals = records.filter((record) => record.binding.memberId === memberId);
  assert.equal(originals.length, 1, 'one original canary worker binding');
  const record = originals[0]!,
    binding = key(record.binding);
  const succeeded = (input: RuntimeInput) =>
    input.phase === 'terminal' &&
    input.terminal === 'succeeded' &&
    key(input.intent.binding) === binding &&
    !!input.operationRef &&
    input.fingerprint === deliveryFingerprint(input.intent);
  for (const command of commands) {
    const origin = command.goal,
      next = origin?.continuation;
    if (
      origin?.kind !== 'continuation' ||
      origin.goalId !== goalId ||
      !next ||
      command.phase !== 'completed' ||
      command.command.operation !== 'message.send' ||
      next.reason !== 'productive' ||
      !next.obligationKey.startsWith('task:' + taskId + ':work:') ||
      !command.deliveryBinding ||
      key(command.deliveryBinding) !== binding ||
      key(next.target) !== binding ||
      key(next.source.binding) !== binding
    )
      continue;
    const before = record.inputs.findIndex(
      (input) =>
        succeeded(input) &&
        input.intent.inputId === next.source.inputId &&
        input.operationRef === next.source.operationRef &&
        input.fingerprint === next.source.inputFingerprint
    );
    const after = record.inputs.findIndex(
      (input) =>
        succeeded(input) &&
        input.intent.inputId === command.effects.deliveryId &&
        input.intent.deliveryId === command.effects.deliveryId &&
        input.intent.messageId === command.effects.messageId
    );
    if (before < 0 || after <= before) continue;
    const input = record.inputs[after]!;
    return {
      commandId: command.commandId,
      obligationKey: next.obligationKey,
      binding: normalizeBinding(record.binding),
      sourceInputId: next.source.inputId,
      sourceOperationRef: next.source.operationRef,
      sourceFingerprint: next.source.inputFingerprint,
      inputId: input.intent.inputId,
      operationRef: input.operationRef,
      inputFingerprint: input.fingerprint,
    };
  }
  return assert.fail('No exact successful productive worker continuation of the original task');
}
