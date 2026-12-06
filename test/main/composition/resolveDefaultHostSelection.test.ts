import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { prepareHostSelection } from '@main/composition/prepareHostSelection';
import { resolveDefaultHostSelection } from '@main/composition/resolveDefaultHostSelection';

import type { HostSelectionInputs } from '@main/composition/prepareHostSelection';
import type { DefaultHostSelectionInput } from '@main/composition/resolveDefaultHostSelection';

describe('resolveDefaultHostSelection', () => {
  let root: string;

  const stage = (options: { node?: boolean; entry?: boolean } = {}) => {
    if (options.node !== false) {
      const folder = join(
        root,
        'resources',
        'legacy-agent-host',
        'node',
        'v24.21.0',
        'darwin-arm64'
      );
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'node'), '');
    }
    if (options.entry !== false) {
      const folder = join(root, 'packages', 'legacy-agent-host', 'dist');
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'cli.js'), '');
    }
  };

  const input = (
    overrides: Partial<DefaultHostSelectionInput> = {}
  ): DefaultHostSelectionInput => ({
    userDataPath: join(root, 'userData'),
    appRoot: root,
    packaged: false,
    platform: 'darwin',
    arch: 'arm64',
    env: {},
    resolveClaude: async () => '/bin/claude',
    resolveCodex: async () => '/bin/codex',
    codexVersion: async () => '0.162.0',
    prepare: vi.fn((_input: HostSelectionInputs) => ({
      path: '/selected/descriptor.json',
      sha256: 'a'.repeat(64),
    })),
    ...overrides,
  });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'host-selection-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('finds the staged Node and Host closure in the packaged resources layout', async () => {
    const resources = join(root, 'Resources');
    const nodeFolder = join(resources, 'legacy-agent-host', 'node', 'v24.21.0', 'darwin-arm64');
    const entryFolder = join(resources, 'legacy-agent-host', 'host', 'packages', '0000', 'dist');
    mkdirSync(nodeFolder, { recursive: true });
    mkdirSync(entryFolder, { recursive: true });
    writeFileSync(join(nodeFolder, 'node'), '');
    writeFileSync(join(entryFolder, 'cli.js'), '');
    const prepare = vi.fn((_input: HostSelectionInputs) => ({
      path: '/p',
      sha256: 'c'.repeat(64),
    }));
    const result = await resolveDefaultHostSelection(
      input({ appRoot: resources, packaged: true, prepare })
    );
    expect(result).toEqual({ selected: { path: '/p', sha256: 'c'.repeat(64) } });
    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        nodePath: join(nodeFolder, 'node'),
        hostEntryPath: join(entryFolder, 'cli.js'),
      })
    );
  });

  it('stays on the legacy path when the packaged app ships Node but not the Host closure', async () => {
    const resources = join(root, 'Resources');
    const nodeFolder = join(resources, 'legacy-agent-host', 'node', 'v24.21.0', 'darwin-arm64');
    mkdirSync(nodeFolder, { recursive: true });
    writeFileSync(join(nodeFolder, 'node'), '');
    await expect(
      resolveDefaultHostSelection(input({ appRoot: resources, packaged: true }))
    ).resolves.toEqual({ selected: null, reason: 'host-entry-missing' });
  });

  it('adds OpenCode only for a supported V1 version and never blocks the Host without it', async () => {
    stage();
    const prepare = vi.fn((_input: HostSelectionInputs) => ({
      path: '/p',
      sha256: 'b'.repeat(64),
    }));
    await resolveDefaultHostSelection(
      input({
        prepare,
        resolveOpenCode: async () => ({ path: '/bin/opencode', version: '1.19.5' }),
      })
    );
    expect(prepare).toHaveBeenLastCalledWith(
      expect.objectContaining({ opencodePath: '/bin/opencode', opencodeProtocolRevision: '1.19.5' })
    );
    await resolveDefaultHostSelection(
      input({ prepare, resolveOpenCode: async () => ({ path: '/bin/opencode', version: '2.1.4' }) })
    );
    expect(prepare.mock.lastCall![0]).not.toHaveProperty('opencodePath');
    const failed = await resolveDefaultHostSelection(
      input({
        prepare,
        resolveOpenCode: async () => {
          throw new Error('no opencode');
        },
      })
    );
    expect(failed).toEqual({ selected: { path: '/p', sha256: 'b'.repeat(64) } });
  });

  it.each(['1.16.0', '1.99.12'])('retains the measured compatible V1 version %s', async (version) => {
    stage();
    const selected = input({ resolveOpenCode: async () => ({ path: '/bin/opencode', version }) });
    await resolveDefaultHostSelection(selected);
    expect(selected.prepare).toHaveBeenCalledWith(
      expect.objectContaining({ opencodePath: '/bin/opencode', opencodeProtocolRevision: version })
    );
  });

  it.each(['1.15.9', '1.19.5-rc.1', '2.1.4', '3.0.0', 'v1.19.5', '1.19.5+build.1'])(
    'does not relabel an unqualified or noncanonical OpenCode version %s',
    async (version) => {
      stage();
      const prepare = vi.fn((_input: HostSelectionInputs) => ({
        path: '/p',
        sha256: 'b'.repeat(64),
      }));
      await resolveDefaultHostSelection(
        input({ prepare, resolveOpenCode: async () => ({ path: '/bin/opencode', version }) })
      );
      expect(prepare.mock.lastCall![0]).not.toHaveProperty('opencodePath');
    }
  );

  it.each([undefined, '', '1.15.9', '1.19.5-rc.1', '2.1.4'])(
    'rejects a direct selection without a measured supported V1 version (%s) before I/O',
    (version) => {
      expect(() =>
        prepareHostSelection({
          userDataPath: root,
          nodePath: '/TEST-never-opened/node',
          hostEntryPath: '/TEST-never-opened/host',
          claudePath: '/TEST-never-opened/claude',
          opencodePath: '/TEST-never-opened/opencode',
          ...(version === undefined ? {} : { opencodeProtocolRevision: version }),
        })
      ).toThrow('A measured supported OpenCode V1 version is required');
    }
  );

  it('selects the Host from the staged Node, the built entry and the resolved CLIs', async () => {
    stage();
    const prepare = vi.fn((_input: HostSelectionInputs) => ({
      path: '/p',
      sha256: 'b'.repeat(64),
    }));
    const result = await resolveDefaultHostSelection(input({ prepare }));
    expect(result).toEqual({ selected: { path: '/p', sha256: 'b'.repeat(64) } });
    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        claudePath: '/bin/claude',
        codexPath: '/bin/codex',
        codexProtocolRevision: '0.162.0',
      })
    );
  });

  it.each([
    ['node', { node: false }, 'node-missing'],
    ['entry', { entry: false }, 'host-entry-missing'],
  ] as const)('keeps the legacy path when the %s is missing', async (_name, staged, reason) => {
    stage(staged);
    const prepare = vi.fn();
    expect(await resolveDefaultHostSelection(input({ prepare }))).toEqual({
      selected: null,
      reason,
    });
    expect(prepare).not.toHaveBeenCalled();
  });

  it('keeps the legacy path when Claude is unavailable, the opt-out is set, or the files cannot be written', async () => {
    stage();
    expect(await resolveDefaultHostSelection(input({ resolveClaude: async () => null }))).toEqual({
      selected: null,
      reason: 'claude-unavailable',
    });
    expect(
      await resolveDefaultHostSelection(input({ env: { AGENT_TEAMS_BACKEND: 'legacy' } }))
    ).toEqual({ selected: null, reason: 'disabled' });
    expect(
      await resolveDefaultHostSelection(
        input({
          prepare: () => {
            throw new Error('EACCES');
          },
        })
      )
    ).toEqual({ selected: null, reason: 'selection-failed' });
  });

  it('leaves Codex out of the Host when its version is not one the profile supports', async () => {
    stage();
    const prepare = vi.fn((_input: HostSelectionInputs) => ({
      path: '/p',
      sha256: 'c'.repeat(64),
    }));
    await resolveDefaultHostSelection(input({ prepare, codexVersion: async () => '0.99.0' }));
    expect(prepare.mock.calls[0]?.[0]).not.toHaveProperty('codexPath');
  });
});
