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
  feature: Pick<
    DesktopBackendFeature,
    | 'runtimeInstallationMode'
    | 'captureRuntimeSources'
    | 'captureOpenCodeReadAccount'
    | 'initializeFirstSelection'
  >,
  context: { contextId: string; isCurrent(): boolean },
  current: (() => boolean) | null,
  runtimeId: 'opencode' | 'codex',
  options?: OpenCodeRuntimeStatusRequestOptions
) {
  const isCurrent = () => current?.() === true && context.isCurrent();
  if (!isCurrent()) throw new Error('Runtime installation sender is unavailable');
  const projectPath = options?.projectPath ?? null;
  const token = options?.connectionContextToken;
  // A selected account/project must retain its captured source authority. Neither
  // a missing source nor a stale selection permits unscoped package acquisition.
  const mode =
    projectPath !== null || token !== undefined
      ? 'captured'
      : await feature.runtimeInstallationMode(context.contextId, runtimeId, { isCurrent });
  if (!isCurrent()) throw new Error('Runtime installation context changed');
  if (mode === 'support-only') return { kind: 'support-only' as const, isCurrent };
  if (mode === 'package-only')
    return {
      kind: 'package-only' as const,
      isCurrent,
      ...(runtimeId === 'opencode'
        ? { initializeFirstSelection: () => feature.initializeFirstSelection({ isCurrent }) }
        : {}),
    };
  // Without an explicit account, status, Refresh and Install all act on the account the global
  // status shows (the sole one, or the read default among several); never another account.
  const readAccount = async () => {
    if (token !== undefined || runtimeId !== 'opencode') return token;
    const selected = await feature.captureOpenCodeReadAccount(context.contextId, projectPath, {
      isCurrent,
    });
    if (!isCurrent()) throw new Error('Runtime installation context changed');
    return selected;
  };
  const captureSources = async () => {
    if (!isCurrent()) throw new Error('Runtime installation context changed');
    const account = await readAccount();
    const sources = await feature.captureRuntimeSources(
      context.contextId,
      projectPath,
      runtimeId,
      { isCurrent },
      account
    );
    if (!isCurrent()) throw new Error('Runtime installation context changed');
    return sources;
  };
  return { kind: 'captured' as const, captureSources, readAccount, isCurrent };
}
