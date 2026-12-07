import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { monitorFailure } from '../../../src/features/pr-monitor/contracts';
import { createPrMonitorFeature } from '../../../src/features/pr-monitor/main/composition/createPrMonitorFeature';

import type {
  DeviceIssuer,
  OAuthCredential,
} from '../../../src/features/pr-monitor/core/application/deviceAuthorization';
import type { ProjectRepositorySource } from '../../../src/features/pr-monitor/core/application/projectMonitor';
import type { PrMonitorFeature } from '../../../src/features/pr-monitor/main/composition/createPrMonitorFeature';

const control = vi.hoisted(() => ({
  scope: {} as object,
  contextId: 'local',
  contextType: 'local' as 'local' | 'ssh',
  credential: null as OAuthCredential | null,
  resolve: vi.fn<ProjectRepositorySource['resolve']>(),
  read: vi.fn<() => Promise<OAuthCredential | null>>(),
  clear: vi.fn<() => Promise<void>>(),
}));

vi.mock('../../../src/features/pr-monitor/main/adapters/output/projectRepositories', () => ({
  projectRepositories: () => ({
    currentScope: () => control.scope,
    resolve: control.resolve,
  }),
}));
vi.mock('../../../src/features/pr-monitor/main/composition/githubReaders', () => ({
  createGitHubReaders: () => ({ get: vi.fn(), dispose: vi.fn() }),
}));
vi.mock('../../../src/features/pr-monitor/main/adapters/output/repositoryIdentity', () => ({
  readRepositoryIdentity: async () => ({ ok: true, value: 'TEST-repository' }),
}));
vi.mock('../../../src/features/pr-monitor/main/infrastructure/ghAccount', () => ({
  authenticatedGhAccount: async () => null,
  authenticatedGhCredential: async () => null,
}));
vi.mock('../../../src/features/pr-monitor/main/infrastructure/githubCredentialStore', () => ({
  githubCredentialStore: () => ({
    read: control.read,
    clear: control.clear,
    save: async (credential: OAuthCredential) => {
      control.credential = credential;
    },
    available: async () => true,
  }),
}));

const request = { contextId: 'local', projectId: 'TEST-project' };
const otherProject = { ...request, projectId: 'TEST-other-project' };
const repository = { provider: 'github' as const, owner: 'TEST', repo: 'fixture' };
const owned: PrMonitorFeature[] = [];
const resolveRepository: ProjectRepositorySource['resolve'] = async () => ({
  ok: true,
  value: { repository, scope: control.scope },
});

beforeEach(() => {
  control.scope = {};
  control.contextId = request.contextId;
  control.contextType = 'local';
  control.credential = {
    clientId: 'TEST_CLIENT_ID',
    accountId: 'TEST_ACCOUNT',
    accessToken: 'TEST_ACCESS_TOKEN',
  };
  control.resolve.mockReset().mockImplementation(resolveRepository);
  control.read.mockReset().mockImplementation(async () => control.credential);
  control.clear.mockReset().mockImplementation(async () => {
    control.credential = null;
  });
});
afterEach(() => {
  for (const feature of owned.splice(0)) feature.dispose();
});

function fixture() {
  const issuer = {
    request: vi.fn<DeviceIssuer['request']>(async () => ({
      device_code: 'TEST_PRIVATE_CODE',
      user_code: 'TEST-CODE',
      verification_uri: 'https://github.com/login/device',
      expires_in: 900,
      interval: 5,
    })),
    exchange: vi.fn<DeviceIssuer['exchange']>(),
    identity: vi.fn<DeviceIssuer['identity']>(async () => 'TEST_ACCOUNT'),
  };
  const feature = createPrMonitorFeature(
    () => ({
      id: control.contextId,
      type: control.contextType,
      getDetailReadSource: () => control.scope,
      projectScanner: { scanWithWorktreeGrouping: async () => [] },
    }),
    {
      configuration: {
        clientId: 'TEST_CLIENT_ID',
        scope: '',
        permissionNotice: 'TEST GitHub App permissions',
      },
      issuer,
      vault: {
        list: vi.fn(),
        readValueById: vi.fn(),
        replaceByEnvVarName: vi.fn(),
        delete: vi.fn(),
        getStorageStatus: vi.fn(),
      },
    }
  );
  owned.push(feature);
  return {
    feature,
    issuer,
    async begin() {
      const result = await feature.login({ ...request, operation: 'begin' });
      if (!result.ok || !result.value || !('attemptId' in result.value))
        throw new Error('TEST sign-in did not begin.');
      return result.value.attemptId;
    },
    async grantBoth() {
      for (const selected of [request, otherProject])
        expect(await feature.consent(selected, true)).toMatchObject({
          ok: true,
          value: { connected: true },
        });
    },
    async expectRevoked() {
      for (const selected of [request, otherProject])
        expect(await feature.read({ ...selected, operation: 'describe' })).toMatchObject({
          ok: true,
          value: { connected: false },
        });
    },
  };
}

