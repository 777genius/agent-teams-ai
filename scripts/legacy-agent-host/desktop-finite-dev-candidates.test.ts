import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';

test('finite source census refuses CLI candidates in both added dev PATH directories', async () => {
  const source = stripTypeScriptTypes(readFileSync(new URL('./desktop-finite-stopped-import-fixture.ts', import.meta.url), 'utf8'), { mode: 'strip' });
  const declaration = source.match(/^export async function verifyFiniteLegacyCandidates\b[\s\S]*?^\}/mu)?.[0].replace(/^export /u, '');
  assert.ok(declaration);
  const root = '/TEST-desktop-backend-fixture', devNode = '/TEST-dev-node/bin/node';
  const fixture = { root, node: '/TEST-host-node/bin/node', pins: { sentinelSha256: 'TEST-pin' } };
  let unwanted = '';
  const names = new Set(['claude', 'claude-multimodel', 'codex', 'opencode', 'gemini']);
  const lstat = async (path: string) => {
    const sentinel = [join(root, 'bin'), join(root, 'claude/local/node_modules/.bin')].includes(dirname(path)) && names.has(basename(path));
    if (sentinel || path === unwanted) return { isFile: () => true, isSymbolicLink: () => false, nlink: 1, size: 1 };
    throw Object.assign(new Error('absent'), { code: 'ENOENT' });
  };
  const run = new Function('env', `const { assert, basename, dirname, join, resolve, lstat, realpath, fileDigest } = env; ${declaration}; return verifyFiniteLegacyCandidates;`)({
    assert, basename, dirname, join, resolve, lstat, realpath: async (path: string) => path, fileDigest: async () => 'TEST-pin',
  }) as (repo: string, fixture: unknown, devNode: string) => Promise<unknown>;
  await run('/TEST-repo', fixture, devNode);
  for (const path of [join(root, 'dev-bin/claude'), '/TEST-dev-node/bin/codex']) {
    unwanted = path;
    await assert.rejects(run('/TEST-repo', fixture, devNode), /unexpected source runtime resolver candidate/);
  }
});
