import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { TeamMetaStore } from '@main/services/team/TeamMetaStore';

/** Destructive draft recovery must distinguish a missing roster from an unreadable one. */
export async function isGatewayMemberSaved(
  teamsBasePath: string,
  teamName: string,
  memberName: string
): Promise<boolean> {
  if (!teamName || teamName === '.' || teamName === '..' || /[\\/\0]/.test(teamName))
    throw new Error('Invalid gateway team name.');
  const memberKey = memberName.trim().toLowerCase();
  let saved = false;
  let removedByMetadata = false;
  let membersMetadataExists = false;
  let runtimeRosterExists = false;
  for (const filename of ['members.meta.json', 'config.json']) {
    let raw: string;
    try {
      raw = await readFile(join(teamsBasePath, teamName, filename), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    const roster = JSON.parse(raw) as { members?: unknown };
    if (
      !roster ||
      !Array.isArray(roster.members) ||
      roster.members.some(
        (entry: unknown) =>
          !entry ||
          typeof entry !== 'object' ||
          typeof (entry as { name?: unknown }).name !== 'string' ||
          !(entry as { name: string }).name.trim() ||
          ((entry as { removedAt?: unknown }).removedAt != null &&
            (typeof (entry as { removedAt: unknown }).removedAt !== 'number' ||
              !Number.isFinite((entry as { removedAt: number }).removedAt)))
      )
    )
      throw new Error('Cannot recover gateway drafts from an invalid saved roster.');
    if (filename === 'members.meta.json') membersMetadataExists = true;
    else runtimeRosterExists = true;
    for (const entry of roster.members as { name: string; removedAt?: number | null }[]) {
      if (entry.name.trim().toLowerCase() !== memberKey) continue;
      // Match the canonical roster merge: metadata tombstones suppress stale CLI rows.
      if (filename === 'members.meta.json' && entry.removedAt != null) removedByMetadata = true;
      if (entry.removedAt == null) saved = true;
    }
  }
  if (
    saved ||
    removedByMetadata ||
    memberKey !== 'team-lead' ||
    !membersMetadataExists ||
    runtimeRosterExists
  )
    return saved && !removedByMetadata;

  // Before materialization the ordinary draft owner saves the lead only in team
  // metadata. Validate that definition through its existing strict reader; an
  // unreadable definition must keep recovery pending, not imply abandonment.
  const metaStore = new TeamMetaStore();
  if (!(await metaStore.metadataFileExists(teamName, teamsBasePath))) return false;
  const metadata = await metaStore.getMeta(teamName, teamsBasePath, {
    requireCompleteFields: true,
  });
  if (!metadata) throw new Error('Cannot recover gateway drafts from invalid team metadata.');
  return !metadata.deletedAt;
}
/** A config-only lead is committed as managed only when its exact route was saved. */
export async function isGatewayManagedModelSaved(
  teamsBasePath: string,
  teamName: string,
  memberName: string,
  modelRoute: string
): Promise<boolean> {
  if (!teamName || teamName === '.' || teamName === '..' || /[\\/\0]/.test(teamName))
    throw new Error('Invalid gateway team name.');
  if (memberName.trim().toLowerCase() !== 'team-lead' || !modelRoute) return false;
  const metaStore = new TeamMetaStore();
  if (!(await metaStore.metadataFileExists(teamName, teamsBasePath))) return false;
  const metadata = await metaStore.getMeta(teamName, teamsBasePath, {
    requireCompleteFields: true,
  });
  if (!metadata) throw new Error('Cannot recover gateway drafts from invalid team metadata.');
  return (
    !metadata.deletedAt &&
    metadata.providerId === 'opencode' &&
    metadata.model === modelRoute
  );
}

