// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { CapturedClaudeAuthenticationPanel } from '../../../src/features/runtime-provider-management/renderer/CapturedClaudeAuthenticationPanel';
import { ProviderConnectionHeader } from '../../../src/renderer/components/runtime/ProviderConnectionHeader';

import {
  getRuntimeProviderDirectoryCacheSnapshot,
  getRuntimeProviderDirectoryReadToken,
  observeRuntimeProviderDirectoryRevision,
  publishRuntimeProviderDirectoryCache,
  resetRuntimeProviderDirectoryCacheForTests,
} from '../../../src/features/runtime-provider-management/renderer/runtimeProviderDirectoryCache';

import type {
  RuntimeProviderDirectoryEntryDto,
  RuntimeProviderManagementConnectInput,
  RuntimeProviderManagementProviderResponse,
  RuntimeProviderManagementForgetInput,
  RuntimeProviderOAuthProgressDto,
} from '../../../src/features/runtime-provider-management/contracts';

const h = vi.hoisted(() => ({
  recordConnection: vi.fn(),
  listeners: new Set<(event: RuntimeProviderOAuthProgressDto) => void>(),
  connect:
    vi.fn<
      (
        input: RuntimeProviderManagementConnectInput
      ) => Promise<RuntimeProviderManagementProviderResponse>
    >(),
  submitCode: vi.fn(async (_input: { operationId: string; code: string }) => ({ ok: true })),
  cancel: vi.fn(async (_input: { operationId: string }) => ({ ok: true })),
  forget: vi.fn<
    (
      input: RuntimeProviderManagementForgetInput
    ) => Promise<RuntimeProviderManagementProviderResponse>
  >(async () => ({ schemaVersion: 1, runtimeId: 'claude' })),
}));
const provider = {
  providerId: 'anthropic',
  displayName: 'Claude',
  state: 'connected',
  ownership: ['local'],
  recommended: false,
  modelCount: 0,
  defaultModelId: null,
  authMethods: ['oauth'],
  actions: [],
  detail: null,
} as const;
vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@features/runtime-provider-management/renderer', async () =>
  import('../../../src/features/runtime-provider-management/renderer/CapturedClaudeAuthenticationPanel')
);
vi.mock('@renderer/analytics/productAnalytics', () => ({
  classifyAnalyticsError: () => 'unknown',
  elapsedMsSince: () => 0,
  recordProviderConnectionEnd: h.recordConnection,
}));
vi.mock('@renderer/api', () => ({
  api: {
    runtimeProviderManagement: {
      loadProviderDirectory: async () => ({
        schemaVersion: 1,
        runtimeId: 'claude',
        directory: {
          runtimeId: 'claude',
          totalCount: 1,
          returnedCount: 1,
          query: null,
          filter: 'all',
          limit: 1,
          cursor: null,
          nextCursor: null,
          entries: [
            {
              providerId: 'anthropic',
              displayName: 'Claude',
              state: 'not-connected',
              ownership: ['local'],
              recommended: false,
              modelCount: null,
              defaultModelId: null,
              authMethods: ['oauth'],
              actions: [],
              detail: null,
              setupKind: 'connect-oauth',
              sources: ['inventory'],
              sourceLabel: 'Claude account',
              providerSource: 'native',
              metadata: {
                hasKnownModels: false,
                requiresManualConfig: false,
                supportedInlineAuth: true,
                configuredAuthless: false,
              },
            },
          ],
          diagnostics: [],
          fetchedAt: new Date().toISOString(),
        },
      }),
      loadSetupForm: async () => ({
        schemaVersion: 1,
        runtimeId: 'claude',
        setupForm: {
          runtimeId: 'claude',
          connectionContextToken: 'TEST-original-form-token',
          providerId: 'anthropic',
          displayName: 'Claude',
          method: 'oauth',
          supported: true,
          title: 'Sign in to Claude',
          description: null,
          submitLabel: 'Sign in with browser',
          disabledReason: null,
          source: 'oauth',
          secret: null,
          prompts: [],
          authOptions: [
            {
              id: 'oauth:0',
              method: 'oauth',
              methodIndex: 0,
              label: 'Claude subscription',
              supported: true,
              disabledReason: null,
              secret: null,
              prompts: [],
            },
          ],
          defaultAuthOptionId: 'oauth:0',
          verification: null,
        },
      }),
      connectProvider: h.connect,
      submitOAuthCode: h.submitCode,
      cancelOAuth: h.cancel,
      forgetCredential: h.forget,
      onOAuthProgress: (listener: (event: RuntimeProviderOAuthProgressDto) => void) => {
        h.listeners.add(listener);
        return () => h.listeners.delete(listener);
      },
    },
  },
}));

