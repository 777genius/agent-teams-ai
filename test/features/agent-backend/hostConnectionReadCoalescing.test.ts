// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';

import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

import { CoalescedBindingDiscovery } from '../../../src/features/agent-backend/main/application/CoalescedBindingDiscovery';
import { DesktopBackendFeature } from '../../../src/features/agent-backend/main/composition/DesktopBackendFeature';
import { fenceBindingReadsOnWrites } from '../../../src/features/agent-backend/main/composition/fenceBindingReadsOnWrites';
import { invalidateConnectionReadsOnTeamWrites } from '../../../src/features/agent-backend/renderer/coalesceConnectionReads';
import { createHostBackendRenderer } from '../../../src/features/agent-backend/renderer/createHostBackendRenderer';
import {
  createHostTeamsApi,
  hostTeamSelectionKey,
} from '../../../src/features/agent-backend/renderer/createHostTeamsApi';

import type { BackendConnectionSnapshot } from '../../../src/features/agent-backend/contracts/connections';
import type { AgentBackendApi } from '../../../src/features/agent-backend/contracts/operations';
import type { BackendRequestGuard } from '../../../src/features/agent-backend/main/application/backendBinding';
import type { BackendOperationsFacade } from '../../../src/features/agent-backend/main/adapters/input/BackendOperationsFacade';
import type { TeamsAPI } from '../../../src/shared/types/api';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const TEST_PROCESS_REF = `p1:TEST:${'a'.repeat(64)}`;

type Pending = ReturnType<typeof deferred<BackendConnectionSnapshot>>;

const snapshot = (label: string): BackendConnectionSnapshot => ({
  state: 'ready',
  bindings: [{ handle: { handleId: 'TEST-A' }, label, members: [] }],
});

function rendererFixture(extra: Partial<AgentBackendApi> = {}) {
  const pending: Pending[] = [];
  const source: AgentBackendApi = {
    ...extra,
    getConnections: vi.fn(() => {
      const read = deferred<BackendConnectionSnapshot>();
      pending.push(read);
      return read.promise;
    }),
    invoke: vi.fn(() =>
      Promise.resolve({ ok: true, value: {} })
    ) as unknown as AgentBackendApi['invoke'],
  };
  // Every call captures its own scope, so one caller's cancellation is observable alone.
  const scopes: boolean[] = [];
  const capture = () => {
    const index = scopes.push(true) - 1;
    return () => scopes[index] === true;
  };
  const adapter = createHostBackendRenderer({} as TeamsAPI, source, capture);
  const observe = () => {
    const scope = scopes.length;
    return { scope, read: adapter.backend.observeConnections!() };
  };
  return { backend: adapter.backend, source, pending, scopes, observe };
}

