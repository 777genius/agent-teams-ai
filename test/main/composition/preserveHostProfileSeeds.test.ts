// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { teamHostProfileSchema } from '../../../packages/legacy-agent-host/dist/composition/teamHostProfile.js';
import { buildHostProfile } from '../../../src/main/composition/buildHostProfile';
import {
  HostProfileSettingsChanged,
  preserveHostProfileSeeds,
  preserveHostProfileSeedsWithAccountSettings,
} from '../../../src/main/composition/preserveHostProfileSeeds';

import type { HostProfileFacts } from '../../../src/main/composition/buildHostProfile';

const nativePath = (value: string): string =>
  process.platform === 'win32' ? `C:${value.replace(/\//gu, String.fromCharCode(92))}` : value;

function config(name = 'old', auto = false) {
  return {
    enabled_providers: ['opencode', 'kimi'],
    provider: {
      kimi: {
        npm: '@ai-sdk/openai-compatible',
        options: { baseURL: 'https://example.test/v1' },
        models: { model: { name, limit: { context: name === 'old' ? 32000 : 64000 } } },
      },
    },
    compaction: { auto },
  };
}
function facts(): HostProfileFacts {
  return {
    ownerId: 'TEST-owner',
    ownerRevision: 'TEST-rev',
    profileId: 'TEST-host',
    principalId: 'TEST-user',
    storageRoot: nativePath('/tmp/TEST-preserve/store'),
    buildId: 'TEST-build',
    cwd: nativePath('/tmp/TEST-preserve/project'),
    contextIds: ['local'],
    node: {
      path: nativePath('/tmp/TEST-preserve/node'),
      sha256: 'a'.repeat(64),
      version: 'v24.21.0',
    },
    hostEntry: { path: nativePath('/tmp/TEST-preserve/host.js'), sha256: 'b'.repeat(64) },
    opencode: {
      executable: { path: nativePath('/tmp/TEST-preserve/opencode'), sha256: 'c'.repeat(64) },
      protocolRevision: '1.19.4',
      providerId: 'kimi',
      model: 'model',
      accountBinding: 'TEST-native',
      environment: {
        HOME: nativePath('/tmp/TEST-home'),
        PATH: nativePath('/usr/bin'),
        XDG_CONFIG_HOME: nativePath('/tmp/TEST-config'),
        XDG_DATA_HOME: nativePath('/tmp/TEST-data'),
        XDG_CACHE_HOME: nativePath('/tmp/TEST-cache'),
        OPENCODE_CONFIG_CONTENT: JSON.stringify(config()),
      },
      memberEndpoint: 'http://127.0.0.1:12001',
      managementEndpoint: 'http://127.0.0.1:12002',
    },
  };
}
function managed(f: HostProfileFacts) {
  return {
    ...f.opencode!,
    profileId: 'TEST-managed',
    accountBinding: 'TEST-managed',
    credentialSource: 'app-managed' as const,
    environment: {
      ...f.opencode!.environment,
      XDG_DATA_HOME: nativePath('/tmp/TEST-managed-data'),
    },
    memberEndpoint: 'http://127.0.0.1:12003',
    managementEndpoint: 'http://127.0.0.1:12004',
  };
}
const profile = (f: HostProfileFacts) => teamHostProfileSchema.parse(buildHostProfile(f));
function changedPolicy(f: HostProfileFacts, value: unknown) {
  f.opencode!.environment = {
    ...f.opencode!.environment,
    OPENCODE_CONFIG_CONTENT: JSON.stringify(value),
  };
  return f;
}

