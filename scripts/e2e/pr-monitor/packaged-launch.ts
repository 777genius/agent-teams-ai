import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, readdir } from 'node:fs/promises';
import path from 'node:path';

/** Build and package the same app through its normal pipeline with fixture boundaries only. */
export async function buildPackagedFixture(input: {
  repo: string; root: string; config: string; env: NodeJS.ProcessEnv; log: (value: string) => void;
}): Promise<string> {
  const { repo, root, config, log } = input;
  const env = { ...input.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' };
  async function run(args: string[], label: string): Promise<void> {
    process.stdout.write(`[PR Monitor E2E] ${label}\n`);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, args, { cwd: repo, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const timeout = setTimeout(() => { child.kill('SIGTERM'); reject(new Error(`${label} timed out`)); }, 30 * 60_000);
      for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk: Buffer) => log(String(chunk)));
      child.once('error', (error) => { clearTimeout(timeout); reject(error); });
      child.once('exit', (code) => {
        clearTimeout(timeout);
        if (code === 0) resolve();
        else reject(new Error(`${label} exited ${code}`));
      });
    });
  }
  await run(['--max-old-space-size=8192', path.join(repo, 'node_modules/electron-vite/bin/electron-vite.js'), 'build', '--config', config], 'Building production-mode fixture bundle');
  const output = path.join(root, 'packaged');
  const platform = process.platform === 'darwin' ? '--mac' : process.platform === 'win32' ? '--win' : '--linux';
  assert(['darwin', 'win32', 'linux'].includes(process.platform));
  await run([path.join(repo, 'scripts/electron-builder/dist.mjs'), platform, `--${process.arch}`, '--dir', '--publish', 'never',
    `--config.directories.output=${output}`, '--config.mac.identity=null', '--config.mac.forceCodeSigning=false', '--config.mac.notarize=false'],
  'Packaging unsigned test-only app with normal native/resource checks');
  const directories = await readdir(output, { withFileTypes: true });
  if (process.platform === 'darwin') {
    const folders = directories.filter((entry) => entry.isDirectory() && /^mac(?:-|$)/.test(entry.name));
    assert.equal(folders.length, 1, 'Ambiguous test macOS bundle');
    const folder = path.join(output, folders[0]!.name);
    const apps = (await readdir(folder)).filter((entry) => entry.endsWith('.app'));
    assert.equal(apps.length, 1, 'Test bundle must contain one app');
    const macos = path.join(folder, apps[0]!, 'Contents/MacOS');
    const executables = await readdir(macos);
    assert.equal(executables.length, 1, 'Test app must have one main executable');
    return path.join(macos, executables[0]!);
  }
  const prefix = process.platform === 'win32' ? 'win' : 'linux';
  const folders = directories.filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix) && entry.name.endsWith('-unpacked'));
  assert.equal(folders.length, 1, 'Ambiguous test bundle');
  const executable = path.join(output, folders[0]!.name, process.platform === 'win32' ? 'AgentTeamsAI.exe' : 'agent-teams-ai');
  await access(executable);
  return executable;
}
