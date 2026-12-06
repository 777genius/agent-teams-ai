import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/** Shared TEST environment for source preflight and packaged desktop. */
export async function prepareNativeDesktopEnvironment() {
  // Match the live proof wrapper's short Darwin root policy for nested sockets.
  const parent = process.platform === 'darwin' ? '/tmp' : os.tmpdir();
  const root = await realpath(await mkdtemp(path.join(parent, 'TEST-oc-')));
  const projectPath = path.join(root, 'TEST-project');
  const teamName = `test-opencode-${randomUUID()}`;
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    'PATH',
    'Path',
    'PATHEXT',
    'SystemRoot',
    'WINDIR',
    'COMSPEC',
    'DISPLAY',
    'XAUTHORITY',
    'LANG',
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const directories = {
    HOME: 'home',
    USERPROFILE: 'home',
    APPDATA: 'app-data',
    LOCALAPPDATA: 'local-data',
    XDG_CONFIG_HOME: 'config',
    XDG_DATA_HOME: 'data',
    XDG_CACHE_HOME: 'cache',
    XDG_STATE_HOME: 'state',
    XDG_RUNTIME_DIR: 'run',
    TMPDIR: 'tmp',
    TMP: 'tmp',
    TEMP: 'tmp',
    CLAUDE_CONFIG_DIR: 'claude-config',
    CLAUDE_MULTIMODEL_DATA_HOME: 'runtime-data',
    CLAUDE_MULTIMODEL_CACHE_HOME: 'runtime-cache',
    AGENT_TEAMS_ELECTRON_USER_DATA_DIR: 'user-data',
    AGENT_TEAMS_ELECTRON_CLAUDE_ROOT: 'claude',
  };
  for (const [key, relative] of Object.entries(directories)) env[key] = path.join(root, relative);
  await Promise.all(
    [...new Set(Object.values(env).filter((value) => value?.startsWith(root)))].map((directory) =>
      mkdir(directory!, { recursive: true, mode: 0o700 })
    )
  );
  // The plain V2 process has no private-ownership custody, so the TEST roots keep
  // the ACL they inherit from their temporary parent.
  await mkdir(projectPath, { mode: 0o700 });
  await writeFile(path.join(projectPath, '.opencode-e2e-test-project'), teamName + '\n', {
    mode: 0o600,
  });
  env.OPENCODE_DISABLE_AUTOUPDATE = '1';
  return { root, projectPath, teamName, env };
}

/** Remove only this retired TEST profile, including its immutable authority image directories. */
export async function removeDisposablePeerRoot(
  root: string,
  original: Pick<BigIntStats, 'dev' | 'ino' | 'uid'>,
  allowUnseal: boolean
): Promise<void> {
  const uid = process.getuid?.();
  if (uid === undefined) throw new Error('POSIX disposable peer TEST cleanup required');
  const assertOriginalRoot = async () => {
    const current = await lstat(root, { bigint: true });
    if (
      !/^TEST-oc-[a-zA-Z0-9]{6}$/.test(path.basename(root)) ||
      !current.isDirectory() ||
      current.uid !== BigInt(uid) ||
      current.dev !== original.dev ||
      current.ino !== original.ino ||
      current.uid !== original.uid ||
      (await realpath(root)) !== root
    )
      throw new Error('Original disposable peer TEST root changed');
  };
  const repaired = new Set<string>();
  for (;;) {
    await assertOriginalRoot();
    try {
      await rm(root, { recursive: true, force: true });
      return;
    } catch (error) {
      if (
        !allowUnseal ||
        !(error instanceof Error) ||
        !('code' in error) ||
        error.code !== 'EACCES' ||
        !('syscall' in error) ||
        (error.syscall !== 'unlink' && error.syscall !== 'rmdir') ||
        !('path' in error) ||
        typeof error.path !== 'string'
      )
        throw error;
      const relative = path.relative(root, error.path).split(path.sep);
      if (
        relative.length !== 9 ||
        relative[0] !== 'runtime-data' ||
        relative[1] !== 'opencode' ||
        relative[2] !== 'profiles' ||
        !/^scope-[a-f0-9]{64}$/.test(relative[3] ?? '') ||
        relative[4] !== 'host-authority' ||
        !/^[a-f0-9]{64}$/.test(relative[5] ?? '') ||
        relative[6] !== 'images' ||
        !/^[a-f0-9]{64}$/.test(relative[7] ?? '')
      )
        throw error;
      const image = path.dirname(error.path);
      if (repaired.size >= 64 || repaired.has(image) || (await realpath(image)) !== image)
        throw error;
      await assertOriginalRoot();
      const before = await lstat(image, { bigint: true });
      if (!before.isDirectory() || before.uid !== BigInt(uid) || (before.mode & 0o7777n) !== 0o500n)
        throw error;
      const fd = await open(
        image,
        constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW
      );
      try {
        const assertOriginalImage = async (mode: bigint) => {
          await assertOriginalRoot();
          const descriptor = await fd.stat({ bigint: true });
          const current = await lstat(image, { bigint: true });
          for (const value of [descriptor, current])
            if (
              !value.isDirectory() ||
              value.uid !== before.uid ||
              value.dev !== before.dev ||
              value.ino !== before.ino ||
              value.mode !== mode
            )
              throw error;
          if ((await realpath(image)) !== image) throw error;
          await assertOriginalRoot();
        };
        await assertOriginalImage(before.mode);
        await fd.chmod(0o700);
        await assertOriginalImage((before.mode & ~0o7777n) | 0o700n);
      } finally {
        await fd.close();
      }
      repaired.add(image);
    }
  }
}
