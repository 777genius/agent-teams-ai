import assert from 'node:assert/strict';

type Row = Record<string, unknown>;

function record(value: unknown): Row {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as Row;
}

export function readV2ReviewBootstrapReceipt(outbox: Row): Row | undefined {
  assert.equal(outbox.principalId, 'TEST-human');
  assert.ok(typeof outbox.inputId === 'string' && outbox.inputId.length > 0);
  assert.equal(outbox.inputId, outbox.deliveryId);
  if (outbox.phase === 'pending' && outbox.runtimeReceipt === undefined) return undefined;
  assert.equal(outbox.phase, 'admitted');
  const receipt = record(outbox.runtimeReceipt);
  const { backendId, teamId, runId, memberId, generation } = record(outbox.binding);
  const binding = { backendId, teamId, runId, memberId, generation };
  assert.ok(Object.values(binding).every(value => typeof value === 'string' && value.length > 0));
  assert.deepEqual(receipt.binding, binding);
  assert.equal(receipt.schemaVersion, 1);
  assert.equal(receipt.inputId, outbox.inputId);
  assert.ok(typeof receipt.operationRef === 'string' && receipt.operationRef.length > 0);
  assert.ok(typeof receipt.fingerprint === 'string' && /^[a-f0-9]{64}$/u.test(receipt.fingerprint));
  assert.ok(['admitted', 'claimed', 'consumed', 'terminal'].includes(String(receipt.phase)));
  return receipt;
}

export function readV2ReviewBootstrapClaim(runtime: Row, receipt: Row): Row | undefined {
  if (runtime.phase !== 'allocated' || runtime.custody !== 'owned' ||
    runtime.nativeReady !== true || runtime.sealed !== false) return undefined;
  assert.deepEqual(runtime.binding, receipt.binding);
  assert.ok(Array.isArray(runtime.inputs));
  if (runtime.inputs.length === 0) return undefined;
  assert.equal(runtime.inputs.length, 1, 'only the original V2 Review bootstrap before Task Start');
  const input = record(runtime.inputs[0]);
  const intent = record(input.intent);
  assert.deepEqual(intent.binding, receipt.binding);
  assert.equal(intent.inputId, receipt.inputId);
  assert.equal(input.operationRef, receipt.operationRef);
  assert.equal(input.fingerprint, receipt.fingerprint);
  if (input.phase === 'claimed' || input.phase === 'consumed' || input.phase === 'terminal') return input;
  return undefined;
}
