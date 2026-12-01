import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import type { CapturedHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import type { CapturedNativeProcessFactory } from '../dist/adapters/providers/capturedNativeProcessFactory.js';
import { ClaudeManagementCoordinator } from '../dist/composition/ClaudeManagementCoordinator.js';
import { CodexManagementCoordinator } from '../dist/composition/CodexManagementCoordinator.js';
import { assertManagementTarget } from '../dist/management/commandRecords.js';
import { managementDigest } from '../dist/management/identity.js';
import { PreparedManagementTargets } from '../dist/management/PreparedManagementTargets.js';
import type { ClaudeManagementProfile, CodexManagementProfile } from '../dist/management/profile.js';

type Selection = ClaudeManagementProfile | CodexManagementProfile;
type Kind = 'codex' | 'claude-custom' | 'claude-default';
const current = () => {};
const hostIdentity = { ownerId: 'TEST-owner', profileId: 'TEST-host' };

function open(selection: Selection, header: CapturedHostFingerprintIdentity) {
  let captures = 0, nativeCreations = 0;
  const targets = new PreparedManagementTargets(() => { captures++; return header; });
  const createProcess: CapturedNativeProcessFactory = () => {
    nativeCreations++;
    throw new Error('No native process is admitted by this target fixture');
  };
  const owner = selection.provider === 'codex'
    ? new CodexManagementCoordinator([selection], current, targets, createProcess)
    : new ClaudeManagementCoordinator([selection], current, targets, createProcess);
  return {
    prepare: (candidate: Selection = selection) => {
      if (candidate.provider === 'codex' && owner instanceof CodexManagementCoordinator)
        return owner.prepareTarget(candidate, current);
      if (candidate.provider === 'claude' && owner instanceof ClaudeManagementCoordinator)
        return owner.prepareTarget(candidate, current);
      throw new Error('Controlled fixture provider mismatch');
    },
    target: () => owner.target(selection.profileId, selection.configRevision),
    close: () => owner.close(),
    counts: () => ({ captures, nativeCreations }),
  };
}

function fixture(kind: Kind) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-management-targets-')));
  const home = join(root, 'home'), workspace = join(root, 'workspace'), custom = join(root, 'account');
  for (const path of [home, workspace, custom, join(home, '.claude')]) mkdirSync(path);
  const accountPath = kind === 'claude-default' ? join(home, '.claude') : custom;
  const common = {
    profileId: 'TEST-profile', configRevision: 'TEST-revision', accountBinding: 'TEST-account',
    cwd: workspace, timeoutMs: 1000,
    executable: { path: realpathSync(process.execPath), sha256: 'a'.repeat(64) },
    environment: { HOME: home, PATH: '/TEST/no-cli', TEST_SECRET: 'TEST-first-secret' },
  };
  const selection: Selection = kind === 'codex'
    ? { ...common, provider: 'codex', protocolRevision: '0.162.0',
        environment: { ...common.environment, CODEX_HOME: accountPath } }
    : { ...common, provider: 'claude', sdkRevision: '0.3.305',
        configNamespace: kind === 'claude-default' ? 'native-default' : 'custom-directory',
        environment: { ...common.environment,
          ...(kind === 'claude-default' ? {} : { CLAUDE_CONFIG_DIR: accountPath }) } };
  const identity = new FileHostFingerprintIdentity(root, hostIdentity, current);
  const header = identity.createInitial(current);
  const owners: ReturnType<typeof open>[] = [];
  return {
    root, selection, accountPath, header,
    open: (profile: Selection = selection, captured = header) => {
      const owner = open(profile, captured);
      owners.push(owner);
      return owner;
    },
    reopenHeader: () => new FileHostFingerprintIdentity(root, hostIdentity, current).readExisting(),
    close: async () => {
      try { await Promise.all(owners.map(owner => owner.close())); }
      finally { rmSync(root, { recursive: true, force: true }); }
    },
  };
}

