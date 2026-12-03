import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, readdir } from 'node:fs/promises';
import path from 'node:path';

import type { FixtureCdp } from './cdp.ts';

/** Load the real renderer registry before using a team-owned project entry point. */
export async function selectRegisteredFixtureProject(
  client: Pick<FixtureCdp, 'evaluate' | 'waitFor'>,
  project: string
): Promise<string> {
  const projectPath = JSON.stringify(project);
  await client.evaluate(`(() => {
    const state = window.__agentTeamsDevStore.getState();
    if (state.activeContextId !== 'local') throw new Error('Sandbox project requires the local context');
    return state.fetchRepositoryGroups();
  })()`);
  // The production action returns early when another load is already running.
  // Wait for its committed registry, not merely for that action's promise.
  await client.waitFor(`(() => {
    const state = window.__agentTeamsDevStore.getState();
    if (state.activeContextId !== 'local') throw new Error('Sandbox project context changed during registration');
    if (state.repositoryGroupsError) throw new Error(state.repositoryGroupsError);
    return state.repositoryGroupsInitialized && !state.repositoryGroupsLoading &&
      state.repositoryGroups.some(group => group.worktrees.some(worktree => worktree.path === ${projectPath}));
  })()`, 'sandbox project in the renderer repository registry');
  const projectId = await client.evaluate(`(() => {
    const state = window.__agentTeamsDevStore.getState();
    const worktree = state.repositoryGroups.flatMap(group => group.worktrees).find(worktree => worktree.path === ${projectPath});
    if (state.activeContextId !== 'local' || !worktree) throw new Error('Registered sandbox project is no longer available');
    state.selectProject(worktree.id);
    return worktree.id;
  })()`);
  assert(typeof projectId === 'string' && projectId.length > 0);
  return projectId;
}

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
