import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

import { FileRuntimeSourceIndex } from '../adapters/profile/FileRuntimeSourceIndex.js';
import { FileHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import { managementValuesEqual } from '../management/identity.js';
import { FileManagementCommandStore } from '../adapters/providers/FileManagementCommandStore.js';
import { nativeProfilePathSchema } from '../composition/nativeProcessProfile.js';
import { runtimeProfileSchema } from '../composition/runtimeProfile.js';
import {
  legacyRuntimeSourceGrantSchema,
  protectedRuntimeSourceGrantSchema,
  protectedRuntimeSourceInputSchema,
  emptyRuntimeSourceRevision,
} from '../composition/runtimeSourceContracts.js';
import { assertRuntimeSourceQualification } from '../composition/verifyRuntimeSourceCandidate.js';
import {
  readOriginalRuntimeSourcePublication,
  runtimeSourceNativeIdentityMatches,
  sameRuntimeSourceGrantAuthority,
  selectRuntimeSourceSeed,
  validateRuntimeSourceHistory,
  originalRuntimeSourceSelectionDigest,
  readStoredRuntimeSourcePublication,
  RuntimeSourceUnavailable,
} from '../composition/runtimeSourceGrantAuthority.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { providerManagementProfileSchema } from '../management/profile.js';

import type { RuntimeSourceRecord } from '../adapters/profile/FileRuntimeSourceIndex.js';
import type {
  PublishRuntimeSource,
  RuntimeSourceGrant,
} from '../composition/runtimeSourceContracts.js';
import type { StoredRuntimeSourceCommand } from '../management/commandRecords.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type {
  PreparedRuntimeSourceSeed,
  PreparedRuntimeSourceSeeds,
  PreparedRuntimeSourceCandidate,
} from '../composition/PreparedRuntimeSourceSeed.js';

/** Only existing source authority fields; this does not instantiate a Host or acquire a writer. */
export const runtimeSourceProcessContextSchema = z.object({
  owner: z.object({
    ownerId: legacyRuntimeSourceGrantSchema.shape.ownerId,
    revision: legacyRuntimeSourceGrantSchema.shape.ownerRevision,
    storageRoot: nativeProfilePathSchema,
    profileId: legacyRuntimeSourceGrantSchema.shape.profileId.optional(),
  }),
  // This private profile projection drops run/member/generation; the original grant remains strict.
  teams: z
    .array(
      z.object({ scope: z.object(legacyRuntimeSourceGrantSchema.shape.teamScopes.element.shape) })
    )
    .max(256),
  creation: z
    .object({ contextIds: z.array(legacyRuntimeSourceGrantSchema.shape.contextId).max(256) })
    .optional(),
  management: z.array(providerManagementProfileSchema).max(256).optional(),
  runtime: runtimeProfileSchema.optional(),
});
export type RuntimeSourceProcessContext = z.infer<typeof runtimeSourceProcessContextSchema>;
export interface RetainedRuntimeSourceSelection {
  record: RuntimeSourceRecord;
  seed: ProviderManagementProfile;
}

