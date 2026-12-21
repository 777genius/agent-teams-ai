import { testPhysicalStart, testPhysicalEnd } from '../../diagnostics/testSyncSpanRing.js';
import { createHash } from 'node:crypto';
import type { BigIntStats } from 'node:fs';
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  openSync,
  closeSync,
  fstatSync,
  readSync,
  constants,
} from 'node:fs';
import { isAbsolute, join, parse, resolve, sep } from 'node:path';

import { beginModelReadinessNamespaceTiming } from '../../diagnostics/modelReadinessTiming.js';
import {
  noteTeamAuthorityLock,
  noteTeamNamespaceScan,
} from '../../diagnostics/teamAuthorityCounters.js';
import { TeamOwnerError } from '../../team/contracts.js';
import { digest, safeSegment } from '../../team/identity.js';

import type { TeamStore } from '../../team/ports.js';
import { withTeamFileFence, withTeamFileLock, writeTeamJson } from './ControllerAdapter.js';
import {
  noteOriginalWrite,
  noteVerificationFailure,
  passObservation,
  verificationLockFence as testOriginalVerificationLockFence,
  verificationInterval,
  withVerificationFrame,
} from '../fs/verificationPass.js';

type DirectoryIdentity = Readonly<{
  path: string;
  dev: bigint;
  ino: bigint;
  mode: bigint;
  nlink: bigint;
  size: bigint;
  uid: bigint;
  gid: bigint;
  mtimeNs: bigint;
  ctimeNs: bigint;
  birthtimeNs: bigint;
}>;

type NamespaceSnapshot = Readonly<{
  directories: readonly DirectoryIdentity[];
  missingPaths: readonly string[];
  reliable: boolean;
  lockHeld: boolean;
}>;

function directoryIdentity(path: string, stat: BigIntStats): DirectoryIdentity {
  return {
    path, dev: stat.dev, ino: stat.ino, mode: stat.mode, nlink: stat.nlink,
    size: stat.size, uid: stat.uid, gid: stat.gid, mtimeNs: stat.mtimeNs,
    ctimeNs: stat.ctimeNs, birthtimeNs: stat.birthtimeNs,
  };
}

function sameDirectory(stat: BigIntStats, expected: DirectoryIdentity): boolean {
  return stat.isDirectory() && !stat.isSymbolicLink() &&
    stat.dev === expected.dev && stat.ino === expected.ino &&
    stat.mode === expected.mode && stat.nlink === expected.nlink &&
    stat.size === expected.size && stat.uid === expected.uid &&
    stat.gid === expected.gid && stat.mtimeNs === expected.mtimeNs &&
    stat.ctimeNs === expected.ctimeNs && stat.birthtimeNs === expected.birthtimeNs;
}

/** The authority lock itself changes only the owner directory's volatile stamps. */
function sameDirectoryRoot(stat: BigIntStats, expected: DirectoryIdentity): boolean {
  return stat.isDirectory() && !stat.isSymbolicLink() &&
    stat.dev === expected.dev && stat.ino === expected.ino &&
    stat.mode === expected.mode && stat.uid === expected.uid &&
    stat.gid === expected.gid && stat.birthtimeNs === expected.birthtimeNs;
}

/**
 * A directory that moved while it was being observed: a scanned root kept its identity, or a
 * listed child vanished or became another directory. Authority-lock contenders publish and
 * remove transient gate/candidate entries in the owner directory even while this process holds
 * the lock, so such an observation is retaken (synchronously, a bounded number of times), never
 * adopted. A replaced root, symlink or non-directory is still refused at once.
 */
class NamespaceObservationRaced extends TeamOwnerError {
  constructor() {
    super('hold');
  }
}
const NAMESPACE_OBSERVATION_ATTEMPTS = 8;

function reliableDirectoryIdentity(row: DirectoryIdentity): boolean {
  return row.dev !== 0n && row.ino !== 0n && row.mtimeNs !== 0n &&
    row.ctimeNs !== 0n && row.birthtimeNs !== 0n;
}

