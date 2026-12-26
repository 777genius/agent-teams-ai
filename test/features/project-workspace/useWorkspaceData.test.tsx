import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useProjectFolderMissing } from '@features/project-workspace/renderer/useWorkspaceData';

const state = vi.hoisted(() => ({ activeContextId: 'local' }));
const validatePath = vi.hoisted(() => vi.fn());
vi.mock('@renderer/store', () => ({
  useStore: (selector: (value: typeof state) => unknown) => selector(state),
}));
vi.mock('@renderer/api', () => ({ api: { validatePath } }));
vi.mock('@renderer/store/slices/teamSlice', () => ({
  getCurrentProvisioningProgressForTeam: vi.fn(),
}));

function Probe() {
  return React.createElement('span', null, String(useProjectFolderMissing('/TEST/project', true)));
}

describe('workspace folder availability', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    state.activeContextId = 'local';
    validatePath.mockReset().mockResolvedValue({ exists: false });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  it('validates local folders but suppresses stale local missing state in SSH', async () => {
    await act(async () => root.render(React.createElement(Probe)));
    expect(host.textContent).toBe('true');
    expect(validatePath).toHaveBeenCalledWith('.', '/TEST/project');
    state.activeContextId = 'ssh-test';
    await act(async () => root.render(React.createElement(Probe)));
    expect(host.textContent).toBe('false');
    expect(validatePath).toHaveBeenCalledOnce();
  });
  it('does not validate remote paths locally and validates after returning to local', async () => {
    state.activeContextId = 'ssh-test';
    await act(async () => root.render(React.createElement(Probe)));
    expect(validatePath).not.toHaveBeenCalled();
    expect(host.textContent).toBe('false');
    state.activeContextId = 'local';
    validatePath.mockResolvedValue({ exists: true, isDirectory: true });
    await act(async () => root.render(React.createElement(Probe)));
    expect(validatePath).toHaveBeenCalledOnce();
    expect(host.textContent).toBe('false');
  });
});
