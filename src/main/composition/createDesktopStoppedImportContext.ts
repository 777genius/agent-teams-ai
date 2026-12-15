import {
  captureLegacyStoppedSource,
  retainedLegacySourceOperationKey,
} from '@features/agent-backend/main';
import { InternalStorageOperationInterruptedError } from '@features/internal-storage/main';
import { readOriginalRuntimeScope } from '@main/services/runtime/OriginalRuntimeScope';
import { getAppDataPath, getTasksBasePath, getTeamsBasePath } from '@main/utils/pathDecoder';

import { configureDesktopStoppedImportOwners } from '../ipc/agentBackend';

import { captureDesktopRetainedLegacyRuntime } from './captureDesktopRetainedLegacyRuntime';
import { createLegacySourceWriteAdmissionPolicy } from './legacySourceWriteAdmission';

import type { ProjectTeamRuntimePorts } from '../ipc/teams/teamProjectContextCreate';
import type { ServiceContext } from '../services/infrastructure/ServiceContext';
import type { ServiceContextRegistry } from '../services/infrastructure/ServiceContextRegistry';
import type { TeamProvisioningService } from '../services/team/TeamProvisioningService';
import type { RetainedLegacyRuntimeOwners } from './captureDesktopRetainedLegacyRuntime';
import type { LegacySourceWriteAdmissionPolicy } from '@agent-teams/legacy-agent-host/lifecycle';
import type { MemberWorkSyncFeatureFacade } from '@features/member-work-sync/main';

type Owners = Parameters<typeof configureDesktopStoppedImportOwners>[0];
type ContextOwners = readonly [
  backup: Owners['backup'] | null,
  provisioning: Owners['provisioning'] &
    RetainedLegacyRuntimeOwners['provisioning'] &
    ProjectTeamRuntimePorts['runtime'] &
    ProjectTeamRuntimePorts['run'] &
    Pick<TeamProvisioningService, 'createTeam'>,
  data: Owners['data'] & RetainedLegacyRuntimeOwners['data'] & ProjectTeamRuntimePorts['data'],
  registry: Pick<ServiceContextRegistry, 'get' | 'getActive'>,
  workSync?: Pick<MemberWorkSyncFeatureFacade, 'withStoppedImportFence'> | null,
];

/** Owner snapshots revoke prior imports; current-context checks retain physical identity. */
export function createDesktopStoppedImportContext(read: () => ContextOwners) {
  return (context: ServiceContext): void => {
    const [backup, provisioning, data, , workSync] = read();
    if (!backup) return;
    const sourceBackup: Owners['backup'] = {
      withTeamIdentityFence: (name, operation) =>
        workSync
          ? workSync.withStoppedImportFence(name, () =>
              backup.withTeamIdentityFence(name, operation)
            )
          : backup.withTeamIdentityFence(name, operation),
    };
    configureDesktopStoppedImportOwners(
      { backup: sourceBackup, provisioning, data },
      (id) => {
        const registry = read()[3];
        return (
          id === context.id && registry.get('local') === context && registry.getActive() === context
        );
      },
      (source, current, onProgress, projectPath, withProjectSource) =>
        captureDesktopRetainedLegacyRuntime(
          source,
          current,
          {
            provisioning,
            data,
            onProgress,
            ...(withProjectSource
              ? {
                  project: {
                    data,
                    runtime: provisioning,
                    run: provisioning,
                    createTeam: (request, deliver) => provisioning.createTeam(request, deliver),
                    withSource: withProjectSource,
                  },
                }
              : {}),
          },
          projectPath
        )
    );
  };
}

/** The ordinary Main producer has no Host descriptor, but its qualified native cut is still immutable. */
export function createDesktopWorkSyncSourceAdmission(
  backup: {
    sourceWriteAdmission?: LegacySourceWriteAdmissionPolicy;
    withTeamIdentityFence<T>(teamName: string, operation: () => Promise<T>): Promise<T>;
  },
  isCurrentOwner: () => boolean
): LegacySourceWriteAdmissionPolicy {
  if (backup.sourceWriteAdmission) return backup.sourceWriteAdmission;
  const teamsRoot = getTeamsBasePath();
  return createLegacySourceWriteAdmissionPolicy({
    teamsRoot,
    selectedHost: true,
    isCurrentOwner: () => isCurrentOwner() && getTeamsBasePath() === teamsRoot,
    withIdentityFence: (teamName, operation) => backup.withTeamIdentityFence(teamName, operation),
    settleInterrupted: async (error) => {
      if (error instanceof InternalStorageOperationInterruptedError)
        await Promise.allSettled([error.settled]);
    },
  });
}

