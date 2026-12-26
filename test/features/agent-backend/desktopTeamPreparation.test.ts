// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

import { hostTeamSelectionKey } from '../../../src/features/agent-backend/contracts';
import {
  BackendOperationsFacade,
  DesktopBackendFeature,
} from '../../../src/features/agent-backend/main';
import * as accountPreparation from '../../../src/features/agent-backend/main/composition/prepareCreatedAccountTeam';
import {
  createDesktopCapturedTeam,
  prepareDesktopCapturedTeam,
  prepareDesktopCreatedTeam,
  registerDesktopAgentBackend,
  removeDesktopAgentBackendHandlers,
  shutdownDesktopAgentBackend,
} from '../../../src/main/ipc/agentBackend';
import * as logger from '../../../src/shared/utils/logger';

import type {
  BackendLaunchConfigurationView,
  BackendLaunchModelProbe,
} from '../../../src/features/agent-backend/contracts/launch';
import type { BackendOperationRequest } from '../../../src/features/agent-backend/contracts/operations';
import type { CapturedTeamModelRequest } from '../../../src/features/agent-backend/main';
import type {
  TeamCreateDraft,
  TeamProvisioningPrepareResult,
} from '../../../src/shared/types/team';
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron';

afterEach(async () => {
  await shutdownDesktopAgentBackend();
  removeDesktopAgentBackendHandlers();
  vi.restoreAllMocks();
});

function fixture() {
  const url = 'http://localhost:5173/';
  const frame = {
    url,
    isDestroyed: () => false,
    processId: 101,
    routingId: 202,
    frameToken: 'TEST-original-frame',
  };
  const contents = { mainFrame: frame, isDestroyed: () => false, getURL: () => url };
  const window = { webContents: contents, isDestroyed: () => false } as unknown as BrowserWindow;
  const event = { sender: contents, senderFrame: frame } as unknown as IpcMainInvokeEvent;
  let context = 'TEST-original-context';
  const handle = { handleId: 'TEST-original' };
  const initialize = vi.spyOn(DesktopBackendFeature.prototype, 'initialize').mockResolvedValue();
  const refresh = vi
    .spyOn(DesktopBackendFeature.prototype, 'refreshLaunchConfiguration')
    .mockResolvedValue();
  vi.spyOn(DesktopBackendFeature.prototype, 'listBindings').mockReturnValue({
    state: 'ready',
    bindings: [{ handle, label: 'TEST', members: [] }],
  });
  vi.spyOn(DesktopBackendFeature.prototype, 'authorizeHandle').mockImplementation(
    (id, selected) => id === 'TEST-original-context' && selected.handleId === handle.handleId
  );
  const view: BackendLaunchConfigurationView = {
    launch: {
      launchId: 'TEST-launch',
      rosterRevision: 'TEST-roster',
      status: 'pending',
      ready: 0,
      expected: 1,
      retryCapability: 'same-binding-no-allocation-only',
      members: [],
    },
    members: [
      {
        memberId: 'TEST-member',
        label: 'Lead',
        role: 'lead',
        selected: {
          provider: 'claude',
          model: 'opus',
          workspace: '/TEST/workspace',
          capabilities: ['model'],
        },
      },
    ],
  };
  const probes = new Map<string, BackendLaunchModelProbe>();
  const invoke = vi
    .spyOn(BackendOperationsFacade.prototype, 'invoke')
    .mockImplementation(async (raw) => {
      const input = raw as BackendOperationRequest;
      if (input.operation === 'team.launch.model.configuration.read')
        return {
          ok: true,
          value: {
            source: { sourceId: view.launch.launchId, rosterRevision: view.launch.rosterRevision },
            members: structuredClone(view.members),
          },
        };
      if (input.operation === 'team.launch.probe.start')
        probes.set(input.commandId, {
          ...input.payload,
          commandId: input.commandId,
          phase: 'completed',
          ok: true,
          expiresAt: Date.now() + 60000,
        });
      return { ok: true, value: probes.get(input.commandId) ?? null };
    });
  registerDesktopAgentBackend({
    ipc: { handle() {}, removeHandler() {} } as Pick<IpcMain, 'handle' | 'removeHandler'>,
    getMainWindow: () => window,
    getActiveContextId: () => context,
    captureActiveSelection: () => {
      const captured = context;
      return { contextId: captured, isCurrent: () => context === captured };
    },
    rendererIndexPath: '/TEST/no-file-read/index.html',
    userDataPath: '/TEST/no-file-write/userData',
    env: {
      NODE_ENV: 'development',
      AGENT_TEAMS_BACKEND_DESCRIPTOR_PATH: '/TEST/mocked-descriptor',
      AGENT_TEAMS_BACKEND_DESCRIPTOR_SHA256: '0'.repeat(64),
    },
  });
  const request: CapturedTeamModelRequest = {
    cwd: '/TEST/workspace',
    providerId: 'anthropic',
    modelChecks: [{ providerId: 'anthropic', model: 'opus' }],
  };
  const prepare = () =>
    prepareDesktopCapturedTeam(event, hostTeamSelectionKey(handle.handleId), request);
  return {
    event,
    frame,
    handle,
    request,
    prepare,
    initialize,
    refresh,
    invoke,
    setContext: (value: string) => {
      context = value;
    },
  };
}

