// @vitest-environment node
import { expect, it, vi } from 'vitest';

import { DesktopBackendManagementTargets } from '../../../src/features/agent-backend/main/composition/DesktopBackendManagementTargets';
import { createCapturedRuntimeProviderStatusClient } from '../../../src/features/runtime-provider-management/main/adapters/output/CapturedRuntimeProviderStatusClient';
import { createDesktopProviderStatusPort } from '../../../src/main/composition/createDesktopProviderStatusPort';

import type { DesktopBackendCompositionContext } from '../../../src/features/agent-backend/main/composition/DesktopBackendCompositionContext';
import type { CapturedProviderManagement } from '../../../src/features/agent-backend/main/infrastructure/CapturedProviderManagement';
import type { CapturedRuntimeSources } from '../../../src/features/agent-backend/main/infrastructure/CapturedRuntimeSources';

it('uses the identical original account selection for management and runtime sources', async () => {
  const rows = [false, true].map((connected, index) => ({
    runtimeId: 'opencode' as const, owner: { ownerId: 'TEST-owner', revision: 'TEST-revision' },
    contextId: 'local', projectPath: null, profileId: `TEST-${index}`,
    accountLabel: `TEST-account-${index}`,
    configRevision: 'TEST-config', hasSavedConnections: connected,
  }));
  const context: DesktopBackendCompositionContext = {
    descriptor: { schemaVersion: 1, defaultOwner: rows[0]!.owner, owners: [], handles: [], management: rows },
    state: 'ready', sealed: false, router: undefined, retainedDescriptor: undefined,
    clients: new Map(), options: { descriptor: null, bindingDirectory: '/tmp/TEST-unused' },
    hostClientOptions: () => ({}), initialize: async () => {},
    definitions: () => [], authorizeHandle: () => false,
  };
  const targets = new DesktopBackendManagementTargets(context);
  vi.spyOn(targets, 'captureSourceTarget').mockImplementation(async (row) => {
    throw new Error(`TEST-selected:${row!.profileId}`);
  });
  const guard = { isCurrent: () => true };
  await expect(targets.captureRuntimeSources('local', null, 'opencode', guard))
    .rejects.toThrow('TEST-selected:TEST-1');
  await expect(targets.captureSelectedManagement('local', null, guard))
    .rejects.toThrow('TEST-selected:TEST-1');
  rows[0]!.hasSavedConnections = true;
  await expect(targets.captureRuntimeSources('local', null, 'opencode', guard))
    .rejects.toMatchObject({ code: 'binding-conflict' });
  const choices = await targets.accounts.list('local', null, guard);
  expect(choices).toHaveLength(rows.length);
  expect(choices.map(choice => choice.label).sort())
    .toEqual(rows.map(row => row.accountLabel).sort());
  for (const choice of choices) {
    const original = rows.find(row => row.accountLabel === choice.label);
    expect(original).toBeDefined();
    await expect(targets.captureRuntimeSources('local', null, 'opencode', guard, choice.connectionContextToken))
      .rejects.toThrow(`TEST-selected:${original!.profileId}`);
    await expect(targets.captureSelectedManagement('local', null, guard, 'opencode', choice.connectionContextToken))
      .rejects.toThrow(`TEST-selected:${original!.profileId}`);
  }
});

it('keeps provider additions advisory and blocks one changed account even for tokenless Create', async () => {
  const owner = { ownerId: 'TEST-owner', revision: 'TEST-revision' };
  const context: DesktopBackendCompositionContext = {
    descriptor: { schemaVersion: 1, defaultOwner: owner, owners: [], handles: [], management: [{
      runtimeId: 'opencode', owner, contextId: 'local', projectPath: null,
      profileId: 'TEST-original', configRevision: 'TEST-config', hasSavedConnections: true,
    }] },
    state: 'ready', sealed: false, router: undefined, retainedDescriptor: undefined, clients: new Map(),
    options: { descriptor: null, bindingDirectory: '/tmp/TEST-unused',
      accountSettingsChanged: [{ profileId: 'TEST-original', reason: 'provider-set', blocked: false }] },
    hostClientOptions: () => ({}), initialize: async () => {}, definitions: () => [], authorizeHandle: () => false,
  };
  const targets = new DesktopBackendManagementTargets(context), guard = { isCurrent: () => true };
  const choices = await targets.accounts.list('local', '/tmp/TEST-project', guard);
  expect(choices[0]).toMatchObject({ connected: true, unavailable: false, notice: expect.any(String) });
  expect((await targets.accounts.select('local', '/tmp/TEST-project', guard)).row.profileId).toBe('TEST-original');
  context.options.accountSettingsChanged = [{ profileId: 'TEST-original', reason: 'account-roots', blocked: true }];
  const capture = vi.spyOn(targets, 'captureSourceTarget');
  await expect(targets.accounts.select('local', '/tmp/TEST-project', guard, choices[0]!.connectionContextToken))
    .rejects.toMatchObject({ code: 'hold' });
  await expect(targets.creationAccounts.bind('local', 'TEST-create', {
    teamName: 'TEST-team', providerId: 'opencode', cwd: '/tmp/TEST-project', members: [],
  }, guard)).rejects.toMatchObject({ code: 'binding-conflict' });
  expect(capture).not.toHaveBeenCalled();
  expect(context.state).toBe('ready');
});

