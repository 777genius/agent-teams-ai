import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { startMockUpstream } from '../../scripts/e2e/gateway-provider/mockUpstream.ts';
import { expectCompletedDelivery } from '../../scripts/e2e/gettok-native/exhaustionProof.mts';
import {
  assertFinalNativeUpstreamObservation,
  expectRecipientRetirement,
  nativeCancellationWitness,
} from '../../scripts/e2e/gettok-native/runtimeProof.mts';
import { finishNativeJourney } from '../../scripts/e2e/gettok-native/support.mts';
import { readSourcePartitions } from '../../scripts/e2e/gettok-native/usageProof.mts';
import { hostTeamSelectionKey } from '../../src/features/agent-backend/contracts/teamSelection.ts';

import type { NativeUpstreamObservation } from '../../scripts/e2e/gettok-native/runtimeProof.mts';
import type { DesktopFixture } from '../../scripts/e2e/gettok-native/support.mts';
import type { GatewayMemberBindingDto } from '../../src/features/gateway-provider/contracts/index.ts';
import type { TokenUsageEventDto } from '../../src/features/token-usage/contracts/dto.ts';

for (const invalidLateRequest of [false, true]) {
  await test(`native pass qualifies the observation after listener close: invalid late request=${invalidLateRequest}`, async () => {
    const upstream = await startMockUpstream({ host: '127.0.0.1' });
    const authorization = 'Bearer TEST-managed';
    const managedFingerprint = createHash('sha256')
      .update(authorization)
      .digest('hex')
      .slice(0, 12);
    const request = async (limit: number) => {
      const response = await fetch(upstream.baseUrl + '/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization },
        body: JSON.stringify({
          model: 'gpt-5.1',
          messages: [{ role: 'user', content: 'TEST turn' }],
          max_completion_tokens: limit,
        }),
      });
      assert.equal(response.status, 200);
      await response.arrayBuffer();
    };
    await request(32_000);
    const beforeCleanup = upstream.calls;
    let finalObservation: NativeUpstreamObservation | undefined;
    let published = false;
    const finish = finishNativeJourney(
      async () => {
        try {
          await request(invalidLateRequest ? 50_000 : 32_000);
        } finally {
          await upstream.close();
        }
        finalObservation = {
          upstreamObservation: 'after-upstream-close',
          upstreamArrivalCount: upstream.arrivalCount,
          actualUpstreamCalls: upstream.calls,
          actualRuntimeEvents: upstream.events,
          activeHeldRequestIds: upstream.heldRequestIds,
        };
        assertFinalNativeUpstreamObservation(finalObservation, {
          model: 'gpt-5.1',
          arrivalCount: 2,
          ordinaryFingerprint: 'TEST-ordinary',
          managedFingerprint,
          cancelledRequestIds: [],
        });
      },
      async () => {
        assert(finalObservation);
        assert.equal(finalObservation.actualUpstreamCalls.length, 2);
        published = true;
      }
    );
    if (invalidLateRequest) await assert.rejects(finish, /purchased output bounds/);
    else await finish;
    assert.equal(published, !invalidLateRequest);
    assert.equal(beforeCleanup.length, 1);
    assert.equal(finalObservation?.actualUpstreamCalls.length, 2);
  });
}

await test('managed native turns cannot pass by being filtered as ordinary credentials', async () => {
  const upstream = await startMockUpstream({ host: '127.0.0.1' });
  const fingerprint = (credential: string) =>
    createHash('sha256').update(`Bearer ${credential}`).digest('hex').slice(0, 12);
  try {
    for (const [token, credential, limit] of [
      ['STRICT_LAUNCH_NATIVE_LEAD', 'TEST-managed', 32_000],
      ['STRICT_LAUNCH_NATIVE_RESTART', 'TEST-ordinary', 8_192],
    ] as const) {
      const response = await fetch(upstream.baseUrl + '/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${credential}` },
        body: JSON.stringify({
          model: 'gpt-5.1',
          messages: [{ role: 'user', content: `Output only this exact token: ${token}` }],
          max_completion_tokens: limit,
        }),
      });
      assert.equal(response.status, 200);
      await response.arrayBuffer();
    }
  } finally {
    await upstream.close();
  }
  assert.throws(
    () =>
      assertFinalNativeUpstreamObservation(
        {
          upstreamObservation: 'after-upstream-close',
          upstreamArrivalCount: upstream.arrivalCount,
          actualUpstreamCalls: upstream.calls,
          actualRuntimeEvents: upstream.events,
          activeHeldRequestIds: upstream.heldRequestIds,
        },
        {
          model: 'gpt-5.1',
          arrivalCount: 2,
          ordinaryFingerprint: fingerprint('TEST-ordinary'),
          managedFingerprint: fingerprint('TEST-managed'),
          cancelledRequestIds: [],
        }
      ),
    /expected upstream credential/
  );
});

