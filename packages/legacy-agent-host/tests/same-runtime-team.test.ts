import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sameRuntimeTeam } from '../dist/composition/sameRuntimeTeam.js';

const owner = {};
const member = (extra: object = {}) => ({ memberId: 'm', name: 'bob', role: 'member', ...extra });
const team = (over: Record<string, unknown> = {}): never =>
  ({
    owner,
    definition: { scope: { teamId: 't' }, members: [member()], grants: [] },
    capture: { revision: 'r' },
    configurationRevision: 'rev-1',
    launchId: 'l',
    operatorPrincipalId: 'p',
    ...over,
  }) as never;

test('a rebuilt Team view is the same Team; Host-moved delivery and launch policy do not matter', () => {
  const base = team();
  const rebuilt = team({
    definition: {
      scope: { teamId: 't' },
      members: [member({ delivery: { generation: 'g2' }, launchPolicy: 'skip' })],
      grants: [],
    },
  });
  assert.equal(sameRuntimeTeam(rebuilt, base, base), true);
});

for (const [name, over] of [
  ['another owner', { owner: {} }],
  [
    'another definition',
    { definition: { scope: { teamId: 'other' }, members: [member()], grants: [] } },
  ],
  [
    'another member',
    { definition: { scope: { teamId: 't' }, members: [member({ name: 'eve' })], grants: [] } },
  ],
  ['another configuration revision', { configurationRevision: 'rev-2' }],
  ['another capture', { capture: { revision: 'x' } }],
  ['another launch', { launchId: 'l2' }],
  ['another operator', { operatorPrincipalId: 'q' }],
] as const)
  test(`a Team view with ${name} is refused`, () => {
    const base = team();
    assert.equal(sameRuntimeTeam(team(over), base, base), false);
  });
