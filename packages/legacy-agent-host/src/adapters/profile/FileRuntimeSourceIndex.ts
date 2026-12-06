import { isDeepStrictEqual } from 'node:util';
import { legacyStoredRuntimeSourceCommandSchema } from '../../management/commandRecords.js';
import { secretFingerprintKdfSchema } from '../../management/secretFingerprint.js';
import {
  legacyPublishRuntimeSourceSchema,
  legacyRuntimeSourceGrantSchema,
  publishRuntimeSourceSchema,
  protectedRuntimeSourceInputSchema,
  runtimeSourceIdentitySchema,
  validRuntimeSourceIdentityPair,
} from '../../composition/runtimeSourceContracts.js';
import type { PublishRuntimeSource } from '../../composition/runtimeSourceContracts.js';

import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import { runtimeDigest } from '../../runtime/identity.js';
import { ManagementCommandError } from '../../management/commandRecords.js';
import {
  runtimeSourceCandidateSchema,
  protectedRuntimeSourceRecordSchema,
} from '../../composition/runtimeSourceContracts.js';
import {
  emptyRuntimeSourceRevision,
  protectedRuntimeSourceRevision,
  protectedRuntimeSourceFingerprint,
} from '../../composition/runtimeSourceContracts.js';
import type {
  ProtectedRuntimeSourceInput,
  ProtectedRuntimeSourceRecord,
} from '../../composition/runtimeSourceContracts.js';
import type {
  ManagementCommandStore,
  StoredRuntimeSourceCommand,
} from '../../management/commandRecords.js';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const runtimeSourceRecordSchema = z
  .object({
    revision: hash,
    previousRevision: hash,
    commandId: z.string().min(1).max(256),
    grant: legacyRuntimeSourceGrantSchema,
    candidate: runtimeSourceCandidateSchema,
    intent: z.literal('configuration').optional(),
  })
  .strict();
export type LegacyRuntimeSourceRecord = z.infer<typeof runtimeSourceRecordSchema>;
export type RuntimeSourceRecord = LegacyRuntimeSourceRecord | ProtectedRuntimeSourceRecord;
const indexSchema = z
  .object({
    schemaVersion: z.literal(1),
    records: z.array(runtimeSourceRecordSchema).max(1024),
    current: z
      .array(
        z.object({ sourceId: hash, revision: hash, commandId: z.string().min(1).max(256) }).strict()
      )
      .max(256),
  })
  .strict();
const mixedIndexSchema = indexSchema
  .extend({
    schemaVersion: z.literal(2),
    records: z
      .array(z.union([runtimeSourceRecordSchema, protectedRuntimeSourceRecordSchema]))
      .max(1024),
  })
  .strict();
type SourceIndex = z.infer<typeof indexSchema> | z.infer<typeof mixedIndexSchema>;
type DecodedIndex = { bytes: Buffer; digest: string; value: SourceIndex };
const maximumBytes = 8 * 1024 * 1024;
const held = (): never => {
  throw new ManagementCommandError('held');
};

function protectedRecord(record: RuntimeSourceRecord): record is ProtectedRuntimeSourceRecord {
  return Object.hasOwn(record, 'sourceIdentity');
}

function publication(record: ProtectedRuntimeSourceRecord): ProtectedRuntimeSourceInput {
  const { revision: _revision, previousRevision, ...original } = record;
  return { ...original, expectedRevision: previousRevision };
}

