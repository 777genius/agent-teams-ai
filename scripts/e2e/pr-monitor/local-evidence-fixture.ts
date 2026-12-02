import assert from 'node:assert/strict';
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
// Git for Windows maps /dev/null itself; Node's Win32 device path is rejected by Git.
const gitNull = '/dev/null';
const environment = {
  ...Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_'))
  ),
  GIT_CONFIG_GLOBAL: gitNull,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
};

export interface LocalEvidenceFixture {
  project: string;
  otherWorktree: string;
  teamName: string;
  secondTeamName: string;
  worktreeTeamName: string;
  sessionId: string;
  sessionPath: string;
  headSha: string;
  localCommitSha: string;
  baseSha: string;
}

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await exec('git', ['-c', 'core.hooksPath=' + gitNull, ...args], {
    cwd,
    env: environment,
    timeout: 10_000,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  });
  return stdout.trim();
}

async function json(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(value, null, 2) + '\n');
}

/** Same established project-storage codec; actual cwd in each JSONL record is authoritative. */
function projectStorageKey(project: string): string {
  const encoded = project.replace(/[/\\]/g, '-');
  const windows = /^([a-zA-Z]):-(.*)$/.exec(encoded);
  return windows
    ? `${windows[1]!.toUpperCase()}--${windows[2]}`
    : encoded.startsWith('-')
      ? encoded
      : `-${encoded}`;
}

export async function writeIdleSession(fixture: LocalEvidenceFixture): Promise<void> {
  const now = Date.now();
  assert.equal(await git(fixture.project, 'rev-parse', 'HEAD'), fixture.localCommitSha);
  assert.equal(await git(fixture.project, 'rev-parse', 'HEAD^'), fixture.headSha);
  const common = {
    cwd: fixture.project,
    gitBranch: 'TEST-topic',
    sessionId: fixture.sessionId,
    isSidechain: false,
  };
  const userId = randomUUID();
  let parentUuid = userId;
  // Historical JSONL source records, not an agent invocation. Only the commit
  // really occurred in the owned Git fixture; the push is explicitly blocked
  // and the quality result is a labelled transcript fixture, never a test claim.
  const tools = [
    {
      id: 'TEST-local-commit',
      command: 'git commit -m "TEST one unpushed commit"',
      output: `TEST fixture commit ${fixture.localCommitSha}; parent ${fixture.headSha}`,
      isError: false,
    },
    {
      id: 'TEST-local-push',
      command: 'git push origin TEST-topic',
      output: 'TEST transcript fixture: remote push blocked; no remote was contacted.',
      isError: true,
    },
    {
      id: 'TEST-local-gate',
      command: 'pnpm test',
      output: 'TEST transcript fixture: historical quality result, not an executed test suite.',
      isError: false,
    },
  ].flatMap((tool, index) => {
    const callId = randomUUID();
    const resultId = randomUUID();
    const records = [
      {
        ...common,
        uuid: callId,
        parentUuid,
        type: 'assistant',
        timestamp: new Date(now - 110_000 + index * 10_000).toISOString(),
        message: {
          id: tool.id,
          role: 'assistant',
          model: 'claude-sonnet-4-5-20250929',
          content: [
            { type: 'tool_use', id: tool.id, name: 'Bash', input: { command: tool.command } },
          ],
          stop_reason: 'tool_use',
        },
      },
      {
        ...common,
        uuid: resultId,
        parentUuid: callId,
        type: 'user',
        isMeta: true,
        timestamp: new Date(now - 105_000 + index * 10_000).toISOString(),
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: tool.id,
              content: tool.output,
              is_error: tool.isError,
            },
          ],
        },
      },
    ];
    parentUuid = resultId;
    return records;
  });
  const messages = [
    {
      ...common,
      uuid: userId,
      parentUuid: null,
      type: 'user',
      timestamp: new Date(now - 120_000).toISOString(),
      message: { role: 'user', content: 'TEST local conversation for this pull request' },
    },
    ...tools,
    {
      ...common,
      uuid: randomUUID(),
      parentUuid,
      type: 'assistant',
      timestamp: new Date(now - 60_000).toISOString(),
      message: {
        id: 'TEST-assistant-response',
        role: 'assistant',
        model: 'claude-sonnet-4-5-20250929',
        content: [
          {
            type: 'text',
            text:
              'TEST idle transcript; native command observation is independent. GITHUB_TOKEN=ghp_' +
              'a'.repeat(32),
          },
        ],
        usage: {
          input_tokens: 100,
          output_tokens: 20,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
        stop_reason: 'end_turn',
      },
    },
  ];
  await mkdir(path.dirname(fixture.sessionPath), { recursive: true });
  await writeFile(
    fixture.sessionPath,
    messages.map((message) => JSON.stringify(message)).join('\n') + '\n'
  );
}

