import { execFile } from 'node:child_process';
import { lstat, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const validSha = (value: string) => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(value);

async function absent(file: string): Promise<boolean> {
  try {
    await lstat(file);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

/** Preview committed trees in a disposable bare repository. The registered
 * repository is only an object alternate; no source config, hooks, refs, or
 * index are used by merge-tree. Unsupported object layouts stay unknown.
 */
export async function previewCommittedMerge(input: {
  executable: string;
  env: NodeJS.ProcessEnv;
  commonDir: string;
  baseSha: string;
  headSha: string;
  signal: AbortSignal;
}): Promise<readonly string[] | null> {
  const { baseSha, headSha, signal } = input;
  let temporary: string | undefined;
  try {
    signal.throwIfAborted();
    if (!validSha(baseSha) || !validSha(headSha) || baseSha.length !== headSha.length) return null;
    const common = await realpath(input.commonDir);
    const objects = await realpath(path.join(common, 'objects'));
    if (path.relative(path.join(common, 'objects'), objects) !== '' || /[\r\n\0]/.test(objects))
      return null;
    if (
      !(await absent(path.join(objects, 'info', 'alternates'))) ||
      !(await absent(path.join(common, 'info', 'attributes'))) ||
      !(await absent(path.join(common, 'info', 'grafts')))
    )
      return null;
    temporary = await mkdtemp(path.join(tmpdir(), 'pr-monitor-merge-'));
    const env = {
      ...input.env,
      // Git also maps this null path on Windows; Node's Win32 device path is invalid here.
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_ATTR_NOSYSTEM: '1',
      GIT_NO_LAZY_FETCH: '1',
      GIT_NO_REPLACE_OBJECTS: '1',
      GIT_ALLOW_PROTOCOL: '',
      GIT_TERMINAL_PROMPT: '0',
    };
    const run = (args: string[]) =>
      exec(input.executable, args, {
        cwd: temporary,
        env,
        signal,
        timeout: 4_000,
        maxBuffer: 512 * 1024,
        encoding: 'utf8',
        windowsHide: true,
      });
    await run([
      'init',
      '--bare',
      '--template=',
      '--object-format=' + (baseSha.length === 40 ? 'sha1' : 'sha256'),
    ]);
    await writeFile(path.join(temporary, 'objects', 'info', 'alternates'), objects + '\n', {
      flag: 'wx',
    });
    const args = [
      '--attr-source=' + baseSha,
      'merge-tree',
      '--write-tree',
      '--name-only',
      '--no-messages',
      '-z',
      baseSha,
      headSha,
    ];
    let stdout: string;
    let conflicted = false;
    try {
      stdout = (await run(args)).stdout;
    } catch (error) {
      const result = error as { code?: number | string; stdout?: string; killed?: boolean };
      if (signal.aborted || result.killed || result.code !== 1 || typeof result.stdout !== 'string')
        return null;
      stdout = result.stdout;
      conflicted = true;
    }
    signal.throwIfAborted();
    const parts = stdout.split('\0');
    if (!validSha(parts.shift() ?? '') || parts.pop() !== '') return null;
    if (
      parts.length > 200 ||
      parts.some((name) => !name || name.length > 2048 || /[\u0000-\u001f\u007f]/.test(name))
    )
      return null;
    if (conflicted !== parts.length > 0) return null;
    return [...new Set(parts)];
  } catch {
    return null;
  } finally {
    if (temporary)
      await rm(temporary, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
}
