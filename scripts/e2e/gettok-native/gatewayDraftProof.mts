import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { stableJsonStringify } from '../../../src/features/application-command-ledger/core/domain/stableJson.ts';
import { parseHostTeamSelectionKey } from '../../../src/features/agent-backend/contracts/teamSelection.ts';
import { parseHostTeamRunId } from '../../../src/features/agent-backend/contracts/teamRunSelection.ts';

import type { BackendConnectionSnapshot } from '../../../src/features/agent-backend/contracts/connections.ts';
import type { BackendRosterConfiguration } from '../../../src/features/agent-backend/contracts/roster.ts';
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

export interface NativeAddOwner {
  authoredName: string;
  selection: string;
  executionTeam: string;
  runId: string;
  roster: BackendRosterConfiguration;
}
interface AddIntentRow {
  command_id: string;
  idempotency_key: string;
  payload_hash: string;
  metadata_json: string;
  status: string;
  result_hash: string | null;
  result_json: string | null;
}
export interface NativeAddIntentBaseline {
  database: DatabaseSync;
  file: string;
  fileIdentity: string;
  ownerIdentity: string;
  owner: NativeAddOwner;
  source: NativeGatewayReceipt;
  rows: AddIntentRow[];
}
const addHash = (value: string) => `sha256:${createHash('sha256').update(value).digest('hex')}`;
const addObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const addCodes = new Set([
  'invalid',
  'conflict',
  'forbidden',
  'hold',
  'busy',
  'unavailable',
  'budget-blocked',
  'shutting-down',
]);
function addOwnerIdentity(owner: NativeAddOwner, catalog: BackendConnectionSnapshot): string {
  assert.equal(catalog.state, 'ready');
  assert.equal(catalog.unavailableOwners?.length ?? 0, 0);
  const selected = [owner.selection, owner.executionTeam].map((key) => {
    const matches = catalog.bindings.filter(
      (row) => row.handle.handleId === parseHostTeamSelectionKey(key)
    );
    assert.equal(matches.length, 1);
    return matches[0]!;
  });
  const [logical, child] = selected;
  assert(!logical!.projectContext && logical!.ownerResourceRef);
  assert.equal(child!.ownerResourceRef, logical!.ownerResourceRef);
  assert.equal(child!.projectContext?.logicalHandleId, logical!.handle.handleId);
  assert(typeof child!.teamResourceRef === 'string' && child!.teamResourceRef);
  assert.equal(parseHostTeamRunId(owner.runId).handleId, child!.handle.handleId);
  return stableJsonStringify(
    selected.map(({ handle, ownerResourceRef, teamResourceRef, projectContext }) => ({
      handle,
      ownerResourceRef,
      teamResourceRef: teamResourceRef ?? null,
      projectContext: projectContext ?? null,
    }))
  );
}
function addDatabaseIdentity(file: string): string {
  const info = lstatSync(file);
  assert(info.isFile() && !info.isSymbolicLink() && info.size > 0 && info.size <= 64 * 1024 * 1024);
  assert.equal(
    realpathSync(file),
    path.join(realpathSync(path.dirname(file)), path.basename(file))
  );
  return `${info.dev}:${info.ino}`;
}
function readAddIntents(database: DatabaseSync, scope: string): AddIntentRow[] {
  const rows = database
    .prepare(
      `SELECT command_id, idempotency_key, payload_hash, status, result_hash,
    CASE WHEN length(CAST(metadata_json AS BLOB)) <= 65536 THEN metadata_json END AS metadata_json,
    CASE WHEN length(CAST(result_json AS BLOB)) <= 16384 THEN result_json END AS result_json
    FROM application_command_ledger WHERE namespace = ? AND scope_key = ? AND operation = ? LIMIT 65`
    )
    .all('captured-team-roster', scope, 'team.roster.replace') as unknown as AddIntentRow[];
  assert(rows.length <= 64);
  for (const row of rows) {
    assert(/^[0-9a-f-]{36}$/.test(row.command_id) && row.idempotency_key === row.command_id);
    assert(/^sha256:[0-9a-f]{64}$/.test(row.payload_hash) && typeof row.metadata_json === 'string');
    assert(
      [
        'started',
        'completed',
        'failed_retryable',
        'failed_terminal',
        'unknown_after_timeout',
      ].includes(row.status)
    );
    const intent: unknown = JSON.parse(row.metadata_json);
    assert(addObject(intent) && addObject(intent.handle));
    assert(
      intent.commandId === row.command_id &&
        intent.handle.handleId === scope &&
        intent.operation === 'team.roster.replace'
    );
    assert.equal(addHash(stableJsonStringify(intent)), row.payload_hash);
  }
  assert.equal(new Set(rows.map((row) => row.command_id)).size, rows.length);
  return rows;
}

