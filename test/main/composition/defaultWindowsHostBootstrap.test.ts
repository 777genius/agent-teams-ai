import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  buildHostDescriptor,
  buildHostProfile,
} from '../../../src/main/composition/buildHostProfile';
import { claudeHostEnvironment } from '../../../src/main/composition/prepareHostSelection';
import { resolveDefaultHostSelection } from '../../../src/main/composition/resolveDefaultHostSelection';

import type { HostProfileFacts } from '../../../src/main/composition/buildHostProfile';
import type { HostSelectionInputs } from '../../../src/main/composition/prepareHostSelection';

const roots: string[] = [];
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function staged(broker = true) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-default-Windows-Host-')));
  roots.push(root);
  const resources = join(root, 'resources', 'legacy-agent-host');
  const node = join(resources, 'node', 'v24.21.0', 'win32-x64');
  mkdirSync(node, { recursive: true });
  writeFileSync(join(node, 'node.exe'), 'TEST Node is never executed');
  const entry = join(root, 'packages', 'legacy-agent-host', 'dist');
  mkdirSync(entry, { recursive: true });
  writeFileSync(join(entry, 'cli.js'), 'TEST Host is never executed');
  const directory = join(resources, 'windows-retry-custody');
  const path = join(directory, 'owned-process-broker.exe');
  const bytes = Buffer.alloc(128);
  bytes.write('MZ');
  bytes.writeUInt32LE(64, 60);
  bytes.write('PE\0\0', 64);
  bytes.writeUInt16LE(0x8664, 68);
  const sha256 = hash(bytes);
  if (broker) {
    mkdirSync(directory, { recursive: true });
    writeFileSync(path, bytes);
    writeFileSync(
      join(directory, 'manifest.json'),
      JSON.stringify({
        schema: 2,
        platform: 'win32',
        arch: 'x64',
        file: 'owned-process-broker.exe',
        sha256,
        protocol: 1,
        capability: 'service-scopes-v1',
      })
    );
  }
  const prepare = vi.fn((_input: HostSelectionInputs) => ({
    path: '/TEST/descriptor',
    sha256: hash('descriptor'),
  }));
  return {
    path,
    sha256,
    prepare,
    input: {
      userDataPath: join(root, 'TEST-userData'),
      appRoot: root,
      packaged: false,
      platform: 'win32' as const,
      arch: 'x64',
      env: {},
      resolveClaude: async () => '/TEST/native-claude.exe',
      resolveCodex: async () => null,
      codexVersion: async () => null,
      prepare,
    },
  };
}

