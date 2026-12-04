import { describe, expect, it } from 'vitest';

import { getDashboardConnectionSummary } from './providerConnectionSummary';

const revision = JSON.stringify(['ready', '1.2.3', '/bin/opencode']);
const runtimeStatus = {
  installed: true,
  state: 'ready' as const,
  version: '1.2.3',
  binaryPath: '/bin/opencode',
};
const baseCliStatus = {
  installed: true,
  flavor: 'agent_teams_orchestrator',
  providers: [
    {
      providerId: 'anthropic' as const,
      authenticated: true,
      verificationState: 'verified' as const,
      statusCheckOutcome: 'authoritative' as const,
    },
    {
      providerId: 'codex' as const,
      authenticated: false,
      verificationState: 'verified' as const,
      statusCheckOutcome: 'authoritative' as const,
    },
    {
      providerId: 'gemini' as const,
      authenticated: true,
      verificationState: 'verified' as const,
      statusCheckOutcome: 'authoritative' as const,
    },
    {
      providerId: 'opencode' as const,
      authenticated: true,
      verificationState: 'verified' as const,
      statusCheckOutcome: 'authoritative' as const,
    },
  ],
};
const globalDirectory = {
  entries: [
    { providerId: 'openrouter', state: 'connected' as const },
    { providerId: 'xai', state: 'connected' as const },
    { providerId: 'ollama', state: 'available' as const },
  ],
  authoritative: true,
  runtimeRevision: revision,
  fetchedAt: new Date().toISOString(),
  totalCount: 3,
  nextCursor: null,
};
const input = {
  cliStatus: baseCliStatus,
  cliStatusLoading: false,
  providerStatusLoading: {},
  projectPath: null,
  globalDirectory,
  projectDirectory: null,
  runtimeStatus,
};

