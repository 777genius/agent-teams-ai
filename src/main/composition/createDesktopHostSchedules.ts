import { hostTeamSelectionKey, isHostTeamSelectionKey } from '@features/agent-backend/contracts';
import {
  captureHostProjectScheduleContext,
  captureHostScheduleTarget,
  captureLegacyStoppedProjectFamily,
  captureLegacyStoppedSource,
  HostSmartScheduleRuntimeAdapter,
  restoreHostScheduleTarget,
  stoppedLegacyImportCommandId,
  validateStoppedImportAction,
} from '@features/agent-backend/main';

import { runCapturedScheduledTask } from './runCapturedScheduledTask';

import type { CapturedScheduleRunPort } from './runCapturedScheduledTask';
import type { DesktopBackendFeature } from '@features/agent-backend/main';
import type { HostScheduleRuntimeFactory } from '@main/services/schedule/SelectedScheduleDispatcher';
import type { Schedule } from '@shared/types';
import type { IpcMainInvokeEvent } from 'electron';

interface DesktopScheduleScope {
  feature: DesktopBackendFeature;
  selected: boolean;
  captureSelection(): { contextId: string; isCurrent(): boolean };
  captureSender(event: IpcMainInvokeEvent): string | null;
}

/** Uses the existing Desktop shell and binding store; no scheduler-specific owner registry. */
export function createDesktopHostSchedules(current: () => DesktopScheduleScope | undefined) {
  const active = new Map<string, Promise<CapturedScheduleRunPort>>();
  const cancel = async (runId: string) => {
    const original = active.get(runId);
    if (!original) return;
    const result = await (await original).cancel(runId);
    if (result.cleanup === 'confirmed') {
      if (active.get(runId) === original) active.delete(runId);
    } else throw new Error('Original scheduled process cleanup remains unconfirmed');
  };
  return {
    /** Only the authenticated foreground may create/rebind a background schedule target. */
    async capture(event: IpcMainInvokeEvent, teamName: string, originalSchedule?: Schedule) {
      const original = current(),
        selection = original?.captureSelection(),
        contextId = original?.captureSender(event);
      const stoppedOriginal =
        originalSchedule && !isHostTeamSelectionKey(teamName)
          ? structuredClone(originalSchedule)
          : undefined;
      // The original backend remains available only when it was selected before this foreground action.
      if (stoppedOriginal && !original?.selected) return undefined;
      if (!original?.selected || !contextId || contextId !== selection?.contextId)
        throw new Error('Captured Host schedule context unavailable');
      const scopeCurrent = () =>
        current() === original &&
        selection.isCurrent() &&
        original.captureSender(event) === contextId;
      let isCurrent = scopeCurrent,
        selectedTeam = teamName;
      if (stoppedOriginal) {
        if (stoppedOriginal.teamName !== teamName || stoppedOriginal.hostTarget)
          throw new Error('Original schedule target changed');
        validateStoppedImportAction({ teamName, action: 'lookup' });
        let source: ReturnType<typeof captureLegacyStoppedSource>;
        try {
          source = captureLegacyStoppedSource(teamName, contextId, scopeCurrent);
        } catch {
          throw new Error('Original stopped source is unavailable for this schedule');
        }
        isCurrent = () => scopeCurrent() && source.isCurrent();
        const captured = await original.feature.captureStoppedImport(contextId, { isCurrent });
        const receipts = await captured.client.list(
          stoppedLegacyImportCommandId(source, contextId, teamName),
          contextId,
          { isCurrent }
        );
        const same = receipts.filter((receipt) => receipt.record.teamName === teamName);
        const receipt = same[0];
        if (
          !isCurrent() ||
          same.length !== 1 ||
          receipt?.phase !== 'published' ||
          receipt.record.contextId !== contextId ||
          receipt.record.projectContext ||
          receipt.source.sourceId !== source.sourceId
        )
          throw new Error('Original stopped import is unavailable for this schedule');
        selectedTeam = hostTeamSelectionKey(receipt.record.binding.handleId);
        if (!receipt.family) {
          const family = await captureLegacyStoppedProjectFamily(source);
          if (!isCurrent() || family?.entries.length)
            throw new Error('Original single-team import cannot replace this project family');
        }
      }
      const target = await captureHostScheduleTarget(original.feature, contextId, selectedTeam, {
        isCurrent,
      });
      if (!isCurrent()) throw new Error('Captured Host schedule context changed');
      return {
        target,
        isCurrent,
        ...(stoppedOriginal ? { stoppedImport: { original: stoppedOriginal } } : {}),
      };
    },
    /** Cron restores its original owner independently of the currently visible tab. */
    create: (async (options) => {
      const original = current();
      if (!original?.selected) throw new Error('Captured Host scheduler is unavailable');
      const target = await restoreHostScheduleTarget(
        original.feature,
        options.schedule.teamName,
        options.schedule.hostTarget,
        () => current() === original && original.selected
      );
      const project = await captureHostProjectScheduleContext({
        feature: original.feature,
        logical: target,
        projectPath: options.schedule.launchConfig.cwd,
        folderChange: options.folderChange,
        runId: options.runId,
      });
      return new HostSmartScheduleRuntimeAdapter({
        target,
        project,
        selection: options.schedule.teamName,
        runId: options.runId,
        taskFirst: options.schedule.taskFirst,
        getPreviousRuns: options.getPreviousRuns,
        isCancelled: options.isCancelled,
        async runOneShot(request, expectedRosterRevision, executionTarget) {
          const scheduleId = options.schedule.id;
          if (!scheduleId || request.runId !== options.runId || active.has(request.runId))
            throw new Error('Scheduled occurrence is already admitted');
          const captured = original.feature.captureScheduledRuns(
            executionTarget.target.contextId,
            { handleId: executionTarget.target.handleId },
            scheduleId,
            { isCurrent: executionTarget.isCurrent }
          );
          active.set(request.runId, captured);
          let port: CapturedScheduleRunPort | undefined;
          try {
            port = await captured;
            const result = await runCapturedScheduledTask(
              port,
              request,
              expectedRosterRevision,
              scheduleId,
              () => options.isCancelled?.() === true
            );
            if (active.get(request.runId) === captured) active.delete(request.runId);
            return result;
          } catch (error) {
            // Cleanup only this captured owner; a lost reply never starts another occurrence.
            if (port) await cancel(request.runId).catch(() => {});
            else if (active.get(request.runId) === captured) active.delete(request.runId); // No start was sent.
            throw error;
          }
        },
      });
    }) satisfies HostScheduleRuntimeFactory['create'],
    cancel,
    async cancelAll() {
      const results = await Promise.allSettled([...active.keys()].map(cancel));
      const failure = results.find((value) => value.status === 'rejected');
      if (failure?.status === 'rejected') throw failure.reason;
    },
  };
}
