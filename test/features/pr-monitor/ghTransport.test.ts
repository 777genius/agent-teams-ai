import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ExecCliOptions } from '../../../src/main/utils/childProcess';

const exec = vi.hoisted(() => vi.fn());
vi.mock('@main/utils/childProcess', () => ({ execCli: exec }));
vi.mock('@main/utils/cliPathMerge', () => ({ buildMergedCliPath: () => '/TEST/bin' }));
vi.mock('@main/utils/runtimePathBinaryResolver', () => ({
  findFirstRuntimePathBinaryCandidate: () => '/TEST/bin/gh',
}));

import { authenticatedGhAccount } from '../../../src/features/pr-monitor/main/infrastructure/ghAccount';
import { parseGhResponse } from '../../../src/features/pr-monitor/main/infrastructure/ghProcess';
import { createGhTransport } from '../../../src/features/pr-monitor/main/infrastructure/ghTransport';

const transport = createGhTransport({ provider: 'github', owner: 'TEST', repo: 'fixture' }, '123');
const request = { path: '/repos/TEST/fixture/pulls', headers: {} };
const response = (status: number, body: unknown) =>
  `HTTP/2.0 ${status} Fixture\nContent-Type: application/json\n\n${JSON.stringify(body)}`;

function credential(token = 'TEST_PRIVATE_CLI_ACCESS', id = 123) {
  exec
    .mockResolvedValueOnce({ stdout: token + '\n' })
    .mockResolvedValueOnce({ stdout: response(200, { id }) });
}

