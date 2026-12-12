// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { hostProcessPath } from '@main/composition/hostProcessEnvironment';
import { expect, it } from 'vitest';

it('keeps resolved and inherited Unix tools after the pinned Node and rejects relative PATH entries', () => {
  expect(
    hostProcessPath(
      '/TEST-pinned/node',
      'darwin',
      { PATH: '/TEST-inherited:.:relative:/TEST-pinned::/usr/bin' },
      '/TEST-shell:/TEST-inherited:./relative:/bin'
    )
  ).toBe('/TEST-pinned:/TEST-shell:/TEST-inherited:/bin:/usr/bin');
  expect(hostProcessPath('/TEST-pinned/node', 'linux', {}, '')).toBe('/TEST-pinned:/usr/bin:/bin');
});

it('leaves the Windows case-insensitive PATH capture unchanged', () => {
  expect(
    hostProcessPath('C:\\TEST-pinned\\node.exe', 'win32', { Path: 'C:\\TEST-tools' }, 'ignored')
  ).toBe('C:\\TEST-pinned;C:\\TEST-tools');
});

it.runIf(process.platform !== 'win32')(
  'starts original user and shell tools with the pinned Node first',
  () => {
    const root = mkdtempSync(join(tmpdir(), 'TEST-host-process-path-'));
    try {
      const pinned = join(root, 'pinned');
      const user = join(root, 'user');
      const shell = join(root, 'shell');
      for (const dir of [pinned, user, shell]) mkdirSync(dir);
      writeFileSync(join(pinned, 'node'), '#!/bin/sh\nprintf pinned\n', { mode: 0o700 });
      writeFileSync(join(user, 'node'), '#!/bin/sh\nprintf wrong\n', { mode: 0o700 });
      writeFileSync(join(user, 'TEST-host-user-tool'), '#!/bin/sh\nprintf user\n', { mode: 0o700 });
      writeFileSync(join(shell, 'TEST-host-shell-tool'), '#!/bin/sh\nprintf shell\n', { mode: 0o700 });
      const path = hostProcessPath(join(pinned, 'node'), process.platform, { PATH: user }, shell);
      for (const [command, expected] of [
        ['TEST-host-user-tool', 'user'],
        ['TEST-host-shell-tool', 'shell'],
        ['node', 'pinned'],
      ] as const) {
        const result = spawnSync(command, [], {
          cwd: root,
          env: { PATH: path },
          encoding: 'utf8',
          timeout: 5_000,
        });
        expect(result.error).toBeUndefined();
        expect(result.status).toBe(0);
        expect(result.stdout).toBe(expected);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
);
