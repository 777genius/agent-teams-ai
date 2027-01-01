import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Local entrypoint for the captured provider-management Desktop e2e.
 * Stages the pinned Host Node from legacy-host.lock.json, refreshes the Host build and
 * gives the scenario a local-machine budget instead of the CI one.
 */
const repository = fileURLToPath(new URL('../../', import.meta.url));
const lock = JSON.parse(readFileSync(join(repository, 'legacy-host.lock.json'), 'utf8'));
const platform = `${process.platform}-${process.arch}`;
const node = resolve(
  repository,
  'resources/legacy-agent-host/node',
  `v${lock.nodeVersion}`,
  platform,
  process.platform === 'win32' ? 'node.exe' : 'node'
);
const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { cwd: repository, stdio: 'inherit', ...options });
  if (result.status !== 0) process.exit(result.status ?? 1);
};
if (!existsSync(node)) run(process.execPath, ['scripts/legacy-agent-host/stage-node.ts']);
run('pnpm', ['--filter', '@agent-teams/legacy-agent-host', 'build']);
run('pnpm', ['exec', 'vitest', 'run', 'test/features/runtime-provider-management/capturedManagement.safe-e2e.test.ts'], {
  env: {
    ...process.env,
    AGENT_BACKEND_TEST_NODE: node,
    AGENT_BACKEND_E2E_TIMEOUT_MS: process.env.AGENT_BACKEND_E2E_TIMEOUT_MS ?? '300000',
  },
});
