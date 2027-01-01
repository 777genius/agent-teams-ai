import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyRuntimeEvent } from '../dist/runtime/sessionState.js';
import type { RuntimeSessionRecord } from '../dist/runtime/contracts.js';
import type { Event } from '@agent-teams/provider-session-contracts';

test('terminal output limit stays attached to its original input', () => {
  const record = {
    sealed: false,
    inputs: [
      { intent: { inputId: 'first' }, operationRef: 'op-first', phase: 'consumed' },
      { intent: { inputId: 'second' }, operationRef: 'op-second', phase: 'consumed' },
    ],
    interactions: [],
  } as unknown as RuntimeSessionRecord;
  applyRuntimeEvent(record, {
    kind: 'result', outcome: 'failed', code: 'output-limit', sessionRef: 'session',
    inputId: 'first', operationRef: 'op-first',
  } satisfies Event, 8, 1000);
  assert.equal(record.inputs[0]?.terminalCode, 'output-limit');
  assert.equal(record.inputs[1]?.terminalCode, undefined);
  applyRuntimeEvent(record, {
    kind: 'result', outcome: 'succeeded', code: 'output-limit', sessionRef: 'session',
    inputId: 'second', operationRef: 'op-second',
  } satisfies Event, 8, 1000);
  assert.equal(record.inputs[1]?.terminalCode, undefined);
});


test('provider unavailable code survives only the matching failed input', () => {
  const record = {
    sealed: false,
    inputs: [
      { intent: { inputId: 'first' }, operationRef: 'op-first', phase: 'consumed' },
      { intent: { inputId: 'second' }, operationRef: 'op-second', phase: 'consumed' },
    ],
    interactions: [],
  } as unknown as RuntimeSessionRecord;
  applyRuntimeEvent(record, {
    kind: 'result', outcome: 'failed', code: 'unavailable', sessionRef: 'session',
    inputId: 'first', operationRef: 'wrong-operation',
  } satisfies Event, 8, 1000);
  assert.equal(record.inputs[0]?.phase, 'consumed');
  assert.equal(record.inputs[0]?.terminalCode, undefined);
  applyRuntimeEvent(record, {
    kind: 'result', outcome: 'failed', code: 'unavailable', sessionRef: 'session',
    inputId: 'first', operationRef: 'op-first',
  } satisfies Event, 8, 1000);
  assert.equal(record.inputs[0]?.terminalCode, 'unavailable');
  assert.equal(record.inputs[1]?.terminalCode, undefined);
});
