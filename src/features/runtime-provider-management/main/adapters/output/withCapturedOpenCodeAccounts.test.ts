import { describe, expect, it, vi } from 'vitest';

import { withCapturedOpenCodeAccounts } from './withCapturedOpenCodeAccounts';

import type { RuntimeProviderAccountChoiceDto } from '../../../contracts';
import type { RuntimeProviderManagementPort } from '../../../core/application';

const managed: RuntimeProviderAccountChoiceDto = {
  label: 'Saved in Agent Teams',
  connected: true,
  connectionContextToken: 'TEST-managed-token',
  unavailable: true,
  notice: 'Restore the saved source, then try again.',
};
const native: RuntimeProviderAccountChoiceDto = {
  label: 'OpenCode on this computer',
  connected: true,
  connectionContextToken: 'TEST-native-token',
};
function setup(choices: RuntimeProviderAccountChoiceDto[]) {
  const loadView = vi.fn(async () => ({
    schemaVersion: 1,
    runtimeId: 'opencode',
    view: { defaultModel: 'TEST/model' },
  }));
  const loadProviderDirectory = vi.fn();
  const port = withCapturedOpenCodeAccounts(
    { loadView, loadProviderDirectory } as unknown as RuntimeProviderManagementPort,
    async () => choices
  );
  return { port, loadView, loadProviderDirectory };
}

describe('captured OpenCode account availability notices', () => {
  it.each(['loadView', 'loadProviderDirectory'] as const)(
    'refuses %s when the current context has no admitted account',
    async (method) => {
      const fixture = setup([]);
      await expect(fixture.port[method]({ runtimeId: 'opencode' })).rejects.toThrow(
        'Original OpenCode account is unavailable'
      );
      expect(fixture.loadView).not.toHaveBeenCalled();
      expect(fixture.loadProviderDirectory).not.toHaveBeenCalled();
    }
  );

  it('keeps multiple admitted accounts visible without borrowing either catalog', async () => {
    const choices = [native, { ...native, connectionContextToken: 'TEST-other-native-token' }];
    const fixture = setup(choices);
    const view = await fixture.port.loadView({ runtimeId: 'opencode' });
    expect(view.view).toMatchObject({ accountChoices: choices, providers: [], defaultModel: null });
    expect(view.view?.selectedConnectionContextToken).toBeUndefined();
    const directory = await fixture.port.loadProviderDirectory({ runtimeId: 'opencode' });
    expect(directory.directory).toMatchObject({
      accountChoices: choices,
      entries: [],
      totalCount: 0,
    });
    expect(directory.directory?.selectedConnectionContextToken).toBeUndefined();
    expect(fixture.loadView).not.toHaveBeenCalled();
    expect(fixture.loadProviderDirectory).not.toHaveBeenCalled();
  });

  it('still selects one admitted account without a saved connection', async () => {
    const choice = { ...native, connected: false };
    const fixture = setup([choice]);
    const view = await fixture.port.loadView({ runtimeId: 'opencode' });
    expect(fixture.loadView).toHaveBeenCalledExactlyOnceWith({
      runtimeId: 'opencode',
      connectionContextToken: choice.connectionContextToken,
    });
    expect(view.view?.selectedConnectionContextToken).toBe(choice.connectionContextToken);
  });

  it('returns blocked choices without borrowing any catalog when all sources are unavailable', async () => {
    const choices = [managed, { ...native, unavailable: true }];
    const fixture = setup(choices);
    const view = await fixture.port.loadView({ runtimeId: 'opencode' });
    expect(view.view).toMatchObject({ accountChoices: choices, providers: [], defaultModel: null });
    expect(view.view?.selectedConnectionContextToken).toBeUndefined();
    const directory = await fixture.port.loadProviderDirectory({ runtimeId: 'opencode' });
    expect(directory.directory).toMatchObject({
      accountChoices: choices,
      entries: [],
      totalCount: 0,
    });
    expect(fixture.loadView).not.toHaveBeenCalled();
    expect(fixture.loadProviderDirectory).not.toHaveBeenCalled();
  });
  it('ignores unavailable connected accounts during automatic source selection', async () => {
    const fixture = setup([managed, native]);
    const view = await fixture.port.loadView({ runtimeId: 'opencode' });
    expect(fixture.loadView).toHaveBeenCalledExactlyOnceWith({
      runtimeId: 'opencode',
      connectionContextToken: native.connectionContextToken,
    });
    expect(view.view?.selectedConnectionContextToken).toBe(native.connectionContextToken);
  });
  it('refuses an explicitly blocked account instead of falling back to another source', async () => {
    const fixture = setup([managed, native]);
    await expect(
      fixture.port.loadView({
        runtimeId: 'opencode',
        connectionContextToken: managed.connectionContextToken,
      })
    ).rejects.toThrow('Original OpenCode account is unavailable');
    expect(fixture.loadView).not.toHaveBeenCalled();
  });
  it('preserves a non-blocking notice while keeping existing routes usable', async () => {
    const choice = {
      ...managed,
      unavailable: false,
      notice: 'Existing routes remain available. A new connection is pending.',
    };
    const fixture = setup([choice]);
    const view = await fixture.port.loadView({ runtimeId: 'opencode' });
    expect(view.view).toMatchObject({
      defaultModel: 'TEST/model',
      accountChoices: [choice],
      selectedConnectionContextToken: choice.connectionContextToken,
    });
  });
  it('keeps account choices visible when a selected provider view fails', async () => {
    const fixture = setup([native]);
    fixture.loadView.mockResolvedValueOnce({
      schemaVersion: 1,
      runtimeId: 'opencode',
      error: { message: 'provider load failed' },
    } as never);
    const result = await fixture.port.loadView({ runtimeId: 'opencode' });
    expect(result.view?.accountChoices).toEqual([native]);
    expect((result as { error?: { message?: string } }).error?.message).toBe(
      'provider load failed'
    );
  });

  it('keeps account choices visible when provider directory loading fails', async () => {
    const fixture = setup([native]);
    fixture.loadProviderDirectory.mockResolvedValueOnce({
      schemaVersion: 1,
      runtimeId: 'opencode',
      error: { message: 'provider directory failed' },
    } as never);
    const result = await fixture.port.loadProviderDirectory({ runtimeId: 'opencode' });
    expect(result.directory?.accountChoices).toEqual([native]);
    expect((result as { error?: { message?: string } }).error?.message).toBe(
      'provider directory failed'
    );
  });
});
