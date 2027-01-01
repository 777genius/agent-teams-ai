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
    expect(projected.ok && 'recoveryEffects' in projected.value).toBe(false);
  });
});
