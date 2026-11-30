import { createHash } from 'node:crypto';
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

export class TeamOwnerStore implements TeamStore {
  readonly directory: string;
  private readonly teamName: string;
  private fenceDepth = 0;

  constructor(
    readonly root: string,
    teamName: string,
    options: { createNamespace?: boolean } = {}
  ) {
    if (!isAbsolute(root) || resolve(root) !== root) throw new TeamOwnerError('invalid');
    // Trusted composition chooses the namespace. Never follow a symlink into ambient data.
    this.directory = join(root, 'teams', safeSegment(teamName), '.host-owner');
    this.teamName = teamName;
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
  }

  fenced<T>(action: () => T): T {
    // Nested same-store calls keep the full fresh namespace observation.
    if (this.fenceDepth) {
      this.validateNamespace();
      return action();
    }
    // The lock is inside .host-owner: validate that exact ancestor chain before
    // acquiring it, then validate the complete team/tasks namespace under lock.
    this.validateLockNamespace();
    return withTeamFileFence(
      join(this.directory, 'authority'),
      () => {
        this.validateNamespace();
        this.fenceDepth++;
        try {
          return action();
        } finally {
          this.fenceDepth--;
        }
      },
      { createParent: false }
    );
  }

  /** Check every ancestor without repeatedly normalizing its whole path prefix. */
  private validateDirectoryPath(target: string, required = false): void {
    let part = parse(target).root;
    let cursor = part.length;
    while (cursor <= target.length) {
      const next = target.indexOf(sep, cursor), end = next < 0 ? target.length : next;
      part = end === cursor ? join(part, '') : target.slice(0, end);
      cursor = next < 0 ? target.length + 1 : next + 1;
      try {
        const stat = lstatSync(part);
        if (!stat.isDirectory() || stat.isSymbolicLink()) throw new TeamOwnerError('hold');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          if (required) throw new TeamOwnerError('hold');
          return;
        }
        throw error;
      }
    }
  }

  /** Validate the lock's parent chain before the controller can touch it. */
  private validateLockNamespace(): void {
    const timing = beginModelReadinessNamespaceTiming();
    try {
      this.validateDirectoryPath(this.directory, true);
    } finally {
      timing?.finish();
    }
  }

  /** Reject changed/symlinked product paths before the portable controller can follow them. */
  private validateNamespace(): void {
    const tree = (target: string): void => {
      let entries;
      try {
        entries = readdirSync(target, { withFileTypes: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory()))
          throw new TeamOwnerError('hold');
        if (entry.isDirectory()) tree(join(target, entry.name));
      }
    };
    const team = join(this.root, 'teams', this.teamName);
    const tasks = join(this.root, 'tasks', this.teamName);
    const timing = beginModelReadinessNamespaceTiming();
    try {
      this.validateDirectoryPath(this.directory, true);
      this.validateDirectoryPath(tasks);
      timing?.tree();
      tree(team);
      tree(tasks);
    } finally { timing?.finish(); }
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
      this.validateNamespace();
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
      this.validateNamespace();
      return JSON.parse(bytes.toString('utf8')) as unknown;
    } catch {
      throw new TeamOwnerError('hold');
    } finally {
      if (descriptor !== undefined) closeSync(descriptor);
    }
  }

  write(name: string, value: unknown): void {
    writeTeamJson(join(this.directory, name), value);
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
