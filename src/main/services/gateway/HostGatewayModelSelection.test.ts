import { describe, expect, it } from 'vitest';

import { gatewayModel } from './HostGatewayModelSelection';

describe('managed OpenCode provider identity', () => {
  it('holds only the canonical managed provider-id shape', () => {
    expect(gatewayModel('gateway-team-lead-0123456789ab/fixture-model')).toMatchObject({
      sourceId: 'gateway-team-lead-0123456789ab',
      modelId: 'fixture-model',
    });
    expect(gatewayModel('gateway-company/custom-model')).toBeNull();
    expect(gatewayModel('gateway-team-lead-not-a-hash/custom-model')).toBeNull();
    expect(gatewayModel('custom-provider/custom-model')).toBeNull();
  });
});
