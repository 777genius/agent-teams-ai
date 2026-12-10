import { TeamOwnerError } from '../team/contracts.js';
import { digest, effectId } from '../team/identity.js';
import { hostProjectPathIdentity } from './hostProjectPathIdentity.js';
import { prepareStoppedImport } from '../stopped-team-import/prepareStoppedImport.js';
import { STOPPED_IMPORT_LIMITS, snapshotJson, validateStoppedSnapshot } from '../stopped-team-import/snapshot.js';
import type { ImportIntent } from '../stopped-team-import/prepareStoppedImport.js';
import type { StoppedImportOptions } from '../stopped-team-import/FileStoppedTeamImport.js';
import type { StoppedTeamImportRequest, StoppedTeamSnapshot } from '../stopped-team-import/contracts.js';

const hold = (): never => { throw new TeamOwnerError('hold'); };
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : hold();
}

/** Existing project-context composition alone issues relations, from the captured source manifest. */
export function prepareImportedProjectFamily(
  options: StoppedImportOptions,
  commandId: string,
  request: StoppedTeamImportRequest,
  snapshot: StoppedTeamSnapshot,
  detached: readonly StoppedTeamSnapshot[] = []
): ImportIntent {
  const parent = prepareStoppedImport(options, commandId, request, snapshot);
  const indexFile = snapshot.files.find(file => file.category === 'team' && file.path === 'project-contexts.json');
  if (!request.family) {
    if (detached.length) return hold();
    if (indexFile) {
      const index = object(snapshotJson(indexFile));
      if (index.version !== 1 || index.logicalTeamName !== snapshot.header.sourceTeamName ||
          index.deleting === true || index.softDeleting === true ||
          !Array.isArray(index.contexts) || index.contexts.length) return hold();
    }
    return parent;
  }
  if (!indexFile || snapshot.header.savedSettings.projectContextMode !== 'per_project' ||
      request.family.length !== detached.length) return hold();
  const index = object(snapshotJson(indexFile));
  if (index.version !== 1 || index.logicalTeamName !== snapshot.header.sourceTeamName ||
      index.deleting === true || index.softDeleting === true || !Array.isArray(index.contexts) ||
      index.contexts.length !== request.family.length) return hold();
  const originalContexts = index.contexts;
  const names = new Set([request.teamName.toLowerCase()]), projects = new Set<string>(), contexts = new Set<string>();
  const sources = new Set([snapshot.header.sourceId]);
  let files = snapshot.files.length, bytes = snapshot.files.reduce((sum, file) => sum + file.size, 0);
  const children = request.family.map((reference, position) => {
    const source = validateStoppedSnapshot(detached[position]!);
    const original = object(originalContexts[position]);
    const project = hostProjectPathIdentity(reference.projectPath);
    if (original.state !== 'ready' || original.id !== reference.workContextId ||
        original.executionTeamName !== reference.teamName || original.projectPath !== reference.projectPath ||
        typeof original.projectKey !== 'string' || hostProjectPathIdentity(original.projectKey).key !== project.key ||
        project.path !== reference.projectPath || names.has(reference.teamName.toLowerCase()) ||
        projects.has(project.key) || contexts.has(reference.workContextId) ||
        source.header.sourceOwnerId !== snapshot.header.sourceOwnerId ||
        source.header.sourceId !== reference.sourceId || sources.has(reference.sourceId) || source.digest !== reference.snapshotDigest ||
        source.header.sourceTeamName !== reference.teamName ||
        source.header.savedSettings.projectContextMode === 'per_project' ||
        hostProjectPathIdentity(source.header.savedSettings.cwd).key !== project.key ||
        source.files.some(file => file.category === 'team' && file.path === 'project-contexts.json')) return hold();
    names.add(reference.teamName.toLowerCase()); projects.add(project.key); contexts.add(reference.workContextId); sources.add(reference.sourceId);
    files += source.files.length; bytes += source.files.reduce((sum, file) => sum + file.size, 0);
    if (files > STOPPED_IMPORT_LIMITS.files || bytes > STOPPED_IMPORT_LIMITS.totalBytes) return hold();
    const child = prepareStoppedImport(options,
      effectId('stopped-family-copy', commandId, reference.workContextId, reference.sourceId), {
        contextId: request.contextId, teamName: reference.teamName,
        sourceId: reference.sourceId, snapshotDigest: reference.snapshotDigest,
      }, source);
    child.familyCommandId = commandId;
    child.definition.savedSettings = { ...child.definition.savedSettings!, cwd: project.path, projectContextMode: 'shared' };
    child.record.projectContextMode = 'shared';
    child.record.projectContext = {
      logicalTeamId: parent.record.teamId, logicalHandleId: parent.record.binding.handleId,
      workContextId: reference.workContextId, projectKey: project.key, projectPath: project.path,
    };
    child.fingerprint = digest({ fingerprint: child.fingerprint, familyCommandId: commandId,
      projectContext: child.record.projectContext });
    return child;
  });
  parent.schemaVersion = 3;
  parent.children = children;
  return parent;
}

export function importedProducts(intent: ImportIntent): ImportIntent[] {
  return [intent, ...intent.children ?? []];
}

/** Mutable completion phase is the only part not covered by the original intent reconstruction. */
export function sameImportedProducts(actual: ImportIntent, expected: ImportIntent): boolean {
  const identity = (value: ImportIntent): unknown => {
    const { phase: _phase, children, ...body } = value;
    return { ...body, ...(children ? { children: children.map(identity) } : {}) };
  };
  return digest(identity(actual)) === digest(identity(expected)) &&
    importedProducts(actual).every(value => ['prepared', 'installed', 'published'].includes(value.phase));
}
