import assert from 'node:assert/strict';

type Row = Record<string, unknown>;
const marker = 'TEST_UI_HOLD';

function originalInput(session: Row, inputId: string): Row {
  assert.ok(Array.isArray(session.inputs));
  const selected = (session.inputs as Row[]).filter(row => (row.intent as Row).inputId === inputId);
  assert.equal(selected.length, 1, 'One original Host input');
  return selected[0]!;
}

/** The finite V1 peer acknowledges abort. An unconfirmed close or another input cannot prove it. */
export function proveOpenCodeHeldStop(inputId: string, before: Row, after: Row,
  beforeEffects: readonly Row[], afterEffects: readonly Row[]) {
  assert.equal(before.phase, 'allocated'); assert.equal(before.custody, 'owned');
  assert.equal(before.sealed, false);
  assert.equal(after.phase, 'closed'); assert.equal(after.custody, 'released');
  assert.equal(after.sealed, true);
  assert.deepEqual(after.binding, before.binding);
  assert.ok(typeof before.sessionRef === 'string' && before.sessionRef.length > 0);
  assert.equal(after.sessionRef, before.sessionRef);
  const original = originalInput(before, inputId), stopped = originalInput(after, inputId);
  assert.ok(['claimed', 'consumed', 'unknown'].includes(String(original.phase)));
  assert.equal(original.terminal, undefined);
  assert.deepEqual(stopped.intent, original.intent);
  assert.ok(typeof original.operationRef === 'string' && original.operationRef.length > 0);
  assert.equal(stopped.operationRef, original.operationRef);
  assert.equal(stopped.fingerprint, original.fingerprint);
  assert.equal(stopped.phase, 'terminal'); assert.equal(stopped.terminal, 'cancelled');

  const heldBefore = beforeEffects.filter(row => row.marker === marker);
  const heldAfter = afterEffects.filter(row => row.marker === marker);
  assert.deepEqual(heldBefore.map(row => row.event), ['input', 'partial']);
  assert.deepEqual(heldAfter.map(row => row.event), ['input', 'partial', 'interrupt', 'terminal']);
  assert.deepEqual(heldAfter.slice(0, 2), heldBefore);
  const first = heldBefore[0]!, last = heldAfter[3]!;
  assert.ok(typeof first.pid === 'number' && Number.isSafeInteger(first.pid) && first.pid > 0);
  assert.ok(typeof first.inputId === 'string' && first.inputId.length > 0);
  assert.ok(typeof first.messageId === 'string' && first.messageId.length > 0);
  assert.ok(beforeEffects.some(row => ['connected', 'mcp-connected'].includes(String(row.event)) && row.pid === first.pid));
  assert.ok(heldAfter.every(row => row.provider === 'opencode' && row.role === 'runtime' &&
    row.pid === first.pid && row.inputId === first.inputId));
  assert.equal(heldAfter[1]!.messageId, first.messageId);
  assert.equal(last.messageId, first.messageId); assert.equal(last.outcome, 'cancelled');
  return { inputId, phase: 'terminal', terminal: 'cancelled', terminalConfirmed: true,
    operationRef: original.operationRef, nativeCancellation: { pid: first.pid,
      inputId: first.inputId, messageId: first.messageId } };
}

/** Claude and Codex retain the original unconfirmed terminal contract. */
export function proveUnconfirmedHeldStop(inputId: string, after: Row) {
  const stopped = originalInput(after, inputId);
  assert.equal(stopped.phase, 'unknown'); assert.equal(stopped.terminal, undefined);
  return { inputId, phase: stopped.phase, terminalConfirmed: false };
}
