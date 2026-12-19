import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const hostPackage = JSON.parse(
  readFileSync(new URL('../../packages/legacy-agent-host/package.json', import.meta.url), 'utf8')
);

test('the CI script proof runs only after the captured Host is built', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const section = workflow.split('\n  test:\n')[1]?.split('\n  lint:\n')[0] ?? '';
  const build = section.indexOf('      - name: Build captured Host and ledger prerequisites');
  const proof = section.indexOf('      - name: Test CI scripts and OpenCode proof runner safety');
  assert.ok(build >= 0 && proof > build);
});

test('CI shards preserve the Host suite, timeout and serial file execution', () => {
  const original = hostPackage.scripts.test.split(' && ').at(-1);
  const shard = hostPackage.scripts['test:ci:shard'];
  assert.equal(shard.replace(' --test-shard=$CI_HOST_TEST_SHARD', ''), original);
});

test('the pinned Node runner distributes each fixture file exactly once across four shards', () => {
  const root = mkdtempSync(join(tmpdir(), 'TEST-host-shards-'));
  try {
    const files = Array.from({ length: 12 }, (_, index) => {
      const path = join(root, `fixture-${String(index).padStart(2, '0')}.test.mjs`);
      writeFileSync(
        path,
        `import { test } from 'node:test'; test('fixture-${index}', () => {});\n`
      );
      return path;
    });
    const found = [];
    const childEnv = { ...process.env };
    delete childEnv.NODE_TEST_CONTEXT;
    for (let shard = 1; shard <= 4; shard += 1) {
      const result = spawnSync(
        process.env.AGENT_BACKEND_TEST_NODE || process.execPath,
        [
          '--test',
          '--test-concurrency=1',
          `--test-shard=${shard}/4`,
          '--test-reporter=tap',
          ...files,
        ],
        { encoding: 'utf8', timeout: 30_000, env: childEnv }
      );
      assert.equal(result.status, 0, result.stderr || result.error?.message);
      const names = [...result.stdout.matchAll(/^\s*ok \d+ - fixture-(\d+)$/gm)].map((match) =>
        Number(match[1])
      );
      assert.equal(names.length, 3, `shard ${shard} had unexpected test count`);
      found.push(...names);
    }
    assert.deepEqual(
      found.sort((a, b) => a - b),
      Array.from({ length: 12 }, (_, index) => index)
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
