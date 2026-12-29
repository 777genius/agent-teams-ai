import { promises as fs } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { deferred, fixture } from './fixtures';

import type {
  GetTokLocalState,
  GetTokRecipientOperation,
} from '../../main/infrastructure/JsonGetTokConnectionStore';

const ordinaryCap = 1024 * 1024 - 64 * 1024;
const fixtures: Awaited<ReturnType<typeof fixture>>[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const f of fixtures.splice(0)) await f.close();
});

/** Fill a valid history snapshot without adding unknown fields or changing the size limit. */
function fillHistory(state: GetTokLocalState, target: number): void {
  let bytes = Buffer.byteLength(JSON.stringify(state));
  let hasRecipients = Object.keys(state.recipients).length > 0;
  let last: GetTokRecipientOperation | undefined;
  for (let index = 0; ; index++) {
    const id = `history-${index}`;
    const receipt: GetTokRecipientOperation = {
      bindingId: id,
      operationId: `operation-${index}`,
      expectedRevision: 0,
      accountId: '1',
      grantId: 'grant-1',
      request: {
        teamName: 'alpha',
        memberName: `member-${index}`,
        modelId: 'test-model',
        groupId: '1',
        subscriptionId: '10',
        runtimeId: 'opencode',
      },
      phase: 'bound',
      keyId: '100',
      revision: 1,
    };
    const size = Buffer.byteLength(JSON.stringify({ [id]: receipt })) - (hasRecipients ? 1 : 2);
    if (bytes + size > target) break;
    state.recipients[id] = receipt;
    hasRecipients = true;
    bytes += size;
    last = receipt;
  }
  if (!last) throw new Error('The history fixture needs at least one receipt.');
  let remaining = target - bytes;
  for (const [field, limit] of [
    ['modelId', 256],
    ['teamName', 160],
    ['memberName', 160],
  ] as const) {
    const count = Math.min(remaining, limit - last.request[field].length);
    last.request[field] += 'x'.repeat(count);
    remaining -= count;
  }
  expect(remaining).toBe(0);
  expect(Buffer.byteLength(JSON.stringify(state))).toBe(target);
}

function observeNextSignIn(f: Awaited<ReturnType<typeof fixture>>): Promise<void> {
  const finished = deferred<void>();
  const callback = f.callback.getMockImplementation()!;
  f.callback.mockImplementationOnce(async () => ({
    ...(await callback()),
    close: () => {
      finished.resolve();
      return undefined;
    },
  }));
  return finished.promise;
}

