import { beforeEach, describe, expect, it, vi } from 'vitest';

const { removeMember, processSend } = vi.hoisted(() => ({
  removeMember: vi.fn(),
  processSend: vi.fn(),
}));
vi.mock('@renderer/api', () => ({ api: { teams: { removeMember, processSend } } }));
vi.mock('@renderer/utils/unwrapIpc', () => ({
  unwrapIpc: async (_name: string, call: () => Promise<unknown>) => call(),
}));

import { removeTeamMember } from '@renderer/store/team/removeTeamMember';

const HOST_TEAM = 'host-team:TEST-team';
const store = (isAlive: boolean) => {
  const refreshTeamData = vi.fn(async () => undefined);
  return {
    refreshTeamData,
    get: () =>
      ({
        teamDataCacheByName: { [HOST_TEAM]: { isAlive }, 'TEST-main': { isAlive } },
        refreshTeamData,
      }) as never,
  };
};

describe('removeTeamMember', () => {
  beforeEach(() => {
    removeMember.mockReset().mockResolvedValue(undefined);
    processSend.mockReset().mockResolvedValue(undefined);
  });

  it('tells the lead of a running Host team after the removal', async () => {
    const s = store(true);
    await removeTeamMember(s.get, HOST_TEAM, 'bob');
    expect(processSend).toHaveBeenCalledWith(HOST_TEAM, expect.stringContaining('"bob"'));
    expect(s.refreshTeamData).toHaveBeenCalledWith(HOST_TEAM);
  });

  it('sends nothing for a stopped team or when Main already tells the lead', async () => {
    await removeTeamMember(store(false).get, HOST_TEAM, 'bob');
    await removeTeamMember(store(true).get, 'TEST-main', 'bob');
    expect(processSend).not.toHaveBeenCalled();
  });

  it('keeps the removal when the notice is refused, and sends nothing when removal fails', async () => {
    processSend.mockRejectedValue(new Error('offline'));
    await expect(removeTeamMember(store(true).get, HOST_TEAM, 'bob')).resolves.toBeUndefined();
    removeMember.mockRejectedValue(new Error('refused'));
    processSend.mockClear();
    await expect(removeTeamMember(store(true).get, HOST_TEAM, 'bob')).rejects.toThrow('refused');
    expect(processSend).not.toHaveBeenCalled();
  });
});
