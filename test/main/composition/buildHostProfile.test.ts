import { decodeDesktopBackendDescriptor } from '@agent-teams/legacy-agent-host/owned-process/captured-profile';
import { describe, expect, it } from 'vitest';

import { teamHostProfileSchema } from '../../../packages/legacy-agent-host/dist/composition/teamHostProfile.js';
import {
  buildHostDescriptor,
  buildHostProfile,
} from '../../../src/main/composition/buildHostProfile';

import type { HostProfileFacts } from '../../../src/main/composition/buildHostProfile';

const hash = (c: string) => c.repeat(64);
const facts: HostProfileFacts = {
  ownerId: 'owner-1',
  ownerRevision: 'rev-1',
  storageRoot: '/tmp/TEST-host/store',
  profileId: 'profile-1',
  buildId: 'build-1',
  principalId: 'human',
  node: { path: '/tmp/TEST-host/node/bin/node', sha256: hash('a'), version: 'v24.21.0' },
  hostEntry: { path: '/tmp/TEST-host/host/cli.js', sha256: hash('b') },
  cwd: '/tmp/TEST-host/work',
  contextIds: ['local'],
  claude: {
    executable: { path: '/tmp/TEST-host/claude/claude', sha256: hash('c') },
    sdkRevision: '0.3.305',
    environment: { HOME: '/tmp/TEST-home', TMPDIR: '/tmp/TEST-tmp', PATH: '/usr/bin:/bin' },
    model: 'claude-sonnet-4-6',
    accountBinding: 'account-1',
  },
};

const withCodex: HostProfileFacts = {
  ...facts,
  codex: {
    executable: { path: '/tmp/TEST-host/codex/codex', sha256: hash('f') },
    protocolRevision: '0.162.0',
    environment: {
      HOME: '/tmp/TEST-home',
      CODEX_HOME: '/tmp/TEST-home/.codex',
      TMPDIR: '/tmp/TEST-tmp',
      PATH: '/usr/bin:/bin',
    },
    model: 'gpt-5.5',
    accountBinding: 'codex-account-1',
  },
};

const withOpenCode: HostProfileFacts = {
  ...withCodex,
  opencode: {
    executable: { path: '/tmp/TEST-host/opencode/opencode', sha256: hash('9') },
    protocolRevision: '1.19.5',
    environment: {
      HOME: '/tmp/TEST-home',
      TMPDIR: '/tmp/TEST-tmp',
      PATH: '/usr/bin:/bin',
      XDG_CONFIG_HOME: '/tmp/TEST-home/.config',
      XDG_DATA_HOME: '/tmp/TEST-home/.local/share',
      XDG_STATE_HOME: '/tmp/TEST-home/.local/state',
      XDG_CACHE_HOME: '/tmp/TEST-home/.cache',
    },
    providerId: 'opencode',
    model: 'big-pickle',
    accountBinding: 'opencode-account-1',
    memberEndpoint: 'http://127.0.0.1:41001',
    managementEndpoint: 'http://127.0.0.1:41002',
  },
};