describe('existing preparation captured shell port', () => {
  it('supersedes an in-flight selection and awaits original cleanup before admitting only the latest draft', async () => {
    const f = fixture();
    const normal = f.invoke.getMockImplementation()!;
    let releaseStart!: () => void, releaseCancel!: () => void;
    const startResponse = new Promise<void>((resolve) => {
      releaseStart = resolve;
    });
    const cancellation = new Promise<void>((resolve) => {
      releaseCancel = resolve;
    });
    const effects: string[] = [];
    const records = new Map<string, BackendLaunchModelProbe>();
    let held = false;
    f.invoke.mockImplementation(async (raw, guard) => {
      const input = raw as BackendOperationRequest;
      if (input.operation === 'team.launch.model.configuration.read') return normal(raw, guard);
      if (input.operation === 'team.launch.probe.start') {
        const model = input.payload.model;
        effects.push(`start:${model}`);
        // A real namespace fence rejects this before creating a second journal record.
        if (held) return { ok: false, code: 'busy', outcome: 'rejected' };
        held = true;
        records.set(input.commandId, {
          ...input.payload,
          commandId: input.commandId,
          phase: model === 'sonnet' ? 'running' : 'completed',
          ok: model !== 'sonnet',
          expiresAt: Date.now() + 60000,
        });
        if (model === 'sonnet') await startResponse;
        else held = false;
      }
      if (input.operation === 'team.launch.probe.cancel') {
        expect(guard).toBeUndefined();
        expect(input.handle).toEqual(f.handle);
        expect(records.get(input.commandId)?.model).toBe('sonnet');
        effects.push('cancel:sonnet');
        await cancellation;
        held = false;
        effects.push('released:sonnet');
        const original = records.get(input.commandId)!;
        records.set(input.commandId, { ...original, phase: 'cancelled', ok: false });
      }
      return { ok: true, value: records.get(input.commandId) ?? null };
    });
    const prepare = (model: string) =>
      prepareDesktopCapturedTeam(f.event, hostTeamSelectionKey(f.handle.handleId), {
        ...f.request,
        modelChecks: [{ providerId: 'anthropic', model }],
      });
    const original = prepare('sonnet');
    await vi.waitFor(() => expect(effects).toEqual(['start:sonnet']));
    const intermediate = prepare('TEST-intermediate');
    const latest = prepare('opus');
    const duplicate = prepare('opus');
    releaseStart();
    await vi.waitFor(() => expect(effects).toEqual(['start:sonnet', 'cancel:sonnet']));
    expect(held).toBe(true);
    releaseCancel();
    expect((await original).ready).toBe(false);
    expect((await intermediate).ready).toBe(false);
    expect((await latest).ready).toBe(true);
    expect((await duplicate).ready).toBe(true);
    expect(effects).toEqual(['start:sonnet', 'cancel:sonnet', 'released:sonnet', 'start:opus']);
    expect([...records.values()].filter((probe) => probe.phase === 'completed')).toHaveLength(1);
  });

  it('rejects a different frame or handle before any model operation', async () => {
    const f = fixture();
    expect(
      (
        await prepareDesktopCapturedTeam(
          { ...f.event, senderFrame: { url: f.frame.url } } as unknown as IpcMainInvokeEvent,
          hostTeamSelectionKey(f.handle.handleId),
          f.request
        )
      ).ready
    ).toBe(false);
    expect(f.initialize).not.toHaveBeenCalled();
    expect(
      (await prepareDesktopCapturedTeam(f.event, hostTeamSelectionKey('TEST-forged'), f.request))
        .ready
    ).toBe(false);
    expect(f.refresh).not.toHaveBeenCalled();
    expect(f.invoke).not.toHaveBeenCalled();
  });

  it('captures desired options before initialization and refuses an intervening shell context switch', async () => {
    const f = fixture();
    let release!: () => void;
    f.initialize.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        release = resolve;
      })
    );
    const first = f.prepare();
    f.request.cwd = '/TEST/late-mutation';
    release();
    expect((await first).ready).toBe(true);
    expect(f.refresh).toHaveBeenCalledExactlyOnceWith(
      'TEST-original-context',
      '/TEST/workspace',
      { isCurrent: expect.any(Function) },
      f.handle,
      undefined,
      ['anthropic']
    );
    f.invoke.mockClear();
    f.refresh.mockClear();
    f.initialize.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        release = resolve;
      })
    );
    const second = f.prepare();
    f.setContext('TEST-replacement-context');
    release();
    expect((await second).ready).toBe(false);
    expect(f.refresh).not.toHaveBeenCalled();
    expect(f.invoke).not.toHaveBeenCalled();
  });

  it('retains the original foreground guard across an awaited source refresh', async () => {
    const f = fixture();
    let release!: () => void;
    f.refresh.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        release = resolve;
      })
    );
    const pending = f.prepare();
    await vi.waitFor(() => expect(f.refresh).toHaveBeenCalledTimes(1));
    const guard = f.refresh.mock.calls[0]![2];
    expect(guard.isCurrent()).toBe(true);
    expect(f.invoke).not.toHaveBeenCalled();
    f.setContext('TEST-replacement-context');
    expect(guard.isCurrent()).toBe(false);
    release();
    expect((await pending).ready).toBe(false);
    expect(f.invoke).not.toHaveBeenCalled();
  });

  it('drops foreground work authority but retains only original probe cancellation after navigation', async () => {
    const f = fixture();
    const normal = f.invoke.getMockImplementation()!;
    f.invoke.mockImplementation(async (input, guard) => {
      const request = input as BackendOperationRequest;
      const result = await normal(input, guard);
      if (request.operation === 'team.launch.probe.start') f.setContext('TEST-replacement-context');
      return result;
    });
    expect((await f.prepare()).ready).toBe(false);
    const start = f.invoke.mock.calls.find(
      ([input]) => (input as BackendOperationRequest).operation === 'team.launch.probe.start'
    )!;
    const cancel = f.invoke.mock.calls.find(
      ([input]) => (input as BackendOperationRequest).operation === 'team.launch.probe.cancel'
    )!;
    expect(start[1]?.isCurrent()).toBe(false);
    expect(cancel[1]).toBeUndefined();
    expect(cancel[0]).toMatchObject({
      handle: { handleId: 'TEST-original' },
      commandId: (start[0] as BackendOperationRequest).commandId,
    });
  });
});

