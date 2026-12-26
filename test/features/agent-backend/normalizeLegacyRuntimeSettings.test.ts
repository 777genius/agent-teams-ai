import { describe, expect, it } from 'vitest';

import { normalizeLegacyRuntimeSettings } from '../../../src/features/agent-backend/main/infrastructure/stopped-import/normalizeLegacyRuntimeSettings';

describe('saved legacy runtime settings are read as the legacy runtime read them', () => {
  const backend = (providerId: string, providerBackendId: unknown) =>
    normalizeLegacyRuntimeSettings({ providerId, providerBackendId }).providerBackendId;

  it('migrates old codex backends to the current one and drops unusable values', () => {
    for (const old of ['auto', 'adapter', 'api', '', '  ', undefined, 'codex-native'])
      expect(backend('codex', old), String(old)).toBe('codex-native');
    expect(backend('codex', 'cli-sdk')).toBeUndefined();
  });

  it('keeps only the backends an OpenCode team can use', () => {
    expect(backend('opencode', 'opencode-cli')).toBe('opencode-cli');
    expect(backend('opencode', 'adapter')).toBe('opencode-cli');
    for (const old of ['auto', 'api', 'cli-sdk', '', 7])
      expect(backend('opencode', old)).toBeUndefined();
  });

  it('leaves no backend for Anthropic, whatever was saved', () => {
    for (const old of ['auto', 'adapter', 'cli-sdk', '', 'codex-native'])
      expect(backend('anthropic', old)).toBeUndefined();
  });

  it('gives an OpenCode selection no fast mode, and keeps it for the other providers', () => {
    for (const fastMode of ['off', 'on', 'inherit'])
      expect(
        normalizeLegacyRuntimeSettings({ providerId: 'opencode', fastMode })
      ).not.toHaveProperty('fastMode');
    expect(
      normalizeLegacyRuntimeSettings({ providerId: 'codex', fastMode: '' })
    ).not.toHaveProperty('fastMode');
    expect(normalizeLegacyRuntimeSettings({ providerId: 'codex', fastMode: 'off' }).fastMode).toBe(
      'off'
    );
  });

  it('lets a member without its own provider follow the team provider', () => {
    expect(
      normalizeLegacyRuntimeSettings({ providerBackendId: 'adapter', fastMode: 'off' }, 'codex')
    ).toMatchObject({ providerBackendId: 'codex-native', fastMode: 'off' });
    expect(normalizeLegacyRuntimeSettings({ fastMode: 'off' }, 'opencode')).not.toHaveProperty(
      'fastMode'
    );
  });
});
