import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveDefaultHostSelection } from '@main/composition/resolveDefaultHostSelection';

import type { HostSelectionInputs } from '@main/composition/prepareHostSelection';
import type { DefaultHostSelectionInput } from '@main/composition/resolveDefaultHostSelection';

describe('resolveDefaultHostSelection', () => {
  let root: string;

  const stage = (options: { node?: boolean; entry?: boolean } = {}) => {
    if (options.node !== false) {
      const folder = join(root, 'resources', 'legacy-agent-host', 'node', 'v24.21.0', 'darwin-arm64');
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'node'), '');
    }
    if (options.entry !== false) {
      const folder = join(root, 'packages', 'legacy-agent-host', 'dist');
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'cli.js'), '');
    }
  };

  const input = (overrides: Partial<DefaultHostSelectionInput> = {}): DefaultHostSelectionInput => ({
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

  it('adds OpenCode only for a supported V1 version and never blocks the Host without it', async () => {
    stage();
    const prepare = vi.fn((_input: HostSelectionInputs) => ({ path: '/p', sha256: 'b'.repeat(64) }));
    await resolveDefaultHostSelection(
      input({ prepare, resolveOpenCode: async () => ({ path: '/bin/opencode', version: '1.19.4' }) })
    );
    expect(prepare).toHaveBeenLastCalledWith(
      expect.objectContaining({ opencodePath: '/bin/opencode', opencodeProtocolRevision: '1.19.4' })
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

  it('selects the Host from the staged Node, the built entry and the resolved CLIs', async () => {
    stage();
    const prepare = vi.fn((_input: HostSelectionInputs) => ({ path: '/p', sha256: 'b'.repeat(64) }));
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
    expect(await resolveDefaultHostSelection(input({ prepare }))).toEqual({ selected: null, reason });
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
    const prepare = vi.fn((_input: HostSelectionInputs) => ({ path: '/p', sha256: 'c'.repeat(64) }));
    await resolveDefaultHostSelection(input({ prepare, codexVersion: async () => '0.99.0' }));
    expect(prepare.mock.calls[0]?.[0]).not.toHaveProperty('codexPath');
  });
});
