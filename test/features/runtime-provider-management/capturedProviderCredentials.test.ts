// @vitest-environment node
import { createHash } from 'node:crypto';

import { beforeEach, expect, it, vi } from 'vitest';

import { CapturedProviderCredentials } from '../../../src/features/runtime-provider-management/main/adapters/output/CapturedProviderCredentials';

import type { CapturedProviderManagement } from '../../../src/features/agent-backend/main';
import type { JsonValue } from '@agent-teams/legacy-agent-host/contracts';

vi.mock('node:crypto', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:crypto')>();
  return { ...original, createHash: vi.fn(original.createHash) };
});

beforeEach(() => { vi.mocked(createHash).mockClear(); });

function pendingOwner(targetId = 'a'.repeat(64)) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const calls: { operation: string; payload: Record<string, JsonValue> }[] = [];
  const binding = { profileId: 'TEST-captured', configRevision: 'TEST-original' };
  const target: CapturedProviderManagement = {
    ...binding, targetId, isCurrent: () => true,
    async request(operation, payload): Promise<JsonValue> {
      calls.push({ operation, payload: structuredClone(payload) });
      if (operation === 'credential.pending') {
        await gate;
        return { ok: true, value: { generation: 'v1', receipt: null } };
      }
      if (operation === 'credential') return { ok: true, value: {
        ...binding, commandId: payload.commandId!, providerId: payload.providerId!,
        kind: payload.kind!, phase: 'completed',
      } };
      throw new Error('TEST-unexpected-request');
    },
  };
  return { target, release, calls };
}

const privateInput = () => ({
  providerId: 'TEST-provider', kind: 'credential.set' as const,
  key: 'TEST-private-key', metadata: { account: 'TEST-account' },
});

it('joins the same captured in-flight input without deriving a fast credential digest', async () => {
  const owner = pendingOwner();
  const credentials = new CapturedProviderCredentials();
  const first = credentials.execute(owner.target, privateInput(), { authMethodIndex: 0 });
  const joined = credentials.execute({ ...owner.target }, privateInput(), { authMethodIndex: 0 });
  expect(joined).toBe(first);
  expect(owner.calls.map(call => call.operation)).toEqual(['credential.pending']);
  owner.release();
  await first;
  expect(owner.calls.map(call => call.operation)).toEqual(['credential.pending', 'credential']);
  expect(createHash).not.toHaveBeenCalled();
});

it('rejects a different secret, metadata or auth selection on the same pending owner', async () => {
  const owner = pendingOwner();
  const credentials = new CapturedProviderCredentials();
  const first = credentials.execute(owner.target, privateInput(), { authMethodIndex: 0 });
  await expect(credentials.execute(owner.target, { ...privateInput(), key: 'TEST-other-key' },
    { authMethodIndex: 0 })).rejects.toThrow('conflicts');
  await expect(credentials.execute(owner.target, { ...privateInput(), metadata: { account: 'TEST-other' } },
    { authMethodIndex: 0 })).rejects.toThrow('conflicts');
  await expect(credentials.execute(owner.target, privateInput(),
    { authMethodIndex: 1 })).rejects.toThrow('conflicts');
  expect(owner.calls).toHaveLength(1);
  owner.release();
  await first;
});

it('keeps different captured owners and providers independent', async () => {
  const firstOwner = pendingOwner(), otherOwner = pendingOwner('b'.repeat(64));
  const credentials = new CapturedProviderCredentials();
  const first = credentials.execute(firstOwner.target, privateInput());
  const other = credentials.execute(otherOwner.target, privateInput());
  const provider = credentials.execute(firstOwner.target,
    { ...privateInput(), providerId: 'TEST-other-provider' });
  expect(other).not.toBe(first);
  expect(provider).not.toBe(first);
  firstOwner.release(); otherOwner.release();
  await Promise.all([first, other, provider]);
  const effects = [...firstOwner.calls, ...otherOwner.calls].filter(call => call.operation === 'credential');
  expect(effects).toHaveLength(3);
  expect(new Set(effects.map(call => call.payload.commandId)).size).toBe(3);
});

it('retains the original captured values when a caller mutates its input during the pending read', async () => {
  const owner = pendingOwner();
  const credentials = new CapturedProviderCredentials();
  const input = privateInput(), selection = { authMethodIndex: 0 };
  const first = credentials.execute(owner.target, input, selection);
  input.key = 'TEST-mutated-key'; input.metadata.account = 'TEST-mutated-account';
  selection.authMethodIndex = 1;
  expect(credentials.execute(owner.target, privateInput(), { authMethodIndex: 0 })).toBe(first);
  await expect(credentials.execute(owner.target, input, selection)).rejects.toThrow('conflicts');
  owner.release();
  await first;
  expect(owner.calls[1].payload).toMatchObject(privateInput());
});

it('releases the in-flight original after settlement so a later intent gets a fresh command', async () => {
  const owner = pendingOwner();
  const credentials = new CapturedProviderCredentials();
  owner.release();
  await credentials.execute(owner.target, privateInput());
  await credentials.execute(owner.target, { ...privateInput(), key: 'TEST-later-key' });
  const effects = owner.calls.filter(call => call.operation === 'credential');
  expect(effects).toHaveLength(2);
  expect(effects[1].payload.commandId).not.toBe(effects[0].payload.commandId);
  expect(owner.calls.map(call => call.operation)).toEqual([
    'credential.pending', 'credential', 'credential.pending', 'credential',
  ]);
});

