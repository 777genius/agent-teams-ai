import { join } from 'node:path';

import {
  createPrMonitorFeature,
  isTrustedRenderer,
  registerPrMonitorIpc,
} from '@features/pr-monitor/main';
import { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';
import { ipcMain } from 'electron';

import type { ReadOnlyMonitorRuntime } from '@features/pr-monitor/main';
import type { ServiceContext } from '@main/services';
import type { TeamHttpMemberDiagnosticsApi } from '@main/services/team/contracts/TeamProvisioningApis';

interface PrMonitorHostOptions {
  readonly dataPath: string;
  readonly runtime: ReadOnlyMonitorRuntime;
}

export function startPrMonitorFeature(
  getContext: () => ServiceContext,
  senderId: () => number | undefined,
  rendererUrl: () => string | undefined,
  options: PrMonitorHostOptions
) {
  const feature = createPrMonitorFeature(getContext, {
    runtime: options.runtime,
    accuracyPath: join(options.dataPath, 'pr-monitor-accuracy'),
    historyPath: join(options.dataPath, 'pr-monitor-history'),
    vault: new ApiKeyService(join(options.dataPath, 'pr-monitor-credentials'), {
      requireSecureBackend: true,
    }),
  });
  const remove = registerPrMonitorIpc(ipcMain, feature, senderId, (actual) =>
    isTrustedRenderer(actual, rendererUrl())
  );
  return {
    ...feature,
    dispose: () => {
      remove();
      feature.dispose();
    },
  };
}

/** Bind the existing read-only owners without passing a service into the feature. */
export function monitorOptions(
  dataPath: string,
  teams: Pick<ReadOnlyMonitorRuntime, 'listTeams'>,
  runtime: Pick<TeamHttpMemberDiagnosticsApi, 'getTeamAgentRuntimeSnapshotReadOnly'>
): PrMonitorHostOptions {
  return {
    dataPath,
    runtime: {
      listTeams: () => teams.listTeams(),
      snapshot: (teamName) => runtime.getTeamAgentRuntimeSnapshotReadOnly(teamName),
    },
  };
}
