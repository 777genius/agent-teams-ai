import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { GatewayMemberBindingDto } from '../../../src/features/gateway-provider/contracts/index.ts';
import type {
  GatewayBindingSnapshot,
  GatewayProviderState,
  GatewayUsageSource,
  MemberGatewayBinding,
} from '../../../src/features/gateway-provider/core/domain/index.ts';

export interface NativeGatewayReceipt {
  receipt: GatewayMemberBindingDto;
  binding: MemberGatewayBinding;
  source: GatewayUsageSource;
}

export interface NativeGatewayDetach {
  before: NativeGatewayReceipt;
  staged: NativeGatewayReceipt;
}

/** Observe the existing fixture store only; never mutate custody or decrypt credentials. */
export async function readNativeGatewayStore(userData: string): Promise<GatewayProviderState> {
  const state = JSON.parse(
    await readFile(path.join(userData, 'data', 'gateway-provider', 'store.json'), 'utf8')
  ) as GatewayProviderState;
  assert(Array.isArray(state.bindings) && Array.isArray(state.sources));
  return state;
}

const bindingIdentity = (binding: MemberGatewayBinding) => ({
  teamName: binding.teamName,
  memberName: binding.memberName,
  ownershipSelection: binding.ownershipSelection,
  profileId: binding.profileId,
  apiKeyRef: binding.apiKeyRef,
  gatewayUsageRef: binding.gatewayUsageRef,
  boundAt: binding.boundAt,
});
const sourceIdentity = (source: GatewayUsageSource) => ({
  teamName: source.teamName,
  memberName: source.memberName,
  ownershipSelection: source.ownershipSelection,
  gatewayUsageRef: source.gatewayUsageRef,
  canonicalEndpoint: source.canonicalEndpoint,
  secretStorageRef: source.secretStorageRef,
  keyFingerprint: source.keyFingerprint,
  keyFingerprintKdf: source.keyFingerprintKdf,
  managed: source.managed,
});
const previousIdentity = (receipt: GatewayBindingSnapshot) => ({
  ownershipSelection: receipt.ownershipSelection,
  profileId: receipt.profileId,
  apiKeyRef: receipt.apiKeyRef,
  gatewayUsageRef: receipt.gatewayUsageRef,
  boundAt: receipt.boundAt,
  model: receipt.model,
  draftOwner: receipt.draftOwner,
});

export function captureNativeGatewayReceipt(
  state: GatewayProviderState,
  receipt: GatewayMemberBindingDto
): NativeGatewayReceipt {
  const matches = state.bindings.filter(
    (binding) => binding.gatewayUsageRef === receipt.gatewayUsageRef
  );
  assert.equal(matches.length, 1, 'The exact original funding receipt must be durable');
  const binding = matches[0];
  assert.equal(
    binding.boundAt,
    receipt.boundAt,
    'The original binding receipt must not be replaced'
  );
  assert.equal(
    binding.memberName,
    receipt.memberName,
    'The source must belong to its original participant'
  );
  const sources = state.sources.filter(
    (source) => source.gatewayUsageRef === receipt.gatewayUsageRef
  );
  assert.equal(sources.length, 1, 'The original funding source must remain unique');
  const source = sources[0];
  assert.equal(binding.profileId, receipt.profileId);
  assert.equal(source.teamName, binding.teamName);
  assert.equal(source.memberName, binding.memberName);
  assert.equal(source.secretStorageRef, binding.apiKeyRef);
  assert.equal(source.hasActiveBinding, true, 'Draft custody must not be retired before Save');
  assert.equal(source.managed?.kind, 'gettok');
  assert.deepEqual(source.managed, receipt.managed, 'The issued native recipient must stay exact');
  return structuredClone({ receipt, binding, source });
}