let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
let resolveConnect: (response: RuntimeProviderManagementProviderResponse) => void;
beforeEach(() => {
  resetRuntimeProviderDirectoryCacheForTests();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  h.listeners.clear();
  h.recordConnection.mockClear();
  h.connect.mockReset();
  h.submitCode.mockClear();
  h.cancel.mockClear();
  h.forget.mockReset().mockResolvedValue({ schemaVersion: 1, runtimeId: 'claude' });
  h.connect.mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveConnect = resolve;
      })
  );
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  resetRuntimeProviderDirectoryCacheForTests();
});
const settle = async (check: () => void) => {
  let failure: unknown;
  for (let i = 0; i < 30; i++) {
    await act(async () => {
      await new Promise((done) => setTimeout(done, 10));
    });
    try {
      check();
      return;
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
};
async function start(onChanged?: () => Promise<boolean | void> | boolean | void) {
  await act(async () =>
    root.render(
      <CapturedClaudeAuthenticationPanel
        open
        projectPath="/TEST/original-project"
        action="login"
        connectionContextToken="TEST-original-form-token"
        {...(onChanged ? { onChanged } : {})}
      />
    )
  );
  await settle(() =>
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false)
  );
  await act(async () => host.querySelector<HTMLFormElement>('form')!.requestSubmit());
  const input = h.connect.mock.calls[0]![0];
  await act(async () => {
    for (const listener of h.listeners)
      listener({
        operationId: input.oauthOperationId!,
        runtimeId: 'claude',
        providerId: 'anthropic',
        displayName: 'Claude',
        authOptionId: 'oauth:0',
        methodIndex: 0,
        phase: 'waiting-for-code',
        completionMethod: 'code',
        instructions: 'Complete sign-in and enter the returned code.',
        message: null,
      });
  });
  return input;
}

it('uses the original sign-in/code controls with exact captured form context and no terminal arguments', async () => {
  const input = await start();
  expect(input).toMatchObject({
    runtimeId: 'claude',
    providerId: 'anthropic',
    projectPath: '/TEST/original-project',
    connectionContextToken: 'TEST-original-form-token',
    authOptionId: 'oauth:0',
    authMethodIndex: 0,
  });
  expect(Object.keys(input)).not.toContain('command');
  const code = host.querySelector<HTMLInputElement>('input[aria-label="Authorization code"]');
  expect(code).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      code,
      'TEST-code#TEST-state'
    );
    code!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const continuation = [...host.querySelectorAll('button')].find(
    (button) => button.textContent === 'Continue'
  )!;
  await act(async () => continuation.click());
  expect(h.submitCode).toHaveBeenCalledWith({
    operationId: input.oauthOperationId,
    code: 'TEST-code#TEST-state',
  });
  await act(async () => {
    resolveConnect({ schemaVersion: 1, runtimeId: 'claude', provider });
    await new Promise((done) => setTimeout(done, 0));
  });
  expect(h.connect).toHaveBeenCalledTimes(1);
  expect(h.recordConnection).toHaveBeenCalledWith(
    expect.objectContaining({ runtime: 'claude', outcome: 'connected_unverified' })
  );
});

it('existing Cancel targets only the original pending operation and does not submit an empty code', async () => {
  const input = await start();
  const cancel = [...host.querySelectorAll('button')].find(
    (button) => button.textContent === 'runtimeProvider.actions.cancel'
  )!;
  await act(async () => cancel.click());
  expect(h.cancel).toHaveBeenCalledWith({ operationId: input.oauthOperationId });
  expect(h.submitCode).not.toHaveBeenCalled();
  await act(async () => {
    resolveConnect({
      schemaVersion: 1,
      runtimeId: 'claude',
      error: { code: 'auth-failed', message: 'Sign-in cancelled.', recoverable: true },
    });
    await new Promise((done) => setTimeout(done, 0));
  });
  expect(h.connect).toHaveBeenCalledTimes(1);
});

