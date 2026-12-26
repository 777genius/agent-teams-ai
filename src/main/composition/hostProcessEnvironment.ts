import { posix, win32 } from 'node:path';

import { buildMergedCliPath } from '../utils/cliPathMerge';
import { ensureWindowsSpawnBaseDirEnv } from '../utils/cliProcessDefaults';
import { createManagedGitEnv } from '../utils/managedGit';

export interface HostProcessEnvironmentInput {
  home: string;
  tmp: string;
  path: string;
  platform?: NodeJS.Platform;
  env?: Readonly<Record<string, string | undefined>>;
}

function windowsValue(env: Readonly<Record<string, string | undefined>>, name: string) {
  return Object.entries(env).find(([key]) => key.toUpperCase() === name.toUpperCase())?.[1];
}

export function hostProcessPath(
  node: string,
  platform = process.platform,
  env = process.env,
  resolvedToolPath = platform === 'win32' ? '' : buildMergedCliPath()
): string {
  if (platform !== 'win32') {
    const directories = [
      posix.dirname(node),
      ...resolvedToolPath.split(posix.delimiter),
      ...(env.PATH ?? '').split(posix.delimiter),
      '/usr/bin',
      '/bin',
    ];
    return [
      ...new Set(directories.filter((dir) => posix.isAbsolute(dir) && !dir.includes('\0'))),
    ].join(posix.delimiter);
  }
  return [win32.dirname(node), windowsValue(env, 'PATH')].filter(Boolean).join(';');
}

/** Capture OS/tool directories only. Provider routing and credentials belong to their own owner. */
export function hostProcessEnvironment(input: HostProcessEnvironmentInput): Record<string, string> {
  const platform = input.platform ?? process.platform;
  const base = { HOME: input.home, TMPDIR: input.tmp, PATH: input.path };
  if (platform !== 'win32') return { ...base, SHELL: '/bin/sh' };
  const source = input.env ?? process.env;
  const systemRoot = windowsValue(source, 'SystemRoot');
  const command =
    windowsValue(source, 'ComSpec') ??
    (systemRoot && win32.join(systemRoot, 'System32', 'cmd.exe'));
  if (
    !systemRoot ||
    !command ||
    !win32.isAbsolute(systemRoot) ||
    !win32.isAbsolute(command) ||
    systemRoot.includes('\0') ||
    command.includes('\0')
  )
    throw new Error('Windows Host OS environment unavailable');
  const environment = ensureWindowsSpawnBaseDirEnv(
    {
      ...base,
      USERPROFILE: input.home,
      SystemRoot: systemRoot,
      WINDIR: systemRoot,
      ComSpec: command,
      TEMP: input.tmp,
      TMP: input.tmp,
      PATHEXT: windowsValue(source, 'PATHEXT') ?? '.COM;.EXE;.BAT;.CMD',
    },
    { platform, processEnv: source, homedir: () => input.home, tmpdir: () => input.tmp }
  );
  return Object.fromEntries(
    Object.entries(createManagedGitEnv(environment, { platform })).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string'
    )
  );
}
