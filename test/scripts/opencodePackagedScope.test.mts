import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { selectPackagedScopes, selectPrDiff } from '../../scripts/ci/opencode-packaged-scope.mts';

const scopes = JSON.parse(
  readFileSync(new URL('../../scripts/ci/opencode-packaged-scopes.json', import.meta.url), 'utf8')
);

test('selects native qualifications independently and retains both on shared inputs', () => {
  assert.deepEqual(
    selectPackagedScopes(['src/main/services/infrastructure/CliInstallerService.ts']),
    { v1: true, v2: false }
  );
  assert.deepEqual(
    selectPackagedScopes(['src/renderer/components/dashboard/ProviderConnectionCounts.tsx']),
    { v1: false, v2: true }
  );
  assert.deepEqual(selectPackagedScopes(['runtime.lock.json']), { v1: true, v2: true });
  assert.deepEqual(selectPackagedScopes(['scripts/e2e/opencode-diagnostics/packaged-example.ts']), {
    v1: true,
    v2: false,
  });
  assert.deepEqual(
    selectPackagedScopes([
      'src/main/services/infrastructure/CliInstallerService.ts',
      'src/renderer/store/index.ts',
    ]),
    { v1: true, v2: true }
  );
});

test('unknown or unavailable diffs require both qualifications', () => {
  assert.deepEqual(selectPackagedScopes([]), { v1: true, v2: true });
  assert.deepEqual(selectPackagedScopes(['an/unexpected/path']), { v1: true, v2: true });
  assert.deepEqual(
    selectPackagedScopes(['src/renderer/store/index.ts', 'an/unexpected/path']),
    { v1: true, v2: true }
  );
  assert.deepEqual(selectPrDiff('invalid', 'invalid'), { v1: true, v2: true });
  assert.deepEqual(selectPrDiff('a'.repeat(40), 'b'.repeat(40)), { v1: true, v2: true });
});

test('every declared path pattern is selected by its corresponding scope', () => {
  for (const name of ['v1', 'v2'] as const) {
    for (const pattern of scopes[name]) {
      const path = pattern.replaceAll('*', 'fixture');
      assert.equal(selectPackagedScopes([path])[name], true, pattern);
    }
  }
});

test('the sole PR trigger covers the union of the original two qualification scopes', () => {
  // A Windows checkout may write the workflow with CRLF; the assertions below match LF lines.
  const workflow = readFileSync(
    new URL('../../.github/workflows/opencode-packaged-e2e.yml', import.meta.url),
    'utf8'
  ).replace(/\r\n/g, '\n');
  for (const checkoutText of [workflow, workflow.replace(/\r?\n/g, '\r\n')]) {
    const pathBlock = checkoutText
      .replace(/\r\n/g, '\n')
      .split('  pull_request:')[1]
      .split('    paths:\n')[1]
      .split('\npermissions:')[0];
    const triggerPaths = [...pathBlock.matchAll(/^      - (.+)$/gm)].map((match) => match[1]);
    assert.deepEqual(new Set(triggerPaths), new Set([...scopes.v1, ...scopes.v2]));
  }
  assert.match(workflow, /foreach \(\$runtimeSetup in \$modes\)/);
  assert.match(workflow, /if \(\$failed\) \{ exit 1 \}/);
  // A failed scenario must not hide the next one, but the runner is reused only
  // after the failed profile and package have no surviving process.
  assert.doesNotMatch(workflow, /\$failedModes \+= \$runtimeSetup\n\s+break/);
  assert.match(
    workflow,
    /A nonzero exit does not prove process retirement[^\n]*\n[^\n]*\$owned = [^\n]*\n[^\n]*\$survivors = [^\n]*\n\s+if \(\$failureRoots -contains '' -or \$survivors\.Count -gt 0\) \{(?:\n[^\n]*){2}\n[^\n]*\(not run\)"\n\s+break/
  );
  assert.match(workflow, /modes = @\(\$failedModes\)/);
  assert.match(workflow, /fetch-depth: 0\n\s+filter: blob:none/);
  assert.match(workflow, /ARM64 requires effective V2-only selection/);
  assert.match(workflow, /\$env:SELECT_V2 -eq 'true'\) -and \(\$env:CANDIDATE_RUN/);
  assert.match(
    workflow,
    /\$receipt = Join-Path \$env:RUNNER_TEMP 'selected-identity-diagnostic\.json'/
  );
  assert.match(workflow, /Move-Item -LiteralPath \$receipt -Destination/);
});

test('a real PR diff includes both sides of a rename', () => {
  const root = mkdtempSync(join(tmpdir(), 'TEST-packaged-scope-'));
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  try {
    git('init', '-q');
    git('config', 'user.name', 'iliya');
    git('config', 'user.email', 'iliyazelenkog@gmail.com');
    const oldPath = 'src/main/services/infrastructure/CliInstallerService.ts';
    const newPath = 'src/renderer/components/dashboard/ProviderConnectionCounts.tsx';
    mkdirSync(join(root, 'src/main/services/infrastructure'), { recursive: true });
    mkdirSync(join(root, 'src/renderer/components/dashboard'), { recursive: true });
    writeFileSync(join(root, oldPath), 'fixture\n');
    git('add', '.');
    git('-c', 'commit.gpgsign=false', 'commit', '-qm', 'test: fixture');
    const base = git('rev-parse', 'HEAD');
    writeFileSync(join(root, oldPath), 'changed fixture\n');
    git('add', oldPath);
    git('-c', 'commit.gpgsign=false', 'commit', '-qm', 'test: v1 fixture');
    const v1Head = git('rev-parse', 'HEAD');
    assert.deepEqual(selectPrDiff(base, v1Head, root), { v1: true, v2: false });
    git('mv', oldPath, newPath);
    git('-c', 'commit.gpgsign=false', 'commit', '-qm', 'test: rename fixture');
    const head = git('rev-parse', 'HEAD');
    assert.deepEqual(selectPrDiff(base, head, root), { v1: true, v2: true });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('manual calls retain the requested single mode', () => {
  const root = mkdtempSync(join(tmpdir(), 'TEST-packaged-manual-'));
  const cli = new URL('../../scripts/ci/opencode-packaged-scope.mts', import.meta.url);
  try {
    for (const mode of ['false', 'true']) {
      const output = join(root, `output-${mode}`);
      const result = spawnSync(process.execPath, [fileURLToPath(cli)], {
        encoding: 'utf8',
        timeout: 30_000,
        env: { ...process.env, GITHUB_OUTPUT: output, AUTO_PR: 'false', V2_SUPPORT_REPAIR: mode },
      });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(
        readFileSync(output, 'utf8'),
        mode === 'true' ? 'v1=false\nv2=true\n' : 'v1=true\nv2=false\n'
      );
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
