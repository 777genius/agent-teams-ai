import { describe, expect, it } from 'vitest';

import {
  buildEffectiveTeamMemberSpec,
  getInheritableGatewayModel,
} from '../TeamProvisioningMemberSpecs';

describe('TeamProvisioningMemberSpecs', () => {
  it('strips only credential-bearing managed gateway routes from inherited models', () => {
    expect(getInheritableGatewayModel('gateway-openai-compatible-0123456789ab/gpt-5')).toBe(
      'gpt-5'
    );
    expect(getInheritableGatewayModel('gateway-my-provider/gpt-5')).toBe(
      'gateway-my-provider/gpt-5'
    );
  });

  it('matches an explicit anthropic member to the implicit anthropic lead provider', () => {
    expect(
      buildEffectiveTeamMemberSpec(
        { name: 'member', providerId: 'anthropic' },
        { model: 'sonnet', syncModelsWithLead: true }
      ).model
    ).toBe('sonnet');
  });

  it('keeps legacy lead-model inheritance when the sync preference is absent', () => {
    expect(
      buildEffectiveTeamMemberSpec(
        { name: 'builder' },
        { providerId: 'codex', model: 'gpt-5.6-sol', effort: 'high' }
      )
    ).toEqual({
      name: 'builder',
      providerId: 'codex',
      model: 'gpt-5.6-sol',
      effort: 'high',
    });
  });

  it('uses the teammate provider default when lead-model sync is disabled', () => {
    expect(
      buildEffectiveTeamMemberSpec(
        { name: 'builder' },
        {
          providerId: 'codex',
          model: 'gpt-5.6-sol',
          effort: 'high',
          syncModelsWithLead: false,
        }
      )
    ).toEqual({
      name: 'builder',
      providerId: 'codex',
      model: undefined,
      effort: undefined,
    });
  });

  it('preserves an explicit teammate model when lead-model sync is disabled', () => {
    expect(
      buildEffectiveTeamMemberSpec(
        { name: 'builder', model: 'gpt-5.5', effort: 'medium' },
        {
          providerId: 'codex',
          model: 'gpt-5.6-sol',
          effort: 'high',
          syncModelsWithLead: false,
        }
      )
    ).toEqual({
      name: 'builder',
      providerId: 'codex',
      model: 'gpt-5.5',
      effort: 'medium',
    });
  });
});