describe('captured Create preparation exception diagnostics', () => {
  const draft: TeamCreateDraft = {
    teamName: 'TEST-create',
    cwd: '/TEST/private-workspace',
    providerId: 'anthropic',
    model: 'TEST-private-model',
    prompt: 'TEST-private-prompt',
    members: [],
  };
  const context = { kind: 'create' as const, preparationId: 'TEST-preparation', draft };
  const refusal = {
    ready: false,
    message:
      'Captured Host creation check unavailable. Refresh the unchanged form; no legacy checks were run.',
  };
  const observe = (entries: logger.LogSinkEntry[]): (() => void) =>
    logger.addLogSink((entry) => {
      if (entry.namespace === 'IPC:AgentBackend' && entry.args[0] === 'Create check')
        entries.push(entry);
    });

  it.each(['capture', 'draft', 'prepare'] as const)(
    'retains the original %s refusal and records only its finite exception stage',
    async (stage) => {
      const f = fixture();
      const propertyRead = vi.fn(() => {
        throw new Error('TEST exception properties must remain unread');
      });
      const originalFailure = new Error('/TEST/private-account TOKEN=TEST-private-token');
      for (const key of ['stack', 'message', 'name', 'code', 'cause'])
        Object.defineProperty(originalFailure, key, { get: propertyRead });
      const capture = vi
        .spyOn(DesktopBackendFeature.prototype, 'captureTeamCreation')
        .mockRejectedValue(originalFailure);
      const entries: logger.LogSinkEntry[] = [];
      const remove = observe(entries);
      try {
        const event =
          stage === 'capture'
            ? ({ ...f.event, senderFrame: { url: f.frame.url } } as IpcMainInvokeEvent)
            : f.event;
        const cwd = stage === 'draft' ? '/TEST/other-workspace' : draft.cwd;
        expect(await prepareDesktopCreatedTeam(event, context, cwd)).toEqual(refusal);
        expect(
          entries.filter((entry) => entry.args[0] === 'Create check').map((entry) => entry.args)
        ).toEqual([['Create check', { stage, reason: 'unavailable' }]]);
        expect(entries[0]?.level).toBe('diagnostic');
        expect(propertyRead).not.toHaveBeenCalled();
        expect(capture).toHaveBeenCalledTimes(stage === 'prepare' ? 1 : 0);
        expect(f.invoke).not.toHaveBeenCalled();
      } finally {
        remove();
      }
    }
  );

  it.each(['held', 'hold', 'TEST-private-token'])(
    'records only finite outer creation code %s without changing the public refusal',
    async (code) => {
      const f = fixture();
      const failure = Object.assign(new Error('/TEST/private-account TOKEN=TEST-secret'), { code });
      vi.spyOn(DesktopBackendFeature.prototype, 'captureTeamCreation').mockRejectedValue(failure);
      const entries: logger.LogSinkEntry[] = [];
      const remove = observe(entries);
      try {
        expect(await prepareDesktopCreatedTeam(f.event, context, draft.cwd)).toEqual(refusal);
        expect(
          entries.filter((entry) => entry.args[0] === 'Create check').map((entry) => entry.args)
        ).toEqual([
          [
            'Create check',
            { stage: 'prepare', reason: code === 'TEST-private-token' ? 'unavailable' : code },
          ],
        ]);
        expect(JSON.stringify(entries)).not.toContain('TEST-private');
        expect(JSON.stringify(entries)).not.toContain('TEST-secret');
        expect(f.invoke).not.toHaveBeenCalled();
      } finally {
        remove();
      }
    }
  );

  it.each([true, false])(
    'preserves an ordinary ready:%s result without a diagnostic',
    async (ready) => {
      const result: TeamProvisioningPrepareResult = { ready, message: 'TEST original result' };
      const prepare = vi
        .fn<ReturnType<typeof accountPreparation.createAccountTeamPreparation>>()
        .mockResolvedValue(result);
      vi.spyOn(accountPreparation, 'createAccountTeamPreparation').mockReturnValue(prepare);
      const f = fixture();
      const entries: logger.LogSinkEntry[] = [];
      const remove = observe(entries);
      try {
        expect(await prepareDesktopCreatedTeam(f.event, context, draft.cwd)).toBe(result);
        expect(prepare).toHaveBeenCalledExactlyOnceWith(
          'TEST-original-context',
          context.preparationId,
          draft,
          { isCurrent: expect.any(Function) },
          undefined
        );
        expect(entries).toEqual([]);
        expect(f.invoke).not.toHaveBeenCalled();
      } finally {
        remove();
      }
    }
  );

  it('records a Create refused before its Host submit as closed create codes only', async () => {
    const f = fixture();
    const submit = vi.fn();
    vi.spyOn(DesktopBackendFeature.prototype, 'captureTeamCreation').mockResolvedValue({
      prepare: vi.fn(),
      submit,
    } as never);
    const entries: logger.LogSinkEntry[] = [];
    const remove = logger.addLogSink((entry) => {
      if (entry.namespace === 'IPC:AgentBackend') entries.push(entry);
    });
    try {
      // A Create without the Host model proof (e.g. skipped preflight) never reaches submit.
      const command = { commandId: 'TEST-private-command', idempotencyKey: 'TEST-private-command' };
      await expect(createDesktopCapturedTeam(f.event, { ...draft, command })).rejects.toMatchObject(
        { code: 'unavailable', outcome: 'not-dispatched' }
      );
      expect(submit).not.toHaveBeenCalled();
      expect(entries.map((entry) => entry.args)).toEqual([
        ['Create check', { stage: 'create', reason: 'unavailable' }],
        [
          'Create check detail',
          {
            stage: 'create',
            reason: 'invalid-binding',
            site: 'create-request',
            elapsedMs: null,
            frames: expect.any(Array),
          },
        ],
      ]);
      expect(JSON.stringify(entries)).not.toContain('TEST-private');
    } finally {
      remove();
    }
  });

  it('keeps the original refusal when the diagnostic logger itself throws', async () => {
    const f = fixture();
    const capture = vi
      .spyOn(DesktopBackendFeature.prototype, 'captureTeamCreation')
      .mockRejectedValue(new Error('TEST original preparation failed'));
    const diagnostic = vi.spyOn(logger, 'createLogger').mockImplementation(() => {
      throw new Error('TEST diagnostic failed');
    });
    expect(await prepareDesktopCreatedTeam(f.event, context, draft.cwd)).toEqual(refusal);
    expect(diagnostic).toHaveBeenCalledExactlyOnceWith('IPC:AgentBackend');
    expect(capture).toHaveBeenCalledTimes(1);
    expect(f.invoke).not.toHaveBeenCalled();
  });
});
