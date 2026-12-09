import { promises as fs } from 'node:fs';

import {
  classifyNativeVersion,
  getOpenCodeV2EngineVersion,
} from '@features/opencode-compatibility';

import type { OpenCodeRuntimeStatus } from '@shared/types';

/** Package-only repair retains the exact selected native file and never publishes a Host source. */
export async function repairDesktopOpenCodeSupport(
  readNative: () => Promise<OpenCodeRuntimeStatus>,
  readConfiguration: () => Promise<string>,
  installSupport: (version: string) => Promise<void>
): Promise<OpenCodeRuntimeStatus> {
  const capture = async () => {
    const status = await readNative();
    const native = classifyNativeVersion(status.version ?? '');
    if (
      !status.installed ||
      !status.binaryPath ||
      native.kind !== 'recognized' ||
      native.generation !== 'v2' ||
      !native.productionEligible ||
      !getOpenCodeV2EngineVersion(native.version)
    )
      throw new Error('OpenCode support repair requires a verified qualified V2 installation');
    const path = await fs.realpath(status.binaryPath);
    const stat = await fs.lstat(path, { bigint: true });
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('OpenCode installation changed');
    const identity = JSON.stringify({
      path,
      selectedPath: status.binaryPath,
      version: native.version,
      source: status.source,
      dev: String(stat.dev),
      ino: String(stat.ino),
      size: String(stat.size),
      mtime: String(stat.mtimeNs),
      ctime: String(stat.ctimeNs),
    });
    return { status, identity, version: native.version };
  };
  const configuration = await readConfiguration();
  const original = await capture();
  if (configuration !== (await readConfiguration())) throw new Error('OpenCode selection changed');
  await installSupport(original.version);
  const current = await capture();
  if (current.identity !== original.identity || configuration !== (await readConfiguration()))
    throw new Error('OpenCode selection changed during support repair; restart before retrying');
  if (current.status.v2Support !== 'ready')
    throw new Error('OpenCode support repair could not be verified');
  return current.status;
}
