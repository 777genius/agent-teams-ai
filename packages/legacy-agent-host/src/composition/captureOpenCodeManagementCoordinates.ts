import { realpathSync, statSync } from 'node:fs';
import { OpenCodeManagementError } from '../adapters/providers/OpenCodeManagementHost.js';
import { managementDigest } from '../management/identity.js';
import type { OpenCodeManagementProfile } from '../management/profile.js';

export function captureOpenCodeManagementCoordinates(profile: OpenCodeManagementProfile) {
  const directories = Object.fromEntries(
    ['HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME'].map(key => {
      const path = profile.environment[key];
      if (!path || realpathSync(path) !== path)
        throw new OpenCodeManagementError('profile-changed');
      const stat = statSync(path);
      if (!stat.isDirectory()) throw new OpenCodeManagementError('profile-changed');
      return [key, { path, dev: stat.dev, ino: stat.ino }];
    })
  );
  return { directories, resourceId: managementDigest(directories.XDG_DATA_HOME) };
}
