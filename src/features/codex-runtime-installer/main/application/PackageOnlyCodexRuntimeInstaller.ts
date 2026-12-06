import { isQualifiedCodexVersion } from '@agent-teams/legacy-agent-host/runtime-sources';
import { normalizeVersion } from '@shared/utils/version';

import type { CodexRuntimeInstallerService } from '../infrastructure/CodexRuntimeInstallerService';
import type { CodexRuntimeStatus } from '@features/codex-runtime-installer/contracts';
import type { CapturedCodexResolver } from '@main/services/infrastructure/codexAppServer/CodexBinaryResolver';

export interface PackageOnlyCodexInstallRequest {
  readonly kind: 'package-only';
  readonly resolver: CapturedCodexResolver;
}

type NativeInstaller = Pick<
  CodexRuntimeInstallerService,
  'getStatus' | 'installCaptured' | 'publishCapturedStatus' | 'invalidateStatusCache'
>;

/** Stages a managed package without manufacturing a source in the running Host. */
export class PackageOnlyCodexRuntimeInstaller {
  constructor(private readonly native: NativeInstaller) {}

  private status(status: CodexRuntimeStatus): CodexRuntimeStatus {
    if (!status.installed || status.state !== 'ready') return status;
    if (!status.version || !isQualifiedCodexVersion(normalizeVersion(status.version)))
      return {
        ...status,
        state: 'failed',
        updateAvailable: status.latestVersion !== null,
        error:
          'This Codex version is not supported for teams. Install the supported version to continue.',
      };
    const detail = 'Codex is installed locally. Restart the app to make it available for teams.';
    return {
      ...status,
      needsRestart: true,
      state: 'failed',
      updateAvailable: false,
      error: detail,
      progress: { phase: 'failed', detail },
    };
  }

  private async checked<T>(request: PackageOnlyCodexInstallRequest, work: () => Promise<T>) {
    request.resolver.assertCurrent();
    try {
      return await work();
    } finally {
      request.resolver.assertCurrent();
    }
  }

  async getStatus(request: PackageOnlyCodexInstallRequest): Promise<CodexRuntimeStatus> {
    return this.status(await this.checked(request, () => this.native.getStatus()));
  }

  async install(request: PackageOnlyCodexInstallRequest): Promise<CodexRuntimeStatus> {
    const result = await this.checked(request, () =>
      this.native.installCaptured({
        assertCurrent: request.resolver.assertCurrent,
        acceptAcquired: request.resolver.acceptAcquired,
        onProgress: (status) => {
          request.resolver.assertCurrent();
          this.native.publishCapturedStatus(this.status(status));
        },
      })
    );
    return this.status(result.status);
  }

  invalidateStatus(request: PackageOnlyCodexInstallRequest): void {
    request.resolver.assertCurrent();
    this.native.invalidateStatusCache();
    request.resolver.assertCurrent();
  }
}