/** Only creates new test-owned Git data. No fetch, real remote access or runtime launch. */
export async function createLocalEvidenceFixture(input: {
  root: string;
  project: string;
  claude: string;
  userData: string;
  repository?: 'fixture' | 'other-fixture';
}): Promise<LocalEvidenceFixture> {
  const { root, project, claude, userData } = input;
  const repository = input.repository ?? 'fixture';
  await mkdir(project, { recursive: true });
  await git(project, 'init', '--initial-branch=main');
  await git(project, 'config', 'user.name', 'PR Monitor TEST');
  await git(project, 'config', 'user.email', 'pr-monitor-test@example.invalid');
  await git(project, 'config', 'commit.gpgsign', 'false');
  await git(project, 'config', 'core.autocrlf', 'false');
  await git(project, 'remote', 'add', 'origin', `https://github.com/TEST/${repository}.git`);
  await writeFile(path.join(project, 'conflict.txt'), 'baseline\n');
  await writeFile(path.join(project, 'tracked.txt'), 'tracked baseline\n');
  await git(project, 'add', '.');
  await git(project, 'commit', '-m', 'TEST common base');
  await git(project, 'switch', '-c', 'TEST-topic');
  await writeFile(path.join(project, 'conflict.txt'), 'topic side\n');
  await git(project, 'commit', '-am', 'TEST provider head');
  const headSha = await git(project, 'rev-parse', 'HEAD');
  await git(project, 'update-ref', 'refs/remotes/origin/TEST-topic', headSha);
  await git(project, 'branch', '--set-upstream-to=origin/TEST-topic');
  await writeFile(
    path.join(project, 'unpushed.txt'),
    'local commit not present in provider head\n'
  );
  await git(project, 'add', 'unpushed.txt');
  await git(project, 'commit', '-m', 'TEST one unpushed commit');
  const localCommitSha = await git(project, 'rev-parse', 'HEAD');
  const otherWorktree = path.join(root, 'TEST-main-worktree');
  await git(project, 'worktree', 'add', otherWorktree, 'main');
  await writeFile(path.join(otherWorktree, 'conflict.txt'), 'default branch side\n');
  await git(otherWorktree, 'commit', '-am', 'TEST divergent default branch');
  const baseSha = await git(otherWorktree, 'rev-parse', 'HEAD');
  await git(project, 'update-ref', 'refs/remotes/origin/main', baseSha);
  await git(otherWorktree, 'branch', '--set-upstream-to=origin/main');
  await writeFile(path.join(project, 'tracked.txt'), 'dirty tracked change\n');
  await writeFile(path.join(project, 'untracked.txt'), 'untracked change\n');

  // Team IDs cross the real IPC validator, which admits lowercase slug names.
  const teamName = repository === 'fixture' ? 'test-pr-monitor-team' : 'test-pr-monitor-secondary';
  const secondTeamName =
    repository === 'fixture' ? 'test-pr-monitor-same-project' : 'test-pr-monitor-secondary-reuse';
  const worktreeTeamName =
    repository === 'fixture' ? 'test-pr-monitor-worktree' : 'test-pr-monitor-secondary-worktree';
  const createdAt = Date.now() - 180_000;
  const profileScope = createHash('sha256')
    .update(JSON.stringify([userData, claude]))
    .digest('hex');
  for (const [name, teamProject] of [
    [teamName, project],
    [secondTeamName, project],
    [worktreeTeamName, otherWorktree],
  ] as const) {
    const dir = path.join(claude, 'teams', name);
    const members = [
      {
        name: 'lead',
        agentId: `lead@${name}`,
        agentType: 'team-lead',
        role: 'Lead',
        model: 'TEST-no-runtime',
        joinedAt: createdAt,
        cwd: teamProject,
      },
    ];
    await json(path.join(dir, 'config.json'), {
      name,
      description: 'Stopped sandbox PR Monitor E2E team',
      createdAt,
      leadAgentId: `lead@${name}`,
      members,
      projectPath: teamProject,
      projectPathHistory: [teamProject],
    });
    await json(path.join(dir, 'team.meta.json'), {
      version: 1,
      cwd: teamProject,
      createdAt,
      projectContextMode: 'shared',
    });
    await json(path.join(dir, 'members.meta.json'), { version: 1, members });
    await json(path.join(dir, '.agent-teams-owner.json'), {
      schemaVersion: 1,
      profileScope,
      claimedAt: new Date().toISOString(),
      reason: 'create',
    });
    await mkdir(path.join(dir, 'inboxes'), { recursive: true });
    await mkdir(path.join(claude, 'tasks', name), { recursive: true });
  }
  const sessionId = randomUUID();
  const fixture = {
    project,
    otherWorktree,
    teamName,
    secondTeamName,
    worktreeTeamName,
    sessionId,
    sessionPath: path.join(claude, 'projects', projectStorageKey(project), `${sessionId}.jsonl`),
    headSha,
    localCommitSha,
    baseSha,
  };
  await writeIdleSession(fixture);
  return fixture;
}