/** One ordered graph over actual rows; the returned tails are only a validation view. */
function validateMixedGraph(
  index: z.infer<typeof mixedIndexSchema>,
  visit?: (record: ProtectedRuntimeSourceRecord, previous: RuntimeSourceRecord | undefined) => void
): void {
  const tails = new Map<string, RuntimeSourceRecord>();
  const seenSources = new Set<string>(),
    commands = new Set<string>(),
    revisions = new Set<string>();
  for (const record of index.records) {
    const sourceId = record.grant.targetId;
    if (commands.has(record.commandId) || revisions.has(record.revision)) held();
    commands.add(record.commandId);
    revisions.add(record.revision);
    let previous = tails.get(sourceId);
    if (!protectedRecord(record)) {
      const { revision, ...selection } = record;
      if (
        revision !== runtimeDigest(selection) ||
        (previous &&
          (protectedRecord(previous) || record.previousRevision !== previous.revision)) ||
        (!previous && seenSources.has(sourceId))
      )
        held();
    } else {
      if (record.revision !== protectedRuntimeSourceRevision(publication(record))) held();
      const predecessor = record.predecessor;
      if (predecessor.kind === 'seed') {
        if (
          previous ||
          seenSources.has(sourceId) ||
          record.previousRevision !== emptyRuntimeSourceRevision(sourceId)
        )
          held();
      } else {
        previous = tails.get(predecessor.sourceId);
        if (
          !previous ||
          previous.revision !== predecessor.revision ||
          previous.commandId !== predecessor.commandId ||
          record.previousRevision !== previous.revision ||
          (predecessor.kind === 'protected'
            ? predecessor.sourceId !== sourceId || !protectedRecord(previous)
            : protectedRecord(previous) ||
              (predecessor.sourceId !== sourceId && seenSources.has(sourceId)))
        )
          held();
      }
      visit?.(record, previous);
      if (predecessor.kind === 'legacy') tails.delete(predecessor.sourceId);
    }
    seenSources.add(sourceId);
    tails.set(sourceId, record);
  }
  if (
    new Set(index.current.map((pointer) => pointer.sourceId)).size !== index.current.length ||
    tails.size !== index.current.length ||
    index.current.some((pointer) => {
      const tail = tails.get(pointer.sourceId);
      return !tail || tail.revision !== pointer.revision || tail.commandId !== pointer.commandId;
    })
  )
    held();
}

/** Mixed structural history preserves unfinished new rows; it grants no runnable authority. */
export function validateMixedRuntimeSourceHistory(
  raw: SourceIndex,
  commands: Pick<ManagementCommandStore, 'read'>,
  validateLegacy: (
    index: z.infer<typeof indexSchema>,
    commands: Pick<ManagementCommandStore, 'read'>,
    validatePublication: (saved: StoredRuntimeSourceCommand) => void
  ) => void,
  validatePublication: (saved: StoredRuntimeSourceCommand) => void
): void {
  const index = mixedIndexSchema.parse(raw);
  const receipts = new Map(
    index.records.map((record) => [record.commandId, commands.read(record.commandId)])
  );
  const legacy = index.records.filter(
    (record): record is LegacyRuntimeSourceRecord => !protectedRecord(record)
  );
  const legacyTails = new Map<string, LegacyRuntimeSourceRecord>();
  for (const record of legacy) legacyTails.set(record.grant.targetId, record);
  // Preserve the old validator and old rows exactly. Consumed old pointers belong only
  // to this ephemeral legacy-subset view, never to the actual mixed current pointers.
  validateLegacy(
    {
      schemaVersion: 1,
      records: legacy,
      current: [...legacyTails.values()].map((record) => ({
        sourceId: record.grant.targetId,
        revision: record.revision,
        commandId: record.commandId,
      })),
    },
    { read: (commandId) => receipts.get(commandId) },
    validatePublication
  );
  validateMixedGraph(index, (record, previous) => {
    const input = readStoredProtectedRuntimeSourcePublication(
      receipts.get(record.commandId),
      record
    );
    assertProtectedRuntimeSourcePredecessorRelation(
      input,
      previous === undefined
        ? undefined
        : {
            record: previous,
            receipt: receipts.get(previous.commandId),
          }
    );
  });
}

/** Base selections and pointers only; the existing management journal owns command outcomes. */
export class FileRuntimeSourceIndex {
  private readonly directory: string;
  private readonly identity: { dev: number; ino: number };
  private observedDigest: string | undefined;
  // One bounded decode only. Every use still opens and reads the original file.
  private decoded: DecodedIndex | undefined;

