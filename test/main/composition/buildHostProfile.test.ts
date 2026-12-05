import { decodeDesktopBackendDescriptor } from '@agent-teams/legacy-agent-host/owned-process/captured-profile';
import { describe, expect, it } from 'vitest';

import { teamHostProfileSchema } from '../../../packages/legacy-agent-host/dist/composition/teamHostProfile.js';
import { buildHostDescriptor, buildHostProfile } from '../../../src/main/composition/buildHostProfile';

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
    environment: { HOME: '/tmp/TEST-home', CODEX_HOME: '/tmp/TEST-home/.codex', TMPDIR: '/tmp/TEST-tmp', PATH: '/usr/bin:/bin' },
    model: 'gpt-5.5',
    accountBinding: 'codex-account-1',
  },
};

describe('buildHostProfile', () => {
  it('adds Codex templates and management rows the Host schemas accept', () => {
    const profile = buildHostProfile(withCodex);
    expect(() => teamHostProfileSchema.parse(profile)).not.toThrow();
    expect(profile.runtime.providerTemplates.map((row) => row.provider)).toEqual(['claude', 'codex']);
    const descriptor = buildHostDescriptor(withCodex, { path: '/tmp/TEST-host/profile.json', sha256: hash('d') });
    expect(() => decodeDesktopBackendDescriptor(descriptor)).not.toThrow();
    expect(descriptor.management.map((row) => row.runtimeId)).toEqual(['claude', 'codex']);
  });

  it('produces a profile and descriptor the Host schemas accept', () => {
    const profile = buildHostProfile(facts);
    expect(() => teamHostProfileSchema.parse(profile)).not.toThrow();
    const descriptor = buildHostDescriptor(facts, { path: '/tmp/TEST-host/profile.json', sha256: hash('d') });
    expect(() => decodeDesktopBackendDescriptor(descriptor)).not.toThrow();
  });

  it('links descriptor and profile only through the written profile file hash', () => {
    const file = { path: '/tmp/TEST-host/profile.json', sha256: hash('e') };
    const owner = buildHostDescriptor(facts, file).owners[0]!;
    expect(owner.profile.env.LEGACY_AGENT_HOST_PROFILE_SHA256).toBe(file.sha256);
    expect(buildHostProfile(facts).owner.nodeSha256).toBe(owner.profile.nodeSha256);
  });
});
