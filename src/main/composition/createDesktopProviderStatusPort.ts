import { getLatestQualifiedOpenCodeV2Version } from '@features/opencode-compatibility';
import { createCapturedRuntimeProviderStatusClient } from '@features/runtime-provider-management/main';
import { getOpenCodeRuntimePlatformCandidates } from '@main/services/infrastructure/OpenCodeRuntimeInstallerService';
import { resolveLatestOpenCodeVersion } from '@main/services/infrastructure/openCodeRuntimeLatestVersion';

import type { DesktopBackendFeature } from '@features/agent-backend/main';

/**
 * Existing provider status composition; the shell retains sender/context authority. Reads are
 * read-only, so a tokenless OpenCode read follows the profile's default account instead of
 * refusing when several accounts are connected.
 */
export function createDesktopProviderStatusPort(options: {
  feature: Pick<
    DesktopBackendFeature,
    | 'captureProviderManagement'
    | 'captureRuntimeSources'
    | 'captureOpenCodeReadAccount'
    | 'readRuntimeHealth'
  >;
  captureSelection(): { contextId: string; isCurrent(): boolean };
  isCurrent(): boolean;
}) {
  const capture =
    (runtimeId?: 'claude' | 'codex') =>
    async (
      projectPath: string | null,
      isCurrent?: () => boolean,
      connectionContextToken?: string
    ) => {
      const context = options.captureSelection();
      const guard = {
        isCurrent: () => options.isCurrent() && context.isCurrent() && (isCurrent?.() ?? true),
      };
      return options.feature.captureProviderManagement(
        context.contextId,
        projectPath,
        guard,
        runtimeId,
        connectionContextToken ??
          (runtimeId
            ? undefined
            : await options.feature.captureOpenCodeReadAccount(
                context.contextId,
                projectPath,
                guard
              ))
      );
    };
  return createCapturedRuntimeProviderStatusClient({
    capture: capture(),
    captureClaude: capture('claude'),
    captureCodex: capture('codex'),
    resolveLatestOpenCodeVersion: (version) =>
      resolveLatestOpenCodeVersion(
        version,
        getOpenCodeRuntimePlatformCandidates(),
        'captured-host'
      ),
    qualifiedOpenCodeV2Version: getLatestQualifiedOpenCodeV2Version(process.platform, process.arch),
    captureSources: async (input = {}) => {
      const context = options.captureSelection();
      const projectPath = input.projectPath ?? null;
      const guard = { isCurrent: () => options.isCurrent() && context.isCurrent() };
      return options.feature.captureRuntimeSources(
        context.contextId,
        projectPath,
        'opencode',
        guard,
        input.connectionContextToken ??
          (await options.feature.captureOpenCodeReadAccount(context.contextId, projectPath, guard))
      );
    },
    captureGuard: () => {
      const context = options.captureSelection();
      return () => options.isCurrent() && context.isCurrent();
    },
    readHealth: () => {
      const context = options.captureSelection();
      return options.feature.readRuntimeHealth(context.contextId, {
        isCurrent: () => options.isCurrent() && context.isCurrent(),
      });
    },
  });
}
