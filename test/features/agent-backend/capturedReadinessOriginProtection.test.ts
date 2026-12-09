// @vitest-environment node
import { mkdirSync, promises as fs, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import { captureOpenCodeReadinessOrigin } from '../../../packages/legacy-agent-host/dist/adapters/providers/OpenCodeReadinessOrigin.js';
import { PreparedOpenCodeReadinessOrigin, readinessOriginSources } from '../../../packages/legacy-agent-host/dist/adapters/providers/PreparedOpenCodeReadinessOrigin.js';
import { observeReadinessCrypto, readinessOriginFixture } from '../../../packages/legacy-agent-host/tests/fixtures/readiness-origin.ts';
import { captureLocalModelReadinessOrigin, captureReadinessSource, captureRequestReadinessBudget } from '../../../src/features/agent-backend/main/infrastructure/CapturedLocalModelReadiness';

const cleanup: (() => void)[] = [];
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close(); });

function fixture() {
  const f = readinessOriginFixture(); cleanup.push(f.close);
  const crypto = observeReadinessCrypto(); cleanup.push(crypto.restore);
  const capture = (workspaces = [f.cwd], current = () => {}) => captureLocalModelReadinessOrigin({
    kind: 'team', owner: { ownerId: 'TEST-owner', revision: 'TEST-revision', protocolVersion: 1,
      profileId: 'TEST-profile', buildId: 'TEST-build', nodeSha256: 'a'.repeat(64),
      hostEntrySha256: 'b'.repeat(64), storageRoot: f.root },
    contextId: 'TEST-context', commandId: 'TEST-command', selection: { workspaces }, workspaces,
    targets: workspaces.map(workspace => ({ workspace, providerId: f.providerId })),
    home: f.home, environment: f.profile.environment, budget: captureRequestReadinessBudget(15000), current,
    readApprovals: async () => { throw Error('TEST loopback provider must not consult approvals'); },
  });
  return { ...f, crypto, capture };
}

it('Main issues a raw-byte proof that the actual Host verifies, preserving BOM bytes outside policy text', async () => {
  const f = fixture();
  const captured = await captureReadinessSource(f.path, f.cwd, 1024 * 1024, () => {});
  expect(captured.raw).toBe(f.bytes.toString('utf8').slice(1));
  expect(captured.source).toMatchObject({ present: true, fingerprintKdf: { version: 1 } });
  expect(Buffer.from(f.crypto.materials[0]!.bytes as string, 'base64')).toEqual(f.bytes);
  await captured.assertCurrent(); await captured.assertCurrent();
  expect(f.crypto.materials).toHaveLength(1);
  const origin = structuredClone(f.origin);
  origin.workspaces[0]!.project.sources[0] = captured.source;
  const proof = await PreparedOpenCodeReadinessOrigin.prepare(origin, f.profile, f.providerId, () => true, () => {});
  expect(f.crypto.materials).toHaveLength(2);
  expect(captureOpenCodeReadinessOrigin(origin, f.profile, f.providerId, () => true, proof).isCurrent()).toBe(true);
  expect(f.crypto.materials[0]).toEqual(f.crypto.materials[1]);
  expect(f.crypto.materials).toHaveLength(2);
});

for (const boundary of ['opening', 'closing'] as const)
  it(`readiness sticky loss Main ${boundary} reentry remains held after owner restoration`, async () => {
    const f = fixture();
    let ownerCurrent = true, calls = 0, trigger = 0;
    let captured: Awaited<ReturnType<typeof captureReadinessSource>> | undefined;
    let nested: Promise<void> | undefined;
    const current = () => {
      if (!ownerCurrent) throw Error('TEST original owner revoked');
      if (++calls !== trigger) return;
      trigger = 0;
      ownerCurrent = false;
      try {
        nested = expect(captured!.assertCurrent()).rejects.toThrow('TEST original owner revoked');
      } finally { ownerCurrent = true; }
    };
    captured = await captureReadinessSource(f.path, f.cwd, 1024 * 1024, current);
    const derivations = f.crypto.materials.length;
    calls = 0;
    await captured.assertCurrent();
    const closingCall = calls;
    expect(closingCall).toBeGreaterThan(1);
    // Observe the real path once so the closing hook does not depend on directory depth.
    calls = 0; trigger = boundary === 'opening' ? 1 : closingCall;
    await expect(captured.assertCurrent()).rejects.toMatchObject({ code: 'hold' });
    expect(nested).toBeDefined();
    await nested;
    const observedCalls = calls;
    await expect(captured.assertCurrent()).rejects.toMatchObject({ code: 'hold' });
    expect(calls).toBe(observedCalls);
    expect(f.crypto.materials).toHaveLength(derivations);
    expect(readFileSync(f.path)).toEqual(f.bytes);
  });

it('duplicate Main global selections and closing reads reuse one descriptor per present path', async () => {
  const f = fixture(), second = join(f.root, 'second'); mkdirSync(second, { mode: 0o700 });
  const global = join(f.home, '.config', 'opencode', 'opencode.json');
  renameSync(f.path, global);
  const origin = await f.capture([f.cwd, second]);
  const references = origin.workspaces.map(row => {
    if ('notConsulted' in row.global) throw Error('TEST expected shared global source');
    return row.global.sources.find(source => source.present)!;
  });
  expect(references[0]).toEqual(references[1]);
  expect(references[0]).toMatchObject({ path: global, fingerprintKdf: { version: 1 } });
  expect(f.crypto.materials).toHaveLength(1);
  expect(readinessOriginSources(origin).filter(source => source.present)).toHaveLength(1);
  expect(JSON.stringify(origin)).not.toContain('TEST-inline-readiness-key');
});

for (const change of ['bytes', 'identity', 'owner'] as const)
  it(`Main refuses ${change} drift across the actual KDF before returning a source`, async () => {
    const f = fixture(); let current = true;
    const entered = f.crypto.holdNext();
    const pending = captureReadinessSource(f.path, f.cwd, 1024 * 1024,
      () => { if (!current) throw Error('TEST original owner changed'); });
    const refused = expect(pending).rejects.toThrow();
    const resume = await entered;
    if (change === 'bytes') writeFileSync(f.path, Buffer.from(f.bytes.toString().replace('TEST-inline', 'TEST-changed')));
    else if (change === 'identity') {
      writeFileSync(f.path + '.TEST-replacement', f.bytes); renameSync(f.path + '.TEST-replacement', f.path);
    } else current = false;
    resume(); await refused;
    expect(f.crypto.materials).toHaveLength(1);
  });

it('closes the original Main source handle when authority retires during open', async () => {
  const f = fixture();
  const originalOpen = fs.open.bind(fs);
  const handles: Awaited<ReturnType<typeof fs.open>>[] = [];
  const refusal = new Error('TEST original owner changed');
  let current = true;
  const spy = vi.spyOn(fs, 'open').mockImplementationOnce(async (path, flags, mode) => {
    const handle = await originalOpen(path, flags, mode);
    handles.push(handle);
    current = false;
    return handle;
  });
  try {
    await expect(
      captureReadinessSource(f.path, f.cwd, 1024 * 1024, () => {
        if (!current) throw refusal;
      })
    ).rejects.toBe(refusal);
    expect(handles).toHaveLength(1);
    expect(handles[0]?.fd).toBe(-1);
    expect(f.crypto.materials).toHaveLength(0);
  } finally {
    spy.mockRestore();
    for (const handle of handles) {
      if (handle.fd !== -1) await handle.close();
    }
  }
});
