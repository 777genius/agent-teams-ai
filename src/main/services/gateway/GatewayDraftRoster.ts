import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  buildEffectiveTeamMemberSpec,
  getExplicitLaunchModelSelection,
  normalizeTeamMemberProviderId,
} from '@main/services/team/provisioning/TeamProvisioningMemberSpecs';
import { TeamMembersMetaStore } from '@main/services/team/TeamMembersMetaStore';
import { TeamMetaStore } from '@main/services/team/TeamMetaStore';

export interface GatewayMemberSavedModel {
  saved: boolean;
  model?: string;
  providerId?: string;
}

export interface GatewayMemberSavedModelOptions {
  /** Require exact model evidence when replacing or recovering an existing managed route. */
  requireModel?: boolean;
}

function memberModelFromRoster(
  raw: string,
  memberName: string
): { found: boolean; model?: string; providerId?: string } {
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
  const entry = (
    roster.members as {
      name: string;
      removedAt?: number | null;
      model?: unknown;
      providerId?: unknown;
    }[]
  ).find((item) => item.name.trim().toLowerCase() === memberName.trim().toLowerCase());
  if (!entry || entry.removedAt != null) return { found: false };
  return {
    found: true,
    ...(typeof entry.model === 'string' && entry.model.trim() ? { model: entry.model.trim() } : {}),
    ...(typeof entry.providerId === 'string' && entry.providerId.trim()
      ? { providerId: entry.providerId.trim() }
      : {}),
  };
}

/** Exact persisted model identity used to commit or roll back an uncommitted managed choice. */
export async function getGatewayMemberSavedModel(
  teamsBasePath: string,
  teamName: string,
  memberName: string,
  options: GatewayMemberSavedModelOptions = {}
): Promise<GatewayMemberSavedModel> {
  if (!teamName || teamName === '.' || teamName === '..' || /[\\/\0]/.test(teamName))
    throw new Error('Invalid gateway team name.');
  const saved = await isGatewayMemberSaved(teamsBasePath, teamName, memberName);
  if (!saved) return { saved: false };

  const metaStore = new TeamMetaStore();
  const metadataExists = await metaStore.metadataFileExists(teamName, teamsBasePath);
  const metadata = metadataExists
    ? await metaStore.getMeta(teamName, teamsBasePath, { requireCompleteFields: true })
    : null;
  if (metadataExists && !metadata)
    throw new Error('Cannot recover gateway drafts from invalid team metadata.');

  let savedWithoutModel = false;
  let savedProviderId: string | undefined;
  if (memberName.trim().toLowerCase() === 'team-lead' && metadata) {
    const model = getExplicitLaunchModelSelection(metadata.model);
    const provider = metadata.providerId ? { providerId: metadata.providerId } : {};
    if (model) return { saved: true, model, ...provider };
    // A validated saved definition owns an intentional Default selection too.
    // Runtime config can still describe the previous launch and cannot override it.
    if (options.requireModel !== false)
      throw new Error('Cannot recover managed gateway binding without the persisted member model.');
    return { saved: true, ...provider };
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

    if (metadata) {
      const effective = buildEffectiveTeamMemberSpec(
        {
          name: memberName,
          providerId: normalizeTeamMemberProviderId(result.providerId),
          model: result.model,
        },
        {
          providerId: metadata.providerId,
          model: metadata.model,
          syncModelsWithLead: metadata.syncModelsWithLead,
        }
      );
      savedProviderId = effective.providerId;
      if (effective.model)
        return { saved: true, model: effective.model, providerId: effective.providerId };
    } else {
      const explicit = getExplicitLaunchModelSelection(result.model);
      savedProviderId = result.providerId;
      if (explicit)
        return {
          saved: true,
          model: explicit,
          ...(result.providerId ? { providerId: result.providerId } : {}),
        };
    }
    savedWithoutModel = true;
    // A canonical member record without an override means "inherit/default".
    // Do not resurrect a stale model from the materialized runtime config.
    if (filename === 'members.meta.json') break;
  }

  if (savedWithoutModel) {
    if (options.requireModel !== false)
      throw new Error('Cannot recover managed gateway binding without the persisted member model.');
    // An absent member model is valid for a first-time choice or an inherited provider default.
    return { saved: true, ...(savedProviderId ? { providerId: savedProviderId } : {}) };
  }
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
/** A config-only participant is committed as managed only when its exact route was saved. */
export async function isGatewayManagedModelSaved(
  teamsBasePath: string,
  teamName: string,
  memberName: string,
  modelRoute: string
): Promise<boolean> {
  if (!teamName || teamName === '.' || teamName === '..' || /[\\/\0]/.test(teamName))
    throw new Error('Invalid gateway team name.');
  if (!modelRoute || !(await isGatewayMemberSaved(teamsBasePath, teamName, memberName)))
    return false;
  const metaStore = new TeamMetaStore();
  if (!(await metaStore.metadataFileExists(teamName, teamsBasePath))) return false;
  const metadata = await metaStore.getMeta(teamName, teamsBasePath, {
    requireCompleteFields: true,
  });
  if (!metadata) throw new Error('Cannot recover gateway drafts from invalid team metadata.');
  if (metadata.deletedAt) return false;
  const memberKey = memberName.trim().toLowerCase();
  if (memberKey === 'team-lead')
    return metadata.providerId === 'opencode' && metadata.model === modelRoute;

  const members = await new TeamMembersMetaStore().getMeta(
    teamName,
    { requireCompleteMembers: true },
    teamsBasePath
  );
  if (!members) throw new Error('Cannot recover gateway drafts from unavailable member metadata.');
  const member = members.members.find((entry) => entry.name.toLowerCase() === memberKey);
  return Boolean(
    member &&
    member.removedAt == null &&
    (member.providerId ?? metadata.providerId) === 'opencode' &&
    member.model === modelRoute
  );
}
