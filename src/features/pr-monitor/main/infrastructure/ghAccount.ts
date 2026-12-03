import { execCli } from '@main/utils/childProcess';

import { findGitHubCli, ghEnvironment, parseGhResponse } from './ghProcess';

const unavailable = () => new Error('GitHub account could not be verified. Try again.');

function accountFromResponse(output: string, successful: boolean): string | null {
  let response: ReturnType<typeof parseGhResponse>;
  try {
    response = parseGhResponse(output);
  } catch {
    throw unavailable();
  }
  if (response.status === 401) return null;
  if (!successful || response.status !== 200) throw unavailable();
  const value = response.body;
  if (
    !value ||
    typeof value !== 'object' ||
    !('id' in value) ||
    typeof value.id !== 'number' ||
    !Number.isSafeInteger(value.id) ||
    value.id <= 0
  )
    throw unavailable();
  return String(value.id);
}

async function probeAccount(
  binary: string,
  env: NodeJS.ProcessEnv,
  signal?: AbortSignal
): Promise<string | null> {
  if (signal?.aborted) throw unavailable();
  let stdout: string;
  try {
    ({ stdout } = await execCli(
      binary,
      [
        'api',
        '--hostname',
        'github.com',
        '--method',
        'GET',
        '--include',
        '/user',
        '--jq',
        '{id: .id}',
      ],
      {
        env,
        signal,
        timeout: 20_000,
        stdoutMaxBuffer: 32 * 1024,
        stderrMaxBuffer: 4096,
      }
    ));
  } catch (error) {
    if (signal?.aborted) throw unavailable();
    if (error && typeof error === 'object') {
      // gh documents exit 4 for authentication required; stderr is not an authority signal.
      if ('code' in error && error.code === 4) return null;
      if ('stdout' in error && typeof error.stdout === 'string')
        return accountFromResponse(error.stdout, false);
    }
    throw unavailable();
  }
  if (signal?.aborted) throw unavailable();
  return accountFromResponse(stdout, true);
}

/** A connection probe; repository IO separately binds the exact credential to this durable ID. */
export async function authenticatedGhAccount(signal?: AbortSignal): Promise<string | null> {
  if (signal?.aborted) throw unavailable();
  const binary = findGitHubCli();
  return binary ? probeAccount(binary, ghEnvironment(binary), signal) : null;
}

/** Short-lived main-only capability. Never retain it in a grant, DTO, cache, log or store. */
export async function authenticatedGhCredential(signal?: AbortSignal): Promise<{
  readonly accountId: string;
  readonly binary: string;
  readonly env: NodeJS.ProcessEnv;
} | null> {
  if (signal?.aborted) throw unavailable();
  const binary = findGitHubCli();
  if (!binary) return null;
  let stdout: string;
  try {
    ({ stdout } = await execCli(binary, ['auth', 'token', '--hostname', 'github.com'], {
      env: ghEnvironment(binary),
      signal,
      timeout: 20_000,
      stdoutMaxBuffer: 4096,
      stderrMaxBuffer: 4096,
    }));
  } catch {
    // execCli errors can carry the token in stdout. Never propagate that object.
    throw unavailable();
  }
  if (signal?.aborted) throw unavailable();
  const token = stdout.trim();
  if (!token || token.length > 4096 || /[^\x21-\x7e]/.test(token)) throw unavailable();
  const env = ghEnvironment(binary, token);
  const accountId = await probeAccount(binary, env, signal);
  return accountId === null ? null : { accountId, binary, env };
}
