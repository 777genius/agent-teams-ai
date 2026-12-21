import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';

/** Select the repository toolchain separately from the pinned Host runtime. */
export function desktopDevNode(path: string | undefined): string {
  path ??= process.versions.node === '26.15.1' ? process.execPath : undefined;
  assert.ok(path && isAbsolute(path) && !/[\0\r\n]/u.test(path), 'absolute Desktop dev Node is required');
  const node = realpathSync(path);
  assert.equal(execFileSync(node, ['--version'], { encoding: 'utf8', timeout: 5000 }).trim(), 'v26.15.1',
    'Desktop dev Node must be exactly 26.15.1');
  return node;
}

/** Keep pinned TEST pnpm first and route node shebangs to the dev toolchain. */
export function desktopDevEnvironment<T extends Record<string, string>>(environment: T, root: string, node: string): T {
  assert.ok(environment.PATH, 'TEST PATH is required');
  assert.ok(!existsSync(join(root, 'bin/node')), 'TEST bin must not shadow dev Node');
  return { ...environment, PATH: `${join(root, 'bin')}:${dirname(node)}:${environment.PATH}` };
}
