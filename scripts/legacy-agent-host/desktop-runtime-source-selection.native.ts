/** Host-only OpenCode V1 or V2 source Install/Update/Repair through one disposable original Electron profile. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { test } from 'node:test';
import { assertNativeV1Source, buildNativeV1Host } from '../../packages/legacy-agent-host/tests/opencode-v1-version-source.ts';
import { snapshotLinuxProcesses } from './desktop-retained-opencode-app.ts';

const v1 = process.env.OPENCODE_V1_UI_SOURCE_SELECTION_GO === '1';
const v2 = process.env.OPENCODE_V2_UI_SOURCE_SELECTION_GO === '1';

test('original Electron selects, installs, updates and repairs one OpenCode source through Host', {
  skip: v1 === v2, timeout: v2 ? 1_500_000 : 900_000,
}, async () => {
  assert.equal(process.platform, 'linux'); assert.equal(process.arch, 'x64');
  assert.equal(process.version, 'v24.21.0');
  const processBaseline = await snapshotLinuxProcesses();
  const repo = resolve(import.meta.dirname, '../..');
  const head = process.env.OPENCODE_V2_TEST_SOURCE_HEAD!;
  const receiptPath = process.env.OPENCODE_SOURCE_SELECTION_RECEIPT!;
  assert.ok(receiptPath && isAbsolute(receiptPath));
  const source = () => {
    assertNativeV1Source(repo, head);
    for (const command of [['diff', '--name-only', 'HEAD'], ['ls-files', '--others', '--exclude-standard']])
      assert.equal(execFileSync('git', [...command, '--', 'src', 'electron.vite.config.ts',
        'agent-teams-controller/src', 'mcp-server/src', 'scripts/e2e/release-updater/cdp.mts'],
      { cwd: repo, encoding: 'utf8', timeout: 5000 }).trim(), '', 'original app inputs must be clean');
  };
  source();
  const build = await buildNativeV1Host(repo, head);
  execFileSync(process.execPath, ['agent-teams-controller/scripts/build.mjs'], { cwd: repo, timeout: 30_000 });
  execFileSync(process.execPath, ['node_modules/tsup/dist/cli-default.js'], { cwd: join(repo, 'mcp-server'), timeout: 60_000 });
  const node = await realpath(process.execPath);
  // Load the Host dist graph only after the fresh build above; never a previously emitted module.
  const { runDesktopRuntimeSourceSelection } = await import('./desktop-runtime-source-selection.ts');
  await runDesktopRuntimeSourceSelection({ repo, sourceHead: head, build, node, receiptPath,
    processBaseline, assertSource: source });
});
