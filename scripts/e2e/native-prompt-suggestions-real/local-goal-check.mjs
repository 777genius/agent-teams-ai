#!/usr/bin/env node
// Operator-only, model-free qualification. The existing real runner is deliberately separate.
import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function readTapSummary(log) {
  const counts = Object.fromEntries([...log.matchAll(/^# (tests|pass|fail|cancelled|skipped|todo) (\d+)\r?$/gm)]
    .map(([, key, value]) => [key, Number(value)]));
  const keys = ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'];
  if (keys.some(key => !Number.isSafeInteger(counts[key])) || counts.tests < 1 ||
      counts.tests !== counts.pass + counts.fail + counts.cancelled + counts.skipped + counts.todo)
    throw new Error('Missing or inconsistent original TAP summary');
  return counts;
}

export function testOutcome(counts) {
  return counts.fail || counts.cancelled || !counts.pass ? 'fail' : counts.skipped || counts.todo ? 'partial' : 'pass';
}

function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log('Usage: node scripts/e2e/native-prompt-suggestions-real/local-goal-check.mjs --head <40-char SHA>');
    console.log('Model-free: build + Host test types + existing Goal/Runtime tests. Exit 0 pass, 1 fail, 3 partial. No real CLI launch.');
    return 0;
  }
  if (args.length !== 2 || args[0] !== '--head' || !/^[a-f0-9]{40}$/.test(args[1]))
    throw new Error('Supply one explicit full source SHA via --head');
  if (!['darwin', 'linux'].includes(process.platform) || process.version !== 'v24.21.0')
    throw new Error('Use the original POSIX host and Node v24.21.0; do not substitute a platform or runtime');
  const repo = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
  const host = join(repo, 'packages/legacy-agent-host');
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith('REAL_') || ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR'].includes(key))
      delete env[key];
  }
  const command = (binary, argv) => execFileSync(binary, argv, { cwd: repo, env, encoding: 'utf8' }).trim();
  const assertSource = () => {
    if (command('git', ['rev-parse', 'HEAD']) !== args[1] || command('git', ['status', '--porcelain=v1', '--untracked-files=normal']))
      throw new Error('Expected exact clean source; use a separate worktree, never reset existing edits');
  };
  assertSource();
  const pinnedPnpm = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).packageManager.split('+')[0];
  const pnpm = command('pnpm', ['--version']);
  if ('pnpm@' + pnpm !== pinnedPnpm) throw new Error('Use the repository-pinned pnpm: ' + pinnedPnpm);
  const tests = readdirSync(join(host, 'tests')).filter(name => /^autonomous-goal-.*\.test\.ts$/.test(name)).sort();
  if (tests.length < 25 || !readdirSync(join(host, 'tests')).includes('runtime-goal-claim.test.ts'))
    throw new Error('The original Goal/Runtime test cohort is incomplete');
  tests.push('runtime-goal-claim.test.ts');
  const cache = join(homedir(), '.cache/agent-teams-real-e2e');
  mkdirSync(cache, { recursive: true, mode: 0o700 });
  const directory = mkdtempSync(join(cache, 'local-goal-'));
  const receipt = { sourceHead: args[1], nodeVersion: process.version, pnpmVersion: pnpm,
    platform: process.platform + '-' + process.arch, scope: 'controlled-host-model-free', liveInference: false,
    desktopQualified: false, overnightQualification: false, startedAt: new Date().toISOString(),
    status: 'running', testFiles: tests, stages: [] };
  const save = () => writeFileSync(join(directory, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n', { mode: 0o600 });
  save();
  console.log('Private qualification evidence: ' + directory);
  function stage(name, binary, argv, cwd = repo) {
    assertSource();
    const log = join(directory, name + '.log');
    const record = { name, log: name + '.log', status: 'running' };
    receipt.stages.push(record); save();
    console.log('Running ' + name + ' (log: ' + log + ')');
    const fd = openSync(log, 'wx', 0o600);
    let result;
    try { result = spawnSync(binary, argv, { cwd, env, stdio: ['ignore', fd, fd] }); }
    finally { closeSync(fd); }
    Object.assign(record, { status: result.status === 0 && !result.error && !result.signal ? 'pass' : 'fail',
      exitCode: result.status, signal: result.signal ?? null, ...(result.error ? { error: result.error.code ?? 'spawn-failed' } : {}) });
    if (name === 'goal-runtime') {
      try {
        record.counts = readTapSummary(readFileSync(log, 'utf8'));
        if (record.status === 'pass') record.status = testOutcome(record.counts);
      } catch { record.status = 'fail'; record.error = 'missing-or-invalid-test-summary'; }
    }
    save();
    if (record.status === 'fail') throw new Error(name + ' failed; inspect its original log');
    return record;
  }
  try {
    stage('host-build', 'pnpm', ['--filter', '@agent-teams/legacy-agent-host', 'build']);
    stage('host-test-types', 'pnpm', ['--filter', '@agent-teams/legacy-agent-host', 'typecheck:test']);
    const result = stage('goal-runtime', process.execPath,
      ['--test', '--test-concurrency=1', '--test-reporter=tap', ...tests.map(name => 'tests/' + name)], host);
    assertSource();
    receipt.status = result.status;
  } catch (error) {
    receipt.status = 'fail'; receipt.reason = error instanceof Error ? error.message : String(error);
  } finally {
    receipt.finishedAt = new Date().toISOString(); save();
  }
  console.log(JSON.stringify({ status: receipt.status, directory, reason: receipt.reason, counts: receipt.stages.at(-1)?.counts }));
  return receipt.status === 'pass' ? 0 : receipt.status === 'partial' ? 3 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
