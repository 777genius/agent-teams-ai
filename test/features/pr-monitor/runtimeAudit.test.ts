import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { writeExecutableFixture } from '../../../scripts/e2e/pr-monitor/executable-fixture';
import {
  assertNoAgentRuntimeLaunch,
  isPassiveRuntimeProbe,
} from '../../../scripts/e2e/pr-monitor/runtime-audit';

let root: string | undefined;
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = undefined;
});

describe('native PR Monitor runtime audit', () => {
  it('recognizes the existing shell status queries without confusing them with an agent launch', () => {
    const calls = [
      ['--version'],
      ['auth', 'status'],
      ['auth', 'status', '--json', '--provider', 'anthropic'],
      ['model', 'list', '--json', '--provider', 'opencode'],
      ['runtime', 'status', '--json', '--provider', 'codex', '--summary'],
      ['runtime', 'status', '--json', '--provider', 'opencode'],
      [
        'runtime',
        'providers',
        'directory',
        '--runtime',
        'opencode',
        '--json',
        '--summary',
        '--filter',
        'connected',
        '--limit',
        '100',
      ],
    ];
    expect(() => assertNoAgentRuntimeLaunch(calls)).not.toThrow();
  });

  it.each([
    ['--version', '--print', 'TEST prompt'],
    ['auth', 'login'],
    ['auth', 'logout'],
    ['auth', 'status', '--json', '--provider', 'unknown'],
    ['model', 'set', '--provider', 'anthropic', 'TEST model'],
    ['model', 'list', '--json', '--provider', 'codex', '--exec', 'TEST command'],
    ['runtime', 'status', '--json', '--provider', 'codex', '--exec', 'TEST command'],
    ['runtime', 'providers', 'connect', '--runtime', 'opencode'],
    ['runtime', 'opencode-command', '--json', '--input', '/TEST/payload.json'],
    ['team', 'start', '--prompt', 'TEST prompt'],
    ['--print', 'TEST prompt'],
    [],
  ])('rejects a launch, mutation or unrecognized argv: %j', (...args) => {
    expect(isPassiveRuntimeProbe(args)).toBe(false);
    expect(() => assertNoAgentRuntimeLaunch([['--version'], args])).toThrow(
      'Unexpected runtime invocations'
    );
  });

  it('bounds unexpected argv diagnostics and redacts non-contract values', () => {
    const calls = Array.from({ length: 30 }, () => [
      'auth',
      'login',
      '--token',
      'PRIVATE_VALUE'.repeat(1000),
      ...Array(100).fill('PRIVATE_EXTRA'),
    ]);
    let message = '';
    try {
      assertNoAgentRuntimeLaunch(calls);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('Unexpected runtime invocations (30)');
    expect(message).toContain('"auth","login","--token","<redacted>"');
    expect(message).not.toContain('PRIVATE');
    expect(message.length).toBeLessThan(1500);
    expect(isPassiveRuntimeProbe({ args: ['--version'] })).toBe(false);
  });

  it('keeps the real executable fixture refusing every non-version call', async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-runtime-audit-TEST-'));
    const executable = path.join(root, 'deny-runtime');
    const audit = path.join(root, 'runtime-audit.ndjson');
    await writeExecutableFixture(
      executable,
      pathToFileURL(path.resolve('scripts/e2e/pr-monitor/deny-runtime.ts'))
    );
    const env = {
      ...process.env,
      PR_MONITOR_E2E_RUNTIME_AUDIT: audit,
      PR_MONITOR_E2E_RUNTIME_VERSION: '2.777.777',
    };
    const commands = [
      ['--version'],
      ['runtime', 'status', '--json', '--provider', 'anthropic', '--summary'],
      ['model', 'list', '--json', '--provider', 'opencode'],
      ['--print', 'TEST forbidden prompt'],
    ];
    const results = commands.map((args) =>
      spawnSync(process.execPath, [executable, ...args], { env, encoding: 'utf8', timeout: 5000 })
    );
    expect(
      results.map((result) => result.status),
      results.map((result) => result.stderr).join('\n')
    ).toEqual([0, 77, 77, 77]);
    expect(results.map((result) => result.stdout)).toEqual(['2.777.777\n', '', '', '']);
    const invocations = (await readFile(audit, 'utf8'))
      .trim()
      .split('\n')
      .map((line): unknown => JSON.parse(line));
    expect(invocations).toEqual(commands);
    expect(() => assertNoAgentRuntimeLaunch(invocations.slice(0, 3))).not.toThrow();
    expect(() => assertNoAgentRuntimeLaunch(invocations)).toThrow(
      'Unexpected runtime invocations (1)'
    );
  });
});
