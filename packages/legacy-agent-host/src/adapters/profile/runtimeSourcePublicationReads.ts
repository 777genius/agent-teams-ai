import { isDeepStrictEqual } from 'node:util';
import {
  legacyStoredRuntimeSourceCommandSchema,
  ManagementCommandError,
} from '../../management/commandRecords.js';
import { secretFingerprintKdfSchema } from '../../management/secretFingerprint.js';
import {
  emptyRuntimeSourceRevision,
  legacyPublishRuntimeSourceSchema,
  legacyRuntimeSourceGrantSchema,
  protectedRuntimeSourceFingerprint,
  protectedRuntimeSourceInputSchema,
  protectedRuntimeSourceRecordSchema,
  protectedRuntimeSourceRevision,
  publishRuntimeSourceSchema,
  runtimeSourceCandidateSchema,
  runtimeSourceIdentitySchema,
  validRuntimeSourceIdentityPair,
} from '../../composition/runtimeSourceContracts.js';
import { runtimeDigest } from '../../runtime/identity.js';
import type {
  PublishRuntimeSource,
  ProtectedRuntimeSourceInput,
  ProtectedRuntimeSourceRecord,
} from '../../composition/runtimeSourceContracts.js';
import type { StoredRuntimeSourceCommand } from '../../management/commandRecords.js';
import type { RuntimeSourceRecord } from './FileRuntimeSourceIndex.js';

const held = (): never => {
  throw new ManagementCommandError('held');
};

interface DecodedPublication {
  text: string;
  input: PublishRuntimeSource;
  fingerprint: string;
  revision: string;
}

function decodePublication(text: string): DecodedPublication {
  const input = legacyPublishRuntimeSourceSchema.parse(JSON.parse(text));
  return {
    text,
    input,
    fingerprint: runtimeDigest(input),
    revision: runtimeDigest({
      previousRevision: input.expectedRevision,
      commandId: input.commandId,
      grant: input.grant,
      candidate: input.candidate,
      ...(input.intent ? { intent: input.intent } : {}),
    }),
  };
}

function readStoredPublication(
  saved: StoredRuntimeSourceCommand,
  decode: (text: string) => DecodedPublication
): PublishRuntimeSource {
  if (!saved.publicationJson) return held();
  let decoded: DecodedPublication;
  try {
    decoded = decode(saved.publicationJson);
  } catch {
    return held();
  }
  const { input } = decoded;
  if (
    input.commandId !== saved.commandId ||
    input.expectedRevision !== saved.expectedRevision ||
    decoded.fingerprint !== saved.fingerprint ||
    saved.sourceId !== input.grant.targetId ||
    saved.resourceId !== input.grant.targetId ||
    saved.profileId !== input.grant.profileId ||
    saved.configRevision !== input.grant.configRevision ||
    saved.providerId !== input.grant.runtimeId ||
    saved.revision !== decoded.revision
  )
    return held();
  // Private JSON/schema output; exported readers still clone before exposing it.
  return input;
}

/** Structural history only. Its recorded selection digest never supplies a missing private seed. */
export function readStoredRuntimeSourcePublication(
  saved: StoredRuntimeSourceCommand,
  record?: RuntimeSourceRecord
): PublishRuntimeSource {
  if (Object.hasOwn(saved, 'sourceIdentity'))
    return readStoredProtectedRuntimeSourcePublication(saved, record);
  const input = readStoredPublication(saved, decodePublication);
  if (
    record !== undefined &&
    !isDeepStrictEqual(record, {
      revision: saved.revision,
      previousRevision: input.expectedRevision,
      commandId: input.commandId,
      grant: input.grant,
      candidate: input.candidate,
      ...(input.intent ? { intent: input.intent } : {}),
    })
  )
    return held();
  return structuredClone(input);
}