function retainOpenCodeDirectory() {
  const revision = 'TEST-original-opencode-source';
  observeRuntimeProviderDirectoryRevision(revision);
  const entries: RuntimeProviderDirectoryEntryDto[] = ['openrouter', 'xai'].map((providerId) => ({
    providerId,
    displayName: providerId,
    state: 'connected',
    connectedAuthHint: 'api',
    setupKind: 'connected',
    ownership: ['managed'],
    recommended: false,
    modelCount: 2,
    authMethods: ['api'],
    defaultModelId: null,
    sources: ['opencode-provider'],
    sourceLabel: 'OpenCode',
    providerSource: 'api',
    detail: null,
    actions: [],
    metadata: {
      hasKnownModels: true,
      requiresManualConfig: false,
      supportedInlineAuth: true,
      configuredAuthless: false,
    },
  }));
  return [null, '/TEST/original-project'].map((projectPath) => {
    publishRuntimeProviderDirectoryCache({
      projectPath,
      entries,
      fetchedAt: new Date(Date.now() - 1_000).toISOString(),
      authoritative: true,
      totalCount: entries.length,
      nextCursor: null,
      runtimeRevision: revision,
    });
    return {
      projectPath,
      snapshot: getRuntimeProviderDirectoryCacheSnapshot(projectPath, revision),
      token: getRuntimeProviderDirectoryReadToken(projectPath),
    };
  });
}

function expectOriginalOpenCodeDirectory(original: ReturnType<typeof retainOpenCodeDirectory>) {
  for (const { projectPath, snapshot, token } of original) {
    expect(snapshot?.entries.map((entry) => entry.providerId)).toEqual(['openrouter', 'xai']);
    expect(getRuntimeProviderDirectoryCacheSnapshot(projectPath)).toBe(snapshot);
    expect(getRuntimeProviderDirectoryReadToken(projectPath)).toBe(token);
  }
}

it('keeps OpenCode sources unchanged while the original Claude account form loads', async () => {
  const original = retainOpenCodeDirectory();
  await start();
  try {
    expectOriginalOpenCodeDirectory(original);
    expect(host.querySelector('input[aria-label="Authorization code"]')).not.toBeNull();
    expect(h.connect).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () =>
      resolveConnect({
        schemaVersion: 1,
        runtimeId: 'claude',
        error: { code: 'auth-failed', message: 'TEST original finished.', recoverable: true },
      })
    );
  }
});

it('refreshes a completed Claude sign-in without replacing or invalidating OpenCode sources', async () => {
  await start();
  const original = retainOpenCodeDirectory();
  await act(async () => {
    resolveConnect({ schemaVersion: 1, runtimeId: 'claude', provider });
    await new Promise((done) => setTimeout(done, 0));
  });
  await settle(() =>
    expect(host.querySelector('[data-testid="runtime-provider-oauth-progress"]')).toBeNull()
  );
  expectOriginalOpenCodeDirectory(original);
  expect(h.connect).toHaveBeenCalledTimes(1);
  expect(h.recordConnection).toHaveBeenCalledWith(
    expect.objectContaining({ runtime: 'claude', outcome: 'connected_unverified' })
  );
});

it('refreshes original Claude sign-out without changing OpenCode source observations', async () => {
  let finish!: (response: RuntimeProviderManagementProviderResponse) => void;
  h.forget.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  await act(async () =>
    root.render(
      <CapturedClaudeAuthenticationPanel
        open
        projectPath="/TEST/original-project"
        action="logout"
        connectionContextToken="TEST-original-form-token"
      />
    )
  );
  await settle(() => expect(h.forget).toHaveBeenCalledTimes(1));
  const original = retainOpenCodeDirectory();
  await act(async () => {
    finish({
      schemaVersion: 1,
      runtimeId: 'claude',
      provider: { ...provider, state: 'not-connected' },
    });
    await new Promise((done) => setTimeout(done, 0));
  });
  await settle(() => expect(host.textContent).toContain('Credential removed'));
  expectOriginalOpenCodeDirectory(original);
  expect(h.forget).toHaveBeenCalledWith({
    runtimeId: 'claude',
    providerId: 'anthropic',
    projectPath: '/TEST/original-project',
    connectionContextToken: 'TEST-original-form-token',
  });
  const close = [...host.querySelectorAll('button')].find(
    (button) => button.textContent === 'actions.close'
  )!;
  expect(close.disabled).toBe(false);
  await act(async () => close.click());
  expect(host.textContent).toBe('');
  expect(h.forget).toHaveBeenCalledTimes(1);
});

it('shows the completed original sign-in result and closes without starting another operation', async () => {
  await start();
  await act(async () => {
    resolveConnect({ schemaVersion: 1, runtimeId: 'claude', provider });
  });
  await settle(() =>
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      'Anthropic connected. Model execution was not verified during setup.'
    )
  );
  expect(host.querySelector('form')).toBeNull();
  const close = [...host.querySelectorAll('button')].find(
    (button) => button.textContent === 'actions.close'
  )!;
  expect(close.disabled).toBe(false);
  await act(async () => close.click());
  expect(host.textContent).toBe('');
  expect(h.connect).toHaveBeenCalledTimes(1);
  expect(h.cancel).not.toHaveBeenCalled();
  expect(h.recordConnection).toHaveBeenCalledWith(
    expect.objectContaining({ runtime: 'claude', outcome: 'connected_unverified' })
  );
});