/** Full recursive scan used at preflight and whenever any outside namespace changes. */
function scanDirectoryTree(target: string, required: boolean, contended: string): DirectoryIdentity[] {
  const directories: DirectoryIdentity[] = [];
  // `parent`: its readdir named this child, which may since have been removed. Only the
  // `contended` owner directory receives the lock contenders' transient gate directories.
  const visit = (directory: string, mustExist: boolean, parent?: string): void => {
    const listed = parent !== undefined;
    let before: BigIntStats;
    try {
      before = lstatSync(directory, { bigint: true });
      if (!before.isDirectory() || before.isSymbolicLink()) throw new TeamOwnerError('hold');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !mustExist) return;
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && listed)
        throw new NamespaceObservationRaced();
      throw error;
    }
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !mustExist) return;
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && listed)
        throw new NamespaceObservationRaced();
      throw error;
    }
    const identity = directoryIdentity(directory, before);
    for (const entry of entries) {
      if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory()))
        throw new TeamOwnerError('hold');
      if (entry.isDirectory()) visit(join(directory, entry.name), true, directory);
    }
    let after: BigIntStats;
    try {
      after = lstatSync(directory, { bigint: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && listed)
        throw new NamespaceObservationRaced();
      throw new TeamOwnerError('hold');
    }
    if (!sameDirectory(after, identity)) {
      // A contender renames its own candidate onto a gate path another one just removed:
      // an owner child may become a different directory. A scanned root never may.
      if (sameDirectoryRoot(after, identity) ||
          (parent === contended && after.isDirectory() && !after.isSymbolicLink()))
        throw new NamespaceObservationRaced();
      throw new TeamOwnerError('hold');
    }
    directories.push(identity);
  };
  visit(target, required);
  return directories;
}

const namespaceWalks = {};

/**
 * Team authority locks this process holds, by namespace, shared by every store of that namespace.
 * `holds` are the snapshots of open authority holds (TeamOwnerStore.holdAuthority); `bodies`
 * counts fence bodies running under a lock a store acquired itself.
 */
const holds = new Map<string, { snapshot: NamespaceSnapshot }>();
const bodies = new Map<string, number>();

function synchronousHold<T>(value: T): T {
  // A thenable result means `run` did not finish synchronously.
  const result: unknown = value;
  if (
    ((typeof result === 'object' && result !== null) || typeof result === 'function') &&
    typeof (result as { then?: unknown }).then === 'function'
  ) {
    void Promise.resolve(value).catch(() => undefined);
    throw new TeamOwnerError('hold');
  }
  return value;
}

export class TeamOwnerStore implements TeamStore {
  readonly directory: string;
  private readonly teamName: string;
  private fenceDepth = 0;
  private activeNamespaceSnapshot: NamespaceSnapshot | undefined;

  constructor(
    readonly root: string,
    teamName: string,
    options: { createNamespace?: boolean } = {}
  ) {
    if (!isAbsolute(root) || resolve(root) !== root) throw new TeamOwnerError('invalid');
    // Trusted composition chooses the namespace. Never follow a symlink into ambient data.
    this.directory = join(root, 'teams', safeSegment(teamName), '.host-owner');
    this.teamName = teamName;
    const walk = (): true => {
      let part = parse(this.directory).root;
      for (const segment of this.directory.slice(part.length).split(sep)) {
        part = join(part, segment);
        try {
          const stat = lstatSync(part);
          if (stat.isSymbolicLink() || !stat.isDirectory()) throw new TeamOwnerError('invalid');
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          if (options.createNamespace === false) throw new TeamOwnerError('hold');
          mkdirSync(part);
        }
      }
      return true;
    };
    // A read-only open checks each path component once per verification pass; creation never shares.
    if (options.createNamespace === false) passObservation(namespaceWalks, this.directory, walk);
    else walk();
  }

