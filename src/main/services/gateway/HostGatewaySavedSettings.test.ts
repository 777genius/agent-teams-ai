import { describe, expect, it, vi } from 'vitest';

import { hostTeamHasSavedGatewaySettings } from './HostGatewayTeamOwnership';

import type { HostTeamOperation } from '@features/agent-backend/main';

const operation = (handleId?: string) =>
  ({
    method: 'runtime.open',
    contextId: 'local',
    ownerResourceRef: 'owner-1',
    ...(handleId ? { handle: { handleId } } : {}),
  }) as unknown as HostTeamOperation;

const reads = (saved: boolean, overrides: Record<string, unknown> = {}) => {
  const hasSavedSettings = vi.fn(async () => saved);
  return {
    hasSavedSettings,
    capture: async () =>
      ({
        contextId: 'local',
        connection: () => ({ ownerResourceRef: 'owner-1', handle: { handleId: 'exec' } }),
        logicalConnection: () => ({ handle: { handleId: 'logical' } }),
        hasSavedSettings,
        ...overrides,
      }) as never,
  };
};

describe('hostTeamHasSavedGatewaySettings', () => {
  it('reads the logical Team and reports a Host profile Team without saved settings', async () => {
    const r = reads(false);
    await expect(hostTeamHasSavedGatewaySettings(operation('exec'), r.capture)).resolves.toBe(
      false
    );
    expect(r.hasSavedSettings).toHaveBeenCalledWith('host-team:logical');
  });

  it('keeps the Gateway path for saved Teams, creation and unavailable owners', async () => {
    await expect(
      hostTeamHasSavedGatewaySettings(operation('exec'), reads(true).capture)
    ).resolves.toBe(true);
    const creation = reads(false);
    await expect(hostTeamHasSavedGatewaySettings(operation(), creation.capture)).resolves.toBe(
      true
    );
    expect(creation.hasSavedSettings).not.toHaveBeenCalled();
    await expect(
      hostTeamHasSavedGatewaySettings(operation('exec'), async () => undefined)
    ).resolves.toBe(true);
    const otherContext = reads(false, { contextId: 'other' });
    await expect(
      hostTeamHasSavedGatewaySettings(operation('exec'), otherContext.capture)
    ).resolves.toBe(true);
    const otherOwner = reads(false, {
      connection: () => ({ ownerResourceRef: 'owner-2', handle: { handleId: 'exec' } }),
    });
    await expect(
      hostTeamHasSavedGatewaySettings(operation('exec'), otherOwner.capture)
    ).resolves.toBe(true);
    expect(otherOwner.hasSavedSettings).not.toHaveBeenCalled();
  });
});