type AutomaticWorkSyncOwners = readonly [
  backup: object | null,
  provisioning: Pick<
    TeamProvisioningService,
    | 'readStoppedTeamImportRuntimeFacts'
    | 'readStoppedTeamImportLifecycleFacts'
    | 'readStoppedTeamImportStopFacts'
    | 'readStoppedTeamImportDeliveryFacts'
    | 'hasTeamOperationInProgress'
  >,
  registry: Pick<ServiceContextRegistry, 'get'>,
  selectedHost: boolean,
];

/** Restrict new Main event producers; these facts never authorize import or release. */
export function createDesktopAutomaticWorkSyncAdmission(
  context: ServiceContext,
  read: () => AutomaticWorkSyncOwners
): (teamName: string) => boolean {
  const original = read();
  if (!original[3]) return () => true;
  const roots = [getTeamsBasePath(), getTasksBasePath(), getAppDataPath()];
  let lost = false;
  const current = () => {
    if (lost) return false;
    try {
      const now = read();
      lost =
        now.some((value, index) => value !== original[index]) ||
        !original[0] ||
        context.id !== 'local' ||
        original[2].get('local') !== context ||
        [getTeamsBasePath(), getTasksBasePath(), getAppDataPath()].some(
          (path, index) => path !== roots[index]
        );
    } catch {
      lost = true;
    }
    return !lost;
  };
  return (teamName) => {
    if (!current()) return false;
    try {
      const owner = original[1];
      const facts = [
        owner.readStoppedTeamImportRuntimeFacts(teamName),
        owner.readStoppedTeamImportLifecycleFacts(teamName),
        owner.readStoppedTeamImportDeliveryFacts(teamName),
        owner.readStoppedTeamImportStopFacts(teamName),
      ];
      if (
        facts.some(
          (row) =>
            !row ||
            typeof row !== 'object' ||
            Array.isArray(row) ||
            Object.keys(row).length === 0 ||
            Object.values(row).some((value) => !Number.isSafeInteger(value) || value < 0)
        )
      )
        return false;
      const stop = facts[3];
      const busy = owner.hasTeamOperationInProgress(teamName);
      if (typeof busy !== 'boolean' || !Number.isSafeInteger(stop.rosterMutation) || !current())
        return false;
      // A configuration edit holds the roster lock too. Native lifecycle/Stop owners retain
      // their separate facts or non-roster operation lock through their synchronous event.
      if (
        // Waiting for a cross-team reply observes history; it does not own a native
        // producer. Actual runtime, lifecycle and delivery ownership still qualify.
        facts
          .slice(0, 3)
          .some((row, index) =>
            Object.entries(row).some(
              ([name, value]) => value > 0 && !(index === 0 && name === 'crossTeamReplies')
            )
          ) ||
        Object.entries(stop).some(([name, value]) => name !== 'rosterMutation' && value > 0) ||
        (busy && stop.rosterMutation === 0)
      )
        return true;
      const scope = readOriginalRuntimeScope();
      if (
        !scope ||
        scope.teamName !== teamName ||
        (scope.operation !== 'launch' && scope.operation !== 'roster')
      )
        return false;
      const source = captureLegacyStoppedSource(teamName, context.id, current);
      const sameSource = retainedLegacySourceOperationKey(source) === scope.sourceKey;
      scope.assertCurrent();
      return sameSource && current();
    } catch {
      return false;
    }
  };
}

/** The original live feature, rather than a same-name replacement, owns this Stop closure. */
export function captureDesktopNativeStopWorkSyncFence(
  read: () => Pick<MemberWorkSyncFeatureFacade, 'captureNativeStopFence'> | null,
  teamName: string
) {
  const original = read();
  if (!original) return null;
  const teamsRoot = getTeamsBasePath();
  const fence = original.captureNativeStopFence(teamName);
  const assertCurrent = () => {
    if (read() !== original || getTeamsBasePath() !== teamsRoot)
      throw new Error('Original native Stop WorkSync owner changed');
  };
  return Object.freeze({
    async drain() {
      assertCurrent();
      await fence.drain();
      assertCurrent();
    },
    assertDrained() {
      assertCurrent();
      fence.assertDrained();
    },
    release: () => fence.release(),
  });
}
