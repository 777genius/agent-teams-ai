// @vitest-environment node
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  canonicalizeDirectories,
  prepareHostSelection,
} from '../../../src/main/composition/prepareHostSelection';

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('canonicalizeDirectories', () => {
  it('replaces a symlinked directory by its real path and leaves other keys alone', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'canon-')));
    roots.push(root);
    const real = join(root, 'real');
    const link = join(root, 'link');
    mkdirSync(real);
    symlinkSync(real, link);
    const environment = { XDG_DATA_HOME: link, XDG_CACHE_HOME: real, NO_COLOR: '1' };
    canonicalizeDirectories(environment, ['XDG_DATA_HOME', 'XDG_CACHE_HOME', 'MISSING']);
    expect(environment).toEqual({ XDG_DATA_HOME: real, XDG_CACHE_HOME: real, NO_COLOR: '1' });
  });
});

describe('prepareHostSelection', () => {
  it.each(['default', 'custom'] as const)(
    'pins a symlinked home and the %s Codex configuration for both provider roles',
    (kind) => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), 'host-home-')));
      roots.push(root);
      const home = join(root, 'home');
      const alias = join(root, 'alias');
      const defaultCodexHome = join(home, '.codex');
      mkdirSync(defaultCodexHome, { recursive: true });
      writeFileSync(join(defaultCodexHome, 'config.toml'), 'model = "default-model"');
      symlinkSync(home, alias, 'junction');
      const codexHome = kind === 'custom' ? join(root, 'custom-codex') : defaultCodexHome;
      if (kind === 'custom') {
        mkdirSync(codexHome);
        writeFileSync(join(codexHome, 'config.toml'), 'model = "custom-model"');
        const codexAlias = join(root, 'codex-alias');
        symlinkSync(codexHome, codexAlias, 'junction');
        vi.stubEnv('CODEX_HOME', codexAlias);
      } else {
        vi.stubEnv('CODEX_HOME', undefined);
      }

      const fixture = join(root, 'inert-fixture');
      writeFileSync(fixture, 'not an executable');
      const userDataPath = join(root, 'user-data');
      const selection = prepareHostSelection({
        userDataPath,
        homeDir: alias,
        nodePath: process.execPath,
        hostEntryPath: fixture,
        claudePath: fixture,
        codexPath: fixture,
      });
      const profilePath = join(userDataPath, 'agent-backend', 'host', 'host-profile.json');
      const expected = { cwd: home, environment: { HOME: home } };
      expect(JSON.parse(readFileSync(profilePath, 'utf8'))).toMatchObject({
        runtime: {
          providerTemplates: [
            { ...expected, provider: 'claude' },
            {
              ...expected,
              provider: 'codex',
              environment: { HOME: home, CODEX_HOME: codexHome },
              model: kind === 'custom' ? 'custom-model' : 'default-model',
            },
          ],
        },
        management: [
          { ...expected, provider: 'claude' },
          { ...expected, provider: 'codex', environment: { HOME: home, CODEX_HOME: codexHome } },
        ],
      });
      expect(JSON.parse(readFileSync(selection.path, 'utf8'))).toMatchObject({
        owners: [{ profile: { cwd: home, env: { HOME: home } } }],
      });
    }
  );
});
