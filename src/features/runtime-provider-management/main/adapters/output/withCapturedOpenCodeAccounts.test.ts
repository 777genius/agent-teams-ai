import { describe, expect, it, vi } from 'vitest';

import { withCapturedOpenCodeAccounts } from './withCapturedOpenCodeAccounts';

import type { RuntimeProviderAccountChoiceDto } from '../../../contracts';
import type { RuntimeProviderManagementPort } from '../../../core/application';

const managed: RuntimeProviderAccountChoiceDto = {
  profileId: 'TEST-managed',
  label: 'Saved in Agent Teams',
  connected: true,
  connectionContextToken: 'TEST-managed-token',
  unavailable: true,
  notice: 'Restore the saved source, then try again.',
};
const native: RuntimeProviderAccountChoiceDto = {
  profileId: 'TEST-native',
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
});