for (const loss of ['profile', 'account', 'header'] as const) {
  test('preparation sealing preserves completed target originals until actual ' + loss + ' loss', async (t) => {
    const f = fixture('codex');
    t.after(() => f.close());
    const selected = structuredClone(f.selection);
    let captures = 0;
    const targets = new PreparedManagementTargets(() => { captures++; return f.header; });
    const coordinates = () => {
      const stat = statSync(f.accountPath);
      const account = { path: f.accountPath, dev: stat.dev, ino: stat.ino };
      return { resourceId: managementDigest({ provider: 'codex', root: account }), directories: { account } };
    };
    const prepared = await targets.prepare(selected, coordinates, current, current);
    const headerPath = join(f.root, '.host-fingerprint-identity.json');
    const headerBytes = readFileSync(headerPath);
    targets.sealPreparations();
    await targets.settlePreparations();
    prepared.assertCurrent();
    assert.equal(targets.current(selected), prepared);
    assert.equal(targets.forSelection(selected.profileId, selected.configRevision), prepared);
    await assert.rejects(targets.prepare(selected, coordinates, current, current), { code: 'held' });
    assert.equal(captures, 1);
    assert.deepEqual(readFileSync(headerPath), headerBytes);

    const originalPath = join(f.root, 'TEST-original-' + loss);
    const originalSecret = selected.environment.TEST_SECRET!;
    if (loss === 'profile') selected.environment.TEST_SECRET = 'TEST-changed-original';
    else if (loss === 'account') {
      renameSync(f.accountPath, originalPath);
      mkdirSync(f.accountPath);
    } else renameSync(headerPath, originalPath);
    try { assert.throws(() => prepared.assertCurrent()); }
    finally {
      if (loss === 'profile') selected.environment.TEST_SECRET = originalSecret;
      else if (loss === 'account') {
        rmSync(f.accountPath, { recursive: true });
        renameSync(originalPath, f.accountPath);
      } else renameSync(originalPath, headerPath);
    }
    assert.throws(() => prepared.assertCurrent(), { code: 'held' });
    assert.throws(() => targets.current(selected), { code: 'held' });
    assert.throws(() => targets.forSelection(selected.profileId, selected.configRevision), { code: 'held' });
    assert.deepEqual(readFileSync(headerPath), headerBytes);
  });
}

for (const kind of ['codex', 'claude-custom', 'claude-default'] as const) {
  test(kind + ' prepares one private target and reproduces cold selection without changing the account fence', async (t) => {
    const f = fixture(kind);
    t.after(() => f.close());
    const first = f.open();
    assert.throws(() => first.target(), { code: 'held' });
    assert.deepEqual(first.counts(), { captures: 0, nativeCreations: 0 });
    const prepared = await first.prepare();
    const stat = statSync(f.accountPath);
    const account = { path: f.accountPath, dev: stat.dev, ino: stat.ino };
    const expectedResource = kind === 'codex'
      ? managementDigest({ provider: 'codex', root: account })
      : managementDigest({ provider: 'claude', config: account });
    assert.equal(prepared.target.resourceId, expectedResource);
    assert.deepEqual(prepared.target.selectionFingerprintKdf, f.header.value.fingerprintKdf);
    for (let count = 0; count < 3; count++) assert.equal(first.target(), prepared.target);
    assert.deepEqual(first.counts(), { captures: 1, nativeCreations: 0 });

    const reopened = f.reopenHeader();
    assert.ok(reopened);
    const cold = f.open(f.selection, reopened);
    const coldTarget = await cold.prepare();
    assert.deepEqual(coldTarget.target, prepared.target);

    const changed: Selection = { ...f.selection,
      environment: { ...f.selection.environment, TEST_SECRET: 'TEST-other-secret' } };
    const replacement = f.open(changed, reopened);
    const replacementTarget = await replacement.prepare();
    assert.notEqual(replacementTarget.target.selectionDigest, prepared.target.selectionDigest);
    assert.equal(replacementTarget.target.resourceId, prepared.target.resourceId);
    assert.throws(() => assertManagementTarget(prepared.target, replacementTarget.target),
      { code: 'conflict' });
    await assert.rejects(first.prepare(changed), { code: 'conflict' });
    assert.equal(first.target(), prepared.target);
    assert.equal(JSON.stringify(prepared.target).includes('TEST-first-secret'), false);
    for (const owner of [first, cold, replacement])
      assert.equal(owner.counts().nativeCreations, 0);
  });

  test(kind + ' observes physical account replacement and retains the original refusal after restoration', async (t) => {
    const f = fixture(kind);
    t.after(() => f.close());
    const owner = f.open();
    const prepared = await owner.prepare();
    const originalPath = join(f.root, 'TEST-original-account');
    renameSync(f.accountPath, originalPath);
    mkdirSync(f.accountPath);
    assert.throws(() => owner.target(), { code: 'held' });
    rmSync(f.accountPath, { recursive: true });
    renameSync(originalPath, f.accountPath);
    assert.throws(() => prepared.assertCurrent(), { code: 'held' });
    assert.throws(() => owner.target(), { code: 'held' });
    await assert.rejects(owner.prepare(), { code: 'held' });
    assert.deepEqual(owner.counts(), { captures: 1, nativeCreations: 0 });
  });
}