describe('coalesced renderer connection observation', () => {
  it('joins concurrent observers into one request and gives each joiner its own copy', async () => {
    const f = rendererFixture();
    const first = f.observe().read;
    const second = f.observe().read;
    expect(f.source.getConnections).toHaveBeenCalledTimes(1);
    f.pending[0].resolve(snapshot('A'));
    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual(snapshot('A'));
    expect(b).toEqual(a);
    expect(b).not.toBe(a);
    // No result cache: an observation after settlement is a fresh request.
    void f.observe().read;
    expect(f.source.getConnections).toHaveBeenCalledTimes(2);
  });

  it('never joins a plain getConnections read, which actions and post-read checks use', () => {
    const f = rendererFixture();
    void f.observe().read;
    void f.backend.getConnections();
    void f.backend.getConnections();
    expect(f.source.getConnections).toHaveBeenCalledTimes(3);
    // A fresh read is itself joinable by later observers.
    void f.observe().read;
    expect(f.source.getConnections).toHaveBeenCalledTimes(3);
  });

  it('never hands the starter failure to a joiner and never reuses a failed read', async () => {
    const f = rendererFixture();
    const starter = f.observe().read;
    const joiner = f.observe().read;
    f.pending[0].reject(new Error('TEST starter transport failure'));
    await expect(starter).rejects.toThrow('TEST starter transport failure');
    await vi.waitFor(() => expect(f.source.getConnections).toHaveBeenCalledTimes(2));
    f.pending[1].resolve(snapshot('own'));
    await expect(joiner).resolves.toEqual(snapshot('own'));
    const later = f.observe().read;
    expect(f.source.getConnections).toHaveBeenCalledTimes(3);
    f.pending[2].resolve(snapshot('later'));
    await expect(later).resolves.toEqual(snapshot('later'));
  });

  it("never hands an observer another caller's hold snapshot", async () => {
    const f = rendererFixture();
    const first = f.observe().read;
    const second = f.observe().read;
    const hold: BackendConnectionSnapshot = { state: 'hold', bindings: [] };
    f.pending[0].resolve(hold);
    await expect(first).resolves.toEqual(hold);
    await vi.waitFor(() => expect(f.source.getConnections).toHaveBeenCalledTimes(2));
    f.pending[1].resolve(snapshot('own'));
    await expect(second).resolves.toEqual(snapshot('own'));
  });

  it('keeps the shared request for other callers when one caller is cancelled', async () => {
    const f = rendererFixture();
    const starter = f.observe();
    const joiner = f.observe().read;
    f.scopes[starter.scope] = false;
    f.pending[0].resolve(snapshot('shared'));
    await expect(starter.read).rejects.toThrow('Team context changed');
    await expect(joiner).resolves.toEqual(snapshot('shared'));
    expect(f.source.getConnections).toHaveBeenCalledTimes(1);
  });

  it('does not join a read started under a context that is no longer current', async () => {
    const f = rendererFixture();
    const stale = f.observe();
    void stale.read.catch(() => undefined);
    f.scopes[stale.scope] = false;
    const fresh = f.observe().read;
    expect(f.source.getConnections).toHaveBeenCalledTimes(2);
    f.pending[1].resolve(snapshot('new context'));
    await expect(fresh).resolves.toEqual(snapshot('new context'));
  });

  it.each(['message.send', 'team.roster.read'] as const)(
    'starts a fresh connection read during and after %s',
    async (operation) => {
      const f = rendererFixture();
      const before = f.observe().read;
      const action = deferred<Awaited<ReturnType<AgentBackendApi['invoke']>>>();
      vi.mocked(f.source.invoke).mockReturnValueOnce(action.promise);
      const send = f.backend.invoke({
        handle: { handleId: 'TEST-A' },
        commandId: 'TEST-send',
        operation,
        payload: {},
      } as never);
      const during = f.observe().read;
      expect(f.source.getConnections).toHaveBeenCalledTimes(2);
      action.resolve({ ok: true, value: {} } as never);
      await send;
      const after = f.observe().read;
      expect(f.source.getConnections).toHaveBeenCalledTimes(3);
      f.pending.forEach((read, index) => read.resolve(snapshot(String(index))));
      await expect(before).resolves.toEqual(snapshot('0'));
      await expect(during).resolves.toEqual(snapshot('1'));
      await expect(after).resolves.toEqual(snapshot('2'));
    }
  );

  it.each(['retainedLegacyLaunch', 'stoppedImport'] as const)(
    'fences observers around a %s write',
    async (method) => {
      const write = deferred<never>();
      const f = rendererFixture({ [method]: vi.fn(() => write.promise) });
      void f.observe().read;
      const running = (f.backend[method] as (request: unknown) => Promise<unknown>)({});
      void f.observe().read;
      expect(f.source.getConnections).toHaveBeenCalledTimes(2);
      write.resolve({ ok: true } as never);
      await running;
      void f.observe().read;
      expect(f.source.getConnections).toHaveBeenCalledTimes(3);
    }
  );

  it('keeps observers coalesced while a read-only operation runs', async () => {
    const f = rendererFixture();
    void f.observe().read;
    await f.backend.invoke({
      handle: { handleId: 'TEST-A' },
      commandId: 'TEST-read',
      operation: 'team.changes.read',
      payload: {},
    } as never);
    void f.observe().read;
    expect(f.source.getConnections).toHaveBeenCalledTimes(1);
  });

  it.each<[string, (api: TeamsAPI, key: string) => Promise<unknown>]>([
    ['killProcess', (api, key) => api.killProcess(key, 1, { processRef: TEST_PROCESS_REF })],
    ['updateTaskStatus', (api, key) => api.updateTaskStatus(key, 'TEST-task', 'pending')],
    ['deleteTeam', (api, key) => api.deleteTeam(key)],
  ])('%s resolves its Host target from a fresh read, never an observation', async (_name, act) => {
    // The observed snapshot predates the binding, so only a fresh read can find the Team.
    const backend = {
      observeConnections: vi.fn(() => Promise.resolve({ state: 'ready', bindings: [] })),
      getConnections: vi.fn(() => Promise.resolve(snapshot('fresh'))),
      invoke: vi.fn(() => Promise.resolve({ ok: false, code: 'TEST', outcome: 'not-dispatched' })),
    };
    const api = createHostTeamsApi({} as TeamsAPI, backend as unknown as AgentBackendApi);
    await act(api, hostTeamSelectionKey('TEST-A')).catch(() => undefined);
    expect(backend.observeConnections).not.toHaveBeenCalled();
    expect(backend.invoke).toHaveBeenCalledWith(
      expect.objectContaining({ handle: expect.objectContaining({ handleId: 'TEST-A' }) })
    );
  });

  it('treats a Team write as an action boundary and keeps read methods untouched', async () => {
    const invalidate = vi.fn();
    const created = deferred<unknown>();
    const list = vi.fn(() => Promise.resolve([]));
    const addMember = vi.fn(() => Promise.resolve());
    const teams = invalidateConnectionReadsOnTeamWrites(
      {
        createTeam: vi.fn(() => created.promise),
        list,
        definitionEdits: { addMember },
      } as unknown as TeamsAPI,
      invalidate
    );
    expect(teams.createTeam).toBe(teams.createTeam);
    expect(teams.list).toBe(list);
    const create = teams.createTeam({} as never);
    expect(invalidate).toHaveBeenCalledTimes(1);
    created.resolve({});
    await create;
    expect(invalidate).toHaveBeenCalledTimes(2);
    await teams.list();
    expect(invalidate).toHaveBeenCalledTimes(2);
    await teams.definitionEdits!.addMember('TEST-team', {} as never);
    expect(addMember).toHaveBeenCalledOnce();
    expect(invalidate).toHaveBeenCalledTimes(4);
  });
});

