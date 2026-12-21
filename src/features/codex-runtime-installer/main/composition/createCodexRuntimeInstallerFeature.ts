import { GetCodexRuntimeStatusUseCase } from '../../core/application/use-cases/GetCodexRuntimeStatusUseCase';
import { InstallCodexRuntimeUseCase } from '../../core/application/use-cases/InstallCodexRuntimeUseCase';
import { CapturedCodexRuntimeInstaller } from '../application/CapturedCodexRuntimeInstaller';
import { PackageOnlyCodexRuntimeInstaller } from '../application/PackageOnlyCodexRuntimeInstaller';
import {
  CodexRuntimeInstallerService,
  type CodexRuntimeInstallerServiceDependencies,
} from '../infrastructure/CodexRuntimeInstallerService';

import type { CapturedCodexInstallRequest } from '../application/CapturedCodexRuntimeInstaller';
import type { PackageOnlyCodexInstallRequest } from '../application/PackageOnlyCodexRuntimeInstaller';
import type { CodexRuntimeStatus } from '@features/codex-runtime-installer/contracts';
import type { BrowserWindow } from 'electron';

export type CodexRuntimeInstallRequest =
  | CapturedCodexInstallRequest
  | PackageOnlyCodexInstallRequest;

export interface CodexRuntimeInstallerFeatureFacade {
  getStatus: (captured?: CodexRuntimeInstallRequest) => Promise<CodexRuntimeStatus>;
  install: (captured?: CodexRuntimeInstallRequest) => Promise<CodexRuntimeStatus>;
  invalidateStatus: (captured?: CodexRuntimeInstallRequest) => void | Promise<void>;
  setMainWindow: (window: BrowserWindow | null) => void;
}

async function capturedResult<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (cause) {
    throw new Error('The original Codex runtime selection could not be confirmed.', { cause });
  }
}

export function createCodexRuntimeInstallerFeature(
  dependencies: CodexRuntimeInstallerServiceDependencies = {}
): CodexRuntimeInstallerFeatureFacade {
  const service = new CodexRuntimeInstallerService(dependencies);
  const getStatusUseCase = new GetCodexRuntimeStatusUseCase(service);
  const installUseCase = new InstallCodexRuntimeUseCase(service);
  const capturedInstaller = new CapturedCodexRuntimeInstaller(service);
  const packageOnlyInstaller = new PackageOnlyCodexRuntimeInstaller(service);

  return {
    getStatus: (captured) =>
      captured
        ? capturedResult(async () => {
            const branch = 'sources' in captured ? 'captured' : 'package-only';
            try {
              return await ('sources' in captured
                ? capturedInstaller.getStatus(captured)
                : packageOnlyInstaller.getStatus(captured));
            } catch (error) {
              if (process.env.LEGACY_DESKTOP_TEST_CODEX_STATUS_DIAGNOSTIC === '1') {
                try {
                  console.error(JSON.stringify({ kind: 'TEST_CODEX_STATUS_BRANCH', branch }));
                } catch { /* Diagnostics cannot change the original failure. */ }
              }
              throw error;
            }
          })
        : getStatusUseCase.execute(),
    install: (captured) =>
      captured
        ? capturedResult(() =>
            'sources' in captured
              ? capturedInstaller.install(captured)
              : packageOnlyInstaller.install(captured)
          )
        : installUseCase.execute(),
    invalidateStatus: (captured) => {
      if (captured && !('sources' in captured)) {
        packageOnlyInstaller.invalidateStatus(captured);
        return;
      }
      if (captured)
        return capturedResult(() => capturedInstaller.selectInstalled(captured)).then(
          () => undefined
        );
      service.invalidateStatusCache();
    },
    setMainWindow: (window) => {
      service.setMainWindow(window);
    },
  };
}
