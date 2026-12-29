import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { invalidateContextScopedRequestEpoch } from '@renderer/store/utils/contextScopedRequestEpoch';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeProviderAccounts } from './useRuntimeProviderAccounts';

import type { RuntimeProviderAccountChoiceDto } from '../../contracts';

const mocks = vi.hoisted(() => ({ loadView: vi.fn() }));
vi.mock('@renderer/api', () => ({
  api: { runtimeProviderManagement: { loadView: mocks.loadView } },
}));
const choices: RuntimeProviderAccountChoiceDto[] = [
  {
    label: 'Saved in Agent Teams',
    connectionContextToken: 'TEST-managed',
    connected: true,
  },
  {
    label: 'OpenCode on this computer',
    connectionContextToken: 'TEST-native',
    connected: true,
  },
];
let observed: ReturnType<typeof useRuntimeProviderAccounts>;
let root: Root | undefined;
let host: HTMLDivElement | undefined;
const Probe = ({ projectPath = '/TEST/accounts' }: { projectPath?: string }) => {
  observed = useRuntimeProviderAccounts({ enabled: true, projectPath });
  return null;
};
async function mount(projectPath?: string) {
  if (!root) {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  }
  await act(async () => root!.render(<Probe projectPath={projectPath} />));
}
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  host?.remove();
  mocks.loadView.mockReset();
  vi.unstubAllGlobals();
});
function serve(accounts = choices) {
  mocks.loadView.mockImplementation(async (input) => ({
    schemaVersion: 1,
    runtimeId: 'opencode',
    view: {
      accountChoices: accounts,
      defaultModel:
        input.connectionContextToken === 'TEST-managed' ? 'managed/model' : 'native/model',
    },
  }));
}

describe('transient OpenCode account selection', () => {
  it('requires a choice for two connected namespaces and scopes subsequent reads to the chosen token', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    serve();
    await mount();
    expect(observed.requiresSelection).toBe(true);
    expect(observed.connectionContextToken).toBeUndefined();
    await act(async () => observed.select('TEST-managed'));
    expect(mocks.loadView).toHaveBeenLastCalledWith({
      runtimeId: 'opencode',
      projectPath: '/TEST/accounts',
      connectionContextToken: 'TEST-managed',
    });
    expect(observed.view?.defaultModel).toBe('managed/model');
    expect(observed.requiresSelection).toBe(false);
    await act(async () => observed.select('TEST-forged'));
    expect(observed.connectionContextToken).toBe('TEST-managed');
  });
  it('automatically uses the only connected source, then discards that choice on project or connection change', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    serve([{ ...choices[0], connected: false }, choices[1]]);
    await mount();
    expect(observed.connectionContextToken).toBe('TEST-native');
    serve();
    await mount('/TEST/other');
    expect(observed.connectionContextToken).toBeUndefined();
    await act(async () => observed.select('TEST-managed'));
    await act(async () => invalidateContextScopedRequestEpoch());
    expect(observed.connectionContextToken).toBeUndefined();
    expect(observed.requiresSelection).toBe(true);
  });
  it('requires selection when the only account is unavailable and rejects selecting it', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    serve([
      { ...choices[0], unavailable: true, notice: 'Restore the saved source, then try again.' },
    ]);
    await mount();
    expect(observed.requiresSelection).toBe(true);
    expect(observed.connectionContextToken).toBeUndefined();
    expect(observed.choices[0]?.notice).toContain('Restore');
    await act(async () => observed.select('TEST-managed'));
    expect(observed.connectionContextToken).toBeUndefined();
    expect(mocks.loadView).toHaveBeenCalledTimes(1);
  });
  it('uses the Agent Teams account Main prefers when both sources are connected', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    serve([{ ...choices[0], preferred: true }, choices[1]]);
    await mount();
    expect(observed.connectionContextToken).toBe('TEST-managed');
    expect(observed.requiresSelection).toBe(false);
    expect(mocks.loadView).toHaveBeenLastCalledWith({
      runtimeId: 'opencode',
      projectPath: '/TEST/accounts',
      connectionContextToken: 'TEST-managed',
    });
    expect(observed.view?.defaultModel).toBe('managed/model');
  });
  it('falls back to the remaining usable source when the selected account becomes unavailable', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    serve([{ ...choices[0], preferred: true }, choices[1]]);
    await mount();
    expect(observed.connectionContextToken).toBe('TEST-managed');
    serve([{ ...choices[0], unavailable: true }, choices[1]]);
    await act(async () => observed.refresh());
    expect(observed.connectionContextToken).toBe('TEST-native');
    expect(observed.requiresSelection).toBe(false);
    await act(async () => observed.select('TEST-managed'));
    expect(observed.connectionContextToken).toBe('TEST-native');
  });
  it('still requires a selection when an account disappears and no default remains', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    serve();
    await mount();
    await act(async () => observed.select('TEST-managed'));

    serve([choices[1], { ...choices[1], connectionContextToken: 'TEST-other' }]);
    await act(async () => observed.refresh());
    expect(observed.requiresSelection).toBe(true);
    expect(observed.connectionContextToken).toBeUndefined();

    mocks.loadView.mockRejectedValueOnce(new Error('Temporary account catalog failure'));
    await act(async () => observed.refresh());
    expect(observed.requiresSelection).toBe(true);
    expect(observed.connectionContextToken).toBeUndefined();

    await act(async () => observed.select('TEST-native'));
    expect(observed.connectionContextToken).toBe('TEST-native');
    expect(observed.requiresSelection).toBe(false);
  });
  it('automatically selects an available source without blocking a soft notice', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    serve([
      { ...choices[0], unavailable: true },
      { ...choices[1], notice: 'Saved routes remain available. A new connection is pending.' },
    ]);
    await mount();
    expect(observed.connectionContextToken).toBe('TEST-native');
    expect(observed.requiresSelection).toBe(false);
    expect(observed.choices[1]?.notice).toContain('Saved routes remain available');
  });
  it('keeps a failed original account read instead of falling back to the other source', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    serve();
    await mount();
    mocks.loadView.mockResolvedValue({ error: { message: 'Original account changed' } });
    await act(async () => observed.select('TEST-managed'));
    expect(observed.connectionContextToken).toBe('TEST-managed');
    expect(observed.error).toBe('Original account changed');
    expect(observed.view).toBeUndefined();
    expect(mocks.loadView).toHaveBeenCalledTimes(2);
  });
  it('keeps the explicitly selected account when retrying after a failed read', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    serve();
    await mount();
    await act(async () => observed.select('TEST-managed'));

    mocks.loadView.mockResolvedValueOnce({ error: { message: 'Original account changed' } });
    await act(async () => observed.refresh());

    expect(mocks.loadView).toHaveBeenLastCalledWith({
      runtimeId: 'opencode',
      projectPath: '/TEST/accounts',
      connectionContextToken: 'TEST-managed',
    });
    expect(observed.connectionContextToken).toBe('TEST-managed');
    expect(observed.error).toBe('Original account changed');
  });
});
