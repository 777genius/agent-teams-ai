import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import {
  captureLegacyStoppedProjectFamily,
  captureLegacyStoppedSource,
  createStoppedImportDiagnostic,
  importStoppedLegacyTeam,
  legacyStoppedSourceOperationKey,
  StoppedSourceOperationQueue,
  StoppedSourceRefusal,
  validateStoppedImportAction,
} from '@features/agent-backend/main';
import { TeamProjectContextRegistry } from '@features/team-project-context/main';
import { configureLegacyLaunchAdmission } from '@main/services/runtime/LegacyLaunchAdmission';
import { TeamLaunchStateStore } from '@main/services/team/TeamLaunchStateStore';
import { atomicWriteAsync } from '@main/utils/atomicWrite';
import { getAppDataPath } from '@main/utils/pathDecoder';
import { createLogger } from '@shared/utils/logger';

import type { StoppedTeamImportResult } from '@features/agent-backend/contracts';
import type {
  CapturedLegacyStoppedSource,
  DesktopBackendFeature,
  LegacyStoppedSourceOwners,
  StoppedImportDiagnostic,
  StoppedImportDiagnosticPhase,
} from '@features/agent-backend/main';

/**
 * App-owned note that a legacy Team now lives in Host, kept in app data and never in the
 * Team's own files. Legacy Launch refuses such a Team, so the original and its imported
 * copy never run side by side. It is written before the import runs and removed only when
 * the import certainly did not dispatch, so a crash or an unknown outcome keeps the refusal.
 * There is no UI to remove it: rolling a Team back to legacy means deleting this file.
 */
function importedToHostMarker(teamDir: string): string {
  const key = createHash('sha256').update(teamDir).digest('hex');
  return join(getAppDataPath(), 'stopped-import-published', `${key}.json`);
}

async function recordImportedToHost(teamDir: string, teamName: string): Promise<void> {
  const path = importedToHostMarker(teamDir);
  mkdirSync(join(path, '..'), { recursive: true, mode: 0o700 });
  await atomicWriteAsync(
    path,
    JSON.stringify({ version: 1, teamName, importedAt: new Date().toISOString() }),
    { mode: 0o600 }
  );
}

interface ShellOwner {
  feature: DesktopBackendFeature;
  selected: boolean;
}

/** One Main authority survives context aliases and serializes import publication versus legacy Launch. */
export function createDesktopStoppedTeamOperations(readShell: () => ShellOwner | undefined) {
  let owners:
    | {
        value: LegacyStoppedSourceOwners;
        isCurrent(contextId: string): boolean;
      }
    | undefined;
  const observeImportFailure = (observation: StoppedImportDiagnostic) => {
    createLogger('StoppedTeamImport').diagnostic('Stopped Team import refusal', observation);
  };
  const queue = new StoppedSourceOperationQueue();

  configureLegacyLaunchAdmission(async (teamName, operation) => {
    const shell = readShell();
    // A selected Host owns every team; the legacy runtime runs only with AGENT_TEAMS_BACKEND=legacy.
    if (shell?.selected) throw new StoppedSourceRefusal('not-eligible');
    let key: string, source: CapturedLegacyStoppedSource;
    try {
      source = captureLegacyStoppedSource(teamName, 'local', () => readShell() === shell);
      key = legacyStoppedSourceOperationKey(source);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return operation(() => {
          if (readShell() !== shell || readShell()?.selected)
            throw new StoppedSourceRefusal('not-eligible');
        });
      throw error;
    }
    const team = source.roots.find((root) => root.category === 'team')?.path;
    return queue.run(key, async () => {
      if (team && existsSync(importedToHostMarker(team)))
        throw new StoppedSourceRefusal('imported-to-host');
      const assertCurrent = () => {
        if (readShell() !== shell || readShell()?.selected)
          throw new StoppedSourceRefusal('not-eligible');
        if (!source.isCurrent() || legacyStoppedSourceOperationKey(source) !== key)
          throw new StoppedSourceRefusal('source-changed');
        if (!team) throw new StoppedSourceRefusal('source-changed');
      };
      assertCurrent();
      return operation(assertCurrent);
    });
  });

  const capture = (original: ShellOwner, contextId: string, current: () => boolean) => {
    const captured = owners;
    if (!original.selected || !captured || !captured.isCurrent(contextId))
      throw new StoppedSourceRefusal('unavailable');
    const isCurrent = () =>
      readShell() === original && owners === captured && current() && captured.isCurrent(contextId);
    if (!isCurrent()) throw new StoppedSourceRefusal('source-changed');
    return { captured, isCurrent };
  };

  return {
    configure(
      value: Omit<LegacyStoppedSourceOwners, 'launch'>,
      isCurrent: (contextId: string) => boolean
    ): void {
      owners = {
        value: { ...value, launch: new TeamLaunchStateStore() },
        isCurrent,
      };
    },
    async import(
      original: ShellOwner,
      contextId: string,
      request: unknown,
      current: () => boolean
    ): Promise<StoppedTeamImportResult> {
      const observe = createStoppedImportDiagnostic('desktop', observeImportFailure);
      let phase: StoppedImportDiagnosticPhase = 'request';
      try {
        const input = validateStoppedImportAction(request);
        phase = 'source-owner';
        const { captured, isCurrent } = capture(original, contextId, current);
        let source: CapturedLegacyStoppedSource | undefined;
        phase = 'source-capture';
        try {
          source = captureLegacyStoppedSource(input.teamName, contextId, isCurrent);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        if (await TeamProjectContextRegistry.fromCurrentApp().isOwnedExecutionAlias(input.teamName))
          throw new StoppedSourceRefusal('not-eligible');
        if (!isCurrent() || (source && !source.isCurrent()))
          throw new StoppedSourceRefusal('source-changed');
        const run = () =>
          importStoppedLegacyTeam({
            feature: original.feature,
            contextId,
            request: input,
            guard: { isCurrent },
            owners: captured.value,
            captureFamily: captureLegacyStoppedProjectFamily,
            observeFailure: observeImportFailure,
            captureSource: () => {
              if (!source)
                throw Object.assign(new Error('Missing source'), {
                  code: 'ENOENT',
                });
              return source;
            },
          });
        if (!source) return await run();
        phase = 'source-key';
        const key = legacyStoppedSourceOperationKey(source);
        phase = 'source-queue';
        return await queue.run(key, async () => {
          phase = 'queued-source';
          if (!isCurrent() || !source.isCurrent()) throw new StoppedSourceRefusal('source-changed');
          const team = source.roots.find((root) => root.category === 'team')?.path;
          const marker = team ? importedToHostMarker(team) : undefined;
          const ownMarker = team !== undefined && !existsSync(marker!);
          // Without the note a later legacy Launch could run the original next to its Host copy.
          if (ownMarker) await recordImportedToHost(team, input.teamName);
          phase = 'application';
          const result = await run();
          if (ownMarker && !result.ok && result.outcome === 'not-dispatched') {
            try {
              unlinkSync(marker!);
            } catch {
              // A note left behind only keeps refusing legacy Launch, which is the safe side.
            }
          }
          return result;
        });
      } catch (error) {
        observe(phase, error, 'not-dispatched');
        return { ok: false, reason: 'held', outcome: 'not-dispatched' };
      }
    },
    shutdown: () => queue.shutdown(),
    clearOwners: () => {
      owners = undefined;
    },
  };
}