  fenced<T>(action: () => T): T {
    // Nested synchronous operations reuse the exact held lock and revalidate
    // the original directory identities without repeating the recursive census.
    // Every body, nested or not, is its own verification frame.
    if (this.fenceDepth) {
      this.validateCurrentNamespace();
      return withVerificationFrame(action);
    }
    const hold = holds.get(this.namespaceKey);
    if (hold) {
      // The lock is already held by an authority hold: this fence is the same boundary as one that
      // acquires the lock, minus the acquisition. Its namespace check is the nested one against the
      // hold's snapshot (fresh identities of every observed directory, a census on any change), and
      // its body still starts without the outer pass (verificationFence).
      let snapshot: NamespaceSnapshot;
      try {
        snapshot = this.validateNamespace(hold.snapshot, true);
      } catch (error) {
        // This check runs before the fence boundary: its refusal still ends every shared verdict.
        noteVerificationFailure();
        throw error;
      }
      hold.snapshot = snapshot;
      return verificationLockFence(() => this.body(snapshot, action, hold));
    }
    // Full preflight remains before lock publication. Lock-owned changes rescan
    // only the owner directory; other Team/Tasks changes trigger a full census.
    // Outside ancestors keep fresh identity checks without treating sibling churn as an owned-tree change.
    const preflight = this.validateNamespace();
    return withTeamFileFence(
      join(this.directory, 'authority'),
      () => {
        noteTeamAuthorityLock();
        const key = this.namespaceKey;
        bodies.set(key, (bodies.get(key) ?? 0) + 1);
        try {
          return this.body(this.validateNamespace(preflight, true), action);
        } finally {
          const left = bodies.get(key)! - 1;
          if (left) bodies.set(key, left);
          else bodies.delete(key);
        }
      },
      { createParent: false }
    );
  }

  /**
   * Hold this Team's authority lock for one synchronous check: every Team fence of this namespace
   * inside `run` (through any store) joins the held lock instead of acquiring it again. Each such
   * fence stays a boundary of its own: its body starts without the outer verification pass, opens
   * its own verification frame and checks the namespace identities again (a full census on any
   * change). The hold shares no observation or verdict: it opens no pass and no frame, bounds the
   * memo of an enclosing pass on both sides and ends when `run` returns or throws. `run` must be
   * synchronous. Inside a fence body or another hold of this namespace it only runs `run`.
   *
   * Inside a fence body of another store of this namespace (`bodies`) it also only runs `run`: a
   * fence of this store there finds no hold, tries the non-reentrant lock that body holds and is
   * refused after the acquisition timeout, as before. The namespace key is the exact `root` and
   * Team name strings. A differently spelled alias of the same directory (case on NTFS or APFS,
   * 8.3 names) never joins: its fence waits for the lock and is refused, which fails closed.
   */
  holdAuthority<T>(run: () => T): T {
    const key = this.namespaceKey;
    if (this.fenceDepth || holds.has(key) || bodies.has(key)) return run();
    try {
      const preflight = this.validateNamespace();
      return withTeamFileLock(
        join(this.directory, 'authority'),
        () => {
          noteTeamAuthorityLock();
          holds.set(key, { snapshot: this.validateNamespace(preflight, true) });
          verificationInterval();
          try {
            return synchronousHold(run());
          } finally {
            holds.delete(key);
            verificationInterval();
          }
        },
        { createParent: false }
      );
    } catch (error) {
      // A refusal of the hold itself, before any pass of `run`, still ends every shared verdict.
      noteVerificationFailure();
      throw error;
    }
  }

  private get namespaceKey(): string {
    return this.root + '\0' + this.teamName;
  }

  private body<T>(
    snapshot: NamespaceSnapshot,
    action: () => T,
    hold?: { snapshot: NamespaceSnapshot }
  ): T {
    const previous = this.activeNamespaceSnapshot;
    this.activeNamespaceSnapshot = snapshot;
    this.fenceDepth++;
    try {
      return withVerificationFrame(action);
    } finally {
      this.fenceDepth--;
      // Later fences of a hold compare against the latest identities this body observed.
      if (hold && this.activeNamespaceSnapshot) hold.snapshot = this.activeNamespaceSnapshot;
      this.activeNamespaceSnapshot = previous;
    }
  }

  private validateCurrentNamespace(): void {
    const snapshot = this.validateNamespace(this.activeNamespaceSnapshot, this.fenceDepth > 0);
    if (this.fenceDepth) this.activeNamespaceSnapshot = snapshot;
  }

  /** Reject changed/symlinked product paths before the portable controller can follow them. */
  private validateNamespace(previous?: NamespaceSnapshot, lockHeld = false): NamespaceSnapshot {
    // Only an observation that raced a concurrent entry change is retaken from scratch;
    // a namespace that stays unstable or is invalid is still refused.
    for (let attempt = 1; ; attempt++) {
      try {
        return this.observeNamespace(previous, lockHeld);
      } catch (error) {
        if (!(error instanceof NamespaceObservationRaced) || attempt >= NAMESPACE_OBSERVATION_ATTEMPTS)
          throw error;
      }
    }
  }

