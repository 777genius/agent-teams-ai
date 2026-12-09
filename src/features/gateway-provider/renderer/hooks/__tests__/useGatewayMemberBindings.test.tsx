import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  listGatewayBindings,
  reconcileGatewayDraftBindings,
} from '../../adapters/gatewayProviderApi';
import { useGatewayMemberBindings } from '../useGatewayMemberBindings';

vi.mock('../../adapters/gatewayProviderApi', () => ({
  listGatewayBindings: vi.fn(),
  unbindGatewayMember: vi.fn(),
  reconcileGatewayDraftBindings: vi.fn(async () => undefined),
}));
const list = vi.mocked(listGatewayBindings);
const binding = (memberName: string) =>
  ({ memberName }) as Awaited<ReturnType<typeof listGatewayBindings>>[number];
let root: Root;
let container: HTMLDivElement;
let latest: ReturnType<typeof useGatewayMemberBindings>;
const Harness = ({ team }: { team: string }) => {
  latest = useGatewayMemberBindings(team);
  return null;
};
const RosterHarness = ({ team }: { team: string }) => {
  latest = useGatewayMemberBindings(team, { memberNames: ['worker'], mode: 'roster' });
  return null;
};
async function render(team: string) {
  await act(async () => {
    root.render(<Harness team={team} />);
  });
}
describe('useGatewayMemberBindings', () => {
  beforeEach(() => {
    list.mockReset();
    vi.mocked(reconcileGatewayDraftBindings).mockClear();
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    container = document.createElement('div');
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('waits for bindings before normalization, then refreshes after unbind', async () => {
    let resolve!: (value: Awaited<ReturnType<typeof listGatewayBindings>>) => void;
    list.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    await render('team-a');
    expect(latest.pending).toBe(true);
    await act(async () => resolve([binding('builder')]));
    expect(latest.boundMemberNames.has('builder')).toBe(true);
    expect(latest.pending).toBe(false);
    list.mockResolvedValue([]);
    await act(() => latest.refresh());
    expect(latest.boundMemberNames.size).toBe(0);
  });

  it('ignores a late response from the previous team', async () => {
    let resolveOld!: (value: Awaited<ReturnType<typeof listGatewayBindings>>) => void;
    list.mockImplementation((team) =>
      team === 'old'
        ? new Promise((resolve) => {
            resolveOld = resolve;
          })
        : Promise.resolve([binding('new-member')])
    );
    await render('old');
    await render('new');
    expect(latest.boundMemberNames.has('new-member')).toBe(true);
    await act(async () => resolveOld([binding('old-member')]));
    expect(latest.boundMemberNames.has('new-member')).toBe(true);
    expect(latest.boundMemberNames.has('old-member')).toBe(false);
  });

  it('requires fresh binding facts after leaving and re-entering the same team', async () => {
    list.mockResolvedValueOnce([binding('old-member')]);
    await render('team-a');
    expect(latest.pending).toBe(false);
    expect(latest.boundMemberNames.has('old-member')).toBe(true);

    let finishOther!: (value: Awaited<ReturnType<typeof listGatewayBindings>>) => void;
    let finishCurrent!: (value: Awaited<ReturnType<typeof listGatewayBindings>>) => void;
    list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOther = resolve;
        })
    );
    list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishCurrent = resolve;
        })
    );
    await render('team-b');
    expect(latest.pending).toBe(true);
    await render('team-a');
    expect(latest.pending).toBe(true);
    expect(latest.boundMemberNames.size).toBe(0);
    expect(latest.bindings).toEqual([]);

    await act(async () => finishOther([binding('other-member')]));
    expect(latest.pending).toBe(true);
    await act(async () => finishCurrent([binding('new-member')]));
    expect(latest.pending).toBe(false);
    expect(latest.boundMemberNames.has('new-member')).toBe(true);
    expect(latest.boundMemberNames.has('old-member')).toBe(false);
  });

  it('can reconcile saved teammates without prematurely reconciling the lead selection', async () => {
    list.mockResolvedValue([]);
    await act(async () => {
      root.render(<RosterHarness team="team-a" />);
    });
    await act(async () => {
      await latest.markSaved(['worker'], { includeTeamLead: false });
    });
    expect(reconcileGatewayDraftBindings).toHaveBeenLastCalledWith('team-a', ['worker']);
  });

  it('preserves models when binding lookup fails', async () => {
    list.mockRejectedValue(new Error('Binding lookup failed'));
    await render('team-a');
    expect(latest.error).toBe('Binding lookup failed');
    expect(latest.pending).toBe(true);
    expect(latest.refreshing).toBe(false);

    let finish!: (value: Awaited<ReturnType<typeof listGatewayBindings>>) => void;
    list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    let retry!: ReturnType<typeof latest.refresh>;
    await act(async () => {
      retry = latest.refresh();
    });
    expect(latest.refreshing).toBe(true);
    expect(latest.pending).toBe(true);
    await act(async () => {
      finish([binding('builder')]);
      await retry;
    });
    expect(latest.refreshing).toBe(false);
    expect(latest.pending).toBe(false);
    expect(latest.error).toBeNull();
    expect(latest.boundMemberNames.has('builder')).toBe(true);
  });
  it('keeps forms pending until all binding UI operations, including model refresh, have finished', async () => {
    list.mockResolvedValue([]);
    await render('team-a');
    await act(async () => {
      latest.onBindingPendingChange!(true);
      latest.onBindingPendingChange!(true);
    });
    expect(latest.pending).toBe(true);
    await act(async () => latest.onBindingPendingChange!(false));
    expect(latest.pending).toBe(true);
    await act(async () => latest.onBindingPendingChange!(false));
    expect(latest.pending).toBe(false);
  });
});
