// @vitest-environment node
import { expect, it } from 'vitest';

import {
  captureWindowsSourceAssociation,
  matchesWindowsSourceSelection,
} from '../../../src/features/agent-backend/main/infrastructure/capturedWindowsSourceAssociation';

import type {
  OpenCodeMemberProfile,
  RetainedRuntimeSourceSelection,
  RuntimeSourceProcessContext,
} from '@agent-teams/legacy-agent-host/owned-process';

it('admits an exact account-template original without converting its index to a legacy provider slot', () => {
  const template: OpenCodeMemberProfile = {
    provider: 'opencode',
    protocolRevision: '1.19.4',
    teamId: 'TEST-template',
    memberId: 'TEST-template',
    principalId: 'TEST-template',
    sessionId: 'TEST-template',
    generation: 0,
    configRevision: 'TEST-template',
    accountBinding: 'TEST-managed',
    model: 'TEST-model',
    cwd: process.platform === 'win32' ? 'C:\\TEST\\project' : '/TEST/project',
    executable: { path: process.platform === 'win32' ? 'C:\\TEST\\opencode' : '/TEST/opencode', sha256: 'a'.repeat(64) },
    environment: {
      HOME: process.platform === 'win32' ? 'C:\\TEST\\home' : '/TEST/home',
      XDG_CONFIG_HOME: process.platform === 'win32' ? 'C:\\TEST\\config' : '/TEST/config',
      XDG_DATA_HOME: process.platform === 'win32' ? 'C:\\TEST\\data' : '/TEST/data',
      XDG_CACHE_HOME: process.platform === 'win32' ? 'C:\\TEST\\cache' : '/TEST/cache',
    },
    endpoint: 'http://127.0.0.1:12345',
    nativeOptions: { providerId: 'TEST', agent: 'build' },
    limits: {
      queuedInputs: 8,
      inputBytes: 4096,
      outputBytes: 8192,
      outputEvents: 128,
      pendingInteractions: 8,
      timeoutMs: 1000,
    },
  };
  const seed = {
    provider: 'opencode' as const,
    profileId: 'TEST-managed',
    configRevision: 'TEST-seed',
    accountBinding: template.accountBinding,
    cwd: template.cwd,
    executable: template.executable,
    environment: template.environment,
    endpoint: 'http://127.0.0.1:12346',
    timeoutMs: 1000,
  };
  const grant = {
    targetId: 'b'.repeat(64),
    ownerId: 'TEST-owner',
    ownerRevision: 'TEST-revision',
    runtimeId: 'opencode' as const,
    contextId: 'TEST-context',
    projectPath: template.cwd,
    profileId: seed.profileId,
    configRevision: seed.configRevision,
    teamScopes: [],
  };
  const selected: RetainedRuntimeSourceSelection = {
    seed,
    record: {
      grant,
      revision: 'c'.repeat(64),
      previousRevision: 'd'.repeat(64),
      commandId: 'TEST-publication',
      candidate: { sourceKind: 'captured', executable: seed.executable },
    },
  };
  const context: RuntimeSourceProcessContext = {
    owner: { ownerId: 'TEST-owner', revision: 'TEST-revision', storageRoot: '/TEST/storage' },
    teams: [],
    creation: { contextIds: ['TEST-context'] },
    management: [seed],
    runtime: {
      members: [],
      providerTemplates: [{ ...template, accountBinding: 'TEST-native' }],
      accountTemplates: [{ profileId: seed.profileId, template }],
    },
  };
  const association = captureWindowsSourceAssociation('account-template', template, 0)!;
  if (association.kind !== 'account-template') throw new Error('TEST expected account template');
  const original = { ...template, association };
  const selection = {
    kind: 'runtime-source' as const,
    role: 'account-template' as const,
    index: 0,
    sourceId: grant.targetId,
    revision: selected.record.revision,
    memberId: 'lead',
    projectPath: template.cwd,
    scope: { teamId: 'TEST-created', projectId: 'TEST-context', workspaceId: 'TEST-context' },
  };
  expect(matchesWindowsSourceSelection(context, selected, original, selection)).toBe(true);
  expect(
    matchesWindowsSourceSelection(context, selected, original, { ...selection, role: 'template' })
  ).toBe(false);
  expect(
    matchesWindowsSourceSelection(context, selected, original, { ...selection, index: 1 })
  ).toBe(false);
  const wrong = structuredClone(context);
  wrong.runtime!.accountTemplates![0]!.profileId = 'TEST-other';
  expect(matchesWindowsSourceSelection(wrong, selected, original, selection)).toBe(false);
  const replaced = {
    ...original,
    association: { ...association, raw: { ...template, accountBinding: 'TEST-native' } },
  };
  expect(matchesWindowsSourceSelection(context, selected, replaced, selection)).toBe(false);
});
