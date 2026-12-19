import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  listGatewayBindings,
  reconcileGatewayDraftBindings,
  unbindGatewayMember,
} from '../../adapters/gatewayProviderApi';
import {
  discardRetainedGatewayBindingDraft,
  useGatewayMemberBindings,
} from '../useGatewayMemberBindings';

import type { GatewayMemberBindingDto } from '../../../contracts';

vi.mock('../../adapters/gatewayProviderApi', () => ({
  listGatewayBindings: vi.fn(),
  unbindGatewayMember: vi.fn(),
  reconcileGatewayDraftBindings: vi.fn(async () => undefined),
}));

const list = vi.mocked(listGatewayBindings);
const reconcile = vi.mocked(reconcileGatewayDraftBindings);
const unbind = vi.mocked(unbindGatewayMember);
type Mode = 'roster' | 'addition';
const modes: Mode[] = ['roster', 'addition'];
const memberNames = ['existing', 'new'];
const receipt = (memberName: string): GatewayMemberBindingDto => ({
  teamName: 'lifecycle-test-team',
  memberName,
  profileId: 'test-profile',
  profileDisplayName: 'Test gateway',
  gatewayUsageRef: `test-usage-${memberName}`,
  boundAt: '2026-11-07T00:00:00.000Z',
  credentialStatus: 'ready',
});
const existing = receipt('existing');
const allocated = receipt('new');
const expectedRemoval = {
  teamName: allocated.teamName,
  memberName: allocated.memberName,
  discardDraft: true,
  expectedBinding: {
    gatewayUsageRef: allocated.gatewayUsageRef,
    boundAt: allocated.boundAt,
  },
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

let root: Root | null;
let host: HTMLDivElement;
let latest: ReturnType<typeof useGatewayMemberBindings>;

function Harness({
  mode,
  retainedOwnerKey,
  teamName = allocated.teamName,
  names = memberNames,
}: {
  mode: Mode;
  retainedOwnerKey?: string;
  teamName?: string;
  names?: readonly string[];
}) {
  latest = useGatewayMemberBindings(teamName, { memberNames: names, mode, retainedOwnerKey });
  return null;
}

async function mount(mode: Mode, retainedOwnerKey?: string, teamName?: string) {
  await act(async () => {
    root!.render(
      <StrictMode>
        <Harness mode={mode} retainedOwnerKey={retainedOwnerKey} teamName={teamName} />
      </StrictMode>
    );
  });
  if (!teamName) {
    // When given no restored name yet the retained session must stay untouched.
    return;
  }
  expect(latest.pending).toBe(false);
  expect(latest.boundMemberNames.has('existing')).toBe(true);
}

async function close() {
  const current = root;
  root = null;
  await act(async () => current?.unmount());
}

async function allocate() {
  await act(async () => {
    await latest.runBinding!(async () => allocated);
  });
}

// These tests characterize the existing dialog-owned default. A creation-page
// retention option must not weaken cancellation for launch or add-member dialogs.
describe.each(modes)('gateway dialog lifecycle (%s)', (mode) => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    list.mockReset().mockResolvedValue([existing]);
    reconcile.mockReset().mockImplementation(async (teamName) => {
      if (!teamName.trim()) throw new Error('Team name is required.');
    });
    unbind.mockReset().mockResolvedValue(undefined);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await close();
    host.remove();
    vi.unstubAllGlobals();
  });

  it('removes only the exact newly allocated receipt when the dialog closes', async () => {
    await mount(mode);
    await allocate();
    expect(unbind).not.toHaveBeenCalled();

    await close();

    expect(unbind).toHaveBeenCalledExactlyOnceWith(expectedRemoval);
  });

  it('keeps an unrelated participant ready when another participant cleanup repeatedly fails', async () => {
    await mount(mode);
    await allocate();
    unbind.mockRejectedValue(new Error('fixture cleanup unavailable'));
    await act(async () => {
      await expect(latest.discardBinding!(allocated)).rejects.toThrow();
    });
    list.mockResolvedValue([existing, allocated]);

    await act(async () => {
      await latest.refresh();
    });

    expect(latest.pending).toBe(true);
    expect(latest.isMemberReady!('existing')).toBe(true);
    expect(latest.isMemberReady!('new')).toBe(false);
    expect(console.warn).toHaveBeenCalledTimes(2);
    vi.mocked(console.warn).mockClear();
    unbind.mockResolvedValue(undefined);
    await act(async () => latest.discardBinding!(allocated));
  });

  it('uses an empty confirmation to hold draft cleanup without committing a lead selection', async () => {
    await mount(mode);
    await act(async () => latest.run(async () => undefined, []));
    expect(reconcile).not.toHaveBeenCalled();
  });

  it('can defer team-lead reconciliation until launch persistence is confirmed', async () => {
    await mount('roster');
    reconcile.mockClear();

    await act(async () => {
      await latest.run(async () => undefined, memberNames, { includeTeamLead: false });
    });

    expect(reconcile).toHaveBeenCalledExactlyOnceWith(allocated.teamName, memberNames);

    reconcile.mockClear();
    await act(async () => latest.markSaved(memberNames));

    expect(reconcile).toHaveBeenCalledExactlyOnceWith(allocated.teamName, [
      ...memberNames,
      'team-lead',
    ]);
  });

  it.each([true, false])(
    'retains cleanup ownership during explicit acknowledgement after unmount (accepted=%s)',
    async (accepted) => {
      await mount(mode);
      await allocate();
      const gate = deferred<void>();
      const owner = latest;
      let submission!: Promise<void>;
      await act(async () => {
        submission = owner.run(
          async () => {
            await gate.promise;
            await owner.markSaved(memberNames, { teamName: allocated.teamName });
          },
          [],
          { acknowledgeSaved: false }
        );
      });
      const result = submission.then(
        () => 'accepted',
        () => 'rejected'
      );
      await close();
      expect(unbind).not.toHaveBeenCalled();
      list.mockResolvedValue([existing, allocated]);
      if (!accepted) reconcile.mockRejectedValueOnce(new Error('funding read failed'));
      await act(async () => {
        gate.resolve();
        expect(await result).toBe(accepted ? 'accepted' : 'rejected');
      });
      expect(reconcile).toHaveBeenCalledExactlyOnceWith(
        allocated.teamName,
        mode === 'roster' ? [...memberNames, 'team-lead'] : memberNames
      );
      if (accepted) expect(unbind).not.toHaveBeenCalled();
      else expect(unbind).toHaveBeenCalledExactlyOnceWith(expectedRemoval);
    }
  );

  it('does not remove a pre-existing binding when the dialog closes', async () => {
    await mount(mode);

    await close();

    expect(unbind).not.toHaveBeenCalled();
  });

  it('keeps an allocated binding after the submission is accepted', async () => {
    await mount(mode);
    await allocate();
    await act(async () => {
      await latest.run(async () => undefined);
    });

    await close();

    expect(unbind).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'waits for pending acceptance after unmount (accepted=%s)',
    async (accepted) => {
      await mount(mode);
      await allocate();
      const gate = deferred<string>();
      let submission!: Promise<string>;
      await act(async () => {
        submission = latest.run(() => gate.promise);
      });
      // Attach both handlers before rejecting so this never leaks an unhandled rejection.
      const result = submission.then(
        () => 'accepted',
        () => 'rejected'
      );

      await close();
      expect(unbind).not.toHaveBeenCalled();
      await act(async () => {
        if (accepted) gate.resolve('accepted');
        else gate.reject(new Error('submission rejected'));
        expect(await result).toBe(accepted ? 'accepted' : 'rejected');
      });

      if (accepted) expect(unbind).not.toHaveBeenCalled();
      else expect(unbind).toHaveBeenCalledExactlyOnceWith(expectedRemoval);
    }
  );

  it('cleans a binding whose response arrives after the dialog unmounts', async () => {
    await mount(mode);
    const gate = deferred<GatewayMemberBindingDto>();
    let pending!: Promise<GatewayMemberBindingDto>;
    await act(async () => {
      pending = latest.runBinding!(() => gate.promise);
    });

    await close();
    expect(unbind).not.toHaveBeenCalled();
    await act(async () => {
      gate.resolve(allocated);
      await pending;
    });

    expect(unbind).toHaveBeenCalledExactlyOnceWith(expectedRemoval);
  });

  it('ignores a captured old-team refresh without invalidating the new lookup', async () => {
    await mount(mode);
    const oldRefresh = latest.refresh;
    const nextBinding = { ...existing, teamName: 'next-team' };
    const nextLookup = deferred<GatewayMemberBindingDto[]>();
    list.mockImplementation((name) =>
      name === nextBinding.teamName ? nextLookup.promise : Promise.resolve([existing])
    );
    await act(async () => {
      root!.render(
        <StrictMode>
          <Harness mode={mode} teamName={nextBinding.teamName} />
        </StrictMode>
      );
    });
    expect(latest.pending).toBe(true);
    const calls = list.mock.calls.length;
    await act(async () => {
      await oldRefresh();
      nextLookup.resolve([nextBinding]);
    });
    expect(list).toHaveBeenCalledTimes(calls);
    expect(latest.pending).toBe(false);
    expect(latest.bindings).toEqual([nextBinding]);
  });

  it('does not start a lookup through a captured refresh after unmount', async () => {
    await mount(mode);
    const oldRefresh = latest.refresh;
    await close();
    const calls = list.mock.calls.length;
    await oldRefresh();
    expect(list).toHaveBeenCalledTimes(calls);
  });

  it('keeps a saved member binding when the subsequent launch fails', async () => {
    await mount(mode);
    await allocate();
    await act(async () => {
      await expect(
        latest.run(async () => {
          latest.markSaved(memberNames);
          throw new Error('launch failed after saving members');
        }, [])
      ).rejects.toThrow('launch failed after saving members');
    });

    await close();

    expect(unbind).not.toHaveBeenCalled();
  });

  it('does not publish or return a list captured before exact receipt cleanup', async () => {
    await mount(mode);
    await allocate();
    const started = deferred<void>();
    const stale = deferred<GatewayMemberBindingDto[]>();
    list.mockImplementationOnce(() => {
      started.resolve();
      return stale.promise;
    });
    await act(async () => {
      const refreshing = latest.refresh();
      await started.promise;
      await latest.discardBinding!(allocated);
      // React has not committed the cleanup-triggered refresh effect yet.
      stale.resolve([existing, allocated]);
      expect(await refreshing).toBeUndefined();
    });
    expect(unbind).toHaveBeenCalledExactlyOnceWith(expectedRemoval);
    expect(latest.bindings).toEqual([existing]);
    expect(latest.pending).toBe(false);
  });

  it('rejects stale re-added funding before save until removal and binding refresh finish', async () => {
    let currentBindings = [existing];
    list.mockImplementation(async () => currentBindings);
    await mount(mode);
    await allocate();
    currentBindings = [existing, allocated];
    await act(() => latest.refresh());
    const cleanup = deferred<void>();
    unbind.mockImplementationOnce(async () => {
      await cleanup.promise;
      currentBindings = [existing];
    });
    await act(async () =>
      root!.render(
        <StrictMode>
          <Harness mode={mode} names={['existing']} />
        </StrictMode>
      )
    );
    await vi.waitFor(() => expect(unbind).toHaveBeenCalledExactlyOnceWith(expectedRemoval));
    await act(async () =>
      root!.render(
        <StrictMode>
          <Harness mode={mode} names={memberNames} />
        </StrictMode>
      )
    );
    const freshBindings = deferred<GatewayMemberBindingDto[]>();
    list.mockImplementationOnce(() => freshBindings.promise);
    const save = vi.fn(async () => undefined);
    try {
      await act(async () => {
        await expect(latest.run(save)).rejects.toThrow(/cleanup|funding/i);
      });
      expect(save).not.toHaveBeenCalled();
      expect(latest.pending).toBe(true);
    } finally {
      await act(async () => cleanup.resolve());
    }
    expect(latest.pending).toBe(true);
    expect(latest.boundMemberNames.has('new')).toBe(true);
    expect(latest.isMemberReady!('new')).toBe(false);
    expect(latest.isMemberReady!('existing')).toBe(true);
    await act(async () => freshBindings.resolve([existing]));
    expect(latest.pending).toBe(false);
    expect(latest.boundMemberNames.has('new')).toBe(false);
    expect(latest.isMemberReady!('new')).toBe(true);
    await act(() => latest.run(save));
    expect(save).toHaveBeenCalledOnce();
  });
});