await test('a rejected arrival during cleanup invalidates the settled no-upstream refusal', async () => {
  const upstream = await startMockUpstream({ host: '127.0.0.1' });
  const authorization = 'Bearer TEST-managed';
  const managedFingerprint = createHash('sha256').update(authorization).digest('hex').slice(0, 12);
  let settledArrivals = 0;
  try {
    const response = await fetch(upstream.baseUrl + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization },
      body: JSON.stringify({
        model: 'gpt-5.1',
        messages: [{ role: 'user', content: 'TEST settled request' }],
        max_completion_tokens: 32_000,
      }),
    });
    assert.equal(response.status, 200);
    await response.arrayBuffer();
    settledArrivals = upstream.arrivalCount;
    const rejected = await fetch(upstream.baseUrl + '/unsupported-runtime-route', {
      method: 'POST',
    });
    assert.equal(rejected.status, 404);
    await rejected.arrayBuffer();
  } finally {
    await upstream.close();
  }
  assert.equal(upstream.calls.length, 1, 'Rejected routes never enter the valid-call subset');
  assert.throws(
    () =>
      assertFinalNativeUpstreamObservation(
        {
          upstreamObservation: 'after-upstream-close',
          upstreamArrivalCount: upstream.arrivalCount,
          actualUpstreamCalls: upstream.calls,
          actualRuntimeEvents: upstream.events,
          activeHeldRequestIds: upstream.heldRequestIds,
        },
        {
          model: 'gpt-5.1',
          arrivalCount: settledArrivals,
          ordinaryFingerprint: 'TEST-ordinary',
          managedFingerprint,
          cancelledRequestIds: [],
        }
      ),
    /No upstream arrival may occur/
  );
});

await test('source partitions retry only a changed ledger publication and reject a stable filter error', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'gettok-source-publication-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const filename = path.join(root, 'data/token-usage/ledger.json');
  await mkdir(path.dirname(filename), { recursive: true });
  await writeFile(filename, '{}');
  const team = { authoredName: 'TEST-team', selection: hostTeamSelectionKey('TEST-owner') };
  const bucket = { agentName: 'paid', cost: { billableUsd: 5 } } as TokenUsageEventDto;
  let changed = false;
  let reads = 0;
  let brokenFilter = false;
  const desktop = {
    dirs: { 'user-data': root },
    page: {
      evaluate: async (
        _fn: unknown,
        input: {
          section: string;
          method: string;
          args: { teamName: string; sourceFilter: string }[];
        }
      ) => {
        assert.equal(input.section, 'tokenUsage');
        assert.equal(input.method, 'getSnapshot');
        const request = input.args[0]!;
        assert.equal(request.teamName, team.selection);
        reads += 1;
        if (!changed && request.sourceFilter === 'gettok') {
          await writeFile(filename + '.next', '{"changed":true}');
          await rename(filename + '.next', filename);
          changed = true;
        }
        const amounts = {
          all: changed ? 6 : 5,
          gettok: brokenFilter ? 4 : 5,
          other: changed ? 1 : 0,
        };
        const value = amounts[request.sourceFilter as keyof typeof amounts];
        return {
          summary: {
            requestCount: value,
            totalTokens: value,
            billableCostUsd: value,
            apiEquivalentCostUsd: value,
          },
          byAgent: [
            {
              teamName: team.authoredName,
              agentName: 'paid',
              summary: { billableCostUsd: request.sourceFilter === 'other' ? 0 : 5 },
            },
          ],
        };
      },
    },
  } as unknown as DesktopFixture;
  const snapshots = await readSourcePartitions(desktop, team, [bucket]);
  assert.equal(reads, 6, 'One changed publication is discarded before the full stable read');
  assert.equal(snapshots.all.summary.billableCostUsd, 6);
  assert.equal(snapshots.other.summary.billableCostUsd, 1);
  reads = 0;
  brokenFilter = true;
  await assert.rejects(() => readSourcePartitions(desktop, team, [bucket]), /Source views partition/);
  assert.equal(
    reads,
    3,
    'A stable but incorrect filter is an assertion failure, not a polling retry'
  );
});

await test('native cancellation requires every request of the held turn to be cancelled', () => {
  const hold = (requestId: string) => ({
    kind: 'hold_started' as const,
    at: '2026-12-09T00:00:00Z',
    requestId,
  });
  const cancel = (requestId: string) => ({
    kind: 'cancelled' as const,
    at: '2026-12-09T00:00:01Z',
    requestId,
  });
  const events = [hold('original'), hold('retry'), cancel('original')];
  assert.equal(
    nativeCancellationWitness({ events, heldRequestIds: ['retry'] }, 0, 2, 'original'),
    false
  );
  assert.equal(nativeCancellationWitness({ events, heldRequestIds: [] }, 0, 2, 'original'), false);
  events.push(cancel('retry'));
  const witness = nativeCancellationWitness({ events, heldRequestIds: [] }, 0, 2, 'original');
  assert(witness);
  assert.deepEqual(
    witness.heldRequests.map((event) => event.requestId),
    ['original', 'retry']
  );
  assert.deepEqual(
    witness.cancellations.map((event) => event.requestId),
    ['original', 'retry']
  );
  assert.equal(
    nativeCancellationWitness({ events, heldRequestIds: ['retry'] }, 0, 2, 'original'),
    false
  );
});

