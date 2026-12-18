import { CapturedCreationAccounts } from '@features/agent-backend/main/composition/CapturedCreationAccounts';
import { expect, it, vi } from 'vitest';

import type { CapturedTeamCreationPort } from '@features/agent-backend/main/application/createdHostTeam';
import type { TeamCreateRequest } from '@shared/types/team';

it('does not reuse a transient preparation guard when submitting the bound profile', async () => {
  let current = true;
  const guard = { isCurrent: () => current };
  const resolve = vi.fn(async () => 'TEST-profile');
  const target = {
    prepare: vi.fn(async () => ({})),
    submit: vi.fn(async () => ({})),
  } as unknown as CapturedTeamCreationPort;
  const accounts = new CapturedCreationAccounts(resolve);
  const wrapped = accounts.wrap('local', target);
  const draft = {
    providerId: 'opencode',
    cwd: '/TEST/project',
    members: [],
  } as unknown as TeamCreateRequest;

  await accounts.bind('local', 'TEST-preparation', draft, guard);
  current = false;

  const input = {
    preparationId: 'TEST-preparation',
  } as Parameters<CapturedTeamCreationPort['submit']>[1];
  await wrapped.submit('TEST-command', input);

  expect(target.submit).toHaveBeenCalledWith(
    'TEST-command',
    expect.objectContaining({ managementProfileId: 'TEST-profile' })
  );
});

it('polls the waiting status of the bound OpenCode account profile, never the default one', async () => {
  const target = {
    prepare: vi.fn(async () => ({})),
    status: vi.fn(async () => true),
    submit: vi.fn(async () => ({})),
  } as unknown as CapturedTeamCreationPort;
  const accounts = new CapturedCreationAccounts(vi.fn(async () => 'TEST-profile'));
  const wrapped = accounts.wrap('local', target);
  const draft = {
    providerId: 'opencode',
    cwd: '/TEST/project',
    members: [],
  } as unknown as TeamCreateRequest;
  await accounts.bind('local', 'TEST-preparation', draft, { isCurrent: () => true });

  const input = {
    preparationId: 'TEST-preparation',
  } as Parameters<CapturedTeamCreationPort['status']>[1];
  await expect(wrapped.status('TEST-probe', input)).resolves.toBe(true);

  expect(target.status).toHaveBeenCalledWith(
    'TEST-probe',
    expect.objectContaining({ managementProfileId: 'TEST-profile' })
  );
});