it('reconciles a lost key ACK on the original owner; cold pending compares the same intent while completed intents allow a fresh UUID', async () => {
  const calls: string[] = [];
  const ids: string[] = [];
  let current = true, effects = 0, phase: 'completed' | 'held' = 'completed';
  let saved: Record<string, JsonValue> | undefined;
  const binding = { profileId: 'TEST-captured', configRevision: 'TEST-original' };
  const snapshot = () => ({ ...binding, commandId: saved!.commandId!, kind: saved!.kind!,
    providerId: saved!.providerId!, phase });
  const target: CapturedProviderManagement = {
    ...binding, targetId: 'a'.repeat(64), isCurrent: () => current,
    async request(operation, payload): Promise<JsonValue> {
      calls.push(operation);
      if (operation === 'credential.pending') return { ok: true,
        value: { generation: 'v2', receipt: saved && phase === 'held' ? snapshot() : null } };
      if (operation === 'credential') {
        if (!current) throw new Error('TEST-current-owner-revoked');
        saved = structuredClone(payload);
        ids.push(String(payload.commandId));
        effects++;
        if (effects === 1) { current = false; throw new Error('TEST-ACK-lost-after-effect'); }
        return { ok: true, value: snapshot() };
      }
      if (operation === 'credential.resume') {
        if (JSON.stringify(payload) !== JSON.stringify(saved)) return { ok: false, code: 'conflict' };
        return { ok: true, value: snapshot() };
      }
      throw new Error('TEST-unexpected');
    },
  };
  const input = { providerId: 'TEST-provider', kind: 'credential.set' as const, key: 'TEST-private' };
  await new CapturedProviderCredentials().execute(target, input);
  expect(calls).toEqual(['credential.pending', 'credential', 'credential.resume']);
  expect(effects).toBe(1);
  current = true;
  await new CapturedProviderCredentials().execute(target, input);
  expect(effects).toBe(2);
  expect(ids[1]).not.toBe(ids[0]);
  phase = 'held';
  await expect(new CapturedProviderCredentials().execute(target, input)).rejects.toThrow('unconfirmed');
  await expect(new CapturedProviderCredentials().execute(target, { ...input, key: 'TEST-changed' })).rejects.toThrow();
  expect(effects).toBe(2);
  expect(calls.slice(-4)).toEqual(['credential.pending', 'credential.resume', 'credential.pending', 'credential.resume']);
});

it('sends an explicit V2 credential forget to the Host while still refusing unsupported V2 selections', async () => {
  const calls: string[] = [];
  const binding = { profileId: 'TEST-captured', configRevision: 'TEST-original' };
  const target: CapturedProviderManagement = {
    ...binding, targetId: 'c'.repeat(64), isCurrent: () => true,
    async request(operation, payload): Promise<JsonValue> {
      calls.push(operation);
      if (operation === 'credential.pending')
        return { ok: true, value: { generation: 'v2', receipt: null } };
      if (operation === 'credential')
        return { ok: true, value: { ...binding, commandId: payload.commandId!,
          providerId: payload.providerId!, kind: payload.kind!, phase: 'completed' } };
      throw new Error('TEST-unexpected-request');
    },
  };
  const credentials = new CapturedProviderCredentials();
  await credentials.execute(target, { providerId: 'TEST-provider', kind: 'credential.forget' });
  expect(calls).toEqual(['credential.pending', 'credential']);
  await expect(credentials.execute(target,
    { providerId: 'TEST-provider', kind: 'credential.forget' }, { authOptionId: 'oauth:1' }))
    .rejects.toThrow('unavailable');
  expect(calls).toEqual(['credential.pending', 'credential', 'credential.pending']);
});

it('sends an explicit forget as its own command while an unfinished Connect receipt stays pending', async () => {
  const calls: { operation: string; payload: Record<string, JsonValue> }[] = [];
  const binding = { profileId: 'TEST-captured', configRevision: 'TEST-original' };
  const target: CapturedProviderManagement = {
    ...binding, targetId: 'd'.repeat(64), isCurrent: () => true,
    async request(operation, payload): Promise<JsonValue> {
      calls.push({ operation, payload: structuredClone(payload) });
      if (operation === 'credential.pending')
        return { ok: true, value: { generation: 'v2', receipt: { ...binding,
          commandId: 'TEST-pending-set', providerId: 'TEST-provider',
          kind: 'credential.set', phase: 'held' } } };
      if (operation === 'credential')
        return { ok: true, value: { ...binding, commandId: payload.commandId!,
          providerId: payload.providerId!, kind: payload.kind!, phase: 'completed' } };
      throw new Error('TEST-unexpected-request');
    },
  };
  await new CapturedProviderCredentials().execute(target, {
    providerId: 'TEST-provider', kind: 'credential.forget',
  });
  expect(calls.map(call => call.operation)).toEqual(['credential.pending', 'credential']);
  expect(calls[1].payload).toMatchObject({ kind: 'credential.forget', providerId: 'TEST-provider' });
  expect(calls[1].payload.commandId).not.toBe('TEST-pending-set');
});
