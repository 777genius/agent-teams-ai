import type { DesktopBackendFeature } from '@features/agent-backend/main';
import type { OpenCodeRuntimeStatusRequestOptions } from '@shared/types';

/** Existing configured-source callers retain exactly their sender/context and capture guard. */
export function captureRuntimeSource(
  feature: Pick<DesktopBackendFeature, 'captureRuntimeSources'>,
  context: { contextId: string; isCurrent(): boolean },
  current: (() => boolean) | null,
  runtimeId: 'opencode' | 'codex',
  captureGuard?: (isCurrent: () => boolean) => void,
  options?: OpenCodeRuntimeStatusRequestOptions
) {
  const isCurrent = () => current?.() === true && context.isCurrent();
  if (!isCurrent()) throw new Error('Runtime installation sender is unavailable');
  captureGuard?.(isCurrent);
  return feature.captureRuntimeSources(
    context.contextId,
    options?.projectPath ?? null,
    runtimeId,
    { isCurrent },
    options?.connectionContextToken
  );
}

/** Retain one sender, context and Host generation for acquisition; no replacement on source failure. */
export async function captureRuntimeInstallation(
  feature: Pick<DesktopBackendFeature, 'runtimeInstallationMode' | 'captureRuntimeSources'>,
  context: { contextId: string; isCurrent(): boolean },
  current: (() => boolean) | null,
  runtimeId: 'opencode' | 'codex'
) {
  const isCurrent = () => current?.() === true && context.isCurrent();
  if (!isCurrent()) throw new Error('Runtime installation sender is unavailable');
  const mode = await feature.runtimeInstallationMode(context.contextId, runtimeId, { isCurrent });
  if (!isCurrent()) throw new Error('Runtime installation context changed');
  if (mode === 'support-only') return { kind: 'support-only' as const, isCurrent };
  if (mode === 'package-only') return { kind: 'package-only' as const, isCurrent };
  const captureSources = async () => {
    if (!isCurrent()) throw new Error('Runtime installation context changed');
    const sources = await feature.captureRuntimeSources(context.contextId, null, runtimeId, {
      isCurrent,
    });
    if (!isCurrent()) throw new Error('Runtime installation context changed');
    return sources;
  };
  return { kind: 'captured' as const, captureSources, isCurrent };
}
