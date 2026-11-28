import { join } from 'node:path';

import { captureExtensionReadRoots, captureExtensionRoots } from '../management/captureExtensionRoots.js';
import { managementDigest } from '../management/identity.js';
import { captureNativeClaudeFile } from './captureNativeClaudeFile.js';

import type { CapturedExtensionRootPaths, ExtensionManagementIdentity, ExtensionRootSelection } from '../management/captureExtensionRoots.js';
import type { ClaudeManagementProfile } from '../management/profile.js';

/** Exact native mutable target, separate from intentionally arbitrary runtime MCP snapshot sources. */
export function captureNativeExtensionTarget(
  profileValue: ClaudeManagementProfile,
  selectionValue: ExtensionRootSelection,
  assertOwner: () => void,
  identity: ExtensionManagementIdentity
) {
  const { roots, nativeFile, userPlugins, assertCurrent } = captureNativePaths(
    profileValue, selectionValue, assertOwner,
    (profile, selection, current) => captureExtensionRoots(profile, selection, current, identity)
  );
  return Object.freeze({
    ...roots,
    targetId: managementDigest({
      roots: roots.targetId,
      nativeFile: nativeFile?.path,
      userPlugins: userPlugins?.targetId,
    }),
    nativeUserConfigPath: nativeFile?.path,
    assertCurrent,
  });
}

/** Hash-free native file observation; it carries no mutation target or management grant. */
export function captureNativeExtensionReadPaths(
  profile: ClaudeManagementProfile,
  selection: ExtensionRootSelection,
  assertOwner: () => void
) {
  const { roots, nativeFile, assertCurrent } = captureNativePaths(
    profile, selection, assertOwner, captureExtensionReadRoots
  );
  return Object.freeze({ ...roots, nativeUserConfigPath: nativeFile?.path, assertCurrent });
}

function captureNativePaths<Roots extends CapturedExtensionRootPaths>(
  profileValue: ClaudeManagementProfile,
  selectionValue: ExtensionRootSelection,
  assertOwner: () => void,
  captureRoots: (profile: ClaudeManagementProfile, selection: ExtensionRootSelection, current: () => void) => Roots
) {
  const profile = structuredClone(profileValue),
    selection = structuredClone(selectionValue);
  const roots = captureRoots(profile, selection, assertOwner);
  const nativeFile =
    selection.panel === 'mcp'
      ? captureNativeClaudeFile(profile, () => roots.assertCurrent())
      : undefined;
  const userPlugins =
    selection.panel === 'plugins'
      ? captureRoots(profile, { panel: 'plugins', scope: 'user' }, assertOwner)
      : undefined;
  const config =
    profile.environment.CLAUDE_CONFIG_DIR ?? join(profile.environment.HOME!, '.claude');
  const assertCurrent = () => {
    roots.assertCurrent();
    nativeFile?.assertCurrent();
    userPlugins?.assertCurrent();
    if (selection.panel === 'mcp' && roots.projectRoot)
      roots.assertDescendant(join(roots.projectRoot, '.mcp.json'));
    if (userPlugins) {
      userPlugins.assertDescendant(join(config, 'plugins', 'installed_plugins.json'));
      userPlugins.assertDescendant(join(config, 'settings.json'));
      if (roots.projectRoot)
        roots.assertDescendant(
          join(
            roots.rootPath,
            selection.scope === 'local' ? 'settings.local.json' : 'settings.json'
          )
        );
    }
  };
  assertCurrent();
  return { roots, nativeFile, userPlugins, assertCurrent };
}
