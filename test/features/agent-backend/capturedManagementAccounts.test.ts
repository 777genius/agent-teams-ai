import { CapturedManagementAccounts } from '@features/agent-backend/main/composition/CapturedManagementAccounts';
import { expect, it } from 'vitest';

import type { DesktopBackendCompositionContext } from '@features/agent-backend/main/composition/DesktopBackendCompositionContext';

it('keeps ambiguous accounts separate and tokens bound to the original context', async () => {
  const rows = [false, true].map((connected, index) => ({
    runtimeId: 'opencode',
    contextId: 'local',
    projectPath: null,
    profileId: `TEST-${index}`,
    hasSavedConnections: connected,
  }));
  const context = {
    descriptor: { management: rows },
    state: 'ready',
    sealed: false,
    initialize: async () => {},
  } as unknown as DesktopBackendCompositionContext;
  const accounts = new CapturedManagementAccounts(context),
    guard = { isCurrent: () => true };
  expect((await accounts.select('local', null, guard)).row.profileId).toBe('TEST-1');
  rows[0]!.hasSavedConnections = true;
  const choices = await accounts.list('local', null, guard);
  expect(
    choices.map((choice) => ({ ...choice, connectionContextToken: 'TEST-opaque-token' }))
  ).toEqual([
    {
      label: 'OpenCode on this computer',
      connectionContextToken: 'TEST-opaque-token',
      connected: true,
    },
    {
      label: 'OpenCode on this computer',
      connectionContextToken: 'TEST-opaque-token',
      connected: true,
    },
  ]);
  expect(new Set(choices.map((choice) => choice.connectionContextToken)).size).toBe(2);
  expect(await accounts.list('local', null, guard)).toEqual(choices);
  for (const row of rows) expect(JSON.stringify(choices)).not.toContain(row.profileId);
  await expect(accounts.select('local', null, guard)).rejects.toMatchObject({
    code: 'binding-conflict',
  });
  expect(
    (await accounts.select('local', null, guard, choices[0]!.connectionContextToken)).row.profileId
  ).toBe('TEST-0');
  await expect(
    accounts.select('another', null, guard, choices[0]!.connectionContextToken)
  ).rejects.toMatchObject({ code: 'forbidden' });
  Object.assign(context, { descriptor: { management: rows } });
  await expect(
    accounts.select('local', null, guard, choices[0]!.connectionContextToken)
  ).rejects.toMatchObject({ code: 'forbidden' });
});
