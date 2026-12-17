import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildAndStageBroker } from '../build/buildOwnedProcessBroker.ts';

/** Build the existing scoped product broker alongside the ordinary Host resources. */
export async function stageWindowsBroker(
  target = `${process.platform}-${process.arch}`,
  cmakeExecutable?: string
): Promise<void> {
  if (!target.startsWith('win32-')) return;
  const arch = target.slice('win32-'.length);
  if (process.platform !== 'win32' || (arch !== 'x64' && arch !== 'arm64'))
    throw new Error('Windows Host broker requires a Windows SDK/MSVC build host');
  let cmake = cmakeExecutable;
  if (cmake === undefined) {
    const systemRoot = process.env.SystemRoot;
    if (!systemRoot || !win32.isAbsolute(systemRoot))
      throw new Error('Windows build SystemRoot unavailable');
    cmake = execFileSync(win32.join(systemRoot, 'System32', 'where.exe'), ['cmake.exe'], {
      encoding: 'utf8',
      timeout: 10_000,
      maxBuffer: 8192,
      windowsHide: true,
    })
      .trim()
      .split(/\r?\n/u)[0];
  }
  if (!cmake || !win32.isAbsolute(cmake)) throw new Error('Installed cmake.exe unavailable');
  const repository = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
  const stage = join(repository, 'resources', 'legacy-agent-host', 'windows-retry-custody');
  const build = join(repository, '.legacy-host-download', 'windows-broker-build', arch);
  buildAndStageBroker(repository, arch, build, stage, realpathSync(cmake), 'service-scopes-v1');
  // Ordinary development imports this module before its first Host build.
  const { verifyStagedBroker } = await import('@agent-teams/legacy-agent-host/owned-process');
  verifyStagedBroker(join(stage, 'owned-process-broker.exe'), arch, 'service-scopes-v1');
}

// CI stages the broker before a timed Electron startup, so dev:mcp only reuses the build.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length > 2) {
    throw new Error('Usage: node scripts/legacy-agent-host/stage-windows-broker.ts');
  }
  await stageWindowsBroker();
}
