import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { TeamOwnerError } from '../team/contracts.js';
import { digest, effectId } from '../team/identity.js';
import { hostedTeamDefinitionSchema } from '../team-registry/definition.js';
import { teamRegistryRecordSchema } from '../team-registry/contracts.js';
import { importedReferenceTeam, qualifyImportReferences } from './references.js';
import { isStoppedAttachment, safeImportPath, snapshotJson } from './snapshot.js';
import type { StoppedTeamSnapshot, StoppedTeamImportRequest } from './contracts.js';
import type { HostedTeamDefinition } from '../team-registry/definition.js';
import type { TeamRegistryRecord } from '../team-registry/contracts.js';
import type { StoppedImportOptions } from './FileStoppedTeamImport.js';

const hold = (): never => { throw new TeamOwnerError('hold'); };
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export interface ProductFile {
  path: string;
  base64: string;
  sha256: string;
}
export interface ImportIntent {
  schemaVersion: 1 | 2 | 3;
  ownerId: string;
  profileId: string;
  principalId: string;
  commandId: string;
  fingerprint: string;
  request: StoppedTeamImportRequest;
  snapshot: StoppedTeamSnapshot;
  definition: HostedTeamDefinition;
  record: TeamRegistryRecord;
  files: ProductFile[];
  phase: 'prepared' | 'installed' | 'published';
  children?: ImportIntent[];
  familyCommandId?: string;
}
/** The published record names its legacy original, so Desktop can show the two as one Team. */
export function importedRecord(
  intent: Pick<ImportIntent, 'record'> & { snapshot: Pick<StoppedTeamSnapshot, 'header'> }
): TeamRegistryRecord {
  const { sourceOwnerId, sourceTeamName } = intent.snapshot.header;
  return { ...intent.record, importedFrom: { sourceOwnerId, teamName: sourceTeamName } };
}
/** Pure construction of the existing immutable publication; no new writer or authority. */
export function prepareStoppedImport(
  options: Pick<StoppedImportOptions, 'ownerId' | 'profileId' | 'principalId' | 'root'>,
  commandId: string,
  request: StoppedTeamImportRequest,
  snapshot: StoppedTeamSnapshot
): ImportIntent {
  if (
    !commandId ||
    commandId.length > 256 ||
    commandId.includes('\0') ||
    request.snapshotDigest !== snapshot.digest ||
    request.sourceId !== snapshot.header.sourceId
  )
    throw new TeamOwnerError('invalid');
  const identity = [
    options.ownerId,
    options.profileId,
    options.principalId,
    commandId,
    snapshot.digest,
  ];
  const teamId = effectId('stopped-import-team', ...identity),
    handleId = effectId('stopped-import-handle', ...identity);
  const scope = {
    projectId: request.contextId,
    workspaceId: request.contextId,
    teamId,
    runId: effectId('stopped-import-idle', ...identity),
    memberId: 'user',
    generation: '1',
  };
  const definition = hostedTeamDefinitionSchema.parse({
    scope,
    binding: {
      backendId: options.ownerId,
      teamId,
      teamName: request.teamName,
    },
    savedSettings: qualifyImportReferences(
      snapshot.header.savedSettings,
      snapshot,
      request.teamName
    ),
    members: qualifyImportReferences(snapshot.header.members, snapshot, request.teamName),
    grants: [
      {
        principalId: options.principalId,
        memberName: 'user',
        permissions: ['read', 'task.write', 'message.write', 'process.write', 'admin'],
      },
    ],
  });
  const { displayName, description, color, projectContextMode } = snapshot.header.savedSettings;
  const record = teamRegistryRecordSchema.parse({
    contextId: request.contextId,
    teamId,
    teamName: request.teamName,
    ...(projectContextMode === undefined ? {} : { projectContextMode }),
    ...(displayName === undefined ? {} : { displayName }),
    ...(description === undefined ? {} : { description }),
    ...(color === undefined ? {} : { color }),
    members: definition.members.map((member) => ({
      memberId: member.memberId,
      label: member.name,
    })),
    binding: { schemaVersion: 1, handleId, scope },
  });
  const team = `teams/${request.teamName}`,
    metadata = `${team}/.host-owner/import`;
  if (
    Buffer.byteLength(
      JSON.stringify({ references: snapshot.references, gaps: snapshot.header.gaps })
    ) >
    256 * 1024
  )
    hold();
  const files: ProductFile[] = [];
  const add = (path: string, bytes: Uint8Array) =>
    files.push({
      path: safeImportPath(path),
      base64: Buffer.from(bytes).toString('base64'),
      sha256: sha(bytes),
    });
  const blobPaths = new Map(
    snapshot.blobs.map((blob) => [
      blob.originalPath,
      `${metadata}/blobs/${blob.category}/${blob.path}`,
    ])
  );
  const rewriteBlobs = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(rewriteBlobs);
    if (!value || typeof value !== 'object') return value;
    const row = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(row).map(([key, item]) => [
        key,
        key === 'filePath' &&
        typeof item === 'string' &&
        typeof row.filename === 'string' &&
        typeof row.mimeType === 'string'
          ? join(options.root, blobPaths.get(item) ?? hold())
          : rewriteBlobs(item),
      ])
    );
  };
  for (const file of snapshot.files) {
    if (file.disposition === 'excluded') continue;
    const bytes = Buffer.from(file.base64!, 'base64');
    const attachment = isStoppedAttachment(file);
    let target: string;
    if (file.category === 'tasks' && file.disposition === 'product')
      target = `tasks/${request.teamName}/${file.path}`;
    else if (attachment) target = `${metadata}/blobs/${file.category}/${file.path}`;
    else if (file.category === 'team' && file.disposition === 'product')
      target = `${team}/${file.path}`;
    else target = `${metadata}/archive/${file.category}/${file.path}`;
    let product =
      file.disposition === 'product' && file.path.endsWith('.json') && !attachment
        ? rewriteBlobs(qualifyImportReferences(snapshotJson(file), snapshot, request.teamName))
        : undefined;
    if (file.category === 'team' && file.path === 'kanban-state.json') {
      const board = product as Record<string, unknown>;
      if (board.teamName !== snapshot.header.sourceTeamName) hold();
      product = { ...board, teamName: request.teamName };
    }
    add(target, product === undefined ? bytes : Buffer.from(JSON.stringify(product)));
    if (file.category === 'team' && /^inboxes\/[^/]+\.json$/.test(file.path)) {
      // Preserve the immutable source archive and materialize a read-only history
      // projection at the Team-owned inbox path. Delivery authority still requires
      // the original outbox/runtime receipts; these rows cannot authorize new work.
      const inbox = rewriteBlobs(
        qualifyImportReferences(snapshotJson(file), snapshot, request.teamName)
      );
      if (!Array.isArray(inbox)) hold();
      add(`${team}/${file.path}`, Buffer.from(JSON.stringify(inbox)));
    }
  }
  // Every original body/reference remains source-qualified via this exact import map.
  add(
    `${metadata}/source.json`,
    Buffer.from(
      JSON.stringify({
        schemaVersion: 1,
        sourceOwnerId: snapshot.header.sourceOwnerId,
        sourceId: snapshot.header.sourceId,
        sourceTeamName: snapshot.header.sourceTeamName,
        sourceRevision: snapshot.header.sourceRevision,
        snapshotDigest: snapshot.digest,
        destination: record.binding,
        gaps: snapshot.header.gaps,
        references: snapshot.references.map((ref) => ({
          ...ref,
          canonicalTeamName: importedReferenceTeam(snapshot, ref, request.teamName),
          target:
            ref.target === 'internal'
              ? {
                  kind: 'destination',
                  handleId,
                  teamId,
                  teamName: request.teamName,
                  taskId: ref.taskId,
                }
              : ref.target === 'source-archive'
                ? {
                    kind: 'archive',
                    ownerId: snapshot.header.sourceOwnerId,
                    teamName: ref.teamName,
                    taskId: ref.taskId,
                  }
                : {
                    kind: 'gap',
                    ownerId: snapshot.header.sourceOwnerId,
                    teamName: ref.teamName,
                    taskId: ref.taskId,
                  },
        })),
        blobs: snapshot.blobs.map((blob) => ({
          ...blob,
          destination: blobPaths.get(blob.originalPath),
        })),
        census: snapshot.files.map(({ base64: _base64, ...file }) => file),
        roots: snapshot.roots,
      })
    )
  );
  if (new Set(files.map((file) => file.path)).size !== files.length)
    throw new TeamOwnerError('conflict');
  return {
    schemaVersion: 2,
    ownerId: options.ownerId,
    profileId: options.profileId,
    principalId: options.principalId,
    commandId,
    fingerprint: digest({ ...request, commandId, identity }),
    request,
    snapshot,
    definition,
    record,
    files,
    phase: 'prepared',
  };
}
