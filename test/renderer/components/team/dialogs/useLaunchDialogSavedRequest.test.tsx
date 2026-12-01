import React, { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { useLaunchDialogSavedRequest } from '@renderer/components/team/dialogs/useLaunchDialogSavedRequest';
import { invalidateContextScopedRequestEpoch } from '@renderer/store/utils/contextScopedRequestEpoch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getSavedRequest, context } = vi.hoisted(() => ({
  getSavedRequest: vi.fn(async (teamName: string) => ({
    teamName,
    savedSettingsFingerprint: 'a'.repeat(64),
    skipPermissions: true,
  })),
  context: { activeContextId: 'local', isContextSwitching: false },
}));

vi.mock('@renderer/api', () => ({ api: { teams: { getSavedRequest } } }));
vi.mock('@renderer/store', () => ({
  useStore: (select: (state: unknown) => unknown) => select(context),
}));
vi.mock('@features/agent-backend/renderer', () => ({
  useRetainedLegacyLaunch: () => null,
}));
// The saved-request validator has its own tests; these exercise the hook's read lifetime.
vi.mock('@renderer/components/team/dialogs/launchDialogPrefill', () => ({
  isHostSavedRequest: (value: { savedSettingsFingerprint?: string } | null) =>
    value?.savedSettingsFingerprint === 'a'.repeat(64),
}));

let dispose: (() => void) | undefined;
const teamA = 'host-team:TEST-A';
const teamB = 'host-team:TEST-B';
const permissionTeam = 'TEST-project-permissions';

function mount(strict = false) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let output!: ReturnType<typeof useLaunchDialogSavedRequest>;
  function View({ team, open }: { team: string; open: boolean }) {
    output = useLaunchDialogSavedRequest(open, true, team, permissionTeam);
    return null;
  }
  const unmount = () => {
    act(() => root.unmount());
    host.remove();
    dispose = undefined;
  };
  dispose = unmount;
  return {
    output: () => output,
    render(team: string, open = true) {
      act(() => {
        const child = <View team={team} open={open} />;
        root.render(strict ? <StrictMode>{child}</StrictMode> : child);
      });
    },
    unmount,
  };
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  getSavedRequest.mockClear();
  context.activeContextId = 'local';
  context.isContextSwitching = false;
  invalidateContextScopedRequestEpoch();
});

afterEach(() => {
  dispose?.();
  vi.unstubAllGlobals();
});

describe('original Launch saved source read admission', () => {
  it('does not dispatch the retired StrictMode setup, and hydrates the current setup', async () => {
    const view = mount(true);
    view.render(teamA);
    await settle();
    expect(getSavedRequest.mock.calls).toEqual([[teamA], [permissionTeam]]);
    expect(view.output()).toMatchObject({
      ready: true,
      request: { teamName: teamA },
      projectSkipPermissions: true,
    });
  });

  it.each(['close', 'unmount'] as const)(
    'does not dispatch either saved read after %s before the deferred read',
    async (transition) => {
      const view = mount();
      view.render(teamA);
      expect(getSavedRequest).not.toHaveBeenCalled();
      if (transition === 'close') view.render(teamA, false);
      else view.unmount();
      await settle();
      expect(getSavedRequest).not.toHaveBeenCalled();
      if (transition !== 'unmount') expect(view.output().ready).toBe(false);
    }
  );

  it('retires a settled saved source when only the workspace epoch changes', async () => {
    getSavedRequest.mockImplementationOnce(async (teamName) => ({
      teamName,
      savedSettingsFingerprint: 'a'.repeat(64),
      skipPermissions: false,
    }));
    const view = mount();
    view.render(teamA);
    await settle();
    const original = view.output();
    expect(original).toMatchObject({ ready: true, request: { skipPermissions: false } });
    act(() => invalidateContextScopedRequestEpoch());
    expect(view.output()).toMatchObject({ ready: false, request: null });
    expect(view.output().key).not.toBe(original.key);
    await settle();
    expect(getSavedRequest.mock.calls).toEqual([
      [teamA],
      [permissionTeam],
      [teamA],
      [permissionTeam],
    ]);
    expect(view.output()).toMatchObject({
      ready: true,
      request: { teamName: teamA, skipPermissions: true },
      projectSkipPermissions: true,
    });
  });

  it('discards an already dispatched saved read after epoch replacement', async () => {
    let finish!: (value: Awaited<ReturnType<typeof getSavedRequest>>) => void;
    const original = new Promise<Awaited<ReturnType<typeof getSavedRequest>>>((resolve) => {
      finish = resolve;
    });
    getSavedRequest.mockImplementationOnce(() => original);
    const view = mount();
    view.render(teamA);
    await settle();
    expect(view.output().ready).toBe(false);
    expect(getSavedRequest.mock.calls).toEqual([[teamA], [permissionTeam]]);
    act(() => invalidateContextScopedRequestEpoch());
    await settle();
    expect(view.output()).toMatchObject({ ready: true, request: { skipPermissions: true } });
    await act(async () => {
      finish({ teamName: teamA, savedSettingsFingerprint: 'a'.repeat(64), skipPermissions: false });
    });
    expect(view.output()).toMatchObject({ ready: true, request: { skipPermissions: true } });
    expect(getSavedRequest).toHaveBeenCalledTimes(4);
  });

  it('dispatches only the new epoch after retirement before deferred admission', async () => {
    const view = mount();
    view.render(teamA);
    expect(getSavedRequest).not.toHaveBeenCalled();
    const key = view.output().key;
    act(() => invalidateContextScopedRequestEpoch());
    expect(view.output().key).not.toBe(key);
    expect(view.output().ready).toBe(false);
    expect(getSavedRequest).not.toHaveBeenCalled();
    await settle();
    expect(getSavedRequest.mock.calls).toEqual([[teamA], [permissionTeam]]);
    expect(view.output()).toMatchObject({ ready: true, request: { teamName: teamA } });
  });

  it('only dispatches the current saved read after a synchronous A-B-A selection', async () => {
    const view = mount();
    view.render(teamA);
    view.render(teamB);
    view.render(teamA);
    await settle();
    expect(getSavedRequest.mock.calls).toEqual([[teamA], [permissionTeam]]);
    expect(view.output()).toMatchObject({ ready: true, request: { teamName: teamA } });
  });
});
