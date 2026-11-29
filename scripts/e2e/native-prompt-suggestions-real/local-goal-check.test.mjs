import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readTapSummary, testOutcome } from './local-goal-check.mjs';

const tap = (pass, fail = 0, cancelled = 0, skipped = 0, todo = 0) =>
  `# tests ${pass + fail + cancelled + skipped + todo}\n# suites 0\n# pass ${pass}\n# fail ${fail}\n# cancelled ${cancelled}\n# skipped ${skipped}\n# todo ${todo}\n# duration_ms 10\n`;

test('only a complete nonempty original TAP summary can be green', () => {
  assert.equal(testOutcome(readTapSummary(tap(25))), 'pass');
  assert.equal(testOutcome(readTapSummary(tap(24, 1))), 'fail');
  assert.equal(testOutcome(readTapSummary(tap(24, 0, 1))), 'fail');
  assert.equal(testOutcome(readTapSummary(tap(24, 0, 0, 1))), 'partial');
  assert.equal(testOutcome(readTapSummary(tap(24, 0, 0, 0, 1))), 'partial');
  assert.equal(testOutcome(readTapSummary(tap(0, 0, 0, 1))), 'fail');
  assert.throws(() => readTapSummary(tap(0)));
  assert.throws(() => readTapSummary('# pass 25\n'));
  assert.throws(() => readTapSummary(tap(25).replace('# tests 25', '# tests 26')));
});

test('help and invalid flags do not run a test or vendor', () => {
  const script = fileURLToPath(new URL('./local-goal-check.mjs', import.meta.url));
  assert.match(execFileSync(process.execPath, [script, '--help'], { encoding: 'utf8' }), /No real CLI launch/);
  for (const args of [[], ['--head', 'main'], ['--vendor', 'codex'], ['--head', 'a'.repeat(40), '--real']]) {
    const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /explicit full source SHA/);
    assert.doesNotMatch(result.stdout, /Running host-build/);
  }
});

test('an unqualified runtime refuses before launching the build', { skip: process.version === 'v24.21.0' && ['darwin', 'linux'].includes(process.platform) }, () => {
  const script = fileURLToPath(new URL('./local-goal-check.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, '--head', 'a'.repeat(40)], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Node v24\.21\.0/);
  assert.doesNotMatch(result.stdout, /Running host-build/);
});