describe('current team identity for saved binding reconciliation', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    list.mockReset().mockResolvedValue([existing]);
    reconcile.mockReset().mockImplementation(async (teamName) => {
      if (!teamName.trim()) throw new Error('Team name is required.');
    });
    unbind.mockReset().mockResolvedValue(undefined);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await close();
    host.remove();
    vi.unstubAllGlobals();
  });

  it('skips Main reconciliation for a project-copy dialog without a logical team owner', async () => {
    await act(async () => {
      root!.render(
        <StrictMode>
          <Harness mode="addition" teamName="" />
        </StrictMode>
      );
    });
    await act(async () => latest.markSaved(['carol']));
    expect(reconcile).not.toHaveBeenCalled();
  });

  it('keeps a named save acknowledgement on its submitting team after another team opens', async () => {
    await act(async () => root!.render(<Harness mode="roster" teamName="team-a" />));
    const savedCallback = latest.markSaved;
    await act(async () => root!.render(<Harness mode="addition" teamName="team-b" />));
    reconcile.mockClear();
    list.mockClear();
    await act(async () => savedCallback(['alice']));
    expect(reconcile).toHaveBeenCalledExactlyOnceWith('team-a', ['alice', 'team-lead']);
    expect(list).toHaveBeenCalledExactlyOnceWith('team-a');
    expect(latest.teamName).toBe('team-b');
  });

  it('uses the hydrated team name when a save callback was captured before the dialog opened', async () => {
    await act(async () => {
      root!.render(
        <StrictMode>
          <Harness mode="roster" teamName="" />
        </StrictMode>
      );
    });
    const savedCallback = latest.markSaved;

    await act(async () => {
      root!.render(
        <StrictMode>
          <Harness mode="roster" teamName={allocated.teamName} />
        </StrictMode>
      );
    });
    await act(async () => {
      await savedCallback(memberNames);
    });

    expect(reconcile).toHaveBeenCalledExactlyOnceWith(allocated.teamName, [
      ...memberNames,
      'team-lead',
    ]);
    expect(list).toHaveBeenCalledWith(allocated.teamName);
  });

  it('reconciles a saved Host owner without changing the authored draft receipt identity', async () => {
    await mount('roster');
    const savedSelection = 'host:accepted-owner';
    const route = 'gateway-test-ordinary/gpt-5.1';
    const managed: GatewayMemberBindingDto = {
      ...allocated,
      managed: {
        kind: 'gettok',
        accountId: 'account',
        grantId: 'grant',
        bindingId: 'binding',
        keyId: 'key',
        revision: 1,
        runtimeId: 'opencode',
        modelId: 'gpt-5.1',
      },
      managedModelRoute: route,
      managedDraftChange: 'replacement',
    };
    await act(async () => {
      await latest.runBinding!(async () => managed);
      latest.markDetached!(managed);
    });
    // A saved Host read returns the owner-qualified selection in the DTO.
    // The detached member has disappeared; the other member remains saved.
    const retained: GatewayMemberBindingDto = {
      ...existing,
      teamName: savedSelection,
      managed: { ...managed.managed!, bindingId: 'retained', keyId: 'retained-key' },
      managedModelRoute: 'gateway-test-retained/gpt-5.1',
      managedSaved: true,
    };
    list.mockClear();
    list.mockResolvedValue([retained]);
    await act(async () =>
      latest.markSaved(memberNames, { teamName: allocated.teamName, savedSelection })
    );
    expect(reconcile).toHaveBeenCalledExactlyOnceWith(savedSelection, [
      ...memberNames,
      'team-lead',
    ]);
    expect(list).toHaveBeenCalledExactlyOnceWith(savedSelection);
    expect(latest.isManagedModelRoute!(retained.managedModelRoute!)).toBe(true);
    expect(latest.isManagedModelRoute!(route)).toBe(false);
    await close();
    expect(unbind).not.toHaveBeenCalled();
  });

  it('finishes an accepted creation for its original team after the editor identity changes', async () => {
    await act(async () => root!.render(<Harness mode="roster" teamName="created-team" />));
    const savedCallback = latest.markSaved;
    await act(async () => root!.render(<Harness mode="roster" teamName="new-draft" />));
    list.mockClear();
    await act(async () => savedCallback(['alice'], { teamName: 'created-team' }));
    expect(reconcile).toHaveBeenCalledExactlyOnceWith('created-team', ['alice', 'team-lead']);
    expect(list).toHaveBeenCalledExactlyOnceWith('created-team');
  });
});

