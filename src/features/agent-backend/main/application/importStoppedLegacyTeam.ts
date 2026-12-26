import { createHash } from 'node:crypto';

import { hostTeamSelectionKey } from '../../contracts';
import { LegacyStoppedImportHold } from '../infrastructure/stopped-import/createLegacyStoppedTeamSource';
import { createStoppedImportDiagnostic } from '../infrastructure/stopped-import/createStoppedImportDiagnostic';
import { prepareStoppedLegacyImport } from '../infrastructure/stopped-import/prepareStoppedLegacyImport';

import { assertBackendRequestGuard } from './backendBinding';

import type {
  StoppedTeamImportAction,
  StoppedTeamImportResult,
} from '../../contracts/stoppedImport';
import type { DesktopBackendFeature } from '../composition/DesktopBackendFeature';
import type { CapturedLegacyStoppedProjectFamily } from '../infrastructure/stopped-import/captureLegacyStoppedProjectFamily';
import type {
  CapturedLegacyStoppedSource,
  LegacyStoppedSourceOwners,
} from '../infrastructure/stopped-import/createLegacyStoppedTeamSource';
import type {
  StoppedImportDiagnosticPhase,
  StoppedImportDiagnosticSink,
  StoppedImportPrepareObservation,
} from '../infrastructure/stopped-import/createStoppedImportDiagnostic';
import type { BackendRequestGuard } from './backendBinding';
import type {
  StoppedImportFamilyEntry,
  StoppedImportReceipt,
} from '@agent-teams/legacy-agent-host/stopped-team-import';

/** Stable import command ID for one physical source snapshot in one context. */
export function stoppedLegacyImportCommandId(
  source: Pick<CapturedLegacyStoppedSource, 'sourceOwnerId' | 'sourceId'> | undefined,
  contextId: string,
  teamName: string
): string {
  return `stopped-import-${createHash('sha256')
    .update(JSON.stringify([source?.sourceOwnerId, source?.sourceId, contextId, teamName]))
    .digest('hex')}`;
}

/** Retry carries the same immutable children; it never recaptures a newer source family. */
function retainedFamilyRequest(
  receipt: StoppedImportReceipt,
  contextId: string
): StoppedImportFamilyEntry[] | undefined {
  const ids = new Set([receipt.record.teamId]),
    handles = new Set([receipt.record.binding.handleId]);
  const sources = new Set([receipt.source.sourceId]),
    contexts = new Set<string>();
  return receipt.family?.map((child) => {
    const relation = child.record.projectContext;
    if (
      receipt.record.contextId !== contextId ||
      child.record.contextId !== contextId ||
      relation?.logicalHandleId !== receipt.record.binding.handleId ||
      relation.logicalTeamId !== receipt.record.teamId ||
      ids.has(child.record.teamId) ||
      handles.has(child.record.binding.handleId) ||
      sources.has(child.source.sourceId) ||
      contexts.has(relation.workContextId)
    )
      throw new LegacyStoppedImportHold('source-changed');
    ids.add(child.record.teamId);
    handles.add(child.record.binding.handleId);
    sources.add(child.source.sourceId);
    contexts.add(relation.workContextId);
    return {
      sourceId: child.source.sourceId,
      snapshotDigest: child.source.snapshotDigest,
      teamName: child.record.teamName,
      workContextId: relation.workContextId,
      projectPath: relation.projectPath,
    };
  });
}

export function validateStoppedImportAction(value: unknown): StoppedTeamImportAction {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('invalid');
  const input = value as Record<string, unknown>;
  if (
    Object.keys(input).some((key) => !['teamName', 'action'].includes(key)) ||
    typeof input.teamName !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(input.teamName) ||
    !['prepare', 'lookup', 'retry'].includes(input.action as string)
  )
    throw new TypeError('invalid');
  return { teamName: input.teamName, action: input.action as StoppedTeamImportAction['action'] };
}
/** The snapshot named a short race with a source change; nothing was published. */
const isSourceChangedHold = (error: unknown): boolean =>
  (error as { code?: unknown; reason?: unknown } | null)?.code === 'hold' &&
  (error as { reason?: unknown }).reason === 'source-changed';