  private observeNamespace(previous: NamespaceSnapshot | undefined, lockHeld: boolean): NamespaceSnapshot {
    const timing = beginModelReadinessNamespaceTiming();
    const testPhysical = process.platform === 'win32' ? testPhysicalStart() : undefined;
    try {
      const team = join(this.root, 'teams', this.teamName);
      const tasks = join(this.root, 'tasks', this.teamName);
      // Ancestors retain their original identity; unrelated sibling entries do not
      // change this Team's recursively observed product namespace.
      const sameObservedDirectory = (stat: BigIntStats, expected: DirectoryIdentity): boolean => {
        const owned = expected.path === team || expected.path.startsWith(team + sep) ||
          expected.path === tasks || expected.path.startsWith(tasks + sep);
        return owned ? sameDirectory(stat, expected) : sameDirectoryRoot(stat, expected);
      };
      // A changed ancestor must not let a full census adopt a replacement lock root.
      const originalOwner = lockHeld && previous
        ? previous.directories.find(row => row.path === this.directory)
        : undefined;
      if (lockHeld && previous && !originalOwner) throw new TeamOwnerError('hold');
      const assertOriginalOwner = (scanned?: DirectoryIdentity): void => {
        if (!originalOwner) return;
        let stat: BigIntStats;
        try {
          stat = lstatSync(this.directory, { bigint: true });
        } catch {
          throw new TeamOwnerError('hold');
        }
        if (!sameDirectoryRoot(stat, originalOwner)) throw new TeamOwnerError('hold');
        if (scanned && !sameDirectory(stat, scanned)) throw new NamespaceObservationRaced();
      };
      assertOriginalOwner();
      if (previous && previous.reliable &&
          (previous.lockHeld === lockHeld || (!previous.lockHeld && lockHeld))) {
        const ownerPrefix = this.directory + sep;
        const isOwnerPath = (path: string) => path === this.directory || path.startsWith(ownerPrefix);
        let fullCensusRequired = false;
        // The first observation under a newly acquired lock always rescans the owner tree and then
        // checks every outside directory and missing path in full against `previous`. That closing
        // check covers an opening pass completely (a change seen there forces the census it also
        // forces), and the pinned owner root was just checked above, so none is taken.
        const lockTransition = previous.lockHeld !== lockHeld;
        let ownerCensusRequired = lockTransition;
        if (!lockTransition) for (const expected of previous.directories) {
          let stat: BigIntStats;
          try {
            stat = lstatSync(expected.path, { bigint: true });
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
              if (lockHeld && isOwnerPath(expected.path)) {
                if (expected.path === this.directory) throw new TeamOwnerError('hold');
                ownerCensusRequired = true;
                continue;
              }
              fullCensusRequired = true;
              break;
            }
            throw new TeamOwnerError('hold');
          }
          if (lockHeld && isOwnerPath(expected.path)) {
            if (expected.path === this.directory) {
              if (!sameDirectoryRoot(stat, expected)) throw new TeamOwnerError('hold');
              if (!sameDirectory(stat, expected)) ownerCensusRequired = true;
            } else {
              if (stat.isSymbolicLink()) throw new TeamOwnerError('hold');
              if (!sameDirectory(stat, expected)) ownerCensusRequired = true;
            }
          } else if (!sameObservedDirectory(stat, expected)) {
            fullCensusRequired = true;
            break;
          }
        }
        if (!fullCensusRequired && !lockTransition) {
          for (const missing of previous.missingPaths) {
            try {
              lstatSync(missing, { bigint: true });
              fullCensusRequired = true;
              break;
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
                throw new TeamOwnerError('hold');
            }
          }
        }
        if (!fullCensusRequired) {
          if (!ownerCensusRequired) {
            assertOriginalOwner();
            return { ...previous, lockHeld };
          }
          timing?.tree();
          noteTeamNamespaceScan();
          const ownerDirectories = scanDirectoryTree(this.directory, true, this.directory);
          assertOriginalOwner(ownerDirectories.find(row => row.path === this.directory));
          const outsideDirectories = previous.directories.filter(row => !isOwnerPath(row.path));
          // The scoped owner scan can itself overlap an outside namespace change.
          // Close that observation before reusing the pre-scan outside census.
          const outsideCurrent = outsideDirectories.every((row) => {
            try {
              return sameObservedDirectory(lstatSync(row.path, { bigint: true }), row);
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
              throw new TeamOwnerError('hold');
            }
          }) && previous.missingPaths.every((path) => {
            try {
              lstatSync(path, { bigint: true });
              return false;
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
              throw new TeamOwnerError('hold');
            }
          });
          if (outsideCurrent) {
            assertOriginalOwner(ownerDirectories.find(row => row.path === this.directory));
            const directories = [...outsideDirectories, ...ownerDirectories];
            return {
              directories,
              missingPaths: previous.missingPaths,
              reliable: directories.every(reliableDirectoryIdentity),
              lockHeld,
            };
          }
        }
      }

      const directories = new Map<string, DirectoryIdentity>();
      const missingPaths = new Set<string>();
      const directoryPath = (target: string, required = false): void => {
        let part = parse(target).root;
        // Constructor/join already normalize these targets. Keep every fresh
        // ancestor read without repeatedly normalizing its whole path prefix.
        let cursor = part.length;
        while (cursor <= target.length) {
          const next = target.indexOf(sep, cursor), end = next < 0 ? target.length : next;
          part = end === cursor ? join(part, '') : target.slice(0, end);
          cursor = next < 0 ? target.length + 1 : next + 1;
          // The Team and Tasks paths share their root ancestors: one census observes each once
          // (both walks run back to back before the tree scans; a repeat adds no observation).
          if (directories.has(part)) continue;
          try {
            const stat = lstatSync(part, { bigint: true });
            if (!stat.isDirectory() || stat.isSymbolicLink()) throw new TeamOwnerError('hold');
            directories.set(part, directoryIdentity(part, stat));
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
              if (required) throw new TeamOwnerError('hold');
              missingPaths.add(part);
              return;
            }
            throw error;
          }
        }
      };
      noteTeamNamespaceScan();
      directoryPath(this.directory, true);
      directoryPath(tasks);
      timing?.tree();
      for (const row of scanDirectoryTree(team, true, this.directory)) directories.set(row.path, row);
      for (const row of scanDirectoryTree(tasks, directories.has(tasks), this.directory))
        directories.set(row.path, row);
      try {
        assertOriginalOwner(directories.get(this.directory));
      } catch (error) {
        if (!(error instanceof NamespaceObservationRaced)) throw error;
        // Contenders touch the pinned owner during the whole Team and Tasks scans; when only its
        // volatile stamps moved, retake just its subtree instead of the full census.
        const ownerPrefix = this.directory + sep;
        for (const path of [...directories.keys()])
          if (path === this.directory || path.startsWith(ownerPrefix)) directories.delete(path);
        const ownerDirectories = scanDirectoryTree(this.directory, true, this.directory);
        assertOriginalOwner(ownerDirectories.find(row => row.path === this.directory));
        for (const row of ownerDirectories) directories.set(row.path, row);
      }
      const rows = [...directories.values()];
      return {
        directories: rows,
        missingPaths: [...missingPaths],
        reliable: rows.every(reliableDirectoryIdentity),
        lockHeld,
      };
    } finally { timing?.finish(); testPhysicalEnd('n', testPhysical); }
  }

  metadata(directory: string) {
    safeSegment(directory);
    const path = join(this.directory, directory);
    try {
      const stat = lstatSync(path, { bigint: true });
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new TeamOwnerError('hold');
      return {
        size: Number(stat.size),
        modifiedAtMs: Number(stat.mtimeNs / 1_000_000n),
        changedAtMs: Number(stat.ctimeNs / 1_000_000n),
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }

  read<T>(name: string, decode?: (text: string) => T): T | undefined {
    try {
      const text = readFileSync(join(this.directory, name), 'utf8');
      return decode ? decode(text) : JSON.parse(text) as T;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw new TeamOwnerError('hold');
    }
  }

  /** Fixed private artifact namespace, bounded FD reads; called only under Team's authority fence. */
  readCommandResult(reference: { sha256: string; sizeBytes: number }): unknown {
    if (
      !/^[a-f0-9]{64}$/.test(reference.sha256) ||
      !Number.isSafeInteger(reference.sizeBytes) ||
      reference.sizeBytes < 1 ||
      reference.sizeBytes > 32 * 1024 * 1024
    )
      throw new TeamOwnerError('hold');
    const target = join(this.directory, 'command-results', `${reference.sha256}.json`);
    let descriptor: number | undefined;
    try {
      this.validateCurrentNamespace();
      const before = lstatSync(target);
      if (
        !before.isFile() ||
        before.isSymbolicLink() ||
        before.nlink !== 1 ||
        before.size !== reference.sizeBytes
      )
        throw new TeamOwnerError('hold');
      descriptor = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW);
      const opened = fstatSync(descriptor);
      if (
        !opened.isFile() ||
        opened.dev !== before.dev ||
        opened.ino !== before.ino ||
        opened.size !== reference.sizeBytes
      )
        throw new TeamOwnerError('hold');
      const bytes = Buffer.alloc(reference.sizeBytes);
      let offset = 0;
      while (offset < bytes.byteLength) {
        const count = readSync(descriptor, bytes, offset, bytes.byteLength - offset, offset);
        if (!count) throw new TeamOwnerError('hold');
        offset += count;
      }
      if (readSync(descriptor, Buffer.alloc(1), 0, 1, bytes.byteLength) !== 0)
        throw new TeamOwnerError('hold');
      const after = fstatSync(descriptor);
      const pathAfter = lstatSync(target);
      if (
        bytes.byteLength !== reference.sizeBytes ||
        after.dev !== opened.dev ||
        after.ino !== opened.ino ||
        after.size !== opened.size ||
        after.mtimeMs !== opened.mtimeMs ||
        after.ctimeMs !== opened.ctimeMs ||
        pathAfter.isSymbolicLink() ||
        pathAfter.dev !== opened.dev ||
        pathAfter.ino !== opened.ino ||
        createHash('sha256').update(bytes).digest('hex') !== reference.sha256
      )
        throw new TeamOwnerError('hold');
      this.validateCurrentNamespace();
      return JSON.parse(bytes.toString('utf8')) as unknown;
    } catch {
      throw new TeamOwnerError('hold');
    } finally {
      if (descriptor !== undefined) closeSync(descriptor);
    }
  }

  write(name: string, value: unknown): void {
    try {
      writeTeamJson(join(this.directory, name), value);
    } finally {
      noteOriginalWrite(); // Even a failed atomic write may have replaced the original.
    }
  }

  list<T>(directory: string): T[] {
    try {
      return readdirSync(join(this.directory, directory))
        .filter((name) => name.endsWith('.json'))
        .map((name) => {
          const value = this.read<T>(`${directory}/${name}`);
          if (!value) throw new TeamOwnerError('hold');
          return value;
        });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  listDecoded<T>(directory: string, decode: (bytes: Uint8Array) => T): T[] {
    const target = join(this.directory, directory);
    let names: string[];
    try {
      names = readdirSync(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw new TeamOwnerError('hold');
    }
    return names.filter((name) => name.endsWith('.json')).map((name) => {
      try {
        // A disappeared enumerated file is not an absent command directory.
        // Decoder results, including false, are distinct from malformed JSON.
        return decode(readFileSync(join(target, name)));
      } catch {
        throw new TeamOwnerError('hold');
      }
    });
  }

  /** Exact bytes establish not-applied after a synchronous policy rejection. */
  productFingerprint(teamName: string): string {
    const files: Record<string, string> = {};
    const visit = (directory: string): void => {
      let entries;
      try {
        entries = readdirSync(directory, { withFileTypes: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
      }
      for (const entry of entries) {
        if (entry.name === '.host-owner') continue;
        const file = join(directory, entry.name);
        if (entry.isSymbolicLink()) throw new TeamOwnerError('hold');
        if (entry.isDirectory()) visit(file);
        else if (entry.isFile() && entry.name.endsWith('.json'))
          files[file] = createHash('sha256').update(readFileSync(file)).digest('hex');
      }
    };
    visit(join(this.root, 'teams', teamName));
    visit(join(this.root, 'tasks', teamName));
    return digest(files);
  }
}

// TEST-only fixed category; identical original fence and checks.
function verificationLockFence<T>(run: () => T): T { return testOriginalVerificationLockFence(run, 't'); }
