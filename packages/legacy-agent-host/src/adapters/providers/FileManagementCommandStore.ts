import { z } from 'zod';
import {
  canonicalManagementValue,
  managementDigest,
  managementValuesEqual,
} from '../../management/identity.js';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { recentRealpathSync } from '../fs/recentRealpath.js';
import { fileIdentity, readUnchangedFileBytes } from '../fs/unchangedFileBytes.js';
import { passObservation, verificationBarrier } from '../fs/verificationPass.js';
import { isAbsolute, join, resolve } from 'node:path';
import type { BigIntStats } from 'node:fs';

import {
  ManagementCommandError,
  storedManagementCommandSchema,
  storedModelProbeCancellationSchema,
} from '../../management/commandRecords.js';

import type {
  ManagementCommandStore,
  StoredManagementCommand,
  StoredModelProbeCancellation,
} from '../../management/commandRecords.js';

function sameRecordFile(before: BigIntStats, after: BigIntStats): boolean {
  return (
    after.isFile() &&
    !after.isSymbolicLink() &&
    after.dev === before.dev &&
    after.ino === before.ino &&
    after.size === before.size &&
    after.mtimeNs === before.mtimeNs &&
    (process.platform === 'win32' || (after.mode & 0o077n) === 0n)
  );
}

const ordinaryReceiptBytes = 64 * 1024;
// The source snapshot retains up to 256 original descriptor scopes; JSON string escaping can double it.
const sourceReceiptBytes = 4 * 1024 * 1024 + ordinaryReceiptBytes;
const storedCommandSchema = z.union([
  storedManagementCommandSchema,
  storedModelProbeCancellationSchema,
]);
type StoredCommand = z.infer<typeof storedCommandSchema>;
type DecodedCommand = { path: string; bytes: Buffer; value: StoredCommand };

/**
 * Decoded receipts that were fully read, digest-checked and schema-parsed moments ago. Callers re-run
 * `list()` hundreds of times per operation; re-reading every unchanged receipt each time dominated launch
 * preparation. The snapshot never replaces the filesystem check: every call still lstat()s the file and
 * the entry is reused only while (dev, ino, size, mtime, ctime) are identical, the entry is younger than
 * `snapshotWindowMs`, and the file was not modified within `racyWindowMs` of being verified.
 */
interface VerifiedCommand {
  dev: bigint;
  ino: bigint;
  size: bigint;
  mtimeNs: bigint;
  ctimeNs: bigint;
  verifiedAt: number;
  value: StoredCommand;
  expectedPath: string;
}
const snapshotWindowMs = 3000;
const racyWindowMs = 1000;
const snapshotByteBudget = 2 * sourceReceiptBytes;
const contentDigest = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
/** Touched so recently that a same-tick rewrite may not show in its timestamps yet. */
const isRacy = (stat: BigIntStats): boolean =>
  Date.now() - Number(stat.ctimeNs / 1_000_000n) < racyWindowMs;

/** `decoded` while the racy file `stat` describes still holds exactly the bytes it digests. */
function provenRacyContent(
  path: string,
  stat: BigIntStats,
  decoded: string | undefined
): string | undefined {
  const bytes = decoded && readUnchangedFileBytes(path, stat, sourceReceiptBytes);
  return bytes && contentDigest(bytes) === decoded ? decoded : undefined;
}
/** Instances built by this exact constructor. A subclass, Proxy or structural store is never one. */
const genuineStores = new WeakSet<object>();

/** One profile writer lease owns these atomic, private receipts. No auth values or native URLs. */
export class FileManagementCommandStore implements ManagementCommandStore {
  readonly #directory: string;
  readonly #identity: { dev: number; ino: number };
  readonly #readOnly: boolean;
  // Two pure decodes share the original single-receipt byte budget; never filesystem authority.
  #decoded: DecodedCommand[] = [];
  // Per-instance, in memory only: a new store (Host restart, new writer lease, other directory) starts empty.
  readonly #verified = new Map<string, VerifiedCommand>();
  #verifiedBytes = 0;
  // SHA-256 of the exact bytes last decoded from a receipt that was then inside the racy window, by
  // path. Read only by stateSignature, and only while the file still holds exactly those bytes.
  readonly #racyDigests = new Map<string, string>();