describe('retained creation ownership across in-tab navigation', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    list.mockReset().mockResolvedValue([existing]);
    unbind.mockReset().mockResolvedValue(undefined);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await close();
    host.remove();
    vi.unstubAllGlobals();
  });

  it('keeps an uncommitted receipt after Back and through a hydration-only render', async () => {
    const owner = 'create-team-back-retention';
    await mount('roster', owner);
    await allocate();
    await close();
    expect(unbind).not.toHaveBeenCalled();

    // A newly mounted form has not loaded its saved name yet. This must not
    // clear the retained owner before IndexedDB hydration finishes.
    root = createRoot(host);
    await mount('roster', owner, '');
    await close();
    expect(unbind).not.toHaveBeenCalled();

    list.mockResolvedValue([existing, allocated]);
    root = createRoot(host);
    await mount('roster', owner);
    expect(latest.boundMemberNames.has('new')).toBe(true);
    await act(async () => latest.discardRetained());
    expect(unbind).toHaveBeenCalledExactlyOnceWith(expectedRemoval);
  });

  it('discards exact owned receipts when an unfinished create is replaced', async () => {
    const owner = 'create-team-replaced-retention';
    await mount('roster', owner);
    await allocate();
    await close();
    expect(unbind).not.toHaveBeenCalled();

    await act(async () => discardRetainedGatewayBindingDraft(owner));

    expect(unbind).toHaveBeenCalledExactlyOnceWith(expectedRemoval);
  });

  it('releases a confirmed binding so a new create does not own it', async () => {
    const owner = 'create-team-accepted-release';
    await mount('roster', owner);
    await allocate();
    await act(async () => {
      await latest.run(async () => undefined);
      latest.releaseRetained();
    });
    await close();
    expect(unbind).not.toHaveBeenCalled();

    list.mockResolvedValue([existing, allocated]);
    root = createRoot(host);
    await mount('roster', owner);
    await act(async () => latest.discardRetained());
    expect(unbind).not.toHaveBeenCalled();
  });

  it('reports and retries retained cleanup through the current hook after remount', async () => {
    const owner = 'create-team-remounted-cleanup';
    await mount('roster', owner);
    await allocate();
    await close();
    list.mockResolvedValue([existing, allocated]);
    root = createRoot(host);
    await mount('roster', owner);
    unbind.mockRejectedValueOnce(new Error('Remounted cleanup unavailable'));
    await act(async () => {
      await expect(latest.discardBinding!(allocated)).rejects.toThrow('still requires cleanup');
    });
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(
      '[GatewayBindingDraft]',
      'Could not discard a draft gateway binding: Error: Remounted cleanup unavailable'
    );
    vi.mocked(console.warn).mockClear();
    expect(latest.error).toBe('Remounted cleanup unavailable');
    const retry = deferred<void>();
    unbind.mockImplementationOnce(() => retry.promise);
    list.mockResolvedValue([existing]);
    let refreshing!: ReturnType<typeof latest.refresh>;
    act(() => {
      refreshing = latest.refresh();
    });
    expect(latest.pending).toBe(true);
    expect(latest.error).not.toBeNull();
    await act(async () => {
      retry.resolve();
      await refreshing;
    });
    expect(unbind).toHaveBeenCalledTimes(2);
    expect(latest.pending).toBe(false);
    expect(latest.error).toBeNull();
    expect(latest.boundMemberNames.has('new')).toBe(false);
    await act(async () => latest.releaseRetained());
  });
});
