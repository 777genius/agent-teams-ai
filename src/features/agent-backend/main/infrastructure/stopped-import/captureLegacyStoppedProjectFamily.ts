import { lstatSync } from 'node:fs';
import { join } from 'node:path';

import { readImportBytes } from '@agent-teams/legacy-agent-host/stopped-team-import';
import { TeamProjectContextRegistry } from '@features/team-project-context/main';

import { captureLegacyStoppedSource } from './captureLegacyStoppedSource';
import { LegacyStoppedImportHold } from './createLegacyStoppedTeamSource';

import type { CapturedLegacyStoppedSource } from './createLegacyStoppedTeamSource';

export interface CapturedLegacyStoppedProjectFamily {
  entries: readonly {
    source: CapturedLegacyStoppedSource;
    workContextId: string;
    projectPath: string;
  }[];
  isCurrent(): boolean;
}

/** One existing registry snapshot; aliases are never accepted from an IPC caller. */
export async function captureLegacyStoppedProjectFamily(
  source: CapturedLegacyStoppedSource
): Promise<CapturedLegacyStoppedProjectFamily | undefined> {
  const team = source.roots.find((root) => root.category === 'team');
  if (!team || !source.isCurrent()) throw new LegacyStoppedImportHold('source-changed');
  const path = join(team.path, 'project-contexts.json');
  const read = () => {
    const stat = lstatSync(path);
    const bytes = readImportBytes(path, 256 * 1024);
    return {
      identity: JSON.stringify([stat.dev, stat.ino, stat.birthtimeMs, stat.mtimeMs, stat.ctimeMs]),
      bytes,
    };
  };
  let original: ReturnType<typeof read>;
  try {
    original = read();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  const index: unknown = JSON.parse(original.bytes.toString('utf8'));
  if (
    !index ||
    typeof index !== 'object' ||
    Array.isArray(index) ||
    ('softDeleting' in index && index.softDeleting === true)
  )
    throw new LegacyStoppedImportHold('source-unreadable');
  const registry = TeamProjectContextRegistry.fromCurrentApp();
  const rows = await registry.list(source.teamName);
  if (rows.some((row) => row.state !== 'ready')) throw new LegacyStoppedImportHold('owner-active');
  const owners = await registry.resolveOwnedExecutionAliases(
    rows.map((row) => row.executionTeamName)
  );
  if (
    rows.some((row) => {
      const owner = owners.get(row.executionTeamName);
      return (
        !owner ||
        'error' in owner ||
        owner.alias?.logicalTeamName !== source.teamName ||
        owner.alias.context.id !== row.id ||
        owner.alias.context.projectPath !== row.projectPath
      );
    })
  )
    throw new LegacyStoppedImportHold('source-unreadable');
  const entries = rows.map((row) => ({
    source: captureLegacyStoppedSource(row.executionTeamName, source.contextId, source.isCurrent),
    workContextId: row.id,
    projectPath: row.projectPath,
  }));
  const isCurrent = () => {
    try {
      const current = read();
      return (
        source.isCurrent() &&
        current.identity === original.identity &&
        current.bytes.equals(original.bytes) &&
        entries.every(
          (entry) => entry.source.isCurrent() && entry.source.sourceOwnerId === source.sourceOwnerId
        )
      );
    } catch {
      return false;
    }
  };
  if (!isCurrent()) throw new LegacyStoppedImportHold('source-changed');
  return { entries, isCurrent };
}
