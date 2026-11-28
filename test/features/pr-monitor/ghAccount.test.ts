import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ exec: vi.fn(), find: vi.fn() }));
vi.mock('@main/utils/childProcess', () => ({ execCli: host.exec }));
vi.mock('@main/utils/cliPathMerge', () => ({ buildMergedCliPath: () => '/TEST/bin' }));
vi.mock('@main/utils/runtimePathBinaryResolver', () => ({
  findFirstRuntimePathBinaryCandidate: host.find,
}));

import {
  authenticatedGhAccount,
  authenticatedGhCredential,
} from '../../../src/features/pr-monitor/main/infrastructure/ghAccount';

const unavailable = 'GitHub account could not be verified. Try again.';
const response = (status: number, body: string) =>
  `HTTP/2.0 ${status} Fixture\r\nContent-Type: application/json\r\n\r\n${body}`;

beforeEach(() => {
  host.exec.mockReset();
  host.find.mockReset().mockReturnValue('/TEST/bin/gh');
});
afterEach(() => vi.unstubAllEnvs());

describe('GitHub CLI active credential identity', () => {
  it('supports gh 2.80 without status JSON and requests the durable authenticated ID', async () => {
    host.exec.mockImplementation(async (_binary: string, args: string[]) => {
      if (args.includes('--json')) throw new Error('unknown flag: --json');
      return { stdout: response(200, '{"id":123}\n') };
    });
    const signal = new AbortController().signal;
    expect(await authenticatedGhAccount(signal)).toBe('123');
    expect(host.exec).toHaveBeenCalledWith(
      '/TEST/bin/gh',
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
      expect.objectContaining({
        signal,
        timeout: 20_000,
        stdoutMaxBuffer: 32 * 1024,
        stderrMaxBuffer: 4096,
        env: expect.objectContaining({
          PATH: '/TEST/bin',
          GH_PROMPT_DISABLED: '1',
          GH_NO_UPDATE_NOTIFIER: '1',
          GH_PAGER: 'cat',
        }),
      })
    );
  });

  it('distinguishes different durable identities even if the login is reused', async () => {
    host.exec
      .mockResolvedValueOnce({ stdout: response(200, '{"id":123,"login":"same-name"}') })
      .mockResolvedValueOnce({ stdout: response(200, '{"id":456,"login":"same-name"}') });
    expect(await authenticatedGhAccount()).toBe('123');
    expect(await authenticatedGhAccount()).toBe('456');
  });

  it.each([
    'null',
    '[]',
    '{}',
    '{"id":null}',
    '{"id":"123"}',
    '{"id":0}',
    '{"id":-1}',
    '{"id":1.5}',
    '{"id":9007199254740992}',
    '{"login":"old-account"}',
    'not-json',
  ])('withholds an unconfirmed identity without declaring sign-out: %s', async (body) => {
    host.exec.mockResolvedValue({ stdout: response(200, body) });
    await expect(authenticatedGhAccount()).rejects.toThrow(new Error(unavailable));
  });

  it('does not accept stdout from a failed request or expose its diagnostics', async () => {
    host.exec.mockRejectedValue({
      stdout: response(200, '{"id":123}'),
      stderr: 'PRIVATE_AUTH_DIAGNOSTIC',
      code: 1,
    });
    await expect(authenticatedGhAccount()).rejects.toThrow(new Error(unavailable));
  });

  it('recognizes the documented authentication-required exit without inspecting stderr', async () => {
    host.exec.mockRejectedValue({ code: 4, stderr: 'PRIVATE_AUTH_DIAGNOSTIC' });
    expect(await authenticatedGhAccount()).toBeNull();
  });

  it('recognizes a confirmed HTTP 401 from a failed request', async () => {
    host.exec.mockRejectedValue({
      stdout: response(401, '{"message":"PRIVATE_AUTH_DIAGNOSTIC"}'),
      code: 1,
    });
    expect(await authenticatedGhAccount()).toBeNull();
  });

  it.each([400, 403, 404, 429, 500, 503])(
    'keeps HTTP %s distinct from confirmed authentication loss',
    async (status) => {
      host.exec.mockRejectedValue({
        stdout: response(status, '{"message":"PRIVATE_PROVIDER_DETAIL"}'),
        code: 1,
      });
      await expect(authenticatedGhAccount()).rejects.toThrow(new Error(unavailable));
    }
  );

  it.each([
    { code: 1, stderr: 'authentication temporarily unavailable: PRIVATE' },
    { code: 'ETIMEDOUT', stderr: 'PRIVATE' },
    { code: 1, stdout: 'PRIVATE malformed response' },
  ])('treats unavailable or malformed probe diagnostics as retryable', async (error) => {
    host.exec.mockRejectedValue(error);
    await expect(authenticatedGhAccount()).rejects.toThrow(new Error(unavailable));
  });

  it('does not accept a successful command without an HTTP response', async () => {
    host.exec.mockResolvedValue({ stdout: '{"id":123}' });
    await expect(authenticatedGhAccount()).rejects.toThrow(new Error(unavailable));
  });

  it('does not spawn when the CLI is absent', async () => {
    host.find.mockReturnValueOnce(null);
    expect(await authenticatedGhAccount()).toBeNull();
    expect(host.exec).not.toHaveBeenCalled();
  });

  it('does not interpret an already cancelled probe as authentication loss', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(authenticatedGhAccount(controller.signal)).rejects.toThrow(new Error(unavailable));
    expect(host.exec).not.toHaveBeenCalled();
  });

  it('discards an identity returned after cancellation', async () => {
    const controller = new AbortController();
    host.exec.mockImplementation(async () => {
      controller.abort();
      return { stdout: response(200, '{"id":123}') };
    });
    await expect(authenticatedGhAccount(controller.signal)).rejects.toThrow(new Error(unavailable));
  });
});

