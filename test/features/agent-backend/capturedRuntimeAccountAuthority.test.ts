// @vitest-environment node
import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { runtimeSourceFamilyAddress } from '../../../packages/legacy-agent-host/src/composition/runtimeSourceContracts';
import {
  captureRuntimeSourceFamily,
  captureRuntimeSourceGrantAuthority,
} from '../../../packages/legacy-agent-host/src/composition/runtimeSourceGrantAuthority';
import { teamHostProfileSchema } from '../../../packages/legacy-agent-host/src/composition/teamHostProfile';
import { decodeDesktopBackendDescriptor } from '../../../packages/legacy-agent-host/src/owned-process/readCapturedProfile';
import { capturedLegacyRuntimeSourceGrant, capturedRuntimeSourceGrant } from '../../../src/features/agent-backend/main/infrastructure/capturedRuntimeSourceGrant';
import { buildHostDescriptor, buildHostProfile } from '../../../src/main/composition/buildHostProfile';

import type { RetainedDesktopBackendDescriptor } from '../../../src/features/agent-backend/main/infrastructure/loadDesktopBackendDescriptor';
import type { HostProfileFacts } from '../../../src/main/composition/buildHostProfile';

vi.mock('@agent-teams/legacy-agent-host/runtime-sources', () =>
  import('../../../packages/legacy-agent-host/src/composition/runtimeSourceContracts'));

// This test isolates the coordinate calculation; physical original custody has separate coverage.
vi.mock('../../../src/features/agent-backend/main/infrastructure/loadDesktopBackendDescriptor', () => ({
  assertRetainedDesktopBackendDescriptor() {},
  readRetainedDesktopOwnerOriginal(issuer: { original: unknown }) {
    return issuer.original;
  },
}));

function fixture(label?: string) {
  const root = process.platform === 'win32' ? 'C:\\TEST-source' : '/tmp/TEST-source';
  const native: NonNullable<HostProfileFacts['opencode']> = {
    executable: { path: join(root, 'opencode'), sha256: 'c'.repeat(64) },
    protocolRevision: '1.19.4',
    environment: {
      HOME: root, XDG_DATA_HOME: join(root, 'native'),
      XDG_CONFIG_HOME: join(root, 'native-config'), XDG_CACHE_HOME: join(root, 'native-cache'),
    },
    providerId: 'kimi', model: 'TEST-model', accountBinding: 'TEST-native',
    memberEndpoint: 'http://127.0.0.1:12001',
    managementEndpoint: 'http://127.0.0.1:12002',
  };
  const facts: HostProfileFacts = {
    ownerId: 'TEST-owner', ownerRevision: 'TEST-revision', profileId: 'TEST-profile',
    storageRoot: join(root, 'store'), buildId: 'TEST-build', principalId: 'TEST-human',
    cwd: root, contextIds: ['local'],
    node: { path: join(root, 'node'), sha256: 'a'.repeat(64), version: 'v24.21.0' },
    hostEntry: { path: join(root, 'cli.js'), sha256: 'b'.repeat(64) },
    opencode: native,
    opencodeAccounts: [native, {
      ...native, profileId: 'TEST-managed-profile', accountBinding: 'TEST-managed',
      credentialSource: 'app-managed', label,
      environment: {
        ...native.environment, XDG_DATA_HOME: join(root, 'managed'),
        XDG_CONFIG_HOME: join(root, 'managed-config'), XDG_CACHE_HOME: join(root, 'managed-cache'),
      },
      memberEndpoint: 'http://127.0.0.1:12003',
      managementEndpoint: 'http://127.0.0.1:12004',
    }],
  };
  const profile = teamHostProfileSchema.parse(buildHostProfile(facts));
  const descriptor = decodeDesktopBackendDescriptor(buildHostDescriptor(facts, {
    path: join(root, 'profile.json'), sha256: 'd'.repeat(64),
  }));
  const issuer = {
    descriptor,
    original: {
      rawOwner: profile.owner,
      profile: { assertCurrent() {} }, descriptor: { assertCurrent() {} },
    },
  } as unknown as RetainedDesktopBackendDescriptor;
  const grants = descriptor.management!.map((row) =>
    capturedRuntimeSourceGrant(descriptor, row, issuer));
  const view = () => ({ kind: 'desktop' as const, descriptor, owner: descriptor.owners[0]! });
  return { profile, descriptor, grants, view };
}

