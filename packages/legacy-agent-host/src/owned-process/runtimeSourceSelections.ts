import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

import { FileRuntimeSourceIndex } from '../adapters/profile/FileRuntimeSourceIndex.js';
import { FileHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import { managementValuesEqual } from '../management/identity.js';
import { FileManagementCommandStore } from '../adapters/providers/FileManagementCommandStore.js';
import { nativeProfilePathSchema } from '../composition/nativeProcessProfile.js';
import { runtimeProfileSchema } from '../composition/runtimeProfile.js';
import { runtimeSourceGrantSchema } from '../composition/runtimeSourceContracts.js';
import { assertRuntimeSourceQualification } from '../composition/verifyRuntimeSourceCandidate.js';
import { readOriginalRuntimeSourcePublication, runtimeSourceNativeIdentityMatches,
  sameRuntimeSourceGrantAuthority, selectRuntimeSourceSeed, validateRuntimeSourceHistory,
  originalRuntimeSourceSelectionDigest, readStoredRuntimeSourcePublication,
  RuntimeSourceUnavailable } from '../composition/runtimeSourceGrantAuthority.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { providerManagementProfileSchema } from '../management/profile.js';

import type { RuntimeSourceRecord } from '../adapters/profile/FileRuntimeSourceIndex.js';
import type { PublishRuntimeSource, RuntimeSourceGrant } from '../composition/runtimeSourceContracts.js';
import type { StoredRuntimeSourceCommand } from '../management/commandRecords.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { PreparedRuntimeSourceSeed, PreparedRuntimeSourceSeeds } from '../composition/PreparedRuntimeSourceSeed.js';

/** Only existing source authority fields; this does not instantiate a Host or acquire a writer. */
export const runtimeSourceProcessContextSchema = z.object({
  owner: z.object({ ownerId: runtimeSourceGrantSchema.shape.ownerId,
    revision: runtimeSourceGrantSchema.shape.ownerRevision, storageRoot: nativeProfilePathSchema,
    profileId: runtimeSourceGrantSchema.shape.profileId.optional() }),
  // This private profile projection drops run/member/generation; the original grant remains strict.
  teams: z.array(z.object({ scope: z.object(runtimeSourceGrantSchema.shape.teamScopes.element.shape) })).max(256),
  creation: z.object({ contextIds: z.array(runtimeSourceGrantSchema.shape.contextId).max(256) }).optional(),
  management: z.array(providerManagementProfileSchema).max(256).optional(),
  runtime: runtimeProfileSchema.optional(),
});
export type RuntimeSourceProcessContext = z.infer<typeof runtimeSourceProcessContextSchema>;
export interface RetainedRuntimeSourceSelection {
  record: RuntimeSourceRecord;
  seed: ProviderManagementProfile;
}

const held = (): never => { throw new ManagementCommandError('held'); };
function present(path: string): boolean {
  try { lstatSync(path); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}

function readHistory(profile: RuntimeSourceProcessContext, assertCurrent: () => void) {
  assertCurrent();
  const root = profile.owner.storageRoot;
  if (realpathSync(root) !== root || !lstatSync(root).isDirectory()) held();
  const index = present(join(root, 'runtime-sources'))
    ? new FileRuntimeSourceIndex(root, assertCurrent, true).read()
    : { schemaVersion: 1 as const, records: [], current: [] };
  const commands = present(join(root, 'management-commands'))
    ? new FileManagementCommandStore(root, true) : undefined;
  validateRuntimeSourceHistory(index, { read: id => commands?.read(id) });
  // Match the Host's constructor: a successful receipt without its original published record is held.
  for (const receipt of commands?.list() ?? []) if (receipt.kind === 'runtime.source' &&
    receipt.phase === 'published' && !index.records.some(record =>
      record.commandId === receipt.commandId && record.revision === receipt.revision)) held();
  assertCurrent();
  return { index, commands };
}

/** Read the original published history; no directory creation, write, cleanup, native probe or retry. */
export function readRetainedRuntimeSourceSelections(
  profile: RuntimeSourceProcessContext,
  grants: readonly RuntimeSourceGrant[],
  assertCurrent: () => void,
  prepared?: PreparedRuntimeSourceSeeds,
  reference?: { sourceId: string; revision: string }
): RetainedRuntimeSourceSelection[] {
  const { index, commands } = readHistory(profile, assertCurrent);
  const selected: RetainedRuntimeSourceSelection[] = [];
  for (const record of index.records) {
    if (reference && (record.grant.targetId !== reference.sourceId || record.revision !== reference.revision)) continue;
    if (!grants.some(grant => sameRuntimeSourceGrantAuthority(grant, record.grant))) continue;
    let seed: ProviderManagementProfile;
    try { seed = selectRuntimeSourceSeed(profile, record.grant, true); }
    catch (error) { if (error instanceof RuntimeSourceUnavailable) continue; throw error; }
    const receipt = commands?.read(record.commandId);
    if (!receipt || receipt.kind !== 'runtime.source') return held();
    if (receipt.selectionDigest !== originalRuntimeSourceSelectionDigest(receipt, record.grant, seed, prepared))
      continue; // The Host likewise isolates a changed private seed without retargeting its history.
    // Older already-published receipts have the same validated record/fingerprint but no replay JSON.
    if (receipt.publicationJson) readOriginalRuntimeSourcePublication(receipt,
      grant => selectRuntimeSourceSeed(profile, grant, true), prepared);
    assertRuntimeSourceQualification(seed, record.candidate);
    if (record.candidate.nativeCli && !runtimeSourceNativeIdentityMatches(seed, record.candidate, receipt)) held();
    selected.push({ record, seed });
  }
  assertCurrent();
  return selected;
}

/** Only explicit recovery of a prepared, never-allocated original command may need a new version read. */
export function readPreparedRuntimeSourcePublication(
  profile: RuntimeSourceProcessContext, grant: RuntimeSourceGrant, assertCurrent: () => void,
  prepared?: PreparedRuntimeSourceSeeds
): PublishRuntimeSource | undefined {
  const { commands } = readHistory(profile, assertCurrent);
  selectRuntimeSourceSeed(profile, grant);
  const unfinished = [...commands?.list() ?? []].filter((row): row is StoredRuntimeSourceCommand =>
    row.kind === 'runtime.source' && row.sourceId === grant.targetId && row.phase !== 'published' &&
    (row.phase !== 'held' || row.resourceHeld));
  if (unfinished.length > 1) held();
  const saved = unfinished[0];
  if (!saved) return;
  const original = readOriginalRuntimeSourcePublication(saved, value => selectRuntimeSourceSeed(profile, value), prepared);
  if (!sameRuntimeSourceGrantAuthority(original.grant, grant)) held();
  assertRuntimeSourceQualification(selectRuntimeSourceSeed(profile, original.grant), original.candidate);
  assertCurrent();
  return saved.phase === 'prepared' && !saved.resourceHeld ? original : undefined;
}

/** Configuration can recheck only the same original source, never choose a new CLI or latest pointer. */
export function readRuntimeSourceConfigurationVersion(
  profile: RuntimeSourceProcessContext, grant: RuntimeSourceGrant,
  request: { commandId: string; expectedRevision: string }, assertCurrent: () => void,
  prepared?: PreparedRuntimeSourceSeeds, initial?: PreparedRuntimeSourceSeed
): PublishRuntimeSource | undefined {
  const { index, commands } = readHistory(profile, assertCurrent);
  const seed = selectRuntimeSourceSeed(profile, grant);
  if (seed.provider !== 'opencode') held();
  const prior = commands?.read(request.commandId);
  if (prior) {
    if (prior.kind !== 'runtime.source') return held();
    const original = readOriginalRuntimeSourcePublication(prior, value => selectRuntimeSourceSeed(profile, value), prepared);
    if (!sameRuntimeSourceGrantAuthority(original.grant, grant) || original.intent !== 'configuration' ||
        original.expectedRevision !== request.expectedRevision) held();
    assertRuntimeSourceQualification(seed, original.candidate);
    assertCurrent();
    return prior.phase === 'prepared' && !prior.resourceHeld ? original : undefined;
  }
  const previous = readRetainedRuntimeSourceSelections(profile, [grant], assertCurrent, prepared,
    { sourceId: grant.targetId, revision: request.expectedRevision })
    .find(value => value.record.revision === request.expectedRevision);
  if (!previous) {
    // A first captured-source configuration has no selected CLI and therefore needs no native read.
    const selected = initial ?? held();
    selected.assertMatches(seed, selected.fingerprintKdf);
    if (index.records.some(record => record.grant.targetId === grant.targetId) ||
        request.expectedRevision !== selected.selectionDigest(grant)) held();
    return;
  }
  assertCurrent();
  // This is a finite version selection only; the Host still owns the actual configuration snapshot.
  return { grant: previous.record.grant, commandId: request.commandId,
    expectedRevision: request.expectedRevision, candidate: previous.record.candidate };
}

/** Prepare exactly one original before synchronous Main custody selection; no Host write or native work. */
export async function prepareRetainedRuntimeSourceSelection(
  profile: RuntimeSourceProcessContext,
  grants: readonly RuntimeSourceGrant[],
  reference: { sourceId: string; revision: string },
  prepared: PreparedRuntimeSourceSeeds,
  assertCurrent: () => void
): Promise<void> {
  const { index, commands } = readHistory(profile, assertCurrent);
  const record = index.records.find(row => row.grant.targetId === reference.sourceId &&
    row.revision === reference.revision);
  if (!record || !grants.some(grant => sameRuntimeSourceGrantAuthority(grant, record.grant))) held();
  const selected = record ?? held(), receipt = commands?.read(selected.commandId);
  if (!receipt || receipt.kind !== 'runtime.source') return held();
  await prepareOriginalReceipt(profile, selected.grant, receipt, prepared, assertCurrent, selected);
}

/** Original recovery/configuration preparation occurs before the Main publication RPC is dispatched. */
export async function prepareRuntimeSourcePublicationSelection(
  profile: RuntimeSourceProcessContext,
  grant: RuntimeSourceGrant,
  request: { commandId?: string; expectedRevision?: string },
  prepared: PreparedRuntimeSourceSeeds,
  assertOriginal: () => void,
  assertOperationCurrent?: () => void
): Promise<PreparedRuntimeSourceSeed | undefined> {
  const assertCurrent = () => { assertOriginal(); assertOperationCurrent?.(); };
  const { index, commands } = readHistory(profile, assertCurrent);
  const seed = selectRuntimeSourceSeed(profile, grant);
  const commandId = request.commandId;
  if (commandId !== undefined) {
    const prior = commands?.read(commandId);
    if (prior) {
      if (prior.kind !== 'runtime.source') return held();
      await prepareOriginalReceipt(profile, grant, prior, prepared, assertOriginal,
        undefined, assertOperationCurrent);
      return;
    }
    if (request.expectedRevision === undefined) return held();
    const record = index.records.find(row => row.grant.targetId === grant.targetId &&
      row.revision === request.expectedRevision);
    if (record) {
      const receipt = commands?.read(record.commandId);
      if (!receipt || receipt.kind !== 'runtime.source') return held();
      await prepareOriginalReceipt(profile, record.grant, receipt, prepared, assertOriginal,
        record, assertOperationCurrent);
      return;
    }
    if (index.records.some(row => row.grant.targetId === grant.targetId)) return held();
    const profileId = profile.owner.profileId ?? held();
    const identity = new FileHostFingerprintIdentity(profile.owner.storageRoot,
      { ownerId: profile.owner.ownerId, profileId }, assertOriginal).readExisting() ?? held();
    const assertInitial = () => {
      assertCurrent();
      identity.assertCurrent();
      const current = readHistory(profile, assertCurrent);
      if (current.index.records.some(row => row.grant.targetId === grant.targetId) ||
          current.commands?.read(commandId) !== undefined ||
          !managementValuesEqual(selectRuntimeSourceSeed(profile, grant), seed)) held();
    };
    assertInitial();
    const initial = await prepared.prepare(seed, identity.value.fingerprintKdf,
      () => { assertOriginal(); identity.assertCurrent(); }, assertInitial);
    assertInitial();
    return initial;
  }
  const unfinished = [...commands?.list() ?? []].filter((row): row is StoredRuntimeSourceCommand =>
    row.kind === 'runtime.source' && row.sourceId === grant.targetId && row.phase !== 'published' &&
    (row.phase !== 'held' || row.resourceHeld));
  if (unfinished.length > 1) return held();
  if (unfinished[0]) await prepareOriginalReceipt(profile, grant, unfinished[0], prepared,
    assertOriginal, undefined, assertOperationCurrent);
}

async function prepareOriginalReceipt(
  profile: RuntimeSourceProcessContext,
  grant: RuntimeSourceGrant,
  receipt: StoredRuntimeSourceCommand,
  prepared: PreparedRuntimeSourceSeeds,
  assertCurrent: () => void,
  record?: RuntimeSourceRecord,
  assertOperationCurrent?: () => void
): Promise<void> {
  const input = receipt.publicationJson ? readStoredRuntimeSourcePublication(receipt) : undefined;
  const originalGrant = structuredClone(input?.grant ?? record?.grant ?? grant);
  if (!sameRuntimeSourceGrantAuthority(originalGrant, grant)) held();
  const seed = selectRuntimeSourceSeed(profile, originalGrant, true);
  const originalSeed = structuredClone(seed), requestedGrant = structuredClone(grant);
  const originalReceipt = structuredClone(receipt);
  if (record) {
    assertRuntimeSourceQualification(seed, record.candidate);
    if (record.candidate.nativeCli && !runtimeSourceNativeIdentityMatches(seed, record.candidate, receipt)) held();
  } else if (input) assertRuntimeSourceQualification(seed, input.candidate);
  const identity = receipt.selectionFingerprintKdf === undefined ? undefined :
    new FileHostFingerprintIdentity(profile.owner.storageRoot, {
      ownerId: profile.owner.ownerId, profileId: profile.owner.profileId ?? held(),
    }, assertCurrent).readExisting() ?? held();
  if (identity && !managementValuesEqual(identity.value.fingerprintKdf, receipt.selectionFingerprintKdf)) held();
  const lifetimeCurrent = () => {
    assertCurrent();
    identity?.assertCurrent();
    if (!managementValuesEqual(selectRuntimeSourceSeed(profile, originalGrant, true), originalSeed) ||
        !managementValuesEqual(seed, originalSeed) || !managementValuesEqual(grant, requestedGrant)) held();
  };
  const preparationCurrent = () => {
    lifetimeCurrent();
    assertOperationCurrent?.();
    const current = readHistory(profile, () => { assertCurrent(); assertOperationCurrent?.(); });
    if (!managementValuesEqual(current.commands?.read(receipt.commandId) ?? null, originalReceipt) ||
        (record && !managementValuesEqual(current.index.records.find(row =>
          row.commandId === record.commandId) ?? null, record))) held();
  };
  preparationCurrent();
  if (receipt.selectionFingerprintKdf !== undefined) {
    if (!input) held();
    await prepared.prepare(seed, receipt.selectionFingerprintKdf, lifetimeCurrent, preparationCurrent);
  }
  preparationCurrent();
  if (receipt.selectionDigest !== originalRuntimeSourceSelectionDigest(receipt, originalGrant, seed, prepared))
    throw new RuntimeSourceUnavailable();
}
