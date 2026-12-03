import { execCli } from '@main/utils/childProcess';
import { createFetchGraphQLTransport, isGitHubReadPath } from '@pr-monitor/github';

import { authenticatedGhCredential } from './ghAccount';
import { parseGhResponse } from './ghProcess';

import type { RepositoryKey } from '@pr-monitor/core';
import type { GitHubTransport } from '@pr-monitor/github';

/** Each scoped GET uses the same ephemeral credential as its authenticated identity check. */
export function createGhTransport(
  repository: RepositoryKey,
  expectedAccountId: string
): GitHubTransport {
  const prefix = `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.repo)}/`;
  const transport: GitHubTransport = async (request) => {
    if (!isGitHubReadPath(request.path) || !request.path.startsWith(prefix)) {
      throw new Error('Invalid repository request.');
    }
    const args = ['api', '--hostname', 'github.com', '--method', 'GET', '--include', request.path];
    for (const name of ['accept', 'if-none-match', 'x-github-api-version']) {
      const value = request.headers[name];
      if (value && !/[\r\n]/.test(value)) args.push('--header', `${name}: ${value}`);
    }
    try {
      const credential = await authenticatedGhCredential(request.signal);
      if (!credential || credential.accountId !== expectedAccountId)
        return { status: 401, headers: {}, body: null };
      if (request.signal?.aborted) throw new Error('Request cancelled.');
      const { stdout } = await execCli(credential.binary, args, {
        env: credential.env,
        timeout: 20_000,
        stdoutMaxBuffer: 4 * 1024 * 1024,
        stderrMaxBuffer: 32 * 1024,
        signal: request.signal,
      });
      if (request.signal?.aborted) throw new Error('Request cancelled.');
      return parseGhResponse(stdout);
    } catch (error) {
      if (request.signal?.aborted) throw new Error('Request cancelled.');
      // gh also exits nonzero for 304 while retaining the included response.
      const output =
        error && typeof error === 'object' && 'stdout' in error ? error.stdout : undefined;
      if (typeof output === 'string' && output.startsWith('HTTP/')) {
        try {
          const response = parseGhResponse(output);
          if (response.status === 304 || response.status >= 400) return response;
        } catch {
          // Malformed partial output cannot become an authenticated response.
        }
      }
      if (error && typeof error === 'object' && 'code' in error && error.code === 4)
        return { status: 401, headers: {}, body: null };
      throw new Error('GitHub could not be reached.');
    }
  };
  const graphql = createFetchGraphQLTransport({
    getToken: async (signal) => {
      const credential = await authenticatedGhCredential(signal);
      if (!credential || credential.accountId !== expectedAccountId)
        throw new Error('GitHub account could not be verified.');
      const token = credential.env.GH_TOKEN;
      if (!token || token.length > 4096) throw new Error('GitHub account could not be verified.');
      return token;
    },
  });
  return Object.assign(transport, { graphql });
}
