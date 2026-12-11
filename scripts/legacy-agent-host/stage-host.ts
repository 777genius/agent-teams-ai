import { strict as assert } from 'node:assert';
import { lstat, realpath, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { stageCandidateClosure } from './candidate-closure.ts';
import type { CandidatePackage } from './candidate-closure.ts';
import { stageNode } from './stage-node.ts';
import { stageWindowsBroker } from './stage-windows-broker.ts';

/** Relative to the packaged `legacy-agent-host` resource folder; read by resolveDefaultHostSelection. */
export const PACKAGED_HOST_ENTRY = 'host/packages/0000/dist/cli.js';

/** Cross-building Intel macOS on Apple Silicon must not silently omit the Claude SDK binary. */
export function assertCrossArchitectureClaudeSdk(
  packages: readonly CandidatePackage[],
  target: string,
  buildPlatform: NodeJS.Platform,
  buildArch: string
): void {
  const [targetPlatform, targetArch] = target.split('-');
  if (targetPlatform !== 'darwin' || buildPlatform !== 'darwin' || targetArch === buildArch) return;
  const nativeName = `@anthropic-ai/claude-agent-sdk-${targetPlatform}-${targetArch}`;
  const sdk = packages.find((row) => row.name === '@anthropic-ai/claude-agent-sdk');
  assert.ok(
    sdk && !sdk.missingOptional.includes(nativeName) && packages.some((row) => row.name === nativeName),
    `Cross-architecture macOS build ${target} is missing ${nativeName}; install the target optional dependency or build on a matching runner`
  );
}

/**
 * Product build staging: the pinned Node and the compiled Host with its installed runtime dependency
 * closure, both under resources/legacy-agent-host (already shipped by electron-builder extraResources).
 * The Host JavaScript is platform independent; Node and optional native dependencies follow the target.
 */
export async function stageHost(
  platform = `${process.platform}-${process.arch}`,
  cmakeExecutable?: string
): Promise<void> {
  const repository = await realpath(fileURLToPath(new URL('../../', import.meta.url)));
  const resourceRoot = join(repository, 'resources', 'legacy-agent-host');
  const hostRoot = join(resourceRoot, 'host');
  // The packaged OpenCode V2 proof lanes stage this same closure with verified provenance; keep theirs.
  const candidateStaged = await lstat(join(resourceRoot, 'opencode-v2-candidate.json')).then(
    () => true,
    () => false
  );
  if (!candidateStaged) {
    // Generated output only: always rebuilt from the current compiled Host.
    await rm(hostRoot, { recursive: true, force: true });
    const packages = await stageCandidateClosure(repository, hostRoot, platform);
    assertCrossArchitectureClaudeSdk(packages, platform, process.platform, process.arch);
    const host = packages.find((row) => row.name === '@agent-teams/legacy-agent-host');
    assert.ok(host && host.path === 'packages/0000', 'Host must be the closure root');
    assert.ok(
      host.files.some((file) => file.path === 'dist/cli.js'),
      'Build the Host first: packages/legacy-agent-host/dist/cli.js is missing'
    );
  }
  assert.ok((await lstat(join(resourceRoot, PACKAGED_HOST_ENTRY))).isFile());
  await stageNode(platform, resourceRoot, join(repository, '.legacy-host-download'));
  await stageWindowsBroker(platform, cmakeExecutable);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length > 2 || (args.length > 0 && args[0] !== '--platform') || args.length === 1)
    throw new Error('Usage: node scripts/legacy-agent-host/stage-host.ts [--platform OS-ARCH]');
  await stageHost(args[1]);
}