describe('native login revocation without repository discovery', () => {
  it.each([
    ['sign-out', 'rejected'],
    ['sign-out', 'unsupported'],
    ['sign-out', 'pending'],
    ['cancel', 'rejected'],
    ['cancel', 'unsupported'],
    ['cancel', 'pending'],
  ] as const)('%s revokes all grants with a %s resolver', async (operation, failure) => {
    const f = fixture();
    const attemptId = await f.begin();
    await f.grantBoth();
    const attemptSignal = f.issuer.request.mock.calls[0]![1];
    control.resolve.mockReset();
    if (failure === 'rejected')
      control.resolve.mockRejectedValue(new Error('TEST disk unavailable'));
    else if (failure === 'unsupported')
      control.resolve.mockResolvedValue(monitorFailure('unsupported', 'TEST origin unavailable'));
    else control.resolve.mockImplementation(() => new Promise(() => undefined));

    const result = f.feature
      .login({ ...request, operation, attemptId })
      .catch((error: unknown) => ({ unexpected: error }));
    expect(control.resolve).not.toHaveBeenCalled();
    expect(attemptSignal.aborted).toBe(true);
    expect(await result).toEqual({ ok: true, value: null });

    control.resolve.mockImplementation(resolveRepository);
    await f.expectRevoked();
    if (operation === 'sign-out') {
      expect(control.clear).toHaveBeenCalledOnce();
      expect(control.credential).toBeNull();
      expect(await f.feature.consent(request, true)).toMatchObject({
        ok: false,
        error: { kind: 'sign_in_required' },
      });
    } else {
      expect(control.clear).not.toHaveBeenCalled();
      expect(control.credential).not.toBeNull();
      expect(await f.feature.consent(request, true)).toMatchObject({
        ok: true,
        value: { connected: true },
      });
    }
    expect(await f.feature.login({ ...request, operation: 'poll', attemptId })).toMatchObject({
      ok: false,
      error: { kind: 'aborted' },
    });
    expect(f.issuer.exchange).not.toHaveBeenCalled();
  });

  it.each(['sign-out', 'cancel'] as const)(
    'rejects %s from a stale context or remote context before revocation',
    async (operation) => {
      const f = fixture();
      const attemptId = await f.begin();
      control.resolve.mockClear();
      expect(
        await f.feature.login({ ...request, contextId: 'retired', operation, attemptId })
      ).toMatchObject({ ok: false, error: { kind: 'aborted' } });
      control.contextType = 'ssh';
      expect(await f.feature.login({ ...request, operation, attemptId })).toMatchObject({
        ok: false,
        error: { kind: 'unsupported' },
      });
      expect(control.resolve).not.toHaveBeenCalled();
      expect(control.clear).not.toHaveBeenCalled();
      expect(f.issuer.request.mock.calls[0]![1].aborted).toBe(false);
    }
  );

  it.each(['project', 'attempt', 'scope'] as const)(
    'rejects cancellation from a different %s owner',
    async (replacement) => {
      const f = fixture();
      const attemptId = await f.begin();
      control.resolve.mockClear();
      if (replacement === 'scope') control.scope = {};
      expect(
        await f.feature.login({
          ...request,
          projectId: replacement === 'project' ? otherProject.projectId : request.projectId,
          attemptId: replacement === 'attempt' ? 'TEST-retired-attempt' : attemptId,
          operation: 'cancel',
        })
      ).toMatchObject({ ok: false, error: { kind: 'aborted' } });
      expect(control.resolve).not.toHaveBeenCalled();
      expect(control.clear).not.toHaveBeenCalled();
      expect(f.issuer.request.mock.calls[0]![1].aborted).toBe(false);
    }
  );

  it.each([
    ['begin', 'sign-out'],
    ['poll', 'sign-out'],
    ['begin', 'cancel'],
    ['poll', 'cancel'],
  ] as const)(
    'does not resume a %s repository resolution after %s',
    async (operation, revocation) => {
      const f = fixture();
      const hasAttempt = operation === 'poll' || revocation === 'cancel';
      const attemptId = hasAttempt ? await f.begin() : 'TEST-no-attempt';
      let release!: (value: Awaited<ReturnType<ProjectRepositorySource['resolve']>>) => void;
      control.resolve.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = resolve;
          })
      );
      const pending = f.feature.login({ ...request, operation, attemptId });
      expect(await f.feature.login({ ...request, operation: revocation, attemptId })).toEqual({
        ok: true,
        value: null,
      });
      release({ ok: true, value: { repository, scope: control.scope } });
      expect(await pending).toMatchObject({ ok: false, error: { kind: 'aborted' } });
      expect(f.issuer.request).toHaveBeenCalledTimes(hasAttempt ? 1 : 0);
      expect(f.issuer.exchange).not.toHaveBeenCalled();
      if (revocation === 'sign-out') expect(control.credential).toBeNull();
      else expect(control.credential).not.toBeNull();
    }
  );

  it('retires grants and credential authority even when vault deletion fails', async () => {
    const f = fixture();
    await f.grantBoth();
    control.clear.mockRejectedValueOnce(new Error('TEST keychain unavailable'));
    control.resolve.mockReset().mockRejectedValue(new Error('TEST disk unavailable'));
    expect(await f.feature.login({ ...request, operation: 'sign-out' })).toMatchObject({
      ok: false,
      error: { kind: 'unknown' },
    });
    expect(control.resolve).not.toHaveBeenCalled();
    expect(control.clear).toHaveBeenCalledOnce();
    expect(control.credential).not.toBeNull();
    control.resolve.mockImplementation(resolveRepository);
    await f.expectRevoked();
    expect(await f.feature.consent(request, true)).toMatchObject({
      ok: false,
      error: { kind: 'sign_in_required' },
    });
    expect(control.read).toHaveBeenCalledOnce();
  });
});
