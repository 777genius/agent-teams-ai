#!/usr/bin/env node
// Runs inside the desktop's owned process tree, including during installation.
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireDebugNode } from './runtime.mts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const tools = join(root, 'tools/agent-debug');
const modules = join(tools, 'node_modules');
const lock = join(tools, '.install-lock');
const marker = join(modules, '.agent-teams-install');
const entrypoints = [
  '@playwright/mcp/cli.js',
  'chrome-devtools-mcp/out/Default/gen/src/bin/chrome-devtools-mcp.js',
  '@electron-stagewright/core/dist/cli.js',
  '@modelcontextprotocol/sdk/package.json',
];
type StopSignal = 'SIGHUP' | 'SIGINT' | 'SIGTERM';
let active: ReturnType<typeof spawn> | undefined;
let interrupted: StopSignal | undefined;
for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM'] as const) {
  if (signal === 'SIGHUP' && process.platform === 'win32') continue;
  process.on(signal, () => {
    interrupted ??= signal;
    if (active && active.exitCode === null && active.signalCode === null) active.kill(signal);
  });
}
function interruptionCode(signal: StopSignal): number {
  return signal === 'SIGHUP' ? 129 : signal === 'SIGINT' ? 130 : 143;
}
async function run(
  command: string,
  args: string[],
  cwd: string,
  windowsShell = false
): Promise<number> {
  if (interrupted) return interruptionCode(interrupted);
  const child = spawn(command, args, { cwd, stdio: 'inherit', shell: windowsShell });
  active = child;
  try {
    return await new Promise<number>((done, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => done(code ?? (signal ? 1 : 0)));
    });
  } finally {
    active = undefined;
  }
}
async function ensureTools(): Promise<void> {
  const digest = createHash('sha256')
    .update(await readFile(join(tools, 'package-lock.json')))
    .update(`\0${process.version}\0${process.platform}\0${process.arch}`)
    .digest('hex');
  const installed = async () =>
    (await readFile(marker, 'utf8').catch(() => '')) === digest &&
    entrypoints.every((entry) => existsSync(join(modules, entry)));
  if (await installed()) return;

  let owner;
  try {
    owner = await open(lock, 'wx', 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new Error(
        'Debug tools are being installed or a previous installation was interrupted. If no installation is running, remove tools/agent-debug/.install-lock and retry.'
      );
    throw error;
  }
  const identity = await owner.stat();
  try {
    await owner.writeFile(`${process.pid}\n`);
    if (await installed()) return;
    console.log('Installing pinned agent debug tools (first run or changed lockfile)...');
    const code = await run(
      process.platform === 'win32' ? 'npm.cmd' : 'npm',
      ['ci', '--no-audit', '--no-fund'],
      tools,
      process.platform === 'win32'
    );
    if (interrupted) throw new Error(`Installation interrupted by ${interrupted}`);
    if (code !== 0) throw new Error(`Debug tools installation failed (exit ${code}).`);
    if (!entrypoints.every((entry) => existsSync(join(modules, entry))))
      throw new Error('Debug tools installation completed without required entrypoints.');
    const temporary = join(modules, `.agent-teams-install-${randomUUID()}`);
    await writeFile(temporary, digest, { flag: 'wx' });
    await rename(temporary, marker);
  } finally {
    await owner.close();
    const current = await lstat(lock).catch(() => undefined);
    if (current && current.ino === identity.ino && current.dev === identity.dev) await unlink(lock);
  }
}

try {
  requireDebugNode();
  if (!existsSync(join(root, 'node_modules/electron-vite/bin/electron-vite.js')))
    throw new Error('Application dependencies are missing. Run pnpm install first.');
  await ensureTools();
  const code = await run(
    process.execPath,
    [join(root, 'scripts/dev-with-runtime.mjs'), ...process.argv.slice(2)],
    root
  );
  process.exitCode = interrupted ? interruptionCode(interrupted) : code;
} catch (error) {
  console.error(String(error));
  process.exitCode = interrupted ? interruptionCode(interrupted) : 1;
}