describe('GetTok enrollment completion capacity', () => {
  it('refuses an intent that fits on disk before exchanging a code whose result cannot fit', async () => {
    const f = await fixture();
    fixtures.push(f);
    await f.connect();
    await f.store.mutate((state) => fillHistory(state, ordinaryCap - 200));
    const before = await f.store.read();
    expect(
      Buffer.byteLength(
        JSON.stringify({
          ...before,
          enrollment: {
            previousGrantId: 'grant-1',
            previousRevision: 1,
            attemptId: 'a'.repeat(32),
            phase: 'exchanging',
          },
        })
      )
    ).toBeLessThan(ordinaryCap);
    const issued = f.token('9'.repeat(64), 'g'.repeat(128));
    issued.connection.revision = Number.MAX_SAFE_INTEGER;
    issued.accessToken = 'a'.repeat(64);
    issued.refreshToken = 'r'.repeat(64);
    f.client.exchange.mockResolvedValue(issued);
    const completed = observeNextSignIn(f);
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-capacity-refusal');
    await completed;

    expect(f.client.exchange).not.toHaveBeenCalled();
    expect(f.credentials.save).not.toHaveBeenCalled();
    const retained = await f.store.read();
    expect(retained.currentGrantId).toBe('grant-1');
    expect(retained.enrollment).toBeUndefined();
    expect(retained.recipients).toEqual(before.recipients);
  });

  it('admits a maximum grant and all switch withdrawals without spending the hard-cap reserve', async () => {
    const f = await fixture();
    fixtures.push(f);
    await f.connect();
    await f.store.mutate((state) => {
      for (let index = 0; index < 1400; index++)
        state.connections[`retained-${index}`] = { accountId: '2', revision: 1 };
      state.recipients.pending = {
        bindingId: 'pending',
        operationId: 'pending-operation',
        expectedRevision: 0,
        accountId: '2',
        grantId: 'retained-0',
        request: {
          teamName: 'beta',
          memberName: 'pending-member',
          modelId: 'test-model',
          groupId: '1',
          subscriptionId: '10',
          runtimeId: 'opencode',
        },
        phase: 'pending',
        dispatchState: 'not_dispatched',
      };
      fillHistory(state, ordinaryCap - 100_000);
    });
    await f.store.mutate((state) => {
      state.enrollment = {
        previousGrantId: 'grant-1',
        previousRevision: 1,
        attemptId: 'a'.repeat(32),
        phase: 'exchanging',
      };
    });
    const admitted = await f.store.read();
    const competing = structuredClone(admitted.recipients);
    for (let index = 0; index < 100; index++) {
      const id = `competing-${index}`;
      competing[id] = {
        ...competing.pending,
        bindingId: id,
        operationId: `competing-operation-${index}`,
        phase: 'bound',
        revision: 1,
        keyId: '100',
      };
    }
    expect(Buffer.byteLength(JSON.stringify({ ...admitted, recipients: competing }))).toBeLessThan(
      ordinaryCap
    );
    await expect(
      f.store.mutate((state) => {
        state.recipients = competing;
      })
    ).rejects.toThrow('Agent Teams AI subscription state exceeds its limit.');
    const grantId = 'g'.repeat(128);
    await f.store.mutate((state) => {
      for (const connection of Object.values(state.connections)) {
        connection.revocationPending = true;
        connection.revocationQueuedForSwitch = true;
      }
      state.connections[grantId] = {
        accountId: '9'.repeat(64),
        revision: Number.MAX_SAFE_INTEGER,
        revocationPending: false,
      };
      state.currentGrantId = grantId;
      delete state.enrollment;
    });
    await f.store.mutate((state) => {
      Object.assign(state.recipients.pending, {
        phase: 'bound',
        dispatchState: 'may_have_dispatched',
        keyId: '9'.repeat(64),
        revision: Number.MAX_SAFE_INTEGER,
        gatewayUsageRef: '\ud800'.repeat(256),
      });
    });

    const completed = await f.store.read();
    expect(completed.currentGrantId).toBe(grantId);
    expect(completed.enrollment).toBeUndefined();
    expect(completed.connections['retained-1399']).toMatchObject({
      revocationPending: true,
      revocationQueuedForSwitch: true,
    });
    expect(completed.recipients.pending.phase).toBe('bound');
    expect(completed.recipients['history-0'].phase).toBe('bound');
    const bytes = (await fs.stat(join(f.directory, 'connection.json'))).size;
    expect(bytes).toBeGreaterThan(960_000);
    expect(bytes).toBeLessThanOrEqual(ordinaryCap);
  });

  it('retains the exact issued grant when near-cap enrollment loses both custody and revoke replies', async () => {
    const f = await fixture();
    fixtures.push(f);
    await f.connect();
    await f.store.mutate((state) => fillHistory(state, ordinaryCap - 7_200));
    const issued = f.token('9'.repeat(64), 'g'.repeat(128));
    issued.connection.revision = Number.MAX_SAFE_INTEGER;
    issued.accessToken = 'a'.repeat(64);
    issued.refreshToken = 'r'.repeat(64);
    f.client.exchange.mockResolvedValue(issued);
    vi.mocked(f.credentials.save).mockRejectedValue(new Error('synthetic unavailable keychain'));
    f.client.revoke.mockRejectedValue(new Error('synthetic lost revoke reply'));
    const completed = observeNextSignIn(f);
    await f.controller.signIn();
    f.callbacks[0].resolve('synthetic-retained-enrollment');
    await completed;

    expect(f.client.exchange).toHaveBeenCalledOnce();
    expect(f.client.revoke).toHaveBeenCalledExactlyOnceWith(issued.accessToken);
    const pending = await f.store.read();
    expect(pending.enrollment).toMatchObject({
      phase: 'unknown',
      issuedGrantId: issued.connection.grantId,
    });
    expect(pending.connections[issued.connection.grantId]).toMatchObject({
      accountId: issued.connection.accountId,
      revision: issued.connection.revision,
      revocationPending: true,
    });
    expect(pending.connections['grant-1'].refreshUnknown).toBe(true);
    expect((await fs.stat(join(f.directory, 'connection.json'))).size).toBeLessThanOrEqual(
      ordinaryCap
    );
  });
});