function createStoredRuntimeSourcePublicationProjection<T>(
  project: (input: PublishRuntimeSource) => T
): {
  read(saved: StoredRuntimeSourceCommand): T;
  validateProtectedRelation(
    raw: unknown,
    record: RuntimeSourceRecord,
    previous?: PreviousPublication
  ): void;
  clear(): void;
} {
  // Share the existing single-publication UTF-8 budget across at most two decodes.
  const maximumBytes = 2 * 1024 * 1024;
  type Entry = (
    | { format: 'legacy'; value: DecodedPublication }
    | { format: 'protected'; value: DecodedProtectedPublication }
  ) & { bytes: number };
  let retained: Entry[] = [];
  const clear = () => {
    retained = [];
  };
  const decode = (text: string, format: Entry['format']): Entry => {
    const previous = retained.find((row) => row.format === format && row.value.text === text);
    if (previous) {
      retained = [previous, ...retained.filter((row) => row !== previous)];
      return previous;
    }
    const bytes = Buffer.byteLength(text);
    const decoded: Entry =
      format === 'protected'
        ? { format, value: decodeProtectedPublication(text), bytes }
        : { format, value: decodePublication(text), bytes };
    if (bytes <= maximumBytes) {
      retained = [decoded, ...retained].slice(0, 2);
      while (retained.reduce((total, row) => total + row.bytes, 0) > maximumBytes) retained.pop();
    }
    return decoded;
  };
  const protectedDecode = (text: string) => {
    const decoded = decode(text, 'protected');
    return decoded.format === 'protected' ? decoded.value : held();
  };
  const read = (saved: StoredRuntimeSourceCommand) => {
    try {
      if (Object.hasOwn(saved, 'sourceIdentity'))
        return project(readProtectedPublication(saved, undefined, protectedDecode).input);
      return project(
        readStoredPublication(saved, (text) => {
          const decoded = decode(text, 'legacy');
          return decoded.format === 'legacy' ? decoded.value : held();
        })
      );
    } catch (error) {
      clear();
      throw error;
    }
  };
  const validateProtectedRelation = (
    raw: unknown,
    record: RuntimeSourceRecord,
    previous?: PreviousPublication
  ) => {
    try {
      const decoded = readProtectedPublication(raw, record, protectedDecode);
      assertProtectedPredecessor(
        decoded.input,
        () => decoded.revision,
        previous,
        (saved, original) => {
          readProtectedPublication(saved, original, protectedDecode);
        }
      );
    } catch {
      clear();
      held();
    }
  };
  return { read, validateProtectedRelation, clear };
}

/** One index's pure JSON work only; every receipt comparison and physical read stays fresh. */
export function createStoredRuntimeSourcePublicationReader(): typeof readStoredRuntimeSourcePublication {
  return createStoredRuntimeSourcePublicationProjection((input) => structuredClone(input)).read;
}

/** History consumes only validation; no private decoded object escapes this void projection. */
export function createStoredRuntimeSourcePublicationValidator(): (
  saved: StoredRuntimeSourceCommand
) => void {
  return createStoredRuntimeSourcePublicationProjection(() => undefined).read;
}

/** Fixed validation operations only; the decoded publication never leaves this module. */
export function createStoredRuntimeSourcePublicationChecks() {
  const projection = createStoredRuntimeSourcePublicationProjection(() => undefined);
  return Object.freeze({
    validatePublication: projection.read,
    validateProtectedRelation: projection.validateProtectedRelation,
    clear: projection.clear,
  });
}

// This private structural reader is deliberately absent from the active command union.
// safeExtend retains every existing phase/native/reason and publication-byte refinement.
const protectedStoredSourceSchema = legacyStoredRuntimeSourceCommandSchema.safeExtend({
  selectionFingerprintKdf: secretFingerprintKdfSchema,
  sourceIdentity: runtimeSourceIdentitySchema,
  publicationJson: legacyStoredRuntimeSourceCommandSchema.shape.publicationJson.unwrap(),
});

interface DecodedProtectedPublication extends DecodedPublication {
  input: ProtectedRuntimeSourceInput;
  record: ProtectedRuntimeSourceRecord;
}
type PreviousPublication = {
  record: RuntimeSourceRecord | ProtectedRuntimeSourceRecord;
  receipt: unknown;
};

function decodeProtectedPublication(text: string): DecodedProtectedPublication {
  const input = protectedRuntimeSourceInputSchema.parse(JSON.parse(text));
  const revision = protectedRuntimeSourceRevision(input);
  const { expectedRevision, ...body } = input;
  return {
    text,
    input,
    fingerprint: protectedRuntimeSourceFingerprint(input),
    revision,
    record: { revision, previousRevision: expectedRevision, ...body },
  };
}

/** Only the pure JSON projection is reusable; the actual receipt and record are checked each time. */
function readProtectedPublication(
  raw: unknown,
  record: unknown,
  decode: (text: string) => DecodedProtectedPublication
): DecodedProtectedPublication {
  try {
    if (!raw || typeof raw !== 'object' || !validRuntimeSourceIdentityPair(raw)) return held();
    const saved = protectedStoredSourceSchema.parse(raw);
    const decoded = decode(saved.publicationJson),
      input = decoded.input;
    if (
      input.commandId !== saved.commandId ||
      input.expectedRevision !== saved.expectedRevision ||
      decoded.fingerprint !== saved.fingerprint ||
      decoded.revision !== saved.revision ||
      saved.sourceId !== input.grant.targetId ||
      saved.resourceId !== input.grant.targetId ||
      saved.profileId !== input.grant.profileId ||
      saved.configRevision !== input.grant.configRevision ||
      saved.providerId !== input.grant.runtimeId ||
      !isDeepStrictEqual(saved.sourceIdentity, input.sourceIdentity)
    )
      return held();
    if (
      record !== undefined &&
      !isDeepStrictEqual(protectedRuntimeSourceRecordSchema.parse(record), decoded.record)
    )
      return held();
    return decoded;
  } catch {
    return held();
  }
}

export function runtimeSourcePublicationRecord(
  input: ProtectedRuntimeSourceInput
): ProtectedRuntimeSourceRecord {
  const { expectedRevision, ...body } = input;
  return {
    revision: protectedRuntimeSourceRevision(input),
    previousRevision: expectedRevision,
    ...body,
  };
}

