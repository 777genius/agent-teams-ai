import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  assertNativeGatewayDetachCommitted,
  assertNativeGatewayDetachRetained,
  assertNativeGatewayReceiptRestored,
  captureNativeGatewayReceipt,
  observeNativeGatewayDetachCommit,
  readNativeGatewayStore,
} from '../../scripts/e2e/gettok-native/gatewayDraftProof.mts';
import type { GatewayMemberBindingDto } from '../../src/features/gateway-provider/contracts/index.ts';
import type { GatewayProviderState } from '../../src/features/gateway-provider/core/domain/index.ts';

function fixture(saved = false) {
  const managed = {
    kind: 'gettok' as const,
    accountId: 'account',
    grantId: 'grant',
    bindingId: 'native-binding',
    keyId: 'native-key',
    revision: 1,
    runtimeId: 'opencode' as const,
    modelId: 'gpt-5.1',
    groupId: 'standard-group',
    subscriptionId: 'paid-subscription',
  };
  const receipt: GatewayMemberBindingDto = {
    teamName: saved ? 'host-team:logical-owner' : 'authored-team',
    memberName: 'ordinary',
    profileId: 'profile',
    profileDisplayName: 'GetTok',
    gatewayUsageRef: 'original-source',
    boundAt: '2026-12-09T00:00:00.000Z',
    credentialStatus: 'ready',
    managed,
    managedModelRoute: 'gateway-original/gpt-5.1',
    ...(saved ? { managedSaved: true as const } : { managedDraftChange: 'replacement' as const }),
  };
  const state: GatewayProviderState = {
    schemaVersion: 2,
    profiles: [],
    bindings: [
      {
        teamName: 'authored-team',
        memberName: receipt.memberName,
        ownershipSelection: saved ? receipt.teamName : 'authored-team',
        profileId: receipt.profileId,
        apiKeyRef: 'encrypted-recipient-reference',
        gatewayUsageRef: receipt.gatewayUsageRef,
        boundAt: receipt.boundAt,
        ...(!saved
          ? { draftOwner: 'original-document', draftChange: { kind: 'replacement' as const } }
          : {}),
      },
    ],
    sources: [
      {
        teamName: 'authored-team',
        memberName: receipt.memberName,
        ownershipSelection: saved ? receipt.teamName : 'authored-team',
        gatewayUsageRef: receipt.gatewayUsageRef,
        fundingSource: 'gettok',
        managed,
        canonicalEndpoint: 'https://gettok.test',
        allowPrivateNetwork: false,
        keyFingerprint: 'original-fingerprint',
        secretStorageRef: 'encrypted-recipient-reference',
        firstUsageDay: '2026-12-09',
        createdAt: receipt.boundAt,
        lastBoundAt: receipt.boundAt,
        hasActiveBinding: true,
        hasRuntimeArtifact: saved,
        ...(!saved ? { draftOwner: 'original-document', draftOnly: true } : {}),
      },
    ],
  };
  const before = captureNativeGatewayReceipt(state, receipt);
  const detached = structuredClone(state);
  detached.bindings[0].draftOwner = 'original-document';
  detached.bindings[0].draftChange = {
    kind: 'detach',
    ...(saved
      ? {
          previous: {
            ...before.binding,
            model: receipt.managedModelRoute,
          },
        }
      : {}),
  };
  return { receipt, state, before, detached };
}

await test('native draft proof distinguishes the editor view from retained exact source custody', () => {
  for (const saved of [false, true]) {
    const f = fixture(saved);
    const retained = assertNativeGatewayDetachRetained(f.detached, f.before, []);
    assert.equal(retained.binding.draftOwner, 'original-document');
    assert.equal(retained.binding.gatewayUsageRef, f.receipt.gatewayUsageRef);
    assert.throws(() => assertNativeGatewayDetachRetained(f.detached, f.before, [f.receipt]));
  }
});

await test('native draft proof rejects rebound receipts, foreign source identity and lost custody', () => {
  const changes = [
    (state: GatewayProviderState) => {
      state.bindings[0].boundAt = 'later-receipt';
    },
    (state: GatewayProviderState) => {
      state.bindings[0].gatewayUsageRef = 'later-source';
    },
    (state: GatewayProviderState) => {
      state.bindings[0].ownershipSelection = 'host-team:foreign';
    },
    (state: GatewayProviderState) => {
      state.bindings[0].apiKeyRef = 'replacement-credential';
    },
    (state: GatewayProviderState) => {
      state.sources[0].keyFingerprint = 'replacement-fingerprint';
    },
    (state: GatewayProviderState) => {
      state.sources[0].managed!.keyId = 'replacement-key';
    },
    (state: GatewayProviderState) => {
      state.sources[0].managed!.groupId = 'economy-group';
    },
    (state: GatewayProviderState) => {
      state.sources[0].managed!.subscriptionId = 'foreign-subscription';
    },
    (state: GatewayProviderState) => {
      state.sources[0].hasActiveBinding = false;
    },
    (state: GatewayProviderState) => {
      state.sources = [];
    },
    (state: GatewayProviderState) => {
      state.bindings.push(structuredClone(state.bindings[0]));
    },
    (state: GatewayProviderState) => {
      state.bindings.push({ ...state.bindings[0], memberName: 'foreign-member' });
    },
  ];
  for (const change of changes) {
    const f = fixture();
    change(f.detached);
    assert.throws(() => assertNativeGatewayDetachRetained(f.detached, f.before, []));
  }
});

