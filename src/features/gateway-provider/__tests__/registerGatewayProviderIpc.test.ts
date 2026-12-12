import { EventEmitter } from 'node:events';

import { describe, expect, it, vi } from 'vitest';

import { GATEWAY_PROVIDER_CHANNELS } from '../contracts';
import { registerGatewayProviderIpc } from '../main/adapters/input/registerGatewayProviderIpc';

import type { GatewayMemberBindingDto } from '../contracts';
import type { GatewayProviderFeatureFacade } from '../main/composition/createGatewayProviderFeature';
import type { IpcMain } from 'electron';

function setup() {
  const handlers = new Map<string, (event: unknown, request: unknown) => unknown>();
  const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false });
  const unbindGatewayMember = vi.fn(async () => undefined);
  registerGatewayProviderIpc(
    {
      handle: (name: string, handler: (event: unknown, request: unknown) => unknown) =>
        handlers.set(name, handler),
    } as unknown as IpcMain,
    { unbindGatewayMember } as unknown as GatewayProviderFeatureFacade
  );
  return {
    unbindGatewayMember,
    invoke: (request: unknown) =>
      handlers.get(GATEWAY_PROVIDER_CHANNELS.unbindMember)!({ sender }, request),
  };
}

describe('gateway unbind IPC boundary', () => {
  it('retains the exact compare-and-delete receipt while stripping unrelated input', async () => {
    const { invoke, unbindGatewayMember } = setup();
    const expectedBinding = {
      gatewayUsageRef: 'usage-before',
      boundAt: '2026-10-20T00:00:00.000Z',
    };
    await invoke({
      teamName: 'sandbox',
      memberName: 'worker',
      expectedBinding: { ...expectedBinding, ignored: 'extra' },
      ignored: 'extra',
    });
    expect(unbindGatewayMember).toHaveBeenCalledExactlyOnceWith(
      {
        teamName: 'sandbox',
        memberName: 'worker',
        expectedBinding,
      },
      expect.any(Function),
      undefined,
      expect.any(String)
    );
  });
  it('preserves explicit manual unbinding without a receipt', async () => {
    const { invoke, unbindGatewayMember } = setup();
    await invoke({ teamName: 'sandbox', memberName: 'worker' });
    expect(unbindGatewayMember).toHaveBeenCalledExactlyOnceWith(
      { teamName: 'sandbox', memberName: 'worker' },
      expect.any(Function),
      undefined,
      expect.any(String)
    );
  });
  it.each([{ discardDraft: true }, { retireSaved: true }])(
    'rejects receipt-free cleanup before invoking the service: %j',
    async (action) => {
      const { invoke, unbindGatewayMember } = setup();
      await expect(
        invoke({ teamName: 'sandbox', memberName: 'worker', ...action })
      ).rejects.toThrow('An exact gateway binding is required');
      expect(unbindGatewayMember).not.toHaveBeenCalled();
    }
  );
  it.each([
    null,
    'receipt',
    {},
    { gatewayUsageRef: 'usage', boundAt: 42 },
    { gatewayUsageRef: '', boundAt: 'time' },
  ])('rejects an invalid receipt before touching the store: %j', async (expectedBinding) => {
    const { invoke, unbindGatewayMember } = setup();
    await expect(
      invoke({ teamName: 'sandbox', memberName: 'worker', expectedBinding })
    ).rejects.toThrow();
    expect(unbindGatewayMember).not.toHaveBeenCalled();
  });
});

