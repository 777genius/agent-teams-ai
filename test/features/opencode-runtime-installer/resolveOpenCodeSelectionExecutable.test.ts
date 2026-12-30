import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { it } from 'vitest';

import { resolveOpenCodeSelectionExecutable } from '../../../src/features/opencode-runtime-installer/main/infrastructure/resolveOpenCodeSelectionExecutable.ts';

it.skipIf(process.platform === 'win32')('pins the native target of a transparent Linux launcher', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-opencode-host-selection-')));
  try {
    const bin = join(root, 'bin');
    const lib = join(root, 'lib');
    await mkdir(bin);
    await mkdir(lib);
    const target = join(lib, 'opencode');
    const wrapper = join(bin, 'opencode');
    await writeFile(target, 'TEST native binary');
    await writeFile(wrapper, `#!/bin/sh\nexec "${target}" "$@"\n`);
    assert.equal(await resolveOpenCodeSelectionExecutable(wrapper, 'linux'), target);
    assert.equal(await resolveOpenCodeSelectionExecutable(wrapper, 'darwin'), wrapper);
    const alias = join(root, 'alias');
    await symlink(wrapper, alias);
    assert.equal(await resolveOpenCodeSelectionExecutable(alias, 'linux'), target);
    await writeFile(wrapper, `#!/bin/sh\nexec "${target}" --extra "$@"\n`);
    assert.equal(await resolveOpenCodeSelectionExecutable(wrapper, 'linux'), wrapper);
    await writeFile(wrapper, `#!/bin/sh\nexec "${root}/missing/opencode" "$@"\n`);
    await assert.rejects(resolveOpenCodeSelectionExecutable(wrapper, 'linux'), { code: 'ENOENT' });
    await writeFile(wrapper, `#!/bin/sh\nexec "${wrapper}" "$@"\n`);
    await assert.rejects(resolveOpenCodeSelectionExecutable(wrapper, 'linux'), /points to itself/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
