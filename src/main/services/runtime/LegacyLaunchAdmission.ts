import { AsyncLocalStorage } from 'node:async_hooks';

type LaunchAdmission = <T>(
  teamName: string,
  operation: (assertCurrent: () => void) => Promise<T>
) => Promise<T>;

const launchCurrent = new AsyncLocalStorage<() => void>();
let launchAdmission: LaunchAdmission = (_teamName, operation) => operation(() => {});

/** Installed by Main, including calls through direct legacy service APIs. */
export function configureLegacyLaunchAdmission(admission: LaunchAdmission): void {
  launchAdmission = admission;
}

export function withLegacyLaunchAdmission<T>(
  teamName: string,
  operation: (assertCurrent: () => void) => Promise<T>
): Promise<T> {
  return launchAdmission(teamName, (assertCurrent) =>
    launchCurrent.run(assertCurrent, () => operation(assertCurrent))
  );
}

/** Child processes started inside an admitted legacy Launch stop once its admission is stale. */
export function assertLegacyLaunchAdmissionCurrent(): void {
  launchCurrent.getStore()?.();
}
