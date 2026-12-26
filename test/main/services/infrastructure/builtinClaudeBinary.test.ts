// @vitest-environment node
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';

import { resolveBuiltinClaudeBinary } from '@main/services/infrastructure/builtinClaudeBinary';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@main/utils/optionalElectronMain', () => ({ getOptionalElectronMain: () => null }));

const SDK = '@anthropic-ai/claude-agent-sdk';
const VERSION = '0.3.305';

describe('builtin Claude from the exact Host dependency closure', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'TEST-builtin-claude-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const info = (folder: string, value: object) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'package.json'), JSON.stringify(value));
  };
  const link = (owner: string, name: string, target: string) => {
    const path = join(owner, 'node_modules', name);
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(
      process.platform === 'win32' ? target : relative(dirname(path), target),
      path,
      process.platform === 'win32' ? 'junction' : 'dir'
    );
  };
  const fixture = (packaged = false, platform: NodeJS.Platform = 'darwin', arch = 'arm64') => {
    const nativeName = `${SDK}-${platform}-${arch}`;
    const closure = packaged
      ? join(root, 'legacy-agent-host', 'host', 'packages')
      : join(root, 'node_modules', '.pnpm');
    const host = packaged ? join(closure, '0000') : join(root, 'packages', 'legacy-agent-host');
    const provider = join(closure, 'provider-unrelated-index-32');
    const sdk = join(closure, 'sdk-unrelated-index-91');
    const native = join(closure, 'native-unrelated-index-47');
    info(host, { name: '@agent-teams/legacy-agent-host' });
    // Import-only provider exports must not prevent finding its dependencies.
    info(provider, {
      name: '@agent-teams/provider-implementations',
      exports: { './claude': { import: './dist/claude.js' } },
      dependencies: { [SDK]: VERSION },
    });
    info(sdk, { name: SDK, version: VERSION, optionalDependencies: { [nativeName]: VERSION } });
    info(native, { name: nativeName, version: VERSION, os: [platform], cpu: [arch] });
    link(host, '@agent-teams/provider-implementations', provider);
    link(provider, SDK, sdk);
    link(sdk, nativeName, native);
    const binary = join(native, platform === 'win32' ? 'claude.exe' : 'claude');
    writeFileSync(binary, 'TEST native executable bytes');
    chmodSync(binary, 0o755);
    return {
      location: { appRoot: root, packaged, platform, arch },
      nativeName,
      native,
      provider,
      sdk,
      binary,
    };
  };

  it.each([false, true])(
    'resolves dev/packaged=%s through relative dependency links and import-only exports',
    async (packaged) => {
      const f = fixture(packaged);
      expect(await resolveBuiltinClaudeBinary(f.location)).toEqual({
        path: realpathSync(f.binary),
        sdkVersion: VERSION,
      });
    }
  );

  it('uses the exact startup Host entry instead of independently choosing a packaged root', async () => {
    const f = fixture(true);
    const original = join(root, 'legacy-agent-host', 'host', 'packages', '0000');
    const anchored = join(root, 'legacy-agent-host', 'host', 'packages', 'actual-startup-host');
    const { renameSync } = await import('node:fs');
    renameSync(original, anchored);
    // Relative dependency links retain the same depth after the original Host package moves.
    mkdirSync(join(anchored, 'dist'));
    const hostEntryPath = join(anchored, 'dist', 'cli.js');
    writeFileSync(hostEntryPath, 'TEST host entry');
    expect((await resolveBuiltinClaudeBinary({ ...f.location, hostEntryPath }))?.path).toBe(
      realpathSync(f.binary)
    );
    expect(await resolveBuiltinClaudeBinary(f.location)).toBeNull();
  });

  it('selects the Windows native executable leaf without requiring Unix execute bits', async () => {
    const f = fixture(true, 'win32', 'x64');
    chmodSync(f.binary, 0o600);
    expect((await resolveBuiltinClaudeBinary(f.location))?.path).toBe(realpathSync(f.binary));
  });

  it('rejects mismatched SDK/native release or tuple identity', async () => {
    const f = fixture();
    for (const invalid of [
      { name: f.nativeName, version: '0.3.304', os: ['darwin'], cpu: ['arm64'] },
      { name: f.nativeName, version: VERSION, os: ['linux'], cpu: ['arm64'] },
      { name: f.nativeName, version: VERSION, os: ['darwin'], cpu: ['x64'] },
      { name: 'another-package', version: VERSION, os: ['darwin'], cpu: ['arm64'] },
    ]) {
      info(f.native, invalid);
      expect(await resolveBuiltinClaudeBinary(f.location)).toBeNull();
    }
  });

  it('requires the provider exact SDK dependency and SDK exact optional native dependency', async () => {
    const f = fixture();
    info(f.provider, {
      name: '@agent-teams/provider-implementations',
      dependencies: { [SDK]: '^0.3.305' },
    });
    expect(await resolveBuiltinClaudeBinary(f.location)).toBeNull();
    info(f.provider, {
      name: '@agent-teams/provider-implementations',
      dependencies: { [SDK]: VERSION },
    });
    info(f.sdk, {
      name: SDK,
      version: VERSION,
      optionalDependencies: { [f.nativeName]: '0.3.304' },
    });
    expect(await resolveBuiltinClaudeBinary(f.location)).toBeNull();
  });

  it('rejects missing or non-executable binaries without searching unrelated package directories', async () => {
    const f = fixture();
    if (process.platform !== 'win32') {
      chmodSync(f.binary, 0o600);
      expect(await resolveBuiltinClaudeBinary(f.location)).toBeNull();
    }
    rmSync(f.native, { recursive: true });
    const decoy = join(root, 'legacy-agent-host', 'host', 'packages', 'decoy');
    info(decoy, { name: f.nativeName, version: VERSION, os: ['darwin'], cpu: ['arm64'] });
    writeFileSync(join(decoy, 'claude'), 'TEST unrelated binary', { mode: 0o755 });
    expect(await resolveBuiltinClaudeBinary(f.location)).toBeNull();
  });

  it('rejects a binary symlink escaping the selected native package', async (context) => {
    const f = fixture();
    rmSync(f.binary);
    const escaped = join(root, 'unrelated-claude');
    writeFileSync(escaped, 'TEST unrelated binary', { mode: 0o755 });
    try {
      symlinkSync(escaped, f.binary);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform === 'win32' && ['EPERM', 'EACCES', 'ENOTSUP'].includes(code ?? '')) {
        context.skip();
        return;
      }
      throw error;
    }
    expect(await resolveBuiltinClaudeBinary(f.location)).toBeNull();
  });
});
