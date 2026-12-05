import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

import { buildHostDescriptor, buildHostProfile } from './buildHostProfile';

import type { HostProfileFacts, PinnedFile } from './buildHostProfile';

export interface HostSelectionInputs {
  /** App userData; the Host's durable store and generated files live under agent-backend/host. */
  userDataPath: string;
  nodePath: string;
  hostEntryPath: string;
  claudePath: string;
  /** Account environment the Claude process runs with (real HOME, no test overrides). */
  homeDir?: string;
  model?: string;
  contextIds?: readonly string[];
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
    claude: {
      executable: pin(input.claudePath),
      sdkRevision: '0.3.305',
      environment: {
        HOME: home,
        TMPDIR: join(root, 'tmp'),
        PATH: `${dirname(node.path)}:/usr/bin:/bin`,
        SHELL: '/bin/sh',
      },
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