function statusFixture() {
  const summary = (profileId: string) => ({
    sourceId: (profileId === 'TEST-managed' ? 'a' : 'b').repeat(64),
    revision: 'c'.repeat(64), profileId, configRevision: 'TEST-config',
    sourceKind: 'captured' as const, nativeGeneration: 'v1' as const,
  });
  const capture = vi.fn(async (
    _context: string, _project: string | null, _guard?: { isCurrent(): boolean },
    _runtime?: 'opencode' | 'claude' | 'codex', token?: string
  ): Promise<CapturedProviderManagement> => {
    const profileId = token === 'TEST-native-token' ? 'TEST-native' : 'TEST-managed';
    return {
      targetId: summary(profileId).sourceId, profileId, configRevision: 'TEST-config',
      isCurrent: () => _guard?.isCurrent() ?? true,
      request: async () => ({ ok: true, value: {
        profileId, configRevision: 'TEST-config', runtime: { generation: 'v1' }, providers: [],
      } }),
    };
  });
  const captureSources = vi.fn(async (
    _context: string, _project: string | null, _runtime: 'opencode' | 'claude' | 'codex',
    _guard?: { isCurrent(): boolean }, token?: string
  ): Promise<CapturedRuntimeSources> => ({
    current: async () => summary(token === 'TEST-native-token' ? 'TEST-native' : 'TEST-managed'),
    retained: async () => [], recover: async () => null, lookup: async () => null,
    publish: async () => { throw new Error('Unexpected write'); },
    refreshConfiguration: async () => { throw new Error('Unexpected write'); },
    managementOriginal: async () => { throw new Error('Unexpected original'); },
  }));
  return { capture, captureSources, summary };
}

it('forwards the same project and explicit account token through the desktop runtime status conversation', async () => {
  const f = statusFixture();
  const port = createDesktopProviderStatusPort({
    feature: {
      captureProviderManagement: f.capture, captureRuntimeSources: f.captureSources,
      captureOpenCodeReadAccount: () => Promise.resolve(undefined),
      readRuntimeHealth: async () => ({ buildId: 'TEST-build' }),
    },
    captureSelection: () => ({ contextId: 'local', isCurrent: () => true }),
    isCurrent: () => true,
  });
  for (const token of [undefined, 'TEST-native-token', 'TEST-managed-token']) {
    await expect(port.readOpenCodeRuntimeStatus!({
      projectPath: '/tmp/TEST-project', ...(token ? { connectionContextToken: token } : {}),
    })).resolves.toMatchObject({ installed: true, state: 'ready', nativeGeneration: 'v1' });
    expect(f.capture).toHaveBeenLastCalledWith('local', '/tmp/TEST-project', expect.any(Object), undefined, token);
    expect(f.captureSources).toHaveBeenLastCalledWith('local', '/tmp/TEST-project', 'opencode', expect.any(Object), token);
  }
});

it('refuses a different account returned after an await even when its revision is unchanged', async () => {
  const f = statusFixture();
  const current = vi.fn()
    .mockResolvedValueOnce(f.summary('TEST-managed'))
    .mockResolvedValueOnce({ ...f.summary('TEST-managed'), profileId: 'TEST-native' });
  const port = createCapturedRuntimeProviderStatusClient({
    capture: () => f.capture('local', null),
    captureSources: async () => ({ current }),
    readHealth: async () => ({ buildId: 'TEST-build' }),
  });
  await expect(port.readOpenCodeRuntimeStatus!()).rejects.toThrow('Native runtime selection changed');
});
