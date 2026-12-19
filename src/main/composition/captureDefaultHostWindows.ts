import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

import { verifyStagedBroker } from '@agent-teams/legacy-agent-host/owned-process';

import type { HostProfileFacts } from './buildHostProfile';

/** The original product-delivery broker; no environment, renderer or PATH selection. */
export function captureDefaultHostWindows(
  resourceRoot: string,
  platform: NodeJS.Platform,
  arch: string
): HostProfileFacts['windowsBroker'] {
  if (platform !== 'win32') return undefined;
  if (arch !== 'x64' && arch !== 'arm64') throw new Error('Unsupported Windows Host architecture');
  const path = realpathSync(
    join(resourceRoot, 'legacy-agent-host', 'windows-retry-custody', 'owned-process-broker.exe')
  );
  verifyStagedBroker(path, arch, 'service-scopes-v1');
  return {
    path,
    sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
    arch,
    protocol: 1,
    capability: 'service-scopes-v1',
  };
}