export function assertNativeGatewayDetachRetained(
  state: GatewayProviderState,
  before: NativeGatewayReceipt,
  draftBindings: GatewayMemberBindingDto[],
  expectedOwner = before.binding.draftOwner
): NativeGatewayReceipt {
  // The same document's public read hides only its own staged detach. Combine
  // that observation with the retained row to identify a newly introduced owner.
  assert(
    !draftBindings.some((binding) => binding.memberName === before.receipt.memberName),
    'The editor draft view must exclude its explicitly detached participant'
  );
  const retained = captureNativeGatewayReceipt(state, before.receipt);
  assert.deepEqual(bindingIdentity(retained.binding), bindingIdentity(before.binding));
  assert.deepEqual(sourceIdentity(retained.source), sourceIdentity(before.source));
  assert.equal(retained.source.draftOwner, before.source.draftOwner);
  assert.equal(retained.source.draftOnly, before.source.draftOnly);
  const owner = retained.binding.draftOwner;
  assert(
    typeof owner === 'string' && owner.length > 0,
    'The staged detach must retain its draft owner'
  );
  if (expectedOwner !== undefined)
    assert.equal(owner, expectedOwner, 'The original draft owner must not change');
  const change = retained.binding.draftChange;
  assert(change?.kind === 'detach', 'The retained receipt must describe this staged detach');
  if (before.binding.draftChange) {
    assert.equal(before.binding.draftChange.kind, 'replacement');
    assert.deepEqual(change.previous, before.binding.draftChange.previous);
  } else {
    const previous = change.previous;
    assert(previous, 'A saved participant must retain its exact rollback receipt');
    assert.deepEqual(
      previousIdentity(previous),
      previousIdentity({ ...before.binding, model: before.receipt.managedModelRoute })
    );
  }
  return retained;
}

export function assertNativeGatewayReceiptRestored(
  state: GatewayProviderState,
  before: NativeGatewayReceipt
): void {
  const restored = captureNativeGatewayReceipt(state, before.receipt);
  assert.deepEqual(bindingIdentity(restored.binding), bindingIdentity(before.binding));
  assert.deepEqual(sourceIdentity(restored.source), sourceIdentity(before.source));
  assert.equal(restored.binding.draftOwner, before.binding.draftOwner);
  assert.deepEqual(restored.binding.draftChange, before.binding.draftChange);
  assert.equal(restored.source.draftOwner, before.source.draftOwner);
  assert.equal(restored.source.draftOnly, before.source.draftOnly);
}

export function assertNativeGatewayDetachCommitted(
  state: GatewayProviderState,
  before: NativeGatewayReceipt
): void {
  assert(
    !state.bindings.some(
      (binding) =>
        binding.gatewayUsageRef === before.binding.gatewayUsageRef ||
        (binding.teamName === before.binding.teamName &&
          binding.memberName === before.binding.memberName)
    ),
    'Save must retire the actual binding, not only hide a staged detach'
  );
  const retained = state.sources.filter(
    (source) => source.gatewayUsageRef === before.source.gatewayUsageRef
  );
  assert(retained.length <= 1, 'The retired source must remain unique');
  if (retained.length) {
    assert.deepEqual(sourceIdentity(retained[0]), sourceIdentity(before.source));
    assert.equal(retained[0].hasActiveBinding, false);
    assert.equal(retained[0].draftOwner, undefined);
    assert.equal(retained[0].draftOnly, undefined);
    assert(
      typeof retained[0].lastUnboundAt === 'string',
      'The original source retirement must be durable'
    );
  } else {
    assert(
      before.source.draftOnly && !before.source.hasRuntimeArtifact,
      'A previously consumed source must remain available for original Usage history'
    );
  }
}

/** Only the exact acknowledged draft may still be waiting for Save reconciliation. */
export function observeNativeGatewayDetachCommit(
  state: GatewayProviderState,
  detach: NativeGatewayDetach,
  draftBindings: GatewayMemberBindingDto[]
): boolean {
  const original = detach.before.binding;
  if (
    state.bindings.some(
      (binding) =>
        binding.gatewayUsageRef === original.gatewayUsageRef ||
        (binding.teamName === original.teamName && binding.memberName === original.memberName)
    )
  ) {
    assertNativeGatewayDetachRetained(
      state,
      detach.before,
      draftBindings,
      detach.staged.binding.draftOwner
    );
    return false;
  }
  assert(
    !draftBindings.some((binding) => binding.memberName === original.memberName),
    'The saved ordinary participant must not retain a public managed binding'
  );
  assertNativeGatewayDetachCommitted(state, detach.before);
  return true;
}
