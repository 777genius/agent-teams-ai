// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { hostTeamSelectionKey } from '../../../src/features/agent-backend/contracts/teamSelection';
import { BackendOperationsFacade, HostClientError } from '../../../src/features/agent-backend/main';

import type { BackendOwnerRouter } from '../../../src/features/agent-backend/main';

const read = {
  handle: { handleId: 'TEST-original-handle' },
  commandId: 'TEST-project-context-read',
  operation: 'team.project-context.read',
  payload: {},
} as const;

function setup(capabilities: readonly string[]) {
  const router = {
    request: vi.fn<BackendOwnerRouter['request']>(),
    lookup: vi.fn<BackendOwnerRouter['lookup']>(),
    ownerCapabilities: vi.fn<BackendOwnerRouter['ownerCapabilities']>(() =>
      Promise.resolve(capabilities)
    ),
  };
  return { router, facade: new BackendOperationsFacade(router) };
}

describe('project context reads from Hosts released before project contexts', () => {
  it('keeps the original shared history when the Host does not advertise project contexts', async () => {
    const { router, facade } = setup(['team.task', 'team.roster']);
    // The original Host answers an unknown method with a transport-owned rejection.
    router.request.mockRejectedValueOnce(new HostClientError('remote-rejected', 'rejected'));
    expect(await facade.invoke(read)).toEqual({
      ok: true,
      value: {
        kind: 'team-project-context',
        histories: [],
        view: {
          mode: 'shared',
          state: 'ready',
          executionTeamName: hostTeamSelectionKey(read.handle.handleId),
        },
      },
    });
    expect(router.request).toHaveBeenCalledOnce();
    expect(router.ownerCapabilities).toHaveBeenCalledExactlyOnceWith(read.handle);
  });

  it('keeps refusals from a Host that owns project contexts', async () => {
    const { router, facade } = setup(['team.task', 'team.project-context']);
    router.request.mockRejectedValueOnce(new HostClientError('remote-rejected', 'rejected'));
    expect(await facade.invoke(read)).toEqual({ ok: false, code: 'hold', outcome: 'rejected' });
    expect(router.request).toHaveBeenCalledOnce();
  });

  it('never answers locally for unknown outcomes or unreadable capabilities', async () => {
    const { router, facade } = setup(['team.task']);
    router.request.mockRejectedValueOnce(new HostClientError('request-timeout', 'unknown'));
    expect(await facade.invoke(read)).toEqual({ ok: false, code: 'hold', outcome: 'unknown' });
    expect(router.ownerCapabilities).not.toHaveBeenCalled();
    router.request.mockRejectedValueOnce(new HostClientError('remote-rejected', 'rejected'));
    router.ownerCapabilities.mockRejectedValueOnce(new Error('owner replaced'));
    expect(await facade.invoke(read)).toEqual({ ok: false, code: 'hold', outcome: 'rejected' });
  });

  it('does not consult capabilities for other refused operations', async () => {
    const { router, facade } = setup(['team.task']);
    router.request.mockRejectedValueOnce(new HostClientError('remote-rejected', 'rejected'));
    expect(
      await facade.invoke({
        ...read,
        operation: 'team.project-context.prepare',
        payload: { projectPath: '/TEST/workspace' },
      })
    ).toEqual({ ok: false, code: 'hold', outcome: 'rejected' });
    expect(router.ownerCapabilities).not.toHaveBeenCalled();
  });
});