describe('preserveHostProfileSeeds V2 support repair', () => {
  it('adopts a newly verified support directory even when the manifest digest is unchanged', () => {
    const originalFacts = facts();
    originalFacts.opencode!.protocolRevision = '2.1.4';
    originalFacts.opencode!.v2 = {
      version: '2.1.4',
      directory: nativePath('/tmp/TEST-preserve/v2-original'),
      manifestSha256: 'f'.repeat(64),
      platform: process.platform as 'linux' | 'darwin' | 'win32',
      arch: process.arch as 'x64' | 'arm64',
      externalDirectory: 'deny',
    };
    const original = profile(originalFacts);
    const repairedFacts = structuredClone(originalFacts);
    repairedFacts.opencode!.v2 = {
      ...originalFacts.opencode!.v2,
      directory: nativePath('/tmp/TEST-preserve/v2-repaired'),
    };
    const repaired = preserveHostProfileSeedsWithAccountSettings(original, profile(repairedFacts));
    expect(repaired.accountSettingsChanged).toEqual([]);
    expect(
      repaired.profile.runtime!.providerTemplates?.find((row) => row.provider === 'opencode')
    ).toMatchObject({
      nativeGeneration: 'v2',
      embedded: {
        directory: nativePath('/tmp/TEST-preserve/v2-repaired'),
        manifestSha256: 'f'.repeat(64),
      },
    });
    expect(repaired.profile.management!.find((row) => row.provider === 'opencode')).toMatchObject({
      nativeGeneration: 'v2',
      embedded: {
        directory: nativePath('/tmp/TEST-preserve/v2-repaired'),
        manifestSha256: 'f'.repeat(64),
      },
    });
  });

  it('does not authorize support repair when account roots change in the same restart', () => {
    const originalFacts = facts();
    originalFacts.opencode!.protocolRevision = '2.1.4';
    originalFacts.opencode!.v2 = {
      version: '2.1.4',
      directory: nativePath('/tmp/TEST-preserve/v2-original'),
      manifestSha256: 'f'.repeat(64),
      platform: process.platform as 'linux' | 'darwin' | 'win32',
      arch: process.arch as 'x64' | 'arm64',
      externalDirectory: 'deny',
    };
    const original = profile(originalFacts);
    const changedFacts = structuredClone(originalFacts);
    changedFacts.opencode!.v2 = {
      ...originalFacts.opencode!.v2,
      directory: nativePath('/tmp/TEST-preserve/v2-repaired'),
    };
    changedFacts.opencode!.environment = {
      ...changedFacts.opencode!.environment,
      XDG_DATA_HOME: nativePath('/tmp/TEST-preserve/foreign-data'),
    };
    const desired = profile(changedFacts);
    expect(() => preserveHostProfileSeeds(original, desired)).toThrow(HostProfileSettingsChanged);

    const retained = preserveHostProfileSeedsWithAccountSettings(original, desired);
    const originalAccount = original.management!.find((row) => row.provider === 'opencode');
    expect(originalAccount).toBeDefined();
    expect(retained.accountSettingsChanged).toEqual([
      { profileId: originalAccount!.profileId, reason: 'account-roots', blocked: true },
    ]);
    expect(retained.profile.management).toEqual(original.management);
    expect(retained.profile.runtime).toEqual(original.runtime);
    expect(teamHostProfileSchema.safeParse(retained.profile).success).toBe(true);
  });
});