describe('gateway renderer ownership', () => {
  it.each(['render-process-gone', 'destroyed', 'navigation'])(
    'waits for an in-flight bind on %s and recovers only that document',
    async (eventName) => {
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const handlers = new Map<string, (event: unknown, request: unknown) => Promise<unknown>>();
      let finish!: (value: unknown) => void;
      const bindGatewayMember = vi.fn((request: { memberName: string }, _owner: string) =>
        request.memberName === 'bob'
          ? Promise.resolve({})
          : new Promise((resolve) => {
              finish = resolve;
            })
      );
      const recoverGatewayDraftBindings = vi.fn(async () => undefined);
      registerGatewayProviderIpc(
        {
          handle: (name: string, handler: (event: unknown, request: unknown) => Promise<unknown>) =>
            handlers.set(name, handler),
        } as unknown as IpcMain,
        {
          bindGatewayMember,
          recoverGatewayDraftBindings,
        } as unknown as GatewayProviderFeatureFacade
      );
      const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false });
      const other = Object.assign(new EventEmitter(), { isDestroyed: () => false });
      const request = {
        teamName: 'sandbox',
        memberName: 'alice',
        profileId: 'profile',
        apiKey: 'secret',
      };
      const pending = handlers.get(GATEWAY_PROVIDER_CHANNELS.bindMember)!({ sender }, request);
      const owner = bindGatewayMember.mock.calls[0][1];
      await handlers.get(GATEWAY_PROVIDER_CHANNELS.bindMember)!(
        { sender: other },
        { ...request, memberName: 'bob' }
      );
      const otherOwner = bindGatewayMember.mock.calls[1][1];
      expect(otherOwner).not.toBe(owner);
      if (eventName === 'navigation')
        sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
      else sender.emit(eventName);
      await Promise.resolve();
      expect(recoverGatewayDraftBindings).not.toHaveBeenCalled();
      const closed = expect(pending).rejects.toThrow('The gateway participant document closed.');
      finish({});
      await closed;
      await vi.waitFor(() =>
        expect(recoverGatewayDraftBindings).toHaveBeenCalledExactlyOnceWith(owner)
      );
      expect(other.listenerCount('destroyed')).toBe(1);
      other.emit('destroyed');
      await vi.waitFor(() =>
        expect(recoverGatewayDraftBindings).toHaveBeenLastCalledWith(otherOwner)
      );
      expect(warning).toHaveBeenCalledOnce();
      warning.mockRestore();
    }
  );
});