describe('Ephemeral GitHub CLI credential', () => {
  it('validates the captured credential under a private environment without inherited tracing', async () => {
    vi.stubEnv('GH_TOKEN', 'TEST_AMBIENT_TOKEN');
    vi.stubEnv('GITHUB_TOKEN', 'TEST_SECONDARY_TOKEN');
    vi.stubEnv('gh_token', 'TEST_MIXED_CASE_TOKEN');
    vi.stubEnv('GH_DEBUG', 'api');
    vi.stubEnv('DEBUG', '1');
    host.exec
      .mockResolvedValueOnce({ stdout: 'TEST_CAPTURED_TOKEN\r\n' })
      .mockResolvedValueOnce({ stdout: response(200, '{"id":123}') });
    const credential = await authenticatedGhCredential();
    expect(credential?.accountId).toBe('123');
    expect(host.exec.mock.calls[0]?.[1]).toEqual(['auth', 'token', '--hostname', 'github.com']);
    const env = credential?.env;
    expect(env?.GH_TOKEN).toBe('TEST_CAPTURED_TOKEN');
    expect(env?.GITHUB_TOKEN).toBeUndefined();
    expect(env?.gh_token).toBeUndefined();
    expect(host.exec.mock.calls[1]?.[2].env).toBe(env);
    for (const [, args, options] of host.exec.mock.calls) {
      expect(JSON.stringify(args)).not.toContain('TEST_CAPTURED_TOKEN');
      expect(options.env.GH_DEBUG).toBeUndefined();
      expect(options.env.DEBUG).toBeUndefined();
    }
    expect(process.env.GH_TOKEN).toBe('TEST_AMBIENT_TOKEN');
    expect(process.env.GITHUB_TOKEN).toBe('TEST_SECONDARY_TOKEN');
  });

  it.each(['', '\n', 'TOKEN\nSECOND', 'TOKEN\0TAIL', 'TOKEN\u0001TAIL', 'x'.repeat(4097)])(
    'rejects empty, malformed or oversized token output before identity IO',
    async (stdout) => {
      host.exec.mockResolvedValue({ stdout });
      await expect(authenticatedGhCredential()).rejects.toThrow(new Error(unavailable));
      expect(host.exec).toHaveBeenCalledTimes(1);
    }
  );

  it('does not forward a secret-bearing extraction error or infer logout from its wording', async () => {
    host.exec.mockRejectedValue({
      code: 1,
      stdout: 'TEST_CAPTURED_TOKEN',
      stderr: 'authentication temporarily unavailable: TEST_CAPTURED_TOKEN',
    });
    const result = await authenticatedGhCredential().catch((error: unknown) => error);
    expect(result).toEqual(new Error(unavailable));
    expect(result).not.toHaveProperty('stdout');
    expect(result).not.toHaveProperty('stderr');
    expect(host.exec).toHaveBeenCalledTimes(1);
  });

  it('rejects a captured token that GitHub has revoked', async () => {
    host.exec
      .mockResolvedValueOnce({ stdout: 'TEST_REVOKED_TOKEN\n' })
      .mockRejectedValueOnce({ code: 1, stdout: response(401, '{}') });
    expect(await authenticatedGhCredential()).toBeNull();
  });
});
