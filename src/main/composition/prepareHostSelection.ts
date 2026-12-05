import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';

import { buildHostDescriptor, buildHostProfile } from './buildHostProfile';

import type { HostProfileFacts, PinnedFile } from './buildHostProfile';

export interface HostSelectionInputs {
  /** App userData; the Host's durable store and generated files live under agent-backend/host. */
  userDataPath: string;
  nodePath: string;
  hostEntryPath: string;
  claudePath: string;
  /** Optional pinned Codex CLI; Codex gets its own home (CODEX_HOME defaults to ~/.codex). */
  codexPath?: string;
  /** Protocol revision of that Codex CLI; defaults to the first supported one. */
  codexProtocolRevision?: '0.162.0' | '0.169.0';
  /** Account environment the Claude process runs with (real HOME, no test overrides). */
  homeDir?: string;
  model?: string;
  contextIds?: readonly string[];
}

/**
 * Environment of the Claude process the Host runs. USER/LOGNAME are required on macOS so the CLI finds the
 * account's Keychain login (without them it reports "Not logged in"). The flags keep the process to the one
 * selected model, which the Host's model preflight requires of the terminal usage record.
 */
export function claudeHostEnvironment(input: {
  home: string;
  tmp: string;
  path: string;
}): Record<string, string> {
  const user = process.env.USER || userInfo().username;
  return {
    HOME: input.home,
    TMPDIR: input.tmp,
    PATH: input.path,
    SHELL: '/bin/sh',
    USER: user,
    LOGNAME: process.env.LOGNAME || user,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    DISABLE_AUTOUPDATER: '1',
    DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1',
    NO_COLOR: '1',
  };
}

const sha256 = (path: string): string =>
  createHash('sha256').update(readFileSync(path)).digest('hex');

function pin(path: string): PinnedFile {
  const real = realpathSync(path);
  return { path: real, sha256: sha256(real) };
}

/**
 * Writes the internal Host profile and descriptor (private, 0600) and returns the descriptor selection.
 * Integrity pins are computed from the exact files the Host will run; nothing is taken from PATH.
 */
export function prepareHostSelection(input: HostSelectionInputs): { path: string; sha256: string } {
  const root = join(input.userDataPath, 'agent-backend', 'host');
  mkdirSync(join(root, 'store'), { recursive: true, mode: 0o700 });
  mkdirSync(join(root, 'tmp'), { recursive: true, mode: 0o700 });
  const home = input.homeDir ?? homedir();
  const node = pin(input.nodePath);
  const version = execFileSync(node.path, ['--version'], { env: {}, encoding: 'utf8' }).trim();
  const facts: HostProfileFacts = {
    ownerId: 'desktop-host',
    ownerRevision: 'v1',
    storageRoot: join(root, 'store'),
    profileId: 'desktop-host-profile',
    buildId: 'desktop-host',
    principalId: 'desktop-human',
    node: { ...node, version },
    hostEntry: pin(input.hostEntryPath),
    cwd: home,
    contextIds: input.contextIds ?? ['local'],
    ...(input.codexPath
      ? {
          codex: {
            executable: pin(input.codexPath),
            protocolRevision: input.codexProtocolRevision ?? ('0.162.0' as const),
            environment: {
              ...claudeHostEnvironment({
                home,
                tmp: join(root, 'tmp'),
                path: `${dirname(node.path)}:/usr/bin:/bin`,
              }),
              CODEX_HOME: join(home, '.codex'),
            },
            model: 'gpt-5.5',
            accountBinding: 'desktop-codex-account',
          },
        }
      : {}),
    claude: {
      executable: pin(input.claudePath),
      sdkRevision: '0.3.305',
      environment: claudeHostEnvironment({
        home,
        tmp: join(root, 'tmp'),
        path: `${dirname(node.path)}:/usr/bin:/bin`,
      }),
      model: input.model ?? 'claude-sonnet-4-6',
      accountBinding: 'desktop-claude-account',
    },
  };
  const profileBytes = JSON.stringify(buildHostProfile(facts));
  const profilePath = join(root, 'host-profile.json');
  writeFileSync(profilePath, profileBytes, { mode: 0o600 });
  const profileFile = {
    path: profilePath,
    sha256: createHash('sha256').update(profileBytes).digest('hex'),
  };
  const descriptorBytes = JSON.stringify(buildHostDescriptor(facts, profileFile));
  const descriptorPath = join(root, 'host-descriptor.json');
  writeFileSync(descriptorPath, descriptorBytes, { mode: 0o600 });
  return {
    path: descriptorPath,
    sha256: createHash('sha256').update(descriptorBytes).digest('hex'),
  };
}
