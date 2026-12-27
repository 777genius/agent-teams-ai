// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  configuredHostGatewayMembers,
  gatewayModel,
  hostLaunchModel,
} from './HostGatewayModelSelection';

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

const route = 'gateway-sandbox-team-lead-0123456789ab/gpt-5';
describe('effective Host gateway model selection', () => {
  it.each([undefined, '__provider_default__'])(
    'matches Host capture inheritance before recipient funding admission (%s)',
    (model) => {
      const members = configuredHostGatewayMembers(
        { cwd: '/TEST', providerId: 'opencode', model: route, syncModelsWithLead: true },
        [{ name: 'alice', settings: { providerId: 'opencode', model } }]
      );
      expect(members.map((member) => member.model)).toEqual([route, route]);
    }
  );
  it('preserves ordinary synchronization and explicit managed teammate selection', () => {
    const saved = { cwd: '/TEST', providerId: 'opencode' as const, model: 'openai/gpt-5' };
    expect(configuredHostGatewayMembers(saved, [{ name: 'alice', settings: {} }])[1].model).toBe(
      'openai/gpt-5'
    );
    expect(
      configuredHostGatewayMembers(saved, [{ name: 'alice', settings: { model: route } }])[1].model
    ).toBe(route);
    const custom = { ...saved, model: 'gateway-custom-lookalike-0123456789ab/gpt-5' };
    expect(configuredHostGatewayMembers(custom, [{ name: 'alice', settings: {} }])[1].model).toBe(
      custom.model
    );
  });
  it('retains the captured V1 provider for a bare override and honors an explicit provider switch', () => {
    const selected = { provider: 'opencode', model: 'gpt-5', qualifiedModel: route };
    expect(hostLaunchModel(selected, 'gpt-5')).toBe(route);
    expect(hostLaunchModel(selected, 'openai/gpt-5')).toBe('openai/gpt-5');
    expect(hostLaunchModel(selected, 'gateway-other-0123456789ab/model/x')).toBe(
      'gateway-other-0123456789ab/model/x'
    );
    expect(hostLaunchModel(selected)).toBe(route);
  });
});