/** Original detached publication only. No source mutation, native adoption or Launch effect. */
export async function importStoppedLegacyTeam(options: {
  feature: DesktopBackendFeature;
  contextId: string;
  request: unknown;
  guard: BackendRequestGuard;
  captureSource(teamName: string): CapturedLegacyStoppedSource;
  captureFamily?(
    source: CapturedLegacyStoppedSource
  ): Promise<CapturedLegacyStoppedProjectFamily | undefined>;
  owners: LegacyStoppedSourceOwners;
  observeFailure?: StoppedImportDiagnosticSink;
  /** Names the Host import record before anything can create it; a failure refuses the import. */
  noteHostImport?(commandId: string, storageRoot: string): Promise<void>;
}): Promise<StoppedTeamImportResult> {
  let effect = false;
  const prepareObservation: StoppedImportPrepareObservation = {};
  const observe = createStoppedImportDiagnostic('application', (observation) =>
    options.observeFailure?.(observation)
  );
  let phase: StoppedImportDiagnosticPhase = 'request';
  try {
    const input = validateStoppedImportAction(options.request);
    let source: CapturedLegacyStoppedSource | undefined;
    phase = 'source-capture';
    try {
      source = options.captureSource(input.teamName);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    // Stable identity excludes mutable file content. Lost ACK/reopen always recovers this same command.
    phase = 'command';
    const commandId = stoppedLegacyImportCommandId(source, options.contextId, input.teamName);
    const guard = options.guard;
    phase = 'guard';
    assertBackendRequestGuard(guard);
    phase = 'host-capture';
    const target = await options.feature.captureStoppedImport(options.contextId, guard);
    await options.noteHostImport?.(commandId, target.authority.root);
    phase = 'receipts';
    const entries = await target.client.list(commandId, options.contextId, guard, input.teamName);
    const same = entries.filter((entry) => entry.record.teamName === input.teamName);
    if (
      same.length > 1 ||
      (source && same.some((entry) => entry.source.sourceId !== source.sourceId))
    ) {
      observe(phase, undefined, 'not-dispatched', 'receipt-conflict');
      return { ok: false, reason: 'held', outcome: 'not-dispatched' };
    }
    phase = 'lookup';
    let receipt: Awaited<ReturnType<typeof target.client.lookup>> =
      same[0] ?? (await target.client.lookup(commandId, options.contextId, guard));
    // An earlier import found by name may carry another command; name its record too.
    if (receipt && receipt.commandId !== commandId)
      await options.noteHostImport?.(receipt.commandId, target.authority.root);
    phase = 'receipt-source';
    if (receipt && source && receipt.source.sourceId !== source.sourceId) {
      observe(phase, undefined, 'not-dispatched', 'receipt-conflict');
      return { ok: false, reason: 'held', outcome: 'not-dispatched' };
    }
    // A historical single-product intent is immutable; it cannot be enlarged on reopen.
    if (
      receipt &&
      !receipt.family &&
      source &&
      options.captureFamily &&
      (await options.captureFamily(source))?.entries.length
    )
      return { ok: false, reason: 'held', outcome: 'not-dispatched' };
    if (receipt?.phase === 'held' && input.action === 'retry') {
      phase = 'retry';
      const family = retainedFamilyRequest(receipt, options.contextId);
      effect = true;
      receipt = await target.client.retry(
        receipt.commandId,
        {
          contextId: options.contextId,
          sourceId: receipt.source.sourceId,
          snapshotDigest: receipt.source.snapshotDigest,
          teamName: receipt.record.teamName,
          ...(family ? { family } : {}),
        },
        guard
      );
    } else if (!receipt && input.action === 'prepare') {
      phase = 'prepare';
      if (!source) throw new LegacyStoppedImportHold('source-unreadable');
      const family = await options.captureFamily?.(source);
      const live = {
        isCurrent: () => guard.isCurrent() && source.isCurrent() && (!family || family.isCurrent()),
      };
      const request = await prepareStoppedLegacyImport({
        source,
        owners: options.owners,
        target: target.authority,
        destinationTeamName: input.teamName,
        observation: prepareObservation,
        ...(family ? { family } : {}),
      });
      phase = 'publish-guard';
      assertBackendRequestGuard(live);
      effect = true;
      try {
        phase = 'publish';
        receipt = await target.client.publish(commandId, request, live);
      } catch {
        phase = 'reconcile';
        receipt = await target.client.lookup(commandId, options.contextId, guard);
      }
    }
    phase = 'receipt';
    if (receipt?.phase !== 'published') {
      observe(
        phase,
        undefined,
        effect ? 'unknown' : 'not-dispatched',
        receipt ? 'receipt-held' : 'receipt-absent'
      );
      return {
        ok: false,
        reason: receipt ? 'held' : 'unknown',
        outcome: effect ? 'unknown' : 'not-dispatched',
      };
    }
    phase = 'published-source';
    if (source && !source.isCurrent()) throw new LegacyStoppedImportHold('source-changed');
    phase = 'register';
    retainedFamilyRequest(receipt, options.contextId);
    await target.registerPublished(receipt.record);
    for (const child of receipt.family ?? []) {
      assertBackendRequestGuard(guard, 'unknown');
      await target.registerPublished(child.record);
    }
    phase = 'final-guard';
    assertBackendRequestGuard(guard, 'unknown');
    return { ok: true, selection: hostTeamSelectionKey(receipt.record.binding.handleId) };
  } catch (error) {
    observe(
      phase,
      error,
      effect ? 'unknown' : 'not-dispatched',
      undefined,
      phase === 'prepare' ? prepareObservation : undefined
    );
    return {
      ok: false,
      reason:
        error instanceof LegacyStoppedImportHold
          ? error.reason
          : isSourceChangedHold(error)
            ? 'source-changed'
            : error instanceof TypeError
              ? 'invalid'
              : effect
                ? 'unknown'
                : 'held',
      outcome: effect ? 'unknown' : 'not-dispatched',
      ...(error instanceof LegacyStoppedImportHold && error.detail ? { detail: error.detail } : {}),
    };
  }
}