describe('getDashboardConnectionSummary (no IPC)', () => {
  it('counts verified CLI logins separately from complete OpenCode directory connections', () => {
    expect(getDashboardConnectionSummary(input)).toEqual({
      cliConnected: 1,
      cliCountComplete: true,
      cliCountPending: false,
      openCodeConnected: 2,
    });
  });

  it('never counts an OpenCode host or inventory-only fallback as a separate CLI credential', () => {
    const cliStatus = {
      ...baseCliStatus,
      providers: baseCliStatus.providers.map((provider) =>
        provider.providerId === 'anthropic' ? { ...provider, authenticated: false } : provider
      ),
    };
    expect(getDashboardConnectionSummary({ ...input, cliStatus })).toEqual({
      cliConnected: 0,
      cliCountComplete: true,
      cliCountPending: false,
      openCodeConnected: 2,
    });
  });

  it('does not present zero as a verified count during startup or transient failures', () => {
    expect(getDashboardConnectionSummary({ ...input, cliStatus: null })).toEqual({
      cliConnected: null,
      cliCountComplete: false,
      cliCountPending: false,
      openCodeConnected: 2,
    });
    const cliStatus = {
      ...baseCliStatus,
      providers: baseCliStatus.providers.map((provider) =>
        provider.providerId === 'codex'
          ? { ...provider, statusCheckOutcome: 'transient_error' as const }
          : provider
      ),
    };
    expect(getDashboardConnectionSummary({ ...input, cliStatus })).toMatchObject({
      cliConnected: 1,
      cliCountComplete: false,
    });
    expect(
      getDashboardConnectionSummary({ ...input, cliStatusLoading: true }).cliCountComplete
    ).toBe(false);
  });

  it('ignores disabled Gemini even when its status is missing or marked loading', () => {
    const cliStatus = {
      ...baseCliStatus,
      providers: baseCliStatus.providers
        .filter((provider) => provider.providerId !== 'gemini')
        .map((provider) => ({ ...provider, authenticated: false })),
    };
    expect(getDashboardConnectionSummary({ ...input, cliStatus })).toMatchObject({
      cliConnected: 0,
      cliCountComplete: true,
      cliCountPending: false,
    });
    expect(
      getDashboardConnectionSummary({
        ...input,
        cliStatus,
        providerStatusLoading: { gemini: true },
      })
    ).toMatchObject({
      cliConnected: 0,
      cliCountComplete: true,
      cliCountPending: false,
    });
  });

  it('does not claim an exact OpenCode count for partial, absent or stale directories', () => {
    expect(
      getDashboardConnectionSummary({ ...input, globalDirectory: null }).openCodeConnected
    ).toBeNull();
    expect(
      getDashboardConnectionSummary({
        ...input,
        globalDirectory: { ...globalDirectory, authoritative: false },
      }).openCodeConnected
    ).toBeNull();
    expect(
      getDashboardConnectionSummary({
        ...input,
        globalDirectory: { ...globalDirectory, nextCursor: 'next' },
      }).openCodeConnected
    ).toBeNull();
    expect(
      getDashboardConnectionSummary({
        ...input,
        globalDirectory: { ...globalDirectory, totalCount: 100 },
      }).openCodeConnected
    ).toBeNull();
    expect(
      getDashboardConnectionSummary({
        ...input,
        globalDirectory: { ...globalDirectory, runtimeRevision: 'replaced' },
      }).openCodeConnected
    ).toBeNull();
    expect(
      getDashboardConnectionSummary({
        ...input,
        runtimeStatus: { ...runtimeStatus, state: 'checking' as const },
      }).openCodeConnected
    ).toBeNull();
  });

  it('exposes fresh partial connected rows as a lower bound without claiming an exact total', () => {
    const partial = {
      ...globalDirectory,
      authoritative: false,
      totalCount: 101,
      nextCursor: '100',
    };
    expect(getDashboardConnectionSummary({ ...input, globalDirectory: partial })).toMatchObject({
      openCodeConnected: null,
      openCodeKnownConnected: 2,
    });
    expect(
      getDashboardConnectionSummary({
        ...input,
        globalDirectory: partial,
        countInvalidated: true,
      }).openCodeKnownConnected
    ).toBeUndefined();
    expect(
      getDashboardConnectionSummary({
        ...input,
        globalDirectory: partial,
        projectPath: '/test/other-project',
      }).openCodeKnownConnected
    ).toBeUndefined();
  });

  it('keeps the previous scoped count only during a bounded actual recheck, then replaces it', () => {
    const nowMs = Date.parse('2026-11-10T16:00:00Z');
    const observation = {
      connected: 11,
      runtimeRevision: revision,
      source: 'summary-connected' as const,
      fetchedAt: new Date(nowMs - 121_000).toISOString(),
    };
    const checking = {
      ...input,
      projectPath: '/test/project-a',
      globalDirectory: null,
      observedOpenCodeCount: observation,
      countChecking: true,
      nowMs,
    };
    expect(getDashboardConnectionSummary(checking)).toMatchObject({
      openCodeConnected: null,
      openCodePreviousConnected: 11,
    });
    for (const change of [
      { countChecking: false },
      { countInvalidated: true },
      { runtimeStatus: { ...runtimeStatus, version: 'different-runtime' } },
      // The scoped cache selector supplies no observation for another project.
      { projectPath: '/test/project-b', observedOpenCodeCount: null },
      { nowMs: nowMs + 120_000 },
    ]) {
      expect(
        getDashboardConnectionSummary({ ...checking, ...change }).openCodePreviousConnected
      ).toBeUndefined();
    }
    expect(
      getDashboardConnectionSummary({
        ...checking,
        observedOpenCodeCount: {
          ...observation,
          connected: 9,
          fetchedAt: new Date(nowMs).toISOString(),
        },
      })
    ).toMatchObject({ openCodeConnected: 9 });
    expect(
      getDashboardConnectionSummary({
        ...checking,
        observedOpenCodeCount: {
          ...observation,
          connected: 9,
          fetchedAt: new Date(nowMs).toISOString(),
        },
      }).openCodePreviousConnected
    ).toBeUndefined();
  });

  it('retains a complete directory count as previous display data while its expired evidence is rechecked', () => {
    const nowMs = Date.parse('2026-11-10T16:00:00Z');
    const previous = {
      ...input,
      countChecking: true,
      nowMs,
      globalDirectory: { ...globalDirectory, fetchedAt: new Date(nowMs - 121_000).toISOString() },
    };
    expect(getDashboardConnectionSummary(previous)).toMatchObject({
      openCodeConnected: null,
      openCodePreviousConnected: 2,
    });
    expect(
      getDashboardConnectionSummary({ ...previous, countChecking: false }).openCodePreviousConnected
    ).toBeUndefined();
    expect(
      getDashboardConnectionSummary({ ...previous, countInvalidated: true })
        .openCodePreviousConnected
    ).toBeUndefined();
  });

  it('uses only fresh runtime-matched count observations for the active project', () => {
    const nowMs = Date.parse('2026-11-08T12:00:00Z');
    const observation = {
      connected: 7,
      source: 'summary-connected' as const,
      runtimeRevision: revision,
      fetchedAt: new Date(nowMs - 15_000).toISOString(),
    };
    const scoped = {
      ...input,
      globalDirectory: null,
      projectDirectory: null,
      projectPath: '/work/project',
      observedOpenCodeCount: observation,
      nowMs,
    };
    expect(getDashboardConnectionSummary(scoped).openCodeConnected).toBe(7);
    expect(
      getDashboardConnectionSummary({
        ...scoped,
        observedOpenCodeCount: { ...observation, runtimeRevision: 'previous-runtime' },
      }).openCodeConnected
    ).toBeNull();
    expect(
      getDashboardConnectionSummary({
        ...scoped,
        observedOpenCodeCount: {
          ...observation,
          fetchedAt: new Date(nowMs - 121_000).toISOString(),
        },
      }).openCodeConnected
    ).toBeNull();
  });

  it('discards a project count if global credentials are reobserved more recently', () => {
    const nowMs = Date.parse('2026-11-08T13:10:00Z');
    expect(
      getDashboardConnectionSummary({
        ...input,
        projectPath: '/work/project',
        projectDirectory: null, // Scoped directory remains unknown
        globalDirectory: { ...globalDirectory, fetchedAt: new Date(nowMs - 5_000).toISOString() },
        observedOpenCodeCount: {
          connected: 7,
          runtimeRevision: revision,
          source: 'summary-connected',
          fetchedAt: new Date(nowMs - 30_000).toISOString(),
        },
        nowMs,
      }).openCodeConnected
    ).toBeNull();
  });

  it('prefers a newer complete full directory over an earlier filtered observation', () => {
    const nowMs = Date.parse('2026-11-08T12:00:00Z');
    expect(
      getDashboardConnectionSummary({
        ...input,
        globalDirectory: { ...globalDirectory, fetchedAt: new Date(nowMs - 5_000).toISOString() },
        observedOpenCodeCount: {
          connected: 9,
          runtimeRevision: revision,
          source: 'summary-connected',
          fetchedAt: new Date(nowMs - 20_000).toISOString(),
        },
        nowMs,
      }).openCodeConnected
    ).toBe(2);
  });

  it('requires both complete global and project snapshots before reporting a project count', () => {
    const projectDirectory = {
      ...globalDirectory,
      entries: [
        { providerId: 'openrouter', state: 'available' as const },
        { providerId: 'private-project-provider', state: 'connected' as const },
      ],
      totalCount: 2,
    };
    expect(
      getDashboardConnectionSummary({
        ...input,
        projectPath: '/work/project',
        projectDirectory: null,
      }).openCodeConnected
    ).toBeNull();
    expect(
      getDashboardConnectionSummary({
        ...input,
        projectPath: '/work/project',
        projectDirectory,
      }).openCodeConnected
    ).toBe(2); // xai (global), private project; openrouter overridden
  });

  it('expires cached OpenCode observations without treating stale counts as live', () => {
    const nowMs = Date.parse('2026-11-07T12:00:00Z');
    expect(
      getDashboardConnectionSummary({
        ...input,
        globalDirectory: { ...globalDirectory, fetchedAt: new Date(nowMs - 119_000).toISOString() },
        nowMs,
      }).openCodeConnected
    ).toBe(2);
    expect(
      getDashboardConnectionSummary({
        ...input,
        globalDirectory: { ...globalDirectory, fetchedAt: new Date(nowMs - 121_000).toISOString() },
        nowMs,
      }).openCodeConnected
    ).toBeNull();
    expect(
      getDashboardConnectionSummary({
        ...input,
        globalDirectory: { ...globalDirectory, fetchedAt: 'invalid' },
        nowMs,
      }).openCodeConnected
    ).toBeNull();
  });

  it('does not reuse full-directory counts after a credential mutation until a new validated read', () => {
    expect(
      getDashboardConnectionSummary({
        ...input,
        globalDirectory,
        countInvalidated: true,
      }).openCodeConnected
    ).toBeNull();
  });

  it('does not claim an exact count when one cached directory entry has unresolved status', () => {
    expect(
      getDashboardConnectionSummary({
        ...input,
        globalDirectory: {
          ...globalDirectory,
          entries: [
            { providerId: 'openrouter', state: 'error' as const },
            ...globalDirectory.entries.slice(1),
          ],
        },
      }).openCodeConnected
    ).toBeNull();
  });

  it('deduplicates case-folded OpenCode ids and excludes the OpenCode host entry', () => {
    expect(
      getDashboardConnectionSummary({
        ...input,
        globalDirectory: {
          ...globalDirectory,
          entries: [
            { providerId: 'OpenRouter', state: 'connected' as const },
            { providerId: 'openrouter', state: 'connected' as const },
            { providerId: 'opencode', state: 'connected' as const },
          ],
        },
      }).openCodeConnected
    ).toBe(1);
  });
});

