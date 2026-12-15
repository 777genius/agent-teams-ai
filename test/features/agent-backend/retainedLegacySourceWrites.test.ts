// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { captureRetainedLegacySourceConfiguration } from '../../../src/features/agent-backend/main/infrastructure/RetainedLegacySourceConfiguration';
import { withOriginalRuntimeScope } from '../../../src/main/services/runtime/OriginalRuntimeScope';
import { atomicWriteAsync } from '../../../src/main/utils/atomicWrite';

import type { OriginalRuntimeScope } from '../../../src/main/services/runtime/OriginalRuntimeScope';
import type { CapturedLegacyStoppedSource } from '../../../src/features/agent-backend/main/infrastructure/stopped-import/createLegacyStoppedTeamSource';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture(withConfig = true) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-source-write-')));
  roots.push(root);
  const team = join(root, 'test-team');
  mkdirSync(team);
  for (const name of ['config.json', 'team.meta.json', 'members.meta.json'])
    if (name !== 'config.json' || withConfig) writeFileSync(join(team, name), '{}');
  const source: CapturedLegacyStoppedSource = {
    sourceId: 'TEST-source',
    sourceOwnerId: 'TEST-owner',
    contextId: 'local',
    teamName: 'test-team',
    roots: [{ category: 'team', path: team }],
    isCurrent: () => true,
  };
  const captured = captureRetainedLegacySourceConfiguration(source);
  const scope: OriginalRuntimeScope = {
    teamName: source.teamName,
    sourceKey: 'TEST-source',
    operation: 'roster',
    cacheNamespace: 'TEST-private',
    binaryPath: '/TEST/never-executed',
    codexBinaryPath: null,
    nativeClaudeBinaryPath: null,
    openCodeBinaryPath: null,
    processEnv: {},
    shellEnv: {},
    providerConnections: {} as never,
    resolveOpenCodeInputDeclaration: vi.fn(),
    assertCurrent: captured.assertCurrent,
    admitLaunch: vi.fn(),
    registerChild: vi.fn(),
    beginSourceWrite: captured.beginWrite,
  };
  return { root, team, source, captured, scope };
}
describe('original atomic metadata write witnesses', () => {
  it('retains a new canonical draft only through its original Main metadata writes', async () => {
    const f = fixture(false);
    for (const name of ['team.meta.json', 'members.meta.json']) rmSync(join(f.team, name));
    const captured = captureRetainedLegacySourceConfiguration(f.source, { newDraft: true });
    const scope: OriginalRuntimeScope = {
      ...f.scope,
      operation: 'launch',
      assertCurrent: captured.assertCurrent,
      beginSourceWrite: captured.beginWrite,
    };
    expect(captured.assertCurrent).not.toThrow();
    expect(captured.assertSavedDraft).toThrow();
    await withOriginalRuntimeScope(scope, async () => {
      await atomicWriteAsync(join(f.team, 'team.meta.json'), '{"cwd":"/TEST/canonical-project"}');
      expect(captured.assertSavedDraft).toThrow();
      await atomicWriteAsync(
        join(f.team, 'members.meta.json'),
        '{"members":[{"name":"TEST-member"}]}'
      );
      expect(captured.assertSavedDraft).not.toThrow();
      expect(captured.hasConfig()).toBe(false);
    });
    expect(() => readFileSync(join(f.team, 'config.json'))).toThrow(
      expect.objectContaining({ code: 'ENOENT' })
    );
    rmSync(join(f.team, 'team.meta.json'));
    expect(captured.assertCurrent).toThrow();
  });
  it.each(['config.json', 'team.meta.json', 'members.meta.json'])(
    'does not reclassify an existing %s as a new draft',
    (retained) => {
      const f = fixture();
      for (const name of ['config.json', 'team.meta.json', 'members.meta.json'])
        if (name !== retained) rmSync(join(f.team, name));
      expect(() =>
        captureRetainedLegacySourceConfiguration(f.source, { newDraft: true })
      ).toThrow();
    }
  );
  it.each(['team.meta.json', 'members.meta.json'])(
    'refuses foreign first %s publication before a canonical creator writes it',
    async (name) => {
      const f = fixture(false);
      for (const file of ['team.meta.json', 'members.meta.json']) rmSync(join(f.team, file));
      const captured = captureRetainedLegacySourceConfiguration(f.source, { newDraft: true });
      const scope: OriginalRuntimeScope = {
        ...f.scope,
        operation: 'launch',
        assertCurrent: captured.assertCurrent,
        beginSourceWrite: captured.beginWrite,
      };
      writeFileSync(join(f.team, name), '{"TEST":"foreign"}');
      expect(captured.assertCurrent).toThrow();
      await expect(
        (async () =>
          withOriginalRuntimeScope(scope, async () => atomicWriteAsync(join(f.team, name), '{}')))()
      ).rejects.toThrow();
      expect(readFileSync(join(f.team, name), 'utf8')).toBe('{"TEST":"foreign"}');
    }
  );
  it('retains a saved draft without inventing config, then accepts only its actual Main write', async () => {
    const f = fixture(false),
      file = join(f.team, 'config.json');
    expect(f.captured.assertCurrent).not.toThrow();
    expect(() => readFileSync(file)).toThrow(expect.objectContaining({ code: 'ENOENT' }));
    f.scope.operation = 'status';
    await expect(
      withOriginalRuntimeScope(f.scope, () => atomicWriteAsync(file, '{}'))
    ).rejects.toThrow();
    expect(() => readFileSync(file)).toThrow(expect.objectContaining({ code: 'ENOENT' }));
    f.scope.operation = 'launch';
    const intended = '{"name":"test-team","members":[]}';
    await withOriginalRuntimeScope(f.scope, () =>
      f.captured.mutate(() => atomicWriteAsync(file, intended))
    );
    expect(readFileSync(file, 'utf8')).toBe(intended);
    expect(f.captured.assertCurrent).not.toThrow();
    rmSync(file);
    expect(f.captured.assertCurrent).toThrow();
  });
  it.each([false, true])(
    'never adopts unwitnessed first config bytes (launch admitted=%s)',
    (admitted) => {
      const f = fixture(false);
      if (admitted) f.captured.admitLaunch({ teamName: f.source.teamName, cwd: f.root });
      writeFileSync(join(f.team, 'config.json'), '{"name":"test-team","members":[]}');
      expect(f.captured.assertCurrent).toThrow();
    }
  );
  it.each(['team.meta.json', 'members.meta.json'])('still requires saved-draft %s', (name) => {
    const f = fixture(false);
    rmSync(join(f.team, name));
    expect(() => captureRetainedLegacySourceConfiguration(f.source)).toThrow();
    expect(f.captured.assertCurrent).toThrow();
  });
  it('rebases only the exact bytes committed by the original Main writer', async () => {
    const f = fixture(),
      file = join(f.team, 'members.meta.json'),
      intended = '{"members":[{"name":"TEST-authorized"}]}';
    await withOriginalRuntimeScope(f.scope, () =>
      f.captured.mutate(() => atomicWriteAsync(file, intended))
    );
    expect(readFileSync(file, 'utf8')).toBe(intended);
    expect(f.captured.assertCurrent).not.toThrow();
  });
  it('rejects a foreign provider change during asynchronous precommit without publishing roster', async () => {
    const f = fixture(),
      file = join(f.team, 'members.meta.json');
    await expect(
      withOriginalRuntimeScope(f.scope, () =>
        atomicWriteAsync(file, '{"members":[]}', {
          async beforeCommit() {
            await Promise.resolve();
            writeFileSync(join(f.team, 'team.meta.json'), '{"providerId":"TEST-foreign"}');
          },
        })
      )
    ).rejects.toThrow();
    expect(readFileSync(file, 'utf8')).toBe('{}');
    expect(f.captured.assertCurrent).toThrow();
  });
  it('does not give a read-only scoped call permission to publish source configuration', async () => {
    const f = fixture();
    f.scope.operation = 'status';
    await expect(
      withOriginalRuntimeScope(f.scope, () =>
        atomicWriteAsync(join(f.team, 'team.meta.json'), '{"cwd":"TEST"}')
      )
    ).rejects.toThrow();
    expect(readFileSync(join(f.team, 'team.meta.json'), 'utf8')).toBe('{}');
  });
  it('keeps ordinary unscoped atomic writes unchanged', async () => {
    const f = fixture(),
      file = join(f.root, 'TEST-unrelated.json');
    await atomicWriteAsync(file, '{"TEST":true}');
    expect(readFileSync(file, 'utf8')).toBe('{"TEST":true}');
  });
});