/** Read the original Main intent in-place, including WAL; never start storage or reconcile Host work. */
export async function captureNativeAddIntentBaseline(
  userData: string,
  owner: NativeAddOwner,
  receipt: GatewayMemberBindingDto,
  catalog: BackendConnectionSnapshot
): Promise<NativeAddIntentBaseline> {
  const store = lstatSync(path.join(userData, 'data', 'gateway-provider', 'store.json'));
  assert(store.isFile() && !store.isSymbolicLink() && store.size <= 1024 * 1024);
  const source = captureNativeGatewayReceipt(await readNativeGatewayStore(userData), receipt);
  assert.equal(source.binding.teamName, owner.authoredName);
  assert.equal(source.binding.ownershipSelection, owner.selection);
  assert.equal(source.source.ownershipSelection, owner.selection);
  assert(receipt.managedModelRoute);
  const ownerIdentity = addOwnerIdentity(owner, catalog);
  const file = path.join(userData, 'storage', 'app.db'),
    fileIdentity = addDatabaseIdentity(file);
  const database = new DatabaseSync(file, { readOnly: true, timeout: 0 });
  try {
    return {
      database,
      file,
      fileIdentity,
      ownerIdentity,
      owner: structuredClone(owner),
      source,
      rows: readAddIntents(database, parseHostTeamSelectionKey(owner.selection)),
    };
  } catch (error) {
    database.close();
    throw error;
  }
}

