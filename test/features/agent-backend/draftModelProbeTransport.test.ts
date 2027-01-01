// @vitest-environment node
import { resolve } from 'node:path';

import { PURPOSE_PROBE_MAX_MS } from '@agent-teams/legacy-agent-host/management/readiness-epoch';
import Fastify from 'fastify';
import { expect, it, vi } from 'vitest';

import {
  BackendOperationsFacade,
  registerAgentBackendHttp,
  registerAgentBackendIpc,
} from '../../../src/features/agent-backend/main';
import {
  parseBackendTeamOperation,
  parseLaunchModelPreparation,
} from '../../../src/features/agent-backend/main/adapters/input/teamOperationValues';
import { createAgentBackendBridge } from '../../../src/features/agent-backend/preload';
import { createAgentBackendHttpClient } from '../../../src/features/agent-backend/renderer';

import type {
  BackendOperationRequest,
  BackendOperationResult,
} from '../../../src/features/agent-backend/contracts';
import type { BackendOwnerRouter } from '../../../src/features/agent-backend/main';
import type { AgentBackendIpcPort } from '../../../src/features/agent-backend/preload';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';

const request: BackendOperationRequest = {
  handle: { handleId: 'TEST-original-team-owner' },
  commandId: 'TEST-original-draft-model-probe',
  operation: 'team.launch.probe.start',
  payload: {
    launchId: 'saved-model-TEST',
    rosterRevision: 'TEST-roster',
    memberId: 'draft:new-worker',
    model: '__provider_default__',
    effort: 'minimal',
    draft: {
      providerId: 'codex',
      target: { kind: 'member', name: 'new-worker' },
      workspace: resolve('TEST/desired-member-project'),
    },
  },
};

