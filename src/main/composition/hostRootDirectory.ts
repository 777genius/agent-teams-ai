import { realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';

import { decodeDesktopBackendDescriptor } from '@agent-teams/legacy-agent-host/owned-process/captured-profile';
import { teamHostProfileSchema } from '@agent-teams/legacy-agent-host/team-host';

import type { loadPreviousHostSelection } from './loadPreviousHostSelection';

/**
 * The Host's store-root lease checks the JavaScript `realpathSync` on acquisition and the native
 * resolver on every later pass; on POSIX the native result is a fixed point of both.
 */
function canonicalPath(path: string): string {
  return process.platform === 'win32' ? realpathSync(path) : realpathSync.native(path);
}

/** Resolves the deepest existing ancestor; directories created below it later are real ones. */
function canonicalPathOfExistingPrefix(path: string): string {
  try {
    return canonicalPath(path);
  } catch (error) {
    const parent = dirname(path);
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || parent === path) throw error;
    return join(canonicalPathOfExistingPrefix(parent), basename(path));
  }
}

/**
 * The only place that names the agent backend's private root under Electron userData. The Host and
 * its private stores (for example Codex auth intents) accept their directories only by their real
 * path, while userData is often a symlink (moved to another volume) or sits under macOS `/var` ->
 * `/private/var`. Every such path is derived from the resolved userData, so one directory keeps one
 * identity.
 */
export function agentBackendDirectory(userDataPath: string): string {
  return join(canonicalPathOfExistingPrefix(resolve(userDataPath)), 'agent-backend');
}

/** The Host's private root: profile, store, temp and generated runtime directories. */
export function hostRootDirectory(userDataPath: string): string {
  return join(agentBackendDirectory(userDataPath), 'host');
}

type PreviousHostSelection = NonNullable<ReturnType<typeof loadPreviousHostSelection>>;

/**
 * A selection written before userData was resolved names this same root through its alias. The Host
 * refused that store root, so it never ran from it; the aliased paths are rewritten to the canonical
 * root instead of being reported as a changed namespace. The caller must publish fresh snapshots:
 * the original files still carry the aliased bytes.
 */
export function rebaseAliasedHostSelection(
  previous: PreviousHostSelection | null,
  root: string
): (PreviousHostSelection & { readonly aliasRebased?: true }) | null {
  if (!previous) return previous;
  const storageRoot = previous.profile.owner.storageRoot;
  const alias = dirname(storageRoot);
  if (!isAbsolute(storageRoot) || basename(storageRoot) !== 'store' || alias === root)
    return previous;
  try {
    if (canonicalPath(alias) !== root) return previous;
  } catch {
    return previous;
  }
  const rebase = <T>(value: T): unknown =>
    JSON.parse(JSON.stringify(value), (_key, entry: unknown) =>
      typeof entry === 'string' && (entry === alias || entry.startsWith(`${alias}${sep}`))
        ? `${root}${entry.slice(alias.length)}`
        : entry
    );
  return {
    ...previous,
    profile: teamHostProfileSchema.parse(rebase(previous.profile)),
    descriptor: decodeDesktopBackendDescriptor(rebase(previous.descriptor)),
    aliasRebased: true,
  };
}
