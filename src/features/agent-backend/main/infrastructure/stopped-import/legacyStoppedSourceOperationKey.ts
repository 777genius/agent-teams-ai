import { createHash } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

import { StoppedSourceRefusal } from '../../../core/application/StoppedSourceOperationQueue';

import type { CapturedLegacyStoppedSource } from './createLegacyStoppedTeamSource';

/** The operation namespace is physical and independent of profile/context aliases and receipt IDs. */
export function legacyStoppedSourceOperationKey(source: CapturedLegacyStoppedSource): string {
  if (!source.isCurrent()) throw new StoppedSourceRefusal('source-changed');
  const team = source.roots.find((root) => root.category === 'team')?.path;
  if (!team || resolve(team) !== team) throw new StoppedSourceRefusal('source-changed');
  const root = realpathSync(dirname(team));
  const stat = lstatSync(team);
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw new StoppedSourceRefusal('source-changed');
  const namespace = join(root, basename(team).toLowerCase());
  if (!source.isCurrent()) throw new StoppedSourceRefusal('source-changed');
  return createHash('sha256')
    .update(process.platform === 'win32' ? namespace.toLowerCase() : namespace)
    .digest('hex');
}
