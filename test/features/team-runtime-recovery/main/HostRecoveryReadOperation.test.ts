import { describe, expect, it } from 'vitest';
import { parseBackendOperation } from '@features/agent-backend/main/adapters/input/validateBackendOperation';
import { projectBackendResult } from '@features/agent-backend/main/adapters/output/projectBackendResult';

describe('Host recovery effect read', () => {
  const request = {
    handle: { handleId: 'TEST-handle' }, commandId: 'TEST-read', operation: 'runtime.read',
    payload: { memberId: 'TEST-member', expectedGeneration: 'TEST-generation', recoveryInputId: 'TEST-input' },
  } as const;
  const state = { memberId: 'TEST-member', generation: 'TEST-generation', phase: 'allocated',
    sealed: false, custody: 'owned', nativeReady: true, attached: true, inputs: [], interactions: [] };

  it('admits an exact read only and projects the three allowed proof outcomes', () => {
    const parsed = parseBackendOperation(request);
    expect(parsed).toEqual(request);
    for (const recoveryEffects of ['none', 'answered', 'unknown']) {
      const source = recoveryEffects === 'unknown' ? {} : { recoverySourceMessageId: 'TEST-message' };
      expect(projectBackendResult(parsed, { ok: true, value: { ...state, recoveryEffects, ...source } }))
        .toMatchObject({ ok: true, value: { recoveryEffects } });
    }
    expect(() => projectBackendResult(parsed, { ok: true, value: { ...state, recoveryEffects: 'none' } })).toThrow();
    expect(() => projectBackendResult(parsed, { ok: true, value: { ...state, recoveryEffects: 'unknown', recoverySourceMessageId: 'TEST-message' } })).toThrow();
    expect(() => projectBackendResult(parsed, { ok: true, value: { ...state, recoveryEffects: 'safe' } })).toThrow();
    expect(() => parseBackendOperation({ ...request, operation: 'runtime.stop' })).toThrow();
    expect(() => parseBackendOperation({ ...request, payload: { ...request.payload, recoveryInputId: 'x'.repeat(257) } })).toThrow();
  });

  it('does not expose a Host proof on an ordinary runtime read', () => {
    const ordinary = parseBackendOperation({ ...request, payload: { memberId: 'TEST-member' } });
    const projected = projectBackendResult(ordinary, { ok: true, value: { ...state, recoveryEffects: 'none' } });
    expect(projected.ok && projected.value !== null && 'recoveryEffects' in projected.value).toBe(false);
  });

  it('admits a generation-bound recovery mutation and checks its returned message ID', () => {
    const recovery = { ...request, commandId: 'TEST-recovery', operation: 'runtime.recovery.send',
      payload: { memberId: 'TEST-member', expectedGeneration: 'TEST-generation', inputId: 'TEST-input',
        sourceMessageId: 'TEST-message', text: 'Continue in smaller steps.' } } as const;
    const parsed = parseBackendOperation(recovery);
    expect(parsed).toEqual(recovery);
    const receipt = { commandId: recovery.commandId, phase: 'completed', command: { operation: 'message.send' },
      result: { messageId: recovery.commandId, deliveryId: 'TEST-delivery' } };
    expect(projectBackendResult(parsed, { ok: true, value: receipt })).toMatchObject({
      ok: true, value: { commandId: recovery.commandId, operation: 'message.send', messageId: recovery.commandId },
    });
    expect(() => projectBackendResult(parsed, { ok: true, value: { ...receipt,
      result: { ...receipt.result, messageId: 'TEST-other' } } })).toThrow();
    expect(() => parseBackendOperation({ ...recovery, payload: { ...recovery.payload, expectedGeneration: '' } })).toThrow();
  });
});