describe('ordinary Windows Host bootstrap', () => {
  it.each(['absent', 'changed'] as const)(
    'holds selection before preparation when the shipped broker is %s',
    async (state) => {
      const f = staged(state !== 'absent');
      if (state === 'changed') writeFileSync(f.path, 'TEST changed staged bytes');
      expect(await resolveDefaultHostSelection(f.input)).toEqual({
        selected: null,
        reason: 'selection-failed',
      });
      expect(f.prepare).not.toHaveBeenCalled();
    }
  );

  it('passes the verified original scoped broker to ordinary preparation', async () => {
    const f = staged();
    expect((await resolveDefaultHostSelection(f.input)).selected).not.toBeNull();
    expect(f.prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        windowsBroker: {
          path: f.path,
          sha256: f.sha256,
          arch: 'x64',
          protocol: 1,
          capability: 'service-scopes-v1',
        },
      })
    );
  });

  it('carries Windows OS directories without inheriting provider credentials or Unix shell settings', () => {
    const input = {
      home: 'C:\\TEST\\home',
      tmp: 'C:\\TEST\\tmp',
      path: 'C:\\TEST\\node;C:\\Windows\\System32',
      platform: 'win32' as const,
      env: {
        SystemRoot: 'C:\\Windows',
        ComSpec: 'C:\\Windows\\System32\\cmd.exe',
        LOCALAPPDATA: 'C:\\TEST\\local',
        APPDATA: 'C:\\TEST\\roaming',
        Path: 'C:\\unselected',
        ANTHROPIC_AUTH_TOKEN: 'TEST-private-not-inherited',
        ANTHROPIC_BASE_URL: 'https://unselected.test',
      },
    };
    const environment = claudeHostEnvironment(input);
    expect(environment).toMatchObject({
      HOME: input.home,
      USERPROFILE: input.home,
      SystemRoot: input.env.SystemRoot,
      ComSpec: input.env.ComSpec,
      LOCALAPPDATA: input.env.LOCALAPPDATA,
      APPDATA: input.env.APPDATA,
      TEMP: input.tmp,
      TMP: input.tmp,
    });
    expect(environment.SHELL).toBeUndefined();
    expect(environment.Path).toBeUndefined();
    expect(environment.PATH).toContain('C:\\TEST\\node;');
    expect(JSON.stringify(environment)).not.toContain('TEST-private-not-inherited');
    expect(environment.ANTHROPIC_BASE_URL).toBeUndefined();
  });

  it('binds Main custody and every native template to the same verified broker', () => {
    const environment = {
      HOME: 'C:\\TEST\\home',
      USERPROFILE: 'C:\\TEST\\home',
      TMPDIR: 'C:\\TEST\\tmp',
      PATH: 'C:\\TEST\\node;C:\\Windows\\System32',
      SystemRoot: 'C:\\Windows',
    };
    const executable = { path: 'C:\\TEST\\native.exe', sha256: hash('native') };
    const windowsBroker = {
      path: 'C:\\TEST\\owned-process-broker.exe',
      sha256: hash('broker'),
      arch: 'x64' as const,
      protocol: 1 as const,
      capability: 'service-scopes-v1' as const,
    };
    const input: HostProfileFacts & {
      windowsBroker: typeof windowsBroker;
      hostEnvironment: typeof environment & { LEGACY_DESKTOP_STARTUP_DIAGNOSTICS: string };
    } = {
      ownerId: 'desktop-host',
      ownerRevision: 'v1',
      storageRoot: 'C:\\TEST\\store',
      profileId: 'TEST-profile',
      buildId: 'TEST-build',
      principalId: 'TEST-human',
      cwd: environment.HOME,
      contextIds: ['local'],
      node: { path: 'C:\\TEST\\node\\node.exe', sha256: hash('node'), version: 'v24.21.0' },
      hostEntry: { path: 'C:\\TEST\\cli.js', sha256: hash('entry') },
      windowsBroker,
      hostEnvironment: { ...environment, LEGACY_DESKTOP_STARTUP_DIAGNOSTICS: '1' },
      claude: {
        executable,
        environment,
        sdkRevision: '0.3.305',
        model: 'sonnet',
        accountBinding: 'TEST-claude',
      },
      codex: {
        executable,
        environment: { ...environment, CODEX_HOME: 'C:\\TEST\\codex' },
        protocolRevision: '0.162.0',
        model: 'gpt-5.5',
        accountBinding: 'TEST-codex',
      },
      opencode: {
        executable,
        environment,
        protocolRevision: '1.19.4',
        providerId: 'TEST-provider',
        model: 'TEST-model',
        accountBinding: 'TEST-opencode',
        memberEndpoint: 'http://127.0.0.1:41001',
        managementEndpoint: 'http://127.0.0.1:41002',
      },
    };
    const profile = buildHostProfile(input);
    expect(profile).toMatchObject({ processCustody: { kind: 'main-windows-v1' } });
    for (const process of [...profile.runtime.providerTemplates, ...profile.management])
      expect(process).toMatchObject({ windowsBroker });
    const descriptor = buildHostDescriptor(input, {
      path: 'C:\\TEST\\profile.json',
      sha256: hash('profile'),
    });
    const descriptorEnvironment: Record<string, string> = descriptor.owners[0]!.profile.env;
    expect(descriptorEnvironment).toMatchObject(environment);
    expect(descriptorEnvironment.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS).toBe('1');
    for (const native of [...profile.runtime.providerTemplates, ...profile.management])
      expect(native.environment.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS).toBeUndefined();
    expect(descriptorEnvironment.PATH).not.toContain('/usr/bin');
  });
});