describe('buildHostProfile', () => {
  it('exposes native Claude coding tools without automatically approving them', () => {
    for (const input of [facts, withCodex, withOpenCode]) {
      const profile = buildHostProfile(input);
      const parsed = teamHostProfileSchema.parse(profile);
      const claude = parsed.runtime?.providerTemplates?.find((row) => row.provider === 'claude');
      if (claude?.provider !== 'claude') throw new Error('Missing Claude template');
      expect(claude.nativeTools).toEqual([
        'Read',
        'Glob',
        'Grep',
        'Edit',
        'Write',
        'Bash',
        'AskUserQuestion',
      ]);
      expect(claude.autoAllowedTools).toEqual([]);
      expect(claude.nativeOptions).toBeUndefined();
    }
  });

  it('builds V2 native management and member recipes for each original account', () => {
    const embedded = {
      version: '2.1.4' as const,
      directory: '/tmp/TEST-support',
      manifestSha256: hash('a'),
      platform: process.platform as 'darwin' | 'linux' | 'win32',
      arch: process.arch as 'arm64' | 'x64',
      externalDirectory: 'deny' as const,
    };
    const native = {
      ...withOpenCode.opencode!,
      protocolRevision: '2.1.4' as const,
      v2: embedded,
      profileId: 'native-account',
    };
    const managed = {
      ...native,
      profileId: 'managed-account',
      credentialSource: 'app-managed' as const,
      accountBinding: 'managed-account',
      model: 'other-model',
      v2: { ...embedded, providerConfiguration: { name: 'TEST public route' } },
    };
    const profile = buildHostProfile({
      ...withOpenCode,
      opencode: native,
      opencodeAccounts: [native, managed],
    });
    expect(() => teamHostProfileSchema.parse(profile)).not.toThrow();
    const members = profile.runtime.accountTemplates!.map((row) => row.template);
    expect(members.map((row) => row.nativeGeneration)).toEqual(['v2', 'v2']);
    expect(members.map((row) => row.embedded)).toEqual([embedded, managed.v2]);
    const management = profile.management.filter((row) => row.provider === 'opencode');
    expect(management.map((row) => row.nativeModel)).toEqual([
      { providerId: native.providerId, modelId: native.model },
      { providerId: managed.providerId, modelId: managed.model },
    ]);
  });

  it('adds an OpenCode template and management row the Host schemas accept', () => {
    const profile = buildHostProfile(withOpenCode);
    expect(() => teamHostProfileSchema.parse(profile)).not.toThrow();
    expect(
      profile.runtime.providerTemplates.find((row) => row.provider === 'opencode')
    ).toMatchObject({ protocolRevision: '1.19.5' });
    expect(profile.runtime.providerTemplates.map((row) => row.provider)).toEqual([
      'claude',
      'codex',
      'opencode',
    ]);
    const descriptor = buildHostDescriptor(withOpenCode, {
      path: '/tmp/TEST-host/profile.json',
      sha256: hash('d'),
    });
    expect(() => decodeDesktopBackendDescriptor(descriptor)).not.toThrow();
    expect(descriptor.management.map((row) => row.runtimeId)).toEqual([
      'claude',
      'codex',
      'opencode',
    ]);
  });

  it.each(['1.16.0', '1.99.12'])(
    'accepts the existing V1 contract floor and compatible revisions (%s)',
    (version) => {
      const profile = buildHostProfile({
        ...withOpenCode,
        opencode: { ...withOpenCode.opencode!, protocolRevision: version },
      });
      expect(() => teamHostProfileSchema.parse(profile)).not.toThrow();
    }
  );

  it.each(['1.15.9', '1.19.5-rc.1', '1.19.5+build.1', '2.1.4', '3.0.0'])(
    'refuses an unsupported V1 profile or a V2 engine without its captured generation (%s)',
    (version) => {
      const profile = buildHostProfile({
        ...withOpenCode,
        opencode: { ...withOpenCode.opencode!, protocolRevision: version },
      });
      expect(() => teamHostProfileSchema.parse(profile)).toThrow();
    }
  );

  it('adds Codex templates and management rows the Host schemas accept', () => {
    const profile = buildHostProfile(withCodex);
    expect(() => teamHostProfileSchema.parse(profile)).not.toThrow();
    expect(profile.runtime.providerTemplates.map((row) => row.provider)).toEqual([
      'claude',
      'codex',
    ]);
    const descriptor = buildHostDescriptor(withCodex, {
      path: '/tmp/TEST-host/profile.json',
      sha256: hash('d'),
    });
    expect(() => decodeDesktopBackendDescriptor(descriptor)).not.toThrow();
    expect(descriptor.management.map((row) => row.runtimeId)).toEqual(['claude', 'codex']);
  });

  it.each(['codex', 'opencode'] as const)(
    'builds a schema-valid %s-only profile and matching descriptor',
    (provider) => {
      const { claude: _claude, codex: _codex, opencode: _opencode, ...base } = withOpenCode;
      const environment = {
        ...withOpenCode[provider]!.environment,
        HOME: '/tmp/TEST-provider-home',
        TMPDIR: '/tmp/TEST-provider-tmp',
      };
      const singleProvider: HostProfileFacts =
        provider === 'codex'
          ? { ...base, codex: { ...withCodex.codex!, environment } }
          : { ...base, opencode: { ...withOpenCode.opencode!, environment } };
      const profile = buildHostProfile(singleProvider);
      expect(() => teamHostProfileSchema.parse(profile)).not.toThrow();
      expect(profile.runtime.providerTemplates.map((row) => row.provider)).toEqual([provider]);
      expect(profile.management.map((row) => row.provider)).toEqual([provider]);
      const descriptor = buildHostDescriptor(singleProvider, {
        path: '/tmp/TEST-host/profile.json',
        sha256: hash('d'),
      });
      expect(() => decodeDesktopBackendDescriptor(descriptor)).not.toThrow();
      expect(descriptor.management.map((row) => row.runtimeId)).toEqual([provider]);
      expect(descriptor.owners[0]!.profile.env).toMatchObject({
        HOME: '/tmp/TEST-provider-home',
        TMPDIR: '/tmp/TEST-provider-tmp',
      });
    }
  );

  it('rejects an empty provider selection before generating a profile or descriptor', () => {
    const { claude: _claude, ...withoutProviders } = facts;
    expect(() => buildHostProfile(withoutProviders)).toThrow('No supported Host provider');
    expect(() =>
      buildHostDescriptor(withoutProviders, {
        path: '/tmp/TEST-host/profile.json',
        sha256: hash('d'),
      })
    ).toThrow('No supported Host provider');
  });

  it('grants the human principal import authority so stopped legacy teams can move to the Host', () => {
    const descriptor = buildHostDescriptor(facts, {
      path: '/tmp/TEST-host/profile.json',
      sha256: hash('d'),
    });
    expect(decodeDesktopBackendDescriptor(descriptor).creation?.importAuthority).toEqual({
      principalId: 'human',
    });
  });

  it('produces a profile and descriptor the Host schemas accept', () => {
    const profile = buildHostProfile(facts);
    expect(() => teamHostProfileSchema.parse(profile)).not.toThrow();
    const descriptor = buildHostDescriptor(facts, {
      path: '/tmp/TEST-host/profile.json',
      sha256: hash('d'),
    });
    expect(() => decodeDesktopBackendDescriptor(descriptor)).not.toThrow();
  });

  it('links descriptor and profile only through the written profile file hash', () => {
    const file = { path: '/tmp/TEST-host/profile.json', sha256: hash('e') };
    const owner = buildHostDescriptor(facts, file).owners[0]!;
    expect(owner.profile.env.LEGACY_AGENT_HOST_PROFILE_SHA256).toBe(file.sha256);
    expect(buildHostProfile(facts).owner.nodeSha256).toBe(owner.profile.nodeSha256);
  });
});
