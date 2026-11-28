import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ exec: vi.fn(), find: vi.fn() }));
vi.mock('@main/utils/childProcess', () => ({ execCli: host.exec }));
vi.mock('@main/utils/cliPathMerge', () => ({ buildMergedCliPath: () => '/TEST/bin' }));
vi.mock('@main/utils/runtimePathBinaryResolver', () => ({
  findFirstRuntimePathBinaryCandidate: host.find,
}));

import { authenticatedGhAccount } from '../../../src/features/pr-monitor/main/infrastructure/ghAccount';

const unavailable = 'GitHub account could not be verified. Try again.';
const response = (status: number, body: string) =>
  `HTTP/2.0 ${status} Fixture\r\nContent-Type: application/json\r\n\r\n${body}`;

beforeEach(() => {
  host.exec.mockReset();
  host.find.mockReset().mockReturnValue('/TEST/bin/gh');
});

describe('GitHub CLI active credential identity', () => {
  it('supports gh 2.80 without status JSON and requests only the authenticated login', async () => {
    host.exec.mockImplementation(async (_binary: string, args: string[]) => {
      if (args.includes('--json')) throw new Error('unknown flag: --json');
      return { stdout: response(200, '{"login":"First-Account"}\n') };
    });
    const signal = new AbortController().signal;
    expect(await authenticatedGhAccount(signal)).toBe('first-account');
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
        '{login: .login}',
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

  it('rechecks the live credential so callers can fence an account switch', async () => {
    host.exec
      .mockResolvedValueOnce({ stdout: response(200, '{"login":"first-account"}') })
      .mockResolvedValueOnce({ stdout: response(200, '{"login":"second-account"}') });
    expect(await authenticatedGhAccount()).toBe('first-account');
    expect(await authenticatedGhAccount()).toBe('second-account');
    expect(host.exec).toHaveBeenCalledTimes(2);
  });

  it.each([
    'null',
    '[]',
    '{}',
    '{"login":null}',
    '{"login":12}',
    '{"login":""}',
    '{"login":"user\\nPRIVATE"}',
    '{"login":"https://example.test"}',
    '{"login":"' + 'a'.repeat(40) + '"}',
    'not-json',
  ])('withholds an unconfirmed identity without declaring sign-out: %s', async (body) => {
    host.exec.mockResolvedValue({ stdout: response(200, body) });
    await expect(authenticatedGhAccount()).rejects.toThrow(new Error(unavailable));
  });

  it('does not accept stdout from a failed authenticated request or expose its diagnostics', async () => {
    host.exec.mockRejectedValue({
      stdout: response(200, '{"login":"previous-account"}'),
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
    host.exec.mockResolvedValue({ stdout: '{"login":"previous-account"}' });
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
      return { stdout: response(200, '{"login":"previous-account"}') };
    });
    await expect(authenticatedGhAccount(controller.signal)).rejects.toThrow(new Error(unavailable));
  });
});
