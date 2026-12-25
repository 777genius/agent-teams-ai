import type { BackendHandle } from '../../contracts';
import type { BackendConnectionSnapshot } from '../../contracts/connections';
import type { BackendOwnerRef } from '../application/backendBinding';
import type { BackendOwnerRouter, CapturedBackendOwner } from '../application/BackendOwnerRouter';
import type {
  DesktopBackendDescriptor,
  RetainedDesktopBackendDescriptor,
} from '../infrastructure/loadDesktopBackendDescriptor';
import type { captureHostPromptSuggestions } from './captureHostPromptSuggestions';
import type { DesktopBackendFeatureOptions } from './DesktopBackendOptions';
import type { TeamRegistryRecord } from '@agent-teams/legacy-agent-host/team-registry/contracts';

/** Getter-backed feature state shared by composition helpers; never a cached authority snapshot. */
export interface DesktopBackendCompositionContext {
  readonly sealed: boolean;
  readonly state: BackendConnectionSnapshot['state'];
  readonly router: BackendOwnerRouter | undefined;
  readonly descriptor: DesktopBackendDescriptor | undefined;
  readonly retainedDescriptor: RetainedDesktopBackendDescriptor | undefined;
  readonly clients: Map<string, CapturedBackendOwner>;
  readonly options: DesktopBackendFeatureOptions;
  readonly hostClientOptions: ReturnType<typeof captureHostPromptSuggestions>;
  initialize(): Promise<void>;
  definitions(): readonly DesktopBackendDescriptor['handles'][number][];
  authorizeHandle(contextId: string, handle: BackendHandle): boolean;
}

/** Translate an observed registry record without retaining mutable product fields. */
export function projectDesktopRegistryHandle(
  record: TeamRegistryRecord,
  owner: BackendOwnerRef,
  contextId: string
): DesktopBackendDescriptor['handles'][number] {
  return {
    handleId: record.binding.handleId,
    owner,
    contextId,
    label: record.displayName || record.teamName,
    ...(record.projectContextMode ? { projectContextMode: record.projectContextMode } : {}),
    ...(record.projectContext
      ? {
          projectContext: {
            logicalHandleId: record.projectContext.logicalHandleId,
            projectPath: record.projectContext.projectPath,
            workContextId: record.projectContext.workContextId,
          },
        }
      : {}),
    ...(record.importedFrom ? { importedFrom: record.importedFrom } : {}),
    members: record.members,
    scope: record.binding.scope,
  };
}
