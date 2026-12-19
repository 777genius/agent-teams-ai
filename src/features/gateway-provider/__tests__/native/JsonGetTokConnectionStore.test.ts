import { promises as fs } from 'node:fs';
import { dirname, join } from 'node:path';
import { setImmediate } from 'node:timers/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { JsonGetTokConnectionStore } from '../../main/infrastructure/JsonGetTokConnectionStore';

import { deferred, fixture } from './fixtures';

import type {
  GetTokLocalState,
  GetTokRecipientOperation,
} from '../../main/infrastructure/JsonGetTokConnectionStore';

// Directory open/fsync is not portable on Windows. Inject at the strict
// persistence boundary without depending on a real directory handle.
function directorySyncHandle(sync: () => Promise<void>): Awaited<ReturnType<typeof fs.open>> {
  return { sync, close: async () => undefined } as Awaited<ReturnType<typeof fs.open>>;
}

const fixtures: Awaited<ReturnType<typeof fixture>>[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const f of fixtures.splice(0)) await f.close();
});

describe('GetTok receipt durability before remote mutations', () => {
  it('confirms a new receipt directory in its parent before allowing mutations', async () => {
    const f = await fixture();
    fixtures.push(f);
    const file = join(f.directory, 'new-receipts', 'connection.json');
    const store = new JsonGetTokConnectionStore(file);
    const failure = Object.assign(new Error('synthetic parent directory synchronization failure'), {
      code: 'EIO',
    });
    let unavailable = true;
    const filesystemOpen = fs.open.bind(fs);
    const open = vi.fn<typeof fs.open>(async (path, flags, mode) => {
      if (String(path) === f.directory)
        throw Object.assign(new Error('synthetic unsupported directory open'), { code: 'EISDIR' });
      return filesystemOpen(path, flags, mode);
    });
    vi.spyOn(fs, 'open').mockImplementation(async (path, flags, mode) => {
      if (String(path) === f.directory)
        return directorySyncHandle(async () => {
          if (unavailable) throw failure;
        });
      return open(path, flags, mode);
    });
    const change = vi.fn((state: GetTokLocalState) => {
      state.enrollment = { attemptId: 'new-enrollment', phase: 'exchanging' };
    });

    await expect(store.mutate(change)).rejects.toBe(failure);
    expect(change).not.toHaveBeenCalled();
    await expect(store.read()).rejects.toBe(failure);
    await expect(fs.stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(open.mock.calls.some(([path]) => String(path) === f.directory)).toBe(false);

    unavailable = false;
    await store.mutate(change);
    const confirmed = await new JsonGetTokConnectionStore(file).read();
    expect(change).toHaveBeenCalledOnce();
    expect(confirmed.installationId).toBe((await store.read()).installationId);
    expect(confirmed.enrollment).toMatchObject({
      attemptId: 'new-enrollment',
      phase: 'exchanging',
    });
    expect(open.mock.calls.some(([path]) => String(path) === f.directory)).toBe(false);
  });

  it('does not persist a recipient dispatch receipt after the final owner check fails', async () => {
    const f = await fixture();
    fixtures.push(f);
    await f.connect();
    const before = await f.store.read();
    const assertCurrent = vi.fn(() => {
      throw new Error('renderer no longer owns the recipient operation');
    });

    await expect(
      f.store.mutate(
        (state) => {
          state.recipients['owner-fenced-operation'] = {
            bindingId: 'owner-fenced-operation',
            operationId: 'owner-fenced-operation-id',
            expectedRevision: 0,
            accountId: '1',
            grantId: 'grant-1',
            request: {
              teamName: 'alpha',
              memberName: 'owner-fenced-member',
              modelId: 'test-model',
              groupId: '1',
              subscriptionId: '10',
              runtimeId: 'opencode',
            },
            phase: 'pending',
            dispatchState: 'not_dispatched',
          };
        },
        { assertCurrent }
      )
    ).rejects.toThrow('renderer no longer owns the recipient operation');

    expect(assertCurrent).toHaveBeenCalled();
    expect((await f.store.read()).recipients).toEqual(before.recipients);
  });

  it('prunes only terminal receipts when a confirmed withdrawal reaches the hard size cap', async () => {
    const f = await fixture();
    fixtures.push(f);
    await f.connect();
    await f.store.mutate(
      (state) => {
        state.connections['grant-2'] = { accountId: '2', revision: 1 };
        for (let index = 0; index < 3350; index++) {
          const id = `binding-${index}`;
          const retained = index === 3349;
          state.recipients[id] = {
            bindingId: id,
            operationId: `operation-${index}`,
            expectedRevision: 0,
            accountId: retained ? '2' : '1',
            grantId: retained ? 'grant-2' : 'grant-1',
            request: {
              teamName: 'alpha',
              memberName: `lead-${index}`,
              modelId: 'test-model',
              groupId: '1',
              subscriptionId: '10',
              runtimeId: 'opencode',
            },
            phase: retained ? 'pending' : 'bound',
            ...(retained ? {} : { revision: 1, keyId: '100' }),
          };
        }
      },
      { terminal: true }
    ); // Valid legacy near-cap fixture; ordinary admission is capped lower.
    await f.controller.disconnect('1');
    const local = await f.store.read();
    expect(local.currentGrantId).toBeUndefined();
    expect(local.connections['grant-1']).toMatchObject({
      revoked: true,
      revocationPending: false,
    });
    // Retiring grant-1 cannot delete an unresolved receipt from another grant.
    expect(Object.keys(local.recipients)).toEqual(['binding-3349']);
    expect(local.recipients['binding-3349']).toMatchObject({
      grantId: 'grant-2',
      phase: 'pending',
    });
    expect(f.client.revoke).toHaveBeenCalledExactlyOnceWith('fixture-access-grant-1');
    expect(f.secrets.size).toBe(0);
  });

  it('rejects a new pending receipt that fits on disk but cannot fit its completion', async () => {
    const f = await fixture();
    fixtures.push(f);
    await f.connect();
    const pending: GetTokRecipientOperation = {
      bindingId: 'pending',
      operationId: 'operation-pending',
      expectedRevision: 0,
      accountId: '1',
      grantId: 'grant-1',
      request: {
        teamName: 'alpha',
        memberName: 'pending',
        modelId: 'test-model',
        groupId: '1',
        subscriptionId: '10',
        runtimeId: 'opencode',
      },
      phase: 'pending',
      dispatchState: 'not_dispatched',
    };
    const cap = 1024 * 1024 - 64 * 1024;
    await f.store.mutate((state) => {
      let remaining =
        cap -
        Buffer.byteLength(
          JSON.stringify({ ...state, recipients: { ...state.recipients, pending } })
        );
      for (let index = 0; ; index++) {
        const id = `binding-${index}`;
        const receipt: GetTokRecipientOperation = {
          ...pending,
          bindingId: id,
          operationId: `operation-${index}`,
          phase: 'bound',
          keyId: '100',
          revision: 1,
        };
        const bytes = Buffer.byteLength(JSON.stringify({ [id]: receipt })) - 1;
        if (bytes > remaining) break;
        state.recipients[id] = receipt;
        remaining -= bytes;
      }
    });
    const before = await f.store.read();
    expect(
      Buffer.byteLength(
        JSON.stringify({ ...before, recipients: { ...before.recipients, pending } })
      )
    ).toBeLessThanOrEqual(cap);
    await expect(
      f.store.mutate((state) => {
        state.recipients.pending = pending;
      })
    ).rejects.toThrow('Agent Teams AI subscription state exceeds its limit.');
    expect((await f.store.read()).recipients.pending).toBeUndefined();

    await f.store.mutate((state) => {
      for (const id of Object.keys(state.recipients).slice(0, 10)) delete state.recipients[id];
      state.recipients.pending = pending;
    });
    await f.store.mutate((state) => {
      state.recipients.pending.dispatchState = 'may_have_dispatched';
      state.recipients.pending.keyId = '9'.repeat(64);
      state.recipients.pending.revision = Number.MAX_SAFE_INTEGER;
    });
    await f.store.mutate((state) => {
      state.recipients.pending.gatewayUsageRef = 'x'.repeat(256);
      state.recipients.pending.phase = 'bound';
    });
    expect((await f.store.read()).recipients.pending.phase).toBe('bound');
  });

  it('reserves enough room to disconnect after many retained participant receipts', async () => {
    const f = await fixture();
    fixtures.push(f);
    await f.connect();
    const makeReceipt = (index: number) => ({
      bindingId: `binding-${index}`,
      operationId: `operation-${index}`,
      expectedRevision: 0,
      accountId: '1',
      grantId: 'grant-1',
      request: {
        teamName: 'alpha',
        memberName: `lead-${index}`,
        modelId: 'test-model',
        groupId: '1',
        subscriptionId: '10',
        runtimeId: 'opencode' as const,
      },
      phase: 'bound' as const,
      revision: 1,
      keyId: '100',
    });
    await f.store.mutate((state) => {
      for (let index = 0; index < 3140; index++)
        state.recipients[`binding-${index}`] = makeReceipt(index);
    });
    const filename = join(f.directory, 'connection.json');
    const bytes = Buffer.byteLength(await fs.readFile(filename));
    expect(bytes).toBeGreaterThan(970_000);
    expect(bytes).toBeLessThan(1024 * 1024 - 64 * 1024);
    await expect(
      f.store.mutate((state) => {
        for (let index = 3140; index < 3170; index++)
          state.recipients[`binding-${index}`] = makeReceipt(index);
      })
    ).rejects.toThrow('Agent Teams AI subscription state exceeds its limit.');
    // Closing one grant can lengthen all of its terminal receipt states.
    // That bounded, already-authorized withdrawal must still reach the server.
    await f.controller.disconnect('1');
    const local = await f.store.read();
    expect(local.currentGrantId).toBeUndefined();
    expect(local.connections['grant-1']).toMatchObject({
      revoked: true,
      revocationPending: false,
    });
    expect(local.recipients['binding-3139'].phase).toBe('revoked');
    expect(f.client.revoke).toHaveBeenCalledExactlyOnceWith('fixture-access-grant-1');
    expect(f.secrets.size).toBe(0);
    expect(Buffer.byteLength(await fs.readFile(filename))).toBeLessThanOrEqual(1024 * 1024);
  });

  it('reserves pending allocation completion separately from withdrawal capacity', async () => {
    const f = await fixture();
    fixtures.push(f);
    await f.connect();
    const cap = 1024 * 1024 - 64 * 1024;
    const receipt = (index: number) => ({
      bindingId: `pending-${index}`,
      operationId: `operation-${index}`,
      expectedRevision: 0,
      accountId: '1',
      grantId: 'grant-1',
      request: {
        teamName: 'alpha',
        memberName: `lead-${index}`,
        modelId: 'test-model',
        groupId: '1',
        subscriptionId: '10',
        runtimeId: 'opencode' as const,
      },
      phase: 'pending' as const,
      dispatchState: 'not_dispatched' as const,
    });
    const baseline = await f.store.read();
    let rawBytes = Buffer.byteLength(JSON.stringify(baseline));
    const pending: typeof baseline.recipients = {};
    for (let index = 0; ; index++) {
      const next = receipt(index);
      const size =
        Buffer.byteLength(JSON.stringify(next.bindingId)) +
        Buffer.byteLength(JSON.stringify(next)) +
        2;
      if (rawBytes + size > cap) break;
      pending[next.bindingId] = next;
      rawBytes += size;
    }
    expect(Buffer.byteLength(JSON.stringify({ ...baseline, recipients: pending }))).toBeLessThan(
      cap
    );
    await expect(
      f.store.mutate((state) => {
        state.recipients = pending;
      })
    ).rejects.toThrow('Agent Teams AI subscription state exceeds its limit.');
    expect((await f.store.read()).recipients).toEqual(baseline.recipients);

    const next = receipt(0);
    await f.store.mutate((state) => {
      state.recipients[next.bindingId] = next;
    });
    await f.store.mutate((state) => {
      Object.assign(state.recipients[next.bindingId], {
        phase: 'bound',
        dispatchState: 'may_have_dispatched',
        keyId: '9'.repeat(64),
        revision: Number.MAX_SAFE_INTEGER,
        gatewayUsageRef: 'f'.repeat(64),
      });
    });
    expect((await f.store.read()).recipients[next.bindingId].phase).toBe('bound');
  });

  it('keeps refresh-intent headroom available to an admitted near-cap grant', async () => {
    const f = await fixture();
    fixtures.push(f);
    await f.connect();
    const baseline = await f.store.read();
    const target = 1024 * 1024 - 64 * 1024 - 20;
    const recipients: typeof baseline.recipients = {};
    let bytes = Buffer.byteLength(JSON.stringify({ ...baseline, recipients }));
    let last = '';
    for (let index = 0; ; index++) {
      const id = `refresh-bound-${index}`;
      const receipt = {
        bindingId: id,
        operationId: `refresh-operation-${index}`,
        expectedRevision: 0,
        accountId: '1',
        grantId: 'grant-1',
        request: {
          teamName: 'alpha',
          memberName: `member-${index}`,
          modelId: 'test-model',
          groupId: '1',
          subscriptionId: '10',
          runtimeId: 'opencode' as const,
        },
        phase: 'bound' as const,
        keyId: '100',
        revision: 1,
      };
      const size =
        Buffer.byteLength(JSON.stringify(id)) +
        Buffer.byteLength(JSON.stringify(receipt)) +
        (index === 0 ? 1 : 2);
      if (bytes + size > target) break;
      recipients[id] = receipt;
      bytes += size;
      last = id;
    }
    let remaining = target - bytes;
    for (const [field, limit] of [
      ['modelId', 256],
      ['teamName', 160],
      ['memberName', 160],
    ] as const) {
      const request = recipients[last].request;
      const count = Math.min(remaining, limit - request[field].length);
      request[field] += 'x'.repeat(count);
      remaining -= count;
    }
    expect(remaining).toBe(0);
    expect(Buffer.byteLength(JSON.stringify({ ...baseline, recipients }))).toBe(target);

    await f.store.mutate(
      (state) => {
        state.recipients = recipients;
      },
      { terminal: true }
    );
    await f.store.mutate(
      (state) => {
        state.connections['grant-1'].refreshUnknown = true;
        state.connections['grant-1'].refreshAttemptId = 'a'.repeat(36);
      },
      { refreshIntent: true }
    );

    expect((await f.store.read()).connections['grant-1']).toMatchObject({
      refreshUnknown: true,
      refreshAttemptId: 'a'.repeat(36),
    });
  });

  it('retains admitted completion capacity when terminal cleanup uses the withdrawal reserve', async () => {
    const f = await fixture();
    fixtures.push(f);
    await f.connect();
    const baseline = await f.store.read();
    baseline.connections['grant-2'] = { accountId: '2', revision: 1, revocationPending: true };
    const pending = {
      bindingId: 'pending',
      operationId: 'operation-pending',
      expectedRevision: 0,
      accountId: '1',
      grantId: 'grant-1',
      request: {
        teamName: 'alpha',
        memberName: 'lead',
        modelId: 'test-model',
        groupId: '1',
        subscriptionId: '10',
        runtimeId: 'opencode' as const,
      },
      phase: 'pending' as const,
      dispatchState: 'not_dispatched' as const,
    };
    const completion = {
      ...pending,
      dispatchState: 'may_have_dispatched' as const,
      keyId: '9'.repeat(64),
      revision: Number.MAX_SAFE_INTEGER,
      // A lone surrogate is a valid non-control text unit and escapes to six JSON bytes.
      gatewayUsageRef: '\ud800'.repeat(256),
    };
    expect(completion.gatewayUsageRef).toHaveLength(256);
    expect(Buffer.byteLength(JSON.stringify(completion.gatewayUsageRef))).toBe(6 * 256 + 2);
    const reserve =
      Buffer.byteLength(JSON.stringify(completion)) - Buffer.byteLength(JSON.stringify(pending));
    const target = 1024 * 1024 - 64 * 1024 - reserve - 1;
    const recipients: typeof baseline.recipients = { pending };
    let bytes = Buffer.byteLength(JSON.stringify({ ...baseline, recipients }));
    let last = '';
    for (let i = 0; ; i++) {
      const id = `bound-${i}`;
      const receipt = {
        ...pending,
        bindingId: id,
        operationId: `operation-${i}`,
        request: { ...pending.request, memberName: `member-${i}` },
        phase: 'bound' as const,
        keyId: '100',
        revision: 1,
      };
      const size =
        Buffer.byteLength(JSON.stringify(id)) + Buffer.byteLength(JSON.stringify(receipt)) + 2;
      if (bytes + size > target) break;
      recipients[id] = receipt;
      bytes += size;
      last = id;
    }
    // Fill the final partial receipt using valid bounded fields, without changing
    // the pending operation or inventing extra persisted fields.
    let remaining = target - bytes;
    for (const [field, limit] of [
      ['modelId', 256],
      ['teamName', 160],
      ['memberName', 160],
    ] as const) {
      const request = recipients[last].request;
      const count = Math.min(remaining, limit - request[field].length);
      request[field] += 'x'.repeat(count);
      remaining -= count;
    }
    expect(remaining).toBe(0);
    expect(Buffer.byteLength(JSON.stringify({ ...baseline, recipients }))).toBe(target);
    // A valid near-cap legacy state, or state after other terminal withdrawals.
    await f.store.mutate((state) => {
      state.connections['grant-2'] = { accountId: '2', revision: 1, revocationPending: true };
      state.recipients = recipients;
    });
    // A confirmed withdrawal of a different, former grant consumes only a
    // small part of its reserved room while this accepted allocation is pending.
    await f.store.mutate(
      (state) => {
        state.connections['grant-2'].revoked = true;
        state.connections['grant-2'].revocationPending = false;
      },
      { terminal: true }
    );
    await f.store.mutate((state) => {
      Object.assign(state.recipients.pending, { ...completion, phase: 'bound' });
    });
    const completedState = await f.store.read();
    expect(completedState.recipients.pending).toMatchObject({
      phase: 'bound',
      keyId: completion.keyId,
      revision: completion.revision,
      gatewayUsageRef: completion.gatewayUsageRef,
    });
    expect(Buffer.byteLength(JSON.stringify(completedState))).toBeGreaterThan(
      1024 * 1024 - 64 * 1024
    );
    await expect(
      f.store.mutate((state) => {
        state.recipients.extra = { ...pending, bindingId: 'extra', operationId: 'operation-extra' };
      })
    ).rejects.toThrow('Agent Teams AI subscription state exceeds its limit.');
  });

  it('leaves authorization recoverable when cancellation cannot confirm a failed exchange receipt', async () => {
    const f = await fixture();
    fixtures.push(f);
    await f.connect();
    const completed = deferred<void>();
    const callback = f.callback.getMockImplementation()!;
    f.callback.mockImplementationOnce(async () => ({
      ...(await callback()),
      close: () => {
        completed.resolve();
        return undefined;
      },
    }));
    await f.controller.signIn();
    const failure = Object.assign(new Error('synthetic canceled enrollment directory failure'), {
      code: 'EIO',
    });
    const entered = deferred<void>();
    const release = deferred<void>();
    let unavailable = true;
    const open = fs.open.bind(fs);
    vi.spyOn(fs, 'open').mockImplementation(async (path, flags, mode) => {
      if (String(path) === f.directory)
        return directorySyncHandle(async () => {
          if (unavailable) {
            entered.resolve();
            await release.promise;
            if (unavailable) throw failure;
          }
        });
      return open(path, flags, mode);
    });
    f.callbacks[0].resolve('synthetic-never-dispatched-canceled-code');
    await entered.promise;
    const canceled = f.controller.cancelSignIn();
    release.resolve();
    await expect(canceled).rejects.toBe(failure);
    try {
      expect(f.controller.snapshot().phase).not.toBe('authorizing');
      expect(f.client.exchange).not.toHaveBeenCalled();
      expect(f.client.revoke).not.toHaveBeenCalled();
    } finally {
      unavailable = false;
      await completed.promise;
      await f.controller.refresh().catch(() => undefined);
    }
    await f.controller.refresh();
    await f.controller.signIn();
    expect(f.controller.snapshot().phase).toBe('authorizing');
    expect(f.client.begin).toHaveBeenCalledTimes(2);
    await f.controller.cancelSignIn();
    f.callbacks[1].reject(new Error('synthetic recovered browser canceled'));
    expect((await f.store.read()).currentGrantId).toBe('grant-1');
    expect(f.client.exchange).not.toHaveBeenCalled();
  });

  it('serializes a fresh confirmation with another owner withdrawal', async () => {
    const f = await fixture();
    fixtures.push(f);
    await f.connect();
    const file = join(f.directory, 'connection.json');
    const fresh = new JsonGetTokConnectionStore(file);
    const loader = fresh as unknown as { load(): ReturnType<typeof fresh.read> };
    const load = loader.load.bind(fresh);
    const captured = deferred<void>();
    const release = deferred<void>();
    vi.spyOn(loader, 'load').mockImplementationOnce(async () => {
      const local = await load();
      captured.resolve();
      await release.promise;
      return local;
    });
    const confirming = fresh.read();
    await captured.promise;
    const withdrawal = f.store.mutate((local) => {
      local.connections['grant-1'].revision = 2;
      local.connections['grant-1'].revocationPending = true;
      delete local.currentGrantId;
    });
    try {
      await setImmediate();
    } finally {
      release.resolve();
    }
    const confirmed = await confirming;
    expect(confirmed.currentGrantId).toBe('grant-1');
    expect(confirmed.connections['grant-1'].revision).toBe(1);
    await withdrawal;
    const committed = JSON.parse(await fs.readFile(file, 'utf8'));
    expect(committed.currentGrantId).toBeUndefined();
    expect(committed.connections['grant-1']).toEqual({
      accountId: '1',
      revision: 2,
      revocationPending: true,
    });
    expect((await fresh.read()).connections['grant-1'].revision).toBe(2);
  });

  it('keeps the winning durable installation when two fresh readers initialize one missing file', async () => {
    const f = await fixture();
    fixtures.push(f);
    const file = join(f.directory, 'new-profile', 'connection.json');
    const first = new JsonGetTokConnectionStore(file);
    const second = new JsonGetTokConnectionStore(file);
    const loader = first as unknown as { load(): ReturnType<typeof first.read> };
    const load = loader.load.bind(first);
    const captured = deferred<void>();
    const release = deferred<void>();
    vi.spyOn(loader, 'load').mockImplementationOnce(async () => {
      const local = await load();
      captured.resolve();
      await release.promise;
      return local;
    });
    const initial = first.read();
    await captured.promise;
    const other = second.read();
    release.resolve();
    const winner = await initial;
    expect((await other).installationId).toBe(winner.installationId);
    expect(JSON.parse(await fs.readFile(file, 'utf8')).installationId).toBe(winner.installationId);
    expect((await first.read()).installationId).toBe(winner.installationId);
  });

  it('keeps both owners’ first mutations when one wins initialization during the other read', async () => {
    const f = await fixture();
    fixtures.push(f);
    const file = join(f.directory, 'new-profile', 'connection.json');
    const first = new JsonGetTokConnectionStore(file);
    const second = new JsonGetTokConnectionStore(file);
    const loader = first as unknown as { load(): ReturnType<typeof first.read> };
    const load = loader.load.bind(first);
    const captured = deferred<void>();
    const release = deferred<void>();
    vi.spyOn(loader, 'load').mockImplementationOnce(async () => {
      const local = await load();
      captured.resolve();
      await release.promise;
      return local;
    });
    const firstMutation = first.mutate((local) => {
      local.connections['grant-1'] = { accountId: '1', revision: 1 };
    });
    await captured.promise;
    const secondMutation = second.mutate((local) => {
      local.connections['grant-2'] = { accountId: '2', revision: 1 };
    });
    release.resolve();
    await Promise.all([firstMutation, secondMutation]);
    const final = await second.read();
    expect(Object.keys(final.connections).sort()).toEqual(['grant-1', 'grant-2']);
    expect(JSON.parse(await fs.readFile(file, 'utf8')).installationId).toBe(final.installationId);
  });

  it('retains both warmed owners’ receipts under the existing process lock', async () => {
    const f = await fixture();
    fixtures.push(f);
    const file = join(f.directory, 'connection.json');
    const first = new JsonGetTokConnectionStore(file);
    const second = new JsonGetTokConnectionStore(file);
    await first.read();
    await second.read();
    const entered = deferred<void>();
    const release = deferred<void>();
    const firstMutation = first.mutate(async (local) => {
      local.connections['grant-1'] = { accountId: '1', revision: 1, revocationPending: true };
      entered.resolve();
      await release.promise;
    });
    await entered.promise;
    const secondMutation = second.mutate((local) => {
      local.connections['grant-2'] = { accountId: '2', revision: 1 };
    });
    let lock: string | undefined;
    try {
      lock = await fs.readFile(file + '.lock', 'utf8').catch(() => undefined);
      await setImmediate();
    } finally {
      release.resolve();
    }
    await Promise.all([firstMutation, secondMutation]);
    expect(lock).toContain(String(process.pid) + '\n');
    expect(lock).toContain('strict-');
    expect((await first.read()).connections).toEqual({
      'grant-1': { accountId: '1', revision: 1, revocationPending: true },
      'grant-2': { accountId: '2', revision: 1 },
    });
    await expect(fs.stat(file + '.lock')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('recovers a failed pre-exchange receipt without restarting or dispatching its code', async () => {
    const f = await fixture();
    fixtures.push(f);
    await f.connect();
    await f.controller.signIn();
    const failure = Object.assign(new Error('synthetic enrollment directory failure'), {
      code: 'EIO',
    });
    let unavailable = true;
    const open = fs.open.bind(fs);
    vi.spyOn(fs, 'open').mockImplementation(async (path, flags, mode) => {
      if (String(path) === f.directory)
        return directorySyncHandle(async () => {
          if (unavailable) throw failure;
        });
      return open(path, flags, mode);
    });
    f.callbacks[0].resolve('synthetic-never-dispatched-code');
    await vi.waitFor(() => expect(f.controller.snapshot().phase).toBe('reauth_required'));
    expect(f.client.exchange).not.toHaveBeenCalled();
    unavailable = false;
    await f.controller.signIn();
    expect(f.client.begin).toHaveBeenCalledTimes(2);
    expect(f.controller.snapshot().phase).toBe('authorizing');
    expect((await f.store.read()).connections['grant-1'].refreshUnknown).toBeUndefined();
    await f.controller.cancelSignIn();
    f.callbacks[1].reject(new Error('synthetic second attempt canceled'));
    expect(f.client.exchange).not.toHaveBeenCalled();
  });

  it.each(['same-owner refresh', 'fresh-owner read', 'warm-owner read'] as const)(
    'confirms visible withdrawal durability before %s can expose it',
    async (consumer) => {
      const f = await fixture();
      fixtures.push(f);
      await f.connect();
      const file = join(f.directory, 'connection.json');
      const fresh = new JsonGetTokConnectionStore(file);
      if (consumer === 'warm-owner read') await fresh.read();
      const failure = Object.assign(new Error('synthetic directory synchronization failure'), {
        code: 'EIO',
      });
      let unavailable = true;
      let confirmed = false;
      const open = fs.open.bind(fs);
      vi.spyOn(fs, 'open').mockImplementation(async (path, flags, mode) => {
        if (String(path) === f.directory) {
          return directorySyncHandle(async () => {
            // Fail only after the withdrawal rename, not the fresh read that
            // captures the selected account before attempting any mutation.
            const visible = JSON.parse(await fs.readFile(file, 'utf8'));
            if (visible.connections['grant-1'].revocationPending) {
              if (unavailable) throw failure;
              confirmed = true;
            }
          });
        }
        return open(path, flags, mode);
      });
      await expect(f.controller.disconnect('1')).rejects.toBe(failure);
      expect(
        JSON.parse(await fs.readFile(file, 'utf8')).connections['grant-1'].revocationPending
      ).toBe(true);
      expect(f.client.revoke).not.toHaveBeenCalled();
      if (consumer === 'same-owner refresh')
        await expect(f.controller.refresh()).rejects.toBe(failure);
      else await expect(fresh.read()).rejects.toBe(failure);
      expect(f.client.revoke).not.toHaveBeenCalled();
      expect(f.secrets.has('grant-1')).toBe(true);

      unavailable = false;
      f.client.revoke.mockImplementationOnce(async () => {
        expect(confirmed).toBe(true);
        return { revoked: true, cleanupPending: false };
      });
      if (consumer !== 'same-owner refresh') await fresh.read();
      await f.controller.refresh();
      expect((await fresh.read()).connections['grant-1'].revoked).toBe(true);
      expect(f.client.revoke).toHaveBeenCalledExactlyOnceWith('fixture-access-grant-1');
      expect(f.secrets.size).toBe(0);
    }
  );

  it('serializes actual receipt capture before a competing refresh completion', async () => {
    const f = await fixture();
    fixtures.push(f);
    await f.connect();
    await f.store.mutate((local) => {
      local.connections['grant-1'].refreshUnknown = true;
    });
    const file = join(f.directory, 'connection.json');
    const snapshot = await f.store.read();
    const captured = deferred<void>();
    const release = deferred<void>();
    const loader = f.store as unknown as { load(): ReturnType<typeof f.store.read> };
    vi.spyOn(loader, 'load')
      .mockImplementationOnce(async () => {
        captured.resolve();
        await release.promise;
        return structuredClone(snapshot);
      })
      .mockImplementation(async () => structuredClone(snapshot));
    let readReturned = false;
    const read = f.store.read().then((local) => {
      readReturned = true;
      return local;
    });
    await captured.promise;
    const rotation = f.store.mutate((local) => {
      expect(readReturned).toBe(true);
      delete local.connections['grant-1'].refreshUnknown;
      local.connections['grant-1'].revision = 2;
    });
    void rotation.catch(() => undefined);
    // Hold the captured real receipt at its existing storage boundary. Other
    // captures resolve immediately, so an overtaking writer is deterministic.
    await setImmediate();
    release.resolve();
    expect((await read).connections['grant-1'].refreshUnknown).toBe(true);
    await rotation;
    const committed = JSON.parse(await fs.readFile(file, 'utf8'));
    expect(committed.connections['grant-1']).toEqual({ accountId: '1', revision: 2 });
  });

  it.each(['file', 'directory', 'parent directory', 'directory open'] as const)(
    'does not dispatch disconnect when %s synchronization fails and preserves its retry custody',
    async (stage) => {
      const f = await fixture();
      fixtures.push(f);
      await f.connect();
      const failure = Object.assign(new Error(`synthetic ${stage} synchronization failure`), {
        code: 'EIO',
      });
      const originalOpen = fs.open.bind(fs);
      const open = vi.spyOn(fs, 'open').mockImplementation(async (path, flags, mode) => {
        const target = String(path);
        if (stage === 'directory open' && target === f.directory) throw failure;
        if (
          (stage === 'directory' && target === f.directory) ||
          (stage === 'parent directory' && target === dirname(f.directory))
        ) {
          return directorySyncHandle(async () => {
            throw failure;
          });
        }
        const handle = await originalOpen(path, flags, mode);
        if (stage === 'file' && target.startsWith(join(f.directory, '.tmp.')))
          vi.spyOn(handle, 'sync').mockRejectedValue(failure);
        return handle;
      });
      await expect(f.controller.disconnect('1')).rejects.toBe(failure);
      expect(f.client.revoke).not.toHaveBeenCalled();
      expect(f.secrets.has('grant-1')).toBe(true);
      open.mockRestore();

      f.client.revoke.mockRejectedValueOnce(new Error('synthetic offline disconnect'));
      await f.controller.disconnect('1');
      const recovered = new JsonGetTokConnectionStore(join(f.directory, 'connection.json'));
      const pending = await recovered.read();
      expect(pending.currentGrantId).toBeUndefined();
      expect(pending.connections['grant-1'].revocationPending).toBe(true);
      expect(f.secrets.has('grant-1')).toBe(true);
      await f.controller.refresh();
      expect((await recovered.read()).connections['grant-1'].revoked).toBe(true);
      expect(f.client.revoke).toHaveBeenCalledTimes(2);
      expect(f.secrets.size).toBe(0);
    }
  );
});