/** Full original relation only: phase/cleanup/ACK and actual material authority stay separate. */
export function readStoredProtectedRuntimeSourcePublication(
  raw: unknown,
  record?: unknown
): ProtectedRuntimeSourceInput {
  try {
    if (!raw || typeof raw !== 'object' || !validRuntimeSourceIdentityPair(raw)) return held();
    const saved = protectedStoredSourceSchema.parse(raw);
    const input = protectedRuntimeSourceInputSchema.parse(JSON.parse(saved.publicationJson));
    if (
      input.commandId !== saved.commandId ||
      input.expectedRevision !== saved.expectedRevision ||
      protectedRuntimeSourceFingerprint(input) !== saved.fingerprint ||
      protectedRuntimeSourceRevision(input) !== saved.revision ||
      saved.sourceId !== input.grant.targetId ||
      saved.resourceId !== input.grant.targetId ||
      saved.profileId !== input.grant.profileId ||
      saved.configRevision !== input.grant.configRevision ||
      saved.providerId !== input.grant.runtimeId ||
      !isDeepStrictEqual(saved.sourceIdentity, input.sourceIdentity)
    )
      return held();
    if (
      record !== undefined &&
      !isDeepStrictEqual(
        protectedRuntimeSourceRecordSchema.parse(record),
        runtimeSourcePublicationRecord(input)
      )
    )
      return held();
    return structuredClone(input);
  } catch {
    return held();
  }
}

function readLegacyPredecessor(raw: unknown, record: RuntimeSourceRecord) {
  const saved = legacyStoredRuntimeSourceCommandSchema.parse(raw);
  const grant = legacyRuntimeSourceGrantSchema.parse(record.grant);
  const candidate = runtimeSourceCandidateSchema.parse(record.candidate);
  const intent = Object.hasOwn(record, 'intent')
    ? { intent: publishRuntimeSourceSchema.shape.intent.parse(record.intent) }
    : {};
  const expected = {
    revision: saved.revision,
    previousRevision: saved.expectedRevision,
    commandId: saved.commandId,
    grant,
    candidate,
    ...intent,
  };
  if (
    !isDeepStrictEqual(record, expected) ||
    saved.sourceId !== grant.targetId ||
    saved.resourceId !== grant.targetId ||
    saved.profileId !== grant.profileId ||
    saved.configRevision !== grant.configRevision ||
    saved.providerId !== grant.runtimeId
  )
    return held();
  const input = {
    grant,
    commandId: saved.commandId,
    expectedRevision: saved.expectedRevision,
    candidate,
    ...(record.intent ? { intent: record.intent } : {}),
  };
  if (
    saved.fingerprint !== runtimeDigest(input) ||
    saved.revision !==
      runtimeDigest({
        previousRevision: saved.expectedRevision,
        commandId: saved.commandId,
        grant,
        candidate,
        ...(record.intent ? { intent: record.intent } : {}),
      })
  )
    return held();
  if (saved.publicationJson) {
    if (!isDeepStrictEqual(readStoredRuntimeSourcePublication(saved), input)) return held();
  } else if (saved.selectionFingerprintKdf !== undefined) return held();
  return saved;
}

/** One actual predecessor relation; this neither chooses a tail nor authorizes consuming it. */
export function assertProtectedRuntimeSourcePredecessorRelation(
  raw: unknown,
  previous?: PreviousPublication
): void {
  try {
    const input = protectedRuntimeSourceInputSchema.parse(raw);
    assertProtectedPredecessor(
      input,
      () => protectedRuntimeSourceRevision(input),
      previous,
      (saved, record) => {
        readStoredProtectedRuntimeSourcePublication(saved, record);
      }
    );
  } catch {
    held();
  }
}

function assertProtectedPredecessor(
  input: ProtectedRuntimeSourceInput,
  currentRevision: () => string,
  previous: PreviousPublication | undefined,
  readPrevious: (raw: unknown, record: RuntimeSourceRecord) => void
): void {
  const predecessor = input.predecessor;
  if (predecessor.kind === 'seed') {
    if (
      previous !== undefined ||
      input.expectedRevision !== emptyRuntimeSourceRevision(input.grant.targetId)
    )
      held();
    return;
  }
  if (!previous) return held();
  const record = previous.record;
  if (predecessor.kind === 'protected') {
    readPrevious(previous.receipt, record);
    if (record.grant.targetId !== input.grant.targetId) held();
  } else {
    const saved = readLegacyPredecessor(previous.receipt, record);
    const algorithm =
      saved.selectionFingerprintKdf === undefined ? 'raw-seed-v1' : 'protected-seed-v2';
    if (predecessor.algorithm !== algorithm) held();
  }
  if (
    predecessor.sourceId !== record.grant.targetId ||
    predecessor.revision !== record.revision ||
    predecessor.commandId !== record.commandId ||
    input.expectedRevision !== record.revision ||
    input.commandId === record.commandId ||
    currentRevision() === record.revision
  )
    held();
}
