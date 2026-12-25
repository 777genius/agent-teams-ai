import {
  readStoredRuntimeSourcePublication,
  readStoredProtectedRuntimeSourcePublication,
  assertProtectedRuntimeSourcePredecessorRelation,
  createStoredRuntimeSourcePublicationChecks,
} from './runtimeSourcePublicationReads.js';
export {
  readStoredRuntimeSourcePublication,
  readStoredProtectedRuntimeSourcePublication,
  createStoredRuntimeSourcePublicationReader,
  createStoredRuntimeSourcePublicationValidator,
  assertProtectedRuntimeSourcePredecessorRelation,
  runtimeSourcePublicationRecord,
} from './runtimeSourcePublicationReads.js';

import { legacyRuntimeSourceGrantSchema } from '../../composition/runtimeSourceContracts.js';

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
  renameSync,
  unlinkSync,
  writeFileSync,
  realpathSync,
} from 'node:fs';
import { recentRealpathSync } from '../fs/recentRealpath.js';
import { isAcquiredProfileWriterCheck } from './ProfileWriterLease.js';
import { fileIdentity, readUnchangedFileBytes } from '../fs/unchangedFileBytes.js';
import {
  bracketedCheck,
  passObservation,
  verificationBarrier,
  verificationInterval,
} from '../fs/verificationPass.js';
import { isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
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
/** The generation the Host writes once a protected source exists; legacy rows stay as they were. */
export const mixedRuntimeSourceIndexSchema = indexSchema
  .extend({
    schemaVersion: z.literal(2),
    records: z
      .array(z.union([runtimeSourceRecordSchema, protectedRuntimeSourceRecordSchema]))
      .max(1024),
  })
  .strict();
type SourceIndex = z.infer<typeof indexSchema> | z.infer<typeof mixedRuntimeSourceIndexSchema>;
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
  index: z.infer<typeof mixedRuntimeSourceIndexSchema>,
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
  validateMixedHistoryWith(
    raw,
    commands,
    validateLegacy,
    validatePublication,
    (saved, record, previous) => {
      const input = readStoredProtectedRuntimeSourcePublication(saved, record);
      assertProtectedRuntimeSourcePredecessorRelation(input, previous);
    }
  );
}

function validateMixedHistoryWith(
  raw: SourceIndex,
  commands: Pick<ManagementCommandStore, 'read'>,
  validateLegacy: Parameters<typeof validateMixedRuntimeSourceHistory>[2],
  validatePublication: (saved: StoredRuntimeSourceCommand) => void,
  validateRelation: ReturnType<
    typeof createStoredRuntimeSourcePublicationChecks
  >['validateProtectedRelation']
): void {
  const index = mixedRuntimeSourceIndexSchema.parse(raw);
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
    validateRelation(
      receipts.get(record.commandId),
      record,
      previous === undefined
        ? undefined
        : {
            record: previous,
            receipt: receipts.get(previous.commandId),
          }
    );
  });
}

/**
 * The Host's complete check of one parsed index document: body digest, the schema of its
 * declared generation, unique rows, the revision graph and every current pointer. Pure, with no
 * file or store access, so a bounded external reader applies exactly the Host rules.
 */
export function decodeRuntimeSourceIndex(document: unknown): { digest: string; value: SourceIndex } {
  if (!document || typeof document !== 'object' || Array.isArray(document)) held();
  const { digest, ...body } = document as Record<string, unknown>;
  const bodyDigest = runtimeDigest(body);
  if (digest !== bodyDigest) held();
  const parsed =
    body.schemaVersion === 2
      ? mixedRuntimeSourceIndexSchema.parse(body)
      : indexSchema.parse(body);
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
  return { digest: bodyDigest, value: parsed };
}

/** A file changed this recently could change again inside one timestamp tick. */
const SIGNATURE_RACY_WINDOW_MS = 1000;

/** Digest of the exact file bytes a read result was decoded from; never carried by caller-built values. */
const indexDigests = new WeakMap<object, string>();

/** Base selections and pointers only; the existing management journal owns command outcomes. */
export class FileRuntimeSourceIndex {
  private readonly directory: string;
  private readonly identity: { dev: number; ino: number };
  private observedDigest: string | undefined;
  // One bounded decode only, of the last completed read. Every use still opens and reads the
  // original file and compares its bytes.
  private decoded: DecodedIndex | undefined;
  /** Decided before any writer runs: only an acquired lease's own check runs no caller code. */
  readonly hostOwnedWriter: boolean;