await test('native draft proof retains its original document owner through the Save boundary', () => {
  for (const saved of [false, true]) {
    const f = fixture(saved);
    const staged = assertNativeGatewayDetachRetained(f.detached, f.before, []);
    for (const owner of ['', undefined, 'another-document']) {
      const changed = structuredClone(f.detached);
      changed.bindings[0].draftOwner = owner;
      assert.throws(() =>
        assertNativeGatewayDetachRetained(changed, f.before, [], staged.binding.draftOwner)
      );
    }
  }
});

await test('saved detach proof rejects a missing or substituted rollback receipt', () => {
  const changes = [
    (state: GatewayProviderState) => {
      delete state.bindings[0].draftChange!.previous;
    },
    (state: GatewayProviderState) => {
      state.bindings[0].draftChange!.previous!.gatewayUsageRef = 'older-source';
    },
    (state: GatewayProviderState) => {
      state.bindings[0].draftChange!.previous!.boundAt = 'older-receipt';
    },
    (state: GatewayProviderState) => {
      state.bindings[0].draftChange!.previous!.draftOwner = 'foreign-document';
    },
    (state: GatewayProviderState) => {
      state.bindings[0].draftChange!.previous!.ownershipSelection = 'host-team:foreign';
    },
  ];
  for (const change of changes) {
    const f = fixture(true);
    change(f.detached);
    assert.throws(() => assertNativeGatewayDetachRetained(f.detached, f.before, []));
  }
});

await test('cancel proof requires the original saved binding and removes the staged owner', () => {
  const f = fixture(true);
  assertNativeGatewayReceiptRestored(f.state, f.before);
  assert.throws(() => assertNativeGatewayReceiptRestored(f.detached, f.before));
  const changed = structuredClone(f.state);
  changed.bindings[0].boundAt = 'later-receipt';
  assert.throws(() => assertNativeGatewayReceiptRestored(changed, f.before));
});

await test('Save proof rejects a merely hidden detach and preserves consumed source history', () => {
  const f = fixture(true);
  assert.throws(() => assertNativeGatewayDetachCommitted(f.detached, f.before));
  const committed = structuredClone(f.state);
  committed.bindings = [];
  committed.sources[0].hasActiveBinding = false;
  committed.sources[0].lastUnboundAt = '2026-12-09T00:01:00.000Z';
  assertNativeGatewayDetachCommitted(committed, f.before);
  const active = structuredClone(committed);
  active.sources[0].hasActiveBinding = true;
  assert.throws(() => assertNativeGatewayDetachCommitted(active, f.before));
  const deleted = structuredClone(committed);
  deleted.sources = [];
  assert.throws(() => assertNativeGatewayDetachCommitted(deleted, f.before));
});

await test('Save proof permits unused provisional cleanup but refuses a replacement funding binding', () => {
  const f = fixture();
  const committed = structuredClone(f.state);
  committed.bindings = [];
  committed.sources = [];
  assertNativeGatewayDetachCommitted(committed, f.before);
  committed.bindings = [{ ...f.before.binding, gatewayUsageRef: 'replacement-source' }];
  assert.throws(() => assertNativeGatewayDetachCommitted(committed, f.before));
});

await test('Save observation waits only for the exact draft and immediately rejects substituted custody', () => {
  const f = fixture(true);
  const detach = {
    before: f.before,
    staged: assertNativeGatewayDetachRetained(f.detached, f.before, []),
  };
  assert.equal(observeNativeGatewayDetachCommit(f.detached, detach, []), false);
  for (const change of [
    (state: GatewayProviderState) => {
      state.bindings[0].draftOwner = 'another-document';
    },
    (state: GatewayProviderState) => {
      state.bindings[0].boundAt = 'later-receipt';
    },
    (state: GatewayProviderState) => {
      state.sources[0].keyFingerprint = 'replacement-key';
    },
    (state: GatewayProviderState) => {
      state.bindings = [];
    },
  ]) {
    const changed = structuredClone(f.detached);
    change(changed);
    assert.throws(() => observeNativeGatewayDetachCommit(changed, detach, []));
  }
  const committed = structuredClone(f.state);
  committed.bindings = [];
  committed.sources[0].hasActiveBinding = false;
  committed.sources[0].lastUnboundAt = '2026-12-09T00:01:00.000Z';
  assert.equal(observeNativeGatewayDetachCommit(committed, detach, []), true);
  assert.throws(() => observeNativeGatewayDetachCommit(committed, detach, [f.receipt]));
});

await test('the native proof reads the existing fixture store without modifying it', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gettok-native-draft-proof-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = path.join(directory, 'data', 'gateway-provider', 'store.json');
  await mkdir(path.dirname(filename), { recursive: true });
  const f = fixture();
  const bytes = JSON.stringify(f.detached);
  await writeFile(filename, bytes, { mode: 0o600 });
  assertNativeGatewayDetachRetained(await readNativeGatewayStore(directory), f.before, []);
  assert.equal(await readFile(filename, 'utf8'), bytes);
});