  constructor(
    root: string,
    private readonly assertWriter: () => void,
    private readonly readOnly = false
  ) {
    assertWriter();
    if (!isAbsolute(root) || resolve(root) !== root || realpathSync(root) !== root) held();
    this.directory = join(root, 'runtime-sources');
    if (!readOnly)
      try {
        mkdirSync(this.directory, { mode: 0o700 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    const stat = lstatSync(this.directory);
    if (
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      realpathSync(this.directory) !== this.directory
    )
      held();
    this.identity = { dev: stat.dev, ino: stat.ino };
  }

  read(): SourceIndex {
    const previous = this.decoded;
    this.decoded = undefined;
    let completed: DecodedIndex | undefined;
    this.check();
    const path = join(this.directory, 'index.json');
    let before;
    try {
      before = lstatSync(path);
    } catch (error) {
      this.check();
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && this.observedDigest === undefined)
        return { schemaVersion: 1, records: [], current: [] };
      return held();
    }
    let fd: number | undefined;
    try {
      if (
        !before.isFile() ||
        before.isSymbolicLink() ||
        before.nlink !== 1 ||
        before.size > maximumBytes ||
        (process.platform !== 'win32' && (before.mode & 0o077) !== 0)
      )
        held();
      fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const opened = fstatSync(fd);
      if (opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size)
        held();
      const bytes = readFileSync(fd);
      const after = fstatSync(fd);
      if (
        bytes.length > maximumBytes ||
        before.size !== after.size ||
        before.mtimeMs !== after.mtimeMs
      )
        held();
      const decoded = previous?.bytes.equals(bytes) ? previous : this.decode(bytes);
      if (this.observedDigest !== undefined && decoded.digest !== this.observedDigest) held();
      this.check();
      this.observedDigest = decoded.digest;
      // The caller owns its copy, including nested grants and candidates.
      const result = structuredClone(decoded.value);
      completed = decoded;
      return result;
    } catch {
      return held();
    } finally {
      // A failed close must not publish (or retain a reentrant read's) decode.
      this.decoded = undefined;
      if (fd !== undefined) closeSync(fd);
      this.decoded = completed;
    }
  }

  private decode(bytes: Buffer): DecodedIndex {
    const { digest, ...body } = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    ) as Record<string, unknown>;
    const bodyDigest = runtimeDigest(body);
    if (digest !== bodyDigest) held();
    const parsed =
      body.schemaVersion === 2 ? mixedIndexSchema.parse(body) : indexSchema.parse(body);
    if (
      new Set(parsed.records.map((row) => row.revision)).size !== parsed.records.length ||
      new Set(parsed.records.map((row) => row.commandId)).size !== parsed.records.length ||
      new Set(parsed.current.map((row) => row.sourceId)).size !== parsed.current.length
    )
      held();
    if (parsed.schemaVersion === 2) validateMixedGraph(parsed);
    else
      for (const record of parsed.records) {
        const { revision, ...selection } = record;
        if (revision !== runtimeDigest(selection)) held();
      }
    for (const pointer of parsed.current) {
      const record = parsed.records.find((row) => row.revision === pointer.revision);
      if (
        !record ||
        record.grant.targetId !== pointer.sourceId ||
        record.commandId !== pointer.commandId
      )
        held();
    }
    return { bytes, digest: bodyDigest, value: parsed };
  }

  publish(record: RuntimeSourceRecord, seedRevision: string): void {
    if (this.readOnly) held();
    const index = this.read();
    const protectedInput = protectedRecord(record);
    const selected = protectedInput
      ? protectedRuntimeSourceRecordSchema.parse(record)
      : runtimeSourceRecordSchema.parse(record);
    if (
      index.records.some(
        (row) => row.revision === record.revision || row.commandId === record.commandId
      )
    )
      held();
    const prior = index.current.find((row) => row.sourceId === record.grant.targetId);
    if (!protectedInput && (prior?.revision ?? seedRevision) !== record.previousRevision)
      throw new ManagementCommandError('conflict');
    const consumed =
      protectedInput && record.predecessor.kind === 'legacy'
        ? record.predecessor.sourceId
        : undefined;
    const schemaVersion = index.schemaVersion === 2 || protectedInput ? 2 : 1;
    const next = (schemaVersion === 2 ? mixedIndexSchema : indexSchema).parse({
      schemaVersion,
      records: [...index.records, selected],
      current: [
        ...index.current.filter(
          (row) => row.sourceId !== record.grant.targetId && row.sourceId !== consumed
        ),
        { sourceId: record.grant.targetId, revision: record.revision, commandId: record.commandId },
      ],
    });
    if (next.schemaVersion === 2) validateMixedGraph(next);
    const bytes = JSON.stringify({ ...next, digest: runtimeDigest(next) });
    if (Buffer.byteLength(bytes) > maximumBytes) held();
    const temporary = join(this.directory, `.tmp-${randomUUID()}`);
    try {
      const fd = openSync(
        temporary,
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
        0o600
      );
      try {
        writeFileSync(fd, bytes);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      this.check();
      if (runtimeDigest(this.read()) !== runtimeDigest(index)) held();
      renameSync(temporary, join(this.directory, 'index.json'));
      this.observedDigest = runtimeDigest(next);
      if (process.platform !== 'win32') {
        const directory = openSync(
          this.directory,
          constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)
        );
        try {
          fsyncSync(directory);
        } finally {
          closeSync(directory);
        }
      }
      this.check();
    } finally {
      try {
        unlinkSync(temporary);
      } catch {
        /* Unpublished temporary files carry no source authority. */
      }
    }
  }

  private check(): void {
    this.assertWriter();
    const stat = lstatSync(this.directory);
    if (
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      stat.dev !== this.identity.dev ||
      stat.ino !== this.identity.ino ||
      realpathSync(this.directory) !== this.directory
    )
      held();
  }
}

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
): (saved: StoredRuntimeSourceCommand) => T {
  // Share the existing single-publication UTF-8 budget across at most two decodes.
  const maximumBytes = 2 * 1024 * 1024;
  let retained: (DecodedPublication & { bytes: number })[] = [];
  return (saved) => {
    try {
      if (Object.hasOwn(saved, 'sourceIdentity'))
        return project(readStoredProtectedRuntimeSourcePublication(saved));
      return project(
        readStoredPublication(saved, (text) => {
          const previous = retained.find((value) => value.text === text);
          if (previous) {
            retained = [previous, ...retained.filter((value) => value !== previous)];
            return previous;
          }
          const decoded = decodePublication(text),
            bytes = Buffer.byteLength(text);
          if (bytes <= maximumBytes) {
            retained = [{ ...decoded, bytes }, ...retained].slice(0, 2);
            while (retained.reduce((total, value) => total + value.bytes, 0) > maximumBytes)
              retained.pop();
          }
          return decoded;
        })
      );
    } catch (error) {
      retained = [];
      throw error;
    }
  };
}

