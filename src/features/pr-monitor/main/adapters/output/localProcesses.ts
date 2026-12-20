import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import path from 'node:path';

import { gitIdentityResolver } from '@main/services/parsing/GitIdentityResolver';
import { sanitizeRuntimeProjectionProcessCommand } from '@main/services/team/runtime-projection/RuntimeProjectionCommandRedaction';

import { containingProcessRoot } from '../../infrastructure/localProcessProbe';
import { nativeLocalProcesses } from '../../infrastructure/nativeLocalProcesses';

import { redactSessionPreview } from './sessionSourceShared';

import type {
  LocalProcessRecord,
  LocalProcessSource,
} from '../../infrastructure/localProcessTypes';
import type {
  RepositoryBoardLocalProcessObservation,
  RepositoryBoardLocalProcessTool,
} from '@pr-monitor/core';
import type { TeamAgentRuntimeSnapshot, TeamSummary } from '@shared/types';

export interface ReadOnlyMonitorRuntime {
  listTeams(): Promise<readonly Pick<TeamSummary, 'teamName' | 'projectPath' | 'deletedAt'>[]>;
  snapshot(teamName: string): Promise<TeamAgentRuntimeSnapshot>;
}

export interface ProcessWorktree {
  readonly id: string;
  readonly path: string;
  readonly branch: string;
}

export interface LocalProcessObservation {
  readonly processes: RepositoryBoardLocalProcessObservation[];
  readonly coverage: 'complete' | 'partial' | 'unavailable';
}

interface AdmittedProcess {
  readonly record: LocalProcessRecord;
  readonly root: string;
  readonly worktree: ProcessWorktree;
  readonly tool: RepositoryBoardLocalProcessTool;
  readonly source: RepositoryBoardLocalProcessObservation['source'];
  readonly command: string;
}

const TOOLS: Readonly<Record<string, RepositoryBoardLocalProcessTool>> = {
  claude: 'claude-code',
  codex: 'codex',
  opencode: 'opencode',
  cursor: 'cursor',
  'cursor-agent': 'cursor',
  windsurf: 'windsurf',
  gemini: 'gemini',
  kiro: 'kiro',
  'kiro-cli': 'kiro',
  kimi: 'kimi',
  pi: 'pi',
  copilot: 'copilot',
  devin: 'devin',
  grok: 'grok',
  aider: 'aider',
};

