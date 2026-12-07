import { mkdir, mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { describe, expect, it } from 'vitest';

import {
  collectBranchActivity,
  collectWorktreeActivity,
} from '../../../src/features/pr-monitor/main/adapters/output/branchActivity';
import {
  observeOpenCodeSessions,
  observeRegisteredSessions,
  readConductorSessionMetadata,
  redactSessionPreview,
  summarizeSessionMessages,
} from '../../../src/features/pr-monitor/main/adapters/output/sessionActivity';
import { classifyGateCommand } from '../../../src/features/pr-monitor/main/adapters/output/gateCommand';

import type { ParsedMessage } from '@main/types/messages';

const model = 'anthropic.claude-sonnet-4-5-20250929-v1:0';

function parsedMessage(
  input: Partial<ParsedMessage> & Pick<ParsedMessage, 'uuid' | 'type' | 'timestamp'>
): ParsedMessage {
  return {
    parentUuid: null,
    content: '',
    isSidechain: false,
    isMeta: false,
    toolCalls: [],
    toolResults: [],
    ...input,
  };
}

describe('native session activity', () => {
  it.each([
    { executable: 'pnpm', args: ['--filter', 'app', 'test:e2e'], expected: 'tests' },
    { executable: 'pnpm', args: ['lint', '--', '--secret=do-not-expose'], expected: 'quality check' },
    { executable: 'npm', args: ['pkg', 'get', 'scripts.test'], expected: null },
    { executable: 'npm', args: ['run'], expected: null },
    { executable: 'npm', args: ['ci'], expected: null },
    { executable: 'npm', args: ['run', 'ci'], expected: 'quality check' },
    { executable: 'npm', args: ['test'], expected: 'tests' },
    { executable: 'npm', args: ['run', 'test:unit'], expected: 'tests' },
    { executable: 'npm', args: ['view', 'test'], expected: null },
    { executable: 'npm', args: ['exec', '--', 'vitest', 'run'], expected: 'tests' },
    { executable: 'pnpm', args: ['list', 'test'], expected: null },
    { executable: 'pnpm', args: ['run', 'lint'], expected: 'quality check' },
    { executable: 'pnpm', args: ['test'], expected: 'tests' },
    { executable: 'pnpm', args: ['--filter=app', 'test:e2e'], expected: 'tests' },
    { executable: 'pnpm', args: ['--filter', '--help', 'test'], expected: null },
    { executable: 'pnpm', args: ['--dir', 'other', 'test'], expected: null },
    { executable: 'pnpm', args: ['exec', 'vitest', 'list'], expected: null },
    { executable: 'npx', args: ['--yes', 'vitest', 'run'], expected: 'tests' },
    { executable: 'npx', args: ['jest', '--listTests'], expected: null },
    { executable: 'npx', args: ['foo', 'test'], expected: null },
    { executable: 'corepack', args: ['pnpm', 'test'], expected: 'tests' },
    { executable: 'corepack', args: ['use', 'pnpm', 'test'], expected: null },
    { executable: 'bun', args: ['x', 'vitest', 'run'], expected: 'tests' },
    { executable: 'bun', args: ['run', 'test'], expected: 'tests' },
    { executable: 'yarn', args: ['test'], expected: 'tests' },
    { executable: 'mise', args: ['run', 'test'], expected: 'tests' },
    { executable: 'mise', args: ['tasks', 'test'], expected: null },
    { executable: 'just', args: ['test'], expected: 'tests' },
    { executable: 'cargo', args: ['test'], expected: 'tests' },
    { executable: 'cargo', args: ['test', '--no-run'], expected: null },
    { executable: 'cargo', args: ['metadata', 'test'], expected: null },
    { executable: 'cargo', args: ['check'], expected: 'quality check' },
    { executable: 'go', args: ['test', './...'], expected: 'tests' },
    { executable: 'go', args: ['test', '-list', '.'], expected: null },
    { executable: 'go', args: ['list', 'test'], expected: null },
    { executable: 'go', args: ['build'], expected: 'quality check' },
    { executable: 'vitest', args: ['list'], expected: null },
    { executable: 'vitest', args: ['run'], expected: 'tests' },
    { executable: 'vitest', args: ['--help'], expected: null },
    { executable: 'vitest', args: [], expected: 'tests' },
    { executable: 'pytest', args: ['--collect-only'], expected: null },
    { executable: 'pytest', args: ['tests'], expected: 'tests' },
    { executable: 'pytest', args: ['--fixtures'], expected: null },
    { executable: 'pytest', args: ['--funcargs'], expected: null },
    { executable: 'pytest', args: ['tests', '--funcargs'], expected: null },
    { executable: 'pnpm', args: ['exec', 'pytest', '--funcargs'], expected: null },
    { executable: 'npx', args: ['pytest', '--funcargs'], expected: null },
    { executable: 'pytest', args: ['--fixtures-per-test'], expected: null },
    { executable: 'pytest', args: ['--markers'], expected: null },
    { executable: 'pytest', args: ['--co'], expected: null },
    { executable: 'pytest', args: ['--setup-only'], expected: null },
    { executable: 'pytest', args: ['--setup-plan'], expected: null },
    { executable: 'pytest', args: ['--help'], expected: null },
    { executable: 'pytest', args: ['--version'], expected: null },
    { executable: 'pytest', args: ['--setup-show'], expected: 'tests' },
    { executable: 'pytest', args: ['-k', 'funcargs'], expected: 'tests' },
    { executable: 'jest', args: ['--showConfig'], expected: null },
    { executable: 'jest', args: ['--listTests'], expected: null },
    { executable: 'jest', args: [], expected: 'tests' },
    { executable: 'pnpm', args: ['test', '--help'], expected: null },
    { executable: 'pnpm', args: ['run', 'docs', 'test'], expected: null },
    { executable: 'git', args: ['test'], expected: null },
    { executable: 'npm', args: ['test', '-v'], expected: null },
    { executable: 'npm', args: ['run', 'test', '--if-present'], expected: null },
    { executable: 'jest', args: ['-v'], expected: null },
    { executable: 'npx', args: ['jest', '-v'], expected: null },
    { executable: 'pnpm', args: ['exec', 'jest', '-v'], expected: null },
    { executable: 'jest', args: ['--show-config'], expected: null },
    { executable: 'jest', args: ['--list-tests'], expected: null },
    { executable: 'jest', args: ['--clear-cache'], expected: null },
    { executable: 'npx', args: ['jest', '--show-config'], expected: null },
    { executable: 'jest', args: ['--runInBand'], expected: 'tests' },
    { executable: 'vitest', args: ['-v'], expected: null },
    { executable: 'npx', args: ['vitest', '-v'], expected: null },
    { executable: 'bun', args: ['x', 'vitest', '-v'], expected: null },
    { executable: 'vitest', args: ['test/features/pr-monitor/sessionActivity.test.ts'], expected: 'tests' },
    { executable: 'npx', args: ['vitest', 'test/features/pr-monitor/sessionActivity.test.ts'], expected: 'tests' },
    { executable: 'vitest', args: ['foobar'], expected: 'tests' },
    { executable: 'vitest', args: ['bench'], expected: null },
    { executable: 'vitest', args: ['--config', 'vitest.config.ts', 'list'], expected: null },
    { executable: 'vitest', args: ['--config=vitest.config.ts', 'list'], expected: null },
    { executable: 'vitest', args: ['--config', 'list', 'run'], expected: 'tests' },
    { executable: 'vitest', args: ['--config', 'vitest.config.ts', 'run'], expected: 'tests' },
    { executable: 'vitest', args: ['run', '--config', 'vitest.config.ts'], expected: 'tests' },
    { executable: 'vitest', args: ['--run'], expected: 'tests' },
    { executable: 'vitest', args: ['--silent', 'passed-only', 'list'], expected: null },
    { executable: 'npx', args: ['vitest', '--silent', 'passed-only', 'list'], expected: null },
    { executable: 'vitest', args: ['--silent=passed-only', 'list'], expected: null },
    { executable: 'vitest', args: ['--silent', 'false', 'list'], expected: null },
    { executable: 'vitest', args: ['--silent', 'list'], expected: null },
    { executable: 'vitest', args: ['--silent', 'passed-only', 'run'], expected: 'tests' },
    { executable: 'vitest', args: ['--silent=passed-only', 'run'], expected: 'tests' },
    { executable: 'vitest', args: ['--silent', '--run'], expected: 'tests' },
    { executable: 'vitest', args: ['--silent'], expected: 'tests' },
    { executable: 'vitest', args: ['--silent=true', 'sessionActivity.test.ts'], expected: 'tests' },
    { executable: 'vitest', args: ['run', '--silent'], expected: 'tests' },
    { executable: 'vitest', args: ['--silent=invalid', 'list'], expected: null },
    { executable: 'vitest', args: ['--unknown', 'list'], expected: null },
    { executable: 'vitest', args: ['--config'], expected: null },
    { executable: 'pytest', args: ['--collectonly'], expected: null },
    { executable: 'pytest', args: ['--cache-show'], expected: null },
    { executable: 'pytest', args: ['--cache-show=cache/*'], expected: null },
    { executable: 'pytest', args: ['tests', '--cache-show'], expected: null },
    { executable: 'pnpm', args: ['exec', 'pytest', '--cache-show'], expected: null },
    { executable: 'npx', args: ['pytest', '--cache-show=cache/*'], expected: null },
    { executable: 'pytest', args: ['--cache-clear'], expected: 'tests' },
    { executable: 'pnpm', args: ['exec', 'pytest', '--cache-clear', 'tests'], expected: 'tests' },
    { executable: 'pytest', args: ['-V'], expected: null },
    { executable: 'pytest', args: ['-VV'], expected: null },
    { executable: 'npx', args: ['pytest', '-VV'], expected: null },
    { executable: 'pnpm', args: ['exec', 'pytest', '-VV'], expected: null },
    { executable: 'pytest', args: ['-vV'], expected: null },
    { executable: 'pytest', args: ['-Vv'], expected: null },
    { executable: 'pytest', args: ['-vvV'], expected: null },
    { executable: 'pytest', args: ['-qV'], expected: null },
    { executable: 'pytest', args: ['-xV'], expected: null },
    { executable: 'pytest', args: ['-sV'], expected: null },
    { executable: 'pytest', args: ['-lV'], expected: null },
    { executable: 'pytest', args: ['-qvh'], expected: null },
    { executable: 'npx', args: ['pytest', '-vV'], expected: null },
    { executable: 'pnpm', args: ['exec', 'pytest', '-vV'], expected: null },
    { executable: 'pytest', args: ['-kV'], expected: 'tests' },
    { executable: 'pytest', args: ['-k', 'V'], expected: 'tests' },
    { executable: 'pytest', args: ['-qv'], expected: 'tests' },
    { executable: 'pytest', args: ['-vv'], expected: 'tests' },
    { executable: 'pytest', args: ['-v'], expected: 'tests' },
    { executable: 'npx', args: ['pytest', '-v'], expected: 'tests' },
    { executable: 'go', args: ['test', '-n', './...'], expected: null },
    { executable: 'go', args: ['test', '-n=true', './...'], expected: null },
    { executable: 'go', args: ['build', '-n', './...'], expected: null },
  ])('recognizes executed quality gates: $executable $args', ({ executable, args, expected }) => {
    expect(classifyGateCommand([executable, ...args])).toBe(expected);
  });

  it('splits branch changes, unknown context, gaps and unrelated worktree events', () => {
    const root = path.resolve('registered-worktree');
    const nested = path.join(root, 'nested');
    const now = Date.parse('2026-11-30T12:00:00Z');
    const event = (minute: number, branch?: string, cwd = root) => ({
      id: String(minute),
      at: now - minute * 60_000,
      ...(branch === undefined ? {} : { branch }),
      cwd,
    });
    const events = [
      event(50, 'topic'),
      event(49, 'topic'),
      event(48, 'other'),
      event(47, 'topic'),
      event(46, 'topic', path.resolve('other-worktree')),
      event(45, 'topic'),
      event(44),
      event(30, 'topic'),
      event(29, 'topic', nested),
    ];
    expect(collectBranchActivity(events, root, 'topic', now)).toEqual([
      ['2026-11-30T11:10:00.000Z', '2026-11-30T11:11:00.000Z'],
      ['2026-11-30T11:13:00.000Z', '2026-11-30T11:13:00.000Z'],
      ['2026-11-30T11:15:00.000Z', '2026-11-30T11:15:00.000Z'],
      ['2026-11-30T11:30:00.000Z', '2026-11-30T11:31:00.000Z'],
    ]);
    expect(collectWorktreeActivity(events, root, now)).toEqual([
      ['2026-11-30T11:10:00.000Z', '2026-11-30T11:16:00.000Z'],
      ['2026-11-30T11:30:00.000Z', '2026-11-30T11:31:00.000Z'],
    ]);
  });

  it('redacts provider tokens, bearer credentials, environment secrets, URL credentials and private keys', () => {
    const githubToken = 'ghp_' + 'a'.repeat(32);
    const openAiKey = 'sk-proj-' + 'b'.repeat(32);
    const jwt = 'eyJ' + 'c'.repeat(12) + '.' + 'd'.repeat(12) + '.' + 'e'.repeat(12);
    const bearer = 'Bearer ' + 'f'.repeat(40);
    const privateKey =
      '-----BEGIN PRIVATE KEY-----\nprivate-key-material\n-----END PRIVATE KEY-----';
    const preview = redactSessionPreview(
      [
        'GITHUB_TOKEN=' + githubToken,
        'OPENAI_API_KEY=' + openAiKey,
        'Authorization: ' + bearer,
        'session=' + jwt,
        'https://user:password@example.invalid/private',
        privateKey,
      ].join(' | ')
    );
    for (const secret of [
      githubToken,
      openAiKey,
      bearer,
      jwt,
      'user:password',
      'private-key-material',
    ]) {
      expect(preview).not.toContain(secret);
    }
    expect(preview).toContain('[redacted private key]');
    expect(preview).toContain('[redacted]');
  });

  it('projects redacted conversation, cross-branch activity, usage and context from main-thread messages only', () => {
    const root = path.resolve('registered-worktree');
    const cwd = path.join(root, 'src');
    const now = Date.parse('2026-11-30T12:00:00Z');
    const user = parsedMessage({
      uuid: 'user-one',
      type: 'user',
      timestamp: new Date(now - 5 * 60_000),
      content: 'Implement the board. GITHUB_TOKEN=ghp_' + 'a'.repeat(32),
      cwd,
      gitBranch: 'feature',
    });
    const assistant = parsedMessage({
      uuid: 'assistant-one',
      type: 'assistant',
      timestamp: new Date(now - 60_000),
      content: [{ type: 'text', text: 'Implemented the board. Bearer ' + 'b'.repeat(40) }],
      cwd,
      gitBranch: 'release',
      model,
      usage: {
        input_tokens: 100,
        output_tokens: 50,
        cache_read_input_tokens: 25,
        cache_creation_input_tokens: 10,
      },
    });
    const sidechain = parsedMessage({
      uuid: 'sidechain-one',
      type: 'assistant',
      timestamp: new Date(now - 30_000),
      content: [{ type: 'text', text: 'private sidechain output' }],
      cwd,
      gitBranch: 'feature',
      isSidechain: true,
    });
    const summary = summarizeSessionMessages(
      [user, assistant, sidechain],
      root,
      path.join(root, '.claude', 'projects', 'session-one.jsonl'),
      'feature',
      now
    );
    expect(summary).not.toBeNull();
    expect(summary).toMatchObject({
      tool: 'claude-code',
      title: 'Implement the board. GITHUB_TOKEN=[redacted]',
      folder: 'src',
      branch: 'release',
      state: 'idle',
      model,
      activityState: null,
      tokens: 185,
      contextPct: 0.1,
    });
    expect(summary?.costUsd).toBeGreaterThan(0);
    expect(summary?.activity).toEqual([['2026-11-30T11:55:00.000Z', '2026-11-30T11:59:00.000Z']]);
    expect(summary?.branchActivity.feature).toEqual([
      ['2026-11-30T11:55:00.000Z', '2026-11-30T11:55:00.000Z'],
    ]);
    expect(summary?.branchActivity.release).toEqual([
      ['2026-11-30T11:59:00.000Z', '2026-11-30T11:59:00.000Z'],
    ]);
    expect(summary?.recent).toHaveLength(2);
    expect(summary?.recent[0]?.text).not.toContain('ghp_');
    expect(summary?.lastWords?.text).not.toContain('Bearer');
    expect(JSON.stringify(summary)).not.toContain('private sidechain output');
    expect(JSON.stringify(summary)).not.toContain(root);
  });

  it('keeps an unfinished tool turn distinct from a process-liveness claim', () => {
    const root = path.resolve('registered-worktree');
    const now = Date.parse('2026-11-30T12:00:00Z');
    const tool = parsedMessage({
      uuid: 'assistant-tool',
      type: 'assistant',
      timestamp: new Date(now - 30_000),
      content: [
        {
          type: 'tool_use',
          id: 'tool-one',
          name: 'Bash',
          input: { command: 'pnpm test' },
        },
      ],
      toolCalls: [{ id: 'tool-one', name: 'Bash', input: { command: 'pnpm test' }, isTask: false }],
      cwd: root,
      gitBranch: 'feature',
    });
    const summary = summarizeSessionMessages(
      [tool],
      root,
      path.join(root, 'sessions', 'session-one.jsonl'),
      'feature',
      now
    );
    expect(summary).toMatchObject({
      state: 'running',
      activityState: 'tool',
      recent: [],
      lastWords: null,
      costUsd: null,
      tokens: null,
      contextPct: null,
    });
    const staleMetadata = {
      id: 'session-one',
      isOngoing: false,
      model: undefined,
      firstMessage: undefined,
      contextConsumption: undefined,
    };
    const stale = summarizeSessionMessages(
      [tool],
      root,
      path.join(root, 'sessions', 'session-one.jsonl'),
      'feature',
      now,
      staleMetadata
    );
    expect(stale?.state).toBe('unknown');
    expect(stale?.activityState).toBeNull();
  });

  it('classifies Claude transcripts under a registered bb plugin worktree as bb', () => {
    const root = path.resolve('repository', '.bb-plugins', 'workspace');
    const now = Date.parse('2026-11-30T12:00:00Z');
    const message = parsedMessage({
      uuid: 'bb-session-message',
      type: 'assistant',
      timestamp: new Date(now - 60_000),
      content: [{ type: 'text', text: 'Working on the change.' }],
      cwd: root,
      gitBranch: 'feature',
    });
    const summary = summarizeSessionMessages(
      [message],
      root,
      path.join(root, '.claude', 'projects', 'session-one.jsonl'),
      'feature',
      now
    );
    expect(summary?.tool).toBe('bb');
  });

  it('projects only classified git and quality-gate events and safe pending command labels', () => {
    const root = path.resolve('registered-worktree');
    const now = Date.parse('2026-11-30T12:00:00Z');
    const call = (id: string, minute: number, command: string) =>
      parsedMessage({
        uuid: 'call-' + id,
        type: 'assistant',
        timestamp: new Date(now - minute * 60_000),
        content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }],
        toolCalls: [{ id, name: 'Bash', input: { command }, isTask: false }],
        cwd: root,
        gitBranch: 'feature',
      });
    const result = (id: string, minute: number, isError = false) =>
      parsedMessage({
        uuid: 'result-' + id,
        type: 'user',
        timestamp: new Date(now - minute * 60_000),
        content: [{ type: 'tool_result', tool_use_id: id, content: 'private command output' }],
        toolResults: [{ toolUseId: id, content: 'private command output', isError }],
        isMeta: true,
        cwd: root,
        gitBranch: 'feature',
      });
    const messages = [
      call('commit-one', 8, 'git commit -m "ship feature"'),
      result('commit-one', 7),
      call('push-one', 6, 'git push origin feature'),
      result('push-one', 5, true),
      call('config-query', 5, 'npm pkg get scripts.test'),
      result('config-query', 4),
      call('version-query', 4, 'npx jest -v'),
      result('version-query', 3),
      call('pytest-version-query', 4, 'pytest -VV'),
      result('pytest-version-query', 3),
      call('pytest-mixed-version-query', 4, 'pytest -vV'),
      result('pytest-mixed-version-query', 3),
      call('pytest-cache-query', 4, 'pytest --cache-show'),
      result('pytest-cache-query', 3),
      call('pytest-fixture-query', 4, 'pytest --funcargs'),
      result('pytest-fixture-query', 3),
      call('collection-query', 4, 'vitest --config vitest.config.ts list'),
      result('collection-query', 3),
      call('silent-list-query', 4, 'vitest --silent passed-only list'),
      result('silent-list-query', 3),
      call('gate-one', 4, 'pnpm --filter app test:e2e'),
      result('gate-one', 3),
      call('gate-coverage', 3, 'vitest --run --coverage'),
      result('gate-coverage', 2),
      call('gate-forwarded', 2, 'npm run test -- -v'),
      result('gate-forwarded', 1),
      call('coverage-list-query', 2, 'vitest --coverage list'),
      result('coverage-list-query', 1),
      call('pending-one', 1, 'pnpm lint -- --secret=do-not-expose'),
      call('pending-coverage', 0, 'npx vitest --coverage'),
      call('pending-forwarded', 0, 'npm run test -- -v'),
      call('pending-coverage-list', 0, 'vitest --coverage list'),
      call('pending-other', 0, 'cd ../other-project && git push'),
      call('pending-conditional', 0, 'true || git push'),
      call('pending-preview', 0, 'git push --dry-run origin feature'),
      call('pending-gate-query', 0, 'pnpm list test'),
      call('pending-version-query', 0, 'npx vitest -v'),
      call('pending-pytest-version-query', 0, 'pnpm exec pytest -VV'),
      call('pending-pytest-mixed-version-query', 0, 'npx pytest -vV'),
      call('pending-pytest-cache-query', 0, 'pnpm exec pytest --cache-show=cache/*'),
      call('pending-pytest-fixture-query', 0, 'pnpm exec pytest --funcargs'),
      call('pending-collection-query', 0, 'pytest --collectonly'),
      call('pending-silent-list-query', 0, 'npx vitest --silent passed-only list'),
    ];
    const summary = summarizeSessionMessages(
      messages,
      root,
      path.join(root, '.claude', 'projects', 'session-one.jsonl'),
      'feature',
      now,
      {
        id: 'session-one',
        isOngoing: true,
        model: undefined,
        firstMessage: undefined,
        contextConsumption: undefined,
      }
    );
    expect(summary?.state).toBe('running');
    expect(summary?.activityState).toBe('tool');
    expect(summary?.events).toEqual([
      expect.objectContaining({ kind: 'commit', label: 'git commit', ok: true }),
      expect.objectContaining({ kind: 'push', label: 'git push', ok: false }),
      expect.objectContaining({ kind: 'gate', label: 'tests', ok: true }),
      expect.objectContaining({ kind: 'gate', label: 'tests', ok: true }),
      expect.objectContaining({ kind: 'gate', label: 'tests', ok: true }),
    ]);
    expect(summary?.commands).toEqual([
      expect.objectContaining({ command: 'quality check', branch: 'feature' }),
      expect.objectContaining({ command: 'tests', branch: 'feature' }),
      expect.objectContaining({ command: 'tests', branch: 'feature' }),
    ]);
    expect(JSON.stringify(summary)).not.toContain('do-not-expose');
    expect(JSON.stringify(summary)).not.toContain('private command output');
  });

  it('reports Git activity only for commands that run Git, not for quoted argument text', () => {
    const root = path.resolve('registered-worktree');
    const now = Date.parse('2026-11-30T12:00:00Z');
    const messages = [
      ["rg 'git push' README.md", 'search-push'],
      ['echo "git commit -m ship" | tee notes.txt', 'echo-commit'],
      ['grep -n git\\ push docs/*.md', 'escaped-push'],
      ['git log --grep "git push"', 'log-push'],
      ['cd ../other-project && git push', 'other-worktree'],
      ['cd repo && GIT_TRACE=0 git -C . -c core.pager=cat push origin feature', 'unknown-worktree'],
      ['git -C ../other-project push', 'git-directory'],
      ['git --git-dir=other push', 'git-dir'],
      ['GIT_DIR=other git push', 'environment-directory'],
      ['env -C other git push', 'wrapper-directory'],
      ["bash -lc 'cd other && git push'", 'nested-directory'],
      ['git switch other && git push', 'changed-branch'],
      ['git -c core.worktree=other push', 'config-directory'],
      ['sudo -D other git push', 'sudo-directory'],
      ['git commit -m "unterminated', 'unclosed-quote'],
      ['git push; ' + 'x'.repeat(2_048), 'truncated-command'],
      ['GIT_TRACE=0 git -C . -c core.pager=cat push origin feature', 'real-push'],
      ['sudo git commit -m fixture', 'sudo-commit'],
      ["bash -lc 'git commit -m ship'", 'nested-commit'],
      ['git commit -m "ship; feature"', 'quoted-separator'],
      ['if git push origin feature; then echo pushed; fi', 'keyword-push'],
      ['true || git push', 'short-circuit'],
      ['false && git push', 'skipped-push'],
      ['git push || true', 'masked-failure'],
      ['git push; true', 'last-status'],
      ['git push | cat', 'pipeline-status'],
      ['git push &', 'background-status'],
      ['! git push', 'negated-status'],
      ['{ git push; }', 'compound-status'],
      ['(git push)', 'subshell-status'],
      ['git push\ntrue', 'newline-status'],
      ["bash -lc 'true || git push'", 'nested-conditional'],
      ["bash -n -c 'git push'", 'syntax-only'],
      ['git push > out', 'redirect'],
      ['git push "$(echo feature)"', 'substitution'],
      ["'' git push", 'empty-executable'],
      ['git push --dry-run origin feature', 'push-preview'],
      ['git push -n origin feature', 'short-push-preview'],
      ['git push -fn origin feature', 'clustered-push-preview'],
      ['git push --dry origin feature', 'abbreviated-push-preview'],
      ['git commit --dry-run -m fixture', 'commit-preview'],
      ['git commit --dry -m fixture', 'abbreviated-commit-preview'],
      ['git commit --short', 'short-status-preview'],
      ['git commit --porcelain', 'porcelain-status-preview'],
      ['git commit --long', 'long-status-preview'],
      ['git commit -az', 'nul-status-preview'],
      ["bash -lc 'git push -n'", 'wrapped-preview'],
      ['git push --porcelain origin feature', 'porcelain-push'],
      ['git commit -n -m fixture', 'no-verify-commit'],
      ['git commit -m "ship --dry-run"', 'literal-message'],
    ].flatMap(([command, id], index) => [
      parsedMessage({
        uuid: 'call-' + id,
        type: 'assistant',
        timestamp: new Date(now - (120 - index * 2) * 60_000),
        content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }],
        toolCalls: [{ id, name: 'Bash', input: { command }, isTask: false }],
        cwd: root,
        gitBranch: 'feature',
      }),
      parsedMessage({
        uuid: 'result-' + id,
        type: 'user',
        timestamp: new Date(now - (119 - index * 2) * 60_000),
        content: [{ type: 'tool_result', tool_use_id: id, content: 'output' }],
        toolResults: [{ toolUseId: id, content: 'output', isError: false }],
        isMeta: true,
        cwd: root,
        gitBranch: 'feature',
      }),
    ]);
    const summary = summarizeSessionMessages(
      messages,
      root,
      path.join(root, '.claude', 'projects', 'session-one.jsonl'),
      'feature',
      now
    );
    expect(summary?.events).toEqual([
      expect.objectContaining({ kind: 'push', label: 'git push', ok: true }),
      expect.objectContaining({ kind: 'commit', label: 'git commit', ok: true }),
      expect.objectContaining({ kind: 'commit', label: 'git commit', ok: true }),
      expect.objectContaining({ kind: 'commit', label: 'git commit', ok: true }),
      expect.objectContaining({ kind: 'push', label: 'git push', ok: true }),
      expect.objectContaining({ kind: 'commit', label: 'git commit', ok: true }),
      expect.objectContaining({ kind: 'commit', label: 'git commit', ok: true }),
    ]);
  });

  it('folds subagent branch activity and paired branch-creation commands into the parent without exposing subagent text', () => {
    const root = path.resolve('registered-worktree');
    const now = Date.parse('2026-11-30T12:00:00Z');
    const call = (id: string, minute: number, command: string) =>
      parsedMessage({
        uuid: 'call-' + id,
        type: 'assistant',
        timestamp: new Date(now - minute * 60_000),
        content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }],
        toolCalls: [{ id, name: 'Bash', input: { command }, isTask: false }],
        cwd: root,
        gitBranch: 'feature',
      });
    const result = (id: string, minute: number, isError = false) =>
      parsedMessage({
        uuid: 'result-' + id,
        type: 'user',
        timestamp: new Date(now - minute * 60_000),
        content: [
          { type: 'tool_result', tool_use_id: id, content: 'private branch command output' },
        ],
        toolResults: [{ toolUseId: id, content: 'private branch command output', isError }],
        isMeta: true,
        cwd: root,
        gitBranch: 'feature',
      });
    const subagent = parsedMessage({
      uuid: 'subagent-message',
      type: 'assistant',
      timestamp: new Date(now - 30_000),
      content: [{ type: 'text', text: 'private subagent conversation' }],
      cwd: root,
      gitBranch: 'subagent-branch',
      isSidechain: true,
      agentId: 'agent-child',
    });
    const summary = summarizeSessionMessages(
      [
        call('checkout', 9, 'git checkout -b checkout-feature'),
        result('checkout', 8),
        call('switch', 7, 'git switch -c switch-feature'),
        result('switch', 6),
        call('worktree', 5, 'git worktree add -b worktree-feature /tmp/worktree-feature'),
        result('worktree', 4),
        call('gh-pr', 3, 'gh pr create --head=owner:pull-request-feature'),
        result('gh-pr', 2),
        call('push-head', 1, 'git push origin HEAD:refs/heads/pushed-feature'),
        result('push-head', 1),
        call('preview-head', 1, 'git push -n origin HEAD:refs/heads/preview-feature'),
        result('preview-head', 1),
        call('cross-worktree', 2, 'cd ../other-project && git checkout -b cross-worktree'),
        result('cross-worktree', 1),
        call('skipped-branch', 2, 'true || git checkout -b skipped-feature'),
        result('skipped-branch', 1),
        call('failed', 1, 'git switch -c failed-feature'),
        result('failed', 0, true),
        subagent,
      ],
      root,
      path.join(root, '.claude', 'projects', 'session-one.jsonl'),
      'feature',
      now,
      {
        id: 'session-one',
        isOngoing: true,
        model: undefined,
        firstMessage: 'Implement the project',
        contextConsumption: undefined,
      }
    );
    expect(summary).not.toBeNull();
    expect(summary?.branchActivity['checkout-feature']).toHaveLength(1);
    expect(summary?.branchActivity['switch-feature']).toHaveLength(1);
    expect(summary?.branchActivity['worktree-feature']).toHaveLength(1);
    expect(summary?.branchActivity['pull-request-feature']).toHaveLength(1);
    expect(summary?.branchActivity['pushed-feature']).toHaveLength(1);
    expect(summary?.branchActivity['preview-feature']).toBeUndefined();
    expect(summary?.branchActivity['failed-feature']).toBeUndefined();
    expect(summary?.branchActivity['cross-worktree']).toBeUndefined();
    expect(summary?.branchActivity['skipped-feature']).toBeUndefined();
    expect(summary?.branchActivity['subagent-branch']).toHaveLength(1);
    expect(summary?.recent).toEqual([]);
    expect(JSON.stringify(summary)).not.toContain('private subagent conversation');
    expect(JSON.stringify(summary)).not.toContain('private branch command output');
  });

  it('keeps twelve bounded redacted recent messages for the original detail panel', () => {
    const root = path.resolve('registered-worktree');
    const now = Date.parse('2026-11-30T12:00:00Z');
    const messages = Array.from({ length: 15 }, (_, index) =>
      parsedMessage({
        uuid: 'message-' + index,
        type: index % 2 === 0 ? 'user' : 'assistant',
        timestamp: new Date(now - (15 - index) * 1_000),
        content: 'message-' + index + ' ' + 'x'.repeat(800) + ' API_KEY=secret-value',
        cwd: root,
        gitBranch: 'feature',
      })
    );
    const summary = summarizeSessionMessages(
      messages,
      root,
      path.join(root, '.claude', 'projects', 'session-one.jsonl'),
      'feature',
      now
    );
    expect(summary?.recent).toHaveLength(12);
    expect(summary?.recent[0]?.text).toContain('message-3');
    expect(summary?.recent.every((message) => message.text.length <= 700)).toBe(true);
    expect(JSON.stringify(summary)).not.toContain('secret-value');
  });

  it('reads OpenCode sessions from a read-only database scoped to the exact worktree', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'pr-monitor-opencode-'));
    const worktree = path.join(root, 'worktree');
    const dataHome = path.join(root, 'data');
    const databasePath = path.join(dataHome, 'opencode', 'opencode.db');
    const now = Date.parse('2026-11-30T12:00:00Z');
    let database: DatabaseSync | undefined;
    try {
      await mkdir(worktree, { recursive: true });
      await mkdir(path.dirname(databasePath), { recursive: true });
      database = new DatabaseSync(databasePath);
      database.exec(
        'CREATE TABLE session_v2 (' +
          'id TEXT PRIMARY KEY, title TEXT, directory TEXT, model TEXT, time_created INTEGER, ' +
          'time_updated INTEGER, time_busy INTEGER, cost REAL, tokens_input INTEGER, tokens_output INTEGER, ' +
          'parent_id TEXT, time_archived INTEGER);' +
          'CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER)'
      );
      const insert = database.prepare(
        'INSERT INTO session_v2 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      insert.run(
        'ses_project_one',
        'OpenCode board session',
        worktree,
        JSON.stringify({ id: 'openai/gpt-4o' }),
        now - 5 * 60_000,
        now - 60_000,
        0,
        0.42,
        1_000,
        500,
        null,
        null
      );
      insert.run(
        'ses_other_project',
        'Do not include',
        path.join(root, 'other'),
        JSON.stringify({ id: 'openai/gpt-4o' }),
        now - 5 * 60_000,
        now - 60_000,
        0,
        0.1,
        100,
        100,
        null,
        null
      );
      const insertMessage = database.prepare('INSERT INTO message VALUES (?, ?, ?)');
      insertMessage.run('message-one', 'ses_project_one', now - 30 * 60_000);
      insertMessage.run('message-two', 'ses_project_one', now - 29 * 60_000);
      insertMessage.run('message-three', 'ses_project_one', now - 5 * 60_000);
      database.close();
      database = undefined;

      const result = await observeOpenCodeSessions({
        worktree: { id: 'project-one', path: worktree },
        branch: 'feature',
        dataHome,
        now: () => now,
        signal: new AbortController().signal,
      });
      expect(result.sessions).toHaveLength(1);
      expect(result.coverage).toBe('complete');
      expect(result.sessions[0]).toMatchObject({
        worktreeId: 'project-one',
        tool: 'opencode',
        title: 'OpenCode board session',
        folder: 'worktree',
        branch: 'feature',
        state: 'idle',
        model: 'openai/gpt-4o',
        costUsd: 0.42,
        tokens: 1_500,
        contextPct: null,
      });
      expect(result.sessions[0]?.activity).toHaveLength(2);
      expect(result.sessions[0]?.start).toBe(new Date(now - 30 * 60_000).toISOString());
      expect(result.sessions[0]?.branchActivity).toEqual({});
      expect(JSON.stringify(result)).not.toContain(dataHome);
      expect(JSON.stringify(result)).not.toContain(worktree);
    } finally {
      database?.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('distinguishes a missing OpenCode database from an unsupported existing schema', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'pr-monitor-opencode-coverage-'));
    const worktree = path.join(root, 'worktree');
    const dataHome = path.join(root, 'data');
    const databasePath = path.join(dataHome, 'opencode', 'opencode.db');
    try {
      await mkdir(worktree, { recursive: true });
      const missing = await observeOpenCodeSessions({
        worktree: { id: 'project-one', path: worktree },
        branch: 'feature',
        dataHome,
        signal: new AbortController().signal,
      });
      expect(missing).toEqual({ sessions: [], coverage: 'unavailable' });

      await mkdir(path.dirname(databasePath), { recursive: true });
      const database = new DatabaseSync(databasePath);
      database.exec('CREATE TABLE legacy_session (id TEXT PRIMARY KEY, title TEXT)');
      database.close();
      const migrated = await observeOpenCodeSessions({
        worktree: { id: 'project-one', path: worktree },
        branch: 'feature',
        dataHome,
        signal: new AbortController().signal,
      });
      expect(migrated).toEqual({ sessions: [], coverage: 'partial' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('caps OpenCode session reads and reports partial coverage when the fifth row is omitted', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'pr-monitor-opencode-cap-'));
    const worktree = path.join(root, 'worktree');
    const dataHome = path.join(root, 'data');
    const databasePath = path.join(dataHome, 'opencode', 'opencode.db');
    const now = Date.parse('2026-11-30T12:00:00Z');
    let database: DatabaseSync | undefined;
    try {
      await mkdir(worktree, { recursive: true });
      await mkdir(path.dirname(databasePath), { recursive: true });
      database = new DatabaseSync(databasePath);
      database.exec(
        'CREATE TABLE session_v2 (' +
          'id TEXT PRIMARY KEY, title TEXT, directory TEXT, model TEXT, time_created INTEGER, ' +
          'time_updated INTEGER, time_busy INTEGER, cost REAL, tokens_input INTEGER, tokens_output INTEGER, ' +
          'parent_id TEXT, time_archived INTEGER);' +
          'CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER)'
      );
      const insert = database.prepare(
        'INSERT INTO session_v2 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      for (let index = 0; index < 5; index++) {
        insert.run(
          `ses_project_${index}`,
          `OpenCode session ${index}`,
          worktree,
          JSON.stringify({ id: 'openai/gpt-4o' }),
          now - 5 * 60_000,
          now - 60_000,
          0,
          0.1,
          100,
          50,
          null,
          null
        );
      }
      database.close();
      database = undefined;
      const result = await observeOpenCodeSessions({
        worktree: { id: 'project-one', path: worktree },
        branch: 'feature',
        dataHome,
        now: () => now,
        signal: new AbortController().signal,
      });
      expect(result.sessions).toHaveLength(4);
      expect(result.coverage).toBe('partial');
    } finally {
      database?.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('enriches only matching Conductor workspace sessions and never trusts stale working status', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'pr-monitor-conductor-'));
    const worktree = path.join(root, 'future-FU123');
    const databasePath = path.join(root, 'conductor.db');
    let database: DatabaseSync | undefined;
    try {
      await mkdir(worktree, { recursive: true });
      database = new DatabaseSync(databasePath);
      database.exec(
        'CREATE TABLE workspaces (id TEXT PRIMARY KEY, directory_name TEXT, branch TEXT);' +
          'CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, claude_session_id TEXT, status TEXT, ' +
          'model TEXT, estimated_cost_usd REAL, total_tokens INTEGER, context_used_percent REAL, workspace_id TEXT);' +
          'CREATE TABLE workspace_pull_requests (workspace_id TEXT, number INTEGER, unlinked_at TEXT);'
      );
      database
        .prepare('INSERT INTO workspaces VALUES (?, ?, ?)')
        .run('workspace-one', path.basename(worktree), 'feature');
      database
        .prepare('INSERT INTO workspaces VALUES (?, ?, ?)')
        .run('workspace-other', path.basename(worktree) + '-other', 'feature');
      const insertSession = database.prepare(
        'INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      insertSession.run(
        'conductor-one',
        'Conductor title API_KEY=secret-value',
        'session-one',
        'working',
        'claude-sonnet',
        0.25,
        12_345,
        48,
        'workspace-one'
      );
      insertSession.run(
        'conductor-other',
        'Wrong workspace session',
        'session-one',
        'working',
        'claude-haiku',
        9,
        999,
        90,
        'workspace-other'
      );
      const insertLink = database.prepare('INSERT INTO workspace_pull_requests VALUES (?, ?, ?)');
      insertLink.run('workspace-one', 7, null);
      insertLink.run('workspace-one', 8, null);
      insertLink.run('workspace-one', 9, '2026-11-29T00:00:00.000Z');
      insertLink.run('workspace-other', 10, null);
      database.close();
      database = undefined;

      const registered = new Map([
        [
          'session-one',
          {
            id: 'session-one',
            isOngoing: true,
            model: undefined,
            firstMessage: undefined,
            contextConsumption: undefined,
          },
        ],
      ]);
      const current = await readConductorSessionMetadata(
        ['session-one', 'unregistered'],
        worktree,
        'feature',
        registered,
        { databasePath, platform: 'darwin' }
      );
      expect(current.get('session-one')).toMatchObject({
        tool: 'conductor',
        title: 'Conductor title API_KEY=[redacted]',
        folder: 'future-FU123',
        branch: 'feature',
        state: 'running',
        model: 'claude-sonnet',
        costUsd: 0.25,
        tokens: 12_345,
        contextPct: 48,
        linkedPullRequestNumbers: [7, 8],
      });
      expect(current.has('unregistered')).toBe(false);

      const staleRegistered = new Map([
        [
          'session-one',
          {
            id: 'session-one',
            isOngoing: false,
            model: undefined,
            firstMessage: undefined,
            contextConsumption: undefined,
          },
        ],
      ]);
      const stale = await readConductorSessionMetadata(
        ['session-one'],
        worktree,
        'feature',
        staleRegistered,
        { databasePath, platform: 'darwin' }
      );
      expect(stale.get('session-one')?.state).toBe('unknown');

      const wrongBranch = await readConductorSessionMetadata(
        ['session-one'],
        worktree,
        'main',
        registered,
        { databasePath, platform: 'darwin' }
      );
      expect(wrongBranch.size).toBe(0);

      const controlFolder = 'future-\u0001FU123\u001f\u007f';
      database = new DatabaseSync(databasePath);
      database
        .prepare('UPDATE workspaces SET directory_name = ? WHERE id = ?')
        .run(controlFolder, 'workspace-one');
      database.close();
      database = undefined;
      // The metadata adapter does not access this path; avoid creating platform-invalid filenames.
      const sanitized = await readConductorSessionMetadata(
        ['session-one'],
        path.join(root, controlFolder),
        'feature',
        registered,
        { databasePath, platform: 'darwin' }
      );
      expect(sanitized.get('session-one')?.folder).toBe('future-FU123');
    } finally {
      database?.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects non-absolute, symlinked and oversized transcripts and tolerates retired worktrees', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'pr-monitor-session-boundaries-'));
    const storage = path.join(root, 'registered');
    const worktree = path.join(root, 'worktree');
    const external = path.join(root, 'outside.jsonl');
    const sessionId = 'session-one';
    const sessionPath = path.join(storage, sessionId + '.jsonl');
    try {
      await mkdir(storage, { recursive: true });
      await mkdir(worktree, { recursive: true });
      await writeFile(
        external,
        '{"type":"user","uuid":"u","timestamp":"2026-11-30T12:00:00Z","message":{"role":"user","content":"outside"}}\n'
      );

      const nonAbsolute = await observeRegisteredSessions({
        worktree: { id: 'project-one', path: worktree, sessions: [sessionId] },
        branch: 'feature',
        resolveSessionPath: async () => path.relative(root, sessionPath),
        signal: new AbortController().signal,
      });
      expect(nonAbsolute.sessions).toEqual([]);
      expect(nonAbsolute.coverage).toBe('partial');

      if (process.platform !== 'win32') {
        await symlink(external, sessionPath);
        const symlinked = await observeRegisteredSessions({
          worktree: { id: 'project-one', path: worktree, sessions: [sessionId] },
          branch: 'feature',
          resolveSessionPath: async () => sessionPath,
          signal: new AbortController().signal,
        });
        expect(symlinked.sessions).toEqual([]);
        expect(symlinked.coverage).toBe('partial');
        await rm(sessionPath);
      }

      await writeFile(sessionPath, 'x');
      await truncate(sessionPath, 1024 * 1024 + 1);
      const oversized = await observeRegisteredSessions({
        worktree: { id: 'project-one', path: worktree, sessions: [sessionId] },
        branch: 'feature',
        resolveSessionPath: async () => sessionPath,
        signal: new AbortController().signal,
      });
      expect(oversized.sessions).toEqual([]);
      expect(oversized.coverage).toBe('partial');

      await rm(worktree, { recursive: true, force: true });
      const retired = await observeRegisteredSessions({
        worktree: { id: 'project-one', path: worktree, sessions: [sessionId] },
        branch: 'feature',
        resolveSessionPath: async () => sessionPath,
        signal: new AbortController().signal,
      });
      expect(retired.sessions).toEqual([]);
      expect(retired.coverage).toBe('partial');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reads only registered bounded session files and emits no transcript paths', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'pr-monitor-session-'));
    const storage = path.join(root, 'registered-sessions');
    const worktree = path.join(root, 'worktree');
    const sessionId = 'session-one';
    const sessionPath = path.join(storage, sessionId + '.jsonl');
    const now = new Date();
    try {
      await mkdir(storage, { recursive: true });
      await mkdir(worktree, { recursive: true });
      const entries = [
        {
          type: 'user',
          uuid: 'user-one',
          parentUuid: null,
          isSidechain: false,
          userType: 'external',
          cwd: worktree,
          sessionId,
          version: '1.0.0',
          gitBranch: 'feature',
          timestamp: new Date(now.getTime() - 60_000).toISOString(),
          message: { role: 'user', content: 'Build the board' },
        },
        {
          type: 'assistant',
          uuid: 'assistant-one',
          parentUuid: 'user-one',
          isSidechain: false,
          userType: 'external',
          cwd: worktree,
          sessionId,
          version: '1.0.0',
          gitBranch: 'feature',
          timestamp: now.toISOString(),
          requestId: 'request-one',
          message: {
            role: 'assistant',
            model,
            id: 'message-one',
            type: 'message',
            content: [{ type: 'text', text: 'The board is ready.' }],
            stop_reason: 'end_turn',
            stop_sequence: null,
            usage: { input_tokens: 100, output_tokens: 50 },
          },
        },
      ];
      await writeFile(sessionPath, entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
      const result = await observeRegisteredSessions({
        worktree: { id: 'project-one', path: worktree, sessions: [sessionId, '../unregistered'] },
        branch: 'feature',
        resolveSessionPath: async (projectId, id) => {
          expect(projectId).toBe('project-one');
          return id === sessionId ? sessionPath : path.join(storage, id + '.jsonl');
        },
        signal: new AbortController().signal,
      });
      expect(result.sessions).toHaveLength(1);
      expect(result.coverage).toBe('partial');
      expect(result.sessions[0]).toMatchObject({
        worktreeId: 'project-one',
        tool: 'local-session',
        state: 'idle',
        title: 'Build the board',
        branch: 'feature',
      });
      expect(JSON.stringify(result)).not.toContain(storage);
      expect(JSON.stringify(result)).not.toContain(worktree);
      const noRegisteredSessions = await observeRegisteredSessions({
        worktree: { id: 'project-one', path: worktree, sessions: [sessionId] },
        branch: 'feature',
        resolveSessionPath: async () => sessionPath,
        sessionMetadata: [],
        signal: new AbortController().signal,
      });
      expect(noRegisteredSessions.sessions).toEqual([]);
      expect(noRegisteredSessions.coverage).toBe('unavailable');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
