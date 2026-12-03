import { readLinuxLocalProcesses, readMacLocalProcesses } from './unixLocalProcesses';
import { readWindowsLocalProcesses } from './windowsLocalProcesses';

import type { LocalProcessSource } from './localProcessTypes';

export function nativeLocalProcesses(
  platform: NodeJS.Platform = process.platform
): LocalProcessSource {
  return {
    async read(roots, parentSignal) {
      if (roots.length === 0 || parentSignal.aborted)
        return { processes: [], coverage: 'unavailable' };
      const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(8_000)]);
      try {
        if (platform === 'linux') return await readLinuxLocalProcesses(roots, signal);
        if (platform === 'darwin') return await readMacLocalProcesses(roots, signal);
        if (platform === 'win32') return await readWindowsLocalProcesses(roots, signal);
      } catch {
        // Fixed source failures contain native details; none are published or logged.
      }
      return { processes: [], coverage: 'unavailable' };
    },
  };
}
