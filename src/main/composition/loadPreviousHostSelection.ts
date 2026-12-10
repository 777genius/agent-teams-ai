import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve, sep } from 'node:path';

import {
  captureProfileOriginal,
  decodeDesktopBackendDescriptor,
} from '@agent-teams/legacy-agent-host/owned-process/captured-profile';
import { teamHostProfileSchema } from '@agent-teams/legacy-agent-host/team-host';

import { writeImmutableHostSnapshot } from './writeImmutableHostSnapshot';

interface Selection {
  path: string;
  sha256: string;
}
const digest = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
const hasEntry = (path: string): boolean => {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
};

/** One last-selected locator, separate from the immutable files consumed by captured owners. */
export function writeCurrentHostSelection(root: string, descriptor: Selection): void {
  const path = join(root, 'current-selection.json');
  const temporary = join(root, `.current-selection-${randomUUID()}.json`);
  try {
    const file = openSync(temporary, 'wx', 0o600);
    try {
      writeFileSync(file, JSON.stringify({ version: 1, descriptor }), 'utf8');
      // Windows requires write access when flushing the original file handle.
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
    renameSync(temporary, path);
    if (process.platform !== 'win32') {
      const directory = openSync(root, 'r');
      try {
        fsyncSync(directory);
      } finally {
        closeSync(directory);
      }
    }
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

/** The old fixed files are captured and archived before any new profile can be generated. */
export function loadPreviousHostSelection(root: string) {
  const canonicalRoot = realpathSync(root);
  const pointer = join(canonicalRoot, 'current-selection.json');
  const localPath = (path: unknown): string => {
    if (
      typeof path !== 'string' ||
      path !== resolve(path) ||
      !path.startsWith(`${canonicalRoot}${sep}`)
    )
      throw new Error('The original Host selection is unavailable');
    return path;
  };
  let selection: Selection;
  if (hasEntry(pointer)) {
    const stat = lstatSync(pointer);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16_384)
      throw new Error('The original Host selection is unavailable');
    const value: unknown = JSON.parse(readFileSync(pointer, 'utf8'));
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !('version' in value) ||
      value.version !== 1 ||
      !('descriptor' in value) ||
      !value.descriptor ||
      typeof value.descriptor !== 'object' ||
      !('path' in value.descriptor) ||
      !('sha256' in value.descriptor) ||
      typeof value.descriptor.sha256 !== 'string'
    )
      throw new Error('The original Host selection is unavailable');
    selection = { path: localPath(value.descriptor.path), sha256: value.descriptor.sha256 };
  } else {
    const path = join(canonicalRoot, 'host-descriptor.json');
    if (!hasEntry(path)) {
      if (hasEntry(join(canonicalRoot, 'host-profile.json')))
        throw new Error('The original Host selection is unavailable');
      return null;
    }
    selection = { path, sha256: digest(readFileSync(path, 'utf8')) };
  }
  const descriptorOriginal = captureProfileOriginal({ ...selection, role: 'desktop-descriptor' });
  const descriptor = decodeDesktopBackendDescriptor(descriptorOriginal.value);
  if (descriptor.owners.length !== 1) throw new Error('The original Host selection is unavailable');
  const owner = descriptor.owners[0]!;
  const path = localPath(owner.profile.env.LEGACY_AGENT_HOST_PROFILE_PATH);
  const sha256 = owner.profile.env.LEGACY_AGENT_HOST_PROFILE_SHA256;
  if (!sha256) throw new Error('The original Host selection is unavailable');
  const profileOriginal = captureProfileOriginal({ path, sha256, role: 'host-profile' });
  const profile = teamHostProfileSchema.parse(profileOriginal.value);
  if (
    profile.owner.ownerId !== owner.ownerId ||
    profile.owner.revision !== owner.revision ||
    profile.owner.storageRoot !== owner.storageRoot ||
    profile.owner.buildId !== owner.profile.expectedBuildId ||
    profile.owner.nodeSha256 !== owner.profile.nodeSha256 ||
    profile.owner.hostEntrySha256 !== owner.profile.hostEntrySha256 ||
    descriptor.defaultOwner.ownerId !== owner.ownerId ||
    descriptor.defaultOwner.revision !== owner.revision
  )
    throw new Error('The original Host selection is unavailable');
  const assertCurrent = () => {
    descriptorOriginal.assertCurrent();
    profileOriginal.assertCurrent();
  };
  assertCurrent();
  // Keep the original owner preimage: archived descriptors name the same untouched profile.
  writeImmutableHostSnapshot(canonicalRoot, 'profile', readFileSync(path, 'utf8'));
  const archived = writeImmutableHostSnapshot(
    canonicalRoot,
    'descriptor',
    readFileSync(selection.path, 'utf8')
  );
  assertCurrent();
  return {
    profile,
    profileSelection: { path, sha256 },
    descriptor,
    selection: archived,
    assertCurrent,
  };
}
