// @vitest-environment node
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { canonicalizeDirectories } from '../../../src/main/composition/prepareHostSelection';

const roots: string[] = [];
afterEach(() => {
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
