import { constants, promises as fs } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

import { getOptionalElectronMain } from '@main/utils/optionalElectronMain';

interface BuiltinClaudeLocation {
  appRoot: string;
  packaged: boolean;
  platform: NodeJS.Platform;
  arch: string;
  /** Existing startup selection supplies its exact Host entry before profile publication. */
  hostEntryPath?: string;
}

interface PackageInfo {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  os?: string[];
  cpu?: string[];
}

function within(root: string, selected: string): boolean {
  const path = relative(root, selected);
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`));
}

async function manifest(root: string): Promise<PackageInfo> {
  return JSON.parse(await fs.readFile(join(root, 'package.json'), 'utf8')) as PackageInfo;
}

/** Node's finite dependency search supports pnpm and relocated closure links without loading code. */
async function dependency(root: string, name: string, boundary: string) {
  const require = createRequire(join(root, 'package.json'));
  for (const search of require.resolve.paths(name) ?? []) {
    let selected: string;
    try {
      selected = await fs.realpath(join(search, name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    if (!within(boundary, selected)) throw new Error('Dependency outside app closure');
    const info = await manifest(selected);
    if (info.name !== name) throw new Error('Dependency identity changed');
    return { root: selected, info };
  }
  throw new Error('App dependency unavailable');
}

/** Follow the shipped Host dependency graph, including the packaged staged closure. No PATH lookup. */
export async function resolveBuiltinClaudeBinary(location?: BuiltinClaudeLocation): Promise<{
  path: string;
  sdkVersion: string;
} | null> {
  const app = getOptionalElectronMain()?.app;
  const selected = location ?? {
    appRoot: app?.isPackaged ? process.resourcesPath : (app?.getAppPath() ?? process.cwd()),
    packaged: app?.isPackaged === true,
    platform: process.platform,
    arch: process.arch,
  };
  try {
    if (
      !['darwin', 'linux', 'win32'].includes(selected.platform) ||
      !['arm64', 'x64'].includes(selected.arch)
    )
      return null;
    const appRoot = await fs.realpath(selected.appRoot);
    const host = await fs.realpath(
      selected.hostEntryPath
        ? dirname(dirname(await fs.realpath(selected.hostEntryPath)))
        : selected.packaged
          ? join(appRoot, 'legacy-agent-host', 'host', 'packages', '0000')
          : join(appRoot, 'packages', 'legacy-agent-host')
    );
    if (!within(appRoot, host) || (await manifest(host)).name !== '@agent-teams/legacy-agent-host')
      return null;
    const provider = await dependency(host, '@agent-teams/provider-implementations', appRoot);
    const sdk = await dependency(provider.root, '@anthropic-ai/claude-agent-sdk', appRoot);
    const version = sdk.info.version;
    if (!version || provider.info.dependencies?.['@anthropic-ai/claude-agent-sdk'] !== version)
      return null;
    const nativeName = `@anthropic-ai/claude-agent-sdk-${selected.platform}-${selected.arch}`;
    if (sdk.info.optionalDependencies?.[nativeName] !== version) return null;
    const native = await dependency(sdk.root, nativeName, appRoot);
    if (
      native.info.version !== version ||
      !native.info.os?.includes(selected.platform) ||
      !native.info.cpu?.includes(selected.arch)
    )
      return null;
    const binary = await fs.realpath(
      join(native.root, selected.platform === 'win32' ? 'claude.exe' : 'claude')
    );
    const stat = await fs.stat(binary);
    if (!within(native.root, binary) || !stat.isFile()) return null;
    if (selected.platform !== 'win32') await fs.access(binary, constants.X_OK);
    return { path: binary, sdkVersion: version };
  } catch {
    return null;
  }
}
