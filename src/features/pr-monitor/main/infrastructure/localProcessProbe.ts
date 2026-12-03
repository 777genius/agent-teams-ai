import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

/** Fixed executable/argv owned by native adapters; no renderer inputs or shell. */
export async function localProcessProbe(
  executable: string,
  args: readonly string[],
  signal: AbortSignal,
  maxBuffer = 1024 * 1024
): Promise<string> {
  signal.throwIfAborted();
  const result = await exec(executable, [...args], {
    signal,
    timeout: 6_000,
    maxBuffer,
    windowsHide: true,
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
  });
  signal.throwIfAborted();
  return result.stdout;
}

export function containingProcessRoot(cwd: string, roots: readonly string[]): string | undefined {
  const paths = /^[A-Za-z]:[\\/]/.test(cwd) ? path.win32 : path;
  return [...roots]
    .sort((a, b) => b.length - a.length)
    .find((root) => {
      const relative = paths.relative(root, cwd);
      return (
        relative === '' ||
        (!relative.startsWith(`..${paths.sep}`) && relative !== '..' && !paths.isAbsolute(relative))
      );
    });
}
