import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { atomicWriteAsync } from '@main/utils/atomicWrite';
import {
  GITHUB_HISTORY_MAX_BYTES,
  GITHUB_HISTORY_MAX_POLICY_KEY_LENGTH,
  parseGitHubHistoryCheckpoint,
} from '@pr-monitor/github';

import type {
  BoardHistoryScope,
  ProjectMonitorDependencies,
} from '../../core/application/projectMonitor';

const MAX_POLICIES = 8;
const historyKey = (value: string) => createHash('sha256').update(value).digest('hex');
const retired = () => new Error('Historical evidence scope retired.');

interface Candidate {
  readonly scope: BoardHistoryScope;
  readonly content: string;
  readonly epoch: object;
  readonly revision: object;
}

type BoardHistoryFactory = NonNullable<ProjectMonitorDependencies['createHistory']> & {
  forgetAll(): Promise<void>;
};

/** Only the feature's existing grant may restore or commit bounded historical evidence. */
export function createBoardHistoryFactory(
  directory: string,
  now: () => number = Date.now
): BoardHistoryFactory {
  // One queue orders removal before a successor's read/write, including an unread old file.
  let operations: Promise<unknown> = Promise.resolve();
  const owners = new Map<string, object>();
  const serial = <T>(operation: () => Promise<T>): Promise<T> => {
    const pending = operations.then(operation, operation);
    operations = pending.catch(() => undefined);
    return pending;
  };

  const createHistory: NonNullable<ProjectMonitorDependencies['createHistory']> = (
    request,
    account,
    repositoryId,
    lease
  ) => {
    if (!account.accountId) throw new Error('A durable account identity is required.');
    const key = historyKey(
      JSON.stringify([
        request.contextId,
        request.projectId,
        'github.com',
        account.kind,
        account.accountId,
        repositoryId,
      ])
    );
    const scopeDirectory = join(directory, key);
    const owner = {};
    owners.set(key, owner);
    let epoch: object = {};
    let pending = new WeakMap<AbortSignal, Candidate>();
    const latest = new Map<string, object>();
    const timestamp = () => new Date(now()).toISOString();
    const current = (signal: AbortSignal | undefined, expectedEpoch: object) =>
      Boolean(
        signal &&
        !signal.aborted &&
        !lease.signal.aborted &&
        lease.current() &&
        owners.get(key) === owner &&
        expectedEpoch === epoch
      );
    const check = (signal: AbortSignal | undefined, expectedEpoch: object) => {
      if (!current(signal, expectedEpoch)) throw retired();
    };
    const fileFor = (scope: BoardHistoryScope) => {
      if (
        scope.repositoryId !== repositoryId ||
        typeof scope.policyKey !== 'string' ||
        scope.policyKey.length < 1 ||
        scope.policyKey.length > GITHUB_HISTORY_MAX_POLICY_KEY_LENGTH ||
        Array.from(scope.policyKey).some(
          (character) => character.charCodeAt(0) <= 31 || character.charCodeAt(0) === 127
        )
      )
        throw new Error('Invalid historical evidence scope.');
      return join(scopeDirectory, `${historyKey(scope.policyKey)}.json`);
    };
    const invalidate = () => {
      epoch = {};
      pending = new WeakMap();
      latest.clear();
    };

    return {
      reader: {
        load(scope, signal) {
          const loadingEpoch = epoch;
          return serial(async () => {
            check(signal, loadingEpoch);
            const file = await open(
              fileFor(scope),
              constants.O_RDONLY |
                (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK)
            ).catch((error: unknown) => {
              check(signal, loadingEpoch);
              if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
              throw new Error('Historical evidence could not be read.');
            });
            if (!file) {
              check(signal, loadingEpoch);
              return null;
            }
            let value: unknown = null;
            let complete = false;
            try {
              check(signal, loadingEpoch);
              const info = await file.stat();
              check(signal, loadingEpoch);
              if (info.isFile() && info.size <= GITHUB_HISTORY_MAX_BYTES) {
                const bytes = Buffer.alloc(Math.min(info.size + 1, GITHUB_HISTORY_MAX_BYTES + 1));
                let offset = 0;
                while (offset < bytes.length) {
                  const result = await file.read(bytes, offset, bytes.length - offset, offset);
                  check(signal, loadingEpoch);
                  if (!result.bytesRead) break;
                  offset += result.bytesRead;
                }
                if (offset === info.size && offset <= GITHUB_HISTORY_MAX_BYTES) {
                  value = JSON.parse(bytes.subarray(0, offset).toString('utf8'));
                  complete = true;
                }
              }
            } catch {
              check(signal, loadingEpoch);
            } finally {
              await file.close().catch(() => {
                complete = false;
              });
            }
            check(signal, loadingEpoch);
            const restored = complete
              ? parseGitHubHistoryCheckpoint(value, scope, timestamp())
              : null;
            if (!restored) throw new Error('Stored historical evidence is unavailable.');
            return restored;
          });
        },
        async stage(scope, checkpoint, signal) {
          if (!signal) throw retired();
          check(signal, epoch);
          fileFor(scope);
          const canonical = parseGitHubHistoryCheckpoint(checkpoint, scope, timestamp());
          if (!canonical) throw new Error('Invalid historical evidence.');
          const content = JSON.stringify(canonical);
          if (Buffer.byteLength(content, 'utf8') > GITHUB_HISTORY_MAX_BYTES)
            throw new Error('Historical evidence is too large.');
          const revision = {};
          latest.delete(scope.policyKey);
          latest.set(scope.policyKey, revision);
          if (latest.size > MAX_POLICIES) latest.delete(latest.keys().next().value!);
          // Only the same native read's final authority fence may commit this candidate.
          pending.set(signal, { scope: { ...scope }, content, epoch, revision });
        },
      },
      async commit(access) {
        const candidate = pending.get(access.signal);
        pending.delete(access.signal);
        if (!candidate) return true;
        const admitted = () =>
          current(access.signal, candidate.epoch) &&
          access.current() &&
          latest.get(candidate.scope.policyKey) === candidate.revision;
        if (!admitted()) return true;
        const assertAdmitted = () => {
          if (!admitted()) throw retired();
        };
        try {
          await serial(async () => {
            assertAdmitted();
            const path = fileFor(candidate.scope);
            await atomicWriteAsync(path, candidate.content, {
              mode: 0o600,
              directoryMode: 0o700,
              signal: AbortSignal.any([lease.signal, access.signal]),
              beforeCommit: async () => assertAdmitted(),
            });
            await prunePolicies(scopeDirectory, path, assertAdmitted);
          });
          return true;
        } catch {
          return false;
        }
      },
      invalidate,
      forget() {
        invalidate();
        // A late old-lease removal cannot delete a newly registered successor's history.
        if (owners.get(key) !== owner) return Promise.resolve();
        owners.delete(key);
        return serial(() => rm(scopeDirectory, { recursive: true, force: true }));
      },
    };
  };

  return Object.assign(createHistory, {
    forgetAll() {
      // Sign-out also removes prior-process history before any new grant exists.
      // Retire owners synchronously; successor I/O queues after this removal.
      owners.clear();
      return serial(() => rm(directory, { recursive: true, force: true }));
    },
  });
}

async function prunePolicies(directory: string, currentFile: string, current: () => void) {
  current();
  const entries = (await readdir(directory, { withFileTypes: true })).filter(
    (entry) => entry.isFile() && /^[a-f0-9]{64}\.json$/.test(entry.name)
  );
  current();
  const older = await Promise.all(
    entries
      .map((entry) => join(directory, entry.name))
      .filter((path) => path !== currentFile)
      .map(async (path) => {
        const modified = (await stat(path)).mtimeMs;
        current();
        return { path, modified };
      })
  );
  for (const entry of older
    .sort((left, right) => right.modified - left.modified)
    .slice(MAX_POLICIES - 1)) {
    current();
    await rm(entry.path, { force: true });
  }
  current();
}
