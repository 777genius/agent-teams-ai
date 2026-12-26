import { describe, expect, it, vi } from 'vitest';

import { hostTeamSelectionKey } from '../../contracts/teamSelection';

import { CapturedHostTeamReads } from './CapturedHostTeamReads';

import type { BackendConnectionSnapshot } from '../../contracts/connections';
import type { CapturedHostReadScope } from './CapturedHostTeamReads';

const binding = {
  handle: { handleId: 'handle-1' },
  ownerResourceRef: 'owner',
  teamResourceRef: 'team',
} as unknown as BackendConnectionSnapshot['bindings'][number];
const snapshot = { state: 'ready', bindings: [binding] } as unknown as BackendConnectionSnapshot;
const selection = hostTeamSelectionKey('handle-1');

function reads(invoke: ReturnType<typeof vi.fn>) {
  const scope = {
    contextId: 'context',
    isCurrent: () => true,
    feature: {
      listBindings: () => snapshot,
      authorizeHandle: () => true,
      facade: { invoke },
    },
  } as unknown as CapturedHostReadScope;
  return new CapturedHostTeamReads(scope, snapshot);
}

describe('CapturedHostTeamReads identity reads', () => {
  it('shares one in-flight read but never keeps a refusal', async () => {
    let release!: (value: unknown) => void;
    const invoke = vi
      .fn()
      .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))
      .mockResolvedValueOnce({ ok: true, value: { kind: 'team_identity', teamName: 'alpha' } });
    const captured = reads(invoke);

    const first = captured.teamIdentity(selection);
    const joined = captured.teamIdentity(selection);
    expect(invoke).toHaveBeenCalledTimes(1);
    release({ ok: false });
    await expect(first).rejects.toThrow('Host team identity unavailable');
    await expect(joined).rejects.toThrow('Host team identity unavailable');

    const retried = await captured.teamIdentity(selection);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(retried.data.teamName).toBe('alpha');
    await captured.teamIdentity(selection);
    expect(invoke).toHaveBeenCalledTimes(2);
  });
});