/** Witness includes all worktree bytes, HEAD/index/refs and every Git object. */
export async function snapshotGitFixture(
  fixture: LocalEvidenceFixture
): Promise<Record<string, string>> {
  const snapshot: Record<string, string> = {};
  async function walk(root: string, directory: string, label: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      assert(!entry.isSymbolicLink(), 'Unexpected symlink in test-owned Git witness');
      if (entry.isDirectory()) await walk(root, file, label);
      else if (entry.isFile())
        snapshot[`${label}/${path.relative(root, file).replaceAll('\\', '/')}`] = createHash(
          'sha256'
        )
          .update(await readFile(file))
          .digest('hex');
    }
  }
  await walk(fixture.project, fixture.project, 'topic');
  await walk(fixture.otherWorktree, fixture.otherWorktree, 'main');
  return Object.fromEntries(Object.entries(snapshot).sort(([a], [b]) => a.localeCompare(b)));
}

/** Controlled fixture transition, completed before taking the next read-only witness. */
export async function detachOtherWorktreeAndRemoveUpstream(
  fixture: LocalEvidenceFixture
): Promise<void> {
  await git(fixture.otherWorktree, 'switch', '--detach');
  await git(fixture.project, 'branch', '--unset-upstream');
}

/** A sleeping Node fixture, classified by filename; never starts an agent or executes a prompt. */
export async function startOwnedCommand(root: string, cwd: string): Promise<ChildProcess> {
  const script = path.join(root, 'process-fixture', 'claude.js');
  await mkdir(path.dirname(script), { recursive: true });
  await writeFile(script, "process.stdout.write('TEST ready\\n'); setInterval(() => {}, 1000);\n");
  const child = spawn(process.execPath, [script, 'TEST-pr-monitor-owned-command'], {
    cwd,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.fromEntries(
      Object.entries(process.env).filter(([key]) =>
        /^(?:PATH|SYSTEMROOT|WINDIR|TEMP|TMP)$/i.test(key)
      )
    ),
  });
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error('Owned command did not become ready'));
    }, 5000);
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('exit', () => {
      clearTimeout(timeout);
      reject(new Error('Owned command exited before observation'));
    });
    child.stdout.once('data', () => {
      clearTimeout(timeout);
      resolve();
    });
  });
  return child;
}

export async function stopOwnedCommand(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('Owned command failed to stop'));
    }, 5000);
    child.once('exit', () => {
      clearTimeout(timeout);
      resolve();
    });
    child.kill('SIGTERM');
  });
}
