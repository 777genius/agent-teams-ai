import { isDeepStrictEqual } from 'node:util';
import { ManagementCommandError } from '../management/commandRecords.js';
import { projectRuntimeTransportEnvironment } from '../management/runtimeTransport.js';
import { protectedRuntimeSourceInputSchema, runtimeSourceTransportCaptureSchema } from './runtimeSourceContracts.js';
import { readStoredRuntimeSourcePublication } from '../adapters/profile/FileRuntimeSourceIndex.js';
import { observeSourceReceipt } from './verifyRuntimeSourceCandidate.js';
import type { RuntimeSourcePublicationPorts } from './createRuntimeSourceMethods.js';
import type { PreparedRuntimeTransport, RuntimeTransportReference } from '../management/runtimeTransport.js';
import type { prepareRuntimeTransport } from './prepareRuntimeTransport.js';

type Prepare = (input: Parameters<typeof prepareRuntimeTransport>[1]) => Promise<PreparedRuntimeTransport>;
const held = (): never => { throw new ManagementCommandError('held'); };

/** Private value admission; existing source-family/original-record owners authorize its seed. */
export async function captureRuntimeSourceTransport(
  state: RuntimeSourcePublicationPorts, raw: unknown, prepare: Prepare, assertOperation: () => void,
): Promise<RuntimeTransportReference | null> {
  const input = runtimeSourceTransportCaptureSchema.parse(structuredClone(raw));
  assertOperation();
  state.assertWriter();
  if (state.sealed || input.material.platform !== process.platform ||
      !isDeepStrictEqual(input.material.environment, projectRuntimeTransportEnvironment(
        input.material.environment, undefined, input.material.platform))) held();
  const index = state.read();
  const retained = input.original && index.records.find(row =>
    row.grant.targetId === input.original!.sourceId && row.revision === input.original!.revision);
  if (input.original && !retained) held();
  const grant = state.bindGrant(input.grant, retained?.commandId);
  const family = 'sourceAuthority' in grant ? state.familyOriginals(grant) : undefined;
  family?.assertReleased();
  const pointer = family ? undefined : index.current.find(row => row.sourceId === grant.targetId);
  const record = retained ?? family?.tail ?? (pointer
    ? index.records.find(row => row.revision === pointer.revision && row.commandId === pointer.commandId)
    : undefined);
  if (pointer && !record) held();
  if (record) {
    state.assertOriginalGrant(grant, record.grant);
    if (family && !family.records.some(row => isDeepStrictEqual(row, record))) held();
  }
  const seed = state.seed(record?.grant ?? grant, retained !== undefined);
  const originalSeed = structuredClone(seed);
  const entry = record && state.custody(record.grant, record.commandId);
  const receipt = record && state.commands.read(record.commandId);
  if (record && (!receipt || receipt.kind !== 'runtime.source' ||
      receipt.phase !== 'published' || receipt.resourceHeld)) held();
  const receiptCurrent = receipt?.kind === 'runtime.source'
    ? observeSourceReceipt(state, receipt, record) : undefined;
  const current = () => {
    assertOperation();
    state.assertWriter();
    if (state.sealed || !isDeepStrictEqual(state.seed(record?.grant ?? grant, retained !== undefined), originalSeed)) held();
    family?.family.assertCurrent();
    if (record) state.assertOriginalGrant(grant, record.grant);
    if (entry) state.assertOriginal(entry);
    receiptCurrent?.();
    if (family) {
      const next = state.familyOriginals(grant);
      next.assertReleased();
      if (record && !next.records.some(row => isDeepStrictEqual(row, record))) held();
      if (!input.original && !isDeepStrictEqual(next.tail, record)) held();
    } else if (!input.original && !isDeepStrictEqual(
      state.read().current.find(row => row.sourceId === grant.targetId), pointer)) held();
    state.assertWriter();
    assertOperation();
  };
  current();
  const previous = record?.candidate.runtimeTransport ?? seed.runtimeTransport;
  // Old originals keep actual absence. Normal absence neither hashes nor allocates a holder.
  if ((input.original && !previous) || (!input.original && !previous &&
      Object.keys(input.material.environment).length === 0 &&
      Object.keys(projectRuntimeTransportEnvironment(seed.environment, undefined, input.material.platform)).length === 0)) {
    current();
    return null;
  }
  if (record) {
    // The same publication custody already owns this completed protected candidate.
    const material = entry?.sourceMaterial;
    if (material) {
      await state.preparation.observeConfiguration(selectedCurrent => {
        selectedCurrent();
        current();
        if (!('sourceIdentity' in record) || !receipt || receipt.kind !== 'runtime.source') return held();
        const original = protectedRuntimeSourceInputSchema.parse(
          readStoredRuntimeSourcePublication(receipt, record));
        material.seed.assertMatches(state.seed(record.grant, true), original.sourceIdentity.fingerprintKdf);
        if (!isDeepStrictEqual(material.input, original) ||
            !isDeepStrictEqual(material.seed.candidateIdentity(
              material.candidate, original.grant, original.candidate), original.sourceIdentity) ||
            receipt.selectionDigest !== material.seed.selectionDigest(original.grant)) held();
        current();
        selectedCurrent();
        return Promise.resolve();
      });
    } else await state.preparation.prepareOriginalRecord(record, current);
    current();
  }
  const identity = state.identity(input.original ? previous?.fingerprintKdf : undefined);
  current();
  const value = await prepare({
    seed, material: input.material, identity, assertPreparing: current,
    ...(previous ? { previous } : {}),
    ...(input.original && previous ? { original: previous } : {}),
  });
  current();
  value.assertSeed({ provider: seed.provider, profileId: seed.profileId, configRevision: seed.configRevision });
  if (input.original && (!previous || !value.matches(previous))) held();
  current();
  return structuredClone(value.reference);
}
