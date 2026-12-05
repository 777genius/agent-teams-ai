import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { readUserOpenCodeSettings } from '../../../src/main/composition/prepareHostSelection';

describe('readUserOpenCodeSettings', () => {
  const roots: string[] = [];
  afterEach(() => {
    vi.unstubAllEnvs();
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it('reads the default model, connected providers and custom definitions from the user settings', () => {
    const root = mkdtempSync(join(tmpdir(), 'TEST-opencode-settings-'));
    roots.push(root);
    mkdirSync(join(root, 'config', 'opencode'), { recursive: true });
    mkdirSync(join(root, 'data', 'opencode'), { recursive: true });
    writeFileSync(
      join(root, 'config', 'opencode', 'opencode.jsonc'),
      '// local model\n{ "model": "ollama/qwen", "provider": { "ollama": { "npm": "x" } } }'
    );
    writeFileSync(join(root, 'data', 'opencode', 'auth.json'), JSON.stringify({ openai: {} }));
    vi.stubEnv('XDG_CONFIG_HOME', join(root, 'config'));
    vi.stubEnv('XDG_DATA_HOME', join(root, 'data'));

    const settings = readUserOpenCodeSettings(root);
    expect(settings.model).toEqual({ providerId: 'ollama', model: 'qwen' });
    expect(settings.providerIds.sort()).toEqual(['ollama', 'openai']);
    expect(settings.providers).toEqual({ ollama: { npm: 'x' } });
  });

  it('reports nothing when OpenCode is not configured', () => {
    const root = mkdtempSync(join(tmpdir(), 'TEST-opencode-settings-'));
    roots.push(root);
    vi.stubEnv('XDG_CONFIG_HOME', join(root, 'config'));
    vi.stubEnv('XDG_DATA_HOME', join(root, 'data'));
    expect(readUserOpenCodeSettings(root)).toEqual({ model: null, providerIds: [], providers: {} });
  });
});