const held = (): never => {
  throw new ManagementCommandError('held');
};
function present(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

function readHistory(profile: RuntimeSourceProcessContext, assertCurrent: () => void) {
  assertCurrent();
  const root = profile.owner.storageRoot;
  if (realpathSync(root) !== root || !lstatSync(root).isDirectory()) held();
  const index = present(join(root, 'runtime-sources'))
    ? new FileRuntimeSourceIndex(root, assertCurrent, true).read()
    : { schemaVersion: 1 as const, records: [], current: [] };
  const commands = present(join(root, 'management-commands'))
    ? new FileManagementCommandStore(root, true)
    : undefined;
  validateRuntimeSourceHistory(index, { read: (id) => commands?.read(id) });
  // Match the Host's constructor: a successful receipt without its original published record is held.
  for (const receipt of commands?.list() ?? [])
    if (
      receipt.kind === 'runtime.source' &&
      receipt.phase === 'published' &&
      !index.records.some(
        (record) => record.commandId === receipt.commandId && record.revision === receipt.revision
      )
    )
      held();
  assertCurrent();
  return { index, commands };
}

/** Actual selected history and raw seed are captured synchronously before any material job. */
export function captureRetainedRuntimeSourceOriginal(
  profile: RuntimeSourceProcessContext,
  reference: { sourceId: string; revision: string },
  assertOriginal: () => void
) {
  const { index, commands } = readHistory(profile, assertOriginal);
  const rows = index.records.filter(
    (record) =>
      record.grant.targetId === reference.sourceId && record.revision === reference.revision
  );
  if (rows.length !== 1) return held();
  const record = rows[0]!,
    receipt = commands?.read(record.commandId);
  if (
    !receipt ||
    receipt.kind !== 'runtime.source' ||
    receipt.phase !== 'published' ||
    receipt.resourceHeld
  )
    return held();
  if (receipt.publicationJson) readStoredRuntimeSourcePublication(receipt, record);
  const seed = selectRuntimeSourceSeed(profile, record.grant, true);
  const originalSeed = structuredClone(seed);
  let lost = false;
  const assertCurrent = () => {
    if (lost) held();
    try {
      assertOriginal();
      const current = readHistory(profile, assertOriginal);
      if (
        !managementValuesEqual(
          current.index.records.find((value) => value.commandId === record.commandId) ?? null,
          record
        ) ||
        !managementValuesEqual(current.commands?.read(receipt.commandId) ?? null, receipt) ||
        !managementValuesEqual(
          selectRuntimeSourceSeed(profile, record.grant, true),
          originalSeed
        ) ||
        !managementValuesEqual(seed, originalSeed)
      )
        held();
      assertOriginal();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  assertCurrent();
  return Object.freeze({ record, receipt, seed, assertCurrent });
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
    if (
      reference &&
      (record.grant.targetId !== reference.sourceId || record.revision !== reference.revision)
    )
      continue;
    if (!grants.some((grant) => sameRuntimeSourceGrantAuthority(grant, record.grant))) continue;
    let seed: ProviderManagementProfile;
    try {
      seed = selectRuntimeSourceSeed(profile, record.grant, true);
    } catch (error) {
      if (error instanceof RuntimeSourceUnavailable) continue;
      throw error;
    }
    const receipt = commands?.read(record.commandId);
    if (!receipt || receipt.kind !== 'runtime.source') return held();
    if (
      receipt.selectionDigest !==
      originalRuntimeSourceSelectionDigest(receipt, record.grant, seed, prepared)
    )
      continue; // The Host likewise isolates a changed private seed without retargeting its history.
    // Older already-published receipts have the same validated record/fingerprint but no replay JSON.
    if (receipt.publicationJson)
      readOriginalRuntimeSourcePublication(
        receipt,
        (grant) => selectRuntimeSourceSeed(profile, grant, true),
        prepared
      );
    assertRuntimeSourceQualification(seed, record.candidate);
    if (
      record.candidate.nativeCli &&
      !runtimeSourceNativeIdentityMatches(seed, record.candidate, receipt)
    )
      held();
    selected.push({ record, seed });
  }
  assertCurrent();
  return selected;
}

/** Only explicit recovery of a prepared, never-allocated original command may need a new version read. */
export function readPreparedRuntimeSourcePublication(
  profile: RuntimeSourceProcessContext,
  grant: RuntimeSourceGrant,
  assertCurrent: () => void,
  prepared?: PreparedRuntimeSourceSeeds
): PublishRuntimeSource | undefined {
  const { commands } = readHistory(profile, assertCurrent);
  selectRuntimeSourceSeed(profile, grant);
  const unfinished = [...(commands?.list() ?? [])].filter(
    (row): row is StoredRuntimeSourceCommand =>
      row.kind === 'runtime.source' &&
      row.sourceId === grant.targetId &&
      row.phase !== 'published' &&
      (row.phase !== 'held' || row.resourceHeld)
  );
  if (unfinished.length > 1) held();
  const saved = unfinished[0];
  if (!saved) return;
  const original = readOriginalRuntimeSourcePublication(
    saved,
    (value) => selectRuntimeSourceSeed(profile, value),
    prepared
  );
  if (!sameRuntimeSourceGrantAuthority(original.grant, grant)) held();
  assertRuntimeSourceQualification(
    selectRuntimeSourceSeed(profile, original.grant),
    original.candidate
  );
  assertCurrent();
  return saved.phase === 'prepared' && !saved.resourceHeld ? original : undefined;
}

/** Configuration can recheck only the same original source, never choose a new CLI or latest pointer. */
export function readRuntimeSourceConfigurationVersion(
  profile: RuntimeSourceProcessContext,
  grant: RuntimeSourceGrant,
  request: { commandId: string; expectedRevision: string },
  assertCurrent: () => void,
  prepared?: PreparedRuntimeSourceSeeds,
  initial?: PreparedRuntimeSourceSeed
): PublishRuntimeSource | undefined {
  const { index, commands } = readHistory(profile, assertCurrent);
  const seed = selectRuntimeSourceSeed(profile, grant);
  if (seed.provider !== 'opencode') held();
  const prior = commands?.read(request.commandId);
  if (prior) {
    if (prior.kind !== 'runtime.source') return held();
    const original = readOriginalRuntimeSourcePublication(
      prior,
      (value) => selectRuntimeSourceSeed(profile, value),
      prepared
    );
    if (
      !sameRuntimeSourceGrantAuthority(original.grant, grant) ||
      original.intent !== 'configuration' ||
      original.expectedRevision !== request.expectedRevision
    )
      held();
    assertRuntimeSourceQualification(seed, original.candidate);
    assertCurrent();
    return prior.phase === 'prepared' && !prior.resourceHeld ? original : undefined;
  }
  const previous = readRetainedRuntimeSourceSelections(profile, [grant], assertCurrent, prepared, {
    sourceId: grant.targetId,
    revision: request.expectedRevision,
  }).find((value) => value.record.revision === request.expectedRevision);
  if (!previous) {
    // A first captured-source configuration has no selected CLI and therefore needs no native read.
    const selected = initial ?? held();
    selected.assertMatches(seed, selected.fingerprintKdf);
    if (
      index.records.some((record) => record.grant.targetId === grant.targetId) ||
      request.expectedRevision !== selected.selectionDigest(grant)
    )
      held();
    return;
  }
  assertCurrent();
  // This is a finite version selection only; the Host still owns the actual configuration snapshot.
  return {
    grant: previous.record.grant,
    commandId: request.commandId,
    expectedRevision: request.expectedRevision,
    candidate: previous.record.candidate,
  };
}

/** Prepare exactly one original before synchronous Main custody selection; no Host write or native work. */
export async function prepareRetainedRuntimeSourceSelection(
  profile: RuntimeSourceProcessContext,
  grants: readonly RuntimeSourceGrant[],
  reference: { sourceId: string; revision: string },
  prepared: PreparedRuntimeSourceSeeds,
  assertCurrent: () => void,
  assertOperationCurrent?: () => void,
  identity?: CapturedHostFingerprintIdentity
): Promise<RetainedRuntimeSourceSelection & { assertCurrent(): void }> {
  const { index, commands } = readHistory(profile, assertCurrent);
  const record = index.records.find(
    (row) => row.grant.targetId === reference.sourceId && row.revision === reference.revision
  );
  if (!record || !grants.some((grant) => sameRuntimeSourceGrantAuthority(grant, record.grant)))
    held();
  const selected = record ?? held(),
    receipt = commands?.read(selected.commandId);
  if (
    !receipt ||
    receipt.kind !== 'runtime.source' ||
    receipt.phase !== 'published' ||
    receipt.resourceHeld
  )
    return held();
  const completed = await prepareOriginalReceipt(
    profile,
    selected.grant,
    receipt,
    prepared,
    assertCurrent,
    selected,
    assertOperationCurrent,
    identity
  );
  return Object.freeze({
    record: selected,
    seed: selectRuntimeSourceSeed(profile, selected.grant, true),
    assertCurrent: completed,
  });
}

/** Capture exactly one original publication or its explicit absence before asynchronous work. */
export function captureRuntimeSourcePublicationOriginal(
  profile: RuntimeSourceProcessContext,
  grant: RuntimeSourceGrant,
  request: { commandId?: string; expectedRevision?: string },
  assertOriginal: () => void,
  assertGrant: (original: RuntimeSourceGrant) => void = (original) => {
    if (!sameRuntimeSourceGrantAuthority(grant, original)) held();
  }
) {
  const history = readHistory(profile, assertOriginal);
  const originalCommands = [...(history.commands?.list() ?? [])];
  const seed = selectRuntimeSourceSeed(profile, grant);
  const matches = (original: RuntimeSourceGrant) => {
    if (!('sourceAuthority' in grant)) return sameRuntimeSourceGrantAuthority(grant, original);
    assertGrant(original);
    if ('sourceAuthority' in original) return sameRuntimeSourceGrantAuthority(grant, original);
    const { sourceAuthority: _authority, ...legacy } = grant;
    return sameRuntimeSourceGrantAuthority({ ...legacy, targetId: original.targetId }, original);
  };
  const rows = history.index.records.filter((row) => matches(row.grant));
  const receipts = originalCommands.flatMap((receipt) => {
    if (receipt.kind !== 'runtime.source') return [];
    const record = history.index.records.find((row) => row.commandId === receipt.commandId);
    const originalGrant = receipt.publicationJson
      ? readStoredRuntimeSourcePublication(receipt, record).grant
      : (record?.grant ?? held());
    return matches(originalGrant) ? [{ receipt, record, grant: originalGrant }] : [];
  });
  const unfinished = receipts.filter(
    ({ receipt, record }) =>
      receipt.phase !== 'published' &&
      (record !== undefined || receipt.phase !== 'held' || receipt.resourceHeld)
  );
  if (unfinished.length > 1) held();
  const prior =
    request.commandId === undefined
      ? unfinished[0]
      : receipts.find((row) => row.receipt.commandId === request.commandId);
  if (request.commandId !== undefined && history.commands?.read(request.commandId) && !prior)
    held();
  let selected = prior;
  let publication: PublishRuntimeSource | undefined;
  let initial = false;
  if (prior) {
    const original = prior.receipt.publicationJson
      ? readStoredRuntimeSourcePublication(prior.receipt, prior.record)
      : undefined;
    if (
      request.commandId !== undefined &&
      (!original ||
        original.intent !== 'configuration' ||
        original.expectedRevision !== request.expectedRevision)
    )
      held();
    // An indexed original or an unknown native outcome never creates another --version admission.
    if (!prior.record && prior.receipt.phase === 'prepared' && !prior.receipt.resourceHeld) {
      if (!original) held();
      publication = original;
    }
  } else if (request.commandId !== undefined) {
    if (unfinished.length || request.expectedRevision === undefined) return held();
    const tails = rows.filter((row) =>
      history.index.current.some((pointer) => pointer.revision === row.revision)
    );
    if (tails.length > 1) held();
    const previous = tails[0];
    if (previous) {
      if (previous.revision !== request.expectedRevision) held();
      selected = receipts.find((row) => row.record?.commandId === previous.commandId);
      if (!selected || selected.receipt.phase !== 'published' || selected.receipt.resourceHeld)
        held();
      publication = {
        grant: previous.grant,
        commandId: request.commandId,
        expectedRevision: request.expectedRevision,
        candidate: previous.candidate,
      };
    } else if ('sourceAuthority' in grant) {
      if (rows.length || request.expectedRevision !== emptyRuntimeSourceRevision(grant.targetId))
        held();
    } else initial = true;
  }
  const snapshot = structuredClone({
    grant,
    request,
    seed,
    selected: selected ?? null,
    publication: publication ?? null,
    initial,
  });
  let lost = false;
  const stable = () => {
    if (lost) held();
    try {
      assertOriginal();
      if (
        !managementValuesEqual(grant, snapshot.grant) ||
        !managementValuesEqual(request, snapshot.request) ||
        !managementValuesEqual(selectRuntimeSourceSeed(profile, grant), snapshot.seed)
      )
        held();
      if (selected) assertGrant(selected.grant);
      assertOriginal();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  const assertCurrent = () => {
    stable();
    try {
      const current = readHistory(profile, stable);
      if (
        selected &&
        (!managementValuesEqual(
          current.commands?.read(selected.receipt.commandId) ?? null,
          selected.receipt
        ) ||
          (selected.record &&
            !managementValuesEqual(
              current.index.records.find((row) => row.commandId === selected.record!.commandId) ??
                null,
              selected.record
            )))
      )
        held();
      if (!prior && request.commandId !== undefined && current.commands?.read(request.commandId))
        held();
      if (
        !selected &&
        (!managementValuesEqual(current.index, history.index) ||
          !managementValuesEqual([...(current.commands?.list() ?? [])], originalCommands))
      )
        held();
      stable();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  assertCurrent();
  const requiresIdentity =
    initial ||
    (publication !== undefined && selected?.receipt.selectionFingerprintKdf !== undefined);
  return Object.freeze({
    snapshot,
    assertCurrent,
    requiresIdentity,
    async prepare(
      prepared: PreparedRuntimeSourceSeeds,
      assertOperation: () => void,
      identity?: CapturedHostFingerprintIdentity
    ) {
      const preparing = () => {
        assertCurrent();
        assertOperation();
        assertCurrent();
      };
      preparing();
      let initialProof: PreparedRuntimeSourceSeed | undefined;
      let completed: () => void = stable;
      if (publication && selected) {
        if (
          'sourceAuthority' in grant &&
          selected.receipt.selectionFingerprintKdf !== undefined &&
          !identity
        )
          held();
        completed = await prepareOriginalReceipt(
          profile,
          selected.grant,
          selected.receipt,
          prepared,
          stable,
          selected.record,
          preparing,
          identity,
          prior !== undefined
        );
      } else if (initial) {
        const header =
          identity ??
          new FileHostFingerprintIdentity(
            profile.owner.storageRoot,
            { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId ?? held() },
            stable
          ).readExisting() ??
          held();
        const material = () => {
          stable();
          header.assertCurrent();
        };
        initialProof = await prepared.prepare(
          seed,
          header.value.fingerprintKdf,
          material,
          preparing
        );
        if (initialProof.selectionDigest(grant) !== request.expectedRevision) held();
        completed = () => {
          material();
          initialProof!.assertMatches(seed, header.value.fingerprintKdf);
        };
      }
      preparing();
      completed();
      // Host-produced companions stay inside the actual original proof, not the public publication request.
      const value =
        publication === undefined
          ? undefined
          : {
              grant: publication.grant,
              commandId: publication.commandId,
              expectedRevision: publication.expectedRevision,
              candidate: publication.candidate,
              ...(publication.intent ? { intent: publication.intent } : {}),
            };
      return Object.freeze({ publication: value, initial: initialProof, assertCurrent: completed });
    },
  });
}

/** Compatibility preparation of the same captured original; callers can retain its explicit carrier. */
export async function prepareRuntimeSourcePublicationSelection(
  profile: RuntimeSourceProcessContext,
  grant: RuntimeSourceGrant,
  request: { commandId?: string; expectedRevision?: string },
  prepared: PreparedRuntimeSourceSeeds,
  assertOriginal: () => void,
  assertOperationCurrent?: () => void
): Promise<PreparedRuntimeSourceSeed | undefined> {
  const original = captureRuntimeSourcePublicationOriginal(profile, grant, request, assertOriginal);
  return (await original.prepare(prepared, assertOperationCurrent ?? assertOriginal)).initial;
}

async function prepareOriginalReceipt(
  profile: RuntimeSourceProcessContext,
  grant: RuntimeSourceGrant,
  receipt: StoredRuntimeSourceCommand,
  prepared: PreparedRuntimeSourceSeeds,
  assertCurrent: () => void,
  record?: RuntimeSourceRecord,
  assertOperationCurrent?: () => void,
  suppliedIdentity?: CapturedHostFingerprintIdentity,
  allowPublicationProgress = false
): Promise<() => void> {
  const input = receipt.publicationJson ? readStoredRuntimeSourcePublication(receipt) : undefined;
  const originalGrant = structuredClone(input?.grant ?? record?.grant ?? grant);
  if (!sameRuntimeSourceGrantAuthority(originalGrant, grant)) held();
  const seed = selectRuntimeSourceSeed(profile, originalGrant, true);
  const originalSeed = structuredClone(seed),
    requestedGrant = structuredClone(grant);
  const originalReceipt = structuredClone(receipt);
  if (record) {
    assertRuntimeSourceQualification(seed, record.candidate);
    if (
      record.candidate.nativeCli &&
      !runtimeSourceNativeIdentityMatches(seed, record.candidate, receipt)
    )
      held();
  } else if (input) assertRuntimeSourceQualification(seed, input.candidate);
  const identity =
    receipt.selectionFingerprintKdf === undefined
      ? suppliedIdentity
      : (suppliedIdentity ??
        new FileHostFingerprintIdentity(
          profile.owner.storageRoot,
          {
            ownerId: profile.owner.ownerId,
            profileId: profile.owner.profileId ?? held(),
          },
          assertCurrent
        ).readExisting() ??
        held());
  if (
    identity &&
    (identity.value.ownerId !== profile.owner.ownerId ||
      identity.value.profileId !== profile.owner.profileId ||
      (receipt.selectionFingerprintKdf !== undefined &&
        !managementValuesEqual(identity.value.fingerprintKdf, receipt.selectionFingerprintKdf)))
  )
    held();
  const lifetimeCurrent = () => {
    assertCurrent();
    identity?.assertCurrent();
    if (
      !managementValuesEqual(selectRuntimeSourceSeed(profile, originalGrant, true), originalSeed) ||
      !managementValuesEqual(seed, originalSeed) ||
      !managementValuesEqual(grant, requestedGrant)
    )
      held();
  };
  const immutable = (saved: StoredRuntimeSourceCommand) => {
    const {
      phase: _phase,
      resourceHeld: _held,
      nativeVersion: _native,
      seedNativeVersion: _seed,
      reason: _reason,
      ...body
    } = saved;
    return body;
  };
  let materialLost = false;
  const materialCurrent = () => {
    if (materialLost) held();
    try {
      lifetimeCurrent();
      const current = readHistory(profile, assertCurrent);
      const actual = current.commands?.read(receipt.commandId);
      if (
        !actual ||
        actual.kind !== 'runtime.source' ||
        !managementValuesEqual(
          allowPublicationProgress ? immutable(actual) : actual,
          allowPublicationProgress ? immutable(originalReceipt) : originalReceipt
        ) ||
        (record &&
          !managementValuesEqual(
            current.index.records.find((row) => row.commandId === record.commandId) ?? null,
            record
          ))
      )
        held();
      lifetimeCurrent();
    } catch (error) {
      materialLost = true;
      throw error;
    }
  };
  const preparationCurrent = () => {
    lifetimeCurrent();
    assertOperationCurrent?.();
    const current = readHistory(profile, () => {
      assertCurrent();
      assertOperationCurrent?.();
    });
    if (
      !managementValuesEqual(current.commands?.read(receipt.commandId) ?? null, originalReceipt) ||
      (record &&
        !managementValuesEqual(
          current.index.records.find((row) => row.commandId === record.commandId) ?? null,
          record
        ))
    )
      held();
  };
  preparationCurrent();
  let seedProof: PreparedRuntimeSourceSeed | undefined;
  if (receipt.selectionFingerprintKdf !== undefined) {
    if (!input) held();
    seedProof = await prepared.prepare(
      seed,
      receipt.selectionFingerprintKdf,
      lifetimeCurrent,
      preparationCurrent
    );
  }
  preparationCurrent();
  if (
    receipt.selectionDigest !==
    originalRuntimeSourceSelectionDigest(receipt, originalGrant, seed, prepared, lifetimeCurrent)
  )
    throw new RuntimeSourceUnavailable();
  const protectedInput = Object.hasOwn(receipt, 'sourceIdentity')
    ? protectedRuntimeSourceInputSchema.parse(input)
    : undefined;
  let candidate: PreparedRuntimeSourceCandidate | undefined;
  if (protectedInput)
    candidate = await (seedProof ?? held()).prepareCandidate(
      protectedRuntimeSourceGrantSchema.parse(originalGrant),
      protectedInput.candidate,
      materialCurrent,
      preparationCurrent
    );
  const completed = () => {
    materialCurrent();
    if (
      protectedInput &&
      !managementValuesEqual(
        (seedProof ?? held()).candidateIdentity(
          candidate ?? held(),
          protectedInput.grant,
          protectedInput.candidate
        ),
        protectedInput.sourceIdentity
      )
    )
      held();
    lifetimeCurrent();
  };
  preparationCurrent();
  completed();
  return completed;
}