/** One index's pure JSON work only; every receipt comparison and physical read stays fresh. */
export function createStoredRuntimeSourcePublicationReader(): typeof readStoredRuntimeSourcePublication {
  return createStoredRuntimeSourcePublicationProjection((input) => structuredClone(input));
}

/** History consumes only validation; no private decoded object escapes this void projection. */
export function createStoredRuntimeSourcePublicationValidator(): (
  saved: StoredRuntimeSourceCommand
) => void {
  return createStoredRuntimeSourcePublicationProjection(() => undefined);
}

/** Validate every original record and pointer, including currently ineligible sources. */
function validateLegacyRuntimeSourceHistory(
  index: ReturnType<FileRuntimeSourceIndex['read']>,
  commands: Pick<ManagementCommandStore, 'read'>,
  validatePublication: (
    saved: StoredRuntimeSourceCommand
  ) => void = readStoredRuntimeSourcePublication
): void {
  const previous = new Map<string, string>(),
    grants = new Map<string, string>(),
    selections = new Map<
      string,
      Pick<StoredRuntimeSourceCommand, 'selectionDigest' | 'selectionFingerprintKdf'>
    >();
  for (const record of index.records) {
    const sourceId = record.grant.targetId,
      grantDigest = runtimeDigest(record.grant),
      receipt = commands.read(record.commandId);
    if (!receipt || receipt.kind !== 'runtime.source') return held();
    if (receipt.selectionFingerprintKdf !== undefined && !receipt.publicationJson) return held();
    if (receipt.publicationJson) validatePublication(receipt);
    const priorSelection = selections.get(sourceId);
    const sameProtection =
      priorSelection?.selectionFingerprintKdf?.version ===
        receipt.selectionFingerprintKdf?.version &&
      priorSelection?.selectionFingerprintKdf?.salt === receipt.selectionFingerprintKdf?.salt;
    if (
      (grants.has(sourceId) && grants.get(sourceId) !== grantDigest) ||
      (priorSelection !== undefined &&
        (sameProtection
          ? priorSelection.selectionDigest !== receipt.selectionDigest
          : priorSelection.selectionFingerprintKdf !== undefined ||
            receipt.selectionFingerprintKdf === undefined)) ||
      record.previousRevision !== (previous.get(sourceId) ?? receipt.selectionDigest) ||
      receipt.resourceHeld ||
      receipt.phase === 'held' ||
      receipt.phase === 'verifying' ||
      (record.candidate.nativeCli &&
        (!['verified', 'published'].includes(receipt.phase) ||
          receipt.nativeVersion !== record.candidate.nativeCli.version)) ||
      receipt.revision !== record.revision ||
      receipt.sourceId !== sourceId ||
      receipt.resourceId !== sourceId ||
      receipt.profileId !== record.grant.profileId ||
      receipt.configRevision !== record.grant.configRevision ||
      receipt.providerId !== record.grant.runtimeId ||
      receipt.expectedRevision !== record.previousRevision ||
      receipt.fingerprint !==
        runtimeDigest({
          grant: record.grant,
          commandId: record.commandId,
          expectedRevision: record.previousRevision,
          candidate: record.candidate,
          ...(record.intent ? { intent: record.intent } : {}),
        })
    )
      held();
    grants.set(sourceId, grantDigest);
    selections.set(sourceId, receipt);
    previous.set(sourceId, record.revision);
  }
  if (
    previous.size !== index.current.length ||
    index.current.some((pointer) => previous.get(pointer.sourceId) !== pointer.revision)
  )
    held();
}

