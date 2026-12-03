// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { hostTeamSelectionKey } from '../../../src/features/agent-backend/contracts/teamSelection';
import { BackendOperationsFacade, HostClientError } from '../../../src/features/agent-backend/main';
import { requestHostProjectContext } from '../../../src/features/agent-backend/main/application/requestHostProjectContext';

import type { BackendOwnerRouter } from '../../../src/features/agent-backend/main';

const read = {
  handle: { handleId: 'TEST-original-handle' },
  commandId: 'TEST-project-context-read',
  operation: 'team.project-context.read',
  payload: {},
} as const;

function setup(capabilities: readonly string[]) {
  const wire = vi.fn<() => ReturnType<BackendOwnerRouter['request']>>();
  const ownerCapabilities = vi.fn<() => Promise<readonly string[]>>(() =>
    Promise.resolve(capabilities)
  );
  const router = {
    request: vi.fn<BackendOwnerRouter['request']>((handle, command) =>
      command.method === 'team.project-context.read'
        ? requestHostProjectContext(handle, wire, ownerCapabilities)
        : wire()
    ),
    lookup: vi.fn<BackendOwnerRouter['lookup']>(),
  };
  return { router, wire, ownerCapabilities, facade: new BackendOperationsFacade(router) };
}

describe('project context reads from Hosts released before project contexts', () => {
  it('keeps the original shared history when the Host does not advertise project contexts', async () => {
    const { router, wire, ownerCapabilities, facade } = setup(['team.task', 'team.roster']);
    // The original Host answers an unknown method with a transport-owned rejection.
    wire.mockRejectedValueOnce(new HostClientError('remote-rejected', 'rejected'));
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
    expect(ownerCapabilities).toHaveBeenCalledOnce();
  });

  it('keeps refusals from a Host that owns project contexts', async () => {
    const { router, wire, facade } = setup(['team.task', 'team.project-context']);
    wire.mockRejectedValueOnce(new HostClientError('remote-rejected', 'rejected'));
    expect(await facade.invoke(read)).toEqual({ ok: false, code: 'hold', outcome: 'rejected' });
    expect(router.request).toHaveBeenCalledOnce();
  });

  it('never answers locally for unknown outcomes or unreadable capabilities', async () => {
    const { wire, ownerCapabilities, facade } = setup(['team.task']);
    wire.mockRejectedValueOnce(new HostClientError('request-timeout', 'unknown'));
    expect(await facade.invoke(read)).toEqual({ ok: false, code: 'hold', outcome: 'unknown' });
    expect(ownerCapabilities).not.toHaveBeenCalled();
    wire.mockRejectedValueOnce(new HostClientError('remote-rejected', 'rejected'));
    ownerCapabilities.mockRejectedValueOnce(new Error('owner replaced'));
    expect(await facade.invoke(read)).toEqual({ ok: false, code: 'hold', outcome: 'rejected' });
  });

  it('does not consult capabilities for other refused operations', async () => {
    const { wire, ownerCapabilities, facade } = setup(['team.task']);
    wire.mockRejectedValueOnce(new HostClientError('remote-rejected', 'rejected'));
    expect(
      await facade.invoke({
        ...read,
        operation: 'team.project-context.prepare',
        payload: { projectPath: '/TEST/workspace' },
      })
    ).toEqual({ ok: false, code: 'hold', outcome: 'rejected' });
    expect(ownerCapabilities).not.toHaveBeenCalled();
  });
});