  /**
   * True only for an exact instance of this class that still runs nothing but this module's code
   * over its private state: no subclass, Proxy, replaced prototype, own (shadowing) property or
   * replaced receipt read method. Its receipt reads are Host-owned observations, not caller work.
   * Callers use `isGenuineManagementCommandStore`, pinned at module load, never this property.
   */
  static isGenuine(this: void, value: unknown): boolean {
    return (
      typeof value === 'object' &&
      value !== null &&
      genuineStores.has(value) &&
      Object.getPrototypeOf(value) === FileManagementCommandStore.prototype &&
      Reflect.ownKeys(value).length === 0 &&
      originalReceiptReadPath.every(
        ([name, method]) =>
          Object.getOwnPropertyDescriptor(FileManagementCommandStore.prototype, name)?.value ===
          method
      )
    );
  }

  constructor(root: string, readOnly = false) {
    this.#readOnly = readOnly;
    if (!isAbsolute(root) || resolve(root) !== root || realpathSync(root) !== root)
      throw new ManagementCommandError('invalid');
    this.#directory = join(root, 'management-commands');
    if (!readOnly)
      try {
        mkdirSync(this.#directory, { mode: 0o700 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    const stat = lstatSync(this.#directory);
    if (
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      realpathSync(this.#directory) !== this.#directory
    )
      throw new ManagementCommandError('held');
    this.#identity = { dev: stat.dev, ino: stat.ino };
    if (new.target === FileManagementCommandStore) genuineStores.add(this);
  }

  read(commandId: string): StoredManagementCommand | undefined {
    return this.observeReceipt(commandId, (seen) => seen && structuredClone(seen.record));
  }

  readCanonical(commandId: string): string | undefined {
    return this.observeReceipt(commandId, (seen) =>
      seen === undefined ? undefined : (seen.form ??= canonicalManagementValue(seen.record))
    );
  }

  /** One receipt observation per verification pass; the shared record is never handed out. */
  private observeReceipt<T>(
    commandId: string,
    reuse: (seen: { record: StoredManagementCommand; form?: string } | undefined) => T
  ): T {
    return passObservation(
      this,
      'read:' + commandId,
      () => {
        const record = this.readRecord(commandId, false);
        if (record?.kind === 'model.probe.cancelled') throw new ManagementCommandError('conflict');
        return record && { record };
      },
      reuse
    );
  }

  readCancellation(commandId: string): StoredModelProbeCancellation | undefined {
    const original = this.readRecord(commandId);
    if (original?.kind !== 'model.probe.cancelled') return undefined;
    const path = this.path(commandId);
    let fd: number | undefined;
    try {
      const before = lstatSync(path, { bigint: true });
      fd = openSync(
        path,
        (process.platform === 'win32' ? constants.O_RDWR : constants.O_RDONLY) |
          (constants.O_NOFOLLOW ?? 0)
      );
      if (!sameRecordFile(before, fstatSync(fd, { bigint: true })))
        throw new ManagementCommandError('held');
      fsyncSync(fd);
      this.syncDirectory();
      if (
        !sameRecordFile(before, lstatSync(path, { bigint: true })) ||
        !sameRecordFile(before, fstatSync(fd, { bigint: true })) ||
        !managementValuesEqual(original, this.readRecord(commandId))
      )
        throw new ManagementCommandError('held');
      return original;
    } catch {
      throw new ManagementCommandError('held');
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }

  writeCancellation(record: StoredModelProbeCancellation): void {
    const body = storedModelProbeCancellationSchema.parse(record);
    const previous = this.readRecord(body.commandId);
    if (previous) {
      if (!managementValuesEqual(previous, body)) throw new ManagementCommandError('conflict');
      this.readCancellation(body.commandId);
      return;
    }
    this.persist(body);
  }

  private readRecord(commandId: string, copy = true): StoredCommand | undefined {
    let path: string;
    try {
      this.checkDirectory();
      path = this.path(commandId);
    } catch (error) {
      this.#decoded = [];
      this.dropVerified();
      throw error;
    }
    try {
      const parsed = this.parse(path, copy);
      if (parsed.commandId !== commandId) throw new ManagementCommandError('held');
      return parsed;
    } catch (error) {
      this.#decoded = [];
      this.evictVerified(path);
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      this.dropVerified();
      throw new ManagementCommandError('held');
    }
  }

  write(record: StoredManagementCommand): void {
    const body = storedManagementCommandSchema.parse(record);
    this.read(body.commandId);
    this.persist(body);
  }

  private persist(body: StoredCommand): void {
    if (this.#readOnly) throw new ManagementCommandError('held');
    verificationBarrier();
    this.checkDirectory();
    this.dropVerified();
    const path = this.path(body.commandId);
    // A retained path must remain a valid receipt; never overwrite a symlink/corrupt record.
    this.readRecord(body.commandId);
    const bytes = JSON.stringify({ ...body, digest: managementDigest(body) }, null, 2);
    if (
      Buffer.byteLength(bytes) >
      (body.kind === 'runtime.source' ? sourceReceiptBytes : ordinaryReceiptBytes)
    )
      throw new ManagementCommandError('held');
    const temporary = join(this.#directory, `.tmp-${randomUUID()}`);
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
      this.checkDirectory();
      renameSync(temporary, path);
      verificationBarrier();
      this.syncDirectory();
    } finally {
      try {
        unlinkSync(temporary);
      } catch {
        // A private uncommitted temp has no authority. Keep the publication's actual outcome;
        // recovery ignores regular temp files and retains the original claim on failure.
      }
    }
  }

  private syncDirectory(): void {
    // Match the source index's platform policy: Windows cannot use a POSIX directory fsync.
    // The file itself was flushed above, and the original directory is still rechecked.
    if (process.platform !== 'win32') {
      const directoryFd = openSync(
        this.#directory,
        constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)
      );
      try {
        const directoryStat = fstatSync(directoryFd);
        if (
          !directoryStat.isDirectory() ||
          directoryStat.dev !== this.#identity.dev ||
          directoryStat.ino !== this.#identity.ino
        )
          throw new ManagementCommandError('held');
        fsyncSync(directoryFd);
      } finally {
        closeSync(directoryFd);
      }
    }
    this.checkDirectory();
  }

  *list(): Iterable<StoredManagementCommand> {
    try {
      this.checkDirectory();
      const names = readdirSync(this.#directory);
      this.pruneVerified(names);
      for (const name of names) {
        if (/^\.tmp-[a-f0-9-]{36}$/.test(name)) {
          const temporary = lstatSync(join(this.#directory, name));
          if (!temporary.isFile() || temporary.isSymbolicLink())
            throw new ManagementCommandError('held');
          continue; // A pre-publication crash has no authoritative receipt.
        }
        if (!/^[a-f0-9]{64}\.json$/.test(name)) throw new ManagementCommandError('held');
        const path = join(this.#directory, name);
        const saved = this.parse(path);
        const expected = this.#verified.get(path)?.expectedPath ?? this.path(saved.commandId);
        if (expected !== path) throw new ManagementCommandError('held');
        if (saved.kind !== 'model.probe.cancelled') yield saved;
      }
    } catch (error) {
      this.#decoded = [];
      this.dropVerified();
      throw error;
    }
  }

  private path(commandId: string): string {
    return join(this.#directory, managementDigest(commandId) + '.json');
  }
  private parse(path: string, copy = true): StoredCommand {
    const previous = this.#decoded;
    this.#decoded = [];
    let completed: DecodedCommand[] = [];
    let fd: number | undefined;
    let observed = false;
    try {
      const before = lstatSync(path, { bigint: true });
      observed = true;
      if (
        !before.isFile() ||
        before.isSymbolicLink() ||
        before.size > BigInt(sourceReceiptBytes) ||
        (process.platform !== 'win32' && (before.mode & 0o077n) !== 0n)
      )
        throw new ManagementCommandError('held');
      const reusable = this.#verified.get(path);
      if (reusable && this.matchesVerified(reusable, before)) {
        // No per-file directory re-check: a swapped directory would present other inodes for every
        // name, which the signature comparison above already rejects; list() checked it at its start.
        completed = previous; // The two-entry decode cache is untouched by a snapshot hit.
        return copy ? structuredClone(reusable.value) : reusable.value;
      }
      this.evictVerified(path);
      fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      if (!sameRecordFile(before, fstatSync(fd, { bigint: true })))
        throw new ManagementCommandError('held');
      // Only this already-bounded byte count is converted; file identities stay exact.
      const buffer = Buffer.alloc(Number(before.size) + 1);
      let length = 0,
        count = 0;
      do {
        count = readSync(fd, buffer, length, buffer.length - length, null);
        length += count;
      } while (count && length < buffer.length);
      const after = fstatSync(fd, { bigint: true });
      const named = lstatSync(path, { bigint: true });
      if (
        length > sourceReceiptBytes ||
        BigInt(length) !== before.size ||
        !sameRecordFile(before, after) ||
        !sameRecordFile(before, named)
      )
        throw new ManagementCommandError('held');
      this.checkDirectory();
      const bytes = buffer.subarray(0, length);
      let decoded = previous.find((entry) => entry.path === path && entry.bytes.equals(bytes));
      if (!decoded) {
        const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as Record<
          string,
          unknown
        >;
        const { digest, ...body } = raw;
        if (body.kind !== 'runtime.source' && length > ordinaryReceiptBytes)
          throw new ManagementCommandError('held');
        if (digest !== managementDigest(body)) throw new ManagementCommandError('held');
        decoded = { path, bytes, value: storedCommandSchema.parse(body) };
      }
      const result = copy ? structuredClone(decoded.value) : decoded.value;
      this.rememberVerified(path, before, decoded.value, bytes);
      completed = [decoded];
      const retained = previous.find((entry) => entry.path !== path);
      if (retained && retained.bytes.length + decoded.bytes.length <= sourceReceiptBytes)
        completed.push(retained);
      return result;
    } catch (error) {
      if (!observed && (error as NodeJS.ErrnoException).code === 'ENOENT') throw error;
      throw new ManagementCommandError('held');
    } finally {
      this.#decoded = [];
      if (fd !== undefined) closeSync(fd);
      this.#decoded = completed;
    }
  }
  /**
   * Identity of every receipt file currently in the store, or undefined when the directory cannot be
   * proven original or a file touched within the racy window does not still hold exactly the bytes
   * this store last decoded from it. Equal signatures mean the same files with the same mode, links
   * and content; it costs one directory read and one lstat per file, plus one read of each file
   * inside that window.
   */
  stateSignature(): string | undefined {
    try {
      this.checkDirectory();
      const parts: string[] = [];
      for (const name of readdirSync(this.#directory).sort()) {
        const path = join(this.#directory, name);
        const stat = lstatSync(path, { bigint: true });
        if (!stat.isFile() || stat.isSymbolicLink()) return undefined;
        let part = `${name}:${fileIdentity(stat)}`;
        if (isRacy(stat)) {
          // Its timestamps cannot show a same-tick rewrite yet; only its exact decoded bytes can.
          const content = provenRacyContent(path, stat, this.#racyDigests.get(path));
          if (content === undefined) return undefined;
          part += `:${content}`;
        }
        parts.push(part);
      }
      this.checkDirectory();
      return parts.join('|');
    } catch {
      return undefined;
    }
  }

  receiptSignature(commandId: string): string | undefined {
    try {
      const path = this.path(commandId);
      const entry = this.#verified.get(path);
      if (!entry) return undefined;
      const stat = lstatSync(path, { bigint: true });
      if (
        !stat.isFile() ||
        stat.isSymbolicLink() ||
        entry.dev !== stat.dev ||
        entry.ino !== stat.ino ||
        entry.size !== stat.size ||
        entry.mtimeNs !== stat.mtimeNs ||
        entry.ctimeNs !== stat.ctimeNs
      )
        return undefined;
      this.checkDirectory();
      return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
    } catch {
      return undefined;
    }
  }
  private matchesVerified(entry: VerifiedCommand, stat: BigIntStats): boolean {
    return (
      performance.now() - entry.verifiedAt < snapshotWindowMs &&
      entry.dev === stat.dev &&
      entry.ino === stat.ino &&
      entry.size === stat.size &&
      entry.mtimeNs === stat.mtimeNs &&
      entry.ctimeNs === stat.ctimeNs
    );
  }
  private rememberVerified(
    path: string,
    stat: BigIntStats,
    value: StoredCommand,
    bytes: Buffer
  ): void {
    this.evictVerified(path);
    // A file touched within the racy window could still change inside one timestamp tick: never trust
    // its identity. Only the digest of the exact bytes just decoded is kept, for stateSignature.
    if (isRacy(stat)) {
      this.#racyDigests.set(path, contentDigest(bytes));
      return;
    }
    if (this.#verifiedBytes + Number(stat.size) > snapshotByteBudget) return;
    this.#verified.set(path, {
      dev: stat.dev,
      ino: stat.ino,
      size: stat.size,
      mtimeNs: stat.mtimeNs,
      ctimeNs: stat.ctimeNs,
      verifiedAt: performance.now(),
      value: structuredClone(value),
      expectedPath: this.path(value.commandId),
    });
    this.#verifiedBytes += Number(stat.size);
  }
  private evictVerified(path: string): void {
    this.#racyDigests.delete(path);
    const entry = this.#verified.get(path);
    if (!entry) return;
    this.#verified.delete(path);
    this.#verifiedBytes -= Number(entry.size);
  }
  private pruneVerified(names: readonly string[]): void {
    const present = new Set(names.map((name) => join(this.#directory, name)));
    for (const path of [...this.#verified.keys(), ...this.#racyDigests.keys()])
      if (!present.has(path)) this.evictVerified(path);
  }
  private dropVerified(): void {
    this.#verified.clear();
    this.#verifiedBytes = 0;
    this.#racyDigests.clear();
  }
  private checkDirectory(): void {
    const stat = lstatSync(this.#directory);
    if (
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      stat.dev !== this.#identity.dev ||
      stat.ino !== this.#identity.ino ||
      recentRealpathSync(this.#directory) !== this.#directory
    )
      throw new ManagementCommandError('held');
  }
}

/** Every method a receipt read runs, as this module defined it; a replaced one is caller code. */
const originalReceiptReadPath = [
  'read',
  'readCanonical',
  'observeReceipt',
  'readRecord',
  'parse',
  'path',
  'checkDirectory',
  'matchesVerified',
  'rememberVerified',
  'evictVerified',
  'pruneVerified',
  'dropVerified',
].map((name) => {
  const method: unknown = Object.getOwnPropertyDescriptor(
    FileManagementCommandStore.prototype,
    name
  )?.value;
  if (typeof method !== 'function') throw new Error(`Missing receipt read method ${name}`);
  return [name, method] as const;
});

const actualIsGenuine = FileManagementCommandStore.isGenuine;

/** The genuine-store check as this module defined it; a replaced static cannot vouch for a store. */
export function isGenuineManagementCommandStore(value: unknown): boolean {
  return actualIsGenuine(value);
}
