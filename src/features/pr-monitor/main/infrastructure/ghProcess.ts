import { buildMergedCliPath } from '@main/utils/cliPathMerge';
import { findFirstRuntimePathBinaryCandidate } from '@main/utils/runtimePathBinaryResolver';

import type { GitHubResponse } from '@pr-monitor/github';

export function findGitHubCli(): string | null {
  return findFirstRuntimePathBinaryCandidate({
    executableNames: process.platform === 'win32' ? ['gh.exe'] : ['gh'],
  });
}

/** Every command owns its environment; credentials never enter global process.env or argv. */
export function ghEnvironment(binary: string, token?: string): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    const key = name.toUpperCase();
    if (
      key === 'GH_DEBUG' ||
      key === 'DEBUG' ||
      (token !== undefined && (key === 'GH_TOKEN' || key === 'GITHUB_TOKEN'))
    )
      delete env[name];
  }
  return {
    ...env,
    PATH: buildMergedCliPath(binary),
    GH_PROMPT_DISABLED: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
    GH_PAGER: 'cat',
    ...(token === undefined ? {} : { GH_TOKEN: token }),
  };
}

export function parseGhResponse(output: string): GitHubResponse {
  const normalized = output.replaceAll('\r\n', '\n');
  const end = normalized.indexOf('\n\n');
  const lines = normalized.slice(0, end).split('\n');
  const status = /^HTTP\/\S+ (\d{3})/.exec(lines.shift() ?? '')?.[1];
  if (end < 0 || !status) throw new Error('Invalid GitHub response.');
  const headers: Record<string, string> = {};
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon > 0) headers[line.slice(0, colon).toLowerCase()] = line.slice(colon + 1).trim();
  }
  const text = normalized.slice(end + 2).trim();
  return { status: Number(status), headers, body: text ? (JSON.parse(text) as unknown) : null };
}