  constructor(
    root: string,
    private readonly assertWriter: () => void,
    private readonly readOnly = false
  ) {
    this.hostOwnedWriter = isAcquiredProfileWriterCheck(assertWriter);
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

  /**
   * Identity of the index file as it is now (with its mode and links), or undefined when it was
   * touched within the racy window and does not still hold exactly the bytes of the last completed
   * read.
   */
  stateSignature(): string | undefined {
    try {
      this.check();
      const path = join(this.directory, 'index.json');
      const stat = lstatSync(path, { bigint: true });
      if (!stat.isFile() || stat.isSymbolicLink()) return undefined;
      let content = '';
      if (Date.now() - Number(stat.ctimeNs / 1_000_000n) < SIGNATURE_RACY_WINDOW_MS) {
        // Its timestamps cannot show a same-tick rewrite yet; only its exact decoded bytes can.
        const decoded = this.decoded;
        const bytes = decoded && readUnchangedFileBytes(path, stat, maximumBytes);
        if (!decoded || !bytes?.equals(decoded.bytes)) return undefined;
        content = `:${decoded.digest}`;
      }
      this.check();
      return `${fileIdentity(stat)}${content}`;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'absent' : undefined;
    }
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
      indexDigests.set(result, decoded.digest);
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
    const document: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return { bytes, ...decodeRuntimeSourceIndex(document) };
  }

  publish(record: RuntimeSourceRecord, seedRevision: string): void {
    if (this.readOnly) held();
    verificationBarrier();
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
    const next = (schemaVersion === 2 ? mixedRuntimeSourceIndexSchema : indexSchema).parse({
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
      verificationBarrier();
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
      recentRealpathSync(this.directory) !== this.directory
    )
      held();
  }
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

function historyMemoKey(
  index: SourceIndex,
  commands: Pick<ManagementCommandStore, 'receiptSignature'>
): string | undefined {
  const digest = indexDigests.get(index);
  if (digest === undefined || commands.receiptSignature === undefined) return undefined;
  const parts: string[] = [digest];
  for (const record of index.records) {
    const signature = commands.receiptSignature(record.commandId);
    if (signature === undefined) return undefined;
    parts.push(`${record.commandId}=${signature}`);
  }
  return parts.join('|');
}

/** One source owner shares only bounded publication decoding across its two fixed validators. */
export function createRuntimeSourceHistoryValidator() {
  const checks = createStoredRuntimeSourcePublicationChecks();
  const validatedHistories = new Set<string>();
  return Object.freeze({
    validatePublication: checks.validatePublication,
    validateHistory(
      index: SourceIndex,
      commands: Pick<ManagementCommandStore, 'read' | 'receiptSignature'>
    ): void {
      // A successful validation is a pure function of the index bytes and the receipt contents.
      // Both are identified by values that were just re-proven against the files (the index by
      // its decode digest, each receipt by its freshly lstat-matched verified signature), so an
      // identical pair needs no second validation. Anything unproven validates in full.
      const memoKey = historyMemoKey(index, commands);
      if (memoKey !== undefined && validatedHistories.has(memoKey)) return;
      try {
        if (index.schemaVersion === 2)
          validateMixedHistoryWith(
            index,
            commands,
            validateLegacyRuntimeSourceHistory,
            checks.validatePublication,
            checks.validateProtectedRelation
          );
        else validateLegacyRuntimeSourceHistory(index, commands, checks.validatePublication);
        // Remember the pair only if the files still match the key that was taken before validating.
        if (memoKey !== undefined && historyMemoKey(index, commands) === memoKey) {
          if (validatedHistories.size >= 16) validatedHistories.clear();
          validatedHistories.add(memoKey);
        }
      } catch (error) {
        checks.clear();
        validatedHistories.clear();
        throw error;
      }
    },
  });
}

function immutableSourceCommand(row: StoredRuntimeSourceCommand) {
  const {
    phase: _phase,
    resourceHeld: _held,
    nativeVersion: _native,
    seedNativeVersion: _seedNative,
    reason: _reason,
    ...original
  } = row;
  return original;
}

/** Not performance.now: fences must not depend on a clock that diagnostics may replace or freeze. */
const monotonicMs = (): number => Number(process.hrtime.bigint() / 1_000_000n);

/** How long an unchanged file-state signature keeps a validated history snapshot reusable. */
const HISTORY_MEMO_WINDOW_MS = 2000;

/** Last fully validated history and the file-state signature it was read under. Consumers treat it as immutable. */
export interface RuntimeSourceHistoryMemo {
  signature?: string | undefined;
  at?: number | undefined;
  value?:
    | { index: ReturnType<FileRuntimeSourceIndex['read']>; rows: StoredRuntimeSourceCommand[] }
    | undefined;
}

/** The actual owner retains structural custody even before any Header/material preparation. */
export function captureRuntimeSourceStructuralHistory(ports: {
  commands: {
    list(): Iterable<import('../../management/commandRecords.js').StoredManagementCommand>;
    read(
      commandId: string
    ): import('../../management/commandRecords.js').StoredManagementCommand | undefined;
  };
  read(): ReturnType<FileRuntimeSourceIndex['read']>;
  stateSignature?(): string | undefined;
  memo?: RuntimeSourceHistoryMemo;
  validatePublication(saved: StoredRuntimeSourceCommand): void;
  assertOriginal(): void;
  loseOriginal(): void;
}) {
  // Same owner history: one complete (isolated, bracketed) observation per verification pass.
  const observation = ports.memo ?? {};
  const read = (): NonNullable<RuntimeSourceHistoryMemo['value']> =>
    passObservation(observation, 'history', readHistory);
  const readHistory = (): NonNullable<RuntimeSourceHistoryMemo['value']> => {
    ports.assertOriginal();
    // An identical, just re-proven file state needs no second listing, decode and validation.
    // The signature is taken before and after the full read, so a snapshot is only kept when
    // the files did not change while it was being built.
    const before = ports.stateSignature?.();
    const memo = ports.memo;
    if (
      before !== undefined &&
      memo?.value !== undefined &&
      memo.signature === before &&
      monotonicMs() - (memo.at ?? 0) < HISTORY_MEMO_WINDOW_MS
    ) {
      ports.assertOriginal();
      return memo.value;
    }
    try {
      const rows = [...ports.commands.list()].filter(
        (row): row is StoredRuntimeSourceCommand => row.kind === 'runtime.source'
      );
      const index = ports.read();
      for (const row of rows) {
        // Load-bearing for the memo: the after-signature names the bytes this read decodes last, so
        // a receipt that changed and came back between list and read (P, X, P) must hold here
        // instead of remembering the listed X under P's signature.
        if (!isDeepStrictEqual(ports.commands.read(row.commandId), row)) held();
        if (row.selectionFingerprintKdf !== undefined) ports.validatePublication(row);
        if (
          row.phase === 'published' &&
          !index.records.some(
            (record) => record.commandId === row.commandId && record.revision === row.revision
          )
        )
          held();
      }
      for (const record of index.records)
        if (!rows.some((row) => row.commandId === record.commandId)) held();
      ports.assertOriginal();
      const fresh = { index, rows };
      // Content equal to the shared snapshot keeps that snapshot object, so later comparisons
      // against frames taken from it are identity checks instead of re-walking equal records.
      const result =
        memo?.value !== undefined && isDeepStrictEqual(memo.value, fresh) ? memo.value : fresh;
      if (before !== undefined && memo !== undefined && ports.stateSignature?.() === before) {
        memo.signature = before;
        memo.at = monotonicMs();
        memo.value = result;
      } else verificationInterval();
      return result;
    } catch (error) {
      if (ports.memo) ports.memo.value = undefined;
      ports.loseOriginal();
      throw error;
    }
  };
  const frame = read();
  // Inside a check bracket the first observation (and the first after any effect) is complete and
  // physical; identical repeats are skipped, and the bracket's closing phase observes the files again.
  let verified = frame.index;
  const assertFrameCurrent = (): void => {
    const next = read();
    // Deep strict equality is reflexive: the same snapshot trivially satisfies every check below.
    if (next === frame) {
      verified = next.index;
      return;
    }
    try {
      for (const record of frame.index.records)
        if (
          !isDeepStrictEqual(
            next.index.records.find((row) => row.commandId === record.commandId),
            record
          )
        )
          held();
      for (const row of frame.rows) {
        const current = next.rows.find((value) => value.commandId === row.commandId);
        if (
          !current ||
          (current !== row &&
            !isDeepStrictEqual(immutableSourceCommand(current), immutableSourceCommand(row)))
        )
          held();
        if (
          frame.index.records.some((record) => record.commandId === row.commandId) &&
          !isDeepStrictEqual(current, row)
        )
          held();
      }
      verified = next.index;
    } catch (error) {
      ports.loseOriginal();
      throw error;
    }
  };
  const assertCurrent = (): void => bracketedCheck(assertFrameCurrent, assertFrameCurrent);
  /**
   * Never skipped by a check bracket (inside one verification pass the read itself is still shared,
   * see passObservation); for checks that compare the index itself.
   */
  const observeCurrent = () => {
    assertFrameCurrent();
    return verified;
  };
  return { ...frame, assertCurrent, observeCurrent };
}
