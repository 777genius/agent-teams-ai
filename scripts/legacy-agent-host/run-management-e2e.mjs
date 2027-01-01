import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { spawnSyncWithWindowsShell } from '../lib/windows-shell-spawn.mjs';

/**
 * Local entrypoint for the captured provider-management Desktop e2e.
 * Runs on the Node in use when it is inside the supported Host range; otherwise it
 * stages the pinned Host Node from legacy-host.lock.json. The Host is rebuilt first,
 * and the scenario gets a local-machine budget instead of the CI one.
 */
const repository = fileURLToPath(new URL('../../', import.meta.url));
const supported = (version) => {
  const match = /^v(\d+)\.(\d+)\.(\d+)$/u.exec(version);
  if (!match) return false;
  const [major, minor, patch] = match.slice(1).map(Number);
  return major === 24 ? minor >= 21 : major === 26 ? minor > 15 || (minor === 15 && patch >= 1) : false;
};
const run = (command, args, options = {}) => {
  const result = spawnSyncWithWindowsShell(command, args, {
    cwd: repository,
    stdio: 'inherit',
    ...options,
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
};
const stagePinnedNode = () => {
  const lock = JSON.parse(readFileSync(join(repository, 'legacy-host.lock.json'), 'utf8'));
  const platform = `${process.platform}-${process.arch}`;
  return resolve(
    repository,
    'resources/legacy-agent-host/node',
    `v${lock.nodeVersion}`,
    platform,
    process.platform === 'win32' ? 'node.exe' : 'node'
  );
};
let node = process.execPath;
if (!supported(process.version)) {
  node = stagePinnedNode();
  if (!existsSync(node)) run(process.execPath, ['scripts/legacy-agent-host/stage-node.ts']);
}
run('pnpm', ['--filter', '@agent-teams/legacy-agent-host', 'build']);
run('pnpm', ['exec', 'vitest', 'run', 'test/features/runtime-provider-management/capturedManagement.safe-e2e.test.ts'], {
  env: {
    ...process.env,
    AGENT_BACKEND_TEST_NODE: node,
    AGENT_BACKEND_E2E_TIMEOUT_MS: process.env.AGENT_BACKEND_E2E_TIMEOUT_MS ?? '300000',
  },
});
