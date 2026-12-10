import { isDeepStrictEqual } from 'node:util';

import {
  exportStoppedTeam,
  FileStoppedSnapshotResolver,
  STOPPED_IMPORT_LIMITS,
} from '@agent-teams/legacy-agent-host/stopped-team-import';

import {
  createLegacyStoppedTeamSource,
  LegacyStoppedImportHold,
} from './createLegacyStoppedTeamSource';

import type { CapturedLegacyStoppedProjectFamily } from './captureLegacyStoppedProjectFamily';
import type {
  CapturedLegacyStoppedSource,
  LegacyStoppedSourceOwners,
} from './createLegacyStoppedTeamSource';
import type {
  StoppedImportPrepareBoundary,
  StoppedImportPrepareObservation,
} from './createStoppedImportDiagnostic';
import type {
  StoppedSnapshotAuthority,
  StoppedTeamImportRequest,
} from '@agent-teams/legacy-agent-host/stopped-team-import';

/** Shell supplies the captured source/target. No source or destination path is accepted from IPC. */
interface PrepareOptions {
  source: CapturedLegacyStoppedSource;
  owners: LegacyStoppedSourceOwners;
  target: StoppedSnapshotAuthority;
  destinationTeamName: string;
  observation?: StoppedImportPrepareObservation;
}

async function captureSnapshot(options: PrepareOptions) {
  let boundary: StoppedImportPrepareBoundary = 'capture-inputs';
  let firstRefusal: StoppedImportPrepareBoundary | undefined;
  const mark = (next: StoppedImportPrepareBoundary): void => {
    boundary = next;
    try {
      if (options.observation) options.observation.boundary = next;
    } catch {
      // A frozen/private diagnostic slot cannot change the original operation.
    }
  };
  mark('capture-inputs');
  const source = { ...options.source, roots: structuredClone(options.source.roots) },
    target = { ...options.target, contextIds: [...options.target.contextIds] },
    teamName = options.destinationTeamName;
  mark('initial-source-guard');
  if (!source.isCurrent() || !target.contextIds.includes(source.contextId))
    throw new LegacyStoppedImportHold('source-changed');
  mark('initial-target-guard');
  target.assertCurrent();
  mark('source-construction');
  const original = createLegacyStoppedTeamSource(source, options.owners);
  let sourceHold: LegacyStoppedImportHold | undefined;
  const remember = async <T>(read: () => Promise<T>): Promise<T> => {
    try {
      const value = await read();
      mark('snapshot-export');
      return value;
    } catch (error) {
      firstRefusal ??= boundary;
      if (error instanceof LegacyStoppedImportHold) sourceHold = error;
      throw error;
    }
  };
  mark('snapshot-export');
  const snapshot = await exportStoppedTeam({
    ...original,
    describe: () => {
      mark('source-describe');
      return remember(() => original.describe());
    },
    fenced: (read) => {
      mark('source-fence-before-callback');
      return remember(() =>
        original.fenced(() => {
          mark('snapshot-export');
          return read();
        })
      );
    },
  }).catch((error) => {
    mark(firstRefusal ?? boundary);
    throw sourceHold ?? error;
  });
  mark('final-source-guard');
  if (!source.isCurrent()) throw new LegacyStoppedImportHold('source-changed');
  mark('final-target-guard');
  target.assertCurrent();
  const request = {
    contextId: source.contextId,
    sourceId: source.sourceId,
    snapshotDigest: snapshot.digest,
    teamName,
  };
  return { source, original, target, request, snapshot, mark };
}
export async function prepareStoppedLegacyImport(
  options: PrepareOptions & { family?: CapturedLegacyStoppedProjectFamily }
): Promise<StoppedTeamImportRequest> {
  const family = options.family;
  const current = () => options.source.isCurrent() && (!family || family.isCurrent());
  const parent = await captureSnapshot({
    ...options,
    source: { ...options.source, isCurrent: current },
  });
  const children: Awaited<ReturnType<typeof captureSnapshot>>[] = [];
  for (const entry of family?.entries ?? []) {
    if (!current()) throw new LegacyStoppedImportHold('source-changed');
    children.push(
      await captureSnapshot({
        ...options,
        source: entry.source,
        destinationTeamName: entry.source.teamName,
      })
    );
  }
  const products = [parent, ...children];
  if (
    products.reduce((sum, item) => sum + item.snapshot.files.length, 0) >
      STOPPED_IMPORT_LIMITS.files ||
    products.reduce(
      (sum, item) => sum + item.snapshot.files.reduce((total, file) => total + file.size, 0),
      0
    ) > STOPPED_IMPORT_LIMITS.totalBytes
  )
    throw new LegacyStoppedImportHold('source-unreadable');
  // All release/custody facts must still describe the same capture before any transfer artifact is staged.
  for (const product of children.length ? products : []) {
    if (
      !current() ||
      !isDeepStrictEqual(await product.original.describe(), product.snapshot.header)
    )
      throw new LegacyStoppedImportHold('source-changed');
    if (!current()) throw new LegacyStoppedImportHold('source-changed');
  }
  const request: StoppedTeamImportRequest = {
    ...parent.request,
    ...(children.length
      ? {
          family: children.map((child, index) => ({
            sourceId: child.request.sourceId,
            snapshotDigest: child.request.snapshotDigest,
            teamName: child.request.teamName,
            workContextId: family!.entries[index]!.workContextId,
            projectPath: family!.entries[index]!.projectPath,
          })),
        }
      : {}),
  };
  parent.mark('snapshot-staging');
  const resolver = new FileStoppedSnapshotResolver(parent.target);
  for (const child of children) {
    if (!current()) throw new LegacyStoppedImportHold('source-changed');
    resolver.stage(child.request, child.snapshot);
  }
  if (!current()) throw new LegacyStoppedImportHold('source-changed');
  resolver.stage(request, parent.snapshot);
  return request;
}