describe('gateway Host selection translation', () => {
  it('keeps the existing renderer receipt while resolving every store operation to its authored owner', async () => {
    const handlers = new Map<string, (event: unknown, request: unknown) => unknown>();
    const receipt: GatewayMemberBindingDto = {
      teamName: 'authored-team',
      memberName: 'alice',
      profileId: 'gettok',
      profileDisplayName: 'GetTok',
      gatewayUsageRef: 'source-original',
      boundAt: '2026-12-06T00:00:00.000Z',
      credentialStatus: 'ready',
    };
    const listGatewayBindings = vi.fn(async () => [receipt]);
    const bindGatewayMember = vi.fn(async () => receipt);
    const unbindGatewayMember = vi.fn(async () => undefined);
    const assertCurrent = vi.fn();
    const selection = 'host-team:execution-handle';
    const ownershipSelection = 'host-team:logical-handle';
    const resolveTeamName = vi.fn(async () => ({
      teamName: 'authored-team',
      assertCurrent,
      selection,
      ownershipSelection,
    }));
    registerGatewayProviderIpc(
      {
        handle: (name: string, handler: (event: unknown, request: unknown) => unknown) =>
          handlers.set(name, handler),
      } as unknown as IpcMain,
      {
        listGatewayBindings,
        bindGatewayMember,
        unbindGatewayMember,
      } as unknown as GatewayProviderFeatureFacade,
      resolveTeamName
    );
    const invoke = (channel: string, request: unknown) =>
      handlers.get(channel)!(
        {
          sender: Object.assign(new EventEmitter(), { isDestroyed: () => false }),
        },
        request
      );
    expect(await invoke(GATEWAY_PROVIDER_CHANNELS.listBindings, selection)).toEqual([
      { ...receipt, teamName: selection },
    ]);
    expect(listGatewayBindings).toHaveBeenCalledExactlyOnceWith(
      'authored-team',
      expect.any(String)
    );
    expect(
      await invoke(GATEWAY_PROVIDER_CHANNELS.bindMember, {
        teamName: selection,
        memberName: 'alice',
        profileId: 'gettok',
        apiKey: 'synthetic-key',
      })
    ).toEqual({ ...receipt, teamName: selection });
    expect(bindGatewayMember).toHaveBeenCalledWith(
      {
        teamName: 'authored-team',
        memberName: 'alice',
        profileId: 'gettok',
        apiKey: 'synthetic-key',
      },
      expect.any(String),
      expect.any(Function),
      ownershipSelection
    );
    const expectedBinding = { gatewayUsageRef: receipt.gatewayUsageRef, boundAt: receipt.boundAt };
    await invoke(GATEWAY_PROVIDER_CHANNELS.unbindMember, {
      teamName: selection,
      memberName: 'alice',
      expectedBinding,
    });
    expect(unbindGatewayMember).toHaveBeenCalledExactlyOnceWith(
      { teamName: 'authored-team', memberName: 'alice', expectedBinding },
      expect.any(Function),
      ownershipSelection,
      expect.any(String)
    );
    expect(resolveTeamName.mock.calls).toEqual([[selection], [selection], [selection]]);
  });

  it('does not publish an unbind after its requesting document closes during Host resolution', async () => {
    const handlers = new Map<string, (event: unknown, request: unknown) => unknown>();
    let resolveOwner!: (owner: {
      teamName: string;
      assertCurrent(): void;
      ownershipSelection?: string;
    }) => void;
    const owner = new Promise<{
      teamName: string;
      assertCurrent(): void;
      ownershipSelection?: string;
    }>((resolve) => {
      resolveOwner = resolve;
    });
    const unbindGatewayMember = vi.fn(async () => undefined);
    const recoverGatewayDraftBindings = vi.fn(async () => undefined);
    registerGatewayProviderIpc(
      {
        handle: (name: string, handler: (event: unknown, request: unknown) => unknown) =>
          handlers.set(name, handler),
      } as unknown as IpcMain,
      {
        unbindGatewayMember,
        recoverGatewayDraftBindings,
      } as unknown as GatewayProviderFeatureFacade,
      async () => owner
    );
    let destroyed = false;
    const sender = Object.assign(new EventEmitter(), { isDestroyed: () => destroyed });
    const pending = handlers.get(GATEWAY_PROVIDER_CHANNELS.unbindMember)!(
      { sender },
      { teamName: 'host-team:original', memberName: 'alice' }
    );
    destroyed = true;
    sender.emit('destroyed');
    resolveOwner({
      teamName: 'authored-team',
      assertCurrent: () => {},
      ownershipSelection: 'host-team:logical',
    });
    await expect(pending).rejects.toThrow('The gateway participant document closed.');
    expect(unbindGatewayMember).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(recoverGatewayDraftBindings).toHaveBeenCalledTimes(1));
  });

  it('retains the original document while Host ownership resolution is pending', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const handlers = new Map<string, (event: unknown, request: unknown) => unknown>();
    let resolveOwner!: (owner: {
      teamName: string;
      assertCurrent(): void;
      ownershipSelection?: string;
    }) => void;
    const owner = new Promise<{
      teamName: string;
      assertCurrent(): void;
      ownershipSelection?: string;
    }>((resolve) => {
      resolveOwner = resolve;
    });
    const bindGatewayMember = vi.fn(async () => ({ teamName: 'authored-team' }));
    const recoverGatewayDraftBindings = vi.fn(async () => undefined);
    registerGatewayProviderIpc(
      {
        handle: (name: string, handler: (event: unknown, request: unknown) => unknown) =>
          handlers.set(name, handler),
      } as unknown as IpcMain,
      {
        bindGatewayMember,
        recoverGatewayDraftBindings,
      } as unknown as GatewayProviderFeatureFacade,
      async () => owner
    );
    let destroyed = false;
    const sender = Object.assign(new EventEmitter(), {
      isDestroyed: () => destroyed,
    });
    const pending = handlers.get(GATEWAY_PROVIDER_CHANNELS.bindMember)!(
      { sender },
      {
        teamName: 'host-team:original',
        memberName: 'alice',
        profileId: 'gettok',
        apiKey: 'synthetic-key',
      }
    );
    destroyed = true;
    sender.emit('destroyed');
    await Promise.resolve();
    expect(recoverGatewayDraftBindings).not.toHaveBeenCalled();
    resolveOwner({
      teamName: 'authored-team',
      assertCurrent: () => {},
      ownershipSelection: 'host-team:logical',
    });
    await expect(pending).rejects.toThrow('The gateway participant document closed.');
    expect(bindGatewayMember).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(recoverGatewayDraftBindings).toHaveBeenCalledTimes(1));
    expect(warning).toHaveBeenCalledOnce();
    warning.mockRestore();
  });
});
