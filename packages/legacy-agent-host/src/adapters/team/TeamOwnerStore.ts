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
import { TeamOwnerError } from '../../team/contracts.js';
import { digest, safeSegment } from '../../team/identity.js';

import type { TeamStore } from '../../team/ports.js';
import { withTeamFileFence, writeTeamJson } from './ControllerAdapter.js';
import {
  noteOriginalWrite,
  passObservation,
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

function reliableDirectoryIdentity(row: DirectoryIdentity): boolean {
  return row.dev !== 0n && row.ino !== 0n && row.mtimeNs !== 0n &&
    row.ctimeNs !== 0n && row.birthtimeNs !== 0n;
}

/** Full recursive scan used at preflight and whenever any outside namespace changes. */
function scanDirectoryTree(target: string, required: boolean): DirectoryIdentity[] {
  const directories: DirectoryIdentity[] = [];
  const visit = (directory: string, mustExist: boolean): void => {
    let before: BigIntStats;
    try {
      before = lstatSync(directory, { bigint: true });
      if (!before.isDirectory() || before.isSymbolicLink()) throw new TeamOwnerError('hold');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !mustExist) return;
      throw error;
    }
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !mustExist) return;
      throw error;
    }
    const identity = directoryIdentity(directory, before);
    for (const entry of entries) {
      if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory()))
        throw new TeamOwnerError('hold');
      if (entry.isDirectory()) visit(join(directory, entry.name), true);
    }
    let after: BigIntStats;
    try {
      after = lstatSync(directory, { bigint: true });
    } catch {
      throw new TeamOwnerError('hold');
    }
    if (!sameDirectory(after, identity)) throw new TeamOwnerError('hold');
    directories.push(identity);
  };
  visit(target, required);
  return directories;
}

const namespaceWalks = {};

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
    // Full preflight remains before lock publication. Lock-owned changes rescan
    // only the owner directory; other Team/Tasks changes trigger a full census.
    // Outside ancestors keep fresh identity checks without treating sibling churn as an owned-tree change.
    const preflight = this.validateNamespace();
    return withTeamFileFence(
      join(this.directory, 'authority'),
      () => {
        const snapshot = this.validateNamespace(preflight, true);
        const previous = this.activeNamespaceSnapshot;
        this.activeNamespaceSnapshot = snapshot;
        this.fenceDepth++;
        try {
          return withVerificationFrame(action);
        } finally {
          this.fenceDepth--;
          this.activeNamespaceSnapshot = previous;
        }
      },
      { createParent: false }
    );
  }

  private validateCurrentNamespace(): void {
    const snapshot = this.validateNamespace(this.activeNamespaceSnapshot, this.fenceDepth > 0);
    if (this.fenceDepth) this.activeNamespaceSnapshot = snapshot;
  }

  /** Reject changed/symlinked product paths before the portable controller can follow them. */
  private validateNamespace(previous?: NamespaceSnapshot, lockHeld = false): NamespaceSnapshot {
    const timing = beginModelReadinessNamespaceTiming();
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
        if (!sameDirectoryRoot(stat, originalOwner) || (scanned && !sameDirectory(stat, scanned)))
          throw new TeamOwnerError('hold');
      };
      assertOriginalOwner();
      if (previous && previous.reliable &&
          (previous.lockHeld === lockHeld || (!previous.lockHeld && lockHeld))) {
        const ownerPrefix = this.directory + sep;
        const isOwnerPath = (path: string) => path === this.directory || path.startsWith(ownerPrefix);
        let fullCensusRequired = false;
        let ownerCensusRequired = previous.lockHeld !== lockHeld;
        for (const expected of previous.directories) {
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
        if (!fullCensusRequired) {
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
          const ownerDirectories = scanDirectoryTree(this.directory, true);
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
      directoryPath(this.directory, true);
      directoryPath(tasks);
      timing?.tree();
      for (const row of scanDirectoryTree(team, true)) directories.set(row.path, row);
      for (const row of scanDirectoryTree(tasks, directories.has(tasks))) directories.set(row.path, row);
      assertOriginalOwner(directories.get(this.directory));
      const rows = [...directories.values()];
      return {
        directories: rows,
        missingPaths: [...missingPaths],
        reliable: rows.every(reliableDirectoryIdentity),
        lockHeld,
      };
    } finally { timing?.finish(); }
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