beforeEach(() => {
  exec.mockReset();
  vi.stubEnv('GH_TOKEN', undefined);
  vi.stubEnv('GITHUB_TOKEN', undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe('GitHub CLI read transport', () => {
  it('retains rate limits and binds the identity and repository requests to one private credential', async () => {
    credential();
    exec.mockResolvedValueOnce({
      stdout: 'HTTP/2.0 200 OK\r\nETag: abc\r\nX-RateLimit-Remaining: 99\r\n\r\n[]',
    });
    expect(
      await transport({
        path: '/repos/TEST/fixture/pulls?page=1',
        headers: { accept: 'application/vnd.github+json', authorization: 'NEVER-FORWARD' },
      })
    ).toEqual({ status: 200, headers: { etag: 'abc', 'x-ratelimit-remaining': '99' }, body: [] });
    const [binary, args, options] = exec.mock.calls[2]!;
    expect(binary).toBe('/TEST/bin/gh');
    expect(args).toContain('GET');
    expect(JSON.stringify(args)).not.toContain('NEVER-FORWARD');
    expect(JSON.stringify(args)).not.toContain('TEST_PRIVATE_CLI_ACCESS');
    expect(options.env).toBe(exec.mock.calls[1]?.[2].env);
    expect(options.env.GH_TOKEN).toBe('TEST_PRIVATE_CLI_ACCESS');
    expect(options.stdoutMaxBuffer).toBe(4 * 1024 * 1024);
    expect(options.timeout).toBe(20_000);
    expect(process.env.GH_TOKEN).toBeUndefined();
  });

  it.each([
    '/repos/other/private/pulls',
    '/repos/TEST/fixture/../../other/private',
    '/repos/TEST/fixture/%2e%2e/%2e%2e/other',
    'https://evil.test/repos/TEST/fixture/pulls',
    '/repos/TEST/fixture/pulls\n--method=POST',
  ])('refuses an unowned endpoint %s before retrieving any credential', async (path) => {
    await expect(transport({ path, headers: {} })).rejects.toThrow('Invalid repository request');
    expect(exec).not.toHaveBeenCalled();
  });

  it('retains HTTP failures emitted on a nonzero CLI exit', async () => {
    credential();
    exec.mockRejectedValueOnce({
      stdout: 'HTTP/2.0 429 Too Many Requests\nRetry-After: 60\n\n{"message":"limited"}',
      stderr: 'private account diagnostic',
    });
    expect(await transport(request)).toEqual({
      status: 429,
      headers: { 'retry-after': '60' },
      body: { message: 'limited' },
    });
  });

  it('returns a conditional 304 emitted by gh with a nonzero exit', async () => {
    credential();
    exec.mockRejectedValueOnce({
      code: 1,
      stdout: 'HTTP/2.0 304 Not Modified\r\nETag: "same"\r\n\r\n',
      stderr: 'gh: HTTP 304',
    });
    expect(await transport({ ...request, headers: { 'if-none-match': '"same"' } })).toEqual({
      status: 304,
      headers: { etag: '"same"' },
      body: null,
    });
    expect(exec.mock.calls[2]?.[1]).toContain('if-none-match: "same"');
  });

  it('does not use another account when CLI configuration switches A to B to A', async () => {
    let active = 'TEST_ACCOUNT_A';
    exec.mockImplementation(async (_binary: string, args: string[], options: ExecCliOptions) => {
      if (args[0] === 'auth') {
        const token = active;
        active = 'TEST_ACCOUNT_B';
        return { stdout: token + '\n' };
      }
      const used = options.env?.GH_TOKEN ?? active;
      if (args[6] === '/user')
        return { stdout: response(200, { id: used.endsWith('_A') ? 123 : 456 }) };
      expect(active).toBe('TEST_ACCOUNT_B');
      expect(used).toBe('TEST_ACCOUNT_A');
      active = 'TEST_ACCOUNT_A';
      return { stdout: response(200, [{ privateFor: used }]) };
    });
    expect(await authenticatedGhAccount()).toBe('123');
    expect((await transport(request)).body).toEqual([{ privateFor: 'TEST_ACCOUNT_A' }]);
    expect(await authenticatedGhAccount()).toBe('123');
  });

  it.each([123, 456])(
    'isolates concurrent captured tokens with second identity %s',
    async (secondId) => {
      let captures = 0;
      const pending = new Map<string, (output: { stdout: string }) => void>();
      const dataTokens: string[] = [];
      exec.mockImplementation(async (_binary: string, args: string[], options: ExecCliOptions) => {
        if (args[0] === 'auth') return { stdout: `TEST_ROTATION_${++captures}\n` };
        const token = options.env?.GH_TOKEN;
        if (!token) throw new Error('Missing test credential');
        if (args[6] === '/user')
          return new Promise<{ stdout: string }>((resolve) => pending.set(token, resolve));
        dataTokens.push(token);
        return { stdout: response(200, []) };
      });
      const first = transport(request);
      const second = transport(request);
      await vi.waitFor(() => expect(pending.size).toBe(2));
      pending.get('TEST_ROTATION_2')!({ stdout: response(200, { id: secondId }) });
      expect((await second).status).toBe(secondId === 123 ? 200 : 401);
      pending.get('TEST_ROTATION_1')!({ stdout: response(200, { id: 123 }) });
      expect((await first).status).toBe(200);
      expect(dataTokens).toEqual(
        secondId === 123 ? ['TEST_ROTATION_2', 'TEST_ROTATION_1'] : ['TEST_ROTATION_1']
      );
      expect(process.env.GH_TOKEN).toBeUndefined();
    }
  );

  it('reacquires a rotated token for the next request without retaining the preceding token', async () => {
    credential('TEST_FIRST_TOKEN');
    exec.mockResolvedValueOnce({ stdout: response(200, []) });
    await transport(request);
    credential('TEST_ROTATED_TOKEN');
    exec.mockResolvedValueOnce({ stdout: response(200, []) });
    await transport(request);
    expect(exec.mock.calls[2]?.[2].env.GH_TOKEN).toBe('TEST_FIRST_TOKEN');
    expect(exec.mock.calls[5]?.[2].env.GH_TOKEN).toBe('TEST_ROTATED_TOKEN');
    expect(exec.mock.calls.filter(([, args]) => args[0] === 'auth')).toHaveLength(2);
  });

  it.each(['credential', 'identity', 'repository'])(
    'cancels during %s without accepting a late result',
    async (stage) => {
      const controller = new AbortController();
      exec.mockImplementation(async (_binary: string, args: string[]) => {
        const current =
          args[0] === 'auth' ? 'credential' : args[6] === '/user' ? 'identity' : 'repository';
        if (current === stage) controller.abort();
        return {
          stdout:
            current === 'credential'
              ? 'TEST_CANCELLED_TOKEN\n'
              : response(200, current === 'identity' ? { id: 123 } : []),
        };
      });
      await expect(transport({ ...request, signal: controller.signal })).rejects.toThrow(
        'Request cancelled.'
      );
      expect(exec).toHaveBeenCalledTimes(
        ['credential', 'identity', 'repository'].indexOf(stage) + 1
      );
    }
  );

  it('does not spawn for an already aborted request', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(transport({ ...request, signal: controller.signal })).rejects.toThrow(
      'Request cancelled.'
    );
    expect(exec).not.toHaveBeenCalled();
  });

  it.each([
    { stderr: 'authentication temporarily unavailable: TEST_PRIVATE_CLI_ACCESS' },
    { code: 1, stdout: response(200, { private: 'TEST_PRIVATE_CLI_ACCESS' }) },
    { code: 1, stdout: 'HTTP/2.0 302 Found\nLocation: https://example.test\n\n' },
    { code: 1, stdout: 'HTTP/2.0 500 Error\n\nTEST_PRIVATE_CLI_ACCESS' },
  ])('replaces secret-bearing failed output with a safe error', async (failure) => {
    credential();
    exec.mockRejectedValueOnce(failure);
    const result = await transport(request).catch((error: unknown) => error);
    expect(result).toEqual(new Error('GitHub could not be reached.'));
    expect(result).not.toHaveProperty('stdout');
    expect(result).not.toHaveProperty('stderr');
  });

  it('accepts a not-modified response with no body', () => {
    expect(parseGhResponse('HTTP/2.0 304 Not Modified\nETag: same\n\n')).toEqual({
      status: 304,
      headers: { etag: 'same' },
      body: null,
    });
  });
});
