// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  localProcessCommand,
  localProcessTool,
  observeLocalProcesses,
} from '../../../src/features/pr-monitor/main/adapters/output/localProcesses';

import type { LocalProcessRecord } from '../../../src/features/pr-monitor/main/infrastructure/localProcessTypes';
import type { TeamAgentRuntimeSnapshot } from '@shared/types';

const now = Date.parse('2026-12-01T20:00:00Z');
const macResourceRoot = '/Applications/Agent Teams AI.app/Contents/Resources/legacy-agent-host';
const macBun = `${macResourceRoot}/native/opencode-v2/bun`;
const macChild = `${macResourceRoot}/host/packages/0000/dist/adapters/providers/OpenCodeV2EmbeddedChild.js`;
const macCommand = `${macBun} --no-env-file --config=/dev/null --no-install ${macChild}`;
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'TEST-pr-monitor-process-'));
  roots.push(root);
  await mkdir(path.join(root, 'src'));
  await mkdir(path.join(root, '.git'));
  await writeFile(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/feature\n');
  const worktree = { id: 'registered', path: root, branch: 'feature' };
  const record = (changes: Partial<LocalProcessRecord> = {}): LocalProcessRecord => ({
    pid: 123,
    parentPid: 1,
    cwd: root,
    command: 'claude --model sonnet',
    startedAt: now - 60_000,
    startIdentity: 'birth:123',
    ...changes,
  });
  const read = vi.fn(async () => ({ processes: [record()], coverage: 'complete' as const }));
  return {
    root,
    worktree,
    record,
    read,
    input: {
      worktrees: [worktree],
      signal: new AbortController().signal,
      source: { read },
      now: () => now,
    },
  };
}