it('preserves desired provider/workspace and the original model intent through actual Main IPC/HTTP validation and projection', async () => {
  const router = {
    request: vi.fn<BackendOwnerRouter['request']>(),
    lookup: vi.fn<BackendOwnerRouter['lookup']>(),
  };
  router.request.mockResolvedValue({
    ok: true,
    value: {
      ...request.payload,
      commandId: request.commandId,
      phase: 'completed',
      ok: true,
      expiresAt: Date.now() + 60000,
      privateRecipe: { executable: '/PRIVATE/cli', environment: { TOKEN: 'PRIVATE' } },
    },
  });
  const facade = new BackendOperationsFacade(router);
  let handler!: (event: IpcMainInvokeEvent, value: unknown) => Promise<BackendOperationResult>;
  const ipc = {
    handle: vi.fn((_channel, callback) => {
      handler = callback;
    }),
    removeHandler: vi.fn(),
  } as unknown as Pick<IpcMain, 'handle' | 'removeHandler'>;
  const dispose = registerAgentBackendIpc(ipc, facade, () => true);
  const app = Fastify();
  registerAgentBackendHttp(app, facade, () => true);
  const bridge = createAgentBackendBridge({
    invoke: ((_channel: string, value: BackendOperationRequest) =>
      handler({} as IpcMainInvokeEvent, value)) as AgentBackendIpcPort['invoke'],
  });
  const http = createAgentBackendHttpClient(
    async (url, payload) => (await app.inject({ method: 'POST', url, payload })).json(),
    async () => ({ state: 'unconfigured', bindings: [] })
  );
  try {
    const projected = await bridge.invoke(request);
    expect(projected).toMatchObject({
      ok: true,
      value: { ...request.payload, commandId: request.commandId },
    });
    expect(JSON.stringify(projected)).not.toContain('PRIVATE');
    expect(await http.invoke(request)).toEqual(projected);
    expect(router.request).toHaveBeenCalledTimes(2);
    expect(router.request).toHaveBeenLastCalledWith(request.handle, {
      commandId: request.commandId,
      method: request.operation,
      payload: request.payload,
      control: false,
    });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
      for (const [phase, remainingMs, allowed] of [
        ['running', PURPOSE_PROBE_MAX_MS + 15_000, true],
        ['running', PURPOSE_PROBE_MAX_MS + 15_001, false],
        ['held', 1_815_000, true],
        ['held', 1_815_001, false],
        ['cancelled', PURPOSE_PROBE_MAX_MS + 15_000, true],
        ['cancelled', PURPOSE_PROBE_MAX_MS + 15_001, false],
        ['completed', 1_815_000, true],
        ['completed', 1_815_001, false],
      ] as const) {
        const value = {
          ...request.payload,
          commandId: request.commandId,
          phase,
          ok: phase === 'completed',
          expiresAt: 1_000_000 + remainingMs,
        };
        router.request.mockClear();
        router.request.mockResolvedValue({ ok: true, value });
        const expected = allowed
          ? { ok: true, value }
          : { ok: false, code: 'hold', outcome: 'unknown' };
        expect(await bridge.invoke(request)).toEqual(expected);
        expect(await http.invoke(request)).toEqual(expected);
        expect(router.request).toHaveBeenCalledTimes(2);
        expect(router.lookup).not.toHaveBeenCalled();
      }
    } finally {
      clock.mockRestore();
    }
    router.request.mockClear();
    for (const draft of [
      { ...request.payload.draft, executable: '/PRIVATE/cli' },
      { ...request.payload.draft, providerId: 'ambient-default' },
      { ...request.payload.draft, target: { kind: 'lead', name: 'spoofed-member' } },
      {
        ...request.payload.draft,
        target: { kind: 'member', name: 'new-worker', memberId: 'foreign' },
      },
      { ...request.payload.draft, workspace: 'relative/project' },
      { ...request.payload.draft, workspace: 'C:relative' },
      { ...request.payload.draft, workspace: '/TEST/project\rspoofed' },
      { ...request.payload.draft, workspace: '/TEST/project\nspoofed' },
    ]) {
      const malformed = { ...request, payload: { ...request.payload, draft } };
      expect(await handler({} as IpcMainInvokeEvent, malformed)).toEqual({
        ok: false,
        code: 'invalid',
        outcome: 'not-dispatched',
      });
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/agent-backend/operations',
            payload: malformed,
          })
        ).json()
      ).toEqual({ ok: false, code: 'invalid', outcome: 'not-dispatched' });
    }
    expect(router.request).not.toHaveBeenCalled();
    router.request.mockResolvedValue({ ok: false, code: 'hold', outcome: 'unknown' });
    expect(await bridge.invoke(request)).toEqual({ ok: false, code: 'hold', outcome: 'unknown' });
    expect(router.request).toHaveBeenCalledTimes(1);
    expect(router.lookup).not.toHaveBeenCalled();
    router.request.mockResolvedValue({
      ok: true,
      value: {
        source: { sourceId: 'TEST-saved-source', rosterRevision: 'TEST-roster' },
        members: [
          {
            memberId: 'TEST-lead',
            label: 'team-lead',
            role: 'lead',
            selected: {
              provider: 'codex',
              model: 'TEST-model',
              workspace: '/TEST/lead',
              workspaceInherited: true,
              capabilities: ['model'],
            },
          },
          {
            memberId: 'TEST-member',
            label: 'member',
            role: 'member',
            selected: {
              provider: 'codex',
              model: 'TEST-model',
              workspace: '/TEST/member',
              workspaceInherited: false,
              capabilities: ['model'],
            },
          },
        ],
      },
    });
    expect(
      await bridge.invoke({
        ...request,
        operation: 'team.launch.model.configuration.read',
        payload: {},
      })
    ).toMatchObject({
      ok: true,
      value: {
        members: [
          { selected: { workspaceInherited: true } },
          { selected: { workspaceInherited: false } },
        ],
      },
    });
  } finally {
    dispose();
    await app.close();
  }
});

it.each(
  process.platform === 'win32'
    ? ['C:\\TEST\\desired-member-project', 'C:/TEST/desired-member-project', '\\\\server\\share\\project']
    : ['/TEST/desired-member-project']
)('preserves the native absolute draft workspace in every model probe operation (%#)', (workspace) => {
  const selection = {
    ...request.payload,
    draft: { ...request.payload.draft, workspace },
  };
  for (const operation of [
    'team.launch.probe.start',
    'team.launch.probe.read',
    'team.launch.probe.cancel',
  ]) {
    expect(parseBackendTeamOperation(operation, selection)).toEqual(selection);
  }
  const preparation = { preparationId: 'TEST-preparation', selections: [selection] };
  expect(parseLaunchModelPreparation(preparation)).toEqual(preparation);
});

it.each(['', 'relative/project', 'C:relative', '/TEST/a\rspoof', '/TEST/a\nspoof', '/TEST/a\0spoof'])(
  'still refuses malformed draft workspaces (%#)',
  (workspace) => {
    const selection = {
      ...request.payload,
      draft: { ...request.payload.draft, workspace },
    };
    expect(() => parseBackendTeamOperation('team.launch.probe.start', selection)).toThrow();
    expect(() =>
      parseLaunchModelPreparation({ preparationId: 'TEST-preparation', selections: [selection] })
    ).toThrow();
  }
);