export function localProcessTool(command: string): RepositoryBoardLocalProcessTool | undefined {
  const tokens = [...command.slice(0, 16_384).matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(
    (match) => match[1] ?? match[2] ?? match[3] ?? ''
  );
  const basename = (value: string) => path.basename(value.replaceAll('\\', '/'));
  const name = (value: string) =>
    basename(value)
      .toLowerCase()
      .replace(/\.(?:exe|cmd|bat|[cm]?js|py)$/, '');
  const first = name(tokens[0] ?? '');
  if (TOOLS[first]) return TOOLS[first];
  // The embedded OpenCode V2 child has fixed Bun argv; this remains an OS observation.
  if (
    tokens.length === 5 &&
    /^bun(?:\.exe)?$/i.test(basename(tokens[0] ?? '')) &&
    tokens[1] === '--no-env-file' &&
    (tokens[2] === '--config=/dev/null' || tokens[2] === '--config=NUL') &&
    tokens[3] === '--no-install' &&
    /^OpenCodeV2EmbeddedChild\.(?:js|ts)$/.test(basename(tokens[4] ?? ''))
  )
    return 'opencode';
  // Unix probes omit argv quoting. Admit only the packaged layout with one shared resource root.
  if (
    command.length <= 16_384 &&
    /^(\/[^"'\r\n]+\/legacy-agent-host)\/native\/opencode-v2\/bun --no-env-file --config=\/dev\/null --no-install \1\/host\/packages\/[0-9]{4}\/dist\/adapters\/providers\/OpenCodeV2EmbeddedChild\.js$/.test(
      command
    )
  )
    return 'opencode';
  if (/^(?:node|bun|python|python3)$/.test(first)) {
    // Only the script position identifies a runtime; a prompt mentioning an
    // agent name or an arbitrary later argument never does.
    const script = tokens[1];
    if (script && !script.startsWith('-')) return TOOLS[name(script)];
  }
  return undefined;
}

export function localProcessCommand(command: string): string {
  const redacted = sanitizeRuntimeProjectionProcessCommand(command);
  return redactSessionPreview(redacted ?? '')
    .replace(/(?:[A-Za-z]:[\\/]|\/)[^\s"']+/g, '[path]')
    .slice(0, 200);
}

export async function observeLocalProcesses(input: {
  worktrees: readonly ProcessWorktree[];
  signal: AbortSignal;
  runtime?: ReadOnlyMonitorRuntime;
  source?: LocalProcessSource;
  now?: () => number;
}): Promise<LocalProcessObservation> {
  const unavailable = (): LocalProcessObservation => ({ processes: [], coverage: 'unavailable' });
  if (input.signal.aborted) return unavailable();
  const roots = new Map<string, ProcessWorktree>();
  const ambiguousRoots = new Set<string>();
  let partial = input.worktrees.length > 12;
  for (const worktree of input.worktrees.slice(0, 12)) {
    try {
      if (!path.isAbsolute(worktree.path)) {
        partial = true;
        continue;
      }
      const root = await realpath(worktree.path);
      if ((await gitIdentityResolver.getBranch(root, { forceRefresh: true })) !== worktree.branch) {
        partial = true;
        continue;
      }
      if (roots.has(root) || ambiguousRoots.has(root)) {
        roots.delete(root);
        ambiguousRoots.add(root);
        partial = true;
        continue;
      }
      roots.set(root, worktree);
    } catch {
      partial = true;
    }
  }
  if (roots.size === 0 || input.signal.aborted) return unavailable();
  const now = input.now?.() ?? Date.now();
  if (!Number.isFinite(now)) return unavailable();
  const runtimePids = new Map<number, { root: string; tool: RepositoryBoardLocalProcessTool }>();
  if (input.runtime) {
    try {
      const teams = await input.runtime.listTeams();
      let inspected = 0;
      for (const team of teams) {
        input.signal.throwIfAborted();
        if (team.deletedAt || !team.projectPath || !path.isAbsolute(team.projectPath)) continue;
        const root = await realpath(team.projectPath).catch(() => null);
        if (!root || !roots.has(root)) continue;
        if (++inspected > 12) {
          partial = true;
          break;
        }
        const snapshot = await input.runtime.snapshot(team.teamName);
        for (const member of Object.values(snapshot.members)) {
          const observed = Date.parse(member.updatedAt);
          if (
            !member.alive ||
            !['runtime_process', 'confirmed_bootstrap'].includes(member.livenessKind ?? '') ||
            !Number.isFinite(observed) ||
            now - observed > 120_000 ||
            observed > now + 5_000 ||
            !member.cwd
          )
            continue;
          const cwd = await realpath(member.cwd).catch(() => null);
          if (!cwd || containingProcessRoot(cwd, [...roots.keys()]) !== root) continue;
          const pid = member.runtimePid ?? member.pid;
          const tool =
            member.providerId === 'anthropic'
              ? 'claude-code'
              : member.providerId === 'codex'
                ? 'codex'
                : member.providerId === 'opencode'
                  ? 'opencode'
                  : member.providerId === 'gemini'
                    ? 'gemini'
                    : undefined;
          if (pid && Number.isSafeInteger(pid) && pid > 0 && tool)
            runtimePids.set(pid, { root, tool });
        }
      }
    } catch {
      if (input.signal.aborted) return unavailable();
      partial = true;
    }
  }
  const native = await (input.source ?? nativeLocalProcesses())
    .read([...roots.keys()], input.signal)
    .catch(() => ({ processes: [], coverage: 'unavailable' as const }));
  if (input.signal.aborted) return unavailable();
  if (native.coverage === 'unavailable') return unavailable();
  partial ||= native.coverage === 'partial';
  for (const [root, worktree] of roots) {
    if ((await gitIdentityResolver.getBranch(root, { forceRefresh: true })) !== worktree.branch) {
      roots.delete(root);
      partial = true;
    }
  }
  if (input.signal.aborted) return unavailable();
  const records = new Map(native.processes.map((record) => [record.pid, record]));
  const admitted = new Map<number, AdmittedProcess>();
  for (const record of records.values()) {
    const root = containingProcessRoot(record.cwd, [...roots.keys()]);
    const worktree = root ? roots.get(root) : undefined;
    if (
      !root ||
      !worktree ||
      !Number.isSafeInteger(record.pid) ||
      record.pid <= 0 ||
      !Number.isFinite(record.startedAt) ||
      record.startedAt > now ||
      !record.startIdentity
    ) {
      partial = true;
      continue;
    }
    let cursor: typeof record | undefined = record;
    let tool: RepositoryBoardLocalProcessTool | undefined;
    let source: RepositoryBoardLocalProcessObservation['source'] = 'os';
    const visited = new Set<number>();
    // Commands inherit attribution only from an admitted same-worktree agent
    // ancestor, with a bounded chain; names from unrelated processes never join.
    while (cursor && visited.size < 16 && !visited.has(cursor.pid)) {
      visited.add(cursor.pid);
      if (containingProcessRoot(cursor.cwd, [...roots.keys()]) !== root) break;
      const owned = runtimePids.get(cursor.pid);
      if (owned?.root === root) {
        tool = owned.tool;
        source = 'agent-teams';
        break;
      }
      tool = localProcessTool(cursor.command);
      if (tool) break;
      const parent = records.get(cursor.parentPid);
      if (parent && parent.startedAt > cursor.startedAt) break;
      cursor = parent;
    }
    if (!tool) continue;
    const command = localProcessCommand(record.command);
    if (!command) continue;
    admitted.set(record.pid, { record, root, worktree, tool, source, command });
  }
  const processes: RepositoryBoardLocalProcessObservation[] = [];
  for (const { record, root, worktree, tool, source, command } of admitted.values()) {
    // A shell wrapper and its direct child can expose the identical command; only
    // that verified parent/child chain is one observation. Independent agents
    // running the same command keep their own process identities.
    const parent = admitted.get(record.parentPid);
    if (
      parent &&
      parent.worktree.id === worktree.id &&
      parent.tool === tool &&
      parent.command === command &&
      parent.record.startedAt <= record.startedAt
    )
      continue;
    processes.push({
      id: createHash('sha256')
        .update(JSON.stringify([worktree.id, record.pid, record.startIdentity]))
        .digest('hex'),
      worktreeId: worktree.id,
      tool,
      branch: worktree.branch,
      folder: path.relative(root, record.cwd) || '.',
      command,
      pid: record.pid,
      startedAt: new Date(record.startedAt).toISOString(),
      observedAt: new Date(now).toISOString(),
      source,
    });
    if (processes.length === 20) {
      partial = true;
      break;
    }
  }
  return { processes, coverage: partial ? 'partial' : 'complete' };
}
