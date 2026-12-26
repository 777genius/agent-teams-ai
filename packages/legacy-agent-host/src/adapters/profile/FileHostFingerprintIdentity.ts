import { randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';

import { isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';

import { secretFingerprintKdfSchema } from '../../management/secretFingerprint.js';
import {
  acceptRootResolution,
  nativeResolutionCode,
  rootResolutionCurrent,
  rootResolutionMatches,
} from '../fs/recentRealpath.js';
import type { WriterRootObservation } from './ProfileWriterLease.js';
import { passObservation, verificationBarrier } from '../fs/verificationPass.js';
import type { BigIntStats } from 'node:fs';
import type { SecretFingerprintKdf } from '../../management/secretFingerprint.js';

const identitySchema = z
  .object({
    ownerId: z.string().min(1).max(256),
    profileId: z.string().min(1).max(256),
  })
  .strict();
export const hostFingerprintIdentitySchema = identitySchema
  .extend({
    schemaVersion: z.literal(1),
    fingerprintKdf: secretFingerprintKdfSchema,
  })
  .strict();
const maximumBytes = 4 * 1024;
const filename = '.host-fingerprint-identity.json';

// Windows realpath may return an extended-length or differently-cased spelling
// of the same absolute path. Compare canonical path identities without
// accepting a symlink/junction alias (realpath must still resolve to this root).
function pathIdentity(value: string): string {
  // Do not resolve here: the caller must still be able to detect dot segments
  // and other noncanonical spellings before comparing realpath identities.
  let normalized = value;
  if (process.platform === 'win32') {
    if (normalized.startsWith('\\\\?\\UNC\\')) normalized = '\\\\' + normalized.slice(8);
    else if (normalized.startsWith('\\\\?\\')) normalized = normalized.slice(4);
    normalized = normalized.toLowerCase();
  }
  return normalized;
}
function samePathIdentity(left: string, right: string): boolean {
  return pathIdentity(left) === pathIdentity(right);
}

export interface HostFingerprintIdentity {
  readonly schemaVersion: 1;
  readonly ownerId: string;
  readonly profileId: string;
  readonly fingerprintKdf: Readonly<SecretFingerprintKdf>;
}
export interface CapturedHostFingerprintIdentity {
  readonly value: HostFingerprintIdentity;
  assertCurrent(): void;
}
export class HostFingerprintIdentityUnavailable extends Error {
  /** The errno code of a refused native root resolution, when that is the cause. */
  readonly nativeCode: string | undefined;

  constructor(cause?: unknown) {
    const code = nativeResolutionCode(cause);
    super(
      code
        ? `Host fingerprint identity unavailable: native realpath ${code}`
        : 'Host fingerprint identity unavailable'
    );
    this.nativeCode = code;
  }
}

/** Main observes the same existing physical Header; this facade has no creation capability. */
export function captureExistingHostFingerprintIdentityReader(
  root: string,
  expected: { ownerId: string; profileId: string },
  assertOriginal: () => void
): Readonly<Pick<FileHostFingerprintIdentity, 'readExisting'>> {
  const reader = new FileHostFingerprintIdentity(root, expected, assertOriginal);
  return Object.freeze({ readExisting: () => reader.readExisting() });
}

interface Original {
  value: HostFingerprintIdentity;
  bytes: Buffer;
  identity: BigIntStats;
}

function privateMetadata(value: BigIntStats): boolean {
  return (
    value.isFile() &&
    !value.isSymbolicLink() &&
    value.nlink === 1n &&
    (process.platform === 'win32' ||
      ((value.mode & 0o077n) === 0n &&
        (process.getuid === undefined || value.uid === BigInt(process.getuid()))))
  );
}
function privateFile(value: BigIntStats): boolean {
  return privateMetadata(value) && value.size >= 1n && value.size <= BigInt(maximumBytes);
}
function sameFile(left: BigIntStats, right: BigIntStats): boolean {
  return (
    privateFile(right) &&
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
  );
}

/** Immutable namespace identity only. The caller owns lease and legacy-adoption policy. */
export class FileHostFingerprintIdentity {
  private readonly path: string;
  private readonly directoryIdentity: BigIntStats;
  private readonly resolvedRoot: string | undefined;
  private readonly expected: Readonly<{ ownerId: string; profileId: string }>;
  private original: Original | undefined;
  private lost = false;

  constructor(
    private readonly root: string,
    expected: { ownerId: string; profileId: string },
    private readonly assertWriter: () => void,
    /**
     * The writer check that also returns its fresh observation of this same root (an acquired
     * lease of exactly this root), or undefined when the caller's writer is anything else.
     */
    private readonly observeWriterRoot?: () => WriterRootObservation | undefined
  ) {
    try {
      this.expected = Object.freeze(identitySchema.parse(expected));
      assertWriter();
      if (!isAbsolute(root) || !samePathIdentity(resolve(root), root))
        throw new HostFingerprintIdentityUnavailable();
      // Windows: the native reference brackets the JS proof and the lstat (recentRealpath.ts).
      const accepted = acceptRootResolution(root, () => {
        if (!samePathIdentity(realpathSync(root), root))
          throw new HostFingerprintIdentityUnavailable();
        const stat = lstatSync(root, { bigint: true });
        if (!stat.isDirectory() || stat.isSymbolicLink())
          throw new HostFingerprintIdentityUnavailable();
        return stat;
      });
      this.resolvedRoot = accepted.reference;
      this.directoryIdentity = accepted.proof;
      this.path = join(root, filename);
      this.checkDirectory();
    } catch (error) {
      throw new HostFingerprintIdentityUnavailable(error);
    }
  }

  /** Absence is observation only; never initialize while reading or cleaning an original. */
  readExisting(): CapturedHostFingerprintIdentity | undefined {
    const original = this.read();
    return original === undefined ? undefined : this.capture(original);
  }

  /** Only trusted composition may prove that initial/legacy adoption is still eligible. */
  createInitial(assertEligible: () => void): CapturedHostFingerprintIdentity {
    if (this.readExisting() !== undefined) throw new HostFingerprintIdentityUnavailable();
    const value: HostFingerprintIdentity = {
      schemaVersion: 1,
      ...this.expected,
      fingerprintKdf: { version: 1, salt: randomBytes(16).toString('hex') },
    };
    const bytes = Buffer.from(JSON.stringify(value) + '\n');
    if (bytes.length > maximumBytes) throw new HostFingerprintIdentityUnavailable();
    // These caller guards run after preparation and immediately before exclusive creation.
    assertEligible();
    this.checkDirectory();
    let fd: number | undefined;
    try {
      fd = openSync(
        this.path,
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
        0o600
      );
      verificationBarrier();
      const opened = fstatSync(fd, { bigint: true });
      const named = lstatSync(this.path, { bigint: true });
      this.checkDirectory();
      if (
        !privateMetadata(opened) ||
        opened.size !== 0n ||
        !privateMetadata(named) ||
        named.dev !== opened.dev ||
        named.ino !== opened.ino
      )
        this.fail();
      writeFileSync(fd, bytes);
      fsyncSync(fd);
      const written = fstatSync(fd, { bigint: true });
      if (
        !privateFile(written) ||
        written.size !== BigInt(bytes.length) ||
        !sameFile(written, lstatSync(this.path, { bigint: true }))
      )
        this.fail();
      // Pin the file actually created by this call, before any later caller guard can run.
      this.original = {
        value: Object.freeze({
          ...value,
          fingerprintKdf: Object.freeze({ ...value.fingerprintKdf }),
        }),
        bytes,
        identity: written,
      };
      this.checkDirectory();
    } catch {
      this.fail();
    } finally {
      if (fd !== undefined)
        try {
          closeSync(fd);
        } catch {
          this.fail();
        }
    }
    this.syncDirectory();
    verificationBarrier();
    const original = this.read();
    if (!original || !original.bytes.equals(bytes)) this.fail();
    return this.capture(original);
  }

  private capture(original: Original): CapturedHostFingerprintIdentity {
    return Object.freeze({
      value: original.value,
      assertCurrent: () => {
        if (this.read() !== original) this.fail();
      },
    });
  }

  private read(): Original | undefined {
    if (this.lost) throw new HostFingerprintIdentityUnavailable();
    // A pinned original is observed (directory, file, directory) once per verification pass.
    if (this.original !== undefined) return passObservation(this, 'read', () => this.observe());
    return this.observe();
  }

  private observe(): Original | undefined {
    this.checkDirectory();
    let fd: number | undefined;
    try {
      let before: BigIntStats;
      try {
        before = lstatSync(this.path, { bigint: true });
      } catch (error) {
        this.checkDirectory();
        if ((error as NodeJS.ErrnoException).code === 'ENOENT' && this.original === undefined)
          return undefined;
        return this.fail();
      }
      if (!privateFile(before)) this.fail();
      fd = openSync(this.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      if (!sameFile(before, fstatSync(fd, { bigint: true }))) this.fail();
      const buffer = Buffer.alloc(Number(before.size) + 1);
      let length = 0;
      while (length < buffer.length) {
        const count = readSync(fd, buffer, length, buffer.length - length, null);
        if (!count) break;
        length += count;
      }
      this.checkDirectory();
      if (
        BigInt(length) !== before.size ||
        !sameFile(before, fstatSync(fd, { bigint: true })) ||
        !sameFile(before, lstatSync(this.path, { bigint: true }))
      )
        this.fail();
      const bytes = buffer.subarray(0, length);
      if (this.original) {
        if (!sameFile(this.original.identity, before) || !this.original.bytes.equals(bytes))
          this.fail();
        return this.original;
      }
      const parsed = hostFingerprintIdentitySchema.parse(
        JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      );
      if (parsed.ownerId !== this.expected.ownerId || parsed.profileId !== this.expected.profileId)
        this.fail();
      this.original = {
        value: Object.freeze({
          ...parsed,
          fingerprintKdf: Object.freeze({ ...parsed.fingerprintKdf }),
        }),
        bytes,
        identity: before,
      };
      return this.original;
    } catch {
      return this.fail();
    } finally {
      if (fd !== undefined)
        try {
          closeSync(fd);
        } catch {
          this.fail();
        }
    }
  }

  private syncDirectory(): void {
    this.checkDirectory();
    if (process.platform === 'win32') return;
    let fd: number | undefined;
    try {
      fd = openSync(this.root, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const opened = fstatSync(fd, { bigint: true });
      if (
        !opened.isDirectory() ||
        opened.dev !== this.directoryIdentity.dev ||
        opened.ino !== this.directoryIdentity.ino
      )
        this.fail();
      fsyncSync(fd);
      this.checkDirectory();
    } catch {
      this.fail();
    } finally {
      if (fd !== undefined)
        try {
          closeSync(fd);
        } catch {
          this.fail();
        }
    }
  }

  private checkDirectory(): void {
    if (this.lost) throw new HostFingerprintIdentityUnavailable();
    try {
      // A writer lease of this same root observes it freshly for both identities at once.
      const shared = this.observeWriterRoot?.();
      if (shared === undefined) this.assertWriter();
      const current = shared?.stat ?? lstatSync(this.root, { bigint: true });
      if (
        !current.isDirectory() ||
        current.isSymbolicLink() ||
        current.dev !== this.directoryIdentity.dev ||
        current.ino !== this.directoryIdentity.ino ||
        !(shared
          ? rootResolutionMatches(shared.resolution, this.root, this.resolvedRoot, samePathIdentity)
          : rootResolutionCurrent(this.root, this.resolvedRoot, samePathIdentity))
      )
        this.fail();
    } catch (error) {
      this.fail(error);
    }
  }

  private fail(cause?: unknown): never {
    this.lost = true;
    throw new HostFingerprintIdentityUnavailable(cause);
  }
}
