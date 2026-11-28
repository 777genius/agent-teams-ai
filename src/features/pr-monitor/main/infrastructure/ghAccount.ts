import { execCli } from '@main/utils/childProcess';
import { buildMergedCliPath } from '@main/utils/cliPathMerge';

import { findGitHubCli, parseGhResponse } from './ghTransport';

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
    !('login' in value) ||
    typeof value.login !== 'string' ||
    !/^[a-z\d][a-z\d-]{0,38}$/i.test(value.login)
  )
    throw unavailable();
  return value.login.toLowerCase();
}

/** Probe the credential gh actually uses; /user works before auth status gained JSON in 2.81. */
export async function authenticatedGhAccount(signal?: AbortSignal): Promise<string | null> {
  if (signal?.aborted) throw unavailable();
  const binary = findGitHubCli();
  if (!binary) return null;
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
        '{login: .login}',
      ],
      {
        env: {
          ...process.env,
          PATH: buildMergedCliPath(binary),
          GH_PROMPT_DISABLED: '1',
          GH_NO_UPDATE_NOTIFIER: '1',
          GH_PAGER: 'cat',
        },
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