/** Closed diagnostic facts only; completed ledger execution can contain a rejected domain result. */
export async function observeNativeAddIntent(
  baseline: NativeAddIntentBaseline | undefined,
  catalog: BackendConnectionSnapshot
): Promise<Record<string, unknown>> {
  if (!baseline) return { intent: 'unavailable' };
  try {
    const { owner, source, database, file } = baseline;
    assert.equal(addOwnerIdentity(owner, catalog), baseline.ownerIdentity);
    assert.equal(addDatabaseIdentity(file), baseline.fileIdentity);
    const rows = readAddIntents(database, parseHostTeamSelectionKey(owner.selection));
    for (const old of baseline.rows)
      assert.equal(
        rows.find((row) => row.command_id === old.command_id)?.payload_hash,
        old.payload_hash
      );
    const added = rows.filter(
      (row) => !baseline.rows.some((old) => old.command_id === row.command_id)
    );
    if (added.length !== 1) return { intent: added.length ? 'ambiguous' : 'unavailable' };
    const row = added[0]!,
      request: unknown = JSON.parse(row.metadata_json);
    assert(addObject(request) && addObject(request.handle) && addObject(request.payload));
    assert.deepEqual(Object.keys(request).sort(), ['commandId', 'handle', 'operation', 'payload']);
    assert.deepEqual(Object.keys(request.handle), ['handleId']);
    assert.equal(addHash(stableJsonStringify(request)), row.payload_hash);
    assert.equal(request.commandId, row.command_id);
    assert.equal(request.operation, 'team.roster.replace');
    assert.equal(request.handle.handleId, parseHostTeamSelectionKey(owner.selection));
    const payload = request.payload;
    assert(
      typeof payload.expectedRevision === 'string' &&
        /^[a-f0-9]{64}$/.test(payload.expectedRevision)
    );
    assert.deepEqual(Object.keys(payload).sort(), ['expectedRevision', 'members']);
    assert(Array.isArray(payload.members) && payload.members.every(addObject));
    const members = payload.members,
      receipt = source.receipt;
    const target = members.filter((member) => member.name === receipt.memberName);
    assert.equal(target.length, 1);
    assert.equal(target[0]!.providerId, 'opencode');
    assert.equal(target[0]!.model, receipt.managedModelRoute);
    assert.deepEqual(
      members.filter((member) => member.name !== receipt.memberName),
      owner.roster.members
        .filter((member) => member.role !== 'lead')
        .map((member) => ({ ...member.settings, name: member.name }))
    );
    let result: Record<string, unknown> = { outcome: 'unavailable' };
    if (row.status === 'completed') {
      assert(typeof row.result_json === 'string' && addHash(row.result_json) === row.result_hash);
      const envelope: unknown = JSON.parse(row.result_json);
      assert(
        addObject(envelope) &&
          envelope.__applicationCommandResultVersion === 1 &&
          envelope.kind === 'json'
      );
      assert(addObject(envelope.value));
      if ('rejected' in envelope.value) {
        const rejected = envelope.value.rejected;
        assert(addObject(rejected) && rejected.ok === false && rejected.outcome === 'rejected');
        assert(typeof rejected.code === 'string' && addCodes.has(rejected.code));
        result = { outcome: 'rejected', code: rejected.code };
      }
    }
    const evidence: Record<string, unknown> = {
      intent: 'unique',
      commandId: row.command_id,
      logicalHandle: parseHostTeamSelectionKey(owner.selection),
      executionHandle: parseHostTeamSelectionKey(owner.executionTeam),
      launchId: parseHostTeamRunId(owner.runId).launchId,
      payloadHash: row.payload_hash,
      status: row.status,
      result,
      ownerMatches: true,
      memberAndModelMatch: true,
      fundingCurrentness: 'unavailable',
      gateway: { state: 'unavailable' },
    };
    try {
      const userData = path.dirname(path.dirname(file));
      const store = lstatSync(path.join(userData, 'data', 'gateway-provider', 'store.json'));
      assert(store.isFile() && !store.isSymbolicLink() && store.size <= 1024 * 1024);
      const state = await readNativeGatewayStore(userData);
      evidence.fundingCurrentness = 'changed';
      const current = state.bindings.filter(
        (entry) => entry.teamName === owner.authoredName && entry.memberName === receipt.memberName
      );
      assert(current.length <= 1);
      if (current[0])
        assert.deepEqual(bindingIdentity(current[0]), bindingIdentity(source.binding));
      const retained = state.sources.filter(
        (entry) => entry.gatewayUsageRef === receipt.gatewayUsageRef
      );
      assert(retained.length <= 1);
      if (retained[0]) assert.deepEqual(sourceIdentity(retained[0]), sourceIdentity(source.source));
      evidence.fundingCurrentness = retained[0] ? 'retained' : 'not-retained';
      const runsFile = path.join(userData, 'data', 'gateway-provider', 'runs.json');
      const info = lstatSync(runsFile);
      assert(info.isFile() && !info.isSymbolicLink() && info.size <= 1024 * 1024);
      const runs = JSON.parse(await readFile(runsFile, 'utf8')) as {
        schemaVersion: unknown;
        snapshots: unknown[];
      };
      assert(
        runs.schemaVersion === 1 && Array.isArray(runs.snapshots) && runs.snapshots.length <= 256
      );
      const matches = runs.snapshots
        .filter(addObject)
        .filter(
          (entry) =>
            entry.gatewayUsageRef === receipt.gatewayUsageRef &&
            addObject(entry.host) &&
            entry.host.commandId === row.command_id
        );
      assert.equal(matches.length, 1);
      const entry = matches[0]!,
        host = entry.host;
      assert(
        entry.teamName === owner.authoredName &&
          entry.memberName === receipt.memberName &&
          addObject(host)
      );
      assert(
        host.commandId === row.command_id &&
          host.operation === 'launch' &&
          entry.providerId === 'opencode' &&
          host.contextId === 'local'
      );
      assert(addObject(host.original) && addObject(host.original.handle));
      assert(
        host.original.commandId === row.command_id && host.original.method === 'team.roster.replace'
      );
      assert.equal(host.original.handle.handleId, request.handle.handleId);
      assert.equal(host.original.contextId, host.contextId);
      assert.equal(host.original.ownerResourceRef, host.ownerResourceRef);
      assert.equal(host.ownerResourceRef, JSON.parse(baseline.ownerIdentity)[0].ownerResourceRef);
      assert.deepEqual(host.original.payload, payload);
      const capture = entry.hostCapturedBinding;
      if (capture !== undefined) {
        assert(
          addObject(capture) &&
            entry.hostHandleId === parseHostTeamSelectionKey(owner.executionTeam)
        );
        assert(
          ['backendId', 'teamId', 'runId', 'memberId', 'generation'].every(
            (key) => typeof capture[key] === 'string' && capture[key]
          )
        );
        assert.equal(capture.runId, parseHostTeamRunId(owner.runId).launchId);
      }
      evidence.gateway = {
        state: 'matched',
        dispatchRecorded: entry.hostDispatched === true,
        captureRecorded: capture !== undefined,
        captureJoin: capture !== undefined ? 'original-handle-and-launch-only' : 'unavailable',
        metadataRunRowsPresent: Array.isArray(entry.runs) && entry.runs.length > 0,
        endedRecorded: typeof entry.endedAt === 'string',
        noAllocationRecorded: entry.hostNoAllocation === true,
      };
    } catch {
      /* Missing Gateway metadata cannot erase the earlier Main intent. */
    }
    return evidence;
  } catch {
    return { intent: 'unavailable' };
  }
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