it('counts only the current captured OpenCode source with unchanged version and binary path', () => {
  const runtimeStatus = {
    installed: true,
    state: 'ready' as const,
    sourceRevision: 'TEST-current-source',
    nativeGeneration: 'v1' as const,
  };
  const currentRevision = JSON.stringify(['ready', null, null, 'TEST-current-source', 'v1']);
  const current = {
    ...input,
    runtimeStatus,
    globalDirectory: { ...globalDirectory, runtimeRevision: currentRevision },
  };
  expect(getDashboardConnectionSummary(current).openCodeConnected).toBe(2);
  expect(
    getDashboardConnectionSummary({
      ...current,
      runtimeStatus: { ...runtimeStatus, sourceRevision: 'TEST-replacement-source' },
    }).openCodeConnected
  ).toBeNull();
  expect(
    getDashboardConnectionSummary({
      ...current,
      runtimeStatus: { ...runtimeStatus, nativeGeneration: 'v2' },
    }).openCodeConnected
  ).toBeNull();
});

it('does not relabel the previous captured account count as the replacement source', () => {
  const runtimeStatus = {
    installed: true,
    state: 'ready' as const,
    sourceRevision: 'TEST-source-B',
    nativeGeneration: 'v1' as const,
  };
  const old = {
    connected: 3,
    fetchedAt: new Date().toISOString(),
    source: 'summary-connected' as const,
    runtimeRevision: JSON.stringify(['ready', null, null, 'TEST-source-A', 'v1']),
  };
  const request = { ...input, runtimeStatus, globalDirectory: null, observedOpenCodeCount: old };
  expect(getDashboardConnectionSummary(request).openCodeConnected).toBeNull();
  expect(
    getDashboardConnectionSummary({
      ...request,
      observedOpenCodeCount: {
        ...old,
        runtimeRevision: JSON.stringify(['ready', null, null, 'TEST-source-B', 'v1']),
      },
    }).openCodeConnected
  ).toBe(3);
});
