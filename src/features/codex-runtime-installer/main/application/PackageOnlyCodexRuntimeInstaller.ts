import { isQualifiedCodexVersion } from '@agent-teams/legacy-agent-host/runtime-sources';
import { execCli } from '@main/utils/childProcess';
import { buildEnrichedEnv } from '@main/utils/cliEnv';
import { getCachedShellEnv } from '@main/utils/shellEnv';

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

function reportedCodexVersion(raw: string | null | undefined): string | null {
  return raw?.trim().split(/\s+/).filter(Boolean).at(-1) ?? null;
}

/** Stages a managed package without manufacturing a source in the running Host. */
export class PackageOnlyCodexRuntimeInstaller {
  constructor(private readonly native: NativeInstaller) {}

  private status(status: CodexRuntimeStatus): CodexRuntimeStatus {
    if (!status.installed || status.state !== 'ready') return status;
    const version = reportedCodexVersion(status.version);
    if (!version || !isQualifiedCodexVersion(version))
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

  private async unsupportedOverride(): Promise<string | null> {
    const overrides = [
      process.env.CODEX_CLI_PATH?.trim(),
      getCachedShellEnv()?.CODEX_CLI_PATH?.trim(),
    ].filter(
      (value, index, values): value is string => Boolean(value) && values.indexOf(value) === index
    );
    for (const override of overrides) {
      try {
        const result = await execCli(override, ['--version'], {
          env: buildEnrichedEnv(override),
          timeout: 15_000,
          windowsHide: true,
        });
        const version = reportedCodexVersion(result.stdout);
        if (version && !isQualifiedCodexVersion(version)) return override;
      } catch {
        // An unlaunchable override cannot shadow the verified managed package after restart.
      }
    }
    return null;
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
    request.resolver.assertCurrent();
    const unsupported = await this.unsupportedOverride();
    const status = await this.checked(request, () => this.native.getStatus());
    if (!unsupported) return this.status(status);
    return {
      ...status,
      state: 'failed',
      needsRestart: false,
      updateAvailable: false,
      error:
        'The selected CODEX_CLI_PATH points to an unsupported Codex version. Remove or correct the override before using Codex in teams.',
    };
  }

  async install(request: PackageOnlyCodexInstallRequest): Promise<CodexRuntimeStatus> {
    if (await this.unsupportedOverride()) {
      throw new Error(
        'The selected CODEX_CLI_PATH points to an unsupported Codex version. Remove or correct the override before installing the managed team runtime.'
      );
    }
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