await test('recipient retirement requires the exact remote-acknowledged owner receipt', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'gettok-retirement-proof-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const filename = path.join(root, 'data/gateway-provider/connection.json');
  await mkdir(path.dirname(filename), { recursive: true });
  const binding: GatewayMemberBindingDto = {
    teamName: 'TEST-team',
    memberName: 'added',
    profileId: 'TEST-profile',
    profileDisplayName: 'TEST',
    gatewayUsageRef: 'TEST-source',
    boundAt: '2026-12-09T00:00:00.000Z',
    credentialStatus: 'ready',
    managed: {
      kind: 'gettok',
      accountId: '1',
      grantId: 'TEST-grant',
      bindingId: 'TEST-binding',
      keyId: '2',
      revision: 1,
      runtimeId: 'opencode',
      modelId: 'gpt-5.1',
    },
  };
  const operation = {
    bindingId: 'TEST-binding',
    keyId: '2',
    accountId: '1',
    grantId: 'TEST-grant',
    gatewayUsageRef: 'TEST-source',
    expectedRevision: 1,
    phase: 'revoking',
  };
  const publish = () =>
    writeFile(filename, JSON.stringify({ recipients: { 'TEST-binding': operation } }));
  await publish();
  let evidenceCount = 0;
  const desktop = {
    dirs: { 'user-data': root },
    page: {
      evaluate: async () => {
        operation.phase = 'revoked';
        await publish();
      },
    },
    evidence: async (
      _name: string,
      value: { keyId: string; phase: string; gatewayUsageRef: string }
    ) => {
      assert.equal(value.keyId, binding.managed!.keyId);
      assert.equal(value.phase, 'revoked');
      assert.equal(value.gatewayUsageRef, binding.gatewayUsageRef);
      evidenceCount += 1;
    },
  } as unknown as DesktopFixture;
  await expectRecipientRetirement(desktop, binding);
  assert.equal(evidenceCount, 1);
  for (const changed of [
    { keyId: '3' },
    { accountId: '2' },
    { grantId: 'other' },
    { gatewayUsageRef: 'other' },
    { expectedRevision: 2 },
  ]) {
    const original = { ...operation };
    Object.assign(operation, changed);
    await assert.rejects(() => expectRecipientRetirement(desktop, binding));
    Object.assign(operation, original);
  }
  assert.equal(
    evidenceCount,
    1,
    'A different recipient or revision never publishes retirement proof'
  );
});

await test('previous Host delivery waits for the original succeeded input without legacy relay reads', async () => {
  const receipt = {
    commandId: 'TEST-message',
    messageId: 'TEST-message',
    operation: 'message.send',
    phase: 'completed',
    deliveryId: 'TEST-input',
    messageDelivery: {
      memberId: 'TEST-member',
      generation: 'TEST-generation',
      inputId: 'TEST-input',
    },
  };
  let runtimeReads = 0;
  let wrongGeneration = false;
  let publications = 0;
  const desktop = {
    page: {
      evaluate: async (
        _fn: unknown,
        input: { section: string; method: string; args: { commandId: string; operation: string }[] }
      ) => {
        assert.equal(input.section, 'agentBackend');
        assert.equal(input.method, 'invoke');
        const request = input.args[0]!;
        if (request.operation === 'command.lookup') {
          assert.equal(request.commandId, receipt.commandId);
          return { ok: true, value: receipt };
        }
        assert.equal(request.operation, 'runtime.read');
        runtimeReads += 1;
        return {
          ok: true,
          value: {
            memberId: 'TEST-member',
            generation: wrongGeneration ? 'other' : 'TEST-generation',
            inputs: [
              {
                inputId: 'TEST-input',
                phase: 'terminal',
                terminal: runtimeReads > 1 ? 'succeeded' : undefined,
              },
            ],
          },
        };
      },
    },
    evidence: async () => {
      publications += 1;
    },
  } as unknown as DesktopFixture;
  await expectCompletedDelivery(desktop, hostTeamSelectionKey('TEST-owner'), 'TEST-message');
  assert.equal(runtimeReads, 2);
  assert.equal(publications, 1);
  wrongGeneration = true;
  await assert.rejects(() =>
    expectCompletedDelivery(desktop, hostTeamSelectionKey('TEST-owner'), 'TEST-message')
  );
  assert.equal(publications, 1);
});