export function validateRuntimeSourceHistory(
  index: ReturnType<FileRuntimeSourceIndex['read']>,
  commands: Pick<ManagementCommandStore, 'read'>,
  validatePublication: (
    saved: StoredRuntimeSourceCommand
  ) => void = readStoredRuntimeSourcePublication
): void {
  if (index.schemaVersion === 2)
    validateMixedRuntimeSourceHistory(
      index,
      commands,
      validateLegacyRuntimeSourceHistory,
      validatePublication
    );
  else validateLegacyRuntimeSourceHistory(index, commands, validatePublication);
}

// This private structural reader is deliberately absent from the active command union.
// safeExtend retains every existing phase/native/reason and publication-byte refinement.
const protectedStoredSourceSchema = legacyStoredRuntimeSourceCommandSchema.safeExtend({
  selectionFingerprintKdf: secretFingerprintKdfSchema,
  sourceIdentity: runtimeSourceIdentitySchema,
  publicationJson: legacyStoredRuntimeSourceCommandSchema.shape.publicationJson.unwrap(),
});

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
  previous?: { record: RuntimeSourceRecord | ProtectedRuntimeSourceRecord; receipt: unknown }
): void {
  try {
    const input = protectedRuntimeSourceInputSchema.parse(raw),
      predecessor = input.predecessor;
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
      readStoredProtectedRuntimeSourcePublication(previous.receipt, record);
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
      protectedRuntimeSourceRevision(input) === record.revision
    )
      held();
  } catch {
    held();
  }
}
