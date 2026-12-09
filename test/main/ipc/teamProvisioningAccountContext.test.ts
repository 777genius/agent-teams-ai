import { describe, expect, it } from 'vitest';

import { parseTeamProvisioningContext } from '../../../src/shared/utils/teamProvisioningContext';

const draft = { teamName: 'TEST', cwd: '/TEST/accounts', providerId: 'opencode', members: [] };
describe('transient Create account envelope', () => {
  it('retains the opaque token outside the product draft', () => {
    const captured = parseTeamProvisioningContext({
      kind: 'create',
      preparationId: 'TEST-preparation',
      draft,
      connectionContextToken: 'TEST-account-token',
    });
    expect(captured).toMatchObject({ connectionContextToken: 'TEST-account-token', draft });
    expect(captured && 'draft' in captured && captured.draft).not.toHaveProperty(
      'connectionContextToken'
    );
  });
  it.each(['', 'TEST\ninvalid', 42, null, 'a'.repeat(8193)])(
    'rejects malformed context token %j',
    (connectionContextToken) => {
      expect(() =>
        parseTeamProvisioningContext({
          kind: 'create',
          preparationId: 'TEST-preparation',
          draft,
          connectionContextToken,
        })
      ).toThrow('Invalid provisioning context');
    }
  );
  it('does not add an account selector to an existing team envelope', () => {
    expect(() =>
      parseTeamProvisioningContext({
        kind: 'team',
        teamName: 'TEST-existing',
        connectionContextToken: 'TEST-account-token',
      })
    ).toThrow('Invalid provisioning context');
  });
});