describe('preserveHostProfileSeeds', () => {
  it.each([
    { field: 'limit', value: { context: 64000 } },
    { field: 'temperature', value: 0.2 },
    { field: 'reasoning', value: true },
  ])('keeps native custom model $field changes visible as a scoped refusal', ({ field, value }) => {
    const original = profile(facts());
    const policy = config();
    const desired = profile(
      changedPolicy(facts(), {
        ...policy,
        provider: {
          ...policy.provider,
          kimi: {
            ...policy.provider.kimi,
            models: {
              model: { ...policy.provider.kimi.models.model, [field]: value },
            },
          },
        },
      })
    );
    expect(() => preserveHostProfileSeeds(original, desired)).toThrow(HostProfileSettingsChanged);
    const result = preserveHostProfileSeedsWithAccountSettings(original, desired);
    expect(result.profile).toEqual(original);
    expect(result.accountSettingsChanged).toMatchObject([
      { profileId: original.management![0]!.profileId, reason: 'provider-route', blocked: true },
    ]);
  });

  it('appends new providers after old OpenCode slot zero while adopting desired Host pins', () => {
    const old = profile(facts()),
      next = facts();
    next.claude = {
      executable: { path: nativePath('/tmp/TEST-claude'), sha256: 'd'.repeat(64) },
      sdkRevision: '0.3.305',
      model: 'claude',
      environment: { HOME: nativePath('/tmp/TEST-home'), PATH: nativePath('/usr/bin') },
      accountBinding: 'TEST-claude',
    };
    next.codex = {
      executable: { path: nativePath('/tmp/TEST-codex'), sha256: 'e'.repeat(64) },
      protocolRevision: '0.162.0',
      model: 'codex',
      environment: {
        HOME: nativePath('/tmp/TEST-home'),
        CODEX_HOME: nativePath('/tmp/TEST-codex-home'),
      },
      accountBinding: 'TEST-codex',
    };
    next.node.sha256 = 'f'.repeat(64);
    next.hostEntry.sha256 = '9'.repeat(64);
    next.buildId = 'TEST-new';
    next.contextIds = ['new'];
    const desired = profile(next),
      merged = preserveHostProfileSeeds(old, desired);
    expect(merged.runtime!.providerTemplates!.map((row) => row.provider)).toEqual([
      'opencode',
      'claude',
      'codex',
    ]);
    expect(merged.runtime!.providerTemplates![0]).toEqual(old.runtime!.providerTemplates![0]);
    expect(merged.management![0]).toEqual(old.management![0]);
    expect(merged.owner).toEqual(desired.owner);
    expect(merged.creation).toEqual(desired.creation);
    expect(teamHostProfileSchema.safeParse(merged).success).toBe(true);
  });
  it('retains exact managed seed and template bytes across allowed catalog/compaction drift', () => {
    const input = facts();
    input.opencodeAccounts = [input.opencode!, managed(input)];
    const old = profile(input),
      next = structuredClone(input),
      before = JSON.stringify(old);
    next.opencodeAccounts = next.opencodeAccounts!.map((row) =>
      row.credentialSource === 'app-managed'
        ? {
            ...row,
            model: 'new-model',
            environment: {
              ...row.environment,
              OPENCODE_CONFIG_CONTENT: JSON.stringify(config('new', true)),
            },
          }
        : row
    );
    const merged = preserveHostProfileSeeds(old, profile(next));
    expect(JSON.stringify(merged.management)).toBe(JSON.stringify(old.management));
    expect(JSON.stringify(merged.runtime)).toBe(JSON.stringify(old.runtime));
    expect(JSON.stringify(old)).toBe(before);
  });
  it('blocks a removed managed account without replacing its historical seed or healthy native account', () => {
    const input = facts();
    input.opencodeAccounts = [input.opencode!, managed(input)];
    const original = profile(input);
    const removed = profile(facts());
    expect(() => preserveHostProfileSeeds(original, removed)).toThrow(HostProfileSettingsChanged);
    const result = preserveHostProfileSeedsWithAccountSettings(original, removed);
    expect(result.profile).toEqual(original);
    expect(result.accountSettingsChanged).toEqual([
      { profileId: 'TEST-managed', reason: 'account-roots', blocked: true },
    ]);
    expect(teamHostProfileSchema.safeParse(result.profile).success).toBe(true);
    expect(preserveHostProfileSeedsWithAccountSettings(result.profile, original)).toEqual({
      profile: original,
      accountSettingsChanged: [],
    });
  });
  it('appends a managed account without replacing old native seed or inventing a new native template', () => {
    const old = profile(facts()),
      next = facts();
    next.opencodeAccounts = [next.opencode!, managed(next)];
    const desired = profile(next),
      merged = preserveHostProfileSeeds(old, desired);
    expect(merged.management![0]).toEqual(old.management![0]);
    expect(merged.management![1]).toEqual(desired.management![1]);
    expect(merged.runtime!.accountTemplates![0]!.template).toEqual(
      old.runtime!.providerTemplates![0]
    );
    expect(merged.runtime!.accountTemplates![1]).toEqual(desired.runtime!.accountTemplates![1]);
    expect(teamHostProfileSchema.safeParse(merged).success).toBe(true);
  });
  it('defaults a new profile to the Agent Teams account but keeps a saved native default without a hold', () => {
    const old = profile(facts()),
      next = facts();
    next.opencodeAccounts = [next.opencode!, managed(next)];
    next.opencode = next.opencodeAccounts[1];
    const desired = profile(next);
    expect(desired.runtime!.providerTemplates![0]!.accountBinding).toBe('TEST-managed');
    const merged = preserveHostProfileSeedsWithAccountSettings(old, desired);
    expect(merged.accountSettingsChanged).toEqual([]);
    expect(merged.profile.runtime!.providerTemplates).toEqual(old.runtime!.providerTemplates);
    expect(merged.profile.management![0]).toEqual(old.management![0]);
    expect(
      merged.profile.management!.map((row) => (row.provider === 'opencode' ? row.profileId : null))
    ).toContain('TEST-managed');
    expect(teamHostProfileSchema.safeParse(merged.profile).success).toBe(true);
  });
  it.each(['HOME', 'USERPROFILE', 'XDG_DATA_HOME', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR'])(
    'holds changed root %s',
    (key) => {
      const next = facts();
      next.opencode!.environment = {
        ...next.opencode!.environment,
        [key]: nativePath('/tmp/TEST-other'),
      };
      expect(() => preserveHostProfileSeeds(profile(facts()), profile(next))).toThrow(
        HostProfileSettingsChanged
      );
    }
  );
  it('holds changed endpoints, SDK/baseURL routes and connected providers', () => {
    const endpoint = facts();
    endpoint.opencode!.managementEndpoint = 'http://127.0.0.1:13002';
    const npm = config();
    npm.provider.kimi.npm = 'other';
    const url = config();
    url.provider.kimi.options.baseURL = 'https://other.test';
    const ids = config();
    ids.enabled_providers.push('new-provider');
    for (const next of [
      endpoint,
      changedPolicy(facts(), npm),
      changedPolicy(facts(), url),
      changedPolicy(facts(), ids),
    ])
      expect(() => preserveHostProfileSeeds(profile(facts()), profile(next))).toThrow(
        HostProfileSettingsChanged
      );
  });
  it('holds native model-key and compaction changes while allowing proven managed public metadata additions', () => {
    const removed = { ...config(), provider: { kimi: { ...config().provider.kimi, models: {} } } };
    expect(() =>
      preserveHostProfileSeeds(profile(facts()), profile(changedPolicy(facts(), removed)))
    ).toThrow(HostProfileSettingsChanged);
    expect(() =>
      preserveHostProfileSeeds(
        profile(facts()),
        profile(changedPolicy(facts(), config('old', true)))
      )
    ).toThrow(HostProfileSettingsChanged);
    const base = facts();
    base.opencode = managed(base);
    const next = structuredClone(base);
    const added = {
      ...config('new', true),
      provider: {
        kimi: {
          ...config().provider.kimi,
          models: {
            ...config().provider.kimi.models,
            another: { name: 'new', limit: { context: 80000 } },
          },
        },
      },
    };
    expect(() =>
      preserveHostProfileSeeds(profile(base), profile(changedPolicy(next, added)))
    ).not.toThrow();
  });
  it('holds semantic model alias route changes', () => {
    const routed = (id: string) => ({
      ...config(),
      provider: {
        kimi: {
          ...config().provider.kimi,
          models: {
            alias: { id, provider: { api: 'custom' }, options: { baseURL: 'https://model.test' } },
          },
        },
      },
    });
    expect(() =>
      preserveHostProfileSeeds(
        profile(changedPolicy(facts(), routed('old'))),
        profile(changedPolicy(facts(), routed('new')))
      )
    ).toThrow(HostProfileSettingsChanged);
  });
  it('preserves existing member slots and appends new members', () => {
    const old = profile(facts()),
      desired = profile(facts()),
      template = old.runtime!.providerTemplates![0]!;
    old.runtime!.members = [{ ...template, teamId: 'TEST-team', memberId: 'lead' }];
    desired.runtime!.members = [{ ...template, teamId: 'TEST-new', memberId: 'worker' }];
    const merged = preserveHostProfileSeeds(old, desired);
    expect(merged.runtime!.members[0]).toEqual(old.runtime!.members[0]);
    expect(merged.runtime!.members[1]).toEqual(desired.runtime!.members[0]);
  });
  it.each(['principal', 'revision', 'storage'])('holds namespace change %s', (key) => {
    const old = profile(facts()),
      desired = profile(facts());
    if (key === 'principal') desired.principalId = 'TEST-other';
    if (key === 'revision') desired.owner.revision = 'TEST-other';
    if (key === 'storage') desired.owner.storageRoot = nativePath('/tmp/TEST-other');
    expect(() => preserveHostProfileSeeds(old, desired)).toThrow(HostProfileSettingsChanged);
  });
  it('holds a changed management revision instead of returning a seed absent from the new descriptor', () => {
    const old = profile(facts()),
      desired = profile(facts());
    desired.management![0]!.configRevision = 'TEST-new-config';
    expect(() => preserveHostProfileSeeds(old, desired)).toThrow(HostProfileSettingsChanged);
  });
  it.each(['claude', 'codex'] as const)(
    'blocks only the affected %s account when its supported CLI executable changes',
    (provider) => {
      const originalFacts = facts();
      originalFacts.claude = {
        executable: { path: nativePath('/tmp/TEST-claude'), sha256: 'd'.repeat(64) },
        sdkRevision: '0.3.305',
        model: 'claude',
        environment: { HOME: nativePath('/tmp/TEST-home'), PATH: nativePath('/usr/bin') },
        accountBinding: 'TEST-claude',
      };
      originalFacts.codex = {
        executable: { path: nativePath('/tmp/TEST-codex'), sha256: 'e'.repeat(64) },
        protocolRevision: '0.162.0',
        model: 'codex',
        environment: {
          HOME: nativePath('/tmp/TEST-home'),
          CODEX_HOME: nativePath('/tmp/TEST-codex-home'),
        },
        accountBinding: 'TEST-codex',
      };
      const original = profile(originalFacts);
      const nextFacts = structuredClone(originalFacts);
      const changed = nextFacts[provider]!;
      changed.executable = {
        path: `${changed.executable.path}-updated`,
        sha256: 'f'.repeat(64),
      };

      const result = preserveHostProfileSeedsWithAccountSettings(original, profile(nextFacts));
      const originalAccount = original.management!.find((row) => row.provider === provider);

      expect(originalAccount).toBeDefined();
      expect(result.accountSettingsChanged).toEqual([
        { profileId: originalAccount!.profileId, reason: 'provider-route', blocked: true },
      ]);
      expect(result.profile.management!.find((row) => row.provider === provider)).toEqual(
        originalAccount
      );
      expect(
        result.profile.runtime!.providerTemplates!.find((row) => row.provider === provider)
      ).toEqual(original.runtime!.providerTemplates!.find((row) => row.provider === provider));
      expect(teamHostProfileSchema.safeParse(result.profile).success).toBe(true);
    }
  );

  it('keeps healthy Claude/Codex available while a new OpenCode provider connection is pending', () => {
    const old = profile(facts()),
      next = facts(),
      policy = config();
    policy.enabled_providers.push('new-provider');
    changedPolicy(next, policy);
    next.claude = {
      executable: { path: nativePath('/tmp/TEST-claude'), sha256: 'd'.repeat(64) },
      sdkRevision: '0.3.305',
      model: 'claude',
      environment: { HOME: nativePath('/tmp/TEST-home'), PATH: nativePath('/usr/bin') },
      accountBinding: 'TEST-claude',
    };
    next.codex = {
      executable: { path: nativePath('/tmp/TEST-codex'), sha256: 'e'.repeat(64) },
      protocolRevision: '0.162.0',
      model: 'codex',
      environment: {
        HOME: nativePath('/tmp/TEST-home'),
        CODEX_HOME: nativePath('/tmp/TEST-codex-home'),
      },
      accountBinding: 'TEST-codex',
    };
    const desired = profile(next),
      result = preserveHostProfileSeedsWithAccountSettings(old, desired);
    expect(result.accountSettingsChanged).toEqual([
      { profileId: 'TEST-host-opencode-management', reason: 'provider-set', blocked: false },
    ]);
    expect(result.profile.management![0]).toEqual(old.management![0]);
    expect(result.profile.runtime!.providerTemplates![0]).toEqual(
      old.runtime!.providerTemplates![0]
    );
    expect(result.profile.runtime!.providerTemplates!.map((row) => row.provider)).toEqual([
      'opencode',
      'claude',
      'codex',
    ]);
    expect(result.profile.management!.slice(1)).toEqual(
      desired.management!.filter((row) => row.provider !== 'opencode')
    );
    expect(teamHostProfileSchema.safeParse(result.profile).success).toBe(true);
  });

  it.each(['account-roots', 'provider-route', 'runtime-endpoint'])(
    'scopes %s to new OpenCode operations without retargeting old recipes',
    (reason) => {
      const old = profile(facts()),
        next = facts();
      if (reason === 'account-roots')
        next.opencode!.environment = {
          ...next.opencode!.environment,
          XDG_DATA_HOME: nativePath('/tmp/TEST-other-account'),
        };
      if (reason === 'runtime-endpoint')
        next.opencode!.managementEndpoint = 'http://127.0.0.1:13002';
      if (reason === 'provider-route') {
        const policy = config();
        policy.provider.kimi.options.baseURL = 'https://other.test';
        changedPolicy(next, policy);
      }
      next.codex = {
        executable: { path: nativePath('/tmp/TEST-codex'), sha256: 'e'.repeat(64) },
        protocolRevision: '0.162.0',
        model: 'codex',
        environment: {
          HOME: nativePath('/tmp/TEST-home'),
          CODEX_HOME: nativePath('/tmp/TEST-codex-home'),
        },
        accountBinding: 'TEST-codex',
      };
      const result = preserveHostProfileSeedsWithAccountSettings(old, profile(next));
      expect(result.accountSettingsChanged).toEqual([
        { profileId: 'TEST-host-opencode-management', reason, blocked: true },
      ]);
      expect(result.profile.management![0]).toEqual(old.management![0]);
      expect(result.profile.runtime!.providerTemplates![0]).toEqual(
        old.runtime!.providerTemplates![0]
      );
      expect(result.profile.runtime!.providerTemplates![1]!.provider).toBe('codex');
      expect(teamHostProfileSchema.safeParse(result.profile).success).toBe(true);
    }
  );

  it('keeps structural namespace and seed-revision changes as global holds in the scoped API', () => {
    const old = profile(facts()),
      desired = profile(facts());
    desired.owner.revision = 'TEST-other';
    expect(() => preserveHostProfileSeedsWithAccountSettings(old, desired)).toThrow(
      HostProfileSettingsChanged
    );
    desired.owner.revision = old.owner.revision;
    desired.management![0]!.configRevision = 'TEST-other-config';
    desired.management![0]!.environment.HOME = nativePath('/tmp/TEST-also-changed-root');
    expect(() => preserveHostProfileSeedsWithAccountSettings(old, desired)).toThrow(
      HostProfileSettingsChanged
    );
  });
  it('does not downgrade an existing route change to an advisory provider-set notice', () => {
    const old = profile(facts()),
      next = facts(),
      policy = config();
    policy.enabled_providers.push('new-provider');
    policy.provider.kimi.options.baseURL = 'https://other.test';
    const result = preserveHostProfileSeedsWithAccountSettings(
      old,
      profile(changedPolicy(next, policy))
    );
    expect(result.accountSettingsChanged).toEqual([
      { profileId: 'TEST-host-opencode-management', reason: 'provider-route', blocked: true },
    ]);
    expect(result.profile.management![0]).toEqual(old.management![0]);
  });
});
