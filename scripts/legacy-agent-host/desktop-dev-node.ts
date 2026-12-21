import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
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
const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";

/** Private Node26 pnpm shim, verified against the already pinned Corepack entry. */
export function desktopDevEnvironment<T extends Record<string, string | undefined>>(
  environment: T, root: string, node: string, pnpmEntry: string
): T {
  assert.ok(environment.PATH, 'TEST PATH is required');
  assert.ok(isAbsolute(root) && /(?:^|\/)TEST-[^/]+$/u.test(root) && realpathSync(root) === root, 'physical TEST root required');
  assert.ok(isAbsolute(node) && isAbsolute(pnpmEntry) && !/[\0\r\n]/u.test(node + pnpmEntry));
  const dir = join(root, 'dev-bin');
  try { mkdirSync(dir, { mode: 0o700 }); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  assert.ok(lstatSync(dir).isDirectory() && realpathSync(dir) === dir, 'private dev bin required');
  assert.ok(!existsSync(join(root, 'bin/node')) && !existsSync(join(dir, 'node')), 'TEST bin must not shadow dev Node');
  const path = join(dir, 'pnpm');
  const source = `#!/bin/sh\nexec ${quote(node)} ${quote(pnpmEntry)} "$@"\n`;
  try {
    const fd = openSync(path, 'wx', 0o700);
    try { writeFileSync(fd, source); } finally { closeSync(fd); }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const stat = lstatSync(path);
  assert.ok(stat.isFile() && stat.nlink === 1 && stat.size === Buffer.byteLength(source) &&
    (stat.mode & 0o077) === 0 && realpathSync(path) === path, 'private dev pnpm must be the bounded private file');
  assert.equal(readFileSync(path, 'utf8'), source, 'private dev pnpm must match selected Node and Corepack');
  return { ...environment, PATH: `${dir}:${join(root, 'bin')}:${dirname(node)}:${environment.PATH}` };
}