describe('scoped native process observations', () => {
  it('keeps a real native process independently of an idle or absent transcript', async () => {
    const f = await fixture();
    const result = await observeLocalProcesses(f.input);
    expect(result.coverage).toBe('complete');
    expect(result.processes).toEqual([
      expect.objectContaining({
        worktreeId: 'registered',
        branch: 'feature',
        tool: 'claude-code',
        folder: '.',
        pid: 123,
        source: 'os',
        startedAt: '2026-12-01T19:59:00.000Z',
      }),
    ]);
    expect(result.processes[0]?.id).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(result)).not.toContain(f.root);
    expect(f.read).toHaveBeenCalledWith([f.root], f.input.signal);
  });

  it.each([
    [
      'packaged POSIX',
      '/resources/native/opencode-v2/bun --no-env-file --config=/dev/null --no-install /resources/legacy-agent-host/dist/adapters/providers/OpenCodeV2EmbeddedChild.js',
    ],
    [
      'source POSIX',
      '/resources/runtime/bun/bun --no-env-file --config=/dev/null --no-install /workspace/legacy-agent-host/src/adapters/providers/OpenCodeV2EmbeddedChild.ts',
    ],
    [
      'packaged Windows',
      '"C:\\Program Files\\Agent Teams\\native\\opencode-v2\\bun.exe" --no-env-file --config=NUL --no-install "C:\\Program Files\\Agent Teams\\legacy-agent-host\\dist\\adapters\\providers\\OpenCodeV2EmbeddedChild.js"',
    ],
    ['unquoted macOS bundle', macCommand],
    [
      'unquoted Linux bundle',
      '/opt/Agent Teams AI/resources/legacy-agent-host/native/opencode-v2/bun --no-env-file --config=/dev/null --no-install /opt/Agent Teams AI/resources/legacy-agent-host/host/packages/0000/dist/adapters/providers/OpenCodeV2EmbeddedChild.js',
    ],
  ])(
    'observes the %s OpenCode V2 child and its descendant without a runtime snapshot',
    async (_kind, command) => {
      const f = await fixture();
      f.read.mockResolvedValue({
        coverage: 'complete',
        processes: [
          f.record({ command }),
          f.record({
            pid: 124,
            parentPid: 123,
            startIdentity: 'birth:124',
            command: 'pnpm test',
            cwd: path.join(f.root, 'src'),
          }),
          f.record({ pid: 125, startIdentity: 'birth:125', command: 'pnpm unrelated' }),
        ],
      });
      const result = await observeLocalProcesses(f.input);
      expect(result.coverage).toBe('complete');
      expect(result.processes).toEqual([
        expect.objectContaining({ pid: 123, tool: 'opencode', source: 'os', folder: '.' }),
        expect.objectContaining({
          pid: 124,
          tool: 'opencode',
          source: 'os',
          folder: 'src',
          command: 'pnpm test',
        }),
      ]);
    }
  );

  it.each([
    ['unrelated Bun script', 'bun --no-env-file --config=/dev/null --no-install unrelated.js'],
    ['changed flags', 'bun --preload --config=/dev/null --no-install OpenCodeV2EmbeddedChild.js'],
    [
      'reordered flags',
      'bun --no-install --config=/dev/null --no-env-file OpenCodeV2EmbeddedChild.js',
    ],
    [
      'non-null config',
      'bun --no-env-file --config=custom.toml --no-install OpenCodeV2EmbeddedChild.js',
    ],
    [
      'prompt mention',
      'bun unrelated.js "--no-env-file --config=/dev/null --no-install OpenCodeV2EmbeddedChild.js"',
    ],
    [
      'multiple child positions',
      'bun --no-env-file --config=/dev/null --no-install OpenCodeV2EmbeddedChild.js OpenCodeV2EmbeddedChild.ts',
    ],
    [
      'extra arguments',
      'bun --no-env-file --config=/dev/null --no-install OpenCodeV2EmbeddedChild.js --prompt test',
    ],
    [
      'different runtime',
      'node --no-env-file --config=/dev/null --no-install OpenCodeV2EmbeddedChild.js',
    ],
    [
      'executable wrapper',
      'bun.cmd --no-env-file --config=NUL --no-install OpenCodeV2EmbeddedChild.js',
    ],
    [
      'different extension',
      'bun --no-env-file --config=/dev/null --no-install OpenCodeV2EmbeddedChild.mjs',
    ],
    ['unquoted bundle with extra argv', `${macCommand} --prompt test`],
    ['unquoted bundle with multiple child positions', `${macCommand} ${macChild}`],
    ['unquoted bundle with multiple executable positions', `${macBun} ${macCommand}`],
    ['unquoted bundle command in a prompt', `bun unrelated.js "${macCommand}"`],
    [
      'unquoted bundle with another resource root',
      `${macBun} --no-env-file --config=/dev/null --no-install ${macChild.replace('Agent Teams AI.app', 'Other App.app')}`,
    ],
  ])('does not infer OpenCode V2 from %s', (_kind, command) => {
    expect(localProcessTool(command)).toBeUndefined();
  });

  it('inherits only a same-worktree agent ancestor and suppresses wrapper duplicates', async () => {
    const f = await fixture();
    f.read.mockResolvedValue({
      coverage: 'complete',
      processes: [
        f.record(),
        f.record({ pid: 124, parentPid: 123, command: 'pnpm test', cwd: path.join(f.root, 'src') }),
        f.record({ pid: 125, parentPid: 124, command: 'pnpm test', cwd: path.join(f.root, 'src') }),
        f.record({ pid: 126, parentPid: 999, command: 'pnpm unrelated' }),
        f.record({
          pid: 127,
          parentPid: 123,
          command: 'pnpm foreign',
          cwd: path.join(f.root, '..', 'OTHER'),
        }),
        f.record({
          pid: 128,
          parentPid: 123,
          command: 'pnpm recycled-parent',
          startedAt: now - 120_000,
        }),
      ],
    });
    const result = await observeLocalProcesses(f.input);
    expect(result.processes.map((item) => item.command)).toEqual([
      'claude --model sonnet',
      'pnpm test',
    ]);
    expect(result.processes[1]?.folder).toBe('src');
    expect(result.coverage).toBe('partial');
  });

  it('keeps independent agents that run an identical command', async () => {
    const f = await fixture();
    f.read.mockResolvedValue({
      coverage: 'complete',
      processes: [
        f.record(),
        f.record({ pid: 223, startIdentity: 'birth:223' }),
        f.record({ pid: 224, parentPid: 123, command: 'pnpm test', cwd: path.join(f.root, 'src') }),
        f.record({ pid: 225, parentPid: 223, command: 'pnpm test', cwd: path.join(f.root, 'src') }),
      ],
    });
    const result = await observeLocalProcesses(f.input);
    expect(result.processes.map((item) => [item.pid, item.command])).toEqual([
      [123, 'claude --model sonnet'],
      [223, 'claude --model sonnet'],
      [224, 'pnpm test'],
      [225, 'pnpm test'],
    ]);
    expect(new Set(result.processes.map((item) => item.id)).size).toBe(4);
    expect(result.coverage).toBe('complete');
  });

  it('prefers current strong Agent Teams evidence but verifies native cwd and process identity', async () => {
    const f = await fixture();
    f.read.mockResolvedValue({
      coverage: 'complete',
      processes: [f.record({ command: 'node runner.js' })],
    });
    const snapshot: TeamAgentRuntimeSnapshot = {
      teamName: 'TEST-team',
      runId: 'TEST-run',
      updatedAt: new Date(now).toISOString(),
      members: {
        lead: {
          memberName: 'lead',
          alive: true,
          restartable: false,
          livenessKind: 'runtime_process',
          providerId: 'codex',
          pid: 123,
          cwd: f.root,
          updatedAt: new Date(now).toISOString(),
        },
      },
    };
    const runtime = {
      listTeams: async () => [{ teamName: 'TEST-team', projectPath: f.root }],
      snapshot: vi.fn(async () => snapshot),
    };
    expect((await observeLocalProcesses({ ...f.input, runtime })).processes[0]).toMatchObject({
      source: 'agent-teams',
      tool: 'codex',
    });
    snapshot.members.lead!.livenessKind = 'stale_metadata';
    expect((await observeLocalProcesses({ ...f.input, runtime })).processes).toEqual([]);
    snapshot.members.lead!.livenessKind = 'runtime_process';
    snapshot.members.lead!.updatedAt = new Date(now - 121_000).toISOString();
    expect((await observeLocalProcesses({ ...f.input, runtime })).processes).toEqual([]);
  });

  it('rejects unknown birth identity, future starts and ambiguous worktree roots', async () => {
    const f = await fixture();
    f.read.mockResolvedValue({
      coverage: 'complete',
      processes: [f.record({ startIdentity: '' }), f.record({ pid: 124, startedAt: now + 1 })],
    });
    expect(await observeLocalProcesses(f.input)).toEqual({ processes: [], coverage: 'partial' });
    expect(
      await observeLocalProcesses({
        ...f.input,
        worktrees: [f.worktree, { ...f.worktree, id: 'alias' }],
      })
    ).toEqual({ processes: [], coverage: 'unavailable' });
  });

  it('does not turn source denial or cancellation into known absence', async () => {
    const f = await fixture();
    f.read.mockRejectedValue(new Error('Permission denied: private process details'));
    expect(await observeLocalProcesses(f.input)).toEqual({
      processes: [],
      coverage: 'unavailable',
    });
    const abort = new AbortController();
    f.read.mockImplementation(async () => {
      abort.abort();
      return { processes: [f.record()], coverage: 'complete' };
    });
    expect(await observeLocalProcesses({ ...f.input, signal: abort.signal })).toEqual({
      processes: [],
      coverage: 'unavailable',
    });
  });

  it('retires process evidence when the worktree switches branch during the observation', async () => {
    const f = await fixture();
    f.read.mockImplementation(async () => {
      await writeFile(path.join(f.root, '.git', 'HEAD'), 'ref: refs/heads/OTHER\n');
      return { processes: [f.record()], coverage: 'complete' };
    });
    expect(await observeLocalProcesses(f.input)).toEqual({ processes: [], coverage: 'partial' });
  });

  it('classifies only an executable or its script position and redacts private command arguments', () => {
    expect(localProcessTool('node "/sandbox/claude.js" --fixture')).toBe('claude-code');
    expect(localProcessTool('"C:\\Program Files\\node.exe" "C:\\TEST\\codex.js"')).toBe('codex');
    expect(localProcessTool('echo claude codex')).toBeUndefined();
    expect(localProcessTool('node -e "run claude"')).toBeUndefined();
    const secret = 'ghp_' + 'x'.repeat(32);
    const command = localProcessCommand(
      `claude --api-key "private secret" TOKEN=${secret} /Users/private/project`
    );
    expect(command).not.toContain('private secret');
    expect(command).not.toContain(secret);
    expect(command).not.toContain('/Users/private');
    expect(command.length).toBeLessThanOrEqual(200);
  });
});