function mainFixture() {
  const pending: Pending[] = [];
  const guards: (BackendRequestGuard | undefined)[] = [];
  const source = {
    discoverBindings: vi.fn((_contextId: string, guard?: BackendRequestGuard) => {
      guards.push(guard);
      const read = deferred<BackendConnectionSnapshot>();
      pending.push(read);
      return read.promise;
    }),
  };
  return { reads: new CoalescedBindingDiscovery(source), source, pending, guards };
}

describe('coalesced main binding discovery', () => {
  it('joins read-only observers per context and keeps renderer discoveries fresh', async () => {
    const f = mainFixture();
    const starter = f.reads.discover('TEST-context', { isCurrent: () => true });
    const observer = f.reads.observe('TEST-context', { isCurrent: () => true });
    void f.reads.observe('TEST-other', { isCurrent: () => true });
    void f.reads.discover('TEST-context', { isCurrent: () => true });
    expect(f.source.discoverBindings).toHaveBeenCalledTimes(3);
    f.pending[0].resolve(snapshot('A'));
    const [a, b] = await Promise.all([starter, observer]);
    expect(b).toEqual(a);
    expect(b).not.toBe(a);
  });

  it('keeps the shared discovery current while any joined caller is current', async () => {
    const f = mainFixture();
    let starterCurrent = true;
    const starter = f.reads.observe('TEST-context', { isCurrent: () => starterCurrent });
    const joiner = f.reads.observe('TEST-context', { isCurrent: () => true });
    starterCurrent = false;
    expect(f.guards[0]?.isCurrent()).toBe(true);
    f.pending[0].resolve(snapshot('shared'));
    await expect(starter).rejects.toThrow();
    await expect(joiner).resolves.toEqual(snapshot('shared'));
    expect(f.source.discoverBindings).toHaveBeenCalledTimes(1);
  });

  it('applies the joined caller guard to its own result only', async () => {
    const f = mainFixture();
    let joinerCurrent = true;
    const starter = f.reads.discover('TEST-context', { isCurrent: () => true });
    const joiner = f.reads.observe('TEST-context', { isCurrent: () => joinerCurrent });
    joinerCurrent = false;
    f.pending[0].resolve(snapshot('shared'));
    await expect(joiner).rejects.toThrow();
    await expect(starter).resolves.toEqual(snapshot('shared'));
  });

  it('gives a joiner its own discovery when the shared one fails, without poisoning later reads', async () => {
    const f = mainFixture();
    const starter = f.reads.observe('TEST-context', { isCurrent: () => true });
    const joiner = f.reads.observe('TEST-context', { isCurrent: () => true });
    f.pending[0].reject(new Error('TEST forbidden'));
    await expect(starter).rejects.toThrow('TEST forbidden');
    await vi.waitFor(() => expect(f.source.discoverBindings).toHaveBeenCalledTimes(2));
    f.pending[1].resolve(snapshot('own'));
    await expect(joiner).resolves.toEqual(snapshot('own'));
    void f.reads.observe('TEST-context', { isCurrent: () => true });
    expect(f.source.discoverBindings).toHaveBeenCalledTimes(3);
  });

  it("never hands a joiner another caller's hold snapshot", async () => {
    const f = mainFixture();
    const starter = f.reads.observe('TEST-context', { isCurrent: () => true });
    const joiner = f.reads.observe('TEST-context', { isCurrent: () => true });
    const hold: BackendConnectionSnapshot = { state: 'hold', bindings: [] };
    f.pending[0].resolve(hold);
    await expect(starter).resolves.toEqual(hold);
    await vi.waitFor(() => expect(f.source.discoverBindings).toHaveBeenCalledTimes(2));
    f.pending[1].resolve(snapshot('own'));
    await expect(joiner).resolves.toEqual(snapshot('own'));
  });

  it('fences observers around every facade write but not around reads', async () => {
    const f = mainFixture();
    const write = deferred<unknown>();
    const invoke = vi.fn((value: unknown) =>
      (value as { operation?: string } | null)?.operation === 'team.launch.start'
        ? write.promise
        : Promise.resolve({ ok: true })
    );
    const facade = fenceBindingReadsOnWrites(
      { invoke } as unknown as BackendOperationsFacade,
      f.reads
    );
    void f.reads.observe('TEST-context');
    await facade.invoke({ operation: 'team.changes.read' });
    void f.reads.observe('TEST-context');
    expect(f.source.discoverBindings).toHaveBeenCalledTimes(1);
    const launch = facade.invoke({ operation: 'team.launch.start' });
    void f.reads.observe('TEST-context');
    expect(f.source.discoverBindings).toHaveBeenCalledTimes(2);
    write.resolve({ ok: true });
    await launch;
    void f.reads.observe('TEST-context');
    expect(f.source.discoverBindings).toHaveBeenCalledTimes(3);
    // Malformed requests are treated as writes.
    await facade.invoke(null);
    void f.reads.observe('TEST-context');
    expect(f.source.discoverBindings).toHaveBeenCalledTimes(4);
  });
});

