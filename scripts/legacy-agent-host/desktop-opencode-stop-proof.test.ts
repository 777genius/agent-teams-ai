import assert from 'node:assert/strict';
import { test } from 'node:test';
import { proveOpenCodeHeldStop, proveUnconfirmedHeldStop } from './desktop-opencode-stop-proof.ts';

type Row = Record<string, unknown>;
function fixture() {
  const input = { intent: { inputId: 'TEST-host-input' }, operationRef: 'TEST-operation',
    fingerprint: 'TEST-original', phase: 'consumed' };
  const before = { binding: { generation: 'TEST-generation' }, sessionRef: 'TEST-session',
    phase: 'allocated', custody: 'owned', sealed: false, inputs: [input] };
  const after = { ...structuredClone(before), phase: 'closed', custody: 'released', sealed: true,
    inputs: [{ ...structuredClone(input), phase: 'terminal', terminal: 'cancelled' }] };
  const native = { marker: 'TEST_UI_HOLD', pid: 42, provider: 'opencode', role: 'runtime', inputId: 'TEST-native-input' };
  const first: Row[] = [{ event: 'connected', pid: native.pid },
    { ...native, event: 'input', messageId: 'TEST-native-message' },
    { ...native, event: 'partial', messageId: 'TEST-native-message' }];
  const last: Row[] = [...structuredClone(first), { ...native, event: 'interrupt' },
    { ...native, event: 'terminal', messageId: 'TEST-native-message', outcome: 'cancelled' }];
  return { before, after, first, last };
}
const proof = (f: ReturnType<typeof fixture>) =>
  proveOpenCodeHeldStop('TEST-host-input', f.before, f.after, f.first, f.last);

test('requires the original held input, native abort acknowledgement and released custody', () => {
  assert.deepEqual(proof(fixture()), { inputId: 'TEST-host-input', phase: 'terminal', terminal: 'cancelled',
    terminalConfirmed: true, operationRef: 'TEST-operation',
    nativeCancellation: { pid: 42, inputId: 'TEST-native-input', messageId: 'TEST-native-message' } });
});

for (const [name, change] of [
  ['missing abort', (f) => { f.last.splice(3, 1); }],
  ['missing terminal', (f) => { f.last.pop(); }],
  ['replayed abort', (f) => { f.last.splice(3, 0, f.last[3]!); }],
  ['success instead of cancellation', (f) => { f.last[4]!.outcome = 'succeeded'; }],
  ['other native input', (f) => { f.last[4]!.inputId = 'TEST-foreign'; }],
  ['other native message', (f) => { f.last[4]!.messageId = 'TEST-foreign'; }],
  ['other native process', (f) => { f.last[3]!.pid = 99; }],
  ['already terminal before Stop', (f) => { f.first.push(f.last[4]!); }],
  ['other Host operation', (f) => { f.after.inputs[0]!.operationRef = 'TEST-foreign'; }],
  ['other Host generation', (f) => { f.after.binding.generation = 'TEST-foreign'; }],
  ['unconfirmed Host result', (f) => { f.after.inputs[0]!.phase = 'unknown'; }],
  ['unconfirmed custody', (f) => { f.after.custody = 'unknown'; }],
] satisfies [string, (f: ReturnType<typeof fixture>) => void][]) {
  test(`refuses ${name}`, () => { const f = fixture(); change(f); assert.throws(() => proof(f)); });
}


test('preserves the original unconfirmed held-input contract for Claude and Codex', () => {
  const f = fixture();
  const after = { ...f.after, inputs: [{ ...f.before.inputs[0]!, phase: 'unknown' }] };
  assert.deepEqual(proveUnconfirmedHeldStop('TEST-host-input', after), {
    inputId: 'TEST-host-input', phase: 'unknown', terminalConfirmed: false,
  });
  assert.throws(() => proveUnconfirmedHeldStop('TEST-host-input', f.after));
  assert.throws(() => proveUnconfirmedHeldStop('TEST-other-input', after));
});