it('keeps a saved sign-in and failed status refresh visible without claiming model verification', async () => {
  const changed = vi.fn(() => false);
  await start(changed);
  await act(async () => {
    resolveConnect({ schemaVersion: 1, runtimeId: 'claude', provider });
  });
  await settle(() =>
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      'Anthropic connected. Model execution was not verified during setup. The change is saved, but the latest provider status could not be refreshed. Refresh provider status to see the current state.'
    )
  );
  expect(host.querySelector('form')).toBeNull();
  expect(changed).toHaveBeenCalledExactlyOnceWith('connection');
  const close = [...host.querySelectorAll('button')].find(
    (button) => button.textContent === 'actions.close'
  )!;
  await act(async () => close.click());
  expect(host.textContent).toBe('');
  expect(h.connect).toHaveBeenCalledTimes(1);
  expect(h.cancel).not.toHaveBeenCalled();
});

it('dismisses the original cancelled form and ignores its later successful response', async () => {
  const input = await start();
  const cancel = [...host.querySelectorAll('button')].find(
    (button) => button.textContent === 'runtimeProvider.actions.cancel'
  )!;
  await act(async () => cancel.click());
  expect(host.textContent).toBe('');
  expect(h.cancel).toHaveBeenCalledExactlyOnceWith({ operationId: input.oauthOperationId });
  await act(async () => {
    resolveConnect({ schemaVersion: 1, runtimeId: 'claude', provider });
  });
  expect(host.textContent).toBe('');
  expect(h.connect).toHaveBeenCalledTimes(1);
  expect(h.submitCode).not.toHaveBeenCalled();
  expect(h.recordConnection).not.toHaveBeenCalledWith(
    expect.objectContaining({ outcome: 'connected_unverified' })
  );
});

it('retains the existing form after a failed sign-in and retries only on explicit submit', async () => {
  const original = await start();
  await act(async () => {
    resolveConnect({
      schemaVersion: 1,
      runtimeId: 'claude',
      error: { code: 'auth-failed', message: 'TEST sign-in was refused.', recoverable: true },
    });
  });
  await settle(() =>
    expect(
      host.querySelector('[data-testid="runtime-provider-setup-submit-error"]')?.textContent
    ).toContain('TEST sign-in was refused.')
  );
  expect(host.querySelector('form')).not.toBeNull();
  expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);
  expect(h.connect).toHaveBeenCalledTimes(1);
  h.connect.mockResolvedValueOnce({ schemaVersion: 1, runtimeId: 'claude', provider });
  await act(async () => host.querySelector<HTMLFormElement>('form')!.requestSubmit());
  await settle(() =>
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      'Anthropic connected. Model execution was not verified during setup.'
    )
  );
  expect(h.connect).toHaveBeenCalledTimes(2);
  expect(h.connect.mock.calls[1]![0]).toMatchObject({
    runtimeId: original.runtimeId,
    projectPath: original.projectPath,
    providerId: original.providerId,
    connectionContextToken: original.connectionContextToken,
  });
  expect(h.cancel).not.toHaveBeenCalled();
});

it('keeps a closed capture error dismissed but shows the same error for a new explicit intent', async () => {
  const original = {
    action: 'login' as const,
    projectPath: '/TEST/original-project',
    error: 'TEST original account is unavailable. Refresh its status.',
  };
  const extension = { status: 'unsupported' as const, ownership: 'shared' as const };
  const draw = (intent: typeof original) =>
    act(async () =>
      root.render(
        <ProviderConnectionHeader
          open
          nativeAuthAction={intent}
          provider={{
            providerId: 'anthropic',
            displayName: 'Claude',
            nativeAuthManagement: 'claude',
            supported: true,
            authenticated: false,
            authMethod: null,
            verificationState: 'unknown',
            models: [],
            canLoginFromUi: true,
            capabilities: {
              teamLaunch: true,
              oneShot: true,
              extensions: {
                plugins: extension,
                mcp: extension,
                skills: extension,
                apiKeys: extension,
              },
            },
          }}
          description="TEST original provider"
          progressMessage={null}
          busy={false}
          canRequestLogin={false}
        />
      )
    );
  await draw(original);
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(original.error);
  const close = [...host.querySelectorAll('button')].find(
    (button) => button.textContent === 'actions.close'
  )!;
  await act(async () => close.click());
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await draw(original);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await draw({ ...original });
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(original.error);
  expect(h.connect).not.toHaveBeenCalled();
  expect(h.forget).not.toHaveBeenCalled();
  expect(h.cancel).not.toHaveBeenCalled();
});