describe('read coalescing wiring', () => {
  it('fences coalesced discovery around writes of the composed Desktop facade', async () => {
    const feature = new DesktopBackendFeature({
      descriptor: null,
      bindingDirectory: join(tmpdir(), 'TEST-unused-bindings'),
    });
    const invalidate = vi.spyOn(feature.bindingReads, 'invalidate');
    await feature.facade.invoke({ operation: 'team.launch.start' });
    expect(invalidate).toHaveBeenCalledTimes(2);
    invalidate.mockClear();
    await feature.facade.invoke({ operation: 'team.changes.read' });
    expect(invalidate).not.toHaveBeenCalled();
    await feature.shutdown();
  });

  it('fences coalesced discovery around Main original-outcome reads', async () => {
    const feature = new DesktopBackendFeature({
      descriptor: null,
      bindingDirectory: join(tmpdir(), 'TEST-unused-bindings'),
    });
    const invalidate = vi.spyOn(feature.bindingReads, 'invalidate');
    // A purge lookup can retire the Team on the Host, so even a refused read ends the shared one.
    await expect(
      feature.originalTeamOperations.read({
        ownerResourceRef: 'TEST-owner',
        contextId: 'TEST-context',
        commandId: 'TEST-command',
        method: 'team.lifecycle.purge.lookup',
        payload: {},
        handle: { handleId: 'TEST-handle' },
      })
    ).rejects.toThrow();
    expect(invalidate).toHaveBeenCalledTimes(2);
    await feature.shutdown();
  });

  it('hands the Main attention poll an observing Host read', async () => {
    // Importing main/index would boot Electron, so only its fixed wiring expression is evaluated.
    const source = ts.createSourceFile(
      'index.ts',
      await readFile(resolve('src/main/index.ts'), 'utf8'),
      ts.ScriptTarget.Latest,
      true
    );
    const wiring: ts.Expression[] = [];
    const visit = (node: ts.Node): void => {
      const [options] = ts.isCallExpression(node) ? node.arguments : [];
      if (
        ts.isCallExpression(node) &&
        node.expression.getText(source) === 'createUserAttentionFeature' &&
        options &&
        ts.isObjectLiteralExpression(options)
      )
        for (const property of options.properties)
          if (ts.isPropertyAssignment(property) && property.name.getText(source) === 'captureHost')
            wiring.push(property.initializer);
      ts.forEachChild(node, visit);
    };
    visit(source);
    expect(wiring).toHaveLength(1);
    const scope = { TEST: 'scope' };
    const doubles = {
      observeHostTeamReads: vi.fn(() => 'observed'),
      captureHostTeamReads: vi.fn(() => 'captured'),
      captureDesktopAgentBackendHttpScope: () => scope,
    };
    // Evaluates only the fixed repository wiring expression against doubles, never external input.
    // eslint-disable-next-line sonarjs/code-eval
    const captureHost = runInNewContext(`(${wiring[0].getText(source)})`, doubles) as () => unknown;
    expect(captureHost()).toBe('observed');
    expect(doubles.observeHostTeamReads).toHaveBeenCalledExactlyOnceWith(scope);
    expect(doubles.captureHostTeamReads).not.toHaveBeenCalled();
  });
});