describe('structural OpenCode account source authority', () => {
  it('keeps unlabeled account namespaces distinct on Main and Host', () => {
    const f = fixture();
    expect(f.descriptor.management![1]!.accountScoped).toBe(true);
    expect(f.descriptor.management![1]!.accountLabel).toBeUndefined();
    expect(f.grants[0]!.targetId).not.toBe(f.grants[1]!.targetId);
    for (const grant of f.grants)
      expect(captureRuntimeSourceGrantAuthority(f.profile, grant, f.view).sourceId).toBe(grant.targetId);
    const family = captureRuntimeSourceFamily(f.profile, f.grants[1]!, f.view);
    expect(family.includes(f.grants[1]!)).toBe(true);
    expect(family.includes(f.grants[0]!)).toBe(false);
  });

  it('ignores empty, changed and removed display labels for source identity', () => {
    const ids = [undefined, '', 'Saved in Agent Teams', 'Renamed account'].map((label) =>
      fixture(label).grants.map((grant) => grant.targetId));
    for (const pair of ids) expect(pair).toEqual(ids[0]);
  });

  it('preserves the exact historical native family coordinate', () => {
    const f = fixture('Managed');
    const legacy = runtimeSourceFamilyAddress({
      version: 1, kind: 'desktop',
      owner: {
        ownerId: f.profile.owner.ownerId, profileId: f.profile.owner.profileId,
        storageRoot: f.profile.owner.storageRoot,
      },
      slot: { runtimeId: 'opencode', contextId: 'local', projectPath: null },
    });
    expect(f.descriptor.management![0]!.accountScoped).toBeUndefined();
    expect(f.grants[0]!.targetId).toBe(legacy.sourceId);
  });

  it('rejects a second unscoped account and invalid scope markers', () => {
    const f = fixture('Managed');
    const unscoped = {
      ...structuredClone(f.descriptor),
      management: f.descriptor.management!.map((row) => ({ ...row })),
    };
    delete unscoped.management![1]!.accountScoped;
    expect(() => decodeDesktopBackendDescriptor(unscoped)).toThrow();
    const invalid = {
      ...f.descriptor,
      management: f.descriptor.management!.map((row) => ({ ...row, accountScoped: false })),
    };
    expect(() => decodeDesktopBackendDescriptor(invalid)).toThrow();
  });

  it('retains the exact historical unmarked native hash when presentation metadata is added', () => {
    const f = fixture('Managed');
    const original = f.descriptor.management![0]!;
    const owner = f.descriptor.owners[0]!;
    const historicalId = createHash('sha256')
      .update(JSON.stringify({ selected: original, owner })).digest('hex');
    const historicalGrant = capturedLegacyRuntimeSourceGrant(f.descriptor, original);
    expect(historicalGrant.targetId).toBe(historicalId);
    const displayed = {
      ...f.descriptor,
      management: f.descriptor.management!.map((row) => ({
        ...row, accountLabel: 'Renamed account', hasSavedConnections: true,
      })),
    };
    expect(capturedLegacyRuntimeSourceGrant(displayed, displayed.management[0]!).targetId)
      .toBe(historicalId);
    const family = captureRuntimeSourceFamily(f.profile, f.grants[0]!, () => ({
      kind: 'desktop', descriptor: displayed, owner,
    }));
    expect(family.includes(historicalGrant)).toBe(true);
    expect(family.includes(capturedLegacyRuntimeSourceGrant(displayed, displayed.management[1]!)))
      .toBe(false);
    expect(() => family.includes({ ...historicalGrant, targetId: 'f'.repeat(64) })).toThrow();
  });
});
