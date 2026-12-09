import { HttpAPIClient } from '@renderer/api/httpClient';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('Browser gateway binding reconciliation', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('allows ordinary team saves to reconcile an empty browser binding state', async () => {
    vi.stubGlobal('EventSource', vi.fn(() => ({ onopen: null, onerror: null })));
    const { gatewayProvider } = new HttpAPIClient('http://127.0.0.1:53123');
    await expect(gatewayProvider.listGatewayBindings('team')).resolves.toEqual([]);
    await expect(
      gatewayProvider.reconcileGatewayDraftBindings('team', ['worker'])
    ).resolves.toBeUndefined();
    await expect(
      gatewayProvider.bindGatewayMember({
        teamName: 'team',
        memberName: 'worker',
        profileId: 'profile',
        apiKey: 'test-key',
      })
    ).rejects.toThrow();
    expect(gatewayProvider.nativeGetTok).toBeUndefined();
  });
});
