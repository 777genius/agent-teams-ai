import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { TeamMetaStore } from '@main/services/team/TeamMetaStore';

export interface GatewayMemberSavedModel {
  saved: boolean;
  model?: string;
}

function memberModelFromRoster(raw: string, memberName: string): { found: boolean; model?: string } {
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
  const entry = (roster.members as {
    name: string;
    removedAt?: number | null;
    model?: unknown;
  }[]).find((item) => item.name.trim().toLowerCase() === memberName.trim().toLowerCase());
  if (!entry || entry.removedAt != null) return { found: false };
  return {
    found: true,
    ...(typeof entry.model === 'string' && entry.model.trim()
      ? { model: entry.model.trim() }
      : {}),
  };
}

/** Exact persisted model identity used to commit or roll back an uncommitted managed choice. */
export async function getGatewayMemberSavedModel(
  teamsBasePath: string,
  teamName: string,
  memberName: string
): Promise<GatewayMemberSavedModel> {
  if (!teamName || teamName === '.' || teamName === '..' || /[\\/\0]/.test(teamName))
    throw new Error('Invalid gateway team name.');
  let savedWithoutModel = false;
  if (memberName.trim().toLowerCase() === 'team-lead') {
    const metaStore = new TeamMetaStore();
    if (await metaStore.metadataFileExists(teamName, teamsBasePath)) {
      const metadata = await metaStore.getMeta(teamName, teamsBasePath, {
        requireCompleteFields: true,
      });
      if (!metadata) throw new Error('Cannot recover gateway drafts from invalid team metadata.');
      if (metadata.deletedAt) return { saved: false };
      const model = metadata.model?.trim();
      if (model) return { saved: true, model };
      // A materialized roster may retain the exact lead model when older metadata does not.
      savedWithoutModel = true;
    }
  } else {
    const saved = await isGatewayMemberSaved(teamsBasePath, teamName, memberName);
    if (!saved) return { saved: false };
  }
  for (const filename of ['members.meta.json', 'config.json']) {
    let raw: string;
    try {
      raw = await readFile(join(teamsBasePath, teamName, filename), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    const result = memberModelFromRoster(raw, memberName);
    if (!result.found) continue;
    if (result.model) return { saved: true, model: result.model };
    savedWithoutModel = true;
  }
  if (savedWithoutModel)
    throw new Error('Cannot recover managed gateway binding without the persisted member model.');
  return { saved: false };
}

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
